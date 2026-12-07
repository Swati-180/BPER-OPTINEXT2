const test = require('node:test');
const assert = require('node:assert');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const User = require('../models/User');
const Company = require('../models/Company');
const Project = require('../models/Project');
const WDTSubmission = require('../models/WDTSubmission');
const AuditLog = require('../models/AuditLog');
const {
  getSubmissions,
  requestEditAccess,
  decideEditRequest,
} = require('../controllers/wdtController');

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(c) {
      this.statusCode = c;
      return this;
    },
    json(d) {
      this.body = d;
      return this;
    },
  };
}

test('Manager project-wide queue visibility and Edit Request lifecycle', async () => {
  const mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());

  try {
    const ownerId = new mongoose.Types.ObjectId();
    const company = await Company.create({ name: 'Co A', code: 'COA', isActive: true, createdBy: ownerId });
    const projA = await Project.create({ name: 'Proj A', code: 'PA', department: 'Finance & Accounting', companyId: company._id, isActive: true, createdBy: ownerId });
    const projB = await Project.create({ name: 'Proj B', code: 'PB', department: 'HR', companyId: company._id, isActive: true, createdBy: ownerId });

    const manager = await User.create({ name: 'Mgr', email: 'mgr@coa.com', password: 'Pass123!', role: 'manager', userType: 'manager', department: 'HR', isActive: true });
    const emp1 = await User.create({ name: 'Emp 1', email: 'emp1@coa.com', password: 'Pass123!', employeeId: 'EMP-1', role: 'employee', department: 'Finance & Accounting', isActive: true });
    const emp2 = await User.create({ name: 'Emp 2', email: 'emp2@coa.com', password: 'Pass123!', employeeId: 'EMP-2', role: 'employee', department: 'Finance & Accounting', isActive: true });

    const subA = await WDTSubmission.create({
      referenceId: 'REF-A-1',
      companyId: company._id,
      projectId: projA._id,
      month: 12,
      year: 2026,
      totalHours: 160,
      status: 'Under Review',
      employee: { employeeId: 'EMP-1', name: 'Emp 1', email: 'emp1@coa.com', department: 'Finance & Accounting' },
    });

    await WDTSubmission.create({
      referenceId: 'REF-B-1',
      companyId: company._id,
      projectId: projB._id,
      month: 12,
      year: 2026,
      totalHours: 160,
      status: 'Under Review',
      employee: { employeeId: 'EMP-2', name: 'Emp 2', email: 'emp2@coa.com', department: 'Finance & Accounting' },
    });

    // 1. Manager in HR sees Finance & Accounting Under Review submission in authorized Proj A, NOT Proj B
    const mgrRes = mockRes();
    await getSubmissions({
      user: { userId: manager._id, role: 'manager' },
      userProjectRole: 'manager',
      tenantScope: { companyId: company._id, projectId: projA._id },
      query: {},
    }, mgrRes);
    assert.strictEqual(mgrRes.statusCode, 200);
    assert.strictEqual(mgrRes.body.length, 1);
    assert.strictEqual(mgrRes.body[0].referenceId, 'REF-A-1');

    // 2. Emp 2 cannot request edit access on Emp 1's submission
    const crossEmpRes = mockRes();
    await requestEditAccess({
      user: { userId: emp2._id },
      tenantScope: { companyId: company._id, projectId: projA._id },
      params: { id: String(subA._id) },
      body: { reason: 'Fix hours', targetArea: 'Book closing', details: 'Update to 160h' },
    }, crossEmpRes);
    assert.strictEqual(crossEmpRes.statusCode, 403);

    // 3. Emp 1 requests edit access
    const reqRes = mockRes();
    await requestEditAccess({
      user: { userId: emp1._id },
      tenantScope: { companyId: company._id, projectId: projA._id },
      params: { id: String(subA._id) },
      body: { reason: 'Fix hours', targetArea: 'Book closing', details: 'Update to 160h' },
    }, reqRes);
    assert.strictEqual(reqRes.statusCode, 200, `Expected 200, got ${reqRes.statusCode}: ${JSON.stringify(reqRes.body)}`);
    assert.strictEqual(reqRes.body.submission.editRequest.status, 'pending');

    // 4. Emp 1 cannot approve their own edit request
    const empDecideRes = mockRes();
    await decideEditRequest({
      user: { userId: emp1._id },
      tenantScope: { companyId: company._id, projectId: projA._id },
      params: { id: String(subA._id) },
      body: { decision: 'approve' },
    }, empDecideRes);
    assert.strictEqual(empDecideRes.statusCode, 403);

    // 5. Manager approves edit request -> status becomes Changes Requested + AuditLog created
    const mgrDecideRes = mockRes();
    await decideEditRequest({
      user: { userId: manager._id },
      userProjectRole: 'manager',
      tenantScope: { companyId: company._id, projectId: projA._id },
      params: { id: String(subA._id) },
      body: { decision: 'approve', comment: 'Approved for correction' },
    }, mgrDecideRes);
    assert.strictEqual(mgrDecideRes.statusCode, 200);
    assert.strictEqual(mgrDecideRes.body.submission.status, 'Changes Requested');
    assert.strictEqual(mgrDecideRes.body.submission.editRequest.status, 'approved');
    assert.ok(mgrDecideRes.body.submission.reviewHistory.some((h) => h.comment.includes('[Edit Request Approved]')), 'Expected reviewHistory entry for edit request approval');
  } finally {
    await mongoose.disconnect();
    await mongod.stop();
  }
});
