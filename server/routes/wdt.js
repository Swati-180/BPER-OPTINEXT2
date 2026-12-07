const express = require('express');
const router = express.Router();
const { submitWDT, getSubmissions, updateSubmissionStatus, getSubmissionByRefId, getSubmissionWindowStatus, getDraft, saveDraft, deleteDraft } = require('../controllers/wdtController');
const verifyToken = require('../middleware/verifyToken');
const { resolveTenantScope } = require('../middleware/tenantContext');
const requireRoles = require('../middleware/roleAccess');

router.post('/submit', verifyToken, resolveTenantScope({ required: false }), submitWDT);
router.get('/submissions', verifyToken, resolveTenantScope({ required: true }), getSubmissions);
router.get('/window-status', verifyToken, resolveTenantScope({ required: false }), getSubmissionWindowStatus);
router.get('/draft', verifyToken, resolveTenantScope({ required: false }), getDraft);
router.put('/draft', verifyToken, resolveTenantScope({ required: false }), saveDraft);
router.delete('/draft', verifyToken, resolveTenantScope({ required: false }), deleteDraft);
router.get('/submissions/:referenceId', verifyToken, resolveTenantScope({ required: false }), getSubmissionByRefId);
router.patch('/submissions/:referenceId', verifyToken, resolveTenantScope({ required: false }), updateSubmissionStatus);

module.exports = router;
