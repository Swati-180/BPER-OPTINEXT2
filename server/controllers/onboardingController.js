const onboardingService = require('../services/onboardingService');
const EmployeeInvite = require('../models/EmployeeInvite');
const UserProjectMembership = require('../models/UserProjectMembership');
const AuditLog = require('../models/AuditLog');

function actorIdFrom(req) {
  return req.user?.userId || req.user?.id || req.user?._id || null;
}

function scopeFrom(req) {
  // Admin routes set req.project via requireProjectAdmin; Super Manager routes
  // only resolve tenant scope, so fall back to req.tenantScope.
  return {
    companyId: req.project?.companyId || req.tenantScope?.companyId,
    projectId: req.project?._id || req.tenantScope?.projectId
  };
}

function activeSuperManagerInvites({ companyId, projectId }) {
  return EmployeeInvite.find({
    companyId,
    role: 'super_manager',
    $or: [{ projectId }, { projectIds: projectId }],
    registrationStatus: { $nin: ['revoked', 'expired', 'registration_failed'] }
  }).sort({ createdAt: -1 }).lean();
}

function serializeSuperManagerInvite(invite) {
  const isExpired = invite.expiresAt && new Date() > new Date(invite.expiresAt);
  const status = invite.registrationStatus === 'registered'
    ? 'accepted'
    : (isExpired ? 'expired' : invite.deliveryStatus);
  return {
    _id: invite._id,
    name: invite.name,
    email: invite.email,
    status,
    deliveryStatus: invite.deliveryStatus,
    registrationStatus: invite.registrationStatus,
    expiresAt: invite.expiresAt || null,
    createdAt: invite.createdAt || null
  };
}

/**
 * GET /api/projects/:id/onboarding
 * Requires Company Admin / Project Admin (or Super Admin) via requireProjectAdmin.
 * State is shared per project — any admin sees the same onboarding progress.
 */
async function getProjectOnboarding(req, res) {
  try {
    const scope = scopeFrom(req);
    let [onboarding, selection, smInvites] = await Promise.all([
      onboardingService.getOrCreateOnboarding(scope),
      onboardingService.getSelection(scope),
      activeSuperManagerInvites(scope)
    ]);

    // Self-heal stuck steps: a registered Super Manager invite is ground
    // truth, even if the acceptance-time step update was missed.
    const registeredInvite = smInvites.find(invite => invite.registrationStatus === 'registered');
    if (registeredInvite && onboarding.superManagerInvite?.status !== 'accepted') {
      const updated = await onboardingService.markStep({
        ...scope,
        step: 'superManagerInvite',
        status: 'accepted',
        metadata: { inviteId: registeredInvite._id }
      });
      if (updated) onboarding = updated;
    }

    return res.status(200).json({
      onboarding: onboardingService.serializeOnboarding(onboarding),
      processSelection: await onboardingService.serializeSelectionDetailed(selection),
      superManagerInvites: smInvites.map(serializeSuperManagerInvite),
      canInviteSuperManager: smInvites.length === 0
    });
  } catch (err) {
    console.error('getProjectOnboarding error:', err);
    return res.status(500).json({ message: 'Unable to load project onboarding.', error: err.message });
  }
}

/**
 * GET /api/projects/:id/process-selection
 */
async function getProjectProcessSelection(req, res) {
  try {
    const selection = await onboardingService.getSelection(scopeFrom(req));
    return res.status(200).json({
      processSelection: await onboardingService.serializeSelectionDetailed(selection)
    });
  } catch (err) {
    console.error('getProjectProcessSelection error:', err);
    return res.status(500).json({ message: 'Unable to load the project process selection.', error: err.message });
  }
}

/**
 * POST /api/projects/:id/onboarding/complete
 * Server-side gate: process selection must be approved and both optional invite
 * steps must be in a terminal state (invited-and-accepted, or skipped).
 */
async function completeProjectOnboarding(req, res) {
  try {
    const result = await onboardingService.completeIfReady({
      ...scopeFrom(req),
      actorId: actorIdFrom(req)
    });

    if (!result.completed) {
      const message = result.reason === 'not_ready'
        ? 'Onboarding is not ready to finish: approve the process list and complete or skip both invite steps.'
        : 'Onboarding for this project is already completed.';
      return res.status(409).json({
        message,
        reason: result.reason,
        onboarding: onboardingService.serializeOnboarding(result.onboarding)
      });
    }

    return res.status(200).json({
      message: 'Project onboarding completed.',
      onboarding: onboardingService.serializeOnboarding(result.onboarding)
    });
  } catch (err) {
    console.error('completeProjectOnboarding error:', err);
    return res.status(500).json({ message: 'Unable to complete project onboarding.', error: err.message });
  }
}

/**
 * POST /api/projects/:id/onboarding/super-manager/skip
 * Skipping is a real action, so it advances the shared project step.
 */
