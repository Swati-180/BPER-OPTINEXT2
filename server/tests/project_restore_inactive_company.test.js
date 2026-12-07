/**
 * Super Admin project restore under an inactive (archived) company.
 * Uses an isolated in-memory MongoDB instance.
 */
const assert = require('assert');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const Company = require('../models/Company');
const Project = require('../models/Project');
const { setProjectStatus } = require('../controllers/projectController');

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
    const superAdmin = { userId: actorId, role: 'super_admin' };
    const company = await Company.create({
      name: 'Archived Tenant', code: 'ARCH', isActive: false, createdBy: actorId
    });
    const project = await Project.create({
      companyId: company._id,
      name: 'Archived Project',
      code: 'ARCHP',
      department: 'Finance & Accounting',
      status: 'archived',
      createdBy: actorId
    });

    const res = mockRes();
    await setProjectStatus({ user: superAdmin, params: { id: String(project._id) }, body: { status: 'active' } }, res);

    assert.strictEqual(res.statusCode, 200, `Super Admin restore should succeed: ${JSON.stringify(res.body)}`);
    const updated = await Project.findById(project._id);
    assert.strictEqual(updated.status, 'active');

    console.log('================================================================');
    console.log('PROJECT RESTORE UNDER INACTIVE COMPANY TESTS PASSED');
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
