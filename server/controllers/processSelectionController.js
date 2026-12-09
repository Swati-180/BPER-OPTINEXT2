const mongoose = require('mongoose');
const Project = require('../models/Project');
const User = require('../models/User');
const UserProjectMembership = require('../models/UserProjectMembership');
const onboardingService = require('../services/onboardingService');
const { logAction } = require('../utils/auditLogger');
const { sendOnboardingReviewEmail } = require('../utils/emailService');

function actorIdFrom(req) {
  return req.user?.userId || req.user?.id || req.user?._id || null;
}

function scopeFrom(req) {
  // Admin routes set req.project via requireProjectAdmin; the Super Manager
  // send-back route only resolves tenant scope, so fall back to it.
  return {
    companyId: req.project?.companyId || req.tenantScope?.companyId,
    projectId: req.project?._id || req.tenantScope?.projectId
  };
}

function normalizeItems(raw) {
  if (!Array.isArray(raw)) throw new Error('items must be an array.');
  if (raw.length > 500) throw new Error('A maximum of 500 process items can be selected.');
  return raw.map((item, index) => {
    if (!item || typeof item !== 'object') throw new Error(`Process item ${index + 1} is invalid.`);
    const majorProcess = String(item.majorProcess || '').trim();
    const process = String(item.process || '').trim();
    if (!majorProcess || !process) {
      throw new Error(`Process item ${index + 1} requires majorProcess and process.`);
    }
    const subProcesses = Array.isArray(item.subProcesses)
      ? item.subProcesses.map(value => String(value).trim()).filter(Boolean)
      : [];
    const activities = Array.isArray(item.activities)
      ? item.activities.map(value => String(value).trim()).filter(Boolean)
      : [];
    return { majorProcess, process, subProcesses, activities };
  });
}

function canonicalItemMap(items) {
  const map = new Map();
  for (const item of items || []) {
    const leaves = [...new Set([...(item.subProcesses || []), ...(item.activities || [])])].sort();
    map.set(`${item.majorProcess}::${item.process}`, leaves.join(''));
  }
  return map;
}

function itemsEqual(a, b) {
  const mapA = canonicalItemMap(a);
  const mapB = canonicalItemMap(b);
  if (mapA.size !== mapB.size) return false;
  for (const [key, value] of mapA) {
    if (mapB.get(key) !== value) return false;
  }
  return true;
}

// Approve/submit persist the caller's current items silently (no draft_saved
// history entry) — unlike the explicit Save Draft endpoint.
function resolveIncomingItems(req, selection) {
  if (req.body?.items === undefined) return { items: selection.items };
  try {
    return { items: normalizeItems(req.body.items) };
  } catch (err) {
    return { error: err.message };
  }
}

// A submittable/approvable list needs at least one process, and every
// selected process needs at least one selected sub-process/activity.
// Manual draft saves stay exempt so work-in-progress can be checkpointed.
function validateCompleteItems(items) {
  if (!items || items.length === 0) {
    return 'Select at least one process before continuing.';
  }
  const incomplete = items.find(item =>
    new Set([...(item.subProcesses || []), ...(item.activities || [])]).size === 0
  );
  return incomplete ? `Select at least one sub-process for "${incomplete.process}".` : null;
}

async function projectNameFor(scope, req) {
  if (req.project?.name) return req.project.name;
  const project = await Project.findById(scope.projectId).select('name').lean();
  return project?.name || 'Project';
}

async function logWorkflow(req, selection, action, description, prev, next) {
  await logAction({
    req,
    action,
    targetType: 'ProjectProcessSelection',
    targetId: selection._id,
    description,
    prev,
    next
  });
}

/**
 * The other party is emailed for each review event: Super Manager on submit /
 * approve, admins on send-back. Failures are logged but never block the action.
 */
