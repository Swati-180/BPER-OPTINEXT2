const crypto = require('crypto');
const mongoose = require('mongoose');
const WDTSubmission = require('../models/WDTSubmission');
const WDTFormDraft = require('../models/WDTFormDraft');
const AuditLog = require('../models/AuditLog');
const UserProjectMembership = require('../models/UserProjectMembership');
const { getEffectiveStandardMonthlyHours } = require('../services/assumptionsService');
const User = require('../models/User');

const ALLOW_MULTIPLE_SUBMISSIONS_PER_PERIOD = process.env.ALLOW_MULTIPLE_SUBMISSIONS_PER_PERIOD !== 'false';

async function resolveEffectiveTenantScope(userId, reqTenantScope) {
  const cid = reqTenantScope?.companyId;
  const pid = reqTenantScope?.projectId;
  if (cid && pid && mongoose.Types.ObjectId.isValid(cid) && mongoose.Types.ObjectId.isValid(pid)) {
    return { companyId: cid, projectId: pid };
  }
  if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
    return null;
  }
  const memberships = await UserProjectMembership.find({ userId, isActive: true })
    .select('companyId projectId')
    .lean();
  if (memberships.length === 1 && memberships[0].companyId && memberships[0].projectId) {
    return {
      companyId: memberships[0].companyId,
      projectId: memberships[0].projectId,
    };
  }
  return null;
}
const { logAction } = require('../utils/auditLogger');
const { invalidateScopedReportsCache } = require('./reportsController');
const { invalidateSixBySixCache } = require('./analysisController');

