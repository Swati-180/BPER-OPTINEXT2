/**
 * Step 3 of project onboarding: process-list state machine
 * draft -> in_review -> changes_made/changes_requested -> approved, with admin/SM role gates,
 * audit entries, and the shared onboarding step kept in sync.
 */
const assert = require('assert');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const Company = require('../models/Company');
const Project = require('../models/Project');
const User = require('../models/User');
const CompanyMembership = require('../models/CompanyMembership');
const UserProjectMembership = require('../models/UserProjectMembership');
const AuditLog = require('../models/AuditLog');
const onboardingService = require('../services/onboardingService');
const {
  saveDraft,
  submitForReview,
  sendBackForChanges,
  approveSelection,
  approveSelectionReview
} = require('../controllers/processSelectionController');
const { requireProjectSuperManager } = require('../middleware/tenantAuth');
const { getProjectProcessSelection } = require('../controllers/onboardingController');

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(data) { this.body = data; return this; }
  };
}

function makeReq(user, project, body = {}) {
  return {
    user,
    project,
    params: { id: String(project._id) },
    headers: { 'x-project-id': String(project._id) },
    body,
    ip: '127.0.0.1',
    tenantScope: { companyId: project.companyId, projectId: project._id }
  };
}

const ITEMS = [
  {
    majorProcess: 'Talent Management',
    process: 'Recruitment',
    subProcesses: ['Sourcing'],
    activities: ['Post job ad', 'Screen CVs']
  },
  {
    majorProcess: 'Finance',
    process: 'Book closing & Audit',
    subProcesses: ['Month-end close'],
    activities: ['Reconcile accounts']
  }
];

async function stepStatus(scope) {
  const doc = await onboardingService.getOrCreateOnboarding(scope);
  return doc.processSelection.status;
}