async function notifyReviewers({ scope, req, action, submittedBy, note = '' }) {
  const recipientIds = [];
  const smMemberships = await UserProjectMembership.find({
    ...scope, role: 'super_manager', isActive: true
  }).select('userId').lean();
  for (const membership of smMemberships) recipientIds.push(String(membership.userId));

  if (action !== 'review_requested') {
    if (submittedBy) recipientIds.push(String(submittedBy));
    const project = await Project.findById(scope.projectId).select('createdBy').lean();
    if (project?.createdBy) recipientIds.push(String(project.createdBy));
  }

  const uniqueIds = [...new Set(recipientIds)].filter(id => id !== String(actorIdFrom(req)));
  if (uniqueIds.length === 0) return;

  const projectName = await projectNameFor(scope, req);
  const actorName = req.user?.name || req.user?.email || 'A project admin';
  for (const userId of uniqueIds) {
    if (!mongoose.Types.ObjectId.isValid(userId)) continue;
    const user = await User.findById(userId).select('name email').lean();
    if (!user?.email) continue;
    try {
      await sendOnboardingReviewEmail({
        to: user.email,
        recipientName: user.name,
        projectName,
        action,
        actorName,
        note
      });
    } catch (err) {
      console.error('Unable to send onboarding review email:', err);
    }
  }
}

async function respond(res, message, selection) {
  return res.status(200).json({
    message,
    processSelection: await onboardingService.serializeSelectionDetailed(selection)
  });
}

/**
 * PUT /api/projects/:id/process-selection — admin saves/edits the draft list.
 */
async function saveDraft(req, res) {
  try {
    const scope = scopeFrom(req);
    const selection = await onboardingService.getSelection(scope);
    if (!['draft', 'changes_requested', 'changes_made', 'sm_approved', 'approved'].includes(selection.status)) {
      return res.status(409).json({
        message: 'The process list is currently under review and cannot be edited.'
      });
    }

    let items;
    try {
      items = normalizeItems(req.body?.items);
    } catch (err) {
      return res.status(400).json({ message: err.message });
    }

    const prev = { status: selection.status, items: selection.items };
    selection.items = items;
    selection.status = 'draft';
    selection.reviewedBy = null;
    selection.reviewedAt = null;
    selection.approvedAt = null;
    selection.history.push({
      action: 'draft_saved',
      actorId: actorIdFrom(req),
      note: String(req.body?.note || '').slice(0, 1000),
      at: new Date()
    });
    await selection.save();

    await onboardingService.markStep({ ...scope, step: 'processSelection', status: 'draft' });
    await logWorkflow(req, selection, 'PROCESS_SELECTION_DRAFT_SAVED',
      `Saved a draft of ${items.length} process item(s).`, prev, { status: 'draft', items });

    return respond(res, 'Process list draft saved.', selection);
  } catch (err) {
    console.error('saveDraft error:', err);
    return res.status(500).json({ message: 'Unable to save the process list.', error: err.message });
  }
}

/**
 * POST /api/projects/:id/process-selection/submit — admin sends the list to the
 * accepted Super Manager for review.
 */
