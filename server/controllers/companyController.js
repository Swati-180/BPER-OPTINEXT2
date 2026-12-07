const mongoose = require('mongoose');
const crypto = require('crypto');
const Company = require('../models/Company');
const Project = require('../models/Project');
const CompanyMembership = require('../models/CompanyMembership');
const UserProjectMembership = require('../models/UserProjectMembership');
const User = require('../models/User');
const EmployeeInvite = require('../models/EmployeeInvite');
const AuditLog = require('../models/AuditLog');
const WDTSubmission = require('../models/WDTSubmission');
const SystemConfig = require('../models/SystemConfig');
const { isEmailConfigured, sendInviteEmail } = require('../utils/emailService');
const {
  getInviteExpiryDays,
  buildExpiryDate,
  formatExpiryLabel
} = require('../utils/inviteExpiry');

const FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:3001';

function hashInviteToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

/**
 * POST /api/companies
 * Create a new company tenant. (Super Admin only)
 */
const createCompany = async (req, res) => {
  try {
    const { name, code, description, domain } = req.body;

    if (!name || !code) {
      return res.status(400).json({ message: 'Company Name and Code are required.' });
    }

    const cleanCode = String(code).trim().toUpperCase();
    const cleanName = String(name).trim();

    // Check unique code
    const existing = await Company.findOne({ code: cleanCode });
    if (existing) {
      return res.status(409).json({ message: `A company with code "${cleanCode}" already exists.` });
    }

    const actorId = req.user.userId || req.user.id || req.user._id;

    const company = await Company.create({
      name: cleanName,
      code: cleanCode,
      description: description ? String(description).trim() : '',
      domain: domain ? String(domain).trim().toLowerCase() : '',
      isActive: true,
      createdBy: actorId
    });

    return res.status(201).json({
      message: 'Company created successfully.',
      company
    });
  } catch (error) {
    console.error('createCompany error:', error);
    return res.status(500).json({ message: 'Failed to create company.', error: error.message });
  }
};

/**
 * GET /api/companies
 * List companies with optional search, status filtering, and pagination.
 */
const listCompanies = async (req, res) => {
  try {
    const userRole = String(req.user.role || '').toLowerCase();
    const actorId = req.user.userId || req.user.id || req.user._id;

    const { search, status, page, limit, includeArchived } = req.query;

    let baseFilter = {};

    // By default, ordinary business views strictly exclude archived companies
    if (includeArchived === 'true' && userRole === 'super_admin') {
      if (status === 'archived') {
        baseFilter.$or = [{ status: 'archived' }, { isArchivedDemo: true }, { isActive: false }];
      }
    } else {
      baseFilter.status = { $ne: 'archived' };
      baseFilter.isArchivedDemo = { $ne: true };
      baseFilter.isActive = true;
    }

    if (userRole !== 'super_admin') {
      // Company Admin: only companies with active membership
      const memberships = await CompanyMembership.find({
        userId: actorId,
        role: 'company_admin',
        isActive: true,
        isArchivedDemo: { $ne: true }
      }).select('companyId');

      const companyIds = memberships.map(m => m.companyId);
      baseFilter._id = { $in: companyIds };
    }

    if (search && search.trim()) {
      const q = search.trim();
      const regex = new RegExp(q, 'i');
      const searchConditions = [
        { name: regex },
        { code: regex },
        { domain: regex },
        { description: regex }
      ];
      if (baseFilter.$or) {
        baseFilter.$and = [{ $or: baseFilter.$or }, { $or: searchConditions }];
        delete baseFilter.$or;
      } else {
        baseFilter.$or = searchConditions;
      }
    }

    const total = await Company.countDocuments(baseFilter);

    let query = Company.find(baseFilter).sort({ createdAt: -1 });

    if (page && limit) {
      const pageNum = Math.max(1, parseInt(page, 10));
      const limitNum = Math.max(1, parseInt(limit, 10));
      query = query.skip((pageNum - 1) * limitNum).limit(limitNum);
    }

    const companies = await query;

    return res.json({
      companies,
      total,
      page: page ? parseInt(page, 10) : 1,
      limit: limit ? parseInt(limit, 10) : total
    });
  } catch (error) {
    console.error('listCompanies error:', error);
    return res.status(500).json({ message: 'Failed to list companies.', error: error.message });
  }
};

/**
 * GET /api/companies/:id
 * Get company details.
 */
const getCompanyById = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Invalid company ID.' });
    }

    const company = await Company.findById(id);
    if (!company) {
      return res.status(404).json({ message: 'Company not found.' });
    }

    const userRole = String(req.user.role || '').toLowerCase();
    const { includeArchived } = req.query;
    if ((company.status === 'archived' || company.isArchivedDemo || !company.isActive) && !(userRole === 'super_admin' && includeArchived === 'true')) {
      return res.status(404).json({ message: 'Company is archived and not accessible in active views.' });
    }

    return res.json({ company });
  } catch (error) {
    console.error('getCompanyById error:', error);
    return res.status(500).json({ message: 'Failed to retrieve company.', error: error.message });
  }
};

/**
 * PATCH /api/companies/:id
 * Update company details (name, description, domain).
 */
const updateCompany = async (req, res) => {
  try {
    const { id } = req.params;
    const { name, description, domain } = req.body;

    const company = await Company.findById(id);
    if (!company) {
      return res.status(404).json({ message: 'Company not found.' });
    }

    const userRole = String(req.user.role || '').toLowerCase();
    const { includeArchived } = req.query;
    if ((company.status === 'archived' || company.isArchivedDemo || !company.isActive) && !(userRole === 'super_admin' && includeArchived === 'true')) {
      return res.status(404).json({ message: 'Company is archived and not accessible in active views.' });
    }

    if (name) company.name = name.trim();
    if (description !== undefined) company.description = description.trim();
    if (domain !== undefined) company.domain = domain.trim().toLowerCase();
    await company.save();

    return res.json({ message: 'Company updated successfully.', company });
  } catch (error) {
    console.error('updateCompany error:', error);
    return res.status(500).json({ message: 'Failed to update company.', error: error.message });
  }
};

/**
 * PATCH /api/companies/:id/status
 * Activate or deactivate company. (Super Admin only)
 */
const setCompanyStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { isActive } = req.body;

    if (typeof isActive !== 'boolean') {
      return res.status(400).json({ message: 'isActive boolean flag is required.' });
    }

    const company = await Company.findById(id);
    if (!company) {
      return res.status(404).json({ message: 'Company not found.' });
    }

    const userRole = String(req.user.role || '').toLowerCase();
    const { includeArchived } = req.query;
    if ((company.status === 'archived' || company.isArchivedDemo || !company.isActive) && !(userRole === 'super_admin' && includeArchived === 'true')) {
      return res.status(404).json({ message: 'Company is archived and not accessible in active views.' });
    }

    company.isActive = isActive;
    await company.save();

    return res.json({
      message: `Company ${isActive ? 'activated' : 'deactivated'} successfully.`,
      company
    });
  } catch (error) {
    console.error('setCompanyStatus error:', error);
    return res.status(500).json({ message: 'Failed to set company status.', error: error.message });
  }
};

/**
 * POST /api/companies/:id/administrators
 * Assign a company administrator or update project creation permissions.
 */
