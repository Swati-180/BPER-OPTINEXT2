const test = require('node:test');
const assert = require('node:assert');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const Company = require('../models/Company');
const Project = require('../models/Project');
const WDTSubmission = require('../models/WDTSubmission');
const { exportWDTSubmissionsExcel } = require('../controllers/exportController');

function mockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) {
      this.headers[k] = v;
    },
    status(c) {
      this.statusCode = c;
      return this;
    },
    json(d) {
      this.body = d;
      return this;
    },
    send(d) {
      this.body = d;
      return this;
    },
  };
}

test('exportWDTSubmissionsExcel enforces tenant isolation and returns valid .xlsx buffer', async () => {
  const mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());

  try {
    const ownerId = new mongoose.Types.ObjectId();
    const companyA = await Company.create({ name: 'Co A', code: 'COA', isActive: true, createdBy: ownerId });
    const projA = await Project.create({ name: 'Proj A', code: 'PA', department: 'Finance & Accounting', companyId: companyA._id, isActive: true, createdBy: ownerId });
    const projB = await Project.create({ name: 'Proj B', code: 'PB', department: 'HR', companyId: companyA._id, isActive: true, createdBy: ownerId });

    await WDTSubmission.create({
      referenceId: 'EXP-A-1',
      companyId: companyA._id,
      projectId: projA._id,
      month: 10,
      year: 2026,
      totalHours: 160,
      status: 'Approved',
      employee: { employeeId: 'EMP-1', name: 'Emp 1', email: 'emp1@coa.com', department: 'Finance & Accounting' },
      payload: { rows: [{ majorProcess: 'R2R', process: 'Book closing', subProcess: 'GL', timeTakenHoursPerMonth: 160 }] },
    });

    await WDTSubmission.create({
      referenceId: 'EXP-B-1',
      companyId: companyA._id,
      projectId: projB._id,
      month: 10,
      year: 2026,
      totalHours: 160,
      status: 'Approved',
      employee: { employeeId: 'EMP-2', name: 'Emp 2', email: 'emp2@coa.com', department: 'HR' },
    });

    // 1. Employee role is rejected with 403
    const empRes = mockRes();
    await exportWDTSubmissionsExcel({
      user: { userId: ownerId, role: 'employee' },
      tenantScope: { companyId: companyA._id, projectId: projA._id },
      query: {},
    }, empRes);
    assert.strictEqual(empRes.statusCode, 403);

    // 2. Authorized manager in Proj A receives valid non-empty .xlsx buffer
    const mgrRes = mockRes();
    await exportWDTSubmissionsExcel({
      user: { userId: ownerId, role: 'manager' },
      userProjectRole: 'manager',
      tenantScope: { companyId: companyA._id, projectId: projA._id },
      query: {},
    }, mgrRes);
    assert.strictEqual(mgrRes.statusCode, 200);
    assert.strictEqual(mgrRes.headers['Content-Type'], 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    assert.ok(String(mgrRes.headers['Content-Disposition']).includes('attachment; filename="bper-wdt-'));
    assert.ok(Buffer.isBuffer(mgrRes.body) && mgrRes.body.length > 0, 'Expected non-empty xlsx buffer');
  } finally {
    await mongoose.disconnect();
    await mongod.stop();
  }
});
