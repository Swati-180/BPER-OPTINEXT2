/**
 * Step 5 of project onboarding: the optional team-invite step is completed by
 * a real employee/manager invitation (single or bulk) or by skipping it.
 */
const assert = require('assert');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const Company = require('../models/Company');
const Project = require('../models/Project');
const User = require('../models/User');
const CompanyMembership = require('../models/CompanyMembership');
const UserProjectMembership = require('../models/UserProjectMembership');
const onboardingService = require('../services/onboardingService');
const { createEnterpriseInvite, sendInvites } = require('../controllers/inviteController');
const {
  getProjectOnboarding,
  skipTeamInvites,
  completeProjectOnboarding
} = require('../controllers/onboardingController');

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(data) { this.body = data; return this; }
  };
}

async function run() {
  const mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  try {
    await Promise.all(Object.values(mongoose.models).map(model => model.init()));

    const creatorId = new mongoose.Types.ObjectId();
    const admin = await User.create({ name: 'PA', email: 'team-pa@test.com', password: 'pw123456', role: 'admin', isActive: true });
    const actor = { userId: admin._id, role: 'admin', name: admin.name, email: admin.email };
    const company = await Company.create({ name: 'Team Co', code: 'TEAM', createdBy: creatorId });
    const skipProject = await Project.create({ companyId: company._id, name: 'Skip', code: 'SKIP', department: 'Finance & Accounting', createdBy: creatorId });
    const singleProject = await Project.create({ companyId: company._id, name: 'Single', code: 'SINGLE', department: 'Finance & Accounting', createdBy: creatorId });
    const bulkProject = await Project.create({ companyId: company._id, name: 'Bulk', code: 'BULK', department: 'Finance & Accounting', createdBy: creatorId });
    const finishProject = await Project.create({ companyId: company._id, name: 'Finish', code: 'FINISH', department: 'Finance & Accounting', createdBy: creatorId });

    await CompanyMembership.create({ companyId: company._id, userId: admin._id, role: 'project_admin', isActive: true, createdBy: creatorId });
    for (const project of [skipProject, singleProject, bulkProject, finishProject]) {
      await UserProjectMembership.create({
        companyId: company._id, projectId: project._id, userId: admin._id,
        role: 'project_admin', isActive: true, createdBy: creatorId
      });
    }

    // 1. Skipping is terminal and can unlock completion.
    for (const key of ['superManagerInvite', 'processSelection']) {
      await onboardingService.markStep({
        companyId: company._id, projectId: skipProject._id,
        step: key, status: key === 'processSelection' ? 'approved' : 'accepted'
      });
    }
    await onboardingService.markStep({
      companyId: company._id, projectId: skipProject._id,
      step: 'assumptions', status: 'completed'
    });
    const skipRes = mockRes();
    await skipTeamInvites({ project: skipProject, user: actor }, skipRes);
    assert.strictEqual(skipRes.statusCode, 200, `Skip failed: ${JSON.stringify(skipRes.body)}`);
    assert.strictEqual(skipRes.body.onboarding.steps.teamInvites.status, 'skipped');
    assert.strictEqual(skipRes.body.onboarding.ready, true);
    const done = mockRes();
    await completeProjectOnboarding({ project: skipProject, user: actor }, done);
    assert.strictEqual(done.statusCode, 200, `Completion failed: ${JSON.stringify(done.body)}`);

    // 2. A single employee invitation completes the team step for its project.
    const single = mockRes();
    await createEnterpriseInvite({
      user: actor,
      headers: { 'x-project-id': String(singleProject._id) },
      body: {
        name: 'Employee', email: 'team-emp@test.com', role: 'employee',
        companyId: String(company._id), projectIds: [String(singleProject._id)],
        deliveryMethod: 'manual'
      }
    }, single);
    assert.strictEqual(single.statusCode, 201, `Single invite failed: ${JSON.stringify(single.body)}`);
    let state = await onboardingService.getOrCreateOnboarding({ companyId: company._id, projectId: singleProject._id });
    assert.strictEqual(state.teamInvites.status, 'completed');
    assert.ok(state.teamInvites.completedAt);
    // Skipping afterwards must not overwrite a completed step.
    const lateSkip = mockRes();
    await skipTeamInvites({ project: singleProject, user: actor }, lateSkip);
    state = await onboardingService.getOrCreateOnboarding({ companyId: company._id, projectId: singleProject._id });
    assert.strictEqual(state.teamInvites.status, 'completed');

    // 3. A bulk manager/employee batch completes the step too.
    const bulk = mockRes();
    await sendInvites({
      user: actor,
      body: {
        role: 'manager',
        rows: [{ name: 'Bulk Manager', email: 'team-bulk@test.com' }]
      },
      tenantScope: { companyId: company._id, projectId: bulkProject._id },
      userProjectRole: 'project_admin'
    }, bulk);
    assert.strictEqual(bulk.statusCode, 201, `Bulk invite failed: ${JSON.stringify(bulk.body)}`);
    state = await onboardingService.getOrCreateOnboarding({ companyId: company._id, projectId: bulkProject._id });
    assert.strictEqual(state.teamInvites.status, 'completed');

    // 4. Finishing with nobody invited implicitly skips the team step.
    for (const key of ['superManagerInvite', 'processSelection']) {
      await onboardingService.markStep({
        companyId: company._id, projectId: finishProject._id,
        step: key, status: key === 'processSelection' ? 'approved' : 'accepted'
      });
    }
    await onboardingService.markStep({
      companyId: company._id, projectId: finishProject._id,
      step: 'assumptions', status: 'completed'
    });
    state = await onboardingService.getOrCreateOnboarding({ companyId: company._id, projectId: finishProject._id });
    assert.strictEqual(state.teamInvites.status, 'not_started');
    const implicitDone = mockRes();
    await completeProjectOnboarding({ project: finishProject, user: actor }, implicitDone);
    assert.strictEqual(implicitDone.statusCode, 200, `Implicit-skip completion failed: ${JSON.stringify(implicitDone.body)}`);
    assert.strictEqual(implicitDone.body.onboarding.completed, true);
    assert.strictEqual(implicitDone.body.onboarding.steps.teamInvites.status, 'skipped');
    assert.ok(implicitDone.body.onboarding.steps.teamInvites.completedAt);

    // 5. GET exposes the shared step status to the onboarding UI.
    const read = mockRes();
    await getProjectOnboarding({ project: singleProject, user: actor }, read);
    assert.strictEqual(read.body.onboarding.steps.teamInvites.status, 'completed');

    console.log('================================================================');
    console.log('PROJECT ONBOARDING TEAM INVITE TESTS PASSED');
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