const assignCompanyAdmin = async (req, res) => {
  try {
    const { id: companyId } = req.params;
    const { userId, email, name, role = 'company_admin', canCreateProjects = true } = req.body;

    const company = await Company.findById(companyId);
    if (!company) {
      return res.status(404).json({ message: 'Company not found.' });
    }

    let targetUser = null;
    if (userId && mongoose.Types.ObjectId.isValid(userId)) {
      targetUser = await User.findById(userId);
    } else if (email) {
      const cleanEmail = String(email).trim().toLowerCase();
      targetUser = await User.findOne({ email: cleanEmail });
      if (!targetUser) {
        // Create user placeholder account for this administrator
        targetUser = await User.create({
          name: name ? String(name).trim() : cleanEmail.split('@')[0],
          email: cleanEmail,
          password: 'BperTempPassword' + Math.random().toString(36).slice(-6) + '!',
          role: 'admin',
          isActive: true
        });
      }
    }

    if (!targetUser) {
      return res.status(400).json({ message: 'A valid userId or email is required.' });
    }

    if (!['company_admin', 'project_admin'].includes(role)) {
      return res.status(400).json({ message: 'Invalid company membership role.' });
    }

    const actorId = req.user.userId || req.user.id || req.user._id;

    // Check existing active membership
    let membership = await CompanyMembership.findOne({ companyId, userId: targetUser._id });
    if (membership) {
      membership.role = role;
      membership.canCreateProjects = canCreateProjects;
      membership.isActive = true;
      membership.deactivatedAt = null;
      membership.deactivatedBy = null;
      await membership.save();
    } else {
      membership = await CompanyMembership.create({
        companyId,
        userId: targetUser._id,
        role,
        canCreateProjects,
        isActive: true,
        createdBy: actorId
      });
    }

    return res.status(200).json({
      message: 'Company administrator assigned successfully.',
      membership
    });
  } catch (error) {
    console.error('assignCompanyAdmin error:', error);
    return res.status(500).json({ message: 'Failed to assign company administrator.', error: error.message });
  }
};

/**
 * GET /api/companies/:id/administrators
 * List administrators for a company.
 */
const listCompanyAdmins = async (req, res) => {
  try {
    const { id: companyId } = req.params;
    const { includeInactive, role } = req.query;

    const filter = { companyId };
    if (!includeInactive) {
      filter.isActive = true;
    }
    if (role && ['company_admin', 'project_admin', 'member'].includes(String(role))) {
      filter.role = String(role);
    }

    const memberships = await CompanyMembership.find(filter)
      .populate('userId', 'name email designation role isActive')
      .sort({ createdAt: -1 });

    return res.json({ administrators: memberships });
  } catch (error) {
    console.error('listCompanyAdmins error:', error);
    return res.status(500).json({ message: 'Failed to list company administrators.', error: error.message });
  }
};

/**
 * PATCH /api/companies/:companyId/administrators/:adminId/status
 * Deactivate or reactivate an administrator's company membership without deleting their account.
 */
const setCompanyAdminStatus = async (req, res) => {
  try {
    const { companyId, adminId } = req.params;
    const { isActive } = req.body;

    if (typeof isActive !== 'boolean') {
      return res.status(400).json({ message: 'isActive boolean flag is required.' });
    }

    const actorId = req.user.userId || req.user.id || req.user._id;

    let membership = null;
    if (mongoose.Types.ObjectId.isValid(adminId)) {
      membership = await CompanyMembership.findOne({
        _id: adminId,
        companyId
      });
    }

    if (!membership && mongoose.Types.ObjectId.isValid(adminId)) {
      membership = await CompanyMembership.findOne({
        userId: adminId,
        companyId
      });
    }

    if (!membership) {
      return res.status(404).json({ message: 'Company administrator membership not found.' });
    }

    const updateDoc = {
      isActive,
      ...(isActive
        ? { reactivatedAt: new Date(), reactivatedBy: actorId }
        : { deactivatedAt: new Date(), deactivatedBy: actorId })
    };
    if (!membership.createdBy) {
      updateDoc.createdBy = actorId;
    }

    const updatedMembership = await CompanyMembership.findByIdAndUpdate(
      membership._id,
      { $set: updateDoc },
      { new: true }
    );

    if (!isActive && membership.role === 'project_admin') {
      await UserProjectMembership.updateMany(
        {
          companyId,
          userId: membership.userId,
          role: 'project_admin',
          isActive: true
        },
        {
          $set: {
            isActive: false,
            deactivatedAt: new Date(),
            deactivatedBy: actorId
          }
        }
      );
    }

    return res.json({
      message: `Administrator membership ${isActive ? 'reactivated' : 'deactivated'} successfully.`,
      membership: updatedMembership
    });
  } catch (error) {
    console.error('setCompanyAdminStatus error:', error);
    return res.status(500).json({ message: 'Failed to update administrator status.', error: error.message });
  }
};

/**
 * POST /api/companies/:companyId/administrators/:adminId/replace
 * Replace an existing administrator with a new administrator under the exact company.
 */
const replaceCompanyAdmin = async (req, res) => {
  try {
    const { companyId, adminId } = req.params;
    const { newAdminEmail, newAdminName, canCreateProjects = true } = req.body;

    if (!newAdminEmail) {
      return res.status(400).json({ message: 'New administrator email is required.' });
    }

    const actorId = req.user.userId || req.user.id || req.user._id;

    // Find and deactivate old membership
    let oldMembership = await CompanyMembership.findOne({ _id: adminId, companyId });
    if (!oldMembership && mongoose.Types.ObjectId.isValid(adminId)) {
      oldMembership = await CompanyMembership.findOne({ userId: adminId, companyId });
    }

    if (oldMembership) {
      const oldUpdate = {
        isActive: false,
        deactivatedAt: new Date(),
        deactivatedBy: actorId
      };
      if (!oldMembership.createdBy) oldUpdate.createdBy = actorId;
      await CompanyMembership.findByIdAndUpdate(oldMembership._id, { $set: oldUpdate });
    }

    // Find or create new target user
    const cleanEmail = String(newAdminEmail).trim().toLowerCase();
    let newTargetUser = await User.findOne({ email: cleanEmail });
    if (!newTargetUser) {
      newTargetUser = await User.create({
        name: newAdminName ? String(newAdminName).trim() : cleanEmail.split('@')[0],
        email: cleanEmail,
        password: 'BperTempPassword' + Math.random().toString(36).slice(-6) + '!',
        role: 'admin',
        isActive: true
      });
    }

    // Assign new membership
    let newMembership = await CompanyMembership.findOne({ companyId, userId: newTargetUser._id });
    if (newMembership) {
      const targetUpdate = {
        role: 'company_admin',
        canCreateProjects,
        isActive: true,
        deactivatedAt: null,
        deactivatedBy: null
      };
      if (!newMembership.createdBy) targetUpdate.createdBy = actorId;
      newMembership = await CompanyMembership.findByIdAndUpdate(
        newMembership._id,
        { $set: targetUpdate },
        { new: true }
      );
    } else {
      newMembership = await CompanyMembership.create({
        companyId,
        userId: newTargetUser._id,
        role: 'company_admin',
        canCreateProjects,
        isActive: true,
        createdBy: actorId
      });
    }

    return res.json({
      message: `Administrator replaced successfully with ${cleanEmail}.`,
      membership: newMembership
    });
  } catch (error) {
    console.error('replaceCompanyAdmin error:', error);
    return res.status(500).json({ message: 'Failed to replace company administrator.', error: error.message });
  }
};

/**
 * GET /api/companies/stats/overview
 * Overview metrics for Super Admin Dashboard
 */
