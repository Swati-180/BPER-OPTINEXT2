const mongoose = require('mongoose');
const ProjectOnboarding = require('../models/ProjectOnboarding');
const ProjectProcessSelection = require('../models/ProjectProcessSelection');
const User = require('../models/User');

/**
 * Step definitions shared by the auto-detection hooks added in later onboarding
 * steps. A step is "terminal" when no further action is required for it.
 */
const STEP_DEFS = {
  superManagerInvite: {
    statuses: ['not_started', 'invited', 'accepted', 'skipped'],
    // The Super Manager invite is optional: explicitly skipping the step
    // satisfies onboarding just like acceptance does. A step that was never
    // acted on ('not_started') or an unaccepted invite ('invited') still
    // blocks Finish until accepted, or revoked + skipped.
    terminal: ['accepted', 'skipped']
  },
  processSelection: {
    statuses: ['not_started', 'draft', 'in_review', 'changes_requested', 'changes_made', 'sm_approved', 'approved'],
    terminal: ['approved']
  },
  assumptions: {
    statuses: ['not_started', 'completed', 'skipped'],
    terminal: ['completed', 'skipped']
  },
  teamInvites: {
    statuses: ['not_started', 'completed', 'skipped'],
    terminal: ['completed', 'skipped']
  }
};

function isTerminal(step, status) {
  const def = STEP_DEFS[step];
  return Boolean(def && def.terminal.includes(status));
}

function isReady(doc) {
  if (!doc || doc.status === 'completed') return false;
  // Team invites are optional: finishing with nobody invited implicitly
  // skips that step. The Super Manager step is optional too, but only via an
  // explicit skip (accepted or skipped are both terminal). Process and
  // assumptions gate Finish — assumptions must be genuinely completed, not
  // merely skipped.
  return isTerminal('superManagerInvite', doc.superManagerInvite?.status)
    && isTerminal('processSelection', doc.processSelection?.status)
    && doc.assumptions?.status === 'completed';
}