async function submitForReview(req, res) {
  try {
    const scope = scopeFrom(req);
    const selection = await onboardingService.getSelection(scope);
    if (!['draft', 'changes_requested', 'changes_made', 'sm_approved', 'approved'].includes(selection.status)) {
      return res.status(409).json({ message: 'The process list is already under review.' });
    }
    const resolved = resolveIncomingItems(req, selection);
    if (resolved.error) {
      return res.status(400).json({ message: resolved.error });
    }
    const items = resolved.items;
    const validationError = validateCompleteItems(items);
    if (validationError) {
      return res.status(400).json({ message: validationError });
    }

    const acceptedSM = await UserProjectMembership.findOne({
      ...scope, role: 'super_manager', isActive: true
    });
    if (!acceptedSM) {
      return res.status(409).json({
        message: 'Invite a Super Manager and wait for them to accept before sending the process list for review.'
      });
    }

    const prev = { status: selection.status, items: selection.items, submittedBy: selection.submittedBy };
    const actor = actorIdFrom(req);
    selection.items = items;
    selection.status = 'in_review';
    selection.submittedBy = actor;
    selection.submittedAt = new Date();
    selection.reviewedBy = null;
    selection.reviewedAt = null;
    selection.approvedAt = null;
    selection.history.push({
      action: 'submitted_for_review',
      actorId: actor,
      note: String(req.body?.note || '').slice(0, 1000),
      at: new Date()
    });
    await selection.save();

    await onboardingService.markStep({ ...scope, step: 'processSelection', status: 'in_review' });
    await logWorkflow(req, selection, 'PROCESS_SELECTION_SUBMITTED',
      'Submitted the process list to the Super Manager for review.', prev,
      { status: 'in_review', items, submittedBy: actor });
    await notifyReviewers({ scope, req, action: 'review_requested', submittedBy: actor, note: req.body?.note });

    return respond(res, 'Process list sent to the Super Manager for review.', selection);
  } catch (err) {
    console.error('submitForReview error:', err);
    return res.status(500).json({ message: 'Unable to submit the process list.', error: err.message });
  }
}

/**
 * POST /api/projects/:id/process-selection/send-back — Super Manager edits the
 * list and sends it back to the admin with requested changes.
 */
async function sendBackForChanges(req, res) {
  try {
    const scope = scopeFrom(req);
    const selection = await onboardingService.getSelection(scope);
    if (selection.status !== 'in_review') {
      return res.status(409).json({ message: 'Only a process list under review can be sent back.' });
    }

    let items;
    try {
      items = normalizeItems(req.body?.items);
    } catch (err) {
      return res.status(400).json({ message: err.message });
    }
    const validationError = validateCompleteItems(items);
    if (validationError) {
      return res.status(400).json({ message: validationError });
    }

    const edited = !itemsEqual(items, selection.items);
    const note = String(req.body?.note || '').slice(0, 1000);
    if (!note.trim()) {
      return res.status(400).json({
        message: edited
          ? 'Please add a note explaining your changes for the admin.'
          : 'Please add a note explaining your requested changes for the admin.'
      });
    }
    const actor = actorIdFrom(req);
    const prev = { status: selection.status, items: selection.items };
    const mode = edited ? 'changes_made' : 'changes_requested';
    selection.items = items;
    selection.status = mode;
    selection.reviewedBy = actor;
    selection.reviewedAt = new Date();
    selection.approvedAt = null;
    selection.history.push({ action: mode, actorId: actor, note, at: new Date() });
    await selection.save();

    await onboardingService.markStep({ ...scope, step: 'processSelection', status: mode });
    await logWorkflow(req, selection,
      edited ? 'PROCESS_SELECTION_CHANGES_MADE' : 'PROCESS_SELECTION_CHANGES_REQUESTED',
      edited
        ? 'Super Manager made changes to the process list.'
        : 'Super Manager requested changes to the process list.', prev,
      { status: mode, items, note });
    await notifyReviewers({
      scope, req, action: mode, submittedBy: selection.submittedBy, note
    });

    return respond(res, edited
      ? 'Changes made sent back to the admin.'
      : 'Changes requested sent back to the admin.', selection);
  } catch (err) {
    console.error('sendBackForChanges error:', err);
    return res.status(500).json({ message: 'Unable to send the process list back.', error: err.message });
  }
}

/**
 * POST /api/projects/:id/process-selection/approve — admin approves the list
 * for the project. This completes the mandatory onboarding step.
 */
