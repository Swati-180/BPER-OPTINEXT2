/**
 * Super Manager tenant role: invited by Project Admin, accepted as global manager
 * with project-scoped super_manager membership and manager-equivalent permissions.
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
const { createEnterpriseInvite, registerViaInvite } = require('../controllers/inviteController');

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
    const actorId = new mongoose.Types.ObjectId();
    const projectAdmin = await User.create({ name: 'PA', email: 'pa@test.com', password: 'pw123456', role: 'admin', isActive: true });
    const company = await Company.create({ name: 'SM Co', code: 'SMC', createdBy: actorId });
    const project = await Project.create({
      companyId: company._id, name: 'SM Project', code: 'SMP', department: 'Finance & Accounting', createdBy: actorId
    });
    await CompanyMembership.create({ companyId: company._id, userId: projectAdmin._id, role: 'project_admin', isActive: true, createdBy: actorId });
    await UserProjectMembership.create({ companyId: company._id, projectId: project._id, userId: projectAdmin._id, role: 'project_admin', isActive: true, createdBy: actorId });

    const inviteRes = mockRes();
    await createEnterpriseInvite({
      user: { userId: projectAdmin._id, role: 'admin' },
      headers: { 'x-project-id': String(project._id) },
      body: {
        name: 'Super Manager', email: 'sm@test.com', role: 'super_manager',
        companyId: String(company._id), projectIds: [String(project._id)], deliveryMethod: 'manual'
      }
    }, inviteRes);
    assert.strictEqual(inviteRes.statusCode, 201, `Invite failed: ${JSON.stringify(inviteRes.body)}`);
    assert.strictEqual(inviteRes.body.invite.role, 'super_manager');

    const registerRes = mockRes();
    await registerViaInvite({
      params: { token: inviteRes.body.inviteToken },
      body: { password: 'strongpass123' }
    }, registerRes);
    assert.strictEqual(registerRes.statusCode, 200, `Registration failed: ${JSON.stringify(registerRes.body)}`);

    const user = await User.findOne({ email: 'sm@test.com' });
    assert.strictEqual(user.role, 'manager', 'super_manager must map to global manager for manager-equivalent access');

    const companyMembership = await CompanyMembership.findOne({ userId: user._id, companyId: company._id });
    assert.strictEqual(companyMembership.role, 'member');

    const projectMembership = await UserProjectMembership.findOne({ userId: user._id, projectId: project._id });
    assert.strictEqual(projectMembership.role, 'super_manager');

    const inviteDoc = await EmployeeInvite.findOne({ email: 'sm@test.com' });
    assert.strictEqual(inviteDoc.registrationStatus, 'registered');

    console.log('================================================================');
    console.log('SUPER MANAGER INVITE TESTS PASSED');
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