const getGovernanceStats = async (req, res) => {
  try {
    const [
      activeCompaniesCount,
      archivedCompaniesCount,
      activeProjectsCount,
      archivedProjectsCount,
      totalAdmins,
      totalManagers,
      totalEmployees,
      projectCountsByCompany,
      adminCountsByCompany
    ] = await Promise.all([
      Company.countDocuments({ status: { $ne: 'archived' }, isActive: true }),
      Company.countDocuments({ $or: [{ status: 'archived' }, { isActive: false }, { isArchivedDemo: true }] }),
      Project.countDocuments({ status: { $ne: 'archived' }, isArchivedDemo: { $ne: true } }),
      Project.countDocuments({ $or: [{ status: 'archived' }, { isArchivedDemo: true }] }),
      CompanyMembership.countDocuments({ role: 'company_admin', isActive: true, isArchivedDemo: { $ne: true } }),
      UserProjectMembership.countDocuments({ role: 'manager', isActive: true, isArchivedDemo: { $ne: true } }),
      UserProjectMembership.countDocuments({ role: 'employee', isActive: true, isArchivedDemo: { $ne: true } }),
      Project.aggregate([
        { $match: { status: { $ne: 'archived' }, isArchivedDemo: { $ne: true } } },
        { $group: { _id: '$companyId', count: { $sum: 1 } } }
      ]),
      CompanyMembership.aggregate([
        { $match: { role: 'company_admin', isActive: true, isArchivedDemo: { $ne: true } } },
        { $group: { _id: '$companyId', count: { $sum: 1 } } }
      ])
    ]);

    const projectCountsMap = {};
    projectCountsByCompany.forEach(item => {
      if (item._id) projectCountsMap[item._id.toString()] = item.count;
    });

    const adminCountsMap = {};
    adminCountsByCompany.forEach(item => {
      if (item._id) adminCountsMap[item._id.toString()] = item.count;
    });

    return res.json({
      // Enterprise primary counts represent ACTIVE non-archived entities
      totalCompanies: activeCompaniesCount,
      activeCompanies: activeCompaniesCount,
      inactiveCompanies: archivedCompaniesCount,
      archivedCompanies: archivedCompaniesCount,
      totalProjects: activeProjectsCount,
      activeProjects: activeProjectsCount,
      archivedProjects: archivedProjectsCount,
      totalAdmins,
      totalManagers,
      totalEmployees,
      totalWorkforce: totalManagers + totalEmployees,
      projectCountsMap,
      adminCountsMap
    });
  } catch (error) {
    console.error('getGovernanceStats error:', error);
    return res.status(500).json({ message: 'Failed to retrieve governance stats', error: error.message });
  }
};

/**
 * Helper: Validate that all requested projectIds exist, are active/non-archived, and belong to companyId.
 */
async function validateCompanyProjectsForAssignment(companyId, projectIds = []) {
  if (!Array.isArray(projectIds)) {
    return { ok: false, status: 400, message: 'projectIds must be an array of project IDs.' };
  }

  const normalizedIds = Array.from(new Set(projectIds.map(id => String(id).trim()).filter(Boolean)));
  for (const pid of normalizedIds) {
    if (!mongoose.Types.ObjectId.isValid(pid)) {
      return { ok: false, status: 400, message: `Invalid project ID: ${pid}` };
    }
  }

  if (normalizedIds.length === 0) {
    return { ok: true, projectIds: [], projects: [] };
  }

  const projects = await Project.find({
    _id: { $in: normalizedIds },
    companyId,
    status: { $ne: 'archived' },
    isArchivedDemo: { $ne: true }
  });

  if (projects.length !== normalizedIds.length) {
    return {
      ok: false,
      status: 400,
      message: 'One or more selected projects are invalid, archived, or do not belong to this company.'
    };
  }

  return { ok: true, projectIds: normalizedIds, projects };
}

/**
 * Helper: Synchronize project_admin UserProjectMembership rows for a user within a company.
 * Preserves existing non-project_admin memberships outside the selected project_admin set only
 * when deactivating project_admin memberships, and reactivates/creates selected projects cleanly.
 */
async function syncCompanyProjectAdminMemberships({ companyId, userId, targetProjectIds, actorId }) {
  const targetSet = new Set(targetProjectIds.map(id => String(id)));

  // 1. Activate or create UserProjectMembership for every selected project
  for (const pid of targetSet) {
    const existing = await UserProjectMembership.findOne({ projectId: pid, userId });
    if (existing) {
      const updateSet = {
        companyId,
        role: 'project_admin',
        isActive: true,
        formAccessGranted: true,
        deactivatedAt: null,
        deactivatedBy: null,
        reactivatedAt: new Date(),
        reactivatedBy: actorId
      };
      if (!existing.createdBy) {
        updateSet.createdBy = actorId;
      }
      await UserProjectMembership.findByIdAndUpdate(
        existing._id,
        { $set: updateSet }
      );
    } else {
      await UserProjectMembership.create({
        companyId,
        projectId: pid,
        userId,
        role: 'project_admin',
        formAccessGranted: true,
        isActive: true,
        createdBy: actorId
      });
    }
  }

  // 2. Deactivate any existing active project_admin memberships in this company NOT in targetSet
  const activeProjectAdminRows = await UserProjectMembership.find({
    companyId,
    userId,
    role: 'project_admin',
    isActive: true
  });

  for (const row of activeProjectAdminRows) {
    if (!targetSet.has(String(row.projectId))) {
      await UserProjectMembership.findByIdAndUpdate(row._id, {
        $set: {
          isActive: false,
          deactivatedAt: new Date(),
          deactivatedBy: actorId
        }
      });
    }
  }
}

/**
 * Helper: Build activation summary fields from a user record and latest EmployeeInvite.
 * Never exposes password hashes or raw tokens.
 */
function formatActivationState(userDoc, latestInvite) {
  const isPendingActivation = Boolean(userDoc?.isRosterOnly || !userDoc?.password);
  const mustChangePassword = Boolean(!isPendingActivation && userDoc?.mustChangePassword);
  return {
    accountStatus: isPendingActivation
      ? 'pending_activation'
      : mustChangePassword
        ? 'password_change_required'
        : 'active',
    mustChangePassword,
    pendingActivation: isPendingActivation
      ? {
          inviteId: latestInvite ? String(latestInvite._id) : null,
          deliveryStatus: latestInvite?.deliveryStatus || 'pending',
          errorMessage: latestInvite?.errorMessage || '',
          sentAt: latestInvite?.sentAt || null,
          expiresAt: latestInvite?.expiresAt || null
        }
      : null
  };
}

/**
 * Helper: Cryptographically strong random temporary password (16 chars, mixed classes).
 * Returned ONCE to Super Admin; never stored or logged in plain text.
 */
function generateStrongTemporaryPassword(length = 16) {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%^&*-_=+';
  const all = upper + lower + digits + symbols;
  const pick = (charset) => charset[crypto.randomInt(0, charset.length)];

  const chars = [pick(upper), pick(lower), pick(digits), pick(symbols)];
  while (chars.length < length) {
    chars.push(pick(all));
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }
  return chars.join('');
}

/**
 * Helper: Sanitize user document for API responses (strips password hash).
 */
function sanitizeProjectAdminUser(userDoc) {
  if (!userDoc) return null;
  const { password, ...safeUser } = userDoc;
  return safeUser;
}

/**
 * Helper: Generate or refresh a secure, single-use activation invite with the
 * configured lifetime for a newly created Project Admin account and send an
 * activation email (no plain-text password).
 */
