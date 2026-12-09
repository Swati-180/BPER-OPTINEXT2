const crypto = require('crypto');
const { v4: uuidv4 } = require('uuid');
const EmployeeInvite = require('../models/EmployeeInvite');
const User = require('../models/User');
const Company = require('../models/Company');
const Project = require('../models/Project');
const CompanyMembership = require('../models/CompanyMembership');
const UserProjectMembership = require('../models/UserProjectMembership');
const AuditLog = require('../models/AuditLog');
const { isEmailConfigured, sendInviteEmail } = require('../utils/emailService');
const {
  getInviteExpiryDays,
  buildExpiryDate,
  formatExpiryLabel
} = require('../utils/inviteExpiry');
const onboardingService = require('../services/onboardingService');

const FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:3001';

// Helper: generate 32-byte cryptographically secure hex token
function generateSecureToken() {
  return crypto.randomBytes(32).toString('hex');
}

// Helper: hash token with sha256
function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function inviteRoleLabel(role) {
  if (role === 'project_admin') return 'Project Admin';
  if (role === 'super_manager') return 'Super Manager';
  if (role === 'company_admin') return 'Company Admin';
  return String(role || '').replace(/_/g, ' ');
}

// Onboarding allows exactly one Super Manager per project. Pending or accepted
// invitations occupy the slot; revoked/expired/replaced ones do not.
function activeSuperManagerInviteFilter({ companyId, projectIds }) {
  if (!projectIds || projectIds.length === 0) return null;
  const filter = {
    role: 'super_manager',
    registrationStatus: { $nin: ['revoked', 'expired', 'registration_failed'] },
    $or: [
      { projectId: { $in: projectIds } },
      { projectIds: { $in: projectIds } }
    ]
  };
  if (companyId) filter.companyId = companyId;
  return filter;
}

// Archive the prior lifecycle of an existing invite document and reset it in place
// for a fresh invitation (same email + company + role/project scope).
function resetExistingInvite(invite, fields, historyEvent) {
  if (invite.tokenHash) {
    invite.lifecycleHistory.push({
      tokenHash: invite.tokenHash,
      deliveryStatus: invite.deliveryStatus,
      registrationStatus: invite.registrationStatus,
      sentAt: invite.sentAt,
      linkCopiedAt: invite.linkCopiedAt,
      manuallySharedAt: invite.manuallySharedAt,
      expiresAt: invite.expiresAt,
      errorMessage: invite.errorMessage,
      archivedAt: new Date(),
      reason: 'reinvited'
    });
  }
  Object.assign(invite, fields);
  invite.deliveryHistory.push(historyEvent);
  invite.registrationStatus = 'not_registered';
  invite.registeredAt = null;
  invite.registrationFailedAt = null;
  invite.registrationFailureReason = '';
  invite.revokedAt = null;
  invite.revokedBy = null;
  invite.manuallySharedAt = null;
  invite.copyCount = 0;
  invite.emailVerificationTokenHash = null;
  invite.emailVerificationExpiresAt = null;
  invite.emailVerificationAttempts = 0;
  invite.emailVerificationLastSentAt = null;
  invite.isEmailVerified = false;
  invite.lockAcquiredAt = null;
  invite.targetUserId = fields.targetUserId || null;
  return invite;
}

/**
 * POST /api/invite/create
 * Creates an enterprise user invitation (Super Admin, Company Admin, Project Admin, Manager)
 */
