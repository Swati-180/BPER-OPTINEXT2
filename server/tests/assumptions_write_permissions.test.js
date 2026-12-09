/**
 * Organization assumptions write guard: membership-aware. A Company Admin
 * whose global role is employee may write; a Project Admin (no Company
 * Admin) may not; legacy global admins without PA-only membership still can.
 */
const assert = require('assert');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const Company = require('../models/Company');
const Project = require('../models/Project');
const User = require('../models/User');
const CompanyMembership = require('../models/CompanyMembership');
const UserProjectMembership = require('../models/UserProjectMembership');
const SystemConfig = require('../models/SystemConfig');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-assumptions-write';

function tokenFor(user) {
  return jwt.sign(
    { userId: String(user._id), id: String(user._id), role: user.role, name: user.name, email: user.email },
    process.env.JWT_SECRET,
    { expiresIn: '1h' }
  );
}

async function run() {
  const mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  const app = express();
  app.use(express.json());
  app.use('/api/config', require('../routes/config'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  async function putAssumptions(token) {
    const res = await fetch(`${baseUrl}/api/config/assumptions`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ scenarioAssumptions: { efficiencyFactor: 0.5 } })
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  }

  try {
    await Promise.all(Object.values(mongoose.models).map(model => model.init()));

    const creatorId = new mongoose.Types.ObjectId();
    const company = await Company.create({ name: 'Assump Co', code: 'ASSUMP', createdBy: creatorId });
    const project = await Project.create({
      companyId: company._id, name: 'Assump Project', code: 'ASSUMPP',
      department: 'Finance & Accounting', createdBy: creatorId
    });

    const companyAdmin = await User.create({ name: 'CA Emp', email: 'assump-ca@test.com', password: 'pw123456', role: 'employee', isActive: true });
    const projectAdmin = await User.create({ name: 'PA Emp', email: 'assump-pa@test.com', password: 'pw123456', role: 'employee', isActive: true });
    const plainEmployee = await User.create({ name: 'Plain', email: 'assump-plain@test.com', password: 'pw123456', role: 'employee', isActive: true });
    const globalAdmin = await User.create({ name: 'GA', email: 'assump-ga@test.com', password: 'pw123456', role: 'admin', isActive: true });

    await CompanyMembership.create({ companyId: company._id, userId: companyAdmin._id, role: 'company_admin', isActive: true, createdBy: creatorId });
    await CompanyMembership.create({ companyId: company._id, userId: projectAdmin._id, role: 'project_admin', isActive: true, createdBy: creatorId });
    await UserProjectMembership.create({ companyId: company._id, projectId: project._id, userId: projectAdmin._id, role: 'project_admin', isActive: true, createdBy: creatorId });

    // Global-employee Company Admin can save.
    let res = await putAssumptions(tokenFor(companyAdmin));
    assert.strictEqual(res.status, 200, `Company Admin save failed: ${JSON.stringify(res.body)}`);
    const saved = await SystemConfig.findOne({ key: SystemConfig.DEFAULT_ASSUMPTIONS_KEY }).lean();
    assert.strictEqual(saved.scenarioAssumptions.efficiencyFactor, 0.5);

    // Project Admin (no Company Admin) is explicitly forbidden.
    res = await putAssumptions(tokenFor(projectAdmin));
    assert.strictEqual(res.status, 403);
    assert.match(res.body.message, /Project Admins cannot modify/);

    // Plain employee gets the generic denial.
    res = await putAssumptions(tokenFor(plainEmployee));
    assert.strictEqual(res.status, 403);
    assert.strictEqual(res.body.message, 'Insufficient permissions');

    // Legacy global admin without PA-only membership still works.
    res = await putAssumptions(tokenFor(globalAdmin));
    assert.strictEqual(res.status, 200, `Global admin save failed: ${JSON.stringify(res.body)}`);

    console.log('================================================================');
    console.log('ASSUMPTIONS WRITE PERMISSIONS TESTS PASSED');
    console.log('================================================================');
  } finally {
    server.close();
    await mongoose.disconnect();
    await mongod.stop();
  }
}

run().catch(err => {
  console.error('Test suite failed:', err);
  process.exit(1);
});