async function createOrRefreshProjectAdminActivationInvite({ company, targetUser, projects, actorId }) {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashInviteToken(rawToken);
  const expiryDays = await getInviteExpiryDays();
  const expiresAt = buildExpiryDate(expiryDays);
  const activationLink = `${FRONTEND_URL}/register/${rawToken}`;
  const projectIds = projects.map(p => p._id);
  const projectNames = projects.map(p => `${p.name} (${p.code})`);

  let deliveryStatus = 'delivery_failed';
  let errorMessage = '';

  if (isEmailConfigured()) {
    try {
      const emailRes = await sendInviteEmail({
        email: targetUser.email,
        name: targetUser.name,
        inviteLink: activationLink,
        companyName: company.name,
        projectNames,
        role: 'project_admin',
        expiryDays
      });
      if (emailRes.sent) {
        deliveryStatus = 'email_sent';
      } else {
        deliveryStatus = 'delivery_failed';
        errorMessage = emailRes.reason || 'Email delivery unavailable';
      }
    } catch (mailErr) {
      deliveryStatus = 'delivery_failed';
      errorMessage = mailErr.message;
    }
  } else {
    deliveryStatus = 'link_copied';
    errorMessage = '';
  }

  let invite = await EmployeeInvite.findOne({
    companyId: company._id,
    role: 'project_admin',
    $or: [{ targetUserId: targetUser._id }, { email: targetUser.email }],
    registrationStatus: { $in: ['not_registered', 'expired'] },
    status: { $ne: 'revoked' }
  }).sort({ createdAt: -1 });

  if (!invite) {
    // Fallback: any scoped invite for this user/company/role (e.g. revoked) is reused, not duplicated.
    invite = await EmployeeInvite.findOne({
      companyId: company._id,
      role: 'project_admin',
      $or: [{ targetUserId: targetUser._id }, { email: targetUser.email }]
    }).sort({ createdAt: -1 });
  }

  const historyEvent = {
    channel: 'email',
    event: deliveryStatus === 'email_sent' ? 'sent' : 'failed',
    timestamp: new Date(),
    errorMessage,
    adminId: actorId
  };

  if (invite) {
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
        reason: 'resend'
      });
    }
    invite.name = targetUser.name;
    invite.email = targetUser.email;
    invite.targetUserId = targetUser._id;
    invite.projectId = projectIds[0] || null;
    invite.projectIds = projectIds;
    invite.tokenHash = tokenHash;
    invite.expiresAt = expiresAt;
    invite.deliveryStatus = deliveryStatus;
    invite.registrationStatus = 'not_registered';
    invite.registeredAt = null;
    invite.revokedAt = null;
    invite.revokedBy = null;
    invite.manuallySharedAt = null;
    invite.errorMessage = errorMessage;
    invite.sentAt = deliveryStatus === 'email_sent' ? new Date() : invite.sentAt;
    invite.deliveryHistory.push(historyEvent);
    await invite.save();
  } else {
    invite = await EmployeeInvite.create({
      companyId: company._id,
      projectId: projectIds[0] || null,
      projectIds,
      name: targetUser.name,
      email: targetUser.email,
      role: 'project_admin',
      tokenHash,
      expiresAt,
      deliveryStatus,
      registrationStatus: 'not_registered',
      errorMessage,
      uploadedBy: actorId,
      targetUserId: targetUser._id,
      sentAt: deliveryStatus === 'email_sent' ? new Date() : null,
      deliveryHistory: [historyEvent]
    });
  }

  return {
    status: 'pending_activation',
    inviteId: String(invite._id),
    emailSent: deliveryStatus === 'email_sent',
    deliveryStatus,
    deliveryError: errorMessage,
    expiresAt: invite.expiresAt,
    expiresInDays: expiryDays,
    activationLink: deliveryStatus === 'email_sent' ? null : activationLink
  };
}

/**
 * Helper: Build formatted Project Admin summary for a single user within a company.
 */
async function buildProjectAdminSummaryForCompany(companyId, userId) {
  const [userDoc, compMem, projMems] = await Promise.all([
    User.findById(userId).select('name email role designation department isActive isRosterOnly mustChangePassword password').lean(),
    CompanyMembership.findOne({ companyId, userId, role: 'project_admin' }).lean(),
    UserProjectMembership.find({
      companyId,
      userId,
      role: 'project_admin',
      isActive: true
    })
      .populate('projectId', 'name code department status isArchivedDemo')
      .sort({ createdAt: -1 })
      .lean()
  ]);

  const latestInvite = userDoc
    ? await EmployeeInvite.findOne({
        companyId,
        role: 'project_admin',
        $or: [{ targetUserId: userId }, { email: userDoc.email }],
        registrationStatus: { $ne: 'revoked' },
        status: { $ne: 'revoked' }
      })
        .sort({ createdAt: -1 })
        .lean()
    : null;

  const activeProjects = (projMems || [])
    .filter(pm => pm.projectId && pm.projectId.status !== 'archived' && !pm.projectId.isArchivedDemo)
    .map(pm => ({
      _id: pm.projectId._id,
      name: pm.projectId.name,
      code: pm.projectId.code,
      department: pm.projectId.department,
      status: pm.projectId.status
    }));

  const activationState = formatActivationState(userDoc, latestInvite);

  return {
    user: sanitizeProjectAdminUser(userDoc),
    companyMembershipId: compMem?._id || null,
    canCreateProjects: Boolean(compMem?.canCreateProjects),
    isActive: compMem ? Boolean(compMem.isActive) : activeProjects.length > 0,
    accountStatus: activationState.accountStatus,
    mustChangePassword: activationState.mustChangePassword,
    pendingActivation: activationState.pendingActivation,
    assignedProjects: activeProjects,
    assignedProjectIds: activeProjects.map(p => String(p._id)),
    createdAt: compMem?.createdAt || projMems?.[0]?.createdAt || null
  };
}

/**
 * GET /api/companies/:companyId/project-admins
 * List all Project Admins in a company along with their assigned projects,
 * active projects of the company, and eligible existing platform users. (Super Admin only)
 */
