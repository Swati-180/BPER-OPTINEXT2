/**
 * Custom catalog creation permissions: membership-aware ( Company/Project
 * Admins and Super Managers qualify in tenant scope even when their global
 * role is employee), while plain employees stay blocked.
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
const Taxonomy = require('../models/Taxonomy');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-activities-custom';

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
  app.use('/api/activities', require('../routes/activities'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  async function post(path, token, body, tenant) {
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
    if (tenant) {
      headers['x-company-id'] = String(tenant.companyId);
      headers['x-project-id'] = String(tenant.projectId);
    }
    const res = await fetch(`${baseUrl}${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  }

  try {
    await Promise.all(Object.values(mongoose.models).map(model => model.init()));

    const creatorId = new mongoose.Types.ObjectId();
    const company = await Company.create({ name: 'Custom Co', code: 'CUSTCO', createdBy: creatorId });
    const project = await Project.create({
      companyId: company._id, name: 'Custom Project', code: 'CUSTP',
      department: 'Finance & Accounting', createdBy: creatorId
    });
    const tenant = { companyId: company._id, projectId: project._id };

    const companyAdmin = await User.create({ name: 'CA Emp', email: 'cust-ca@test.com', password: 'pw123456', role: 'employee', isActive: true });
    const superManager = await User.create({ name: 'SM Emp', email: 'cust-sm@test.com', password: 'pw123456', role: 'employee', isActive: true });
    const plainEmployee = await User.create({ name: 'Plain', email: 'cust-plain@test.com', password: 'pw123456', role: 'employee', isActive: true });
    const globalManager = await User.create({ name: 'GM', email: 'cust-gm@test.com', password: 'pw123456', role: 'manager', isActive: true });

    await CompanyMembership.create({ companyId: company._id, userId: companyAdmin._id, role: 'company_admin', isActive: true, createdBy: creatorId });
    await CompanyMembership.create({ companyId: company._id, userId: superManager._id, role: 'member', isActive: true, createdBy: creatorId });
    await CompanyMembership.create({ companyId: company._id, userId: plainEmployee._id, role: 'member', isActive: true, createdBy: creatorId });
    await UserProjectMembership.create({ companyId: company._id, projectId: project._id, userId: superManager._id, role: 'super_manager', isActive: true, createdBy: creatorId });
    await UserProjectMembership.create({ companyId: company._id, projectId: project._id, userId: plainEmployee._id, role: 'employee', isActive: true, createdBy: creatorId });

    // Global-employee Company Admin can create a process in tenant scope.
    let res = await post('/api/activities/process/custom', tokenFor(companyAdmin),
      { towerId: 'Custom Major A', departmentId: 'Finance & Accounting', name: 'Custom Process A' }, tenant);
    assert.strictEqual(res.status, 201, `Company Admin create process failed: ${JSON.stringify(res.body)}`);
    assert.ok(await Taxonomy.exists({ majorProcess: 'Custom Major A', process: 'Custom Process A' }));

    // And a custom activity under it.
    res = await post('/api/activities/custom', tokenFor(companyAdmin),
      { departmentId: 'Finance & Accounting', towerId: 'Custom Major A', processId: 'Custom Process A', name: 'Custom Leaf A' }, tenant);
    assert.strictEqual(res.status, 201, `Company Admin create activity failed: ${JSON.stringify(res.body)}`);
    const tax = await Taxonomy.findOne({ majorProcess: 'Custom Major A', process: 'Custom Process A' }).lean();
    assert.ok(tax.subProcesses.includes('Custom Leaf A'));

    // Super Manager membership also qualifies.
    res = await post('/api/activities/custom', tokenFor(superManager),
      { departmentId: 'Finance & Accounting', towerId: 'Custom Major A', processId: 'Custom Process A', name: 'Custom Leaf B' }, tenant);
    assert.strictEqual(res.status, 201, `Super Manager create activity failed: ${JSON.stringify(res.body)}`);

    // Plain employee in the same tenant is blocked.
    res = await post('/api/activities/process/custom', tokenFor(plainEmployee),
      { towerId: 'Custom Major A', departmentId: 'Finance & Accounting', name: 'Nope Process' }, tenant);
    assert.strictEqual(res.status, 403, `Plain employee should be blocked, got ${res.status}`);

    // Global manager without tenant headers still works (legacy path).
    res = await post('/api/activities/process/custom', tokenFor(globalManager),
      { towerId: 'Custom Major B', departmentId: 'Finance & Accounting', name: 'Custom Process B' }, null);
    assert.strictEqual(res.status, 201, `Global manager create failed: ${JSON.stringify(res.body)}`);

    console.log('================================================================');
    console.log('ACTIVITIES CUSTOM PERMISSIONS TESTS PASSED');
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