const createEnterpriseInvite = async (req, res) => {
  try {
    const actor = req.user;
    if (!actor) {
      return res.status(401).json({ message: 'Authentication required.' });
    }

    const {
      name = '',
      email,
      role,
      companyId,
      projectId,
      projectIds = [],
      department = '',
      deliveryMethod = 'manual' // 'email' | 'manual'
    } = req.body;

    if (!email || !role) {
      return res.status(400).json({ message: 'Email and role are required.' });
    }

    const cleanEmail = String(email).trim().toLowerCase();
    const displayName = String(name || '').trim() || cleanEmail.split('@')[0];
    const cleanRole = String(role).trim().toLowerCase();
    const cleanDeliveryMethod = String(deliveryMethod || '').trim().toLowerCase();

    if (cleanDeliveryMethod === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return res.status(400).json({ message: 'A valid email address is required to send this invitation.' });
    }

    // Disallow creation of Super Admin accounts via invitation
    if (cleanRole === 'super_admin' || cleanRole === 'superadmin') {
      return res.status(403).json({ message: 'Super Admin accounts cannot be created via invitation.' });
    }

    const validRoles = ['company_admin', 'project_admin', 'super_manager', 'manager', 'employee'];
    if (!validRoles.includes(cleanRole)) {
      return res.status(400).json({ message: `Invalid invitation role: ${cleanRole}` });
    }

    const actorId = actor.userId || actor.id || actor._id;
    const actorRole = (actor.role || '').toLowerCase();
    const isSuperAdmin = actorRole === 'superadmin' || actorRole === 'super_admin';

    // ─── PERMISSION VALIDATION BASED ON ACTOR ROLE (Phase 2) ──────────────────
    let targetCompanyId = null;
    let targetProjectId = null;
    const targetProjectIds = Array.isArray(projectIds) && projectIds.length > 0
      ? projectIds
      : (projectId ? [projectId] : []);

    if (isSuperAdmin) {
      // Super Admin manages governance roles ONLY (Company Admin & Project Admin), never Manager/Employee invitations
      if (!['company_admin', 'project_admin'].includes(cleanRole)) {
        return res.status(403).json({
          message: 'Forbidden: Super Admin can only invite Company Admins or Project Admins. Company/Project Admins manage employee and manager invitations.'
        });
      }
      if (!companyId) {
        return res.status(400).json({ message: 'Company is required for invitation.' });
      }
      targetCompanyId = companyId;
      if (cleanRole !== 'company_admin' && targetProjectIds.length > 0) {
        targetProjectId = targetProjectIds[0];
      }
    } else {
      // Non-SuperAdmin permissions
      // 1. Company Admin — scope the membership lookup to the requested
      //    company (or the requested project's company): admins of multiple
      //    companies must not be matched against an arbitrary membership.
      const compMemberships = await CompanyMembership.find({
        userId: actorId,
        isActive: true,
        role: 'company_admin'
      });
      let compMembership = null;
      if (companyId) {
        compMembership = compMemberships.find(cm => String(cm.companyId) === String(companyId)) || null;
        if (!compMembership) {
          // Not a Company Admin of this company — only Project Admin branch
          // access (membership in the requested company/projects) may proceed.
          const hasProjectAccess = targetProjectIds.length > 0
            ? await UserProjectMembership.exists({ userId: actorId, projectId: { $in: targetProjectIds }, isActive: true })
            : await UserProjectMembership.exists({ userId: actorId, companyId, isActive: true });
          if (!hasProjectAccess) {
            return res.status(403).json({ message: 'Unauthorized: cannot invite outside your authorized company.' });
          }
        }
      } else if (targetProjectIds.length > 0) {
        const requestedProject = await Project.findById(targetProjectIds[0]).select('companyId').lean();
        if (requestedProject) {
          compMembership = compMemberships.find(cm => String(cm.companyId) === String(requestedProject.companyId)) || null;
        }
        compMembership = compMembership || compMemberships[0] || null;
      } else {
        compMembership = compMemberships[0] || null;
      }

      if (compMembership) {
        targetCompanyId = compMembership.companyId.toString();
        // Company admin can invite project_admin, manager, employee
        if (cleanRole === 'company_admin') {
          return res.status(403).json({ message: 'Company Admins can only be invited by Super Admin.' });
        }
        if (targetProjectIds.length > 0) targetProjectId = targetProjectIds[0];
      } else {
        // 2. Project Admin / Manager (may hold multiple project memberships across a company)
        const allProjMemberships = await UserProjectMembership.find({
          userId: actorId,
          isActive: true
        });

        if (!allProjMemberships || allProjMemberships.length === 0) {
          return res.status(403).json({ message: 'You do not have permission to invite users.' });
        }

        // Exclude project_admin memberships whose company-level project_admin membership is explicitly deactivated
        const compMems = await CompanyMembership.find({ userId: actorId }).select('companyId role isActive');
        const activeCompSet = new Set(compMems.filter(cm => cm.isActive).map(cm => String(cm.companyId)));
        const deactivatedPaCompSet = new Set(
          compMems.filter(cm => !cm.isActive && cm.role === 'project_admin').map(cm => String(cm.companyId))
        );

        const validProjMemberships = allProjMemberships.filter(pm => {
          if (pm.role === 'project_admin' && pm.companyId && deactivatedPaCompSet.has(String(pm.companyId)) && !activeCompSet.has(String(pm.companyId))) {
            return false;
          }
          return true;
        });

        if (validProjMemberships.length === 0) {
          return res.status(403).json({ message: 'You do not have permission to invite users.' });
        }

        const headerProjectId = req.headers?.['x-project-id'] ? String(req.headers['x-project-id']).trim() : null;
        const requestedProjectIds = targetProjectIds.length > 0
          ? targetProjectIds.map(id => String(id))
          : (headerProjectId ? [headerProjectId] : []);

        let activeMembership = null;
        if (requestedProjectIds.length > 0) {
          // Every requested project must match a valid project_admin/manager membership
          for (const reqPid of requestedProjectIds) {
            const matched = validProjMemberships.find(pm => String(pm.projectId) === reqPid);
            if (!matched) {
              return res.status(403).json({ message: 'Forbidden: You do not have invitation permissions for the selected project.' });
            }
            if (matched.role === 'project_admin' && !['super_manager', 'manager', 'employee'].includes(cleanRole)) {
              return res.status(403).json({ message: 'Project Admins can only invite Super Managers, Managers, or Employees.' });
            }
            if ((matched.role === 'manager' || matched.role === 'super_manager') && cleanRole !== 'employee') {
              return res.status(403).json({ message: 'Managers can only invite Employees.' });
            }
            if (matched.role === 'employee') {
              return res.status(403).json({ message: 'Employees cannot invite users.' });
            }
            activeMembership = matched;
          }
          targetCompanyId = activeMembership.companyId.toString();
          targetProjectId = requestedProjectIds[0];
        } else if (validProjMemberships.length === 1) {
          activeMembership = validProjMemberships[0];
          if (activeMembership.role === 'project_admin') {
            if (!['super_manager', 'manager', 'employee'].includes(cleanRole)) {
              return res.status(403).json({ message: 'Project Admins can only invite Super Managers, Managers, or Employees.' });
            }
          } else if (activeMembership.role === 'manager' || activeMembership.role === 'super_manager') {
            if (cleanRole !== 'employee') {
              return res.status(403).json({ message: 'Managers can only invite Employees.' });
            }
          } else {
            return res.status(403).json({ message: 'Employees cannot invite users.' });
          }
          targetCompanyId = activeMembership.companyId.toString();
          targetProjectId = activeMembership.projectId.toString();
        } else {
          return res.status(400).json({ message: 'Please select an authorized project before creating an invitation.' });
        }
      }
    }

    // Verify company exists
    if (targetCompanyId) {
      const comp = await Company.findById(targetCompanyId);
      if (!comp) return res.status(404).json({ message: 'Target company not found.' });
    }

    // Verify projects belong to company
    const resolvedProjectDocs = [];
    if (cleanRole === 'project_admin' && targetProjectIds.length === 0) {
      return res.status(400).json({ message: 'Please select at least one project for a Project Admin invitation.' });
    }
    for (const pid of targetProjectIds) {
      const p = await Project.findById(pid);
      if (!p) return res.status(404).json({ message: `Project ${pid} not found.` });
      if (targetCompanyId && p.companyId.toString() !== targetCompanyId.toString()) {
        return res.status(400).json({ message: `Project ${p.name} does not belong to company ${targetCompanyId}.` });
      }
      resolvedProjectDocs.push(p);
    }

    // Scoped duplicate check: same email + company + role (+ project overlap for project-scoped roles).
    // The same email may still be invited for a different company or a different project.
    const scopedInviteQuery = {
      email: cleanEmail,
      companyId: targetCompanyId,
      role: cleanRole
    };
    if (cleanRole !== 'company_admin' && targetProjectIds.length > 0) {
      scopedInviteQuery.$or = [
        { projectId: { $in: targetProjectIds } },
        { projectIds: { $in: targetProjectIds } }
      ];
    }
    const scopedExistingInvite = await EmployeeInvite.findOne(scopedInviteQuery)
      .sort({ createdAt: -1 });
    const roleLabel = inviteRoleLabel(cleanRole);
    const isLiveScopedPending = scopedExistingInvite
      && scopedExistingInvite.registrationStatus === 'not_registered'
      && (!scopedExistingInvite.expiresAt || new Date(scopedExistingInvite.expiresAt) > new Date())
      && scopedExistingInvite.status !== 'revoked';
    if (isLiveScopedPending) {
      return res.status(409).json({
        message: `A pending ${roleLabel} invitation for ${cleanEmail} already exists. You can resend or revoke it from the dashboard.`
      });
    }

    if (cleanRole === 'super_manager') {
      const smFilter = activeSuperManagerInviteFilter({
        companyId: targetCompanyId,
        projectIds: targetProjectIds
      });
      if (smFilter) {
        const existingSM = await EmployeeInvite.findOne(smFilter).sort({ createdAt: -1 });
        if (existingSM && String(existingSM._id) !== String(scopedExistingInvite?._id)) {
          return res.status(409).json({
            message: 'This project already has a Super Manager invitation or an active Super Manager. Revoke or replace it before inviting another.'
          });
        }
      }
    }

    // Generate secure cryptographic token
    const rawToken = generateSecureToken();
    const tokenSha256 = hashToken(rawToken);
    const expiryDays = await getInviteExpiryDays();
    const expiresAt = buildExpiryDate(expiryDays);
    const inviteLink = `${FRONTEND_URL}/register/${rawToken}`;

    let deliveryStatus = 'pending';
    let errorMessage = '';

    // Handle Email Delivery if requested
    if (cleanDeliveryMethod === 'email') {
      if (isEmailConfigured()) {
        try {
          const compDoc = targetCompanyId ? await Company.findById(targetCompanyId) : null;
          const emailRes = await sendInviteEmail({
            email: cleanEmail,
            name: String(name).trim(),
            inviteLink,
            companyName: compDoc?.name,
            projectNames: resolvedProjectDocs.map(p => `${p.name} (${p.code})`),
            role: cleanRole,
            expiryDays
          });
          if (emailRes.sent) {
            deliveryStatus = 'email_sent';
          } else {
            deliveryStatus = 'delivery_failed';
            errorMessage = emailRes.reason || 'Email sending failed';
          }
        } catch (mailErr) {
          deliveryStatus = 'delivery_failed';
          errorMessage = mailErr.message;
        }
      } else {
        deliveryStatus = 'link_copied';
        errorMessage = '';
      }
    } else {
      deliveryStatus = 'link_copied';
    }

    // Save invitation to database (storing tokenHash ONLY - never raw token or invite link containing plaintext token).
    // Reuse the scoped existing document when present (expired/revoked/registered) to respect scoped uniqueness.
    const inviteHistoryEvent = {
      channel: cleanDeliveryMethod === 'email' ? 'email' : 'manual_copy',
      event: deliveryStatus === 'email_sent' ? 'sent' : (deliveryStatus === 'delivery_failed' ? 'failed' : 'copied'),
      timestamp: new Date(),
      errorMessage,
      adminId: actorId
    };
    const inviteFields = {
      companyId: targetCompanyId,
      projectId: targetProjectId || (targetProjectIds[0] || null),
      projectIds: targetProjectIds,
      name: displayName,
      email: cleanEmail,
      role: cleanRole,
      department: department || '',
      tokenHash: tokenSha256,
      expiresAt,
      deliveryStatus,
      registrationStatus: 'not_registered',
      errorMessage,
      uploadedBy: actorId,
      sentAt: deliveryStatus === 'email_sent' ? new Date() : null,
      linkCopiedAt: deliveryStatus === 'link_copied' ? new Date() : null
    };
    let newInvite;
    try {
      if (scopedExistingInvite) {
        resetExistingInvite(scopedExistingInvite, inviteFields, inviteHistoryEvent);
        await scopedExistingInvite.save();
        newInvite = scopedExistingInvite;
      } else {
        newInvite = await EmployeeInvite.create({
          ...inviteFields,
          deliveryHistory: [inviteHistoryEvent]
        });
      }
    } catch (err) {
      if (err.code === 11000) {
        console.error('Duplicate invite key (single create):', err.keyPattern, err.keyValue);
        return res.status(409).json({
          message: `A pending ${roleLabel} invitation for ${cleanEmail} already exists. You can resend or revoke it from the dashboard.`
        });
      }
      throw err;
    }

    // Onboarding: an invitation makes the Super Manager step "invited" (not yet
    // terminal). Acceptance/skip completes it; revoke/release resets it.
    if (cleanRole === 'super_manager' && targetCompanyId) {
      for (const pid of targetProjectIds) {
        if (!pid) continue;
        try {
          await onboardingService.markStep({
            companyId: targetCompanyId,
            projectId: pid,
            step: 'superManagerInvite',
            status: 'invited',
            metadata: { inviteId: newInvite._id }
          });
        } catch (onboardingErr) {
          console.error('Unable to mark Super Manager invite step:', onboardingErr);
        }
      }
    }

    // Onboarding: creating a manager/employee invitation completes the team
    // invite step for the selected project(s).
    if (['manager', 'employee'].includes(cleanRole) && targetCompanyId) {
      for (const pid of targetProjectIds) {
        if (!pid) continue;
        try {
          await onboardingService.markStep({
            companyId: targetCompanyId,
            projectId: pid,
            step: 'teamInvites',
            status: 'completed'
          });
        } catch (onboardingErr) {
          console.error('Unable to mark team invite step:', onboardingErr);
        }
      }
    }

    // Record Audit Log (Phase 8)
    await AuditLog.create({
      actor: {
        userId: actorId,
        name: actor.name || actor.email || 'Admin',
        email: actor.email || 'admin@bper.test'
      },
      action: 'INVITATION_CREATED',
      targetType: 'EmployeeInvite',
      targetId: String(newInvite._id),
      description: `Invited ${cleanEmail} as ${cleanRole} (${cleanDeliveryMethod === 'email' ? 'Email' : 'Manual Link'}).`,
      metadata: {
        companyId: targetCompanyId,
        projectId: targetProjectId,
        role: cleanRole,
        deliveryStatus
      }
    });

    // Determine clear response status message based on actual delivery outcome
    const expiryLabel = formatExpiryLabel(expiryDays);
    let responseMessage = 'Activation link generated successfully.';
    if (cleanDeliveryMethod === 'email') {
      if (deliveryStatus === 'email_sent') {
        responseMessage = `Invitation created and email successfully dispatched to ${cleanEmail}.`;
      } else {
        responseMessage = `${expiryLabel} single-use activation link generated. Copy and share it with the user.`;
      }
    } else {
      responseMessage = `${expiryLabel} single-use activation link generated. Copy and share it with the user.`;
    }

    return res.status(201).json({
      message: responseMessage,
      deliveryStatus,
      errorMessage,
      inviteToken: rawToken,
      inviteLink: `${FRONTEND_URL}/register/${rawToken}`,
      expiresInDays: expiryDays,
      invite: {
        _id: newInvite._id,
        name: newInvite.name,
        email: newInvite.email,
        role: newInvite.role,
        companyId: newInvite.companyId,
        projectId: newInvite.projectId,
        expiresAt: newInvite.expiresAt,
        deliveryStatus: newInvite.deliveryStatus,
        errorMessage: newInvite.errorMessage,
        inviteLink: `${FRONTEND_URL}/register/${rawToken}`
      }
    });

  } catch (err) {
    console.error('createEnterpriseInvite error:', err);
    if (err.code === 11000) {
      const label = inviteRoleLabel(String(req.body?.role || '').trim().toLowerCase());
      return res.status(409).json({
        message: `A pending ${label} invitation already exists for this email. You can resend or revoke it from the dashboard.`
      });
    }
    return res.status(500).json({ message: err.message });
  }
};

