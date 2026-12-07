const express = require('express');
const router = express.Router();
const verifyToken = require('../middleware/verifyToken');
const { resolveTenantScope } = require('../middleware/tenantContext');
const { requireRolesOrProjectRole } = require('../middleware/tenantAuth');
const {
  createRequest,
  getMyRequests,
  getAdminRequests,
  approveRequest,
  rejectRequest
} = require('../controllers/activityRequestController');

// Employee routes
router.post('/', verifyToken, resolveTenantScope({ required: false }), createRequest);
router.get('/my', verifyToken, resolveTenantScope({ required: false }), getMyRequests);

// Admin / Reviewer routes
router.get('/admin', verifyToken, resolveTenantScope({ required: true }), requireRolesOrProjectRole(['admin', 'manager', 'company_admin', 'super_admin'], ['project_admin']), getAdminRequests);
router.patch('/:id/approve', verifyToken, resolveTenantScope({ required: true }), requireRolesOrProjectRole(['admin', 'manager', 'company_admin', 'super_admin'], ['project_admin']), approveRequest);
router.patch('/:id/reject', verifyToken, resolveTenantScope({ required: true }), requireRolesOrProjectRole(['admin', 'manager', 'company_admin', 'super_admin'], ['project_admin']), rejectRequest);

module.exports = router;