async function run() {
  const mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  try {
    await Promise.all(Object.values(mongoose.models).map(model => model.init()));

    const creatorId = new mongoose.Types.ObjectId();
    const admin = await User.create({ name: 'PA', email: 'wf-pa@test.com', password: 'pw123456', role: 'admin', isActive: true });
    const superManager = await User.create({ name: 'SM', email: 'wf-sm@test.com', password: 'pw123456', role: 'manager', isActive: true });
    const plainManager = await User.create({ name: 'Manager', email: 'wf-m@test.com', password: 'pw123456', role: 'manager', isActive: true });
    const adminUser = { userId: admin._id, role: 'admin', name: admin.name, email: admin.email };
    const smUser = { userId: superManager._id, role: 'manager', name: superManager.name, email: superManager.email };

    const company = await Company.create({ name: 'Workflow Co', code: 'WFCO', createdBy: creatorId });
    const project = await Project.create({ companyId: company._id, name: 'Workflow Project', code: 'WFP', department: 'Finance & Accounting', createdBy: admin._id });
    const otherProject = await Project.create({ companyId: company._id, name: 'Other Project', code: 'WFO', department: 'Finance & Accounting', createdBy: admin._id });
    const scope = { companyId: company._id, projectId: project._id };

    await CompanyMembership.create({ companyId: company._id, userId: admin._id, role: 'project_admin', isActive: true, createdBy: creatorId });
    for (const pid of [project._id, otherProject._id]) {
      await UserProjectMembership.create({ companyId: company._id, projectId: pid, userId: admin._id, role: 'project_admin', isActive: true, createdBy: creatorId });
    }
    // SM membership starts inactive so the submit gate can be tested.
    const smMembership = await UserProjectMembership.create({
      companyId: company._id, projectId: project._id, userId: superManager._id,
      role: 'super_manager', isActive: false, createdBy: creatorId
    });
    await UserProjectMembership.create({
      companyId: company._id, projectId: project._id, userId: plainManager._id,
      role: 'manager', isActive: true, createdBy: creatorId
    });
    await UserProjectMembership.create({
      companyId: company._id, projectId: otherProject._id, userId: superManager._id,
      role: 'super_manager', isActive: true, createdBy: creatorId
    });

    // 1. Invalid items are rejected.
    const invalid = mockRes();
    await saveDraft(makeReq(adminUser, project, { items: [{ majorProcess: 'Only major' }] }), invalid);
    assert.strictEqual(invalid.statusCode, 400);

    // 2. Admin saves a draft; selection and onboarding step agree.
    const draft = mockRes();
    await saveDraft(makeReq(adminUser, project, { items: ITEMS }), draft);
    assert.strictEqual(draft.statusCode, 200, `Draft failed: ${JSON.stringify(draft.body)}`);
    assert.strictEqual(draft.body.processSelection.status, 'draft');
    assert.strictEqual(draft.body.processSelection.items.length, 2);
    assert.strictEqual(draft.body.processSelection.items[0].activities.length, 2);
    assert.strictEqual(await stepStatus(scope), 'draft');
    assert.strictEqual(draft.body.processSelection.history.length, 1);

    // 3. Cannot submit without an accepted Super Manager.
    const blockedSubmit = mockRes();
    await submitForReview(makeReq(adminUser, project, {}), blockedSubmit);
    assert.strictEqual(blockedSubmit.statusCode, 409);
    assert.match(blockedSubmit.body.message, /Super Manager/);

    // 4. With an accepted SM, submit moves to in_review and logs an audit.
    await UserProjectMembership.updateOne({ _id: smMembership._id }, { $set: { isActive: true } });
    const submitted = mockRes();
    await submitForReview(makeReq(adminUser, project, { note: 'Please review.' }), submitted);
    assert.strictEqual(submitted.statusCode, 200, `Submit failed: ${JSON.stringify(submitted.body)}`);
    assert.strictEqual(submitted.body.processSelection.status, 'in_review');
    assert.strictEqual(String(submitted.body.processSelection.submittedBy), String(admin._id));
    assert.strictEqual(await stepStatus(scope), 'in_review');
    assert.ok(await AuditLog.exists({ action: 'PROCESS_SELECTION_SUBMITTED' }));

    // 5. (Admin final-approve override during review is covered in scenario 14.)

    // 6. SM edits the list and sends it back with changes.
    const edited = [
      ITEMS[0],
      { majorProcess: 'Finance', process: 'Accounts Payable', subProcesses: ['Invoice review'], activities: ['Verify invoice'] }
    ];
    const sentBack = mockRes();
    // Real SM route has no req.project (tenant scope only) — exercise that path.
    const smRouteReq = { ...makeReq(smUser, project, { items: edited, note: 'Replace the second process.' }), project: undefined };
    await sendBackForChanges(smRouteReq, sentBack);
    assert.strictEqual(sentBack.statusCode, 200, `Send-back failed: ${JSON.stringify(sentBack.body)}`);
    assert.strictEqual(sentBack.body.processSelection.status, 'changes_made');
    assert.strictEqual(sentBack.body.processSelection.history.at(-1).action, 'changes_made');
    assert.strictEqual(sentBack.body.processSelection.items[1].process, 'Accounts Payable');
    assert.strictEqual(sentBack.body.processSelection.history.at(-1).note, 'Replace the second process.');
    assert.strictEqual(String(sentBack.body.processSelection.reviewedBy), String(superManager._id));
    assert.strictEqual(await stepStatus(scope), 'changes_made');
    assert.ok(await AuditLog.exists({ action: 'PROCESS_SELECTION_CHANGES_MADE' }));

    // 7. Only a project-scoped Super Manager can send a list back.
    const managerGateRes = mockRes();
    let managerNext = false;
    await requireProjectSuperManager({
      user: { userId: plainManager._id, role: 'manager' },
      headers: { 'x-project-id': String(project._id) },
      params: { id: String(project._id) }
    }, managerGateRes, () => { managerNext = true; });
    assert.strictEqual(managerNext, false);
    assert.strictEqual(managerGateRes.statusCode, 403);

    const smGateRes = mockRes();
    let smNext = false;
    await requireProjectSuperManager({
      user: { userId: superManager._id, role: 'manager' },
      headers: { 'x-project-id': String(project._id) },
      params: { id: String(project._id) }
    }, smGateRes, () => { smNext = true; });
    assert.strictEqual(smNext, true, `SM gate failed: ${JSON.stringify(smGateRes.body)}`);

    // 8. Admin revises the list after changes, then approves it.
    const revised = mockRes();
    await saveDraft(makeReq(adminUser, project, { items: edited }), revised);
    assert.strictEqual(revised.statusCode, 200);
    assert.strictEqual(revised.body.processSelection.status, 'draft');

    const approved = mockRes();
    await approveSelection(makeReq(adminUser, project, {}), approved);
    assert.strictEqual(approved.statusCode, 200, `Approve failed: ${JSON.stringify(approved.body)}`);
    assert.strictEqual(approved.body.processSelection.status, 'approved');
    assert.ok(approved.body.processSelection.approvedAt);
    assert.strictEqual(await stepStatus(scope), 'approved');
    const onboarding = await onboardingService.getOrCreateOnboarding(scope);
    assert.ok(onboarding.processSelection.completedAt, 'Approving completes the mandatory onboarding step');
    assert.ok(await AuditLog.exists({ action: 'PROCESS_SELECTION_APPROVED' }));

    // 9. Re-approving an unchanged approved list is an idempotent no-op.
    const again = mockRes();
    await approveSelection(makeReq(adminUser, project, {}), again);
    assert.strictEqual(again.statusCode, 200);
    assert.strictEqual(again.body.processSelection.status, 'approved');

    // 10. Super Manager can read the selection via tenant scope only (review route),
    //     and history entries carry readable actor names for the UI timeline.
    const reviewRead = mockRes();
    await getProjectProcessSelection({
      user: smUser,
      project: undefined,
      tenantScope: { companyId: company._id, projectId: project._id },
      params: { id: String(project._id) }
    }, reviewRead);
    assert.strictEqual(reviewRead.statusCode, 200, `SM review read failed: ${JSON.stringify(reviewRead.body)}`);
    assert.strictEqual(reviewRead.body.processSelection.status, 'approved');
    const lastHistory = reviewRead.body.processSelection.history.at(-1);
    assert.strictEqual(lastHistory.action, 'approved');
    assert.strictEqual(lastHistory.actorName, 'PA');

    // 11. Another project is untouched until its own workflow runs.
    const other = await onboardingService.getSelection({ companyId: company._id, projectId: otherProject._id });
    assert.strictEqual(other.status, 'draft');
    assert.deepStrictEqual(other.items, []);

    // 12. Super Manager can approve from review, saving their edited items.
    const otherScope = { companyId: company._id, projectId: otherProject._id };
    const otherDraft = mockRes();
    await saveDraft(makeReq(adminUser, otherProject, { items: ITEMS }), otherDraft);
    assert.strictEqual(otherDraft.statusCode, 200);
    await UserProjectMembership.findOneAndUpdate(
      { projectId: otherProject._id, userId: superManager._id },
      { $set: { isActive: true } }
    );
    const otherSubmit = mockRes();
    await submitForReview(makeReq(adminUser, otherProject, {}), otherSubmit);
    assert.strictEqual(otherSubmit.statusCode, 200, `Other submit failed: ${JSON.stringify(otherSubmit.body)}`);

    const plainGateRes = mockRes();
    let plainNext = false;
    await requireProjectSuperManager({
      user: { userId: plainManager._id, role: 'manager' },
      headers: { 'x-project-id': String(otherProject._id) },
      params: { id: String(otherProject._id) }
    }, plainGateRes, () => { plainNext = true; });
    assert.strictEqual(plainNext, false);
    assert.strictEqual(plainGateRes.statusCode, 403);

    const smApproved = mockRes();
    const smApproveReq = {
      ...makeReq(smUser, otherProject, { items: [ITEMS[1]], note: 'Approved as-is by SM.' }),
      project: undefined
    };
    await approveSelectionReview(smApproveReq, smApproved);
    assert.strictEqual(smApproved.statusCode, 200, `SM approve failed: ${JSON.stringify(smApproved.body)}`);
    // SM approval is intermediate only — not final, onboarding step incomplete.
    assert.strictEqual(smApproved.body.processSelection.status, 'sm_approved');
    assert.strictEqual(smApproved.body.processSelection.approvedAt, null);
    assert.strictEqual(smApproved.body.processSelection.items.length, 1);
    assert.strictEqual(smApproved.body.processSelection.items[0].process, 'Book closing & Audit');
    assert.strictEqual(smApproved.body.processSelection.history.at(-1).action, 'sm_approved');
    assert.strictEqual(smApproved.body.processSelection.history.at(-1).actorName, 'SM');
    assert.strictEqual(await stepStatus(otherScope), 'sm_approved');

    const smApproveAgain = mockRes();
    await approveSelectionReview(smApproveReq, smApproveAgain);
    assert.strictEqual(smApproveAgain.statusCode, 409);

    // Admin can still edit from sm_approved (returns to draft), resubmit, get
    // SM approval again, and only then give the final approval.
    const editAfterSm = mockRes();
    await saveDraft(makeReq(adminUser, otherProject, { items: [ITEMS[1]] }), editAfterSm);
    assert.strictEqual(editAfterSm.statusCode, 200, `Save after SM approval failed: ${JSON.stringify(editAfterSm.body)}`);
    assert.strictEqual(editAfterSm.body.processSelection.status, 'draft');
    assert.strictEqual(await stepStatus(otherScope), 'draft');

    const resubmit = mockRes();
    await submitForReview(makeReq(adminUser, otherProject, {}), resubmit);
    assert.strictEqual(resubmit.statusCode, 200);
    const smApproved2 = mockRes();
    await approveSelectionReview(smApproveReq, smApproved2);
    assert.strictEqual(smApproved2.statusCode, 200);
    assert.strictEqual(smApproved2.body.processSelection.status, 'sm_approved');

    const finalApprove = mockRes();
    await approveSelection(
      makeReq(adminUser, otherProject, { note: 'Approved directly by the admin; Super Manager review was skipped.' }),
      finalApprove
    );
    assert.strictEqual(finalApprove.statusCode, 200, `Final admin approval failed: ${JSON.stringify(finalApprove.body)}`);
    assert.strictEqual(finalApprove.body.processSelection.status, 'approved');
    assert.ok(finalApprove.body.processSelection.approvedAt);
    assert.strictEqual(finalApprove.body.processSelection.history.at(-1).action, 'approved');
    assert.strictEqual(finalApprove.body.processSelection.history.at(-1).actorName, 'PA');
    assert.strictEqual(finalApprove.body.processSelection.history.at(-1).note, '',
      'legacy hardcoded approval note must be stripped from serialized history');
    assert.strictEqual(await stepStatus(otherScope), 'approved');

    // 13. Post-completion edit: saving from approved reopens the selection to
    //     draft while the onboarding doc itself stays completed.
    await onboardingService.markStep({ ...otherScope, step: 'superManagerInvite', status: 'accepted' });
    await onboardingService.markStep({ ...otherScope, step: 'assumptions', status: 'completed' });
    const completedDoc = await onboardingService.completeIfReady({ ...otherScope, actorId: admin._id });
    assert.strictEqual(completedDoc.completed, true);
    let otherDoc = await onboardingService.getOrCreateOnboarding(otherScope);
    assert.strictEqual(otherDoc.status, 'completed');

    const reopenDraft = mockRes();
    await saveDraft(makeReq(adminUser, otherProject, { items: [ITEMS[0]] }), reopenDraft);
    assert.strictEqual(reopenDraft.statusCode, 200, `Reopen save failed: ${JSON.stringify(reopenDraft.body)}`);
    assert.strictEqual(reopenDraft.body.processSelection.status, 'draft');
    otherDoc = await onboardingService.getOrCreateOnboarding(otherScope);
    assert.strictEqual(otherDoc.status, 'completed', 'onboarding doc must stay completed during edit');
    assert.strictEqual(otherDoc.processSelection.status, 'draft');

    const reopenSubmit = mockRes();
    await submitForReview(makeReq(adminUser, otherProject, {}), reopenSubmit);
    assert.strictEqual(reopenSubmit.statusCode, 200);
    otherDoc = await onboardingService.getOrCreateOnboarding(otherScope);
    assert.strictEqual(otherDoc.status, 'completed');
    assert.strictEqual(otherDoc.processSelection.status, 'in_review');

    const reopenSmApprove = mockRes();
    await approveSelectionReview(smApproveReq, reopenSmApprove);
    assert.strictEqual(reopenSmApprove.statusCode, 200);
    assert.strictEqual(reopenSmApprove.body.processSelection.status, 'sm_approved');

    const reopenFinal = mockRes();
    await approveSelection(makeReq(adminUser, otherProject, {}), reopenFinal);
    assert.strictEqual(reopenFinal.statusCode, 200);
    assert.strictEqual(reopenFinal.body.processSelection.status, 'approved');
    otherDoc = await onboardingService.getOrCreateOnboarding(otherScope);
    assert.strictEqual(otherDoc.status, 'completed');
    assert.strictEqual(otherDoc.processSelection.status, 'approved');

    // 14. Approve/submit persist items silently: no draft_saved entries, and
    //     re-approving an unchanged approved list is an idempotent no-op.
    const draftSavedCount = async () =>
      (await onboardingService.getSelection(otherScope)).history.filter(h => h.action === 'draft_saved').length;
    const draftsBefore = await draftSavedCount();
    const historyBefore = (await onboardingService.getSelection(otherScope)).history.length;

    const reapproveSame = mockRes();
    await approveSelection(makeReq(adminUser, otherProject, { items: [ITEMS[1]] }), reapproveSame);
    assert.strictEqual(reapproveSame.statusCode, 200, `Idempotent re-approve failed: ${JSON.stringify(reapproveSame.body)}`);
    assert.strictEqual(reapproveSame.body.processSelection.status, 'approved');
    assert.strictEqual((await onboardingService.getSelection(otherScope)).history.length, historyBefore);
    assert.strictEqual(await draftSavedCount(), draftsBefore);

    const reapproveChanged = mockRes();
    await approveSelection(makeReq(adminUser, otherProject, { items: ITEMS }), reapproveChanged);
    assert.strictEqual(reapproveChanged.statusCode, 200, `Changed re-approve failed: ${JSON.stringify(reapproveChanged.body)}`);
    assert.strictEqual(reapproveChanged.body.processSelection.items.length, 2);
    assert.strictEqual(reapproveChanged.body.processSelection.history.at(-1).action, 'approved');
    assert.strictEqual(await draftSavedCount(), draftsBefore);

    const submitEdited = mockRes();
    await submitForReview(makeReq(adminUser, otherProject, { items: [ITEMS[0]] }), submitEdited);
    assert.strictEqual(submitEdited.statusCode, 200, `Submit-with-items failed: ${JSON.stringify(submitEdited.body)}`);
    assert.strictEqual(submitEdited.body.processSelection.status, 'in_review');
    assert.strictEqual(submitEdited.body.processSelection.items.length, 1);
    assert.strictEqual(submitEdited.body.processSelection.items[0].process, 'Recruitment');
    assert.strictEqual(submitEdited.body.processSelection.history.at(-1).action, 'submitted_for_review');
    assert.strictEqual(await draftSavedCount(), draftsBefore);

    // Admin override: final approval does not require the SM to approve first.
    const adminOverride = mockRes();
    await approveSelection(makeReq(adminUser, otherProject, { items: [ITEMS[0]] }), adminOverride);
    assert.strictEqual(adminOverride.statusCode, 200, `Admin override approve failed: ${JSON.stringify(adminOverride.body)}`);
    assert.strictEqual(adminOverride.body.processSelection.status, 'approved');
    const smAfterOverride = mockRes();
    await approveSelectionReview(smApproveReq, smAfterOverride);
    assert.strictEqual(smAfterOverride.statusCode, 409);

    // Resubmit from approved so the completeness scenarios below start in_review.
    const resubmitAfterOverride = mockRes();
    await submitForReview(makeReq(adminUser, otherProject, { items: [ITEMS[0]] }), resubmitAfterOverride);
    assert.strictEqual(resubmitAfterOverride.statusCode, 200);
    assert.strictEqual(resubmitAfterOverride.body.processSelection.status, 'in_review');

    // 15. Completeness validation: every selected process needs a sub-process.
    //     Draft saves stay exempt (work in progress); transitions reject.
    const noLeafItem = { ...ITEMS[0], subProcesses: [], activities: [] };
    const smNoLeafReq = {
      ...makeReq(smUser, otherProject, { items: [noLeafItem] }),
      project: undefined
    };
    const smNoLeaf = mockRes();
    await sendBackForChanges(smNoLeafReq, smNoLeaf);
    assert.strictEqual(smNoLeaf.statusCode, 400);
    assert.match(smNoLeaf.body.message, /sub-process/);

    const smEditedNoNote = mockRes();
    await sendBackForChanges(
      { ...makeReq(smUser, otherProject, { items: [ITEMS[1]] }), project: undefined },
      smEditedNoNote
    );
    assert.strictEqual(smEditedNoNote.statusCode, 400);
    assert.match(smEditedNoNote.body.message, /explaining your changes/);

    const smSendBackNoNote = mockRes();
    await sendBackForChanges(
      { ...makeReq(smUser, otherProject, { items: [ITEMS[0]] }), project: undefined },
      smSendBackNoNote
    );
    assert.strictEqual(smSendBackNoNote.statusCode, 400);
    assert.match(smSendBackNoNote.body.message, /requested changes/);

    const smSendBackOk = mockRes();
    await sendBackForChanges(
      { ...makeReq(smUser, otherProject, { items: [ITEMS[0]], note: 'Please review the leaves.' }), project: undefined },
      smSendBackOk
    );
    assert.strictEqual(smSendBackOk.statusCode, 200);
    assert.strictEqual(smSendBackOk.body.processSelection.status, 'changes_requested');

    const draftNoLeaf = mockRes();
    await saveDraft(makeReq(adminUser, otherProject, { items: [noLeafItem] }), draftNoLeaf);
    assert.strictEqual(draftNoLeaf.statusCode, 200, 'manual draft save stays exempt as work in progress');

    const submitNoLeaf = mockRes();
    await submitForReview(makeReq(adminUser, otherProject, {}), submitNoLeaf);
    assert.strictEqual(submitNoLeaf.statusCode, 400);
    assert.match(submitNoLeaf.body.message, /sub-process/);

    const approveNoLeaf = mockRes();
    await approveSelection(makeReq(adminUser, otherProject, {}), approveNoLeaf);
    assert.strictEqual(approveNoLeaf.statusCode, 400);
    assert.match(approveNoLeaf.body.message, /sub-process/);

    // SM approving with edits but no explanatory note is rejected.
    const validDraft = mockRes();
    await saveDraft(makeReq(adminUser, otherProject, { items: ITEMS }), validDraft);
    assert.strictEqual(validDraft.statusCode, 200);
    const resubmit2 = mockRes();
    await submitForReview(makeReq(adminUser, otherProject, {}), resubmit2);
    assert.strictEqual(resubmit2.statusCode, 200);
    const smApproveNoNote = mockRes();
    await approveSelectionReview(
      { ...makeReq(smUser, otherProject, { items: [ITEMS[1]] }), project: undefined },
      smApproveNoNote
    );
    assert.strictEqual(smApproveNoNote.statusCode, 400);
    assert.match(smApproveNoNote.body.message, /note/);
    const smApproveWithNote = mockRes();
    await approveSelectionReview(smApproveReq, smApproveWithNote);
    assert.strictEqual(smApproveWithNote.statusCode, 200);
    assert.strictEqual(smApproveWithNote.body.processSelection.status, 'sm_approved');

    console.log('================================================================');
    console.log('PROJECT ONBOARDING PROCESS WORKFLOW TESTS PASSED');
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
