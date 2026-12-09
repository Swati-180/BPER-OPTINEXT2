const mongoose = require('mongoose');

/**
 * Project-level onboarding state. One document per project (not per admin):
 * once onboarding for a project is completed, every admin skips it.
 *
 * Step statuses are intentionally explicit so later steps can auto-detect
 * real actions (invite accepted/skipped, process list approved, team invites
 * sent/skipped) without a client-side path to mark steps manually.
 */
const superManagerInviteStepSchema = new mongoose.Schema({
  status: {
    type: String,
    enum: ['not_started', 'invited', 'accepted', 'skipped'],
    default: 'not_started'
  },
  inviteId: { type: mongoose.Schema.Types.ObjectId, ref: 'EmployeeInvite', default: null },
  completedAt: { type: Date, default: null }
}, { _id: false });

const processSelectionStepSchema = new mongoose.Schema({
  status: {
    type: String,
    enum: ['not_started', 'draft', 'in_review', 'changes_requested', 'changes_made', 'sm_approved', 'approved'],
    default: 'not_started'
  },
  completedAt: { type: Date, default: null }
}, { _id: false });

const assumptionsStepSchema = new mongoose.Schema({
  status: {
    type: String,
    enum: ['not_started', 'completed', 'skipped'],
    default: 'not_started'
  },
  completedAt: { type: Date, default: null }
}, { _id: false });

const teamInvitesStepSchema = new mongoose.Schema({
  status: {
    type: String,
    enum: ['not_started', 'completed', 'skipped'],
    default: 'not_started'
  },
  completedAt: { type: Date, default: null }
}, { _id: false });

const projectOnboardingSchema = new mongoose.Schema({
  companyId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Company',
    required: true,
    index: true
  },
  projectId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Project',
    required: true,
    index: true
  },
  status: {
    type: String,
    enum: ['in_progress', 'completed'],
    default: 'in_progress',
    index: true
  },
  superManagerInvite: {
    type: superManagerInviteStepSchema,
    default: () => ({})
  },
  processSelection: {
    type: processSelectionStepSchema,
    default: () => ({})
  },
  assumptions: {
    type: assumptionsStepSchema,
    default: () => ({})
  },
  teamInvites: {
    type: teamInvitesStepSchema,
    default: () => ({})
  },
  completedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  completedAt: { type: Date, default: null }
}, {
  timestamps: true,
  collection: 'project_onboarding'
});

// Shared per project: any Company/Project Admin continues the same onboarding.
projectOnboardingSchema.index(
  { companyId: 1, projectId: 1 },
  { unique: true, name: 'uniq_project_onboarding' }
);

module.exports = mongoose.model('ProjectOnboarding', projectOnboardingSchema);