async function approveSelection(req, res) {
  try {
    const scope = scopeFrom(req);
    const selection = await onboardingService.getSelection(scope);
    // The admin is the final approver — Super Manager approval is never a
    // prerequisite, and an in-flight review can be overridden.
    if (!['draft', 'in_review', 'changes_requested', 'changes_made', 'sm_approved', 'approved'].includes(selection.status)) {
      return res.status(409).json({
        message: 'The process list cannot be approved in its current state.'
      });
    }
    const resolved = resolveIncomingItems(req, selection);
    if (resolved.error) {
      return res.status(400).json({ message: resolved.error });
    }
    const items = resolved.items;
    const validationError = validateCompleteItems(items);
    if (validationError) {
      return res.status(400).json({ message: validationError });
    }

    // Re-approving an already-approved list with unchanged items is a no-op.
    if (selection.status === 'approved' && itemsEqual(items, selection.items)) {
      return respond(res, 'Process list already approved.', selection);
    }

    const prev = { status: selection.status, items: selection.items };
    const actor = actorIdFrom(req);
    selection.items = items;
    selection.status = 'approved';
    selection.approvedAt = new Date();
    selection.reviewedBy = selection.reviewedBy || actor;
    selection.reviewedAt = selection.reviewedAt || new Date();
    selection.history.push({
      action: 'approved',
      actorId: actor,
      note: String(req.body?.note || '').slice(0, 1000),
      at: new Date()
    });
    await selection.save();

    await onboardingService.markStep({ ...scope, step: 'processSelection', status: 'approved' });
    await logWorkflow(req, selection, 'PROCESS_SELECTION_APPROVED',
      'Approved the process list for this project.', prev, { status: 'approved', items });
    await notifyReviewers({
      scope, req, action: 'approved', submittedBy: selection.submittedBy, note: req.body?.note
    });

    return respond(res, 'Process list approved for this project.', selection);
  } catch (err) {
    console.error('approveSelection error:', err);
    return res.status(500).json({ message: 'Unable to approve the process list.', error: err.message });
  }
}

/**
 * POST /api/projects/:id/process-selection/approve-review — Super Manager
 * approves the list under review, optionally with their edited items. This is
 * intermediate only: final approval always remains with the Project Admin.
 */
async function approveSelectionReview(req, res) {
  try {
    const scope = scopeFrom(req);
    const selection = await onboardingService.getSelection(scope);
    if (selection.status !== 'in_review') {
      return res.status(409).json({
        message: 'Only a process list under review can be approved by the Super Manager.'
      });
    }

    let items = selection.items;
    if (req.body?.items !== undefined) {
      try {
        items = normalizeItems(req.body.items);
      } catch (err) {
        return res.status(400).json({ message: err.message });
      }
    }
    const validationError = validateCompleteItems(items);
    if (validationError) {
      return res.status(400).json({ message: validationError });
    }
    if (!itemsEqual(items, selection.items) && !String(req.body?.note || '').trim()) {
      return res.status(400).json({ message: 'Please add a note explaining your changes for the admin.' });
    }

    const actor = actorIdFrom(req);
    const prev = { status: selection.status, items: selection.items };
    selection.items = items;
    selection.status = 'sm_approved';
    selection.approvedAt = null;
    selection.reviewedBy = actor;
    selection.reviewedAt = new Date();
    selection.history.push({
      action: 'sm_approved',
      actorId: actor,
      note: String(req.body?.note || '').slice(0, 1000),
      at: new Date()
    });
    await selection.save();

    await onboardingService.markStep({ ...scope, step: 'processSelection', status: 'sm_approved' });
    await logWorkflow(req, selection, 'PROCESS_SELECTION_SM_APPROVED',
      'Super Manager approved the process list; awaiting final admin approval.', prev,
      { status: 'sm_approved', items });
    await notifyReviewers({
      scope, req, action: 'sm_approved', submittedBy: selection.submittedBy, note: req.body?.note
    });

    return respond(res, 'Process list approved by the Super Manager and sent to the admin for final approval.', selection);
  } catch (err) {
    console.error('approveSelectionReview error:', err);
    return res.status(500).json({ message: 'Unable to approve the process list.', error: err.message });
  }
}

module.exports = {
  saveDraft,
  submitForReview,
  sendBackForChanges,
  approveSelection,
  approveSelectionReview,
  normalizeItems
};
