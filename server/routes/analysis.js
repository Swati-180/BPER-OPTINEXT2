const express = require('express');
const router = express.Router();
const { getSixBySixData, createProcessRecord, bulkUpdateProcessRecords, exportSixBySixMatrix } = require('../controllers/analysisController');
const verifyToken = require('../middleware/verifyToken');
const { resolveTenantScope } = require('../middleware/tenantContext');
const { requireRolesOrProjectRole } = require('../middleware/tenantAuth');

router.get('/six-by-six', verifyToken, resolveTenantScope({ required: true }), requireRolesOrProjectRole(['manager', 'admin', 'company_admin', 'super_admin'], ['project_admin']), getSixBySixData);
router.post('/six-by-six', verifyToken, resolveTenantScope({ required: true }), requireRolesOrProjectRole(['manager', 'admin', 'company_admin', 'super_admin'], ['project_admin']), createProcessRecord);
router.put('/six-by-six', verifyToken, resolveTenantScope({ required: true }), requireRolesOrProjectRole(['admin', 'company_admin', 'super_admin'], ['project_admin']), bulkUpdateProcessRecords);
router.post('/six-by-six/export', verifyToken, resolveTenantScope({ required: true }), requireRolesOrProjectRole(['manager', 'admin', 'company_admin', 'super_admin'], ['project_admin']), exportSixBySixMatrix);

module.exports = router;
