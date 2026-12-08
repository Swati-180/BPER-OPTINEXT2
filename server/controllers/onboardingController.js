const onboardingService = require('../services/onboardingService');

function actorIdFrom(req) {
  return req.user?.userId || req.user?.id || req.user?._id || null;
}

function scopeFrom(req) {
  return {
    companyId: req.project.companyId,
    projectId: req.project._id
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
    const [onboarding, selection] = await Promise.all([
      onboardingService.getOrCreateOnboarding(scope),
      onboardingService.getSelection(scope)
    ]);

    return res.status(200).json({
      onboarding: onboardingService.serializeOnboarding(onboarding),
      processSelection: onboardingService.serializeSelection(selection)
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
    return res.status(200).json({ processSelection: onboardingService.serializeSelection(selection) });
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

module.exports = {
  getProjectOnboarding,
  getProjectProcessSelection,
  completeProjectOnboarding
};
