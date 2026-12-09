const express = require('express');
const router = express.Router();
const verifyToken = require('../middleware/verifyToken');
const { getAssumptions, updateAssumptions } = require('../controllers/configController');
const CompanyMembership = require('../models/CompanyMembership');
const UserProjectMembership = require('../models/UserProjectMembership');

async function requireAssumptionsRead(req, res, next) {
  const role = String(req.user?.role || '').toLowerCase();
  if (['admin', 'super_admin', 'company_admin', 'manager'].includes(role)) {
    return next();
  }
  const actorId = req.user?.userId || req.user?.id || req.user?._id;
  if (actorId) {
    const hasProjAdmin = await UserProjectMembership.exists({
      userId: actorId,
      role: 'project_admin',
      isActive: true
    });
    if (hasProjAdmin) return next();
  }
  return res.status(403).json({ message: 'Insufficient permissions' });
}

async function requireAssumptionsWrite(req, res, next) {
  const role = String(req.user?.role || '').toLowerCase();
  if (role === 'super_admin' || role === 'company_admin') {
    return next();
  }
  const actorId = req.user?.userId || req.user?.id || req.user?._id;
  if (!actorId) {
    return role === 'admin'
      ? next()
      : res.status(403).json({ message: 'Insufficient permissions' });
  }

  // Membership-aware: a Company Admin whose global role is employee (tenant
  // admin) may write; a Project Admin without Company Admin may not.
  const [isCompanyAdmin, hasProjectAdminRole] = await Promise.all([
    CompanyMembership.exists({ userId: actorId, role: 'company_admin', isActive: true }),
    UserProjectMembership.exists({ userId: actorId, role: 'project_admin' })
  ]);
  if (isCompanyAdmin) {
    return next();
  }
  if (hasProjectAdminRole) {
    return res.status(403).json({
      message: 'Forbidden: Project Admins cannot modify organization-wide assumptions.'
    });
  }
  if (role === 'admin') {
    return next();
  }
  return res.status(403).json({ message: 'Insufficient permissions' });
}

// GET /api/config/assumptions: Available to Admins, Project Admins, and Managers for dashboard/report consumption
router.get('/assumptions', verifyToken, requireAssumptionsRead, getAssumptions);

// PUT /api/config/assumptions: Restricted strictly to Super Admin and Company Administrators
router.put('/assumptions', verifyToken, requireAssumptionsWrite, updateAssumptions);

module.exports = router;
