const express = require('express');
const router = express.Router();
const verifyToken = require('../middleware/verifyToken');
const { resolveTenantScope } = require('../middleware/tenantContext');
const {
  requireProjectCreationPermission,
  requireProjectAdmin,
  requireProjectSuperManager
} = require('../middleware/tenantAuth');
const {
  createProject,
  listMyAuthorizedProjects,
  getProjectById,
  updateProject,
  setProjectStatus,
  assignProjectAdmin,
  listProjectMembers,
  revokeProjectMember
} = require('../controllers/projectController');
const {
  getProjectOnboarding,
  getProjectProcessSelection,
  completeProjectOnboarding,
  skipSuperManagerInvite,
  skipTeamInvites,
  completeAssumptionsStep,
  releaseSuperManager
} = require('../controllers/onboardingController');
const {
  saveDraft,
  submitForReview,
  sendBackForChanges,
  approveSelection,
  approveSelectionReview
} = require('../controllers/processSelectionController');

// List authorized projects for current user (Company Admin, Manager, etc.)
router.get('/my', verifyToken, listMyAuthorizedProjects);

// Create project under a company (enforces canCreateProjects permission)
router.post('/', verifyToken, requireProjectCreationPermission, createProject);

// Project onboarding (per project, shared by all admins)
router.get('/:id/onboarding', verifyToken, requireProjectAdmin, getProjectOnboarding);
router.get('/:id/process-selection', verifyToken, requireProjectAdmin, getProjectProcessSelection);
router.post('/:id/onboarding/complete', verifyToken, requireProjectAdmin, completeProjectOnboarding);
router.post('/:id/onboarding/super-manager/skip', verifyToken, requireProjectAdmin, skipSuperManagerInvite);
router.post('/:id/onboarding/team-invites/skip', verifyToken, requireProjectAdmin, skipTeamInvites);
router.post('/:id/onboarding/assumptions/complete', verifyToken, requireProjectAdmin, completeAssumptionsStep);
router.post('/:id/onboarding/super-manager/release', verifyToken, requireProjectAdmin, releaseSuperManager);

// Onboarding process list: admin drafts/submits/approves; Super Manager reviews.
const adminTenant = [verifyToken, resolveTenantScope({ required: true }), requireProjectAdmin];
router.put('/:id/process-selection', ...adminTenant, saveDraft);
router.post('/:id/process-selection/submit', ...adminTenant, submitForReview);
router.post('/:id/process-selection/approve', ...adminTenant, approveSelection);
router.post('/:id/process-selection/send-back', verifyToken, resolveTenantScope({ required: true }), requireProjectSuperManager, sendBackForChanges);
router.post('/:id/process-selection/approve-review', verifyToken, resolveTenantScope({ required: true }), requireProjectSuperManager, approveSelectionReview);
// Super Managers read the list under review through their own guarded route
// (the admin GET above requires Project/Company Admin).
router.get('/:id/process-selection/review', verifyToken, resolveTenantScope({ required: true }), requireProjectSuperManager, getProjectProcessSelection);

// Get project details
router.get('/:id', verifyToken, requireProjectAdmin, getProjectById);

// Update project
router.patch('/:id', verifyToken, requireProjectAdmin, updateProject);

// Archive or restore project
router.patch('/:id/archive', verifyToken, requireProjectAdmin, setProjectStatus);

// Assign project administrator or member
router.post('/:id/administrators', verifyToken, requireProjectAdmin, assignProjectAdmin);

// List project members
router.get('/:id/members', verifyToken, requireProjectAdmin, listProjectMembers);

// Revoke project membership for a user
router.delete('/:id/members/:userId', verifyToken, requireProjectAdmin, revokeProjectMember);

module.exports = router;