const listCompanyProjectAdmins = async (req, res) => {
  try {
    const { companyId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(companyId)) {
      return res.status(400).json({ message: 'Invalid company ID.' });
    }

    const company = await Company.findById(companyId).lean();
    if (!company) {
      return res.status(404).json({ message: 'Company not found.' });
    }

    const [allCompanyMemberships, allCompanyProjectMemberships] = await Promise.all([
      CompanyMembership.find({ companyId }).select('userId').lean(),
      UserProjectMembership.find({ companyId }).select('userId').lean()
    ]);
    const companyUserIds = [...new Set(
      [...allCompanyMemberships, ...allCompanyProjectMemberships].map(m => String(m.userId)).filter(Boolean)
    )];

    const [companyProjects, compMemberships, projMemberships, candidateUsers] = await Promise.all([
      Project.find({
        companyId,
        status: { $ne: 'archived' },
        isArchivedDemo: { $ne: true }
      })
        .select('name code department status description createdAt')
        .sort({ name: 1 })
        .lean(),
      CompanyMembership.find({ companyId, role: 'project_admin' })
        .populate('userId', 'name email role designation department isActive isRosterOnly mustChangePassword password')
        .sort({ createdAt: -1 })
        .lean(),
      UserProjectMembership.find({ companyId, role: 'project_admin', isActive: true })
        .populate('userId', 'name email role designation department isActive isRosterOnly mustChangePassword password')
        .populate('projectId', 'name code department status isArchivedDemo')
        .sort({ createdAt: -1 })
        .lean(),
      User.find({
        _id: { $in: companyUserIds },
        isVacant: { $ne: true },
        isArchivedDemo: { $ne: true },
        isRosterOnly: { $ne: true },
        password: { $exists: true, $ne: '' },
        email: { $exists: true, $ne: '' }
      })
        .select('name email role designation department isActive')
        .sort({ name: 1 })
        .lean()
    ]);

    const rawUsers = [];
    for (const cm of compMemberships) {
      if (cm.userId) rawUsers.push(cm.userId);
    }
    for (const pm of projMemberships) {
      if (pm.userId) rawUsers.push(pm.userId);
    }
    const rawUserIds = Array.from(new Set(rawUsers.map(u => String(u._id))));
    const rawEmails = Array.from(new Set(rawUsers.map(u => u.email).filter(Boolean)));
    const openInvites = rawUserIds.length > 0
      ? await EmployeeInvite.find({
          companyId,
          role: 'project_admin',
          $or: [
            { targetUserId: { $in: rawUserIds } },
            { email: { $in: rawEmails } }
          ],
          registrationStatus: { $ne: 'revoked' },
          status: { $ne: 'revoked' }
        })
          .sort({ createdAt: -1 })
          .lean()
      : [];

    const inviteByUserKey = new Map();
    for (const inv of openInvites) {
      if (inv.targetUserId && !inviteByUserKey.has(String(inv.targetUserId))) {
        inviteByUserKey.set(String(inv.targetUserId), inv);
      }
      if (inv.email && !inviteByUserKey.has(inv.email)) {
        inviteByUserKey.set(inv.email, inv);
      }
    }

    const adminMap = new Map();

    for (const cm of compMemberships) {
      if (!cm.userId) continue;
      const uid = String(cm.userId._id);
      const latestInv = inviteByUserKey.get(uid) || inviteByUserKey.get(cm.userId.email) || null;
      const actState = formatActivationState(cm.userId, latestInv);
      adminMap.set(uid, {
        user: sanitizeProjectAdminUser(cm.userId),
        companyMembershipId: cm._id,
        canCreateProjects: Boolean(cm.canCreateProjects),
        isActive: Boolean(cm.isActive),
        accountStatus: actState.accountStatus,
        mustChangePassword: actState.mustChangePassword,
        pendingActivation: actState.pendingActivation,
        assignedProjects: [],
        assignedProjectIds: [],
        createdAt: cm.createdAt || null
      });
    }

    for (const pm of projMemberships) {
      if (!pm.userId || !pm.projectId) continue;
      if (pm.projectId.status === 'archived' || pm.projectId.isArchivedDemo) continue;
      const uid = String(pm.userId._id);
      if (!adminMap.has(uid)) {
        const latestInv = inviteByUserKey.get(uid) || inviteByUserKey.get(pm.userId.email) || null;
        const actState = formatActivationState(pm.userId, latestInv);
        adminMap.set(uid, {
          user: sanitizeProjectAdminUser(pm.userId),
          companyMembershipId: null,
          canCreateProjects: false,
          isActive: true,
          accountStatus: actState.accountStatus,
          mustChangePassword: actState.mustChangePassword,
          pendingActivation: actState.pendingActivation,
          assignedProjects: [],
          assignedProjectIds: [],
          createdAt: pm.createdAt || null
        });
      }
      const entry = adminMap.get(uid);
      const pid = String(pm.projectId._id);
      if (!entry.assignedProjectIds.includes(pid)) {
        entry.assignedProjectIds.push(pid);
        entry.assignedProjects.push({
          _id: pm.projectId._id,
          name: pm.projectId.name,
          code: pm.projectId.code,
          department: pm.projectId.department,
          status: pm.projectId.status
        });
      }
    }

    // Merge eligible governance users (admin/manager) with any existing project_admin users
    const candidateMap = new Map();
    for (const u of candidateUsers) {
      candidateMap.set(String(u._id), u);
    }
    for (const u of rawUsers) {
      if (u && u._id && !candidateMap.has(String(u._id)) && u.email && !u.isRosterOnly) {
        candidateMap.set(String(u._id), {
          _id: u._id,
          name: u.name,
          email: u.email,
          role: u.role,
          designation: u.designation,
          department: u.department,
          isActive: u.isActive
        });
      }
    }

    return res.json({
      projectAdmins: Array.from(adminMap.values()),
      companyProjects,
      candidateUsers: Array.from(candidateMap.values())
    });
  } catch (error) {
    console.error('listCompanyProjectAdmins error:', error);
    return res.status(500).json({ message: 'Failed to list project admins.', error: error.message });
  }
};

/**
 * Shared Helper: Validate user input and target user BEFORE creating/assigning a Project Admin.
 */
async function resolveAndValidateProjectAdminTarget({ userId, email, name }) {
  let targetUser = null;
  let isNew = false;

  if (userId) {
    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return { ok: false, status: 400, message: 'Invalid userId provided.' };
    }
    targetUser = await User.findById(userId);
    if (!targetUser) {
      return { ok: false, status: 404, message: 'Selected user account was not found.' };
    }
  } else if (email) {
    const cleanEmail = String(email).trim().toLowerCase();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!cleanEmail || !emailRegex.test(cleanEmail)) {
      return { ok: false, status: 400, message: 'A valid email address is required.' };
    }
    targetUser = await User.findOne({ email: cleanEmail });
    if (!targetUser) {
      const displayName = name ? String(name).trim() : '';
      if (!displayName) {
        return { ok: false, status: 400, message: 'Full name is required for a new Project Admin.' };
      }
      isNew = true;
    }
  } else {
    return { ok: false, status: 400, message: 'Please select an existing user or provide an email address.' };
  }

  if (
    targetUser &&
    (targetUser.role === 'super_admin' ||
      targetUser.isVacant ||
      targetUser.role === 'position' ||
      targetUser.isArchivedDemo)
  ) {
    return { ok: false, status: 400, message: 'This account type cannot be assigned as a Project Admin.' };
  }

  return { ok: true, targetUser, isNew };
}

/**
 * Shared Helper: Create/assign Project Admin with Option A ('invite') or Option B ('temp_password').
 */
