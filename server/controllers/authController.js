const jwt = require('jsonwebtoken');
const User = require('../models/User');
const WDTSubmission = require('../models/WDTSubmission');
const AdminWhitelist = require('../models/AdminWhitelist');
const CompanyMembership = require('../models/CompanyMembership');
const UserProjectMembership = require('../models/UserProjectMembership');
const Project = require('../models/Project');
const { logAction } = require('../utils/auditLogger');
const { invalidateFitmentSummaryCache } = require('./reportsController');
const { getEffectiveStandardMonthlyHours } = require('../services/assumptionsService');

async function resolveUserMembershipFlags(userId) {
  const empty = { isProjectAdmin: false, projectAdminProjectIds: [], hasManagerMembership: false };
  if (!userId) return empty;
  const [compMems, projMems] = await Promise.all([
    CompanyMembership.find({ userId }).select('companyId role isActive').lean(),
    UserProjectMembership.find({ userId, role: { $in: ['project_admin', 'manager', 'super_manager'] }, isActive: true }).select('projectId companyId role').lean()
  ]);

  if (!projMems || projMems.length === 0) {
    return empty;
  }

  const activeCompSet = new Set(compMems.filter(cm => cm.isActive).map(cm => String(cm.companyId)));
  const deactivatedPaCompSet = new Set(
    compMems.filter(cm => !cm.isActive && cm.role === 'project_admin').map(cm => String(cm.companyId))
  );

  const paCandidateIds = projMems
    .filter(pm => pm.role === 'project_admin' && !(pm.companyId && deactivatedPaCompSet.has(String(pm.companyId)) && !activeCompSet.has(String(pm.companyId))))
    .map(pm => pm.projectId);
  const managerCandidateIds = projMems
    .filter(pm => pm.role === 'manager' || pm.role === 'super_manager')
    .map(pm => pm.projectId);

  const candidateIds = [...new Set([...paCandidateIds, ...managerCandidateIds].map(String))];
  if (candidateIds.length === 0) {
    return empty;
  }

  const activeProjects = await Project.find({
    _id: { $in: candidateIds },
    status: { $ne: 'archived' },
    isArchivedDemo: { $ne: true }
  }).populate('companyId', 'isActive').select('_id companyId').lean();

  const validIdSet = new Set(
    activeProjects
      .filter(p => p.companyId && p.companyId.isActive !== false)
      .map(p => String(p._id))
  );
  const validIds = paCandidateIds.map(String).filter(id => validIdSet.has(id));

  return {
    isProjectAdmin: validIds.length > 0,
    projectAdminProjectIds: validIds,
    hasManagerMembership: managerCandidateIds.some(id => validIdSet.has(String(id)))
  };
}

async function verifyActorCanManageTargetUser(req, targetUserId) {
  const actorRole = String(req.user?.role || '').toLowerCase();
  const actorId = req.user?.userId || req.user?.id || req.user?._id;
  if (!actorId || actorRole === 'super_admin' || actorRole === 'superadmin') {
    return { allowed: true };
  }
  if (req.isCompanyAdmin === true) {
    if (req.tenantScope?.projectId) {
      const inProject = await UserProjectMembership.exists({
        projectId: req.tenantScope.projectId,
        userId: targetUserId,
        isActive: true
      });
      if (!inProject) {
        return { allowed: false, status: 403, message: 'Forbidden: Target user is not an active member of this project.' };
      }
    }
    return { allowed: true };
  }

  if (req.tenantScope?.projectId) {
    const inProject = await UserProjectMembership.exists({
      projectId: req.tenantScope.projectId,
      userId: targetUserId,
      isActive: true
    });
    if (!inProject) {
      return { allowed: false, status: 403, message: 'Forbidden: Target user is not an active member of this project.' };
    }
    return { allowed: true };
  }

  const [actorCompAdmins, actorProjMems] = await Promise.all([
    CompanyMembership.find({ userId: actorId, role: 'company_admin', isActive: true }).select('companyId').lean(),
    UserProjectMembership.find({ userId: actorId, role: { $in: ['project_admin', 'super_manager', 'manager'] }, isActive: true }).select('projectId').lean()
  ]);

  if (actorCompAdmins.length > 0) {
    const compIds = actorCompAdmins.map(c => c.companyId);
    const [inCompMem, inCompProj] = await Promise.all([
      CompanyMembership.exists({ companyId: { $in: compIds }, userId: targetUserId, isActive: true }),
      UserProjectMembership.exists({ companyId: { $in: compIds }, userId: targetUserId, isActive: true })
    ]);
    if (inCompMem || inCompProj) return { allowed: true };
  }

  if (actorProjMems.length > 0) {
    const projIds = actorProjMems.map(p => p.projectId);
    const inProj = await UserProjectMembership.exists({ projectId: { $in: projIds }, userId: targetUserId, isActive: true });
    if (inProj) return { allowed: true };
  }

  return { allowed: false, status: 403, message: 'Forbidden: You do not have permission to manage this user.' };
}

function isMissingValue(value) {
  if (value === null || value === undefined) return true;
  if (typeof value !== 'string') return false;
  const normalized = value.trim().toLowerCase();
  return normalized === '' || normalized === 'na' || normalized === 'n/a';
}

function toTitleCaseWords(value) {
  return value
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ')
    .trim();
}

function inferNameFromEmail(email) {
  const localPart = String(email || '').split('@')[0] || 'User';
  const spaced = localPart.replace(/[._-]+/g, ' ');
  return toTitleCaseWords(spaced) || 'User';
}

function inferBand(role) {
  return role === 'manager' || role === 'admin' ? 'M1' : 'B1';
}

function inferDesignation(role) {
  return role === 'manager' || role === 'admin' ? 'Manager' : 'Employee';
}

async function getNextBperEmployeeId() {
  const existing = await User.find({ employeeId: { $regex: /^BPER-\d+$/ } }, 'employeeId').lean();
  let max = 100;

  existing.forEach((item) => {
    const numericPart = Number(String(item.employeeId).split('-')[1]);
    if (Number.isFinite(numericPart) && numericPart > max) {
      max = numericPart;
    }
  });

  return `BPER-${String(max + 1).padStart(3, '0')}`;
}

const requestAccess = async (req, res) => {
  return res.status(410).json({ message: 'Request access flow is deprecated. Use /api/auth/signup.' });
};

