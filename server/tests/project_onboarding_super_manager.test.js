/**
 * Step 2 of project onboarding: exactly one Super Manager per project, with
 * invitation/acceptance/skip/revoke/release driving the shared onboarding step.
 */
const assert = require('assert');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const Company = require('../models/Company');
const Project = require('../models/Project');
const User = require('../models/User');
const CompanyMembership = require('../models/CompanyMembership');
const UserProjectMembership = require('../models/UserProjectMembership');
const EmployeeInvite = require('../models/EmployeeInvite');
const ProjectOnboarding = require('../models/ProjectOnboarding');
const onboardingService = require('../services/onboardingService');
const {
  createEnterpriseInvite,
  revokeInvite,
  registerViaInvite
} = require('../controllers/inviteController');
const {
  getProjectOnboarding,
  skipSuperManagerInvite,
  releaseSuperManager
} = require('../controllers/onboardingController');
const { listMyAuthorizedProjects } = require('../controllers/projectController');

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(data) { this.body = data; return this; }
  };
}

async function inviteSM(project, actor, email) {
  const res = mockRes();
  await createEnterpriseInvite({
    user: { userId: actor._id, role: 'admin', name: actor.name, email: actor.email },
    headers: { 'x-project-id': String(project._id) },
    body: {
      name: 'SM Candidate', email, role: 'super_manager',
      companyId: String(project.companyId), projectIds: [String(project._id)],
      deliveryMethod: 'manual'
    }
  }, res);
  return res;
}

async function onboardingFor(project, actor) {
  const res = mockRes();
  await getProjectOnboarding({ project, user: { userId: actor._id, role: 'admin' } }, res);
  assert.strictEqual(res.statusCode, 200, `Onboarding read failed: ${JSON.stringify(res.body)}`);
  return res.body;
}

