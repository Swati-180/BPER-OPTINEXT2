const test = require('node:test');
const assert = require('node:assert');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const User = require('../models/User');
const Company = require('../models/Company');
const Project = require('../models/Project');
const WDTSubmission = require('../models/WDTSubmission');
const { getAllUsers } = require('../controllers/authController');

function createMockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(data) {
      this.body = data;
      return this;
    },
  };
}

test('Operational Staff excludes admin, super_admin, and test accounts while keeping genuine employees and All Records', async () => {
  const mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());

  try {
    const ownerId = new mongoose.Types.ObjectId();
    const company = await Company.create({ name: 'Test Co', code: 'TESTCO', isActive: true, createdBy: ownerId });
    const project = await Project.create({ name: 'Test Project', code: 'TESTPROJ', department: 'Finance & Accounting', companyId: company._id, isActive: true, createdBy: ownerId });

    await User.create([
      { name: 'Active Emp', email: 'emp1@company.com', password: 'TestPassword123!', employeeId: 'EMP-1', role: 'employee', isActive: true, isVacant: false, isArchivedDemo: false },
      { name: 'Pending WDT Emp', email: 'emp2@company.com', password: 'TestPassword123!', employeeId: 'EMP-2', role: 'employee', isActive: true, isVacant: false, isArchivedDemo: false },
      { name: 'Admin User', email: 'admin@company.com', password: 'TestPassword123!', employeeId: 'ADM-1', role: 'admin', isActive: true, isVacant: false, isArchivedDemo: false },
      { name: 'Super Admin', email: 'super@company.com', password: 'TestPassword123!', employeeId: 'SADM-1', role: 'super_admin', isActive: true, isVacant: false, isArchivedDemo: false },
      { name: 'Test Emp 1', email: 't1@company.com', password: 'TestPassword123!', employeeId: 'TEST-EMP-01', role: 'employee', isActive: true, isVacant: false, isArchivedDemo: false },
      { name: 'Test Emp 2', email: 't2@company.com', password: 'TestPassword123!', employeeId: 'TEST-EMP-02', role: 'employee', isActive: true, isVacant: false, isArchivedDemo: false },
      { name: 'Test Domain Emp', email: 'test.emp03@optinext.test', password: 'TestPassword123!', employeeId: 'EMP-T3', role: 'employee', isActive: true, isVacant: false, isArchivedDemo: false },
      { name: 'Vacant Pos', email: 'vacant@company.com', password: 'TestPassword123!', employeeId: 'VAC-1', role: 'position', isActive: true, isVacant: true, isArchivedDemo: false },
    ]);

    // Duplicate WDT submissions for EMP-1
    await WDTSubmission.create([
      {
        referenceId: 'REF-DUP-1',
        companyId: company._id,
        projectId: project._id,
        employee: { employeeId: 'EMP-1', name: 'Active Emp', email: 'emp1@company.com', isVacant: false },
        month: 11,
        year: 2026,
        totalHours: 160,
        status: 'Approved',
      },
      {
        referenceId: 'REF-DUP-2',
        companyId: company._id,
        projectId: project._id,
        employee: { employeeId: 'EMP-1', name: 'Active Emp', email: 'emp1@company.com', isVacant: false },
        month: 12,
        year: 2026,
        totalHours: 160,
        status: 'Under Review',
      },
      {
        referenceId: 'REF-TEST-03',
        companyId: company._id,
        projectId: project._id,
        employee: { employeeId: 'TEST-EMP-03', name: 'Test Employee 03', email: 'test.emp03@optinext.test', isVacant: false },
        month: 12,
        year: 2026,
        totalHours: 160,
        status: 'Approved',
      },
    ]);

    const reqOp = {
      user: { role: 'admin', userId: new mongoose.Types.ObjectId(), companyId: company._id, projectId: project._id },
      query: { recordType: 'operational_staff', limit: '50', companyId: String(company._id), projectId: String(project._id) },
    };
    const resOp = createMockRes();
    await getAllUsers(reqOp, resOp);

    assert.strictEqual(resOp.statusCode, 200);
    const listOp = resOp.body.users || resOp.body.data || resOp.body.records || [];
    const opIds = listOp.map((u) => u.employeeId).sort();
    assert.ok(opIds.includes('EMP-1'), 'Operational Staff should include EMP-1');
    assert.ok(!opIds.includes('ADM-1'), 'Operational Staff should exclude admin');
    assert.ok(!opIds.includes('SADM-1'), 'Operational Staff should exclude super_admin');
    assert.ok(!opIds.includes('TEST-EMP-01'), 'Operational Staff should exclude TEST-EMP-01');
    assert.ok(!opIds.includes('TEST-EMP-02'), 'Operational Staff should exclude TEST-EMP-02');
    assert.ok(!opIds.includes('EMP-T3'), 'Operational Staff should exclude @optinext.test');
    assert.ok(!opIds.includes('VAC-1'), 'Operational Staff should exclude vacant positions');
    assert.strictEqual(opIds.filter((id) => id === 'EMP-1').length, 1, 'Duplicate WDT submissions should deduplicate EMP-1');
    assert.strictEqual(resOp.body.counts.operationalStaff, opIds.length);

    const reqAll = {
      user: { role: 'admin', userId: new mongoose.Types.ObjectId() },
      query: { recordType: 'all', limit: '50' },
    };
    const resAll = createMockRes();
    await getAllUsers(reqAll, resAll);

    assert.strictEqual(resAll.statusCode, 200);
    const listAll = resAll.body.users || resAll.body.data || resAll.body.records || [];
    const allIds = listAll.map((u) => u.employeeId);
    assert.ok(allIds.includes('EMP-1'), 'All Records should include EMP-1');
  } finally {
    await mongoose.disconnect();
    await mongod.stop();
  }
});