function getOrCreateOnboarding({ companyId, projectId }) {
  // Upsert keeps two admins opening the same project for the first time on one doc.
  return ProjectOnboarding.findOneAndUpdate(
    { companyId, projectId },
    {
      $setOnInsert: {
        companyId,
        projectId,
        status: 'in_progress',
        'superManagerInvite.status': 'not_started',
        'superManagerInvite.inviteId': null,
        'superManagerInvite.completedAt': null,
        'processSelection.status': 'not_started',
        'processSelection.completedAt': null,
        'assumptions.status': 'not_started',
        'assumptions.completedAt': null,
        'teamInvites.status': 'not_started',
        'teamInvites.completedAt': null,
        completedBy: null,
        completedAt: null
      }
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
}

function getSelection({ companyId, projectId }) {
  return ProjectProcessSelection.findOneAndUpdate(
    { companyId, projectId },
    {
      $setOnInsert: {
        companyId,
        projectId,
        items: [],
        status: 'draft',
        history: [],
        submittedBy: null,
        submittedAt: null,
        reviewedBy: null,
        reviewedAt: null,
        approvedAt: null
      }
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
}

/**
 * Idempotent, concurrency-safe step update. Uses one atomic update per step so
 * two admins advancing different steps cannot overwrite one another.
 */
async function markStep({ companyId, projectId, step, status, metadata = {} }) {
  const def = STEP_DEFS[step];
  if (!def) throw new Error(`Unknown onboarding step: ${step}`);
  if (!def.statuses.includes(status)) {
    throw new Error(`Invalid status "${status}" for onboarding step "${step}"`);
  }

  const current = await getOrCreateOnboarding({ companyId, projectId });
  const docCompleted = current.status === 'completed';
  // After onboarding completes, only the process step may still move (the
  // post-completion edit flow) — the doc itself stays completed.
  if (docCompleted && step !== 'processSelection') return current;

  // Transitions are decided by the current STATUS, never by completedAt
  // presence: a stale completedAt on a non-terminal step must not block the
  // real action (e.g. invite acceptance) from advancing the step.
  const currentStatus = current[step]?.status;
  if (currentStatus === status) return current;
  const currentTerminal = isTerminal(step, currentStatus);
  const nextTerminal = isTerminal(step, status);
  if (currentTerminal && !nextTerminal) {
    // Never reopen a finished step via markStep — except a skipped Super
    // Manager step explicitly reopened by sending a new invitation, and an
    // approved process list reopened for editing after onboarding completed.
    const reopenByNewInvite = step === 'superManagerInvite' && currentStatus === 'skipped' && status === 'invited';
    const reopenApprovedSelection = docCompleted && step === 'processSelection' && currentStatus === 'approved' && ['draft', 'in_review'].includes(status);
    if (!reopenByNewInvite && !reopenApprovedSelection) return current;
  }
  if (currentTerminal && nextTerminal) {
    // First terminal wins — except Super Manager: skipped -> accepted is a
    // stronger truth, and accepted is never overwritten.
    if (step !== 'superManagerInvite' || currentStatus === 'accepted') return current;
  }

  const update = { $set: { [`${step}.status`]: status } };
  // Keep the invariant: only terminal steps carry a completedAt.
  update.$set[`${step}.completedAt`] = nextTerminal ? new Date() : null;
  if (step === 'superManagerInvite' && metadata.inviteId) {
    update.$set['superManagerInvite.inviteId'] = metadata.inviteId;
  }

  const filter = docCompleted && step === 'processSelection'
    ? { companyId, projectId }
    : { companyId, projectId, status: 'in_progress' };
  return ProjectOnboarding.findOneAndUpdate(filter, update, { new: true }) || current;
}

/**
 * Reopens a step (e.g. when a Super Manager invite is revoked or replaced).
 * Completed onboarding is never reopened.
 */
async function resetStep({ companyId, projectId, step }) {
  if (!STEP_DEFS[step]) throw new Error(`Unknown onboarding step: ${step}`);
  return ProjectOnboarding.findOneAndUpdate(
    { companyId, projectId, status: 'in_progress' },
    {
      $set: {
        [`${step}.status`]: 'not_started',
        [`${step}.completedAt`]: null,
        ...(step === 'superManagerInvite' ? { 'superManagerInvite.inviteId': null } : {})
      }
    },
    { new: true }
  );
}

/**
 * Completes onboarding when the required steps are terminal. Finishing with
 * nobody invited implicitly skips only the optional team-invite step
 * (recorded as skipped, never overwriting a completed step).
 */
async function completeIfReady({ companyId, projectId, actorId }) {
  const onboarding = await getOrCreateOnboarding({ companyId, projectId });
  if (onboarding.status === 'completed') {
    return { onboarding, completed: false, reason: 'already_completed' };
  }
  if (!isReady(onboarding)) {
    return { onboarding, completed: false, reason: 'not_ready' };
  }

  if (!isTerminal('teamInvites', onboarding.teamInvites?.status)) {
    await markStep({ companyId, projectId, step: 'teamInvites', status: 'skipped' });
  }

  const updated = await ProjectOnboarding.findOneAndUpdate(
    { companyId, projectId, status: 'in_progress' },
    { $set: { status: 'completed', completedBy: actorId || null, completedAt: new Date() } },
    { new: true }
  );

  return updated
    ? { onboarding: updated, completed: true, reason: 'completed' }
    : { onboarding, completed: false, reason: 'already_completed' };
}

function serializeOnboarding(doc) {
  if (!doc) return null;
  const plain = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    status: plain.status,
    completed: plain.status === 'completed',
    completedBy: plain.completedBy || null,
    completedAt: plain.completedAt || null,
    ready: isReady(plain),
    steps: {
      superManagerInvite: { ...plain.superManagerInvite },
      processSelection: { ...plain.processSelection },
      assumptions: { ...plain.assumptions },
      teamInvites: { ...plain.teamInvites }
    }
  };
}

function serializeSelection(doc) {
  if (!doc) return null;
  const plain = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    items: plain.items || [],
    status: plain.status,
    submittedBy: plain.submittedBy || null,
    submittedAt: plain.submittedAt || null,
    reviewedBy: plain.reviewedBy || null,
    reviewedAt: plain.reviewedAt || null,
    approvedAt: plain.approvedAt || null,
    history: plain.history || [],
    createdAt: plain.createdAt || null,
    updatedAt: plain.updatedAt || null
  };
}

/**
 * Like serializeSelection, but resolves history actor names/emails so the
 * review timeline is readable in the UI. No schema change — lookup only.
 */
const LEGACY_APPROVED_NOTE = 'Approved directly by the admin; Super Manager review was skipped.';

async function serializeSelectionDetailed(doc) {
  const base = serializeSelection(doc);
  if (!base) return null;

  // Hide the legacy hardcoded approval note in existing history entries.
  for (const entry of base.history || []) {
    if (entry?.action === 'approved' && entry.note === LEGACY_APPROVED_NOTE) {
      entry.note = '';
    }
  }

  const actorIds = [...new Set(
    (base.history || [])
      .map(entry => entry?.actorId ? String(entry.actorId) : '')
      .filter(id => id && mongoose.Types.ObjectId.isValid(id))
  )];
  if (actorIds.length === 0) return base;

  const users = await User.find({ _id: { $in: actorIds } }).select('name email').lean();
  const byId = new Map(users.map(user => [String(user._id), user]));
  base.history = (base.history || []).map(entry => {
    const actor = entry?.actorId ? byId.get(String(entry.actorId)) : null;
    return {
      ...entry,
      actorName: actor?.name || null,
      actorEmail: actor?.email || null
    };
  });
  return base;
}

module.exports = {
  STEP_DEFS,
  getOrCreateOnboarding,
  getSelection,
  markStep,
  resetStep,
  completeIfReady,
  serializeOnboarding,
  serializeSelection,
  serializeSelectionDetailed,
  isReady
};