async function run() {
  const mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  try {
    await Promise.all([EmployeeInvite.init(), ...Object.values(mongoose.models).map(m => m.init())]);

    const creatorId = new mongoose.Types.ObjectId();
    const admin = await User.create({ name: 'PA', email: 'sm-onb-pa@test.com', password: 'pw123456', role: 'admin', isActive: true });
    const plainManager = await User.create({ name: 'Manager', email: 'sm-onb-m@test.com', password: 'pw123456', role: 'manager', isActive: true });
    const company = await Company.create({ name: 'SM Onboarding Co', code: 'SMONB', createdBy: creatorId });
    const projectA = await Project.create({ companyId: company._id, name: 'Project A', code: 'SMA', department: 'Finance & Accounting', createdBy: creatorId });
    const projectB = await Project.create({ companyId: company._id, name: 'Project B', code: 'SMB', department: 'Finance & Accounting', createdBy: creatorId });

    await CompanyMembership.create({ companyId: company._id, userId: admin._id, role: 'project_admin', isActive: true, createdBy: creatorId });
    for (const pid of [projectA._id, projectB._id]) {
      await UserProjectMembership.create({ companyId: company._id, projectId: pid, userId: admin._id, role: 'project_admin', isActive: true, createdBy: creatorId });
    }
    await UserProjectMembership.create({ companyId: company._id, projectId: projectA._id, userId: plainManager._id, role: 'manager', isActive: true, createdBy: creatorId });

    // 1. Fresh project has no SM invitation and an untouched step.
    let state = await onboardingFor(projectA, admin);
    assert.strictEqual(state.canInviteSuperManager, true);
    assert.strictEqual(state.onboarding.steps.superManagerInvite.status, 'not_started');

    // 2. Inviting advances the step to "invited" and occupies the single slot.
    const first = await inviteSM(projectA, admin, 'sm-onb-first@test.com');
    assert.strictEqual(first.statusCode, 201, `SM invite failed: ${JSON.stringify(first.body)}`);
    state = await onboardingFor(projectA, admin);
    assert.strictEqual(state.onboarding.steps.superManagerInvite.status, 'invited');
    assert.strictEqual(String(state.onboarding.steps.superManagerInvite.inviteId), String(first.body.invite._id));
    assert.strictEqual(state.canInviteSuperManager, false);
    assert.strictEqual(state.superManagerInvites.length, 1);

    // 3. Cannot invite a second Super Manager for the same project.
    const second = await inviteSM(projectA, admin, 'sm-onb-second@test.com');
    assert.strictEqual(second.statusCode, 409, `Second SM invite should be blocked: ${JSON.stringify(second.body)}`);
    assert.match(second.body.message, /already has a Super Manager/i);

    // 4. Cannot skip while an invitation is outstanding.
    const skipWhilePending = mockRes();
    await skipSuperManagerInvite({ project: projectA, user: admin }, skipWhilePending);
    assert.strictEqual(skipWhilePending.statusCode, 409);

    // 5. Revoking frees the slot and reopens the step; skip then completes it.
    const revoke = mockRes();
    await revokeInvite({
      user: { userId: admin._id, role: 'admin', name: admin.name, email: admin.email },
      params: { id: String(first.body.invite._id) }
    }, revoke);
    assert.strictEqual(revoke.statusCode, 200, `Revoke failed: ${JSON.stringify(revoke.body)}`);
    state = await onboardingFor(projectA, admin);
    assert.strictEqual(state.canInviteSuperManager, true);
    assert.strictEqual(state.onboarding.steps.superManagerInvite.status, 'not_started');

    const skip = mockRes();
    await skipSuperManagerInvite({ project: projectA, user: admin }, skip);
    assert.strictEqual(skip.statusCode, 200, `Skip failed: ${JSON.stringify(skip.body)}`);
    assert.strictEqual(skip.body.onboarding.steps.superManagerInvite.status, 'skipped');
    // Skipping is terminal (the SM step is optional), so it carries a
    // completedAt; ready stays false here only because process selection
    // and assumptions are not done for this project yet.
    assert.ok(skip.body.onboarding.steps.superManagerInvite.completedAt);
    assert.strictEqual(skip.body.onboarding.ready, false);
    // Skipping again is idempotent.
    const skipAgain = mockRes();
    await skipSuperManagerInvite({ project: projectA, user: admin }, skipAgain);
    assert.strictEqual(skipAgain.body.onboarding.steps.superManagerInvite.status, 'skipped');

    // 6. Acceptance marks the step complete with global manager + SM membership.
    const accepted = await inviteSM(projectB, admin, 'sm-onb-accepted@test.com');
    assert.strictEqual(accepted.statusCode, 201);
    const register = mockRes();
    await registerViaInvite({
      params: { token: accepted.body.inviteToken },
      body: { password: 'strongpass123' }
    }, register);
    assert.strictEqual(register.statusCode, 200, `Registration failed: ${JSON.stringify(register.body)}`);
    state = await onboardingFor(projectB, admin);
    assert.strictEqual(state.onboarding.steps.superManagerInvite.status, 'accepted');
    assert.ok(state.onboarding.steps.superManagerInvite.completedAt);
    assert.strictEqual(state.canInviteSuperManager, false);

    const smUser = await User.findOne({ email: 'sm-onb-accepted@test.com' });
    assert.strictEqual(smUser.role, 'manager');
    const smMembership = await UserProjectMembership.findOne({ userId: smUser._id, projectId: projectB._id });
    assert.strictEqual(smMembership.role, 'super_manager');
    assert.strictEqual(smMembership.isActive, true);

    // /projects/my exposes a separate flag without changing portal routing.
    const smProjectsRes = mockRes();
    await listMyAuthorizedProjects({ user: { userId: smUser._id, role: 'manager' } }, smProjectsRes);
    const smProjectEntry = smProjectsRes.body.projects.find(p => String(p._id) === String(projectB._id));
    assert.strictEqual(smProjectEntry.isSuperManager, true);
    assert.strictEqual(smProjectEntry.myProjectRole, 'manager');

    // 6b. Stale completedAt on a non-terminal step must not block acceptance,
    //     and GET onboarding reconciles a stuck step from the registered invite.
    await ProjectOnboarding.findOneAndUpdate(
      { projectId: projectB._id },
      { $set: { 'superManagerInvite.status': 'invited', 'superManagerInvite.completedAt': new Date('2026-01-01T00:00:00Z') } }
    );
    state = await onboardingFor(projectB, admin);
    assert.strictEqual(state.onboarding.steps.superManagerInvite.status, 'accepted',
      'GET onboarding should reconcile a stuck invited step from the registered invite');
    assert.ok(new Date(state.onboarding.steps.superManagerInvite.completedAt) > new Date('2026-01-01T00:00:00Z'));
    // Accepted is never overwritten back to invited by a stray markStep.
    await onboardingService.markStep({
      companyId: company._id, projectId: projectB._id,
      step: 'superManagerInvite', status: 'invited'
    });
    const afterStray = await onboardingService.getOrCreateOnboarding({ companyId: company._id, projectId: projectB._id });
    assert.strictEqual(afterStray.superManagerInvite.status, 'accepted');

    // Skipped step reopened by a new invitation, then accepted even with a
    // stale completedAt present (the original stuck-at-invited corruption).
    const lateInvite = await inviteSM(projectA, admin, 'sm-onb-late@test.com');
    assert.strictEqual(lateInvite.statusCode, 201, `Late SM invite failed: ${JSON.stringify(lateInvite.body)}`);
    state = await onboardingFor(projectA, admin);
    assert.strictEqual(state.onboarding.steps.superManagerInvite.status, 'invited');
    assert.strictEqual(state.onboarding.steps.superManagerInvite.completedAt, null);
    await ProjectOnboarding.findOneAndUpdate(
      { projectId: projectA._id },
      { $set: { 'superManagerInvite.completedAt': new Date() } }
    );
    const lateRegister = mockRes();
    await registerViaInvite({
      params: { token: lateInvite.body.inviteToken },
      body: { password: 'strongpass123' }
    }, lateRegister);
    assert.strictEqual(lateRegister.statusCode, 200, `Late registration failed: ${JSON.stringify(lateRegister.body)}`);
    state = await onboardingFor(projectA, admin);
    assert.strictEqual(state.onboarding.steps.superManagerInvite.status, 'accepted');

    // 7. Release revokes access and reopens the slot for a replacement.
    const release = mockRes();
    await releaseSuperManager({ project: projectB, user: { ...admin.toObject(), userId: admin._id } }, release);
    assert.strictEqual(release.statusCode, 200, `Release failed: ${JSON.stringify(release.body)}`);
    assert.strictEqual(release.body.onboarding.steps.superManagerInvite.status, 'not_started');
    state = await onboardingFor(projectB, admin);
    assert.strictEqual(state.canInviteSuperManager, true);
    assert.strictEqual(state.superManagerInvites.length, 0);
    const releasedMembership = await UserProjectMembership.findById(smMembership._id);
    assert.strictEqual(releasedMembership.isActive, false);
    assert.ok(releasedMembership.deactivatedAt);
    const releasedInvite = await EmployeeInvite.findById(accepted.body.invite._id);
    assert.strictEqual(releasedInvite.registrationStatus, 'revoked');

    const replacement = await inviteSM(projectB, admin, 'sm-onb-replacement@test.com');
    assert.strictEqual(replacement.statusCode, 201, `Replacement invite failed: ${JSON.stringify(replacement.body)}`);

    // 8. Plain managers still cannot invite a Super Manager.
    const managerAttempt = mockRes();
    await createEnterpriseInvite({
      user: { userId: plainManager._id, role: 'manager' },
      headers: { 'x-project-id': String(projectA._id) },
      body: {
        name: 'Nope', email: 'sm-onb-nope@test.com', role: 'super_manager',
        companyId: String(company._id), projectIds: [String(projectA._id)], deliveryMethod: 'manual'
      }
    }, managerAttempt);
    assert.strictEqual(managerAttempt.statusCode, 403);

    // 9. Onboarding state remains shared per project after all of this.
    assert.strictEqual(await onboardingService.getOrCreateOnboarding({ companyId: company._id, projectId: projectA._id }).then(d => d.status), 'in_progress');

    console.log('================================================================');
    console.log('PROJECT ONBOARDING SUPER MANAGER TESTS PASSED');
    console.log('================================================================');
  } finally {
    await mongoose.disconnect();
    await mongod.stop();
  }
}

run().catch(err => {
  console.error('Test suite failed:', err);
  process.exit(1);
});