async function assignProjectAdminInternal({
  company,
  projects,
  userId,
  email,
  name,
  canCreateProjects = false,
  accountSetupMethod = 'invite',
  actorId,
  actorName = 'Super Admin',
  actorEmail = 'superadmin@bper.test',
  preserveExistingProjects = false
}) {
  const setupMethod = String(accountSetupMethod || 'invite').trim().toLowerCase();
  if (!['invite', 'temp_password'].includes(setupMethod)) {
    return { ok: false, status: 400, message: 'Invalid accountSetupMethod. Use "invite" or "temp_password".' };
  }

  const resolved = await resolveAndValidateProjectAdminTarget({ userId, email, name });
  if (!resolved.ok) return resolved;

  const companyId = company._id;
  const projectIds = projects.map(p => String(p._id));
  let targetUser = resolved.targetUser;
  let createdNewUser = false;
  let temporaryPassword = null;

  const isExistingActiveAccount = Boolean(targetUser && !targetUser.isRosterOnly && targetUser.password);

  if (!targetUser) {
    const cleanEmail = String(email).trim().toLowerCase();
    const displayName = String(name).trim();
    if (setupMethod === 'temp_password') {
      temporaryPassword = generateStrongTemporaryPassword(16);
      targetUser = await User.create({
        name: displayName,
        email: cleanEmail,
        password: temporaryPassword,
        mustChangePassword: true,
        role: 'admin',
        isRosterOnly: false,
        isActive: true,
        formAccessGranted: true
      });
    } else {
      targetUser = await User.create({
        name: displayName,
        email: cleanEmail,
        role: 'admin',
        isRosterOnly: true,
        mustChangePassword: false,
        isActive: true,
        formAccessGranted: true
      });
    }
    createdNewUser = true;
  } else if (!isExistingActiveAccount && setupMethod === 'temp_password') {
    // Pending roster-only account switched to Option B temporary password setup
    temporaryPassword = generateStrongTemporaryPassword(16);
    targetUser.password = temporaryPassword;
    targetUser.mustChangePassword = true;
    targetUser.isRosterOnly = false;
    targetUser.isActive = true;
    targetUser.formAccessGranted = true;
    await targetUser.save();

    await EmployeeInvite.updateMany(
      {
        companyId,
        role: 'project_admin',
        $or: [{ targetUserId: targetUser._id }, { email: targetUser.email }],
        registrationStatus: { $in: ['not_registered', 'expired'] }
      },
      {
        $set: {
          registrationStatus: 'revoked',
          status: 'revoked',
          revokedAt: new Date(),
          revokedBy: actorId,
          tokenHash: null
        }
      }
    );
  }

  // Ensure CompanyMembership exists without downgrading an active company_admin
  const existingCompMem = await CompanyMembership.findOne({ companyId, userId: targetUser._id });
  if (existingCompMem) {
    if (existingCompMem.role !== 'company_admin' || !existingCompMem.isActive) {
      await CompanyMembership.findByIdAndUpdate(existingCompMem._id, {
        $set: {
          role: 'project_admin',
          canCreateProjects: Boolean(canCreateProjects),
          isActive: true,
          deactivatedAt: null,
          deactivatedBy: null,
          reactivatedAt: new Date(),
          reactivatedBy: actorId
        }
      });
    }
  } else {
    await CompanyMembership.create({
      companyId,
      userId: targetUser._id,
      role: 'project_admin',
      canCreateProjects: Boolean(canCreateProjects),
      isActive: true,
      createdBy: actorId
    });
  }

  if (preserveExistingProjects) {
    // Only add/activate requested project(s) without removing existing assignments on other projects
    for (const pid of projectIds) {
      const existing = await UserProjectMembership.findOne({ projectId: pid, userId: targetUser._id });
      if (existing) {
        await UserProjectMembership.findByIdAndUpdate(existing._id, {
          $set: {
            companyId,
            role: 'project_admin',
            isActive: true,
            formAccessGranted: true,
            deactivatedAt: null,
            deactivatedBy: null,
            reactivatedAt: new Date(),
            reactivatedBy: actorId
          }
        });
      } else {
        await UserProjectMembership.create({
          companyId,
          projectId: pid,
          userId: targetUser._id,
          role: 'project_admin',
          formAccessGranted: true,
          isActive: true,
          createdBy: actorId
        });
      }
    }
  } else {
    await syncCompanyProjectAdminMemberships({
      companyId,
      userId: targetUser._id,
      targetProjectIds: projectIds,
      actorId
    });
  }

  let activation = null;
  if (!isExistingActiveAccount && setupMethod === 'invite') {
    activation = await createOrRefreshProjectAdminActivationInvite({
      company,
      targetUser,
      projects,
      actorId
    });
  }

  const summary = await buildProjectAdminSummaryForCompany(companyId, targetUser._id);

  try {
    await AuditLog.create({
      actor: {
        userId: actorId,
        name: actorName,
        email: actorEmail
      },
      action: 'PROJECT_ADMIN_ASSIGNED',
      targetType: 'User',
      targetId: String(targetUser._id),
      description: `Assigned ${targetUser.email} as Project Admin for ${projects.map(p => p.name).join(', ')} in ${company.name}.`,
      metadata: {
        newValue: {
          companyId: String(companyId),
          projectIds,
          accountSetupMethod: isExistingActiveAccount ? 'existing_account' : setupMethod,
          activationEmailSent: activation ? activation.emailSent : null
        }
      }
    });
  } catch (auditErr) {
    console.warn('[Audit Warning]:', auditErr.message);
  }

  let responseMessage;
  if (temporaryPassword) {
    responseMessage = `Created Project Admin "${targetUser.name}" with a one-time temporary password (must be changed on first login) and assigned ${projectIds.length} project(s).`;
  } else if (activation) {
    if (activation.emailSent) {
      responseMessage = `Created Project Admin "${targetUser.name}", assigned ${projectIds.length} project(s), and sent the activation email to ${targetUser.email}.`;
    } else {
      responseMessage = `Created Project Admin "${targetUser.name}" and assigned ${projectIds.length} project(s). Secure ${formatExpiryLabel(activation.expiresInDays)} single-use activation link generated — copy and share it with the user.`;
    }
  } else {
    responseMessage = `Assigned ${projectIds.length} project(s) to existing user "${targetUser.name}" (account and global role preserved).`;
  }

  return {
    ok: true,
    status: createdNewUser ? 201 : 200,
    data: {
      message: responseMessage,
      createdNewUser,
      accountSetupMethod: isExistingActiveAccount ? 'existing_account' : setupMethod,
      temporaryPassword,
      requiresPasswordChange: Boolean(temporaryPassword),
      activation,
      projectAdmin: summary
    }
  };
}

/**
 * POST /api/companies/:companyId/project-admins
 * Assign an existing user (preserving global role and account) or create a new user
 * as a Project Admin for one or multiple specific projects within the company. (Super Admin only)
 */
const assignProjectAdminAccess = async (req, res) => {
  try {
    const { companyId } = req.params;
    const { userId, email, name, projectIds = [], canCreateProjects = false, accountSetupMethod = 'invite' } = req.body;

    if (!mongoose.Types.ObjectId.isValid(companyId)) {
      return res.status(400).json({ message: 'Invalid company ID.' });
    }

    const company = await Company.findById(companyId);
    if (!company || !company.isActive) {
      return res.status(404).json({ message: 'Active company not found.' });
    }

    const projValidation = await validateCompanyProjectsForAssignment(companyId, projectIds);
    if (!projValidation.ok) {
      return res.status(projValidation.status).json({ message: projValidation.message });
    }
    if (projValidation.projectIds.length === 0) {
      return res.status(400).json({ message: 'Please select at least one project for this Project Admin.' });
    }

    const actorId = req.user.userId || req.user.id || req.user._id;
    const result = await assignProjectAdminInternal({
      company,
      projects: projValidation.projects,
      userId,
      email,
      name,
      canCreateProjects,
      accountSetupMethod,
      actorId,
      actorName: req.user.name || 'Super Admin',
      actorEmail: req.user.email || 'superadmin@bper.test',
      preserveExistingProjects: false
    });

    if (!result.ok) {
      return res.status(result.status).json({ message: result.message });
    }

    return res.status(result.status).json(result.data);
  } catch (error) {
    console.error('assignProjectAdminAccess error:', error);
    return res.status(500).json({ message: 'Failed to assign Project Admin access.', error: error.message });
  }
};

/**
 * PUT /api/companies/:companyId/project-admins/:userId/projects
 * Update (add/remove) assigned projects for a Project Admin in a company. (Super Admin only)
 */
