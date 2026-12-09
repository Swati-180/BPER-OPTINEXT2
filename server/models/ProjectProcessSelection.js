const mongoose = require('mongoose');

/**
 * The process list selected during project onboarding. One document per project.
 * Later steps (admin -> Super Manager review -> approval) transition `status`
 * and append to `history`; this step only creates/reads the document.
 */
const selectedItemSchema = new mongoose.Schema({
  majorProcess: { type: String, required: true, trim: true },
  process: { type: String, required: true, trim: true },
  subProcesses: { type: [String], default: [] },
  activities: { type: [String], default: [] }
}, { _id: false });

const selectionHistorySchema = new mongoose.Schema({
  action: {
    type: String,
    enum: ['draft_saved', 'submitted_for_review', 'changes_requested', 'changes_made', 'sm_approved', 'approved'],
    required: true
  },
  actorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  note: { type: String, default: '' },
  at: { type: Date, default: Date.now }
}, { _id: false });

const projectProcessSelectionSchema = new mongoose.Schema({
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
  items: { type: [selectedItemSchema], default: [] },
  status: {
    type: String,
    enum: ['draft', 'in_review', 'changes_requested', 'changes_made', 'sm_approved', 'approved'],
    default: 'draft',
    index: true
  },
  submittedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  submittedAt: { type: Date, default: null },
  reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  reviewedAt: { type: Date, default: null },
  approvedAt: { type: Date, default: null },
  history: { type: [selectionHistorySchema], default: [] }
}, {
  timestamps: true,
  collection: 'project_process_selections'
});

projectProcessSelectionSchema.index(
  { companyId: 1, projectId: 1 },
  { unique: true, name: 'uniq_project_process_selection' }
);

module.exports = mongoose.model('ProjectProcessSelection', projectProcessSelectionSchema);