/**
 * GET /api/invite/list
 * Lists platform invitations based on tenant permissions
 */
const listPlatformInvites = async (req, res) => {
  try {
    const actor = req.user;
    if (!actor) return res.status(401).json({ message: 'Authentication required.' });

    const actorId = actor.userId || actor.id || actor._id;
    const actorRole = (actor.role || '').toLowerCase();
    const isSuperAdmin = actorRole === 'superadmin' || actorRole === 'super_admin';

    const { search, status, companyId, projectId, page, limit } = req.query;

    let filter = {};
    const andConditions = [];
    const headerProjectId = req.headers?.['x-project-id'] ? String(req.headers['x-project-id']).trim() : null;
    const effectiveProjectFilter = (projectId && projectId !== 'all') ? String(projectId) : headerProjectId;

    if (!isSuperAdmin) {
      // Find company_admin memberships
      const compMemberships = await CompanyMembership.find({ userId: actorId });
      const adminCompanyIds = compMemberships
        .filter(cm => cm.isActive && cm.role === 'company_admin')
        .map(cm => cm.companyId);

      if (adminCompanyIds.length > 0) {
        if (companyId && companyId !== 'all' && !adminCompanyIds.some(cid => String(cid) === String(companyId))) {
          return res.status(403).json({ message: 'Access denied for this company.' });
        }
        filter.companyId = companyId && companyId !== 'all' ? companyId : { $in: adminCompanyIds };
        if (effectiveProjectFilter) {
          andConditions.push({ $or: [{ projectId: effectiveProjectFilter }, { projectIds: effectiveProjectFilter }] });
        }
      } else {
        const activeCompSet = new Set(compMemberships.filter(cm => cm.isActive).map(cm => String(cm.companyId)));
        const deactivatedPaCompSet = new Set(
          compMemberships.filter(cm => !cm.isActive && cm.role === 'project_admin').map(cm => String(cm.companyId))
        );

        const projMemberships = await UserProjectMembership.find({
          userId: actorId,
          isActive: true,
          role: { $in: ['project_admin', 'super_manager', 'manager'] }
        });

        const authorizedProjectIds = projMemberships
          .filter(pm => !(pm.role === 'project_admin' && pm.companyId && deactivatedPaCompSet.has(String(pm.companyId)) && !activeCompSet.has(String(pm.companyId))))
          .map(pm => String(pm.projectId));

        if (authorizedProjectIds.length === 0) {
          return res.status(403).json({ message: 'Access denied.' });
        }

        if (effectiveProjectFilter) {
          if (!authorizedProjectIds.includes(effectiveProjectFilter)) {
            return res.status(403).json({ message: 'Forbidden: You do not have permission to view invitations for this project.' });
          }
          andConditions.push({ $or: [{ projectId: effectiveProjectFilter }, { projectIds: effectiveProjectFilter }] });
        } else {
          andConditions.push({
            $or: [
              { projectId: { $in: authorizedProjectIds } },
              { projectIds: { $in: authorizedProjectIds } }
            ]
          });
        }
      }
    } else {
      // Super Admin tracks administrative/governance invitations only (Company Admin & Project Admin)
      filter.role = { $in: ['company_admin', 'project_admin'] };
      if (companyId && companyId !== 'all') {
        filter.companyId = companyId;
      }
      if (effectiveProjectFilter) {
        andConditions.push({ $or: [{ projectId: effectiveProjectFilter }, { projectIds: effectiveProjectFilter }] });
      }
    }

    if (search && search.trim()) {
      const q = search.trim();
      const regex = new RegExp(q, 'i');
      andConditions.push({
        $or: [
          { name: regex },
          { email: regex },
          { department: regex }
        ]
      });
    }

    const now = new Date();
    if (status && status !== 'all') {
      const s = status.toLowerCase();
      if (s === 'accepted' || s === 'registered') {
        filter.registrationStatus = 'registered';
      } else if (s === 'revoked') {
        andConditions.push({ $or: [{ status: 'revoked' }, { registrationStatus: 'revoked' }] });
      } else if (s === 'expired') {
        filter.registrationStatus = { $ne: 'registered' };
        filter.status = { $ne: 'revoked' };
        filter.expiresAt = { $lt: now };
      } else if (s === 'pending') {
        filter.registrationStatus = 'not_registered';
        filter.status = { $nin: ['revoked', 'failed'] };
        filter.expiresAt = { $gt: now };
      } else if (s === 'failed') {
        filter.deliveryStatus = 'delivery_failed';
      }
    }

    if (andConditions.length > 0) {
      filter.$and = andConditions;
    }

    const total = await EmployeeInvite.countDocuments(filter);

    let query = EmployeeInvite.find(filter)
      .populate('companyId', 'name code')
      .populate('projectId', 'name code department')
      .populate('uploadedBy', 'name email')
      .sort({ createdAt: -1 });

    if (page && limit) {
      const pageNum = Math.max(1, parseInt(page, 10));
      const limitNum = Math.max(1, parseInt(limit, 10));
      query = query.skip((pageNum - 1) * limitNum).limit(limitNum);
    }

    const invites = await query.lean();

    // Map clean safe invitation objects (never expose raw token in listing responses)
    const safeInvites = invites.map(inv => {
      const isExpired = inv.expiresAt && new Date() > new Date(inv.expiresAt);
      return {
        _id: inv._id,
        name: inv.name,
        email: inv.email,
        role: inv.role || 'employee',
        department: inv.department || '',
        company: inv.companyId,
        project: inv.projectId,
        status: inv.registrationStatus === 'registered' ? 'accepted' : (inv.status === 'revoked' ? 'revoked' : (isExpired ? 'expired' : inv.deliveryStatus)),
        deliveryStatus: inv.deliveryStatus,
        registrationStatus: inv.registrationStatus,
        expiresAt: inv.expiresAt,
        createdAt: inv.createdAt,
        uploadedBy: inv.uploadedBy
      };
    });

    return res.json({
      invites: safeInvites,
      total,
      page: page ? parseInt(page, 10) : 1,
      limit: limit ? parseInt(limit, 10) : total
    });
  } catch (err) {
    console.error('listPlatformInvites error:', err);
    return res.status(500).json({ message: err.message });
  }
};

/**
 * Helper: Verify actor has tenant authority over an existing invitation.
 */
async function canActorManageInvite(actor, invite) {
  const actorRole = String(actor?.role || '').toLowerCase();
  if (actorRole === 'super_admin' || actorRole === 'superadmin') return true;
  const actorId = actor?.userId || actor?.id || actor?._id;
  if (!actorId) return false;

  if (invite.companyId) {
    const isCompAdmin = await CompanyMembership.exists({
      companyId: invite.companyId,
      userId: actorId,
      role: 'company_admin',
      isActive: true
    });
    if (isCompAdmin) return true;
  }

  const invitePids = [
    ...(invite.projectId ? [invite.projectId] : []),
    ...(Array.isArray(invite.projectIds) ? invite.projectIds : [])
  ];
  if (invitePids.length > 0) {
    const projMem = await UserProjectMembership.findOne({
      userId: actorId,
      projectId: { $in: invitePids },
      role: { $in: ['project_admin', 'manager'] },
      isActive: true
    });
    if (projMem) {
      if (projMem.role === 'project_admin' && invite.companyId) {
        const deactivatedPa = await CompanyMembership.exists({
          companyId: invite.companyId,
          userId: actorId,
          role: 'project_admin',
          isActive: false
        });
        const activeComp = await CompanyMembership.exists({
          companyId: invite.companyId,
          userId: actorId,
          isActive: true
        });
        if (deactivatedPa && !activeComp) return false;
      }
      return true;
    }
  }
  return false;
}

/**
 * POST /api/invite/:id/revoke
 * Revokes a pending invitation
 */