const submitWDT = async (req, res) => {
  try {
    if (String(req.user?.role || '').toLowerCase() === 'super_admin') {
      return res.status(403).json({
        message: 'Forbidden: Super Admin does not have access to employee WDT submissions or employee portal workflows.'
      });
    }
    const { employee, month, year, payload } = req.body;
    
    // TEMP-DISABLED (window-date limit): Check Submission Window (20th to 31st)
    // const today = new Date().getDate();
    // const isOverride = process.env.FORCE_WINDOW_OPEN === 'true';

    // 2. Validate hours against user's configured maximum
    const submittingUser = await User.findOne({
      $or: [
        { employeeId: employee?.employeeId },
        { email: employee?.email?.toLowerCase() }
      ]
    }).select('maxMonthlyHours hasCustomMaxHours role formAccessGranted');

    const isAdmin = submittingUser?.role === 'admin';
    // formAccessGranted=true means admin explicitly allowed this user to submit (even outside window)
    const hasFormAccess = submittingUser?.formAccessGranted === true;

    // TEMP-DISABLED (window-date limit): form submission enabled for now
    // if (today < 20 && !isOverride && !isAdmin && !hasFormAccess) {
    //   return res.status(403).json({ message: 'Submission window is not yet open for this period.' });
    // }

    const standardMonthlyHours = await getEffectiveStandardMonthlyHours();
    const hasExplicitOverride = Boolean(
      submittingUser?.hasCustomMaxHours &&
      Number.isFinite(submittingUser?.maxMonthlyHours) &&
      submittingUser.maxMonthlyHours > 0
    );
    const maxHours = hasExplicitOverride
      ? submittingUser.maxMonthlyHours
      : standardMonthlyHours;

    const rows = Array.isArray(payload?.rows) ? payload.rows : [];

    // Task 2 Integrity Rule: Reject genuinely blank submissions
    // A genuinely blank submission is defined as one with no meaningful activity rows or no valid submitted workload
    const meaningfulRows = rows.filter(r => {
      const hasDescription = Boolean(r.subProcess?.trim() || r.activity?.trim() || r.process?.trim());
      const h = Number(r.timeTakenHoursPerMonth != null ? r.timeTakenHoursPerMonth : r.hours);
      return hasDescription || (Number.isFinite(h) && h > 0);
    });

    if (rows.length === 0 || meaningfulRows.length === 0) {
      return res.status(400).json({
        message: 'Cannot submit a blank form. Please log at least one meaningful activity with valid workload hours.'
      });
    }

    // Phase 4 Validation Rule: Validate numeric hours and reject invalid or negative values
    let totalHours = 0;
    for (const [idx, row] of rows.entries()) {
      const h = Number(row.timeTakenHoursPerMonth != null ? row.timeTakenHoursPerMonth : row.hours);
      if (!Number.isFinite(h) || h < 0) {
        return res.status(400).json({
          message: `Row ${idx + 1}: Activity hours must be a valid non-negative number.`
        });
      }
      totalHours += h;
    }

    if (totalHours <= 0) {
      return res.status(400).json({
        message: 'Cannot submit a blank form with 0 total hours. Please log valid activity workload.'
      });
    }

    // Phase 4 Validation Rule: Enforce configured maximum monthly hours (defaults to 160)
    if (!isAdmin && totalHours > maxHours) {
      return res.status(400).json({
        message: `Total submitted hours (${totalHours.toFixed(1)}h) exceeds your configured monthly limit of ${maxHours}h. Please review your entries.`
      });
    }

    // 3. Check for Duplicates (Allow updates for 'Changes Requested')
    const existing = await WDTSubmission.findOne({ 
      $or: [
        { 'employee.employeeId': employee.employeeId },
        { 'employee.email': employee.email?.toLowerCase() }
      ],
      month, 
      year 
    });

    if (!ALLOW_MULTIPLE_SUBMISSIONS_PER_PERIOD && existing) {
      if (existing.status === 'Approved') {
        return res.status(409).json({ message: `Submission for ${month}/${year} is already approved and locked.` });
      }
      
      if (existing.status === 'Changes Requested') {
        // Perform Update instead of Create
        Object.assign(existing, req.body);
        existing.status = 'Under Review';
        existing.pendingFrom = employee.supervisorName || 'Manager'; // Route to supervisor
        await existing.save();
        invalidateScopedReportsCache();
        invalidateSixBySixCache();

        // Send resubmission notification email
        try {
          const { sendResubmissionEmail } = require('../utils/emailService');
          await sendResubmissionEmail(existing.employee, existing.referenceId);
        } catch (emailErr) {
          console.warn('[Email] Resubmission email failed silently:', emailErr.message);
        }

        return res.status(200).json(existing);
      }

      return res.status(409).json({ message: `A submission for ${month}/${year} already exists and is under review.` });
    }

    // Scoped submission creation: require valid companyId and projectId from verified tenant context
    // or auto-resolve when the user has exactly one active project membership.
    const effectiveScope = await resolveEffectiveTenantScope(req.user?.userId || req.user?.id, req.tenantScope);
    if (!effectiveScope) {
      return res.status(400).json({
        message: 'Active company and project context are required to submit a WDT form.'
      });
    }

    const submittedByUserId = String(req.user?.userId || req.user?.id || '');
    if (!submittedByUserId) {
      return res.status(401).json({ message: 'Authenticated user identity is required to submit a WDT form.' });
    }

    const canonicalizeForHash = (val) => {
      if (val === null || typeof val !== 'object') return val;
      if (Array.isArray(val)) return val.map(canonicalizeForHash);
      const sorted = {};
      for (const key of Object.keys(val).sort()) {
        if (val[key] !== undefined) {
          sorted[key] = canonicalizeForHash(val[key]);
        }
      }
      return sorted;
    };

    const idempotencyKey = req.body?.idempotencyKey || req.headers?.['idempotency-key'];
    const payloadHash = idempotencyKey
      ? 'v1:' +
        crypto
          .createHash('sha256')
          .update(
            JSON.stringify(
              canonicalizeForHash({
                submittedByUserId,
                companyId: String(effectiveScope.companyId),
                projectId: String(effectiveScope.projectId),
                month: Number(month),
                year: Number(year),
                employeeId: employee?.employeeId || '',
                email: (employee?.email || '').toLowerCase(),
                payload: req.body?.payload || {},
              })
            )
          )
          .digest('hex')
      : undefined;

    if (idempotencyKey) {
      const existingByKey = await WDTSubmission.findOne({
        submittedByUserId,
        companyId: effectiveScope.companyId,
        projectId: effectiveScope.projectId,
        idempotencyKey: String(idempotencyKey),
      }).lean();
      if (existingByKey) {
        if (!existingByKey.idempotencyPayloadHash) {
          console.warn('[WDT Submit] Legacy unhashed idempotency match encountered', {
            companyId: effectiveScope.companyId,
            projectId: effectiveScope.projectId,
          });
          return res.status(409).json({
            code: 'IDEMPOTENCY_CONFLICT',
            message: 'A previous submission with this key could not be verified. Please refresh your Form Status to confirm whether it was recorded before retrying.',
          });
        }
        if (existingByKey.idempotencyPayloadHash !== payloadHash) {
          return res.status(409).json({
            code: 'IDEMPOTENCY_PAYLOAD_MISMATCH',
            message: 'This submission key was already used for a different payload. Please check your Form Status to confirm whether your previous attempt was recorded.',
          });
        }
        return res.status(200).json(existingByKey);
      }
    }

    const submissionData = {
      ...req.body,
      submittedByUserId,
      companyId: effectiveScope.companyId,
      projectId: effectiveScope.projectId,
      ...(idempotencyKey ? { idempotencyKey: String(idempotencyKey), idempotencyPayloadHash: payloadHash } : {}),
    };

    let record;
    try {
      record = await WDTSubmission.create(submissionData);
    } catch (createErr) {
      if (createErr?.code === 11000 && idempotencyKey) {
        const raced = await WDTSubmission.findOne({
          submittedByUserId,
          companyId: effectiveScope.companyId,
          projectId: effectiveScope.projectId,
          idempotencyKey: String(idempotencyKey),
        }).lean();
        if (raced) {
          if (!raced.idempotencyPayloadHash) {
            return res.status(409).json({
              code: 'IDEMPOTENCY_CONFLICT',
              message: 'A previous submission with this key could not be verified. Please refresh your Form Status to confirm whether it was recorded before retrying.',
            });
          }
          if (raced.idempotencyPayloadHash !== payloadHash) {
            return res.status(409).json({
              code: 'IDEMPOTENCY_PAYLOAD_MISMATCH',
              message: 'This submission key was already used for a different payload. Please check your Form Status to confirm whether your previous attempt was recorded.',
            });
          }
          return res.status(200).json(raced);
        }
      }
      throw createErr;
    }
    const submitterId = req.user?.userId || req.user?.id;
    if (submitterId) {
      await WDTFormDraft.deleteOne({
        userId: submitterId,
        companyId: effectiveScope.companyId,
        projectId: effectiveScope.projectId,
      }).catch(() => {});
    }
    invalidateScopedReportsCache();
    invalidateSixBySixCache();

    // Send submission confirmation email
    try {
      const { sendSubmissionConfirmationEmail } = require('../utils/emailService');
      await sendSubmissionConfirmationEmail(record.employee, record.referenceId);
    } catch (emailErr) {
      console.warn('[Email] Submission confirmation email failed silently:', emailErr.message);
    }

    res.status(201).json(record);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

const getSubmissionWindowStatus = async (req, res) => {
  try {
    const today = new Date();
    const currentMonth = Number(req.query?.month) || (today.getMonth() + 1);
    const currentYear = Number(req.query?.year) || today.getFullYear();
    const isOpen = true;
    const daysUntilNext = 0;

    const userId = req.user?.userId || req.user?.id;
    const currentUser = userId ? await User.findById(userId).select('employeeId email').lean() : null;
    if (!currentUser) {
      return res.status(401).json({ message: 'Unauthorized' });
    }

    const effectiveScope = await resolveEffectiveTenantScope(currentUser._id, req.tenantScope);
    let existing = null;
    if (effectiveScope?.companyId && effectiveScope?.projectId) {
      const empOr = [];
      if (currentUser.employeeId) empOr.push({ 'employee.employeeId': currentUser.employeeId });
      if (currentUser.email) empOr.push({ 'employee.email': currentUser.email.toLowerCase() });
      if (empOr.length > 0) {
        existing = await WDTSubmission.findOne({
          companyId: effectiveScope.companyId,
          projectId: effectiveScope.projectId,
          month: currentMonth,
          year: currentYear,
          $or: empOr,
        })
          .select('status referenceId month year')
          .lean();
      }
    }

    res.json({
      isOpen,
      currentMonth,
      currentYear,
      daysUntilNext,
      hasSubmitted: ALLOW_MULTIPLE_SUBMISSIONS_PER_PERIOD ? false : Boolean(existing),
      existingStatus: ALLOW_MULTIPLE_SUBMISSIONS_PER_PERIOD ? null : (existing?.status || null),
      referenceId: ALLOW_MULTIPLE_SUBMISSIONS_PER_PERIOD ? null : (existing?.referenceId || null),
      allowMultipleSubmissions: ALLOW_MULTIPLE_SUBMISSIONS_PER_PERIOD,
      month: currentMonth,
      year: currentYear,
      message: 'Submission Window is Open (Temp Enabled)'
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

const getSubmissions = async (req, res) => {
  try {
    const { department } = req.query;
    
    // Fetch the logged-in user to evaluate role and access
    const currentUser = await User.findById(req.user.userId || req.user.id);
    if (!currentUser) return res.status(404).json({ message: 'User not found' });

    if (String(currentUser.role || '').toLowerCase() === 'super_admin') {
      return res.status(403).json({
        message: 'Forbidden: Super Admin does not have access to employee WDT submissions.'
      });
    }

    let query = {};

    // Apply tenant scoping if present in req.tenantScope, or auto-resolve single active membership
    const effectiveScope = await resolveEffectiveTenantScope(currentUser._id, req.tenantScope);
    if (effectiveScope?.companyId) {
      query.companyId = effectiveScope.companyId;
    }
    if (effectiveScope?.projectId) {
      query.projectId = effectiveScope.projectId;
    }

    // Standard filter by department if provided via query param
    if (department && department !== 'All Departments') {
       query['employee.department'] = department;
    }

    const isPersonalView = req.query.mine === 'true' || req.query.mine === '1';

    // Role-based filtering
    const isAdmin =
      !isPersonalView && (
        currentUser.role === 'super_admin' ||
        req.isCompanyAdmin === true ||
        req.userProjectRole === 'project_admin' ||
        (!req.userProjectRole && (
          currentUser.role === 'admin' ||
          currentUser.role === 'company_admin' ||
          currentUser.email === 'admin@bper.com'
        ))
      );
    
    if (!isAdmin) {
       if (!isPersonalView && (req.userProjectRole === 'manager' || currentUser.userType === 'manager' || currentUser.role === 'manager')) {
         // Authorized managers see all submissions within their assigned companyId + projectId scope
       } else {
         // Employees only see their own submissions
         const employeeQuery = [];
         if (currentUser.employeeId) {
           employeeQuery.push({ 'employee.employeeId': currentUser.employeeId });
         }
         if (currentUser.email) {
           employeeQuery.push({ 'employee.email': currentUser.email.toLowerCase() });
         }

         if (employeeQuery.length > 0) {
           query['$or'] = employeeQuery;
         } else {
           // Should not happen if authenticated, but for safety:
           return res.json([]);
         }
       }
    }

    const isSummary = req.query.summary === 'true' || req.query.summary === '1';

    let queryBuilder = WDTSubmission.find(query).sort({ submittedAt: -1 });

    if (isSummary) {
      // In summary mode, slice payload.rows to 1 item to preserve queue comment preview (payload.rows[0]?.comments)
      // while cutting out large unbounded activity rows.
      queryBuilder = queryBuilder.select({
        referenceId: 1,
        submittedAt: 1,
        month: 1,
        year: 1,
        status: 1,
        employee: 1,
        'payload.employee': 1,
        'payload.rows': { $slice: 1 },
        totalHours: 1,
        coreCount: 1,
        supportCount: 1,
        pendingFrom: 1,
        reviewHistory: 1,
        editRequest: 1,
        createdAt: 1,
        updatedAt: 1
      });
    }

    const submissions = await queryBuilder;
    res.json(submissions);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

const updateSubmissionStatus = async (req, res) => {
  try {
    const { referenceId } = req.params;
    let { status, comment, managerName } = req.body;
    
    const submission = await WDTSubmission.findOne({ referenceId });
    if (!submission) return res.status(404).json({ message: 'Submission not found' });

    // Server-side Tenant Authorization: Verify reviewer has active authority in submission's company/project
    const actorId = req.user?.userId || req.user?.id;
    let userRole = String(req.user?.role || '').toLowerCase();
    let userType = String(req.user?.userType || '').toLowerCase();
    if ((!userRole || !userType) && actorId) {
      const actorDoc = await User.findById(actorId).select('role userType').lean();
      if (!userRole) userRole = String(actorDoc?.role || '').toLowerCase();
      if (!userType) userType = String(actorDoc?.userType || '').toLowerCase();
    }
    const projectRole = String(req.userProjectRole || '').toLowerCase();
    const isManagerActor = projectRole === 'manager' || userRole === 'manager' || userType === 'manager';

    if (!isManagerActor) {
      return res.status(403).json({
        message: 'Forbidden: Only assigned Managers can review or approve WDT submissions.'
      });
    }

    if (submission.status !== 'Under Review') {
      return res.status(400).json({
        message: `Invalid status transition: Submission is currently '${submission.status}' and cannot be reviewed.`
      });
    }

    if (!['Approved', 'Changes Requested'].includes(status)) {
      return res.status(400).json({
        message: 'Invalid status. Must be Approved or Changes Requested.'
      });
    }

    if (userRole !== 'super_admin' && req.tenantScope?.projectId && submission.projectId && String(req.tenantScope.projectId) !== String(submission.projectId)) {
      return res.status(403).json({
        message: 'Access denied: Submission does not belong to the active project scope.'
      });
    }

    if (userRole !== 'super_admin' && (submission.companyId || submission.projectId)) {
      const CompanyMembership = require('../models/CompanyMembership');
      const UserProjectMembership = require('../models/UserProjectMembership');

      let hasAuthority = false;
      if (submission.companyId) {
        const isCompAdmin = await CompanyMembership.exists({
          companyId: submission.companyId,
          userId: actorId,
          role: 'company_admin',
          isActive: true
        });
        if (isCompAdmin) hasAuthority = true;
      }

      if (!hasAuthority && submission.projectId) {
        const projMem = await UserProjectMembership.findOne({
          projectId: submission.projectId,
          userId: actorId,
          role: { $in: ['project_admin', 'super_manager', 'manager'] },
          isActive: true
        });
        if (projMem) {
          if (projMem.role === 'project_admin' && submission.companyId) {
            const revokedCompPa = await CompanyMembership.exists({
              companyId: submission.companyId,
              userId: actorId,
              role: 'project_admin',
              isActive: false
            });
            hasAuthority = !revokedCompPa;
          } else {
            hasAuthority = true;
          }
        }
      }

      if (!hasAuthority) {
        return res.status(403).json({
          message: 'Access denied: You do not have review permissions in this company or project.'
        });
      }
    } else if (userRole !== 'super_admin' && !['manager', 'admin', 'company_admin'].includes(userRole)) {
      return res.status(403).json({
        message: 'Insufficient permissions to review submissions.'
      });
    }
    
    // Support granting edit by putting it back to 'Changes Requested' so employee can edit
    let finalStatus = status;
    let actualComment = comment;
    
    if (status === 'Grant Edit') {
       finalStatus = 'Changes Requested';
       actualComment = '[Administrative Unlock] ' + comment;
    }

    // Task 2 Integrity Rule: Do not permit a submission to become approved if genuinely blank
    if (finalStatus === 'Approved') {
      const submissionRows = Array.isArray(submission?.payload?.rows) ? submission.payload.rows : [];
      const submissionHours = Number(submission.totalHours) || 0;
      const meaningfulSubmissionRows = submissionRows.filter(r => {
        const hasDescription = Boolean(r.subProcess?.trim() || r.activity?.trim() || r.process?.trim());
        const h = Number(r.timeTakenHoursPerMonth != null ? r.timeTakenHoursPerMonth : r.hours);
        return hasDescription || (Number.isFinite(h) && h > 0);
      });

      if (submissionRows.length === 0 || meaningfulSubmissionRows.length === 0 || submissionHours <= 0) {
        return res.status(400).json({
          message: 'Cannot approve a genuinely blank submission. Submission must contain logged activities with valid workload hours.'
        });
      }
    }

    const reviewEvent = {
      reviewedAt: new Date(),
      managerName,
      status: finalStatus,
      comment: actualComment,
    };
    const nextPendingFrom =
      finalStatus === 'Changes Requested'
        ? submission.employee.name
        : finalStatus === 'Approved'
          ? 'NA'
          : submission.pendingFrom;

    const updated = await WDTSubmission.findOneAndUpdate(
      { _id: submission._id, referenceId, status: 'Under Review' },
      {
        $set: { status: finalStatus, pendingFrom: nextPendingFrom },
        $push: { reviewHistory: { $each: [reviewEvent], $position: 0 } },
      },
      { new: true, runValidators: true }
    );

    if (!updated) {
      return res.status(409).json({
        message: 'Submission has already been reviewed by another user.',
      });
    }

    invalidateScopedReportsCache();
    invalidateSixBySixCache();

    // Send review notification email to employee
    try {
      const { sendReviewNotificationEmail } = require('../utils/emailService');
      await sendReviewNotificationEmail(submission.employee, submission.referenceId, finalStatus, actualComment, managerName);
    } catch (emailErr) {
      console.warn('[Email] Review notification email failed silently:', emailErr.message);
    }

    // AUDIT LOG
    await logAction({
        req,
        action: status === 'Grant Edit' ? 'FORM_WINDOW_OVERRIDE' : 'SUBMISSION_REVIEWED',
        targetType: 'WDTSubmission',
        targetId: submission._id,
        description: status === 'Grant Edit' ? `Manager ${managerName} unlocked submission ${referenceId}` : `Manager ${managerName} reviewed submission ${referenceId} as ${finalStatus}`,
        prev: { status: submission.status }, 
        next: { status: finalStatus, comment: actualComment }
    });

    res.json(submission);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

const getSubmissionByRefId = async (req, res) => {
  try {
    const { referenceId } = req.params;
    const submission = await WDTSubmission.findOne({ referenceId });
    if (!submission) return res.status(404).json({ message: 'Submission not found' });

    const currentUser = await User.findById(req.user.userId || req.user.id);
    if (!currentUser) return res.status(404).json({ message: 'User not found' });

    const currentRole = String(currentUser.role || '').toLowerCase();
    if (currentRole === 'super_admin') {
      return res.status(403).json({
        message: 'Forbidden: Super Admin does not have access to employee WDT submissions.'
      });
    }

    if (currentRole !== 'super_admin' && req.tenantScope?.projectId && submission.projectId && String(req.tenantScope.projectId) !== String(submission.projectId)) {
      return res.status(403).json({
        message: 'Access denied: Submission does not belong to the active project scope.'
      });
    }

    let isAdmin = currentRole === 'super_admin';
    let isManager = false;

    if (!isAdmin && (submission.companyId || submission.projectId)) {
      const CompanyMembership = require('../models/CompanyMembership');
      const UserProjectMembership = require('../models/UserProjectMembership');

      const isCompAdmin = submission.companyId
        ? await CompanyMembership.exists({
            companyId: submission.companyId,
            userId: currentUser._id,
            role: 'company_admin',
            isActive: true
          })
        : false;

      if (isCompAdmin) {
        isAdmin = true;
      } else if (submission.projectId) {
        const projMem = await UserProjectMembership.findOne({
          projectId: submission.projectId,
          userId: currentUser._id,
          isActive: true
        });
        if (!projMem) {
          return res.status(403).json({
            message: 'Access denied: You do not have permissions in this company or project.'
          });
        }
        if (projMem.role === 'project_admin') {
          const revokedCompPa = submission.companyId
            ? await CompanyMembership.exists({
                companyId: submission.companyId,
                userId: currentUser._id,
                role: 'project_admin',
                isActive: false
              })
            : false;
          if (!revokedCompPa) {
            isAdmin = true;
          }
        } else if (projMem.role === 'super_manager' || projMem.role === 'manager') {
          isManager = true;
        }
      } else {
        return res.status(403).json({
          message: 'Access denied: You do not have permissions in this company or project.'
        });
      }
    } else if (!isAdmin) {
      isAdmin = ['admin', 'company_admin'].includes(currentRole) || currentUser.email === 'admin@bper.com';
      isManager = currentUser.userType === 'manager' || currentRole === 'manager';
    }

    if (!isAdmin && !isManager) {
      const isOwnByEmpId = currentUser.employeeId && submission.employee?.employeeId === currentUser.employeeId;
      const isOwnByEmail = currentUser.email && submission.employee?.email?.toLowerCase() === currentUser.email.toLowerCase();
      if (!isOwnByEmpId && !isOwnByEmail) {
        return res.status(403).json({ message: 'Access denied: You can only view your own submission.' });
      }
    } else if (isManager && !isAdmin) {
      // Manager can view if submission is in their department or explicitly pending from them
      const isSameDept = currentUser.department && submission.employee?.department === currentUser.department;
      const isPending = submission.pendingFrom === currentUser.name;
      const isOwn = (currentUser.employeeId && submission.employee?.employeeId === currentUser.employeeId) ||
                    (currentUser.email && submission.employee?.email?.toLowerCase() === currentUser.email.toLowerCase());
      if (!isSameDept && !isPending && !isOwn) {
        return res.status(403).json({ message: 'Access denied: You can only view submissions in your department or assigned to you.' });
      }
    }

    res.json(submission);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

const getDraft = async (req, res) => {
  try {
    const userId = req.user?.userId || req.user?.id;
    if (!userId) return res.status(401).json({ message: 'Unauthorized' });
    const effectiveScope = await resolveEffectiveTenantScope(userId, req.tenantScope);
    if (!effectiveScope) {
      return res.status(400).json({ message: 'Active company and project context are required.' });
    }
    const today = new Date();
    const month = Number(req.query?.month) || (today.getMonth() + 1);
    const year = Number(req.query?.year) || today.getFullYear();
    const draft = await WDTFormDraft.findOne({
      userId,
      companyId: effectiveScope.companyId,
      projectId: effectiveScope.projectId,
      month,
      year,
    }).lean();
    return res.json({ draft: draft || null });
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
};

const saveDraft = async (req, res) => {
  try {
    const userId = req.user?.userId || req.user?.id;
    if (!userId) return res.status(401).json({ message: 'Unauthorized' });
    const effectiveScope = await resolveEffectiveTenantScope(userId, req.tenantScope);
    if (!effectiveScope) {
      return res.status(400).json({ message: 'Active company and project context are required.' });
    }
    const today = new Date();
    const {
      currentStep = 1,
      payload = {},
      clientUpdatedAt = Date.now(),
      month: bodyMonth,
      year: bodyYear,
    } = req.body || {};
    const month = Number(bodyMonth) || (today.getMonth() + 1);
    const year = Number(bodyYear) || today.getFullYear();
    const draftFilter = {
      userId,
      companyId: effectiveScope.companyId,
      projectId: effectiveScope.projectId,
      month,
      year,
    };
    const existing = await WDTFormDraft.findOne(draftFilter).lean();
    if (existing && Number(clientUpdatedAt) < Number(existing.clientUpdatedAt || 0)) {
      return res.status(409).json({ message: 'Stale autosave ignored.' });
    }
    const updateDoc = { $set: { currentStep, payload, clientUpdatedAt: Number(clientUpdatedAt), month, year } };
    let draft;
    try {
      draft = await WDTFormDraft.findOneAndUpdate(draftFilter, updateDoc, { upsert: true, new: true }).lean();
    } catch (upsertErr) {
      if (upsertErr?.code === 11000) {
        draft = await WDTFormDraft.findOneAndUpdate(draftFilter, updateDoc, { new: true }).lean();
      } else {
        throw upsertErr;
      }
    }
    return res.json({ draft });
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
};

const deleteDraft = async (req, res) => {
  try {
    const userId = req.user?.userId || req.user?.id;
    if (!userId) return res.status(401).json({ message: 'Unauthorized' });
    const effectiveScope = await resolveEffectiveTenantScope(userId, req.tenantScope);
    if (!effectiveScope) {
      return res.status(400).json({ message: 'Active company and project context are required.' });
    }
    const today = new Date();
    const month = Number(req.query?.month) || (today.getMonth() + 1);
    const year = Number(req.query?.year) || today.getFullYear();
    await WDTFormDraft.deleteOne({
      userId,
      companyId: effectiveScope.companyId,
      projectId: effectiveScope.projectId,
      month,
      year,
    });
    return res.json({ deleted: true });
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
};

const requestEditAccess = async (req, res) => {
  try {
    const userId = req.user?.userId || req.user?.id;
    if (!userId) return res.status(401).json({ message: 'Unauthorized' });
    const effectiveScope = await resolveEffectiveTenantScope(userId, req.tenantScope);
    if (!effectiveScope) {
      return res.status(400).json({ message: 'Active company and project context are required.' });
    }
    const { reason, targetArea, details } = req.body || {};
    if (!String(reason || '').trim() || !String(targetArea || '').trim() || !String(details || '').trim()) {
      return res.status(400).json({ message: 'Reason, target process/area, and requested correction details are required.' });
    }

    const currentUser = await User.findById(userId).select('employeeId email name').lean();
    if (!currentUser) return res.status(401).json({ message: 'User not found' });

    const submission = await WDTSubmission.findOne({
      _id: req.params.id,
      companyId: effectiveScope.companyId,
      projectId: effectiveScope.projectId,
    });
    if (!submission) return res.status(404).json({ message: 'Submission not found.' });

    const ownsByUserId = submission.userId && String(submission.userId) === String(userId);
    const ownsByEmpId = currentUser.employeeId && String(submission.employee?.employeeId || '').toUpperCase() === String(currentUser.employeeId).toUpperCase();
    const ownsByEmail = currentUser.email && String(submission.employee?.email || '').toLowerCase() === String(currentUser.email).toLowerCase();
    if (!ownsByUserId && !ownsByEmpId && !ownsByEmail) {
      return res.status(403).json({ message: 'Forbidden: You can only request edit access for your own submission.' });
    }
    if (submission.status === 'Changes Requested') {
      return res.status(409).json({ message: 'This submission is already unlocked for editing.' });
    }
    if (submission.editRequest?.status === 'pending') {
      return res.status(409).json({ message: 'An edit access request is already pending for this submission.' });
    }

    const updated = await WDTSubmission.findOneAndUpdate(
      { _id: submission._id, companyId: effectiveScope.companyId, projectId: effectiveScope.projectId },
      {
        $set: {
          editRequest: {
            status: 'pending',
            reason: String(reason).trim(),
            targetArea: String(targetArea).trim(),
            details: String(details).trim(),
            requestedAt: new Date(),
            requestedBy: currentUser.name || currentUser.email || currentUser.employeeId,
            decidedAt: null,
            decidedBy: '',
            decisionComment: '',
          },
        },
      },
      { new: true }
    ).lean();

    await AuditLog.create({
      actor: {
        userId,
        name: currentUser.name || currentUser.email || 'Employee',
        email: currentUser.email || 'unknown@bper.local',
      },
      action: 'WDT Edit Access Requested',
      targetType: 'WDTSubmission',
      targetId: String(submission._id),
      description: `Employee ${currentUser.employeeId || currentUser.email} requested edit access for ${submission.referenceId} (${submission.month}/${submission.year}): ${String(reason).trim()}`,
    }).catch((auditErr) => {
      console.warn('[WDT Edit Request] AuditLog write failed:', auditErr?.message || auditErr);
    });

    return res.json({ submission: updated });
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
};

const decideEditRequest = async (req, res) => {
  try {
    const userId = req.user?.userId || req.user?.id;
    if (!userId) return res.status(401).json({ message: 'Unauthorized' });
    const effectiveScope = await resolveEffectiveTenantScope(userId, req.tenantScope);
    if (!effectiveScope) {
      return res.status(400).json({ message: 'Active company and project context are required.' });
    }

    const actor = await User.findById(userId).select('role userType name email').lean();
    if (!actor) return res.status(401).json({ message: 'User not found' });
    const isAuthorized =
      req.userProjectRole === 'manager' ||
      actor.role === 'manager' ||
      actor.userType === 'manager';
    if (!isAuthorized) {
      return res.status(403).json({ message: 'Forbidden: Only assigned Managers can decide edit requests.' });
    }

    const { decision, comment = '' } = req.body || {};
    if (!['approve', 'reject'].includes(decision)) {
      return res.status(400).json({ message: 'Invalid decision. Must be approve or reject.' });
    }

    const submission = await WDTSubmission.findOne({
      _id: req.params.id,
      companyId: effectiveScope.companyId,
      projectId: effectiveScope.projectId,
    });
    if (!submission) return res.status(404).json({ message: 'Submission not found.' });
    if (submission.editRequest?.status !== 'pending') {
      return res.status(409).json({ message: 'No pending edit request found for this submission.' });
    }

    const actorName = actor.name || actor.email || 'Manager';
    const now = new Date();
    const nextEditRequest = {
      ...(submission.editRequest?.toObject ? submission.editRequest.toObject() : submission.editRequest || {}),
      status: decision === 'approve' ? 'approved' : 'rejected',
      decidedAt: now,
      decidedBy: actorName,
      decisionComment: String(comment || '').trim(),
    };
    const nextHistoryEntry = decision === 'approve'
      ? {
          reviewedAt: now,
          managerName: actorName,
          status: 'Changes Requested',
          comment: `[Edit Request Approved] ${String(comment || '').trim() || 'Edit access granted.'}`,
        }
      : {
          reviewedAt: now,
          managerName: actorName,
          status: submission.status,
          comment: `[Edit Request Rejected] ${String(comment || '').trim() || 'Edit request declined.'}`,
        };

    const updated = await WDTSubmission.findOneAndUpdate(
      { _id: submission._id, companyId: effectiveScope.companyId, projectId: effectiveScope.projectId },
      {
        $set: {
          editRequest: nextEditRequest,
          ...(decision === 'approve' ? { status: 'Changes Requested' } : {}),
        },
        $push: { reviewHistory: nextHistoryEntry },
      },
      { new: true }
    ).lean();

    await AuditLog.create({
      actor: {
        userId,
        name: actorName,
        email: actor.email || 'unknown@bper.local',
      },
      action: decision === 'approve' ? 'WDT Edit Request Approved' : 'WDT Edit Request Rejected',
      targetType: 'WDTSubmission',
      targetId: String(submission._id),
      description: `${actorName} ${decision === 'approve' ? 'approved' : 'rejected'} edit access for ${submission.referenceId} (${submission.month}/${submission.year}).`,
    }).catch((auditErr) => {
      console.warn('[WDT Edit Decision] AuditLog write failed:', auditErr?.message || auditErr);
    });

    return res.json({ submission: updated });
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
};

module.exports = { 
  submitWDT, 
  getSubmissions, 
  updateSubmissionStatus, 
  getSubmissionByRefId,
  getSubmissionWindowStatus,
  getDraft,
  saveDraft,
  deleteDraft,
  requestEditAccess,
  decideEditRequest,
};
