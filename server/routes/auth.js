const express = require('express');
const router = express.Router();
const {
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
} = require('../controllers/authController');
const { bootstrapSuperAdmin } = require('../controllers/bootstrapController');
const verifyToken = require('../middleware/verifyToken');
const { resolveTenantScope } = require('../middleware/tenantContext');
const { requireRolesOrProjectRole } = require('../middleware/tenantAuth');

router.post('/bootstrap-super-admin', bootstrapSuperAdmin);
router.post('/signup', register);
router.post('/register', register);
router.post('/request-access', requestAccess);
router.post('/login', login);
router.get('/me', verifyToken, getMe);
router.patch('/me', verifyToken, updateMe);
router.post('/me/change-password', verifyToken, changeMyPassword);
router.post('/change-password', verifyToken, changeMyPassword);
router.get('/users', verifyToken, resolveTenantScope({ required: false }), requireRolesOrProjectRole(['manager', 'admin', 'company_admin', 'super_admin'], ['project_admin']), getAllUsers);
router.patch('/users/bulk', verifyToken, resolveTenantScope({ required: true }), requireRolesOrProjectRole(['manager', 'admin', 'company_admin', 'super_admin'], ['project_admin']), bulkUpdateUsers);
router.post('/users/upload', verifyToken, resolveTenantScope({ required: true }), requireRolesOrProjectRole(['manager', 'admin', 'company_admin', 'super_admin'], ['project_admin']), uploadUsers);
router.patch('/users/:id', verifyToken, resolveTenantScope({ required: false }), requireRolesOrProjectRole(['manager', 'admin', 'company_admin', 'super_admin'], ['project_admin']), updateUser);
router.post('/users/:id/reset-password', verifyToken, resolveTenantScope({ required: false }), requireRolesOrProjectRole(['manager', 'admin', 'company_admin', 'super_admin'], ['project_admin']), resetUserPassword);

module.exports = router;
