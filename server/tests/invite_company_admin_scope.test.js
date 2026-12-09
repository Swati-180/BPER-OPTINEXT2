/**
 * Company Admin invite scoping: an admin of multiple companies must be
 * matched against the requested company (not an arbitrary first membership),
 * and remains forbidden from inviting into companies they don't administer.
 */
const assert = require('assert');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const Company = require('../models/Company');
const Project = require('../models/Project');
const User = require('../models/User');
const CompanyMembership = require('../models/CompanyMembership');
const { createEnterpriseInvite } = require('../controllers/inviteController');

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(data) { this.body = data; return this; }
  };
}

async function invite(actor, body, headers = {}) {
  const res = mockRes();
  await createEnterpriseInvite({
    user: { userId: actor._id, role: actor.role, name: actor.name, email: actor.email },
    headers,
    body
  }, res);
  return res;
}

async function run() {
  const mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  try {
    await Promise.all(Object.values(mongoose.models).map(model => model.init()));

    const creatorId = new mongoose.Types.ObjectId();
    const companyA = await Company.create({ name: 'Co A', code: 'COA', createdBy: creatorId });
    const companyB = await Company.create({ name: 'Co B', code: 'COB', createdBy: creatorId });
    const companyC = await Company.create({ name: 'Co C', code: 'COC', createdBy: creatorId });
    const projectA = await Project.create({ companyId: companyA._id, name: 'Project A', code: 'PA', department: 'Finance & Accounting', createdBy: creatorId });
    const projectB = await Project.create({ companyId: companyB._id, name: 'Project B', code: 'PB', department: 'Finance & Accounting', createdBy: creatorId });

    // Global employee who is Company Admin of A and B (A inserted first, so an
    // unscoped findOne would return A).
    const companyAdmin = await User.create({ name: 'Multi CA', email: 'multi-ca@test.com', password: 'pw123456', role: 'employee', isActive: true });
    await CompanyMembership.create({ companyId: companyA._id, userId: companyAdmin._id, role: 'company_admin', isActive: true, createdBy: creatorId });
    await CompanyMembership.create({ companyId: companyB._id, userId: companyAdmin._id, role: 'company_admin', isActive: true, createdBy: creatorId });

    // Super Manager invite for company B (the onboarding Step 1 scenario).
    let res = await invite(companyAdmin, {
      name: 'SM B', email: 'sm-b@test.com', role: 'super_manager',
      companyId: String(companyB._id), projectIds: [String(projectB._id)], deliveryMethod: 'manual'
    });
    assert.strictEqual(res.statusCode, 201, `SM invite for company B failed: ${JSON.stringify(res.body)}`);
    assert.strictEqual(String(res.body.invite.companyId), String(companyB._id));

    // Manager invite for company A also resolves to A.
    res = await invite(companyAdmin, {
      name: 'Mgr A', email: 'mgr-a@test.com', role: 'manager',
      companyId: String(companyA._id), projectIds: [String(projectA._id)], deliveryMethod: 'manual'
    });
    assert.strictEqual(res.statusCode, 201, `Manager invite for company A failed: ${JSON.stringify(res.body)}`);
    assert.strictEqual(String(res.body.invite.companyId), String(companyA._id));

    // Company C is not administered by this user.
    res = await invite(companyAdmin, {
      name: 'SM C', email: 'sm-c@test.com', role: 'super_manager',
      companyId: String(companyC._id), projectIds: [], deliveryMethod: 'manual'
    });
    assert.strictEqual(res.statusCode, 403);
    assert.match(res.body.message, /outside your authorized company/);

    // Company Admins still cannot invite Company Admins.
    res = await invite(companyAdmin, {
      name: 'CA B', email: 'ca-b@test.com', role: 'company_admin',
      companyId: String(companyB._id), deliveryMethod: 'manual'
    });
    assert.strictEqual(res.statusCode, 403);
    assert.match(res.body.message, /only be invited by Super Admin/);

    console.log('================================================================');
    console.log('INVITE COMPANY ADMIN SCOPE TESTS PASSED');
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