const updateProjectAdminProjects = async (req, res) => {
  try {
    const { companyId, userId } = req.params;
    const { projectIds = [], canCreateProjects } = req.body;

    if (!mongoose.Types.ObjectId.isValid(companyId) || !mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({ message: 'Invalid companyId or userId.' });
    }

    const [company, targetUser] = await Promise.all([
      Company.findById(companyId),
      User.findById(userId)
    ]);
    if (!company) return res.status(404).json({ message: 'Company not found.' });
    if (!targetUser) return res.status(404).json({ message: 'User not found.' });
    if (targetUser.role === 'super_admin') {
      return res.status(400).json({ message: 'Super Admin accounts cannot be scoped as Project Admins.' });
    }

    const projValidation = await validateCompanyProjectsForAssignment(companyId, projectIds);
    if (!projValidation.ok) {
      return res.status(projValidation.status).json({ message: projValidation.message });
    }

    const actorId = req.user.userId || req.user.id || req.user._id;

    // Update CompanyMembership status (if 0 projects remain, keep company_membership inactive or active?
    // Wait: if Super Admin updates projects to >= 1, ensure company membership is active; if 0, deactivate project access)
    const existingCompMem = await CompanyMembership.findOne({ companyId, userId });
    if (projValidation.projectIds.length > 0) {
      if (existingCompMem) {
        if (existingCompMem.role !== 'company_admin' || !existingCompMem.isActive) {
          const updateSet = {
            role: 'project_admin',
            isActive: true,
            deactivatedAt: null,
            deactivatedBy: null,
            reactivatedAt: new Date(),
            reactivatedBy: actorId
          };
          if (typeof canCreateProjects === 'boolean') {
            updateSet.canCreateProjects = canCreateProjects;
          }
          await CompanyMembership.findByIdAndUpdate(existingCompMem._id, { $set: updateSet });
        }
      } else {
        await CompanyMembership.create({
          companyId,
          userId,
          role: 'project_admin',
          canCreateProjects: Boolean(canCreateProjects),
          isActive: true,
          createdBy: actorId
        });
      }
    } else if (existingCompMem && existingCompMem.role === 'project_admin') {
      const updateSet = {
        isActive: false,
        deactivatedAt: new Date(),
        deactivatedBy: actorId
      };
      if (typeof canCreateProjects === 'boolean') {
        updateSet.canCreateProjects = canCreateProjects;
      }
      await CompanyMembership.findByIdAndUpdate(existingCompMem._id, { $set: updateSet });
    }

    await syncCompanyProjectAdminMemberships({
      companyId,
      userId,
      targetProjectIds: projValidation.projectIds,
      actorId
    });

    // Keep any pending activation invitation in sync so revoked projects cannot be granted upon activation
    const openInvites = await EmployeeInvite.find({
      companyId,
      role: 'project_admin',
      $or: [{ targetUserId: userId }, { email: targetUser.email }],
      registrationStatus: { $in: ['not_registered', 'expired'] },
      status: { $ne: 'revoked' }
    });
    for (const inv of openInvites) {
      if (projValidation.projectIds.length > 0) {
        inv.projectId = projValidation.projectIds[0];
        inv.projectIds = projValidation.projectIds;
      } else {
        if (inv.tokenHash) {
          inv.lifecycleHistory.push({
            tokenHash: inv.tokenHash,
            deliveryStatus: inv.deliveryStatus,
            registrationStatus: inv.registrationStatus,
            sentAt: inv.sentAt,
            expiresAt: inv.expiresAt,
            archivedAt: new Date(),
            reason: 'revoked'
          });
        }
        inv.registrationStatus = 'revoked';
        inv.revokedAt = new Date();
        inv.revokedBy = actorId;
        inv.tokenHash = null;
      }
      await inv.save();
    }

    const summary = await buildProjectAdminSummaryForCompany(companyId, userId);

    try {
      await AuditLog.create({
        actor: {
          userId: actorId,
          name: req.user.name || 'Super Admin',
          email: req.user.email || 'superadmin@bper.test'
        },
        action: 'PROJECT_ADMIN_PROJECTS_UPDATED',
        targetType: 'User',
        targetId: String(userId),
        description: projValidation.projectIds.length > 0
          ? `Updated project access for ${targetUser.email} in ${company.name} to: ${projValidation.projects.map(p => p.name).join(', ')}.`
          : `Removed all Project Admin project assignments for ${targetUser.email} in ${company.name}.`,
        metadata: {
          newValue: {
            companyId: String(companyId),
            projectIds: projValidation.projectIds
          }
        }
      });
    } catch (auditErr) {
      console.warn('[Audit Warning]:', auditErr.message);
    }

    return res.json({
      message: projValidation.projectIds.length > 0
        ? `Updated project assignments for "${targetUser.name}" (${projValidation.projectIds.length} project(s) assigned).`
        : `Revoked all project assignments for "${targetUser.name}" in ${company.name}.`,
      projectAdmin: summary
    });
  } catch (error) {
    console.error('updateProjectAdminProjects error:', error);
    return res.status(500).json({ message: 'Failed to update Project Admin project assignments.', error: error.message });
  }
};

/**
 * DELETE /api/companies/:companyId/project-admins/:userId
 * Revoke all Project Admin access for a user within a company without deleting their account. (Super Admin only)
 */
const revokeProjectAdminAccess = async (req, res) => {
  try {
    const { companyId, userId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(companyId) || !mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({ message: 'Invalid companyId or userId.' });
    }

    const [company, targetUser] = await Promise.all([
      Company.findById(companyId),
      User.findById(userId)
    ]);
    if (!company) return res.status(404).json({ message: 'Company not found.' });
    if (!targetUser) return res.status(404).json({ message: 'User not found.' });

    const actorId = req.user.userId || req.user.id || req.user._id;
    const now = new Date();

    const projResult = await UserProjectMembership.updateMany(
      {
        companyId,
        userId,
        role: 'project_admin',
        isActive: true
      },
      {
        $set: {
          isActive: false,
          deactivatedAt: now,
          deactivatedBy: actorId
        }
      }
    );

    const compResult = await CompanyMembership.updateMany(
      {
        companyId,
        userId,
        role: 'project_admin',
        isActive: true
      },
      {
        $set: {
          isActive: false,
          deactivatedAt: now,
          deactivatedBy: actorId
        }
      }
    );

    if ((projResult.modifiedCount || 0) === 0 && (compResult.modifiedCount || 0) === 0) {
      return res.status(404).json({ message: 'No active Project Admin assignments found for this user in this company.' });
    }

    // Revoke any pending activation invitations for this user in this company
    const openInvites = await EmployeeInvite.find({
      companyId,
      role: 'project_admin',
      $or: [{ targetUserId: userId }, { email: targetUser.email }],
      registrationStatus: { $in: ['not_registered', 'expired'] },
      status: { $ne: 'revoked' }
    });
    for (const inv of openInvites) {
      if (inv.tokenHash) {
        inv.lifecycleHistory.push({
          tokenHash: inv.tokenHash,
          deliveryStatus: inv.deliveryStatus,
          registrationStatus: inv.registrationStatus,
          sentAt: inv.sentAt,
          expiresAt: inv.expiresAt,
          archivedAt: now,
          reason: 'revoked'
        });
      }
      inv.registrationStatus = 'revoked';
      inv.revokedAt = now;
      inv.revokedBy = actorId;
      inv.tokenHash = null;
      await inv.save();
    }

    try {
      await AuditLog.create({
        actor: {
          userId: actorId,
          name: req.user.name || 'Super Admin',
          email: req.user.email || 'superadmin@bper.test'
        },
        action: 'PROJECT_ADMIN_REVOKED',
        targetType: 'User',
        targetId: String(userId),
        description: `Revoked all Project Admin access for ${targetUser.email} in ${company.name}.`,
        metadata: {
          newValue: {
            companyId: String(companyId),
            revokedProjectCount: projResult.modifiedCount || 0
          }
        }
      });
    } catch (auditErr) {
      console.warn('[Audit Warning]:', auditErr.message);
    }

    return res.json({
      message: `Revoked Project Admin access for "${targetUser.name}" in ${company.name}.`
    });
  } catch (error) {
    console.error('revokeProjectAdminAccess error:', error);
    return res.status(500).json({ message: 'Failed to revoke Project Admin access.', error: error.message });
  }
};

/**
 * POST /api/companies/:companyId/project-admins/:userId/resend-activation
 * Resend (and regenerate) the secure single-use activation link for a pending Project Admin. (Super Admin only)
 */
