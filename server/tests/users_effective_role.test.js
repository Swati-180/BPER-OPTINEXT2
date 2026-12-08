/**
 * Users list effectiveRole: tenant-scoped privileges from memberships, not the
 * preserved global account role. A global employee promoted to Company Admin
 * must surface as company_admin in the requested tenant scope.
 */
const assert = require('assert');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const Company = require('../models/Company');
const Project = require('../models/Project');
const User = require('../models/User');
const CompanyMembership = require('../models/CompanyMembership');
const UserProjectMembership = require('../models/UserProjectMembership');
const { getAllUsers } = require('../controllers/authController');

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(data) { this.body = data; return this; }
  };
}

async function listUsers(actor, tenantScope) {
  const res = mockRes();
  await getAllUsers({
    query: {},
    user: { userId: actor._id, role: 'admin' },
    tenantScope,
    isCompanyAdmin: true
  }, res);
  assert.strictEqual(res.statusCode, 200, `getAllUsers failed: ${JSON.stringify(res.body)}`);
  return res.body.users;
}

function byEmail(users, email) {
  const found = users.find(u => u.email === email);
  assert.ok(found, `User ${email} missing from list`);
  return found;
}

async function run() {
  const mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  try {
    await Promise.all(Object.values(mongoose.models).map(model => model.init()));

    const creatorId = new mongoose.Types.ObjectId();
    const company = await Company.create({ name: 'Eff Role Co', code: 'EFFCO', createdBy: creatorId });
    const otherCompany = await Company.create({ name: 'Other Co', code: 'OTHCO', createdBy: creatorId });
    const project = await Project.create({ companyId: company._id, name: 'Eff Project', code: 'EFFP', department: 'Finance & Accounting', createdBy: creatorId });
    const otherProject = await Project.create({ companyId: otherCompany._id, name: 'Other Project', code: 'OTHP', department: 'Finance & Accounting', createdBy: creatorId });

    const actor = await User.create({ name: 'Actor Admin', email: 'eff-actor@test.com', password: 'pw123456', role: 'admin', band: 'B1', designation: 'Company Admin', isActive: true });
    const promoted = await User.create({ name: 'Promoted', email: 'eff-promoted@test.com', password: 'pw123456', role: 'employee', band: 'B1', designation: 'Employee', isActive: true });
    const projAdmin = await User.create({ name: 'Proj Admin', email: 'eff-pa@test.com', password: 'pw123456', role: 'employee', band: 'B1', designation: 'Employee', isActive: true });
    const superManager = await User.create({ name: 'Super Mgr', email: 'eff-sm@test.com', password: 'pw123456', role: 'manager', band: 'B1', designation: 'Manager', isActive: true });
    const plain = await User.create({ name: 'Plain', email: 'eff-plain@test.com', password: 'pw123456', role: 'employee', band: 'B1', designation: 'Employee', isActive: true });

    await CompanyMembership.create({ companyId: company._id, userId: actor._id, role: 'company_admin', isActive: true, createdBy: creatorId });
    await CompanyMembership.create({ companyId: company._id, userId: promoted._id, role: 'company_admin', isActive: true, createdBy: creatorId });
    await CompanyMembership.create({ companyId: company._id, userId: plain._id, role: 'member', isActive: true, createdBy: creatorId });
    // Company Admin only in the OTHER company — must not leak into this scope.
    await CompanyMembership.create({ companyId: otherCompany._id, userId: projAdmin._id, role: 'company_admin', isActive: true, createdBy: creatorId });

    await UserProjectMembership.create({ companyId: company._id, projectId: project._id, userId: actor._id, role: 'manager', isActive: true, createdBy: creatorId });
    await UserProjectMembership.create({ companyId: company._id, projectId: project._id, userId: promoted._id, role: 'project_admin', isActive: true, createdBy: creatorId });
    await UserProjectMembership.create({ companyId: company._id, projectId: project._id, userId: projAdmin._id, role: 'project_admin', isActive: true, createdBy: creatorId });
    await UserProjectMembership.create({ companyId: company._id, projectId: project._id, userId: superManager._id, role: 'super_manager', isActive: true, createdBy: creatorId });
    await UserProjectMembership.create({ companyId: company._id, projectId: project._id, userId: plain._id, role: 'employee', isActive: true, createdBy: creatorId });
    await UserProjectMembership.create({ companyId: otherCompany._id, projectId: otherProject._id, userId: plain._id, role: 'manager', isActive: true, createdBy: creatorId });

    const users = await listUsers(actor, { companyId: company._id, projectId: project._id });

    const promotedRow = byEmail(users, 'eff-promoted@test.com');
    assert.strictEqual(promotedRow.role, 'employee', 'global role stays preserved');
    assert.strictEqual(promotedRow.effectiveRole, 'company_admin');

    assert.strictEqual(byEmail(users, 'eff-pa@test.com').effectiveRole, 'project_admin',
      'project_admin in scope beats company_admin in another company');
    assert.strictEqual(byEmail(users, 'eff-sm@test.com').effectiveRole, 'super_manager');
    assert.strictEqual(byEmail(users, 'eff-plain@test.com').effectiveRole, 'employee',
      'manager membership in another project must not leak into this scope');
    assert.strictEqual(byEmail(users, 'eff-actor@test.com').effectiveRole, 'company_admin');

    console.log('================================================================');
    console.log('USERS EFFECTIVE ROLE TESTS PASSED');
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