async function skipSuperManagerInvite(req, res) {
  try {
    const scope = scopeFrom(req);
    const [current, smInvites] = await Promise.all([
      onboardingService.getOrCreateOnboarding(scope),
      activeSuperManagerInvites(scope)
    ]);
    if (current.status === 'completed') {
      return res.status(409).json({
        message: 'Onboarding for this project is already completed.',
        onboarding: onboardingService.serializeOnboarding(current)
      });
    }
    if (smInvites.length > 0) {
      return res.status(409).json({
        message: 'Revoke or release the Super Manager invitation before skipping this step.'
      });
    }

    const updated = await onboardingService.markStep({
      ...scope,
      step: 'superManagerInvite',
      status: 'skipped'
    });
    return res.status(200).json({
      message: 'Super Manager invitation skipped.',
      onboarding: onboardingService.serializeOnboarding(updated)
    });
  } catch (err) {
    console.error('skipSuperManagerInvite error:', err);
    return res.status(500).json({ message: 'Unable to skip the Super Manager step.', error: err.message });
  }
}

/**
 * POST /api/projects/:id/onboarding/team-invites/skip
 * Inviting managers/employees is optional; skipping is a real action that
 * advances the shared project step.
 */
async function skipTeamInvites(req, res) {
  try {
    const scope = scopeFrom(req);
    const current = await onboardingService.getOrCreateOnboarding(scope);
    if (current.status === 'completed') {
      return res.status(409).json({
        message: 'Onboarding for this project is already completed.',
        onboarding: onboardingService.serializeOnboarding(current)
      });
    }

    const updated = await onboardingService.markStep({
      ...scope,
      step: 'teamInvites',
      status: 'skipped'
    });
    return res.status(200).json({
      message: 'Team invites skipped.',
      onboarding: onboardingService.serializeOnboarding(updated)
    });
  } catch (err) {
    console.error('skipTeamInvites error:', err);
    return res.status(500).json({ message: 'Unable to skip team invites.', error: err.message });
  }
}

/**
 * POST /api/projects/:id/onboarding/assumptions/complete
 * Marks the optional assumptions step completed (organization assumptions
 * were saved, or the step was reviewed and left forward).
 */
async function completeAssumptionsStep(req, res) {
  try {
    const scope = scopeFrom(req);
    const current = await onboardingService.getOrCreateOnboarding(scope);
    if (current.status === 'completed') {
      return res.status(409).json({
        message: 'Onboarding for this project is already completed.',
        onboarding: onboardingService.serializeOnboarding(current)
      });
    }
    const updated = await onboardingService.markStep({
      ...scope,
      step: 'assumptions',
      status: 'completed'
    });
    return res.status(200).json({
      message: 'Organization assumptions step completed.',
      onboarding: onboardingService.serializeOnboarding(updated)
    });
  } catch (err) {
    console.error('completeAssumptionsStep error:', err);
    return res.status(500).json({ message: 'Unable to complete the assumptions step.', error: err.message });
  }
}

/**
 * POST /api/projects/:id/onboarding/super-manager/release
 * Revokes the current Super Manager's invitation and project access so a
 * replacement can be invited (only one Super Manager per project at a time).
 */
async function releaseSuperManager(req, res) {
  try {
    const scope = scopeFrom(req);
    const actorId = actorIdFrom(req);
    const invites = await activeSuperManagerInvites(scope);
    if (invites.length === 0) {
      return res.status(404).json({ message: 'No active Super Manager invitation found for this project.' });
    }

    for (const plain of invites) {
      const invite = await EmployeeInvite.findById(plain._id);
      if (!invite) continue;
      invite.registrationStatus = 'revoked';
      invite.status = 'revoked';
      invite.revokedAt = new Date();
      invite.revokedBy = actorId;
      invite.lifecycleHistory.push({
        tokenHash: invite.tokenHash || '',
        deliveryStatus: invite.deliveryStatus || 'link_copied',
        registrationStatus: 'revoked',
        expiresAt: invite.expiresAt || new Date(),
        archivedAt: new Date(),
        reason: 'replaced'
      });
      invite.tokenHash = null;
      await invite.save();
    }

    await UserProjectMembership.updateMany(
      { ...scope, role: 'super_manager', isActive: true },
      { $set: { isActive: false, deactivatedAt: new Date(), deactivatedBy: actorId } }
    );
    await onboardingService.resetStep({ ...scope, step: 'superManagerInvite' });

    await AuditLog.create({
      actor: {
        userId: actorId,
        name: req.user?.name || req.user?.email || 'Admin',
        email: req.user?.email || 'admin@bper.test'
      },
      action: 'ONBOARDING_SUPER_MANAGER_REPLACED',
      targetType: 'Project',
      targetId: String(scope.projectId),
      description: 'Released the project Super Manager so a replacement can be invited.',
      metadata: { companyId: scope.companyId, projectId: scope.projectId }
    });

    const onboarding = await onboardingService.getOrCreateOnboarding(scope);
    return res.status(200).json({
      message: 'Super Manager released. You can now invite a replacement.',
      onboarding: onboardingService.serializeOnboarding(onboarding)
    });
  } catch (err) {
    console.error('releaseSuperManager error:', err);
    return res.status(500).json({ message: 'Unable to release the Super Manager.', error: err.message });
  }
}

module.exports = {
  getProjectOnboarding,
  getProjectProcessSelection,
  completeProjectOnboarding,
  skipSuperManagerInvite,
  skipTeamInvites,
  completeAssumptionsStep,
  releaseSuperManager
};