const resendProjectAdminActivation = async (req, res) => {
  try {
    const { companyId, userId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(companyId) || !mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({ message: 'Invalid companyId or userId.' });
    }

    const [company, targetUser, compMem, activeProjMems] = await Promise.all([
      Company.findById(companyId),
      User.findById(userId),
      CompanyMembership.findOne({ companyId, userId, role: 'project_admin', isActive: true }),
      UserProjectMembership.find({ companyId, userId, role: 'project_admin', isActive: true })
        .populate('projectId', 'name code status isArchivedDemo')
    ]);

    if (!company || !company.isActive) {
      return res.status(404).json({ message: 'Active company not found.' });
    }
    if (!targetUser) {
      return res.status(404).json({ message: 'Project Admin user not found.' });
    }

    const activeProjects = (activeProjMems || [])
      .map(pm => pm.projectId)
      .filter(p => p && p.status !== 'archived' && !p.isArchivedDemo);

    if (!compMem && activeProjects.length === 0) {
      return res.status(404).json({ message: 'User does not have active Project Admin assignments in this company.' });
    }

    if (!targetUser.isRosterOnly && targetUser.password) {
      return res.status(400).json({ message: 'This user has already activated their account and set a password.' });
    }

    const actorId = req.user.userId || req.user.id || req.user._id;
    const activation = await createOrRefreshProjectAdminActivationInvite({
      company,
      targetUser,
      projects: activeProjects,
      actorId
    });

    const summary = await buildProjectAdminSummaryForCompany(companyId, userId);

    try {
      await AuditLog.create({
        actor: {
          userId: actorId,
          name: req.user.name || 'Super Admin',
          email: req.user.email || 'superadmin@bper.test'
        },
        action: 'PROJECT_ADMIN_ACTIVATION_RESENT',
        targetType: 'User',
        targetId: String(userId),
        description: `Resent activation link for Project Admin ${targetUser.email} in ${company.name} (emailSent=${activation.emailSent}).`,
        metadata: {
          newValue: {
            companyId: String(companyId),
            inviteId: activation.inviteId,
            deliveryStatus: activation.deliveryStatus
          }
        }
      });
    } catch (auditErr) {
      console.warn('[Audit Warning]:', auditErr.message);
    }

    const message = activation.emailSent
      ? `Activation email sent to ${targetUser.email}. Previous activation links are now invalid.`
      : `New ${formatExpiryLabel(activation.expiresInDays)} single-use activation link generated for ${targetUser.email} (previous links invalidated). Copy and share the link below.`;

    return res.json({
      message,
      activation,
      projectAdmin: summary
    });
  } catch (error) {
    console.error('resendProjectAdminActivation error:', error);
    return res.status(500).json({ message: 'Failed to regenerate activation link.', error: error.message });
  }
};

/**
 * GET /api/companies/:companyId/projects/:projectId/inspection
 * Super Admin ONLY: Read-only project inspection summary (project metadata, governance,
 * and aggregate FTE/submission metrics — zero employee PII or individual submissions).
 */
const getProjectInspectionSummary = async (req, res) => {
  try {
    const { companyId, projectId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(companyId) || !mongoose.Types.ObjectId.isValid(projectId)) {
      return res.status(400).json({ message: 'Invalid companyId or projectId.' });
    }

    const [company, project] = await Promise.all([
      Company.findById(companyId).select('name code domain description isActive').lean(),
      Project.findOne({ _id: projectId, companyId }).select('name code department description status createdAt companyId').lean()
    ]);

    if (!company) {
      return res.status(404).json({ message: 'Company not found.' });
    }
    if (!project) {
      return res.status(404).json({ message: 'Project not found under the selected company.' });
    }

    const [companyAdminMems, projectAdminMems, sysConfig, submissions] = await Promise.all([
      CompanyMembership.find({ companyId, role: 'company_admin', isActive: true })
        .populate('userId', 'name email isActive')
        .lean(),
      UserProjectMembership.find({ companyId, projectId, role: 'project_admin', isActive: true })
        .populate('userId', 'name email isActive')
        .lean(),
      SystemConfig.findOne({ companyId, projectId }).select('standardMonthlyHours').lean(),
      WDTSubmission.find({ companyId, projectId }).select('status activities').lean()
    ]);

    const baselineHours = Number(sysConfig?.standardMonthlyHours) || 160;
    let totalHours = 0;
    let totalActivities = 0;
    let approvedCount = 0;
    let underReviewCount = 0;
    let changesRequestedCount = 0;
    let draftCount = 0;

    const towerMap = new Map();
    const deptMap = new Map();
    const activityMap = new Map();

    for (const sub of submissions) {
      const st = String(sub.status || '').toLowerCase();
      if (st === 'approved') approvedCount += 1;
      else if (st === 'under review' || st === 'submitted') underReviewCount += 1;
      else if (st === 'changes requested') changesRequestedCount += 1;
      else draftCount += 1;

      const acts = Array.isArray(sub.activities) ? sub.activities : [];
      for (const act of acts) {
        const hrs = Number(act.monthlyHours ?? act.hours ?? 0);
        if (!Number.isFinite(hrs) || hrs <= 0) continue;
        totalHours += hrs;
        totalActivities += 1;

        const tower = String(act.tower || 'Unassigned').trim() || 'Unassigned';
        const dept = String(act.department || project.department || 'Unassigned').trim() || 'Unassigned';
        const actName = String(act.subProcess || act.activityName || act.process || 'Unnamed Activity').trim();

        towerMap.set(tower, (towerMap.get(tower) || 0) + hrs);
        deptMap.set(dept, (deptMap.get(dept) || 0) + hrs);

        const actKey = `${actName}::${tower}::${dept}`;
        const prev = activityMap.get(actKey) || { name: actName, tower, department: dept, monthlyHours: 0 };
        prev.monthlyHours += hrs;
        activityMap.set(actKey, prev);
      }
    }

    const toFte = (hrs) => Number((hrs / baselineHours).toFixed(2));
    const byTower = Array.from(towerMap.entries())
      .map(([name, hours]) => ({ name, monthlyHours: Number(hours.toFixed(1)), fte: toFte(hours) }))
      .sort((a, b) => b.fte - a.fte)
      .slice(0, 10);

    const byDepartment = Array.from(deptMap.entries())
      .map(([name, hours]) => ({ name, monthlyHours: Number(hours.toFixed(1)), fte: toFte(hours) }))
      .sort((a, b) => b.fte - a.fte)
      .slice(0, 10);

    const topActivities = Array.from(activityMap.values())
      .map(a => ({ ...a, monthlyHours: Number(a.monthlyHours.toFixed(1)), fte: toFte(a.monthlyHours) }))
      .sort((a, b) => b.fte - a.fte)
      .slice(0, 10);

    return res.json({
      readOnly: true,
      company,
      project,
      governance: {
        companyAdmins: (companyAdminMems || [])
          .filter(m => m.userId)
          .map(m => ({ _id: m.userId._id, name: m.userId.name, email: m.userId.email })),
        projectAdmins: (projectAdminMems || [])
          .filter(m => m.userId)
          .map(m => ({ _id: m.userId._id, name: m.userId.name, email: m.userId.email }))
      },
      summary: {
        totalSubmissions: submissions.length,
        approvedCount,
        underReviewCount,
        changesRequestedCount,
        draftCount,
        totalHours: Number(totalHours.toFixed(2)),
        totalFte: toFte(totalHours),
        baselineHours,
        totalActivities
      },
      charts: {
        byTower,
        byDepartment,
        topActivities
      }
    });
  } catch (error) {
    console.error('getProjectInspectionSummary error:', error);
    return res.status(500).json({ message: 'Failed to load project inspection summary.' });
  }
};

module.exports = {
  createCompany,
  listCompanies,
  getCompanyById,
  updateCompany,
  setCompanyStatus,
  assignCompanyAdmin,
  listCompanyAdmins,
  setCompanyAdminStatus,
  replaceCompanyAdmin,
  getGovernanceStats,
  listCompanyProjectAdmins,
  assignProjectAdminAccess,
  assignProjectAdminInternal,
  resolveAndValidateProjectAdminTarget,
  updateProjectAdminProjects,
  revokeProjectAdminAccess,
  resendProjectAdminActivation,
  getProjectInspectionSummary
};
