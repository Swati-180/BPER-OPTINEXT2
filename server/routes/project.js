const express = require('express');
const router = express.Router();
const verifyToken = require('../middleware/verifyToken');
const {
  requireProjectCreationPermission,
  requireProjectAdmin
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
  releaseSuperManager
} = require('../controllers/onboardingController');

// List authorized projects for current user (Company Admin, Manager, etc.)
router.get('/my', verifyToken, listMyAuthorizedProjects);

// Create project under a company (enforces canCreateProjects permission)
router.post('/', verifyToken, requireProjectCreationPermission, createProject);

// Project onboarding (per project, shared by all admins)
router.get('/:id/onboarding', verifyToken, requireProjectAdmin, getProjectOnboarding);
router.get('/:id/process-selection', verifyToken, requireProjectAdmin, getProjectProcessSelection);
router.post('/:id/onboarding/complete', verifyToken, requireProjectAdmin, completeProjectOnboarding);
router.post('/:id/onboarding/super-manager/skip', verifyToken, requireProjectAdmin, skipSuperManagerInvite);
router.post('/:id/onboarding/super-manager/release', verifyToken, requireProjectAdmin, releaseSuperManager);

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
