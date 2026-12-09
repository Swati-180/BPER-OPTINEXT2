/**
 * Step 1 of project onboarding: one shared onboarding document per project.
 * Any Company/Project Admin sees and advances the same progress; completion by
 * one admin makes every admin skip onboarding for that project.
 */
const assert = require('assert');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const Company = require('../models/Company');
const Project = require('../models/Project');
const User = require('../models/User');
const CompanyMembership = require('../models/CompanyMembership');
const UserProjectMembership = require('../models/UserProjectMembership');
const ProjectOnboarding = require('../models/ProjectOnboarding');
const ProjectProcessSelection = require('../models/ProjectProcessSelection');
const onboardingService = require('../services/onboardingService');
const {
  getProjectOnboarding,
  completeProjectOnboarding,
  completeAssumptionsStep
} = require('../controllers/onboardingController');
const { requireProjectAdmin } = require('../middleware/tenantAuth');

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(data) { this.body = data; return this; }
  };
}

async function openOnboarding(project, user) {
  const res = mockRes();
  await getProjectOnboarding({ project, user }, res);
  assert.strictEqual(res.statusCode, 200, `GET onboarding failed: ${JSON.stringify(res.body)}`);
  return res.body;
}

async function run() {
  const mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  try {
    await Promise.all([ProjectOnboarding.init(), ProjectProcessSelection.init()]);

    const creatorId = new mongoose.Types.ObjectId();
    const adminA = await User.create({ name: 'Admin A', email: 'onb-a@test.com', password: 'pw123456', role: 'admin', isActive: true });
    const adminB = await User.create({ name: 'Admin B', email: 'onb-b@test.com', password: 'pw123456', role: 'admin', isActive: true });
    const manager = await User.create({ name: 'Manager', email: 'onb-m@test.com', password: 'pw123456', role: 'manager', isActive: true });

    const company = await Company.create({ name: 'Onboarding Co', code: 'ONB', createdBy: creatorId });
    const project = await Project.create({
      companyId: company._id, name: 'Onboarding Project', code: 'ONBP',
      department: 'Finance & Accounting', createdBy: creatorId
    });
    const otherProject = await Project.create({
      companyId: company._id, name: 'Second Project', code: 'ONB2',
      department: 'Finance & Accounting', createdBy: creatorId
    });

    for (const user of [adminA, adminB]) {
      await CompanyMembership.create({
        companyId: company._id, userId: user._id, role: 'project_admin', isActive: true, createdBy: creatorId
      });
      await UserProjectMembership.create({
        companyId: company._id, projectId: project._id, userId: user._id,
        role: 'project_admin', isActive: true, createdBy: creatorId
      });
    }
    await UserProjectMembership.create({
      companyId: company._id, projectId: project._id, userId: manager._id,
      role: 'manager', isActive: true, createdBy: creatorId
    });

    // 1. First access creates one doc; a second admin sees that same doc.
    const first = await openOnboarding(project, adminA);
    const second = await openOnboarding(project, adminB);
    assert.strictEqual(first.onboarding.completed, false);
    assert.strictEqual(second.onboarding.completed, false);
    assert.strictEqual(await ProjectOnboarding.countDocuments({ projectId: project._id }), 1);
    assert.strictEqual(first.onboarding.ready, false);
    assert.strictEqual(first.onboarding.steps.assumptions.status, 'not_started');
    assert.strictEqual(first.processSelection.status, 'draft');
    assert.deepStrictEqual(first.processSelection.items, []);

    // 2. Steps marked by different admins are visible to both.
    await onboardingService.markStep({
      companyId: company._id, projectId: project._id,
      step: 'superManagerInvite', status: 'skipped'
    });
    await onboardingService.markStep({
      companyId: company._id, projectId: project._id,
      step: 'teamInvites', status: 'skipped'
    });
    const afterSteps = await openOnboarding(project, adminB);
    assert.strictEqual(afterSteps.onboarding.steps.superManagerInvite.status, 'skipped');
    assert.strictEqual(afterSteps.onboarding.steps.teamInvites.status, 'skipped');
    assert.strictEqual(afterSteps.onboarding.ready, false, 'process selection is still required');

    // 3. Cannot finish before the mandatory process selection is approved.
    const premature = mockRes();
    await completeProjectOnboarding({ project, user: adminA }, premature);
    assert.strictEqual(premature.statusCode, 409);
    assert.strictEqual(premature.body.reason, 'not_ready');

    // 4. Completing by one admin marks the shared doc — not a per-admin copy.
    //    (The SM step is optional: the earlier explicit skip is terminal and
    //    satisfies onboarding once process + assumptions are done.)
    await onboardingService.markStep({
      companyId: company._id, projectId: project._id,
      step: 'processSelection', status: 'approved'
    });
    // Assumptions are required too — finishing before completing them fails.
    const prematureAssumptions = mockRes();
    await completeProjectOnboarding({ project, user: adminA }, prematureAssumptions);
    assert.strictEqual(prematureAssumptions.statusCode, 409);
    assert.strictEqual(prematureAssumptions.body.reason, 'not_ready');

    const assumptionsDoneMain = mockRes();
    await completeAssumptionsStep({ project, user: adminA }, assumptionsDoneMain);
    assert.strictEqual(assumptionsDoneMain.statusCode, 200, `Assumptions complete failed: ${JSON.stringify(assumptionsDoneMain.body)}`);
    assert.strictEqual(assumptionsDoneMain.body.onboarding.steps.assumptions.status, 'completed');

    const done = mockRes();
    await completeProjectOnboarding({ project, user: adminA }, done);
    assert.strictEqual(done.statusCode, 200, `Completion failed: ${JSON.stringify(done.body)}`);
    assert.strictEqual(done.body.onboarding.completed, true);
    assert.strictEqual(done.body.onboarding.steps.superManagerInvite.status, 'skipped', 'onboarding completes without an SM when the step was skipped');
    assert.ok(done.body.onboarding.steps.superManagerInvite.completedAt);
    assert.strictEqual(done.body.onboarding.steps.assumptions.status, 'completed');
    assert.strictEqual(String(done.body.onboarding.completedBy), String(adminA._id));
    assert.strictEqual(await ProjectOnboarding.countDocuments({ projectId: project._id }), 1);

    // 5. Another admin sees completion; a second completion is a no-op.
    const seenByB = await openOnboarding(project, adminB);
    assert.strictEqual(seenByB.onboarding.completed, true);
    const again = mockRes();
    await completeProjectOnboarding({ project, user: adminB }, again);
    assert.strictEqual(again.statusCode, 409);
    assert.strictEqual(again.body.reason, 'already_completed');
    assert.strictEqual(String(again.body.onboarding.completedBy), String(adminA._id));

    // 6a. A sent-but-unaccepted SM invite still blocks Finish — only accepted
    //     or explicitly skipped are terminal for the SM step.
    await onboardingService.markStep({
      companyId: company._id, projectId: otherProject._id,
      step: 'processSelection', status: 'approved'
    });
    await onboardingService.markStep({
      companyId: company._id, projectId: otherProject._id,
      step: 'assumptions', status: 'completed'
    });
    await onboardingService.markStep({
      companyId: company._id, projectId: otherProject._id,
      step: 'superManagerInvite', status: 'invited'
    });
    const invitedBlock = mockRes();
    await completeProjectOnboarding({ project: otherProject, user: adminA }, invitedBlock);
    assert.strictEqual(invitedBlock.statusCode, 409);
    assert.strictEqual(invitedBlock.body.reason, 'not_ready', 'pending SM invite must block Finish');

    // 6. Terminal steps are idempotent and distinct steps don't clobber each other.
    await Promise.all([
      onboardingService.markStep({
        companyId: company._id, projectId: otherProject._id,
        step: 'superManagerInvite', status: 'accepted'
      }),
      onboardingService.markStep({
        companyId: company._id, projectId: otherProject._id,
        step: 'teamInvites', status: 'completed'
      }),
      onboardingService.markStep({
        companyId: company._id, projectId: otherProject._id,
        step: 'superManagerInvite', status: 'accepted'
      })
    ]);
    const concurrent = await onboardingService.getOrCreateOnboarding({
      companyId: company._id, projectId: otherProject._id
    });
    assert.strictEqual(concurrent.superManagerInvite.status, 'accepted');
    assert.ok(concurrent.superManagerInvite.completedAt);
    assert.strictEqual(concurrent.teamInvites.status, 'completed');
    assert.ok(concurrent.teamInvites.completedAt);
    assert.strictEqual(await ProjectOnboarding.countDocuments({ projectId: otherProject._id }), 1);

    // 6b. Assumptions step completes via its endpoint.
    const assumptionsDone = mockRes();
    await completeAssumptionsStep({ project: otherProject, user: adminB }, assumptionsDone);
    assert.strictEqual(assumptionsDone.statusCode, 200, `Assumptions complete failed: ${JSON.stringify(assumptionsDone.body)}`);
    assert.strictEqual(assumptionsDone.body.onboarding.steps.assumptions.status, 'completed');
    assert.ok(assumptionsDone.body.onboarding.steps.assumptions.completedAt);

    // 7. Process selection is also one doc per project.
    const selectionA = await onboardingService.getSelection({ companyId: company._id, projectId: project._id });
    const selectionB = await onboardingService.getSelection({ companyId: company._id, projectId: project._id });
    assert.strictEqual(String(selectionA._id), String(selectionB._id));
    assert.strictEqual(selectionA.status, 'draft');
    assert.deepStrictEqual(selectionA.items, []);
    assert.deepStrictEqual(selectionA.history, []);
    await assert.rejects(() => ProjectProcessSelection.create({
      companyId: company._id, projectId: project._id
    }), err => err.code === 11000);

    // 8. Project-admin gate: managers cannot read onboarding; admins can.
    const managerReq = { user: { userId: manager._id, role: 'manager' }, params: { id: String(project._id) } };
    const managerRes = mockRes();
    let managerNext = false;
    await requireProjectAdmin(managerReq, managerRes, () => { managerNext = true; });
    assert.strictEqual(managerNext, false);
    assert.strictEqual(managerRes.statusCode, 403);

    const adminReq = { user: { userId: adminB._id, role: 'admin' }, params: { id: String(project._id) } };
    const adminRes = mockRes();
    let adminNext = false;
    await requireProjectAdmin(adminReq, adminRes, () => { adminNext = true; });
    assert.strictEqual(adminNext, true, `Admin gate failed: ${JSON.stringify(adminRes.body)}`);

    console.log('================================================================');
    console.log('PROJECT ONBOARDING STATE TESTS PASSED');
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