const register = async (req, res) => {
  try {
    const {
      name,
      email,
      password,
      organization = '',
      employeeId,
      designation,
      band,
      client,
      location,
      supervisorName,
      supervisorTitle,
      department,
    } = req.body;
    
    if (!name || !email || !password) {
      return res.status(400).json({ message: 'Name, email, and password are required' });
    }

    // Check whitelist for admin role assignment
    const whitelistedAdmin = await AdminWhitelist.findOne({ email: email.toLowerCase().trim() });
    
    // Employees are strictly invite-only
    if (req.body.role === 'employee') {
      return res.status(403).json({ message: 'Employee accounts are strictly created via email invitations.' });
    }

    // Assign role based on final requirements:
    // Whitelisted -> admin. Non-whitelisted -> manager.
    const role = whitelistedAdmin ? 'admin' : 'manager';
    const formAccessGranted = true;
    
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      return res.status(400).json({ message: 'Please provide a valid email address' });
    }
    
    if (password.length < 6) {
      return res.status(400).json({ message: 'Password must be at least 6 characters' });
    }

    const existing = await User.findOne({ email: email.toLowerCase().trim() });
    if (existing) return res.status(409).json({ message: 'Email already registered.' });

    let resolvedEmployeeId = typeof employeeId === 'string' ? employeeId.trim() : '';
    if (!isMissingValue(resolvedEmployeeId)) {
      const existingEmployeeId = await User.findOne({ employeeId: resolvedEmployeeId });
      if (existingEmployeeId) {
        return res.status(409).json({ message: 'Employee ID already in use.' });
      }
    } else {
      resolvedEmployeeId = await getNextBperEmployeeId();
    }

    const resolvedName = !isMissingValue(name) ? String(name).trim() : inferNameFromEmail(email);

    const user = await User.create({ 
      name: resolvedName,
      email: email.toLowerCase().trim(), 
      password, 
      role, 
      organization: organization.trim(),
      employeeId: resolvedEmployeeId,
      designation: !isMissingValue(designation) ? String(designation).trim() : inferDesignation(role),
      band: !isMissingValue(band) ? String(band).trim().toUpperCase() : inferBand(role),
      client: !isMissingValue(client) ? String(client).trim() : 'US-Client',
      location: !isMissingValue(location) ? String(location).trim() : '',
      supervisorName: !isMissingValue(supervisorName) ? String(supervisorName).trim() : '',
      supervisorTitle: !isMissingValue(supervisorTitle) ? String(supervisorTitle).trim() : '',
      department: !isMissingValue(department) ? String(department).trim() : '',
      isActive: true,
      formAccessGranted
    });

    invalidateFitmentSummaryCache();
    
    const standardMonthlyHours = await getEffectiveStandardMonthlyHours();
    const token = jwt.sign({ userId: user._id }, process.env.JWT_SECRET, { expiresIn: '30d' });

    res.status(201).json({ 
      message: 'User created successfully.', 
      token,
      user: {
        _id: user._id,
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        organization: user.organization,
        department: user.department || user.organization,
        employeeId: user.employeeId,
        designation: user.designation,
        band: user.band,
        location: user.location,
        maxMonthlyHours: user.hasCustomMaxHours ? user.maxMonthlyHours : standardMonthlyHours,
        hasCustomMaxHours: Boolean(user.hasCustomMaxHours),
        effectiveMaxMonthlyHours: user.hasCustomMaxHours ? user.maxMonthlyHours : standardMonthlyHours
      }
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

const login = async (req, res) => {
  try {
    const { email, password } = req.body;
    const user = await User.findOne({ email: email.toLowerCase().trim() });
    
    if (!user) return res.status(401).json({ message: 'Invalid credentials.' });
    if (user.isActive === false) return res.status(403).json({ message: 'Account pending approval.' });
    if (user.isRosterOnly || user.isVacant || user.role === 'position' || !user.password) {
      return res.status(401).json({ message: 'Account is not configured for web login. Please request an invitation.' });
    }

    const isMatch = await user.comparePassword(password);
    if (!isMatch) return res.status(401).json({ message: 'Invalid credentials.' });

    user.lastLoginAt = new Date();
    await user.save();

    const [standardMonthlyHours, membershipFlags] = await Promise.all([
      getEffectiveStandardMonthlyHours(),
      resolveUserMembershipFlags(user._id)
    ]);
    const token = jwt.sign(
      {
        userId: user._id,
        role: user.role,
        email: user.email,
        mustChangePassword: Boolean(user.mustChangePassword)
      },
      process.env.JWT_SECRET,
      { expiresIn: '30d' }
    );

    res.json({
      token,
      mustChangePassword: Boolean(user.mustChangePassword),
      user: {
        _id: user._id,
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        mustChangePassword: Boolean(user.mustChangePassword),
        isProjectAdmin: membershipFlags.isProjectAdmin,
        projectAdminProjectIds: membershipFlags.projectAdminProjectIds,
        hasManagerMembership: membershipFlags.hasManagerMembership,
        organization: user.organization,
        department: user.department || user.organization,
        employeeId: user.employeeId,
        designation: user.designation,
        band: user.band,
        location: user.location,
        maxMonthlyHours: user.hasCustomMaxHours ? user.maxMonthlyHours : standardMonthlyHours,
        hasCustomMaxHours: Boolean(user.hasCustomMaxHours),
        effectiveMaxMonthlyHours: user.hasCustomMaxHours ? user.maxMonthlyHours : standardMonthlyHours
      }
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

const getMe = async (req, res) => {
  try {
    const user = await User.findById(req.user.userId).select('-password');
    if (!user) {
      return res.status(404).json({ message: 'User not found.' });
    }
    const [standardMonthlyHours, membershipFlags] = await Promise.all([
      getEffectiveStandardMonthlyHours(),
      resolveUserMembershipFlags(user._id)
    ]);
    const userObj = user.toObject();
    const hasExplicitOverride = Boolean(
      userObj.hasCustomMaxHours &&
      Number.isFinite(userObj.maxMonthlyHours) &&
      userObj.maxMonthlyHours > 0
    );
    userObj.effectiveMaxMonthlyHours = hasExplicitOverride ? userObj.maxMonthlyHours : standardMonthlyHours;
    userObj.standardMonthlyHours = standardMonthlyHours;
    userObj.mustChangePassword = Boolean(user.mustChangePassword);
    userObj.isProjectAdmin = membershipFlags.isProjectAdmin;
    userObj.projectAdminProjectIds = membershipFlags.projectAdminProjectIds;
    userObj.hasManagerMembership = membershipFlags.hasManagerMembership;
    if (!hasExplicitOverride) {
      userObj.maxMonthlyHours = standardMonthlyHours;
    }
    res.json(userObj);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

const updateMe = async (req, res) => {
  try {
    const user = await User.findById(req.user.userId);
    if (!user) return res.status(404).json({ message: 'User not found.' });

    const allowedFields = [
      'name',
      'designation',
      'location',
      'organization',
      'supervisorName',
      'supervisorTitle',
      'client',
      'band',
      'maxMonthlyHours',
      'department',
    ];

    const previous = {};
    const nextValues = {};

    for (const field of allowedFields) {
      if (!(field in req.body)) continue;

      const value = typeof req.body[field] === 'string' ? req.body[field].trim() : req.body[field];
      previous[field] = user[field] || '';
      user[field] = value;
      nextValues[field] = value;
    }

    if (typeof req.body.name === 'string' && !req.body.name.trim()) {
      return res.status(400).json({ message: 'Name cannot be empty.' });
    }

    await user.save();
    invalidateFitmentSummaryCache();

    await logAction({
      req,
      action: 'PROFILE_UPDATED',
      targetType: 'User',
      targetId: user._id,
      description: `User profile updated: ${Object.keys(nextValues).join(', ') || 'no fields'}`,
      prev: previous,
      next: nextValues,
    });

    return res.json({
      message: 'Profile updated successfully.',
      user: await User.findById(user._id).select('-password'),
    });
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
};

const changeMyPassword = async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;

    if (!currentPassword || !newPassword) {
      return res.status(400).json({ message: 'Current password and new password are required.' });
    }

    if (newPassword.length < 8) {
      return res.status(400).json({ message: 'New password must be at least 8 characters.' });
    }

    if (newPassword === currentPassword) {
      return res.status(400).json({ message: 'New password must be different from your temporary password.' });
    }

    const user = await User.findById(req.user.userId);
    if (!user) return res.status(404).json({ message: 'User not found.' });

    const isMatch = await user.comparePassword(currentPassword);
    if (!isMatch) {
      return res.status(401).json({ message: 'Current password is incorrect.' });
    }

    user.password = newPassword;
    user.mustChangePassword = false;
    await user.save();

    await logAction({
      req,
      action: 'PASSWORD_CHANGED',
      targetType: 'User',
      targetId: user._id,
      description: 'User changed own password.',
    });

    const [standardMonthlyHours, membershipFlags] = await Promise.all([
      getEffectiveStandardMonthlyHours(),
      resolveUserMembershipFlags(user._id)
    ]);

    const freshToken = jwt.sign(
      {
        userId: user._id,
        role: user.role,
        email: user.email,
        mustChangePassword: false
      },
      process.env.JWT_SECRET,
      { expiresIn: '30d' }
    );

    const hasExplicitOverride = Boolean(
      user.hasCustomMaxHours &&
      Number.isFinite(user.maxMonthlyHours) &&
      user.maxMonthlyHours > 0
    );

    return res.json({
      message: 'Password updated successfully.',
      token: freshToken,
      mustChangePassword: false,
      user: {
        _id: user._id,
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        mustChangePassword: false,
        isProjectAdmin: membershipFlags.isProjectAdmin,
        projectAdminProjectIds: membershipFlags.projectAdminProjectIds,
        hasManagerMembership: membershipFlags.hasManagerMembership,
        organization: user.organization,
        department: user.department || user.organization,
        employeeId: user.employeeId,
        designation: user.designation,
        band: user.band,
        location: user.location,
        maxMonthlyHours: hasExplicitOverride ? user.maxMonthlyHours : standardMonthlyHours,
        hasCustomMaxHours: Boolean(user.hasCustomMaxHours),
        effectiveMaxMonthlyHours: hasExplicitOverride ? user.maxMonthlyHours : standardMonthlyHours
      }
    });
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
};

function isExcludedTestAccount(record = {}) {
  const empId = String(record.employeeId || '').trim();
  const email = String(record.email || '').trim().toLowerCase();
  return /^TEST-EMP-/i.test(empId) || email.endsWith('@optinext.test');
}

const getAllUsers = async (req, res) => {
  try {
    const { recordType, role, department, status, search, companyId, projectId, page, limit, includeMemberships } = req.query;

    const baseQuery = {};

    // Global platform accounts (e.g. super_admin) must NEVER be included in ordinary project operational rosters
    baseQuery.role = { $ne: 'super_admin' };

    // Record Type Filter:
    // 'all' | 'login_accounts' | 'operational_staff' | 'vacancies' | 'archived_demos'
    if (recordType === 'login_accounts') {
      baseQuery.isRosterOnly = { $ne: true };
      baseQuery.isVacant = { $ne: true };
      baseQuery.role = { $nin: ['position', 'archived_demo', 'super_admin'] };
      baseQuery.password = { $exists: true, $ne: '' };
    } else if (recordType === 'operational_staff') {
      baseQuery.role = 'employee';
      baseQuery.isVacant = { $ne: true };
      baseQuery.isArchivedDemo = { $ne: true };
      baseQuery.employeeId = { $not: /^TEST-EMP-/i };
      baseQuery.email = { $not: /@optinext\.test$/i };
    } else if (recordType === 'vacancies') {
      baseQuery.$or = [{ role: 'position' }, { isVacant: true }];
    } else if (recordType === 'archived_demos') {
      baseQuery.$or = [{ isArchivedDemo: true }, { role: 'archived_demo' }];
    }

    if (role && role !== 'All') {
      baseQuery.role = role.toLowerCase().trim();
    }

    if (department && department !== 'All') {
      baseQuery.department = department;
    }

    if (status && status !== 'All') {
      baseQuery.isActive = status === 'Active';
    }

    if (search && search.trim()) {
      const q = search.trim();
      const regex = new RegExp(q, 'i');
      baseQuery.$or = [
        { name: regex },
        { employeeId: regex },
        { email: regex },
        { designation: regex },
        { supervisorName: regex }
      ];
    }

    // Scope users by active project membership or query filter
    let activeMemberIds = null;
    const actorRole = String(req.user?.role || '').toLowerCase();
    const isSuperAdminActor = actorRole === 'super_admin' || actorRole === 'superadmin';
    const actorId = req.user?.userId || req.user?.id || req.user?._id;
    const effectiveProjectId = (req.tenantScope && req.tenantScope.projectId) || (projectId && projectId !== 'all' ? projectId : null);
    const effectiveCompanyId = (req.tenantScope && req.tenantScope.companyId) || (companyId && companyId !== 'all' ? companyId : null);

    if (isSuperAdminActor) {
      // Super Admin manages governance roles ONLY (Company Admins & Project Admins), never employee records
      const [govCompMembers, govProjMembers] = await Promise.all([
        CompanyMembership.find({ role: { $in: ['company_admin', 'project_admin'] } }).select('userId').lean(),
        UserProjectMembership.find({ role: 'project_admin' }).select('userId').lean()
      ]);
      const govIdSet = new Set();
      govCompMembers.forEach(m => govIdSet.add(m.userId));
      govProjMembers.forEach(m => govIdSet.add(m.userId));
      baseQuery.$and = baseQuery.$and || [];
      baseQuery.$and.push({
        $or: [
          { role: 'admin' },
          { _id: { $in: Array.from(govIdSet) } }
        ]
      });
    }

    if (effectiveProjectId) {
      const projectMembers = await UserProjectMembership.find({
        projectId: effectiveProjectId,
        isActive: true
      }).select('userId');
      activeMemberIds = projectMembers.map(m => m.userId);
      baseQuery._id = { $in: activeMemberIds };
    } else if (effectiveCompanyId) {
      if (actorId && actorRole !== 'super_admin' && !req.isCompanyAdmin) {
        const isCompAdmin = await CompanyMembership.exists({
          companyId: effectiveCompanyId,
          userId: actorId,
          role: 'company_admin',
          isActive: true
        });
        if (!isCompAdmin) {
          return res.status(403).json({ message: 'Forbidden: Please select an authorized project.' });
        }
      }
      const [compMembers, projMembers] = await Promise.all([
        CompanyMembership.find({ companyId: effectiveCompanyId, isActive: true }).select('userId'),
        UserProjectMembership.find({ companyId: effectiveCompanyId, isActive: true }).select('userId')
      ]);
      const set = new Set();
      compMembers.forEach(m => set.add(m.userId.toString()));
      projMembers.forEach(m => set.add(m.userId.toString()));
      activeMemberIds = Array.from(set);
      baseQuery._id = { $in: activeMemberIds };
    } else if (actorId && actorRole !== 'super_admin' && !req.isCompanyAdmin) {
      // Non-super-admin without explicit projectId: restrict strictly to projects they administer/manage
      const [compAdminMems, actorProjMems] = await Promise.all([
        CompanyMembership.find({ userId: actorId, role: 'company_admin', isActive: true }).select('companyId'),
        UserProjectMembership.find({ userId: actorId, role: { $in: ['project_admin', 'super_manager', 'manager'] }, isActive: true }).select('projectId')
      ]);
      if (compAdminMems.length > 0) {
        const cIds = compAdminMems.map(c => c.companyId);
        const [compMembers, projMembers] = await Promise.all([
          CompanyMembership.find({ companyId: { $in: cIds }, isActive: true }).select('userId'),
          UserProjectMembership.find({ companyId: { $in: cIds }, isActive: true }).select('userId')
        ]);
        const set = new Set();
        compMembers.forEach(m => set.add(m.userId.toString()));
        projMembers.forEach(m => set.add(m.userId.toString()));
        activeMemberIds = Array.from(set);
        baseQuery._id = { $in: activeMemberIds };
      } else {
        const pIds = actorProjMems.map(p => p.projectId);
        const projectMembers = pIds.length > 0
          ? await UserProjectMembership.find({ projectId: { $in: pIds }, isActive: true }).select('userId')
          : [];
        activeMemberIds = projectMembers.map(m => m.userId);
        baseQuery._id = { $in: activeMemberIds };
      }
    }

    const users = await User.find(baseQuery).sort({ createdAt: -1 });

    const allAssignedBperUsers = await User.find({ employeeId: { $regex: /^BPER-\d+$/ } }, 'employeeId').lean();
    const existingBperIds = allAssignedBperUsers
      .map((user) => user.employeeId)
      .map((id) => Number(String(id).split('-')[1]))
      .filter((num) => Number.isFinite(num));

    let nextBperId = (existingBperIds.length > 0 ? Math.max(...existingBperIds) : 100) + 1;

    for (const user of users) {
      // Do not mutate or auto-assign BPER IDs to roster-only records, vacancies, or archived demo accounts
      if (user.isRosterOnly || user.isVacant || user.role === 'position' || user.isArchivedDemo || !user.password) {
        continue;
      }

      let shouldSave = false;

      if (isMissingValue(user.name) && user.email) {
        user.name = inferNameFromEmail(user.email);
        shouldSave = true;
      }

      if (isMissingValue(user.employeeId)) {
        user.employeeId = `BPER-${String(nextBperId).padStart(3, '0')}`;
        nextBperId += 1;
        shouldSave = true;
      }

      if (isMissingValue(user.band)) {
        user.band = inferBand(user.role);
        shouldSave = true;
      }

      if (isMissingValue(user.designation)) {
        user.designation = inferDesignation(user.role);
        shouldSave = true;
      }

      if (isMissingValue(user.client)) {
        user.client = !isMissingValue(user.organization) ? String(user.organization).trim() : 'BU011';
        shouldSave = true;
      }

      if (shouldSave) {
        await user.save();
      }
    }

    // Compute workforce breakdown summary for tabs and metrics scoped by tenant
    let breakdownFilter = {};
    if (activeMemberIds !== null) {
      breakdownFilter._id = { $in: activeMemberIds };
    }

    const [
      authoritativeRosterCount,
      loginAccountsCount,
      operationalStaffCount,
      vacanciesCount,
      projectAdminsCount,
      managersCount,
      archivedDemosCount
    ] = await Promise.all([
      User.countDocuments({ ...breakdownFilter, role: 'employee', isActive: true, isRosterOnly: true, isArchivedDemo: { $ne: true } }),
      User.countDocuments({
        ...breakdownFilter,
        isRosterOnly: { $ne: true },
        isVacant: { $ne: true },
        role: { $nin: ['position', 'archived_demo', 'super_admin'] },
        password: { $exists: true, $ne: '' }
      }),
      User.countDocuments({
        ...breakdownFilter,
        role: 'employee',
        isVacant: { $ne: true },
        isArchivedDemo: { $ne: true },
        employeeId: { $not: /^TEST-EMP-/i },
        email: { $not: /@optinext\.test$/i }
      }),
      User.countDocuments({ ...breakdownFilter, $or: [{ role: 'position' }, { isVacant: true }] }),
      User.countDocuments({ ...breakdownFilter, role: { $in: ['admin', 'project_admin'] }, isVacant: { $ne: true }, isArchivedDemo: { $ne: true } }),
      User.countDocuments({ ...breakdownFilter, role: 'manager', isVacant: { $ne: true }, isArchivedDemo: { $ne: true } }),
      User.countDocuments({ ...breakdownFilter, $or: [{ isArchivedDemo: true }, { role: 'archived_demo' }] })
    ]);

    // Total workforce positions represents actual filled operational positions + marked vacancies
    const totalWorkforcePositions = operationalStaffCount + vacanciesCount;

    const hasAuthoritativeRoster = authoritativeRosterCount > 0;
    const standardMonthlyHours = await getEffectiveStandardMonthlyHours();

    // Populate company and project memberships for user inspection
    const userIds = users.map(u => u._id);

    const [allCompMemberships, allProjMemberships] = await Promise.all([
      CompanyMembership.find({ userId: { $in: userIds }, isActive: true }).populate('companyId', 'name code').lean(),
      UserProjectMembership.find({ userId: { $in: userIds }, isActive: true }).populate('projectId', 'name code department').populate('companyId', 'name code').lean()
    ]);

    const compMap = {};
    for (const cm of allCompMemberships) {
      const uid = cm.userId.toString();
      if (!compMap[uid]) compMap[uid] = [];
      compMap[uid].push({
        _id: cm._id,
        companyId: cm.companyId?._id,
        companyName: cm.companyId?.name,
        companyCode: cm.companyId?.code,
        role: cm.role,
        canCreateProjects: cm.canCreateProjects,
        isActive: cm.isActive
      });
    }

    const projMap = {};
    for (const pm of allProjMemberships) {
      const uid = pm.userId.toString();
      if (!projMap[uid]) projMap[uid] = [];
      projMap[uid].push({
        _id: pm._id,
        projectId: pm.projectId?._id,
        projectName: pm.projectId?.name,
        projectCode: pm.projectId?.code,
        department: pm.projectId?.department,
        companyId: pm.companyId?._id,
        companyName: pm.companyId?.name,
        role: pm.role,
        isActive: pm.isActive
      });
    }

    let sanitizedUsers = users.map((user) => {
      const hasPassword = Boolean(user.password && user.password.length > 0);
      const next = user.toObject();
      delete next.password;
      next.hasPassword = hasPassword;

      const hasExplicitOverride = Boolean(
        next.hasCustomMaxHours &&
        Number.isFinite(next.maxMonthlyHours) &&
        next.maxMonthlyHours > 0
      );
      next.hasCustomMaxHours = hasExplicitOverride;
      next.effectiveMaxMonthlyHours = hasExplicitOverride ? next.maxMonthlyHours : standardMonthlyHours;
      if (!hasExplicitOverride) {
        next.maxMonthlyHours = standardMonthlyHours;
      }

      // Explicitly classify record category
      if (next.isArchivedDemo || next.role === 'archived_demo') {
        next.recordCategory = 'archived_demo';
      } else if (next.isVacant || next.role === 'position') {
        next.recordCategory = 'position';
      } else if (next.isRosterOnly || !hasPassword) {
        next.recordCategory = 'roster_only';
      } else {
        next.recordCategory = 'login_account';
      }
      const uid = String(next._id);
      next.companyMemberships = compMap[uid] || [];
      next.projectMemberships = projMap[uid] || [];

      // Tenant-scoped effective role: privileges derive from memberships, so a
      // global employee promoted to Company Admin must not display as Employee.
      const scopedProjectRole = (expected) => next.projectMemberships.some(pm =>
        pm.role === expected && (effectiveProjectId
          ? String(pm.projectId) === String(effectiveProjectId)
          : !effectiveCompanyId || String(pm.companyId) === String(effectiveCompanyId))
      );
      const scopedCompanyAdmin = next.companyMemberships.some(cm =>
        cm.role === 'company_admin' && (!effectiveCompanyId || String(cm.companyId) === String(effectiveCompanyId))
      );
      const globalRole = String(next.role || '').toLowerCase();
      if (globalRole === 'super_admin' || globalRole === 'superadmin') {
        next.effectiveRole = 'super_admin';
      } else if (next.isArchivedDemo || globalRole === 'archived_demo') {
        next.effectiveRole = 'archived_demo';
      } else if (next.isVacant || globalRole === 'position') {
        next.effectiveRole = 'position';
      } else if (scopedCompanyAdmin) {
        next.effectiveRole = 'company_admin';
      } else if (scopedProjectRole('project_admin')) {
        next.effectiveRole = 'project_admin';
      } else if (scopedProjectRole('super_manager')) {
        next.effectiveRole = 'super_manager';
      } else if (scopedProjectRole('manager')) {
        next.effectiveRole = 'manager';
      } else if (scopedProjectRole('employee')) {
        next.effectiveRole = 'employee';
      } else if (globalRole === 'admin' || globalRole === 'company_admin') {
        next.effectiveRole = 'company_admin';
      } else if (globalRole === 'manager' || globalRole === 'project_admin') {
        next.effectiveRole = globalRole;
      } else {
        next.effectiveRole = 'employee';
      }
      next.primaryCompany = next.companyMemberships[0]?.companyName || (next.projectMemberships[0]?.companyName || 'Unassigned');
      next.primaryProject = next.projectMemberships.map(p => p.projectName).join(', ') || 'Unassigned';
      return next;
    });

    let finalCounts = {
      total: users.length,
      totalWorkforcePositions,
      loginAccounts: loginAccountsCount,
      operationalStaff: operationalStaffCount,
      vacancies: vacanciesCount,
      administrators: projectAdminsCount,
      managers: managersCount,
      archivedDemos: archivedDemosCount
    };

    // Fallback: If no authoritative roster is synced to the users collection,
    // dynamically supplement with unique participants from tenant-scoped WDT submissions
    const hasTenantScope = Boolean(req.tenantScope && (req.tenantScope.projectId || req.tenantScope.companyId));
    let wdtScopeFilter = {};
    if (req.tenantScope?.projectId) {
      wdtScopeFilter.projectId = req.tenantScope.projectId;
    } else if (req.tenantScope?.companyId) {
      wdtScopeFilter.companyId = req.tenantScope.companyId;
    }

    if (!isSuperAdminActor && !hasAuthoritativeRoster && (!hasTenantScope || req.tenantScope?.projectId)) {
      const wdtSubmissions = await WDTSubmission.find(wdtScopeFilter, { employee: 1, submittedAt: 1 })
        .sort({ submittedAt: -1 })
        .lean();
      
      const existingEmpIdSet = new Set(sanitizedUsers.map(u => String(u.employeeId || '').trim()).filter(Boolean));
      const existingEmailSet = new Set(sanitizedUsers.map(u => String(u.email || '').toLowerCase().trim()).filter(Boolean));

      const participantMap = new Map();
      for (const s of wdtSubmissions) {
        const empId = String(s.employee?.employeeId || '').trim();
        if (!empId || participantMap.has(empId)) continue;
        const rawName = String(s.employee?.name || '').trim();
        const isVac = rawName.toLowerCase() === 'vacant';

        participantMap.set(empId, {
          _id: `roster-${empId}`,
          employeeId: empId,
          name: isVac ? `Vacant Position (${empId})` : (rawName || 'Unknown Staff'),
          email: s.employee?.email || `${empId}@demo.optinext.com`,
          department: s.employee?.department || 'Finance & Accounting',
          designation: s.employee?.designation || (isVac ? 'Budgeted Vacant Position' : 'Operational Staff'),
          band: s.employee?.grade || 'L1',
          client: s.employee?.organization || 'BU011',
          location: s.employee?.location || '',
          supervisorName: s.employee?.supervisorName || '',
          supervisorTitle: s.employee?.supervisorTitle || '',
          employeeType: 'Full-time',
          role: isVac ? 'position' : 'employee',
          effectiveRole: isVac ? 'position' : 'employee',
          status: isVac ? 'Inactive' : 'Active',
          recordCategory: isVac ? 'position' : 'roster_only',
          isRosterOnly: true,
          isVacant: isVac,
          isArchivedDemo: false,
          hasPassword: false,
          maxMonthlyHours: standardMonthlyHours,
          hasCustomMaxHours: false,
          effectiveMaxMonthlyHours: standardMonthlyHours,
          source: 'wdt_participants'
        });
      }

      const allParticipants = Array.from(participantMap.values());
      const participantNamedStaff = allParticipants.filter(p => !p.isVacant);
      const operationalParticipants = participantNamedStaff.filter(p => !isExcludedTestAccount(p));
      const participantVacancies = allParticipants.filter(p => p.isVacant);

      finalCounts = {
        total: loginAccountsCount + allParticipants.length,
        totalWorkforcePositions: operationalParticipants.length + participantVacancies.length,
        loginAccounts: loginAccountsCount,
        operationalStaff: operationalParticipants.length,
        vacancies: participantVacancies.length,
        administrators: projectAdminsCount,
        managers: managersCount,
        archivedDemos: archivedDemosCount
      };

      // Filter participant records by requested recordType if applicable
      let supplementalRecords = allParticipants;
      if (recordType === 'login_accounts') {
        supplementalRecords = [];
      } else if (recordType === 'operational_staff') {
        supplementalRecords = operationalParticipants;
      } else if (recordType === 'vacancies') {
        supplementalRecords = participantVacancies;
      } else if (recordType === 'archived_demos') {
        supplementalRecords = [];
      }

      // Filter by role if requested
      if (role && role !== 'All') {
        const normRole = role.toLowerCase().trim();
        supplementalRecords = supplementalRecords.filter(r => r.role === normRole);
      }

      // Filter by department if requested
      if (department && department !== 'All') {
        supplementalRecords = supplementalRecords.filter(r => r.department === department);
      }

      // Filter by status if requested
      if (status && status !== 'All') {
        supplementalRecords = supplementalRecords.filter(r => r.status === status);
      }

      // Filter by search query if requested
      if (search && search.trim()) {
        const q = search.trim().toLowerCase();
        supplementalRecords = supplementalRecords.filter(r =>
          String(r.name || '').toLowerCase().includes(q) ||
          String(r.employeeId || '').toLowerCase().includes(q) ||
          String(r.email || '').toLowerCase().includes(q) ||
          String(r.designation || '').toLowerCase().includes(q)
        );
      }

      // Merge avoiding any duplicate employee IDs with genuine login accounts
      const nonCollidingSupplemental = supplementalRecords.filter(r => !existingEmpIdSet.has(r.employeeId));
      
      if (recordType === 'login_accounts') {
        // Keep sanitizedUsers as login accounts only
      } else if (recordType === 'operational_staff') {
        sanitizedUsers = nonCollidingSupplemental;
      } else if (recordType === 'vacancies') {
        sanitizedUsers = nonCollidingSupplemental;
      } else if (recordType === 'archived_demos') {
        // sanitizedUsers already filtered
      } else {
        // recordType === 'all' or default: combine login accounts + participants
        sanitizedUsers = [...sanitizedUsers, ...nonCollidingSupplemental];
      }
    }

    res.json({
      users: sanitizedUsers,
      counts: finalCounts
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

const updateUser = async (req, res) => {
  try {
    const existingUser = await User.findById(req.params.id);
    if (!existingUser) return res.status(404).json({ message: 'User not found.' });

    const scopeCheck = await verifyActorCanManageTargetUser(req, existingUser._id);
    if (!scopeCheck.allowed) {
      return res.status(scopeCheck.status).json({ message: scopeCheck.message });
    }

    const actorRolePre = String(req.user?.role || '').toLowerCase();
    if (actorRolePre === 'super_admin' || actorRolePre === 'superadmin') {
      const targetIsGov = existingUser.role === 'admin' || existingUser.role === 'super_admin' ||
        Boolean(await CompanyMembership.exists({ userId: existingUser._id, role: { $in: ['company_admin', 'project_admin'] } })) ||
        Boolean(await UserProjectMembership.exists({ userId: existingUser._id, role: 'project_admin' }));
      if (!targetIsGov) {
        return res.status(403).json({
          message: 'Forbidden: Super Admin manages companies, projects, and Company/Project Admins — not employee records.'
        });
      }
    }

    const updateData = { ...req.body };

    // Prevent turning a vacant position or archived demo record into an active operational employee or granting login
    if (existingUser.isVacant || existingUser.role === 'position') {
      if (updateData.role && updateData.role !== 'position') {
        return res.status(400).json({ message: 'Vacant positions cannot be converted directly into user accounts. Please invite the employee.' });
      }
      delete updateData.password;
      delete updateData.isVacant;
    }

    if (existingUser.isArchivedDemo) {
      if (updateData.isActive === true) {
        return res.status(400).json({ message: 'Archived demo accounts cannot be reactivated as active workforce.' });
      }
    }
    
    const actorRole = String(req.user.role || '').toLowerCase();
    const isProjectAdminActor = String(req.userProjectRole || '').toLowerCase() === 'project_admin';
    const isGlobalOrCompanyAdmin = actorRole === 'admin' || actorRole === 'super_admin' || actorRole === 'superadmin' || req.isCompanyAdmin === true;
    const isAuthorizedAdmin = isGlobalOrCompanyAdmin || isProjectAdminActor;

    // Explicitly reject if a non-admin tries to alter the role, or if a project_admin attempts to elevate global User.role
    if (updateData.role && updateData.role !== existingUser.role) {
      if (!isAuthorizedAdmin) {
        return res.status(403).json({ message: 'Only administrators can change user roles.' });
      }
      if (isProjectAdminActor && !isGlobalOrCompanyAdmin && ['admin', 'super_admin', 'superadmin'].includes(String(updateData.role).toLowerCase())) {
        return res.status(403).json({ message: 'Project Admins cannot elevate global administrator roles.' });
      }
    }

    if (!isAuthorizedAdmin) {
      delete updateData.role;
      // Non-admins cannot alter employee monthly hour limits or overrides
      delete updateData.maxMonthlyHours;
      delete updateData.hasCustomMaxHours;
    } else {
      // Admin update of monthly hours and override flag
      if (updateData.hasCustomMaxHours !== undefined) {
        updateData.hasCustomMaxHours = Boolean(updateData.hasCustomMaxHours);
      }
      if (updateData.maxMonthlyHours !== undefined) {
        if (updateData.maxMonthlyHours === null || updateData.maxMonthlyHours === '' || updateData.maxMonthlyHours === 0) {
          // Clearing custom limit returns to organization baseline
          updateData.hasCustomMaxHours = false;
        } else {
          const val = Number(updateData.maxMonthlyHours);
          if (Number.isFinite(val) && val >= 1 && val <= 744) {
            updateData.maxMonthlyHours = val;
            if (updateData.hasCustomMaxHours === undefined) {
              updateData.hasCustomMaxHours = true;
            }
          } else {
            return res.status(400).json({ message: 'maxMonthlyHours must be a finite number between 1 and 744.' });
          }
        }
      }
    }

    const user = await User.findByIdAndUpdate(req.params.id, updateData, { new: true }).select('-password');
    invalidateFitmentSummaryCache();
    return res.json({ message: 'User updated.', user });
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
};

const resetUserPassword = async (req, res) => {
  try {
    const { tempPassword } = req.body;
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ message: 'User not found.' });
    const scopeCheck = await verifyActorCanManageTargetUser(req, user._id);
    if (!scopeCheck.allowed) {
      return res.status(scopeCheck.status).json({ message: scopeCheck.message });
    }
    const actorRoleReset = String(req.user?.role || '').toLowerCase();
    if (actorRoleReset === 'super_admin' || actorRoleReset === 'superadmin') {
      const targetIsGov = user.role === 'admin' || user.role === 'super_admin' ||
        Boolean(await CompanyMembership.exists({ userId: user._id, role: { $in: ['company_admin', 'project_admin'] } })) ||
        Boolean(await UserProjectMembership.exists({ userId: user._id, role: 'project_admin' }));
      if (!targetIsGov) {
        return res.status(403).json({
          message: 'Forbidden: Super Admin does not manage employee passwords.'
        });
      }
    }
    user.password = tempPassword;
    await user.save();
    return res.json({ message: 'Password reset successful.' });
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
};

const bulkUpdateUsers = async (req, res) => {
  try {
    const { userIds, action, role } = req.body;
    const actorRole = String(req.user?.role || '').toLowerCase();
    if (actorRole === 'super_admin' || actorRole === 'superadmin') {
      return res.status(403).json({
        message: 'Forbidden: Super Admin does not perform operational workforce bulk updates.'
      });
    }
    const isProjectAdmin = String(req.userProjectRole || '').toLowerCase() === 'project_admin';

    if (action === 'change_role' && actorRole !== 'admin' && actorRole !== 'super_admin') {
      return res.status(403).json({ message: 'Only administrators can change user roles.' });
    }
    if (action === 'change_role' && isProjectAdmin && !req.isCompanyAdmin && actorRole !== 'super_admin' && ['admin', 'super_admin', 'superadmin'].includes(String(role || '').toLowerCase())) {
      return res.status(403).json({ message: 'Project Admins cannot elevate global administrator roles.' });
    }

    let scopedUserIds = Array.isArray(userIds) ? userIds : [];
    if (req.tenantScope?.projectId && actorRole !== 'super_admin') {
      const activeProjectMembers = await UserProjectMembership.find({
        projectId: req.tenantScope.projectId,
        userId: { $in: scopedUserIds },
        isActive: true
      }).select('userId').lean();
      const allowedSet = new Set(activeProjectMembers.map(m => String(m.userId)));
      if (scopedUserIds.some(id => !allowedSet.has(String(id)))) {
        return res.status(403).json({ message: 'Forbidden: One or more target users do not belong to this project.' });
      }
    }

    const query = { _id: { $in: scopedUserIds } };
    if (action === 'deactivate') {
      await User.updateMany(query, { $set: { isActive: false, status: 'deactivated' } });
    } else if (action === 'activate') {
      await User.updateMany(query, { $set: { isActive: true, status: 'active' } });
    } else if (action === 'change_role') {
      await User.updateMany(query, { $set: { role } });
    } else if (action === 'grantFormAccess') {
      // Grant form submission access — bypasses submission window for new users
      await User.updateMany(query, { $set: { formAccessGranted: true } });
    } else if (action === 'revokeFormAccess') {
      await User.updateMany(query, { $set: { formAccessGranted: false } });
    }

    // AUDIT LOG
    await logAction({
        req,
        action: action === 'deactivate' ? 'USER_DEACTIVATED' : action === 'activate' ? 'USER_ACTIVATED' : 'USER_ROLE_CHANGED',
        targetType: 'User',
        targetId: userIds.join(','),
        description: `Bulk ${action} for ${userIds.length} users. ${role ? 'New role: ' + role : ''}`,
        next: { userIds, action, role }
    });

    invalidateFitmentSummaryCache();
    return res.json({ message: 'Bulk update successful.' });
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
};

const uploadUsers = async (req, res) => {
  try {
    const actorRole = String(req.user?.role || '').toLowerCase();
    if (actorRole === 'super_admin' || actorRole === 'superadmin') {
      return res.status(403).json({
        message: 'Forbidden: Super Admin does not upload or manage employee rosters.'
      });
    }
    const { users } = req.body;
    if (!Array.isArray(users)) {
      return res.status(400).json({ message: 'Users array is required.' });
    }

    let added = 0;
    let updated = 0;
    let skipped = 0;
    let failed = 0;
    const errors = [];

    // Intra-file duplicate tracking sets
    const seenEmailsInFile = new Set();
    const seenEmpIdsInFile = new Set();

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    for (const [index, userData] of users.entries()) {
      const rowNum = index + 1;
      try {
        if (!userData || typeof userData !== 'object') {
          skipped++;
          continue;
        }

        const rawName = userData.name != null ? String(userData.name).trim() : '';
        const rawEmail = userData.email != null ? String(userData.email).trim().toLowerCase() : '';
        const rawEmpId = userData.employeeId != null ? String(userData.employeeId).trim() : '';

        // If row is completely empty (no name, email, employee ID, or profile fields)
        const hasAnyField = Boolean(
          rawName || rawEmail || rawEmpId ||
          userData.organization || userData.designation ||
          userData.location || userData.supervisorName
        );
        if (!hasAnyField) {
          skipped++;
          continue;
        }

        // Validate required fields
        if (!rawName) {
          failed++;
          errors.push(`Row ${rowNum}: Name is required.`);
          continue;
        }

        if (!rawEmail) {
          failed++;
          errors.push(`Row ${rowNum}: Email is required.`);
          continue;
        }

        if (!emailRegex.test(rawEmail)) {
          failed++;
          errors.push(`Row ${rowNum}: Invalid email format "${rawEmail}".`);
          continue;
        }

        // Intra-file duplicate detection
        if (seenEmailsInFile.has(rawEmail)) {
          failed++;
          errors.push(`Row ${rowNum}: Duplicate email "${rawEmail}" within upload file.`);
          continue;
        }

        if (rawEmpId && seenEmpIdsInFile.has(rawEmpId)) {
          failed++;
          errors.push(`Row ${rowNum}: Duplicate employee ID "${rawEmpId}" within upload file.`);
          continue;
        }

        seenEmailsInFile.add(rawEmail);
        if (rawEmpId) {
          seenEmpIdsInFile.add(rawEmpId);
        }

        // Dual database resolution
        const userByEmail = await User.findOne({ email: rawEmail });
        const userByEmpId = rawEmpId ? await User.findOne({ employeeId: rawEmpId }) : null;

        // Case 1: Conflict - Employee ID and Email resolve to two distinct users
        if (userByEmail && userByEmpId && !userByEmail._id.equals(userByEmpId._id)) {
          failed++;
          errors.push(
            `Row ${rowNum}: Identifier conflict - Employee ID "${rawEmpId}" belongs to "${userByEmpId.name}", but email "${rawEmail}" belongs to "${userByEmail.name}". Cannot merge distinct records.`
          );
          continue;
        }

        const matchedUser = userByEmail || userByEmpId;

        // Protect vacant positions from modification or conversion
        if (matchedUser && (matchedUser.isVacant || matchedUser.role === 'position')) {
          failed++;
          errors.push(
            `Row ${rowNum}: Employee ID "${rawEmpId || matchedUser.employeeId}" is a vacant position and cannot be modified via bulk user upload.`
          );
          continue;
        }

        // Protect archived demo accounts from modification or reactivation
        if (matchedUser && (matchedUser.isArchivedDemo || matchedUser.role === 'archived_demo')) {
          failed++;
          errors.push(
            `Row ${rowNum}: Employee ID "${rawEmpId || matchedUser.employeeId}" is an archived demo account and cannot be modified via bulk user upload.`
          );
          continue;
        }

        // Case 2: Exact match - Both identifiers resolve to the same user
        if (userByEmail && userByEmpId && userByEmail._id.equals(userByEmpId._id)) {
          userByEmail.name = rawName || userByEmail.name;
          if (userData.organization) userByEmail.organization = userData.organization;
          if (userData.designation) userByEmail.designation = userData.designation;
          if (userData.location) userByEmail.location = userData.location;
          if (userData.supervisorName) userByEmail.supervisorName = userData.supervisorName;
          await userByEmail.save();
          updated++;
          continue;
        }

        // Case 3: Matched by employee ID (email newly provided / linking roster staff)
        if (userByEmpId && !userByEmail) {
          // If existing user already has a different registered email, reject to prevent account hijacking
          if (userByEmpId.email && userByEmpId.email.toLowerCase() !== rawEmail) {
            failed++;
            errors.push(
              `Row ${rowNum}: Employee ID "${rawEmpId}" is already registered to "${userByEmpId.email}". Reassignment to "${rawEmail}" is not permitted.`
            );
            continue;
          }

          // Link newly provided email and update profile data
          userByEmpId.email = rawEmail;
          userByEmpId.name = rawName || userByEmpId.name;
          if (userData.organization) userByEmpId.organization = userData.organization;
          if (userData.designation) userByEmpId.designation = userData.designation;
          if (userData.location) userByEmpId.location = userData.location;
          if (userData.supervisorName) userByEmpId.supervisorName = userData.supervisorName;
          // NOTE: Secure account provisioning: do NOT assign predictable default passwords
          // or prematurely clear isRosterOnly. Employees must establish passwords via the established invite flow.
          await userByEmpId.save();
          updated++;
          continue;
        }

        // Case 4: Matched by email (employee ID provided or already existing)
        if (userByEmail && !userByEmpId) {
          // If upload provides an employee ID and existing user already has a different employee ID
          if (rawEmpId && userByEmail.employeeId && userByEmail.employeeId !== rawEmpId) {
            failed++;
            errors.push(
              `Row ${rowNum}: User "${rawEmail}" already has employee ID "${userByEmail.employeeId}". Cannot reassign to "${rawEmpId}".`
            );
            continue;
          }

          if (rawEmpId && !userByEmail.employeeId) {
            userByEmail.employeeId = rawEmpId;
          }
          userByEmail.name = rawName || userByEmail.name;
          if (userData.organization) userByEmail.organization = userData.organization;
          if (userData.designation) userByEmail.designation = userData.designation;
          if (userData.location) userByEmail.location = userData.location;
          if (userData.supervisorName) userByEmail.supervisorName = userData.supervisorName;
          await userByEmail.save();
          updated++;
          continue;
        }

        // Case 5: Neither exists -> Create new employee roster record
        let newEmployeeId = rawEmpId;
        if (!newEmployeeId) {
          newEmployeeId = await getNextBperEmployeeId();
        }

        await User.create({
          name: rawName,
          email: rawEmail,
          employeeId: newEmployeeId,
          role: 'employee',
          organization: userData.organization || '',
          designation: userData.designation || '',
          location: userData.location || '',
          supervisorName: userData.supervisorName || '',
          isActive: true,
          isRosterOnly: true,
          isVacant: false,
          isArchivedDemo: false,
          formAccessGranted: false
        });
        added++;

      } catch (err) {
        console.error(`Error on row ${rowNum}:`, err);
        failed++;
        errors.push(`Row ${rowNum}: ${err.message}`);
      }
    }

    await logAction({
      req,
      action: 'USERS_BULK_UPLOADED',
      targetType: 'User',
      targetId: 'bulk',
      description: `Bulk uploaded users. Added: ${added}, Updated: ${updated}, Skipped: ${skipped}, Failed: ${failed}`,
      next: { added, updated, skipped, failed, errorCount: errors.length }
    });

    invalidateFitmentSummaryCache();
    return res.json({ 
      message: `Upload complete. Added: ${added}, Updated: ${updated}, Skipped: ${skipped}, Failed: ${failed}.`,
      added,
      updated,
      skipped,
      failed,
      errors: errors.length > 0 ? errors : undefined
    });
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
};

module.exports = {
  register,
  requestAccess,
  login,
  getMe,
  updateMe,
  changeMyPassword,
  getAllUsers,
  updateUser,
  resetUserPassword,
  bulkUpdateUsers,
  uploadUsers,
};