const revokeInvite = async (req, res) => {
  try {
    const actor = req.user;
    const { id } = req.params;
    const actorId = actor.userId || actor.id || actor._id;

    const invite = await EmployeeInvite.findById(id);
    if (!invite) return res.status(404).json({ message: 'Invitation not found.' });

    if (!(await canActorManageInvite(actor, invite))) {
      return res.status(403).json({ message: 'Forbidden: You do not have permission to revoke this invitation.' });
    }

    if (invite.registrationStatus === 'registered') {
      return res.status(400).json({ message: 'Accepted invitations cannot be revoked.' });
    }

    invite.registrationStatus = 'revoked';
    invite.status = 'revoked';
    invite.revokedAt = new Date();
    invite.revokedBy = actorId;
    invite.lifecycleHistory.push({
      tokenHash: invite.tokenHash || '',
      deliveryStatus: invite.deliveryStatus || 'link_copied',
      registrationStatus: 'revoked',
      expiresAt: invite.expiresAt || new Date(),
      archivedAt: new Date(),
      reason: 'revoked'
    });
    // Invalidate token hash so it cannot be used
    invite.tokenHash = null;
    await invite.save();

    // A revoked Super Manager invite frees the project's single SM slot and
    // reopens the onboarding step so a replacement can be invited.
    if (invite.role === 'super_manager' && invite.companyId && invite.projectId) {
      try {
        await onboardingService.resetStep({
          companyId: invite.companyId,
          projectId: invite.projectId,
          step: 'superManagerInvite'
        });
      } catch (onboardingErr) {
        console.error('Unable to reset Super Manager invite step:', onboardingErr);
      }
    }

    await AuditLog.create({
      actor: {
        userId: actorId,
        name: actor.name || actor.email || 'Admin',
        email: actor.email || 'admin@bper.test'
      },
      action: 'INVITATION_REVOKED',
      targetType: 'EmployeeInvite',
      targetId: String(invite._id),
      description: `Revoked invitation for ${invite.email}.`
    });

    return res.json({ message: 'Invitation revoked successfully.' });
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
};

/**
 * POST /api/invite/:id/resend
 * Resends and regenerates an invitation with fresh secure token and 72h expiry
 */
const resendEnterpriseInvite = async (req, res) => {
  try {
    const actor = req.user;
    const { id } = req.params;
    const { deliveryMethod = 'email' } = req.body;
    const actorId = actor.userId || actor.id || actor._id;

    const invite = await EmployeeInvite.findById(id);
    if (!invite) return res.status(404).json({ message: 'Invitation not found.' });

    if (!(await canActorManageInvite(actor, invite))) {
      return res.status(403).json({ message: 'Forbidden: You do not have permission to resend this invitation.' });
    }

    if (invite.registrationStatus === 'registered') {
      return res.status(400).json({ message: 'Cannot resend: user has already activated their account.' });
    }

    // Archive previous token in lifecycle history
    invite.lifecycleHistory.push({
      tokenHash: invite.tokenHash || '',
      deliveryStatus: invite.deliveryStatus,
      registrationStatus: invite.registrationStatus,
      sentAt: invite.sentAt,
      linkCopiedAt: invite.linkCopiedAt,
      manuallySharedAt: invite.manuallySharedAt,
      expiresAt: invite.expiresAt,
      errorMessage: invite.errorMessage,
      archivedAt: new Date(),
      reason: 'resend'
    });

    // Issue fresh token and reset expiry using the configured invite lifetime
    const freshToken = generateSecureToken();
    const freshHash = hashToken(freshToken);
    const expiryDays = await getInviteExpiryDays();
    const freshExpiresAt = buildExpiryDate(expiryDays);
    const freshLink = `${FRONTEND_URL}/register/${freshToken}`;

    invite.tokenHash = freshHash;
    invite.expiresAt = freshExpiresAt;
    invite.registrationStatus = 'not_registered';

    let deliveryStatus = 'pending';
    let errorMessage = '';

    if (deliveryMethod === 'email') {
      if (isEmailConfigured()) {
        try {
          const compDoc = invite.companyId ? await Company.findById(invite.companyId) : null;
          const pIds = (invite.projectIds && invite.projectIds.length > 0)
            ? invite.projectIds
            : (invite.projectId ? [invite.projectId] : []);
          const pDocs = pIds.length > 0 ? await Project.find({ _id: { $in: pIds } }).select('name code') : [];
          const emailRes = await sendInviteEmail({
            email: invite.email,
            name: invite.name,
            inviteLink: freshLink,
            companyName: compDoc?.name,
            projectNames: pDocs.map(p => `${p.name} (${p.code})`),
            role: invite.role,
            expiryDays
          });
          if (emailRes.sent) {
            deliveryStatus = 'email_sent';
            invite.sentAt = new Date();
          } else {
            deliveryStatus = 'delivery_failed';
            errorMessage = emailRes.reason || 'Email failed';
          }
        } catch (mailErr) {
          deliveryStatus = 'delivery_failed';
          errorMessage = mailErr.message;
        }
      } else {
        deliveryStatus = 'link_copied';
        errorMessage = '';
      }
    } else {
      deliveryStatus = 'link_copied';
      invite.linkCopiedAt = new Date();
    }

    invite.deliveryStatus = deliveryStatus;
    invite.errorMessage = errorMessage;
    invite.deliveryHistory.push({
      channel: deliveryMethod === 'email' ? 'email' : 'manual_copy',
      event: deliveryStatus === 'email_sent' ? 'sent' : (deliveryStatus === 'delivery_failed' ? 'failed' : 'copied'),
      timestamp: new Date(),
      errorMessage,
      adminId: actorId
    });

    await invite.save();

    await AuditLog.create({
      actor: {
        userId: actorId,
        name: actor.name || actor.email || 'Admin',
        email: actor.email || 'admin@bper.test'
      },
      action: 'INVITATION_RESENT',
      targetType: 'EmployeeInvite',
      targetId: String(invite._id),
      description: `Resent invitation for ${invite.email} (${deliveryMethod}).`
    });

    const expiryLabel = formatExpiryLabel(expiryDays);
    let resendMessage = 'Activation link regenerated successfully.';
    if (deliveryMethod === 'email') {
      if (deliveryStatus === 'email_sent') {
        resendMessage = `Invitation resent and email successfully dispatched to ${invite.email}.`;
      } else {
        resendMessage = `New ${expiryLabel} single-use activation link generated. Copy and share it with the user.`;
      }
    } else {
      resendMessage = `New ${expiryLabel} single-use activation link generated. Copy and share it with the user.`;
    }

    return res.json({
      message: resendMessage,
      deliveryStatus: invite.deliveryStatus,
      errorMessage: invite.errorMessage,
      inviteToken: freshToken,
      inviteLink: freshLink,
      expiresInDays: expiryDays,
      invite: {
        _id: invite._id,
        inviteLink: freshLink,
        deliveryStatus: invite.deliveryStatus,
        errorMessage: invite.errorMessage,
        expiresAt: invite.expiresAt
      }
    });

  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
};

/**
 * GET /api/invite/register/:token
 * Validates invitation token for public acceptance page
 */
const getInviteByToken = async (req, res) => {
  try {
    const { token } = req.params;
    if (!token) return res.status(400).json({ message: 'Token is required.' });

    // Look up by active tokenHash
    const hashed = hashToken(token);
    let invite = await EmployeeInvite.findOne({
      tokenHash: hashed
    })
      .populate('companyId', 'name code')
      .populate('projectId', 'name code department')
      .populate('projectIds', 'name code department');

    if (!invite) {
      // Check if this was a superseded token archived in lifecycleHistory
      const archivedInvite = await EmployeeInvite.findOne({
        'lifecycleHistory.tokenHash': hashed
      });
      if (archivedInvite) {
        return res.status(410).json({ message: 'This invitation link has been superseded or re-issued. Please use the latest link sent to you.' });
      }
      return res.status(404).json({ message: 'Invalid or expired invite link.' });
    }

    if (invite.registrationStatus === 'registered') {
      return res.status(410).json({ message: 'This invitation has already been accepted. Please log in.' });
    }

    if (invite.registrationStatus === 'revoked' || invite.status === 'revoked') {
      return res.status(410).json({ message: 'This invitation has been revoked by an administrator.' });
    }

    if (invite.expiresAt && new Date() > invite.expiresAt) {
      return res.status(410).json({ message: 'This invite link has expired. Please contact your admin for a new one.' });
    }

    // Check if user account already exists (Phase 5)
    const existingUser = await User.findOne({ email: invite.email });
    const isExistingAccount = Boolean(existingUser && !existingUser.isRosterOnly && existingUser.password);

    const assignedProjectsList = (Array.isArray(invite.projectIds) && invite.projectIds.length > 0)
      ? invite.projectIds.filter(Boolean)
      : (invite.projectId ? [invite.projectId] : []);

    // Note: To avoid leaking whether an email address already has a BPER account through public endpoints,
    // we require the user to submit whatever password applies (their existing password or new password).
    return res.json({
      name: invite.name,
      email: invite.email,
      role: invite.role || 'employee',
      department: invite.department || invite.projectId?.department || '',
      company: invite.companyId,
      project: invite.projectId || assignedProjectsList[0] || null,
      projects: assignedProjectsList,
      expiresAt: invite.expiresAt,
      expiresInDays: await getInviteExpiryDays(),
      isExistingAccount,
      isEmailVerified: Boolean(invite.isEmailVerified),
      hasVerificationCodeIssued: Boolean(invite.emailVerificationTokenHash && !invite.isEmailVerified),
      requiresEmailVerification: !isExistingAccount && !invite.isEmailVerified
    });
  } catch (err) {
    console.error('getInviteByToken error:', err);
    return res.status(500).json({ message: err.message });
  }
};

/**
 * POST /api/invite/request-verification/:token
 * Generates a 6-digit email ownership verification code and sends it to the recipient email
 */
const requestEmailVerification = async (req, res) => {
  try {
    const { token } = req.params;
    const hashed = hashToken(token);
    const invite = await EmployeeInvite.findOne({ tokenHash: hashed });

    if (!invite) {
      return res.status(404).json({ message: 'Invalid or expired invitation link.' });
    }

    if (invite.registrationStatus === 'registered') {
      return res.status(400).json({ message: 'Invitation has already been accepted.' });
    }

    // Generate cryptographically secure random 6-digit code
    // Enforce resend cooldown (e.g. 60 seconds)
    const now = new Date();
    if (invite.emailVerificationLastSentAt && (now - new Date(invite.emailVerificationLastSentAt)) < 60 * 1000) {
      const waitSeconds = Math.ceil((60 * 1000 - (now - new Date(invite.emailVerificationLastSentAt))) / 1000);
      return res.status(429).json({ message: `Please wait ${waitSeconds}s before requesting a new verification code.` });
    }

    const code = crypto.randomInt(100000, 999999).toString();
    const codeHash = hashToken(code);
    const codeExpiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes expiry

    // Store ONLY the cryptographic hash of the 6-digit code; reset failed attempts and record sent timestamp
    invite.emailVerificationTokenHash = codeHash;
    invite.emailVerificationExpiresAt = codeExpiresAt;
    invite.emailVerificationAttempts = 0;
    invite.emailVerificationLastSentAt = now;
    invite.isEmailVerified = false;
    await invite.save();

    const { sendVerificationCodeEmail } = require('../utils/emailService');
    const emailRes = await sendVerificationCodeEmail({
      email: invite.email,
      name: invite.name,
      code
    });

    return res.json({
      message: emailRes.sent
        ? `A 6-digit verification code has been dispatched to ${invite.email}.`
        : `Email service is in offline/test mode. Verification code generated.`,
      emailSent: emailRes.sent,
      // In offline/test mode without live SMTP credentials, surface dev code for automated test runners
      devCode: isEmailConfigured() ? undefined : code,
      expiresInMinutes: 10
    });

  } catch (err) {
    console.error('requestEmailVerification error:', err);
    return res.status(500).json({ message: err.message });
  }
};

/**
 * POST /api/invite/verify-email/:token
 * Verifies the 6-digit email ownership code by comparing SHA-256 hashes
 */
const verifyEmailCode = async (req, res) => {
  try {
    const { token } = req.params;
    const { code } = req.body;

    if (!code) {
      return res.status(400).json({ message: 'Verification code is required.' });
    }

    const hashed = hashToken(token);
    const invite = await EmployeeInvite.findOne({ tokenHash: hashed });

    if (!invite) {
      return res.status(404).json({ message: 'Invalid or expired invitation link.' });
    }

    if (!invite.emailVerificationTokenHash) {
      return res.status(400).json({ message: 'No verification code was requested for this invitation.' });
    }

    // Check maximum failed attempts threshold (Max 5 attempts)
    if ((invite.emailVerificationAttempts || 0) >= 5) {
      // Invalidate code upon exceeding attempts
      invite.emailVerificationTokenHash = null;
      invite.emailVerificationExpiresAt = null;
      await invite.save();
      return res.status(429).json({ message: 'Maximum verification attempts exceeded. Please request a new code.' });
    }

    if (invite.emailVerificationExpiresAt && new Date() > invite.emailVerificationExpiresAt) {
      return res.status(410).json({ message: 'Verification code has expired. Please request a new one.' });
    }

    const inputCodeHash = hashToken(String(code).trim());
    if (inputCodeHash !== invite.emailVerificationTokenHash) {
      invite.emailVerificationAttempts = (invite.emailVerificationAttempts || 0) + 1;
      await invite.save();
      const remainingAttempts = 5 - invite.emailVerificationAttempts;
      return res.status(401).json({
        message: `Invalid verification code. ${remainingAttempts} attempt(s) remaining.`
      });
    }

    // Success: mark email verified and invalidate verification hash to prevent replay/reuse
    invite.isEmailVerified = true;
    invite.emailVerificationTokenHash = null;
    invite.emailVerificationExpiresAt = null;
    invite.emailVerificationAttempts = 0;
    await invite.save();

    return res.json({
      message: 'Email address successfully verified. You may now complete account registration.',
      verified: true
    });

  } catch (err) {
    console.error('verifyEmailCode error:', err);
    return res.status(500).json({ message: err.message });
  }
};

/**
 * POST /api/invite/register/:token
 * Atomically accepts invitation, creates/links user, and assigns scoped memberships (Phase 4 & 5)
 */
const registerViaInvite = async (req, res) => {
  try {
    const { token } = req.params;
    const { password, existingUserPassword } = req.body;

    if (!token) {
      return res.status(400).json({ message: 'Activation token is required.' });
    }

    const hashed = hashToken(token);
    let invite = await EmployeeInvite.findOne({
      tokenHash: hashed
    });

    if (!invite) {
      // Check if this was a superseded token archived in lifecycleHistory
      const archivedInvite = await EmployeeInvite.findOne({
        'lifecycleHistory.tokenHash': hashed
      });
      if (archivedInvite) {
        return res.status(410).json({ message: 'This invitation link has already been used, revoked, or replaced. Please request a new invitation.' });
      }
      return res.status(404).json({ message: 'Invalid or expired invite link.' });
    }

    if (invite.registrationStatus === 'registered') {
      return res.status(410).json({ message: 'This invitation link has already been used. Please log in.' });
    }

    if (invite.registrationStatus === 'revoked' || invite.status === 'revoked') {
      return res.status(410).json({ message: 'This invitation has been revoked by an administrator.' });
    }

    if (invite.expiresAt && new Date() > invite.expiresAt) {
      invite.status = 'expired';
      await invite.save().catch(() => {});
      return res.status(410).json({ message: 'This invite link has expired. Please contact your administrator for a new invitation.' });
    }

    // ATOMIC LOCK & STALE LOCK RECOVERY:
    // If an earlier request crashed or was abandoned while in 'registering', allow recovery after 30 seconds
    const STALE_LOCK_THRESHOLD = new Date(Date.now() - 30 * 1000); // 30s lock timeout
    const lockedInvite = await EmployeeInvite.findOneAndUpdate(
      {
        _id: invite._id,
        tokenHash: hashed,
        $or: [
          { registrationStatus: 'not_registered' },
          { registrationStatus: 'registering', lockAcquiredAt: { $lt: STALE_LOCK_THRESHOLD } }
        ]
      },
      {
        $set: {
          registrationStatus: 'registering',
          lockAcquiredAt: new Date()
        }
      },
      { new: true }
    );

    if (!lockedInvite) {
      return res.status(400).json({ message: 'This invitation has already been accepted or is currently being processed.' });
    }

    invite = lockedInvite;

    const assignedRole = invite.role || 'employee';
    let targetUser = await User.findOne({ email: invite.email });
    let isExistingAccount = Boolean(targetUser && !targetUser.isRosterOnly && targetUser.password);

    if (isExistingAccount) {
      // PHASE 5: EXISTING ACCOUNT HANDLING
      // User must verify identity with their existing password
      if (!existingUserPassword) {
        await EmployeeInvite.findByIdAndUpdate(invite._id, { registrationStatus: 'not_registered' });
        return res.status(400).json({
          message: 'This email is already associated with an existing BPER account. Please enter your account password to link your new membership.',
          requireExistingPassword: true
        });
      }

      const isMatch = await targetUser.comparePassword(existingUserPassword);
      if (!isMatch) {
        await EmployeeInvite.findByIdAndUpdate(invite._id, { registrationStatus: 'not_registered' });
        return res.status(401).json({ message: 'Incorrect password for existing account verification.' });
      }

      // Preserve existing credentials.
      // SECURITY GUARD (Scope 8 & Security requirements):
      // An invitation to a specific company or project workspace must NOT elevate an existing
      // user's global system role (e.g. employee -> admin or admin -> super_admin).
      // Privileges are derived strictly from scoped tenant memberships:
      // - Company-level admin access via CompanyMembership
      // - Project-level operational roles via UserProjectMembership
      // The user's global system role remains protected and unchanged.

    } else {
      // NEW USER REGISTRATION: Email ownership verification check (Section 2 Security Gate)
      // If a verification code hash was generated and email is not yet verified, check the provided code
      if (invite.emailVerificationTokenHash && !invite.isEmailVerified) {
        const { verificationCode } = req.body;
        if (!verificationCode) {
          await EmployeeInvite.findByIdAndUpdate(invite._id, { registrationStatus: 'not_registered', lockAcquiredAt: null });
          return res.status(403).json({
            message: 'Email ownership verification is required. Please enter the verification code sent to your email address.',
            requiresVerificationCode: true
          });
        }
        if (invite.emailVerificationExpiresAt && new Date() > invite.emailVerificationExpiresAt) {
          await EmployeeInvite.findByIdAndUpdate(invite._id, { registrationStatus: 'not_registered', lockAcquiredAt: null });
          return res.status(410).json({
            message: 'Email verification code has expired. Please request a new code.',
            codeExpired: true
          });
        }
        const inputHash = hashToken(String(verificationCode).trim());
        if (inputHash !== invite.emailVerificationTokenHash) {
          invite.emailVerificationAttempts = (invite.emailVerificationAttempts || 0) + 1;
          await EmployeeInvite.findByIdAndUpdate(invite._id, {
            registrationStatus: 'not_registered',
            lockAcquiredAt: null,
            emailVerificationAttempts: invite.emailVerificationAttempts
          });
          const remaining = Math.max(0, 5 - invite.emailVerificationAttempts);
          return res.status(401).json({
            message: `Invalid verification code. ${remaining} attempt(s) remaining.`
          });
        }
        invite.isEmailVerified = true;
      }

      // Validate password creation
      if (!password || password.length < 6) {
        await EmployeeInvite.findByIdAndUpdate(invite._id, { registrationStatus: 'not_registered', lockAcquiredAt: null });
        return res.status(400).json({ message: 'Password must be at least 6 characters.' });
      }

      if (targetUser && targetUser.isRosterOnly) {
        // Upgrade pre-existing roster record in place
        targetUser.name = invite.name || targetUser.name;
        targetUser.password = password; // Will be hashed by User pre-save hook
        targetUser.mustChangePassword = false;
        targetUser.isRosterOnly = false;
        targetUser.isActive = true;
        targetUser.role = assignedRole === 'company_admin' ? 'admin' : (assignedRole === 'project_admin' ? 'admin' : (assignedRole === 'super_manager' ? 'manager' : assignedRole));
        targetUser.formAccessGranted = true;
        await targetUser.save();
      } else {
        // Create new active user
        targetUser = await User.create({
          name: invite.name,
          email: invite.email,
          password,
          role: assignedRole === 'company_admin' ? 'admin' : (assignedRole === 'project_admin' ? 'admin' : (assignedRole === 'super_manager' ? 'manager' : assignedRole)),
          isActive: true,
          isRosterOnly: false,
          isVacant: false,
          isArchivedDemo: false,
          formAccessGranted: true
        });
      }
    }

    // ─── ASSIGN MEMBERSHIPS BASED ON INVITATION ROLE ──────────────────────────
    // 1. Company Membership (Company Admin or Project Admin)
    if (invite.companyId && (assignedRole === 'company_admin' || assignedRole === 'project_admin')) {
      await CompanyMembership.findOneAndUpdate(
        { companyId: invite.companyId, userId: targetUser._id },
        {
          $set: {
            role: assignedRole,
            canCreateProjects: assignedRole === 'company_admin',
            isActive: true,
            deactivatedAt: null,
            deactivatedBy: null
          },
          $setOnInsert: {
            companyId: invite.companyId,
            userId: targetUser._id,
            createdBy: invite.uploadedBy || targetUser._id
          }
        },
        { upsert: true, new: true }
      );
    } else if (invite.companyId && (assignedRole === 'super_manager' || assignedRole === 'manager' || assignedRole === 'employee')) {
      // If invited as manager or employee, record neutral organizational company association as 'member'
      await CompanyMembership.findOneAndUpdate(
        { companyId: invite.companyId, userId: targetUser._id },
        {
          $set: {
            isActive: true
          },
          $setOnInsert: {
            companyId: invite.companyId,
            userId: targetUser._id,
            role: 'member', // neutral company role, operational privileges derived strictly from UserProjectMembership
            canCreateProjects: false,
            createdBy: invite.uploadedBy || targetUser._id
          }
        },
        { upsert: true, new: true }
      );
    }

    // 2. Project Admin / Manager / Employee Membership
    const targetProjectIds = (invite.projectIds && invite.projectIds.length > 0)
      ? invite.projectIds
      : (invite.projectId ? [invite.projectId] : []);

    for (const pid of targetProjectIds) {
      if (invite.companyId && pid) {
        const membershipRole = assignedRole === 'company_admin'
          ? 'project_admin'
          : (assignedRole === 'project_admin' ? 'project_admin' : (assignedRole === 'super_manager' ? 'super_manager' : (assignedRole === 'manager' ? 'manager' : 'employee')));

        await UserProjectMembership.findOneAndUpdate(
          { projectId: pid, userId: targetUser._id },
          {
            $set: {
              role: membershipRole,
              isActive: true,
              formAccessGranted: true
            },
            $setOnInsert: {
              companyId: invite.companyId,
              projectId: pid,
              userId: targetUser._id,
              employeeId: invite.employeeId || null,
              createdBy: invite.uploadedBy || targetUser._id
            }
          },
          { upsert: true, new: true }
        );
      }
    }

    // ATOMICALLY FINALIZE INVITATION
    invite.registrationStatus = 'registered';
    invite.registeredAt = new Date();
    invite.status = 'registered';
    invite.targetUserId = targetUser._id;
    // Retain tokenHash in lifecycle history, clear active tokenHash
    invite.lifecycleHistory.push({
      tokenHash: invite.tokenHash || '',
      deliveryStatus: invite.deliveryStatus || 'link_copied',
      registrationStatus: 'registered',
      expiresAt: invite.expiresAt || new Date(),
      archivedAt: new Date(),
      reason: 'accepted'
    });
    invite.tokenHash = null;
    await invite.save();

    // Onboarding: accepting a Super Manager invitation completes that step for
    // the project. Bookkeeping failures must never fail the registration itself.
    if (assignedRole === 'super_manager' && invite.companyId) {
      for (const pid of targetProjectIds) {
        if (!pid) continue;
        try {
          await onboardingService.markStep({
            companyId: invite.companyId,
            projectId: pid,
            step: 'superManagerInvite',
            status: 'accepted',
            metadata: { inviteId: invite._id }
          });
        } catch (onboardingErr) {
          console.error('Unable to mark Super Manager acceptance step:', onboardingErr);
        }
      }
    }

    // Audit Logging
    await AuditLog.create({
      actor: {
        userId: targetUser._id,
        name: targetUser.name,
        email: targetUser.email
      },
      action: 'INVITATION_ACCEPTED',
      targetType: 'EmployeeInvite',
      targetId: String(invite._id),
      description: `Account activated for ${targetUser.email} with role ${assignedRole}.`,
      metadata: {
        companyId: invite.companyId,
        projectId: invite.projectId,
        role: assignedRole,
        isExistingAccount
      }
    });

    return res.status(200).json({
      message: 'Account activated successfully! You can now log in to the BPER Platform.',
      role: targetUser.role
    });

  } catch (err) {
    console.error('registerViaInvite error:', err);
    return res.status(500).json({ message: err.message });
  }
};

/**
 * POST /api/invite/create-bulk
 * Super Admin only. Creates one scoped governance invite per CSV row and emails it.
 * Email delivery failures are recorded per row but do not roll back the invites.
 */
const createBulkEnterpriseInvites = async (req, res) => {
  try {
    const actor = req.user;
    if (!actor) return res.status(401).json({ message: 'Authentication required.' });

    const actorRole = String(actor.role || '').toLowerCase();
    if (actorRole !== 'super_admin' && actorRole !== 'superadmin') {
      return res.status(403).json({ message: 'Forbidden: bulk invitations are available to Super Admin only.' });
    }

    const { rows, role, companyId, projectId, projectIds = [] } = req.body || {};
    const cleanRole = String(role || '').trim().toLowerCase();
    const MAX_BULK_ROWS = 100;

    if (!['company_admin', 'project_admin'].includes(cleanRole)) {
      return res.status(400).json({ message: 'Bulk invitations support only company_admin or project_admin roles.' });
    }
    if (!Array.isArray(rows) || rows.length === 0) {
      return res.status(400).json({ message: 'rows array is required.' });
    }
    if (rows.length > MAX_BULK_ROWS) {
      return res.status(400).json({ message: `A maximum of ${MAX_BULK_ROWS} invitations can be created at once.` });
    }
    if (!companyId) {
      return res.status(400).json({ message: 'Company is required for bulk invitations.' });
    }

    const company = await Company.findById(companyId);
    if (!company) return res.status(404).json({ message: 'Target company not found.' });

    const targetProjectIds = Array.from(new Set(
      (Array.isArray(projectIds) ? projectIds : [projectId]).filter(Boolean).map(String)
    ));
    const projectDocs = targetProjectIds.length > 0
      ? await Project.find({ _id: { $in: targetProjectIds } }).select('name code companyId')
      : [];
    if (projectDocs.length !== targetProjectIds.length) {
      return res.status(404).json({ message: 'One or more selected projects were not found.' });
    }
    if (projectDocs.some(p => String(p.companyId) !== String(companyId))) {
      return res.status(400).json({ message: 'All selected projects must belong to the selected company.' });
    }
    if (cleanRole === 'project_admin' && targetProjectIds.length === 0) {
      return res.status(400).json({ message: 'Select at least one project for Project Admin invitations.' });
    }

    const actorId = actor.userId || actor.id || actor._id;
    const invalidRows = [];
    const validRows = [];
    const seenEmails = new Set();
    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    rows.forEach((row, index) => {
      const rowNum = index + 1;
      const rowEmail = String(row?.email || '').trim().toLowerCase();
      const rowName = String(row?.name || '').trim() || rowEmail.split('@')[0];
      if (!emailPattern.test(rowEmail)) {
        invalidRows.push({ rowNum, email: rowEmail, error: 'A valid email address is required.' });
      } else if (seenEmails.has(rowEmail)) {
        invalidRows.push({ rowNum, email: rowEmail, error: 'Duplicate email in this CSV.' });
      } else {
        seenEmails.add(rowEmail);
        validRows.push({ rowNum, name: rowName, email: rowEmail });
      }
    });

    // Avoid issuing a second live link to an email that already has a pending invite
    // for the same company + role (+ overlapping project for project-scoped roles).
    const bulkScopedQuery = {
      email: { $in: validRows.map(r => r.email) },
      companyId,
      role: cleanRole
    };
    if (cleanRole !== 'company_admin' && targetProjectIds.length > 0) {
      bulkScopedQuery.$or = [
        { projectId: { $in: targetProjectIds } },
        { projectIds: { $in: targetProjectIds } }
      ];
    }
    const existingInvites = validRows.length > 0
      ? await EmployeeInvite.find({
          ...bulkScopedQuery,
          registrationStatus: 'not_registered',
          status: { $ne: 'revoked' }
        }).select('email expiresAt')
      : [];
    const livePendingEmails = new Set(
      existingInvites.filter(inv => !inv.expiresAt || new Date(inv.expiresAt) > new Date()).map(inv => inv.email)
    );
    const acceptedRows = [];
    const pendingDuplicateEmails = [];
    validRows.forEach(row => {
      if (livePendingEmails.has(row.email)) {
        pendingDuplicateEmails.push(row.email);
        invalidRows.push({ rowNum: row.rowNum, email: row.email, error: 'A pending invitation already exists for this email.' });
      } else {
        acceptedRows.push(row);
      }
    });

    if (acceptedRows.length === 0) {
      const roleLabel = cleanRole === 'project_admin' ? 'Project Admin' : 'Company Admin';
      let statusCode = 400;
      let message = 'No valid invitation rows were supplied.';
      if (pendingDuplicateEmails.length > 0) {
        const emailList = pendingDuplicateEmails.slice(0, 3).join(', ')
          + (pendingDuplicateEmails.length > 3 ? ` and ${pendingDuplicateEmails.length - 3} more` : '');
        if (pendingDuplicateEmails.length === invalidRows.length) {
          statusCode = 409;
          message = `A pending ${roleLabel} invitation already exists for ${emailList}. Resend or revoke it from Access & Invitations.`;
        } else {
          message = `No invitations were created: ${pendingDuplicateEmails.length} row(s) already have a pending ${roleLabel} invitation (${emailList}); the remaining rows were invalid.`;
        }
      }
      return res.status(statusCode).json({
        message,
        created: 0,
        failed: invalidRows.length,
        results: [],
        invalidRows
      });
    }

    const scopedExistingDocs = acceptedRows.length > 0
      ? await EmployeeInvite.find({
          ...bulkScopedQuery,
          email: { $in: acceptedRows.map(r => r.email) }
        }).sort({ createdAt: -1 })
      : [];
    const scopedExistingByEmail = new Map();
    scopedExistingDocs.forEach(doc => {
      if (!scopedExistingByEmail.has(doc.email)) scopedExistingByEmail.set(doc.email, doc);
    });

    const expiryDays = await getInviteExpiryDays();
    const projectNames = projectDocs.map(p => `${p.name} (${p.code})`);
    const results = [];
    let emailSentCount = 0;

    for (const row of acceptedRows) {
      const rawToken = generateSecureToken();
      const tokenHash = hashToken(rawToken);
      const expiresAt = buildExpiryDate(expiryDays);
      const inviteLink = `${FRONTEND_URL}/register/${rawToken}`;
      let deliveryStatus = 'link_copied';
      let errorMessage = '';

      if (isEmailConfigured()) {
        try {
          const emailRes = await sendInviteEmail({
            email: row.email,
            name: row.name,
            inviteLink,
            companyName: company.name,
            projectNames,
            role: cleanRole,
            expiryDays
          });
          if (emailRes.sent) {
            deliveryStatus = 'email_sent';
            emailSentCount++;
          } else {
            deliveryStatus = 'delivery_failed';
            errorMessage = emailRes.reason || 'Email delivery failed';
          }
        } catch (mailErr) {
          deliveryStatus = 'delivery_failed';
          errorMessage = mailErr.message;
        }
      }

      const historyEvent = {
        channel: deliveryStatus === 'email_sent' ? 'email' : 'manual_copy',
        event: deliveryStatus === 'email_sent' ? 'sent' : (deliveryStatus === 'delivery_failed' ? 'failed' : 'copied'),
        timestamp: new Date(),
        errorMessage,
        adminId: actorId
      };
      const inviteFields = {
        companyId: company._id,
        projectId: targetProjectIds[0] || null,
        projectIds: targetProjectIds,
        name: row.name,
        email: row.email,
        role: cleanRole,
        tokenHash,
        expiresAt,
        deliveryStatus,
        registrationStatus: 'not_registered',
        errorMessage,
        uploadedBy: actorId,
        sentAt: deliveryStatus === 'email_sent' ? new Date() : null,
        linkCopiedAt: deliveryStatus === 'link_copied' ? new Date() : null
      };
      let invite;
      try {
        const existingScoped = scopedExistingByEmail.get(row.email);
        if (existingScoped) {
          resetExistingInvite(existingScoped, inviteFields, historyEvent);
          await existingScoped.save();
          invite = existingScoped;
        } else {
          invite = await EmployeeInvite.create({
            ...inviteFields,
            deliveryHistory: [historyEvent]
          });
        }
      } catch (saveErr) {
        if (saveErr.code === 11000) {
          console.error('Duplicate invite key (bulk row):', row.email, saveErr.keyPattern, saveErr.keyValue);
          if (deliveryStatus === 'email_sent') emailSentCount--;
          invalidRows.push({ rowNum: row.rowNum, email: row.email, error: 'A pending invitation already exists for this email.' });
          continue;
        }
        throw saveErr;
      }

      results.push({
        _id: invite._id,
        name: invite.name,
        email: invite.email,
        deliveryStatus,
        errorMessage,
        expiresAt: invite.expiresAt,
        // Never expose a raw token once it has been emailed to the recipient.
        ...(deliveryStatus === 'email_sent' ? {} : { inviteLink })
      });
    }

    await AuditLog.create({
      actor: {
        userId: actorId,
        name: actor.name || actor.email || 'Admin',
        email: actor.email || 'admin@bper.test'
      },
      action: 'BULK_INVITATIONS_CREATED',
      targetType: 'EmployeeInvite',
      targetId: String(company._id),
      description: `Bulk created ${results.length} ${cleanRole} invitation(s) for ${company.name} (${emailSentCount} emailed).`,
      metadata: {
        newValue: {
          companyId: String(company._id),
          projectIds: targetProjectIds,
          role: cleanRole,
          created: results.length,
          emailSent: emailSentCount
        }
      }
    });

    return res.status(201).json({
      message: `Created ${results.length} invitation(s) for ${company.name}${emailSentCount > 0 ? `; ${emailSentCount} emailed` : ''}.`,
      created: results.length,
      failed: invalidRows.length,
      expiresInDays: expiryDays,
      results,
      invalidRows
    });
  } catch (err) {
    console.error('createBulkEnterpriseInvites error:', err);
    if (err.code === 11000) {
      return res.status(409).json({ message: 'A pending invitation already exists for one of the supplied emails. Resend or revoke it from Access & Invitations.' });
    }
    return res.status(500).json({ message: err.message });
  }
};

// ─── LEGACY EMPLOYEE ROSTER BATCH HANDLERS (PRESERVED) ────────────────────────
const uploadInviteList = async (req, res) => {
  try {
    const { rows } = req.body;
    if (!Array.isArray(rows) || rows.length === 0) return res.status(400).json({ message: 'rows array is required' });
    const valid = [];
    const invalid = [];
    const seenEmails = new Set();
    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    rows.forEach((row, i) => {
      const name = String(row.name || '').trim();
      const email = String(row.email || '').trim().toLowerCase();
      const rowNum = i + 1;
      if (!name || !email) {
        invalid.push({ name, email, rowNum, error: 'Name and email are required' });
      } else if (!emailPattern.test(email)) {
        invalid.push({ name, email, rowNum, error: 'A valid email address is required.' });
      } else if (seenEmails.has(email)) {
        invalid.push({ name, email, rowNum, error: 'Duplicate email in this CSV.' });
      } else {
        seenEmails.add(email);
        valid.push({ name, email, rowNum });
      }
    });
    return res.json({ valid, invalid, total: rows.length });
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
};

// Bulk employee invites for Company/Project Admins and Managers, mirroring
// createBulkEnterpriseInvites: scoped duplicate handling, scoped reuse of
// expired/revoked invites, per-row email delivery, bulk-shaped response.
const sendInvites = async (req, res) => {
  try {
    const { rows } = req.body || {};
    if (!Array.isArray(rows) || rows.length === 0) return res.status(400).json({ message: 'rows array is required' });

    const companyId = req.tenantScope?.companyId || req.tenant?.companyId || null;
    const projectId = req.tenantScope?.projectId || req.tenant?.projectId || null;
    if (!companyId) {
      return res.status(400).json({ message: 'Tenant company context is required to send invitations.' });
    }

    const actorId = req.user?.userId || req.user?.id || req.user?._id || null;
    const requestedRole = String(req.body?.role || 'employee').trim().toLowerCase();
    if (!['employee', 'manager'].includes(requestedRole)) {
      return res.status(400).json({ message: 'Invalid invitation role. Only employee or manager bulk invites are supported here.' });
    }
    if (requestedRole === 'manager') {
      const actorRole = String(req.user?.role || '').toLowerCase();
      const actorProjectRole = String(req.userProjectRole || '').toLowerCase();
      const isAdminActor = actorRole === 'admin' || actorRole === 'company_admin' || actorProjectRole === 'project_admin' || req.isCompanyAdmin;
      if (!isAdminActor) {
        return res.status(403).json({ message: 'Forbidden: only Project Admins or Company Admins can invite managers.' });
      }
    }
    const cleanRole = requestedRole;
    const roleLabel = cleanRole === 'manager' ? 'Manager' : 'Employee';
    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const seenEmails = new Set();
    const invalidRows = [];
    const validRows = [];
    rows.forEach((row, index) => {
      const rowNum = index + 1;
      const name = String(row?.name || '').trim();
      const email = String(row?.email || '').trim().toLowerCase();
      if (!name || !email) {
        invalidRows.push({ rowNum, email, error: 'Name and email are required' });
      } else if (!emailPattern.test(email)) {
        invalidRows.push({ rowNum, email, error: 'A valid email address is required.' });
      } else if (seenEmails.has(email)) {
        invalidRows.push({ rowNum, email, error: 'Duplicate email in this CSV.' });
      } else {
        seenEmails.add(email);
        validRows.push({ rowNum, name, email });
      }
    });

    const scopedQuery = { companyId, role: cleanRole };
    if (projectId) {
      scopedQuery.$or = [{ projectId }, { projectIds: projectId }];
    }
    const existingDocs = validRows.length > 0
      ? await EmployeeInvite.find({
          ...scopedQuery,
          email: { $in: validRows.map(r => r.email) }
        }).sort({ createdAt: -1 })
      : [];
    const scopedExistingByEmail = new Map();
    existingDocs.forEach(doc => {
      if (!scopedExistingByEmail.has(doc.email)) scopedExistingByEmail.set(doc.email, doc);
    });
    const livePendingEmails = new Set(
      existingDocs
        .filter(inv => inv.registrationStatus === 'not_registered' && (!inv.expiresAt || new Date(inv.expiresAt) > new Date()) && inv.status !== 'revoked')
        .map(inv => inv.email)
    );

    const acceptedRows = [];
    const pendingDuplicateEmails = [];
    validRows.forEach(row => {
      if (livePendingEmails.has(row.email)) {
        pendingDuplicateEmails.push(row.email);
        invalidRows.push({ rowNum: row.rowNum, email: row.email, error: 'A pending invitation already exists for this email.' });
      } else {
        acceptedRows.push(row);
      }
    });

    if (acceptedRows.length === 0) {
      let statusCode = 400;
      let message = 'No valid invitation rows were supplied.';
      if (pendingDuplicateEmails.length > 0) {
        const emailList = pendingDuplicateEmails.slice(0, 3).join(', ')
          + (pendingDuplicateEmails.length > 3 ? ` and ${pendingDuplicateEmails.length - 3} more` : '');
        if (pendingDuplicateEmails.length === invalidRows.length) {
          statusCode = 409;
          message = `A pending ${roleLabel} invitation already exists for ${emailList}. Resend or revoke it from Access & Invitations.`;
        } else {
          message = `No invitations were created: ${pendingDuplicateEmails.length} row(s) already have a pending ${roleLabel} invitation (${emailList}); the remaining rows were invalid.`;
        }
      }
      return res.status(statusCode).json({
        message,
        created: 0,
        failed: invalidRows.length,
        results: [],
        invalidRows
      });
    }

    const [companyDoc, projectDoc] = await Promise.all([
      Company.findById(companyId).select('name'),
      projectId ? Project.findById(projectId).select('name code') : null
    ]);
    const projectIds = projectId ? [projectId] : [];
    const projectNames = projectDoc ? [`${projectDoc.name} (${projectDoc.code})`] : [];
    const expiryDays = await getInviteExpiryDays();

    const results = [];
    let emailSentCount = 0;
    for (const row of acceptedRows) {
      const rawToken = generateSecureToken();
      const tokenHash = hashToken(rawToken);
      const expiresAt = buildExpiryDate(expiryDays);
      const inviteLink = `${FRONTEND_URL}/register/${rawToken}`;
      let deliveryStatus = 'link_copied';
      let errorMessage = '';

      if (isEmailConfigured()) {
        try {
          const emailRes = await sendInviteEmail({
            email: row.email,
            name: row.name,
            inviteLink,
            companyName: companyDoc?.name || '',
            projectNames,
            role: cleanRole,
            expiryDays
          });
          if (emailRes.sent) {
            deliveryStatus = 'email_sent';
            emailSentCount++;
          } else {
            deliveryStatus = 'delivery_failed';
            errorMessage = emailRes.reason || 'Email delivery failed';
          }
        } catch (mailErr) {
          deliveryStatus = 'delivery_failed';
          errorMessage = mailErr.message;
        }
      }

      const historyEvent = {
        channel: deliveryStatus === 'email_sent' ? 'email' : 'manual_copy',
        event: deliveryStatus === 'email_sent' ? 'sent' : (deliveryStatus === 'delivery_failed' ? 'failed' : 'copied'),
        timestamp: new Date(),
        errorMessage,
        adminId: actorId
      };
      const inviteFields = {
        companyId,
        projectId: projectId || null,
        projectIds,
        name: row.name,
        email: row.email,
        role: cleanRole,
        tokenHash,
        expiresAt,
        deliveryStatus,
        registrationStatus: 'not_registered',
        errorMessage,
        uploadedBy: actorId,
        sentAt: deliveryStatus === 'email_sent' ? new Date() : null,
        linkCopiedAt: deliveryStatus === 'link_copied' ? new Date() : null
      };
      let invite;
      try {
        const existingScoped = scopedExistingByEmail.get(row.email);
        if (existingScoped) {
          resetExistingInvite(existingScoped, inviteFields, historyEvent);
          await existingScoped.save();
          invite = existingScoped;
        } else {
          invite = await EmployeeInvite.create({
            ...inviteFields,
            deliveryHistory: [historyEvent]
          });
        }
      } catch (saveErr) {
        if (saveErr.code === 11000) {
          console.error('Duplicate invite key (employee bulk row):', row.email, saveErr.keyPattern, saveErr.keyValue);
          if (deliveryStatus === 'email_sent') emailSentCount--;
          invalidRows.push({ rowNum: row.rowNum, email: row.email, error: 'A pending invitation already exists for this email.' });
          continue;
        }
        throw saveErr;
      }

      results.push({
        _id: invite._id,
        name: invite.name,
        email: invite.email,
        deliveryStatus,
        errorMessage,
        expiresAt: invite.expiresAt,
        ...(deliveryStatus === 'email_sent' ? {} : { inviteLink })
      });
    }

    // Onboarding: a successful manager/employee batch completes the team step.
    if (companyId && (projectId || (projectIds && projectIds.length > 0))) {
      for (const pid of (projectIds && projectIds.length > 0 ? projectIds : [projectId])) {
        if (!pid) continue;
        try {
          await onboardingService.markStep({
            companyId,
            projectId: pid,
            step: 'teamInvites',
            status: 'completed'
          });
        } catch (onboardingErr) {
          console.error('Unable to mark team invite step from bulk send:', onboardingErr);
        }
      }
    }

    await AuditLog.create({
      actor: {
        userId: actorId,
        name: req.user?.name || req.user?.email || 'Admin',
        email: req.user?.email || 'admin@bper.test'
      },
      action: 'BULK_INVITATIONS_CREATED',
      targetType: 'EmployeeInvite',
      targetId: String(companyId),
      description: `Bulk created ${results.length} ${cleanRole} invitation(s) for ${companyDoc?.name || companyId} (${emailSentCount} emailed).`,
      metadata: {
        newValue: {
          companyId: String(companyId),
          projectIds,
          role: cleanRole,
          created: results.length,
          emailSent: emailSentCount
        }
      }
    });

    return res.status(201).json({
      message: `Created ${results.length} invitation(s)${emailSentCount > 0 ? `; ${emailSentCount} emailed` : ''}.`,
      created: results.length,
      failed: invalidRows.length,
      expiresInDays: expiryDays,
      results,
      invalidRows
    });
  } catch (err) {
    console.error('sendInvites error:', err);
    if (err.code === 11000) {
      return res.status(409).json({ message: 'A pending invitation already exists for one of the supplied emails. Resend or revoke it from Access & Invitations.' });
    }
    return res.status(500).json({ message: err.message });
  }
};

// Backwards-compatible alias: the legacy confirm endpoint now sends immediately.
const confirmInvites = async (req, res) => sendInvites(req, res);

const resendInvite = async (req, res) => {
  return resendEnterpriseInvite(req, res);
};

const markInviteCopied = async (req, res) => {
  const inv = await EmployeeInvite.findById(req.params.id);
  if (inv) {
    inv.deliveryStatus = 'link_copied';
    inv.linkCopiedAt = new Date();
    await inv.save();
  }
  return res.json({ success: true });
};

const confirmInviteShared = async (req, res) => {
  const inv = await EmployeeInvite.findById(req.params.id);
  if (inv) {
    inv.deliveryStatus = 'manually_shared';
    inv.manuallySharedAt = new Date();
    await inv.save();
  }
  return res.json({ success: true });
};

const getInviteStatus = async (req, res) => {
  const companyId = req.tenantScope?.companyId || req.tenant?.companyId;
  const projectId = req.tenantScope?.projectId || req.tenant?.projectId;
  const invites = await EmployeeInvite.find({
    ...(companyId && { companyId }),
    ...(projectId && { projectId })
  }).sort({ createdAt: -1 });
  return res.json(invites);
};

module.exports = {
  createEnterpriseInvite,
  createBulkEnterpriseInvites,
  listPlatformInvites,
  revokeInvite,
  resendEnterpriseInvite,
  getInviteByToken,
  requestEmailVerification,
  verifyEmailCode,
  registerViaInvite,
  uploadInviteList,
  confirmInvites,
  sendInvites,
  resendInvite,
  markInviteCopied,
  confirmInviteShared,
  getInviteStatus
};
