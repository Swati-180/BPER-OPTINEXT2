/**
 * Invite expiry configuration tests. Runs against an isolated in-memory MongoDB.
 */
const assert = require('assert');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const SystemConfig = require('../models/SystemConfig');
const { updateAssumptions } = require('../controllers/configController');
const {
  DEFAULT_INVITE_EXPIRY_DAYS,
  getInviteExpiryDays
} = require('../utils/inviteExpiry');

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(data) { this.body = data; return this; }
  };
}

async function runTestSuite() {
  const mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());

  try {
    assert.strictEqual(await getInviteExpiryDays(), DEFAULT_INVITE_EXPIRY_DAYS);

    const configActor = { userId: new mongoose.Types.ObjectId(), role: 'super_admin', name: 'Super Admin', email: 'super@bper.test' };

    const nonAdminConfigRes = mockRes();
    await updateAssumptions(
      { body: { inviteSettings: { expiryDays: 3 } }, user: { ...configActor, role: 'company_admin' } },
      nonAdminConfigRes
    );
    assert.strictEqual(nonAdminConfigRes.statusCode, 403, 'Only Super Admin can change invite expiry');

    const badConfigRes = mockRes();
    await updateAssumptions(
      { body: { inviteSettings: { expiryDays: 0 } }, user: configActor },
      badConfigRes
    );
    assert.strictEqual(badConfigRes.statusCode, 400, 'Expiry below 1 day must be rejected');

    await SystemConfig.create({
      key: SystemConfig.DEFAULT_ASSUMPTIONS_KEY,
      inviteSettings: { expiryDays: 3 }
    });
    assert.strictEqual(await getInviteExpiryDays(), 3, 'Configured expiry must be used');

    await SystemConfig.deleteMany({});
    assert.strictEqual(await getInviteExpiryDays(), DEFAULT_INVITE_EXPIRY_DAYS);

    console.log('\nINVITE EXPIRY CONFIG TESTS PASSED\n');
  } finally {
    await mongoose.disconnect();
    await mongod.stop();
  }
}

runTestSuite().catch(err => {
  console.error('Test suite failed:', err);
  process.exit(1);
});
