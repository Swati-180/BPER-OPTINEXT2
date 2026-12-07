/**
 * Invite expiry configuration + super-admin governance bulk invite tests.
 * Runs against an isolated in-memory MongoDB instance.
 */
const assert = require('assert');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const Company = require('../models/Company');
const Project = require('../models/Project');
const EmployeeInvite = require('../models/EmployeeInvite');
const SystemConfig = require('../models/SystemConfig');
const { updateAssumptions } = require('../controllers/configController');
const {
  createEnterpriseInvite,
  createBulkEnterpriseInvites,
  revokeInvite,
  getInviteByToken
} = require('../controllers/inviteController');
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

    const actorId = new mongoose.Types.ObjectId();
    const actor = { userId: actorId, role: 'super_admin', name: 'Super Admin', email: 'super@bper.test' };
    const company = await Company.create({ name: 'Governance Co', code: 'GOV', createdBy: actorId });
    const project = await Project.create({
      companyId: company._id,
      name: 'Project Alpha',
      code: 'PA',
      department: 'Finance & Accounting',
      createdBy: actorId
    });

    // Single-person invite uses the configured lifetime.
    const singleRes = mockRes();
    await createEnterpriseInvite({
      user: actor,
      body: {
        name: 'Solo Admin',
        email: 'solo.admin@example.com',
        role: 'company_admin',
        companyId: String(company._id),
        deliveryMethod: 'manual'
      }
    }, singleRes);
    assert.strictEqual(singleRes.statusCode, 201);
    assert.strictEqual(singleRes.body.expiresInDays, 3);
    assert.ok(singleRes.body.message.includes('3-day single-use activation link generated'));
    const singleInvite = await EmployeeInvite.findById(singleRes.body.invite._id);
    const expectedSingleExpiry = Date.now() + 3 * 24 * 60 * 60 * 1000;
    assert.ok(Math.abs(singleInvite.expiresAt.getTime() - expectedSingleExpiry) < 5000);

    const badEmailRes = mockRes();
    await createEnterpriseInvite({
      user: actor,
      body: { email: 'not-an-email', role: 'company_admin', companyId: String(company._id), deliveryMethod: 'email' }
    }, badEmailRes);
    assert.strictEqual(badEmailRes.statusCode, 400, 'Email delivery requires a valid email address');

    // Bulk invites: valid rows are created; invalid/duplicate rows are reported.
    const bulkRes = mockRes();
    await createBulkEnterpriseInvites({
      user: actor,
      body: {
        rows: [
          { name: 'Bulk One', email: 'bulk.one@example.com' },
          { name: 'Bulk Two', email: 'bulk.two@example.com' },
          { name: 'Bad Email', email: 'invalid' },
          { name: 'Duplicate', email: 'bulk.one@example.com' }
        ],
        role: 'project_admin',
        companyId: String(company._id),
        projectIds: [String(project._id)]
      }
    }, bulkRes);
    assert.strictEqual(bulkRes.statusCode, 201);
    assert.strictEqual(bulkRes.body.created, 2);
    assert.strictEqual(bulkRes.body.failed, 2);
    assert.strictEqual(bulkRes.body.expiresInDays, 3);
    assert.strictEqual(bulkRes.body.results.length, 2);

    const bulkInvites = await EmployeeInvite.find({ email: /^bulk\./ }).lean();
    assert.strictEqual(bulkInvites.length, 2);
    bulkInvites.forEach(invite => {
      assert.strictEqual(invite.role, 'project_admin');
      assert.strictEqual(String(invite.companyId), String(company._id));
      assert.strictEqual(invite.projectIds.length, 1);
      assert.ok(Math.abs(new Date(invite.expiresAt).getTime() - expectedSingleExpiry) < 5000);
    });

    // Re-inviting emails with live pending invites yields a specific 409 message, not the generic rows message.
    const duplicateBulkRes = mockRes();
    await createBulkEnterpriseInvites({
      user: actor,
      body: {
        rows: [
          { name: 'Bulk One', email: 'bulk.one@example.com' },
          { name: 'Bulk Two', email: 'bulk.two@example.com' }
        ],
        role: 'project_admin',
        companyId: String(company._id),
        projectIds: [String(project._id)]
      }
    }, duplicateBulkRes);
    assert.strictEqual(duplicateBulkRes.statusCode, 409);
    assert.strictEqual(duplicateBulkRes.body.created, 0);
    assert.ok(duplicateBulkRes.body.message.includes('pending Project Admin invitation already exists'), `Expected pending-duplicate message, got: ${duplicateBulkRes.body.message}`);
    assert.ok(duplicateBulkRes.body.message.includes('bulk.one@example.com'), 'Message must name the pending email(s)');
    assert.strictEqual(duplicateBulkRes.body.invalidRows.length, 2);

    // Mixed pending-duplicate + invalid rows: pending-led message, still no invitations created.
    const mixedBulkRes = mockRes();
    await createBulkEnterpriseInvites({
      user: actor,
      body: {
        rows: [
          { name: 'Bulk One', email: 'bulk.one@example.com' },
          { name: 'Bad Email', email: 'invalid' }
        ],
        role: 'project_admin',
        companyId: String(company._id),
        projectIds: [String(project._id)]
      }
    }, mixedBulkRes);
    assert.strictEqual(mixedBulkRes.statusCode, 400);
    assert.strictEqual(mixedBulkRes.body.created, 0);
    assert.ok(mixedBulkRes.body.message.includes('already have a pending Project Admin invitation'), `Expected pending-led message, got: ${mixedBulkRes.body.message}`);

    // Scoped uniqueness: same email may be invited for a different project (same company/role)
    // and as Company Admin for a different company, but not twice for the same scope.
    const projectBeta = await Project.create({
      companyId: company._id,
      name: 'Project Beta',
      code: 'PB',
      department: 'HR Operations',
      createdBy: actorId
    });
    const otherCompany = await Company.create({ name: 'Other Co', code: 'OTH', createdBy: actorId });

    const diffProjectRes = mockRes();
    await createEnterpriseInvite({
      user: actor,
      body: {
        name: 'Bulk One',
        email: 'bulk.one@example.com',
        role: 'project_admin',
        companyId: String(company._id),
        projectIds: [String(projectBeta._id)],
        deliveryMethod: 'manual'
      }
    }, diffProjectRes);
    assert.strictEqual(diffProjectRes.statusCode, 201, `Different-project invite must be allowed: ${diffProjectRes.body?.message}`);

    const diffCompanyRes = mockRes();
    await createEnterpriseInvite({
      user: actor,
      body: {
        name: 'Solo Admin',
        email: 'solo.admin@example.com',
        role: 'company_admin',
        companyId: String(otherCompany._id),
        deliveryMethod: 'manual'
      }
    }, diffCompanyRes);
    assert.strictEqual(diffCompanyRes.statusCode, 201, `Different-company invite must be allowed: ${diffCompanyRes.body?.message}`);

    const sameScopeRes = mockRes();
    await createEnterpriseInvite({
      user: actor,
      body: {
        name: 'Bulk One',
        email: 'bulk.one@example.com',
        role: 'project_admin',
        companyId: String(company._id),
        projectIds: [String(project._id)],
        deliveryMethod: 'manual'
      }
    }, sameScopeRes);
    assert.strictEqual(sameScopeRes.statusCode, 409);
    assert.ok(sameScopeRes.body.message.includes('pending Project Admin invitation for bulk.one@example.com already exists'), `Expected scoped 409 message, got: ${sameScopeRes.body.message}`);

    // Expired scoped invite is reused (archived + reset) instead of a duplicate-key failure.
    const expiredInvite = await EmployeeInvite.create({
      name: 'Expired PA',
      email: 'expired.pa@example.com',
      role: 'project_admin',
      companyId: company._id,
      projectId: project._id,
      projectIds: [project._id],
      tokenHash: 'expired-token-hash',
      expiresAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
      registrationStatus: 'not_registered',
      deliveryStatus: 'link_copied',
      uploadedBy: actorId
    });
    const expiredBulkRes = mockRes();
    await createBulkEnterpriseInvites({
      user: actor,
      body: {
        rows: [{ name: 'Expired PA', email: 'expired.pa@example.com' }],
        role: 'project_admin',
        companyId: String(company._id),
        projectIds: [String(project._id)]
      }
    }, expiredBulkRes);
    assert.strictEqual(expiredBulkRes.statusCode, 201, `Expired scoped invite must be reusable: ${expiredBulkRes.body?.message}`);
    assert.strictEqual(expiredBulkRes.body.created, 1);
    const reusedInvite = await EmployeeInvite.findById(expiredInvite._id);
    assert.notStrictEqual(reusedInvite.tokenHash, 'expired-token-hash');
    assert.ok(reusedInvite.lifecycleHistory.some(h => h.reason === 'reinvited'), 'Reused invite must archive prior lifecycle');
    assert.ok(new Date(reusedInvite.expiresAt).getTime() > Date.now());
    assert.strictEqual(await EmployeeInvite.countDocuments({ email: 'expired.pa@example.com' }), 1);

    // Non-super-admin cannot use the bulk endpoint.
    const forbiddenRes = mockRes();
    await createBulkEnterpriseInvites({
      user: { userId: actorId, role: 'company_admin', name: 'CA', email: 'ca@bper.test' },
      body: { rows: [{ name: 'X', email: 'x@example.com' }], role: 'company_admin', companyId: String(company._id) }
    }, forbiddenRes);
    assert.strictEqual(forbiddenRes.statusCode, 403);

    // Revoke invalidates the issued token immediately.
    const firstResult = bulkRes.body.results[0];
    assert.ok(firstResult.inviteLink, 'A non-emailed invite must expose a copyable link');
    const token = firstResult.inviteLink.split('/register/')[1];
    const detailRes = mockRes();
    await getInviteByToken({ params: { token } }, detailRes);
    assert.strictEqual(detailRes.statusCode, 200);

    const revokeRes = mockRes();
    await revokeInvite({ user: actor, params: { id: String(firstResult._id) } }, revokeRes);
    assert.strictEqual(revokeRes.statusCode, 200);

    const revokedDetailRes = mockRes();
    await getInviteByToken({ params: { token } }, revokedDetailRes);
    assert.strictEqual(revokedDetailRes.statusCode, 410, 'Revoked invite links must stop working');

    // Removing the config restores the 7-day default.
    await SystemConfig.deleteMany({});
    assert.strictEqual(await getInviteExpiryDays(), DEFAULT_INVITE_EXPIRY_DAYS);

    console.log('\n================================================================');
    console.log('INVITE EXPIRY + GOVERNANCE BULK TESTS PASSED');
    console.log('================================================================\n');
  } finally {
    await mongoose.disconnect();
    await mongod.stop();
  }
}

runTestSuite().catch(err => {
  console.error('Test suite failed:', err);
  process.exit(1);
});
