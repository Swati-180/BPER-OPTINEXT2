/**
 * Edit Project code handling: keeping the project's own code must not be
 * treated as a duplicate; another project's code conflicts; a unique new
 * code is saved.
 */
const assert = require('assert');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const Company = require('../models/Company');
const Project = require('../models/Project');
const { updateProject } = require('../controllers/projectController');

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
    await Promise.all(Object.values(mongoose.models).map(model => model.init()));

    const creatorId = new mongoose.Types.ObjectId();
    const company = await Company.create({ name: 'Edit Co', code: 'EDITCO', createdBy: creatorId });
    const projectA = await Project.create({
      companyId: company._id, name: 'Project A', code: 'CODE_A',
      department: 'Finance & Accounting', createdBy: creatorId
    });
    await Project.create({
      companyId: company._id, name: 'Project B', code: 'CODE_B',
      department: 'Finance & Accounting', createdBy: creatorId
    });

    const superAdmin = { userId: creatorId, role: 'super_admin' };
    async function update(id, body) {
      const res = mockRes();
      await updateProject({ params: { id: String(id) }, body, user: superAdmin }, res);
      return res;
    }

    // Keeping the own code while editing other fields succeeds.
    let res = await update(projectA._id, { name: 'Project A Renamed', code: 'CODE_A', department: 'Finance & Accounting' });
    assert.strictEqual(res.statusCode, 200, `Same-code edit failed: ${JSON.stringify(res.body)}`);
    assert.strictEqual(res.body.project.name, 'Project A Renamed');
    assert.strictEqual(res.body.project.code, 'CODE_A');

    // Another project's code conflicts.
    res = await update(projectA._id, { code: 'CODE_B' });
    assert.strictEqual(res.statusCode, 409);
    assert.match(res.body.message, /already exists/);
    assert.strictEqual((await Project.findById(projectA._id).lean()).code, 'CODE_A');

    // A unique new code is saved (case-insensitive input normalized).
    res = await update(projectA._id, { code: 'code_c' });
    assert.strictEqual(res.statusCode, 200, `Unique-code edit failed: ${JSON.stringify(res.body)}`);
    assert.strictEqual(res.body.project.code, 'CODE_C');

    console.log('================================================================');
    console.log('PROJECT EDIT CODE TESTS PASSED');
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
