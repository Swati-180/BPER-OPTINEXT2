const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const User = require('../models/User');
const Company = require('../models/Company');
const Project = require('../models/Project');
const WDTFormDraft = require('../models/WDTFormDraft');
const { getDraft, saveDraft, deleteDraft } = require('../controllers/wdtController');

function mockRes() {
  const res = { statusCode: 200, body: null };
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.json = (data) => {
    res.body = data;
    return res;
  };
  return res;
}

(async () => {
  const mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());

  try {
    const creatorId = new mongoose.Types.ObjectId();
    const companyA = await Company.create({ name: 'Alpha', code: 'ALPHA', createdBy: creatorId });
    const projA = await Project.create({ companyId: companyA._id, name: 'Proj A', code: 'PA', department: 'Finance', createdBy: creatorId });
    const projB = await Project.create({ companyId: companyA._id, name: 'Proj B', code: 'PB', department: 'HR', createdBy: creatorId });

    const emp1 = await User.create({ name: 'Emp 1', email: 'e1@a.com', password: 'Pass123!', role: 'employee' });
    const emp2 = await User.create({ name: 'Emp 2', email: 'e2@a.com', password: 'Pass123!', role: 'employee' });

    // 1. Save draft for emp1 in projA
    const saveRes1 = mockRes();
    await saveDraft({
      user: { userId: emp1._id },
      tenantScope: { companyId: companyA._id, projectId: projA._id },
      body: { currentStep: 2, payload: { rows: [{ subProcess: 'Billing' }] }, clientUpdatedAt: 2000 },
    }, saveRes1);
    assert.equal(saveRes1.statusCode, 200);
    assert.equal(saveRes1.body.draft.currentStep, 2);

    // 2. Stale autosave (clientUpdatedAt: 1000 < 2000) -> 409
    const staleRes = mockRes();
    await saveDraft({
      user: { userId: emp1._id },
      tenantScope: { companyId: companyA._id, projectId: projA._id },
      body: { currentStep: 1, payload: { rows: [] }, clientUpdatedAt: 1000 },
    }, staleRes);
    assert.equal(staleRes.statusCode, 409);

    // 3. emp2 cannot see emp1's draft
    const emp2Get = mockRes();
    await getDraft({ user: { userId: emp2._id }, tenantScope: { companyId: companyA._id, projectId: projA._id } }, emp2Get);
    assert.equal(emp2Get.body.draft, null);

    // 4. emp1 in projB cannot see projA draft
    const projBGet = mockRes();
    await getDraft({ user: { userId: emp1._id }, tenantScope: { companyId: companyA._id, projectId: projB._id } }, projBGet);
    assert.equal(projBGet.body.draft, null);

    // 5. Delete draft
    const delRes = mockRes();
    await deleteDraft({ user: { userId: emp1._id }, tenantScope: { companyId: companyA._id, projectId: projA._id } }, delRes);
    assert.equal(delRes.body.deleted, true);
    assert.equal(await WDTFormDraft.countDocuments({ userId: emp1._id }), 0);

    console.log('PASS: WDTFormDraft persistence, stale-save protection, and user/tenant isolation tests passed.');
  } finally {
    await mongoose.disconnect();
    await mongod.stop();
  }
})();
