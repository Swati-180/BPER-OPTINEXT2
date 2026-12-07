const WDTSubmission = require('../models/WDTSubmission');
const { getEffectiveStandardMonthlyHours } = require('../services/assumptionsService');
const User = require('../models/User');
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

    if (existing) {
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

    // Scoped submission creation: attach companyId and projectId from verified tenant context if available
    const submissionData = { ...req.body };
    if (req.tenantScope?.companyId) {
      submissionData.companyId = req.tenantScope.companyId;
    }
    if (req.tenantScope?.projectId) {
      submissionData.projectId = req.tenantScope.projectId;
    }

    const record = await WDTSubmission.create(submissionData);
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
    // TEMP-DISABLED (window-date limit): submission enabled for now, always open
    // const date = today.getDate();
    // const isOverride = process.env.FORCE_WINDOW_OPEN === 'true';
    // const isOpen = date >= 20 || isOverride;
    // const daysUntilNext = isOpen ? 0 : 20 - date;
    const isOpen = true;
    const daysUntilNext = 0;
    
    res.json({
      isOpen,
      currentMonth: today.getMonth() + 1,
      currentYear: today.getFullYear(),
      daysUntilNext,
      message: 'Submission Window is Open (Temp Enabled)'
      // TEMP-DISABLED (window-date limit) original message:
      // message: isOpen ? (isOverride ? 'Submission Window is Open (Admin Override)' : 'Submission Window is Open') : `Opens in ${daysUntilNext} days`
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

    // Apply tenant scoping if present in req.tenantScope
    if (req.tenantScope?.companyId) {
      query.companyId = req.tenantScope.companyId;
    }
    if (req.tenantScope?.projectId) {
      query.projectId = req.tenantScope.projectId;
    }

    // Standard filter by department if provided via query param
    if (department && department !== 'All Departments') {
       query['employee.department'] = department;
    }

    // Role-based filtering
    const isAdmin =
      currentUser.role === 'super_admin' ||
      req.isCompanyAdmin === true ||
      req.userProjectRole === 'project_admin' ||
      (!req.userProjectRole && (
        currentUser.role === 'admin' ||
        currentUser.role === 'company_admin' ||
        currentUser.email === 'admin@bper.com'
      ));
    
    if (!isAdmin) {
       if (currentUser.userType === 'manager' || currentUser.role === 'manager') {
         // Managers see their own department OR forms explicitly pending from them
         query['$or'] = [
            { 'employee.department': currentUser.department },
            { pendingFrom: currentUser.name }
         ];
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
    if (!userRole && actorId) {
      const actorDoc = await User.findById(actorId).select('role');
      userRole = String(actorDoc?.role || '').toLowerCase();
    }

    if (userRole === 'super_admin') {
      return res.status(403).json({
        message: 'Forbidden: Super Admin cannot access or review employee WDT submissions.'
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

    submission.status = finalStatus;
    submission.reviewHistory.unshift({
      reviewedAt: new Date(),
      managerName,
      status: finalStatus,
      comment: actualComment
    });
    
    // Provide a way to revert or re-assign pendingFrom if changes requested
    if (finalStatus === 'Changes Requested') {
      submission.pendingFrom = submission.employee.name; // sending it back to employee
    } else if (finalStatus === 'Approved') {
      submission.pendingFrom = 'NA';
    }
    
    await submission.save();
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

module.exports = { 
  submitWDT, 
  getSubmissions, 
  updateSubmissionStatus, 
  getSubmissionByRefId,
  getSubmissionWindowStatus 
};
