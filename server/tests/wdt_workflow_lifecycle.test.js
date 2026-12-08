const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const User = require('../models/User');
const Company = require('../models/Company');
const Project = require('../models/Project');
const WDTSubmission = require('../models/WDTSubmission');
const { submitWDT, getSubmissions, getSubmissionWindowStatus, updateSubmissionStatus, getSubmissionByRefId } = require('../controllers/wdtController');

function mockRes() {
  const res = { statusCode: 200, body: null };
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.json = (data) => {
    res.body = data;
    return res;
  };
  return res;
}

(async () => {
  const mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());

  try {
    const creatorId = new mongoose.Types.ObjectId();
    const companyA = await Company.create({ name: 'Alpha Corp', code: 'ALPHA', createdBy: creatorId });
    const companyB = await Company.create({ name: 'Beta Corp', code: 'BETA', createdBy: creatorId });
    const projA = await Project.create({ companyId: companyA._id, name: 'Proj A', code: 'PA', department: 'Finance & Accounting', createdBy: creatorId });
    const projB = await Project.create({ companyId: companyA._id, name: 'Proj B', code: 'PB', department: 'HR', createdBy: creatorId });

    const emp1 = await User.create({
      name: 'Emp One',
      email: 'emp1@alpha.com',
      password: 'TestPass123!',
      role: 'employee',
      employeeId: 'EMP001',
      department: 'Finance & Accounting',
      companyId: companyA._id,
      projectId: projA._id,
    });

    const mgrDept = await User.create({
      name: 'Mgr Dept',
      email: 'mgrdept@alpha.com',
      password: 'TestPass123!',
      role: 'manager',
      userType: 'manager',
      department: 'finance & accounting', // lowercase to test case-insensitive match
      companyId: companyA._id,
      projectId: projA._id,
    });

    const mgrEmpty = await User.create({
      name: 'Mgr Empty',
      email: 'mgrempty@alpha.com',
      password: 'TestPass123!',
      role: 'manager',
      userType: 'manager',
      department: '',
      companyId: companyA._id,
      projectId: projA._id,
    });

    const adminUser = await User.create({
      name: 'Admin User',
      email: 'admin@alpha.com',
      password: 'TestPass123!',
      role: 'admin',
      companyId: companyA._id,
      projectId: projA._id,
    });

    const superAdmin = await User.create({
      name: 'Super Admin',
      email: 'sa@bper.com',
      password: 'TestPass123!',
      role: 'super_admin',
    });

    // 1. Submit initial WDT form -> Under Review
    const req1 = {
      user: { userId: emp1._id },
      tenantScope: { companyId: companyA._id, projectId: projA._id },
      body: {
        referenceId: 'WDT-TEST-001',
        employee: {
          employeeId: 'EMP001',
          name: 'Emp One',
          email: 'emp1@alpha.com',
          department: 'Finance & Accounting',
          supervisorId: mgrEmpty._id, // also test supervisorId
        },
        month: 12,
        year: 2026,
        reportingPeriod: '2026-12',
        payload: {
          rows: [{ majorProcess: 'O2C', process: 'Billing', subProcess: 'Invoice', frequency: 'Monthly', volumesMonthly: 10, timePerTransactionMinutes: 30, timeTakenHoursPerMonth: 5 }],
        },
      },
    };
    const res1 = mockRes();
    await submitWDT(req1, res1);
    assert.equal(res1.statusCode, 201, JSON.stringify(res1.body));
    assert.equal(res1.body.status, 'Under Review');

    // 2. Temporary multiple-submission policy: same employee can submit a second independent form in 12/2026
    const req2 = {
      ...req1,
      body: {
        ...req1.body,
        referenceId: 'WDT-TEST-001-SECOND',
      },
    };
    const res2 = mockRes();
    await submitWDT(req2, res2);
    assert.equal(res2.statusCode, 201);
    assert.equal(res2.body.status, 'Under Review');
    assert.notEqual(res2.body._id.toString(), res1.body._id.toString());

    // 3. Manager with case-insensitive department sees both submissions
    const mgrReq = {
      user: { userId: mgrDept._id },
      tenantScope: { companyId: companyA._id, projectId: projA._id },
      query: {},
    };
    const mgrRes = mockRes();
    await getSubmissions(mgrReq, mgrRes);
    assert.equal(mgrRes.statusCode, 200);
    assert.equal(mgrRes.body.length, 2);

    // 4. Manager with missing department only sees it if supervisorId matches; create another submission without supervisorId
    await WDTSubmission.create({
      referenceId: 'WDT-TEST-002',
      companyId: companyA._id,
      projectId: projA._id,
      status: 'Under Review',
      pendingFrom: 'Other Manager',
      employee: { employeeId: 'EMP002', name: 'Emp Two', email: 'emp2@alpha.com', department: 'Finance & Accounting' },
      month: 12,
      year: 2026,
      reportingPeriod: '2026-12',
      rows: [],
    });
    const mgrEmptyRes = mockRes();
    await getSubmissions({ user: { userId: mgrEmpty._id }, tenantScope: { companyId: companyA._id, projectId: projA._id }, query: {} }, mgrEmptyRes);
    assert.equal(mgrEmptyRes.body.length, 3); // authorized project manager sees all project submissions

    // 4b. pendingFrom matching (case-insensitive) & Manager A vs Manager B isolation
    const mgrPending = await User.create({
      name: 'Alice Reviewer',
      email: 'alice.rev@alpha.com',
      password: 'TestPass123!',
      role: 'manager',
      userType: 'manager',
      department: 'Operations',
      companyId: companyA._id,
      projectId: projA._id,
    });
    await WDTSubmission.create({
      referenceId: 'WDT-TEST-003',
      companyId: companyA._id,
      projectId: projA._id,
      status: 'Under Review',
      pendingFrom: 'alice reviewer', // lowercase
      employee: { employeeId: 'EMP003', name: 'Emp Three', email: 'emp3@alpha.com', department: 'IT' },
      month: 12,
      year: 2026,
      reportingPeriod: '2026-12',
      rows: [],
    });
    const mgrPendingRes = mockRes();
    await getSubmissions({ user: { userId: mgrPending._id }, tenantScope: { companyId: companyA._id, projectId: projA._id }, query: {} }, mgrPendingRes);
    assert.equal(mgrPendingRes.body.length, 4);
    assert.ok(mgrPendingRes.body.some((s) => s.referenceId === 'WDT-TEST-003'));

    // Manager in different project/company sees 0
    const mgrProjBRes = mockRes();
    await getSubmissions({ user: { userId: mgrPending._id }, tenantScope: { companyId: companyB._id, projectId: projB._id }, query: {} }, mgrProjBRes);
    assert.equal(mgrProjBRes.body.length, 0);

    // 5. Project isolation: Proj B returns 0 for Admin
    const projBRes = mockRes();
    await getSubmissions({ user: { userId: adminUser._id }, isCompanyAdmin: true, tenantScope: { companyId: companyA._id, projectId: projB._id }, query: {} }, projBRes);
    assert.equal(projBRes.body.length, 0);

    // 6. Super Admin blocked (403)
    const saRes = mockRes();
    await getSubmissions({ user: { userId: superAdmin._id }, query: {} }, saRes);
    assert.equal(saRes.statusCode, 403);

    // 7. Mark WDT-TEST-001 Approved and verify WDT-TEST-001-SECOND remains Under Review (independent)
    await WDTSubmission.updateOne({ referenceId: 'WDT-TEST-001' }, { $set: { status: 'Approved' } });
    const secondCheck = await WDTSubmission.findOne({ referenceId: 'WDT-TEST-001-SECOND' }).lean();
    assert.equal(secondCheck.status, 'Under Review');

    // 9. Missing or invalid tenantScope in submitWDT -> 400 (never saves null tenant IDs)
    const missingTenantRes = mockRes();
    await submitWDT({
      user: { userId: emp1._id },
      tenantScope: { companyId: null, projectId: null },
      body: {
        ...req1.body,
        referenceId: 'WDT-TEST-NULL-TENANT',
        month: 11,
        year: 2026,
        reportingPeriod: '2026-11',
      },
    }, missingTenantRes);
    assert.equal(missingTenantRes.statusCode, 400);

    // 10. Security: Employee cannot approve any submission (403)
    const empApproveRes = mockRes();
    await updateSubmissionStatus({
      params: { referenceId: 'WDT-TEST-003' },
      user: { userId: emp1._id, role: 'employee' },
      tenantScope: { companyId: companyA._id, projectId: projA._id },
      body: { status: 'Approved', comment: 'Self' },
    }, empApproveRes);
    assert.equal(empApproveRes.statusCode, 403);

    // 11. Security: Manager cannot view submission from another project (403)
    const crossProjViewRes = mockRes();
    await getSubmissionByRefId({
      params: { referenceId: 'WDT-TEST-003' },
      user: { userId: mgrDept._id },
      tenantScope: { companyId: companyA._id, projectId: projB._id },
    }, crossProjViewRes);
    assert.equal(crossProjViewRes.statusCode, 403);

    // 12. Security: Invalid status transition on Approved submission -> 400
    const invalidTransRes = mockRes();
    await updateSubmissionStatus({
      params: { referenceId: 'WDT-TEST-001' }, // already Approved
      user: { userId: mgrPending._id, role: 'manager' },
      userProjectRole: 'manager',
      tenantScope: { companyId: companyA._id, projectId: projA._id },
      body: { status: 'Changes Requested' },
    }, invalidTransRes);
    assert.equal(invalidTransRes.statusCode, 400);

    // 13. Security: window-status unauthenticated -> 401
    const unauthWinRes = mockRes();
    await getSubmissionWindowStatus({ user: null, tenantScope: {} }, unauthWinRes);
    assert.equal(unauthWinRes.statusCode, 401);

    // 14. Personal ownership (?mine=true): Manager only sees their own submissions, never another employee's
    const mgrPersonalRes = mockRes();
    await getSubmissions({ user: { userId: mgrDept._id }, tenantScope: { companyId: companyA._id, projectId: projA._id }, query: { mine: 'true' } }, mgrPersonalRes);
    assert.equal(mgrPersonalRes.statusCode, 200);
    assert.equal(mgrPersonalRes.body.length, 0);

    const CompanyMembership = require('../models/CompanyMembership');
    await CompanyMembership.create({
      companyId: companyA._id,
      userId: adminUser._id,
      role: 'company_admin',
      isActive: true,
      createdBy: creatorId,
    });

    // 15. Concurrency: two simultaneous reviewers on WDT-TEST-003 -> one succeeds (200), one gets 409
    await mongoose.model('UserProjectMembership').updateOne(
      { userId: mgrPending._id, projectId: projA._id },
      { $set: { companyId: companyA._id, role: 'manager', isActive: true } },
      { upsert: true }
    );
    const [rev1, rev2] = [mockRes(), mockRes()];
    await Promise.all([
      updateSubmissionStatus({
        params: { referenceId: 'WDT-TEST-003' },
        user: { userId: mgrPending._id, role: 'manager', name: 'Mgr Pending' },
        userProjectRole: 'manager',
        tenantScope: { companyId: companyA._id, projectId: projA._id },
        body: { status: 'Approved', comment: 'First' },
      }, rev1),
      updateSubmissionStatus({
        params: { referenceId: 'WDT-TEST-003' },
        user: { userId: mgrPending._id, role: 'manager', name: 'Mgr Pending' },
        userProjectRole: 'manager',
        tenantScope: { companyId: companyA._id, projectId: projA._id },
        body: { status: 'Changes Requested', comment: 'Second' },
      }, rev2),
    ]);
    const codes = [rev1.statusCode, rev2.statusCode].sort();
    assert.equal(codes[0], 200);
    assert.ok(codes[1] === 409 || codes[1] === 400, `Expected 409 or 400 for second reviewer, got ${codes[1]}`);

    // 16. Idempotency: same idempotencyKey returns original record (200) without creating a duplicate
    const idemKey = 'idem-test-key-001';
    const idemReq1 = {
      ...req1,
      body: { ...req1.body, referenceId: 'WDT-TEST-IDEM-1', idempotencyKey: idemKey },
    };
    const idemRes1 = mockRes();
    await submitWDT(idemReq1, idemRes1);
    assert.equal(idemRes1.statusCode, 201);

    const idemRes2 = mockRes();
    await submitWDT({
      ...req1,
      body: { ...req1.body, referenceId: 'WDT-TEST-IDEM-2', idempotencyKey: idemKey },
    }, idemRes2);
    assert.equal(idemRes2.statusCode, 200);
    assert.equal(idemRes2.body.referenceId, 'WDT-TEST-IDEM-1');

    // 17. Idempotency conflict: same key with different payload -> 409
    const idemConflictRes = mockRes();
    await submitWDT({
      ...req1,
      body: {
        ...req1.body,
        referenceId: 'WDT-TEST-IDEM-3',
        idempotencyKey: idemKey,
        payload: {
          rows: [{ majorProcess: 'O2C', process: 'Billing', subProcess: 'Changed', frequency: 'Monthly', volumesMonthly: 99, timePerTransactionMinutes: 30, timeTakenHoursPerMonth: 49.5 }],
        },
      },
    }, idemConflictRes);
    assert.equal(idemConflictRes.statusCode, 409);
    assert.equal(idemConflictRes.body.code, 'IDEMPOTENCY_PAYLOAD_MISMATCH');

    // 18. Cross-user key reuse: different user in same company/project cannot retrieve User 1's record
    const otherUserId = new mongoose.Types.ObjectId().toString();
    const otherUserRes = mockRes();
    await submitWDT({
      ...req1,
      user: { userId: otherUserId, id: otherUserId, role: 'employee' },
      body: {
        ...req1.body,
        referenceId: 'WDT-TEST-IDEM-OTHER-USER',
        idempotencyKey: idemKey,
        employee: { name: 'Other Employee', email: 'other.emp@example.com', employeeId: 'EMP-OTHER-1' },
      },
    }, otherUserRes);
    assert.equal(otherUserRes.statusCode, 201);
    assert.equal(otherUserRes.body.referenceId, 'WDT-TEST-IDEM-OTHER-USER');
    assert.notEqual(otherUserRes.body.referenceId, 'WDT-TEST-IDEM-1');

    // 19. Cross-project key reuse: same user, different project, same key -> creates separate record
    const otherProjectId = new mongoose.Types.ObjectId().toString();
    const otherProjRes = mockRes();
    await submitWDT({
      ...req1,
      tenantScope: { companyId: req1.tenantScope.companyId, projectId: otherProjectId },
      body: { ...req1.body, referenceId: 'WDT-TEST-IDEM-OTHER-PROJ', idempotencyKey: idemKey },
    }, otherProjRes);
    assert.equal(otherProjRes.statusCode, 201);
    assert.equal(otherProjRes.body.referenceId, 'WDT-TEST-IDEM-OTHER-PROJ');

    // 20. Legacy unhashed record lookup -> 409 IDEMPOTENCY_CONFLICT
    const legacyKey = 'idem-legacy-unhashed-001';
    await WDTSubmission.collection.insertOne({
      ...req1.body,
      submittedByUserId: String(req1.user.userId),
      companyId: req1.tenantScope.companyId,
      projectId: req1.tenantScope.projectId,
      referenceId: 'WDT-TEST-LEGACY-UNHASHED',
      idempotencyKey: legacyKey,
    });
    const legacyRes = mockRes();
    await submitWDT({
      ...req1,
      body: { ...req1.body, referenceId: 'WDT-TEST-LEGACY-RETRY', idempotencyKey: legacyKey },
    }, legacyRes);
    assert.equal(legacyRes.statusCode, 409);
    assert.equal(legacyRes.body.code, 'IDEMPOTENCY_CONFLICT');

    // 21. Concurrent identical requests with same key and payload -> no duplicate created
    const concKey = 'idem-concurrent-001';
    const concReqA = { ...req1, body: { ...req1.body, referenceId: 'WDT-TEST-CONC-A', idempotencyKey: concKey } };
    const concReqB = { ...req1, body: { ...req1.body, referenceId: 'WDT-TEST-CONC-B', idempotencyKey: concKey } };
    const concResA = mockRes();
    const concResB = mockRes();
    await Promise.all([submitWDT(concReqA, concResA), submitWDT(concReqB, concResB)]);
    const concStatuses = [concResA.statusCode, concResB.statusCode].sort();
    assert.deepEqual(concStatuses, [200, 201]);
    const concCount = await WDTSubmission.countDocuments({ idempotencyKey: concKey, submittedByUserId: String(req1.user.userId) });
    assert.equal(concCount, 1);

    // 22. Two distinct keys for intentional same-month submissions -> creates 2 distinct submissions
    const distRes1 = mockRes();
    await submitWDT({ ...req1, body: { ...req1.body, referenceId: 'WDT-TEST-DIST-1', idempotencyKey: 'idem-dist-1' } }, distRes1);
    const distRes2 = mockRes();
    await submitWDT({ ...req1, body: { ...req1.body, referenceId: 'WDT-TEST-DIST-2', idempotencyKey: 'idem-dist-2' } }, distRes2);
    assert.equal(distRes1.statusCode, 201);
    assert.equal(distRes2.statusCode, 201);
    assert.notEqual(distRes1.body.referenceId, distRes2.body.referenceId);

    // 23. Object keys supplied in different orders -> canonical hash matches (200)
    const keyOrderKey = 'idem-key-order-001';
    const orderRes1 = mockRes();
    await submitWDT({
      ...req1,
      body: {
        ...req1.body,
        referenceId: 'WDT-TEST-ORDER-1',
        idempotencyKey: keyOrderKey,
        payload: { rows: [{ subProcess: 'Order', timeTakenHoursPerMonth: 10, a: 1, b: 2 }] },
      },
    }, orderRes1);
    assert.equal(orderRes1.statusCode, 201);
    const orderRes2 = mockRes();
    await submitWDT({
      ...req1,
      body: {
        ...req1.body,
        referenceId: 'WDT-TEST-ORDER-2',
        idempotencyKey: keyOrderKey,
        payload: { rows: [{ b: 2, a: 1, timeTakenHoursPerMonth: 10, subProcess: 'Order' }] },
      },
    }, orderRes2);
    assert.equal(orderRes2.statusCode, 200);
    assert.equal(orderRes2.body.referenceId, 'WDT-TEST-ORDER-1');

    // 24. Missing vs null payload fields -> different canonical hash (409)
    const nullRes = mockRes();
    await submitWDT({
      ...req1,
      body: {
        ...req1.body,
        referenceId: 'WDT-TEST-ORDER-NULL',
        idempotencyKey: keyOrderKey,
        payload: { rows: [{ subProcess: 'Order', timeTakenHoursPerMonth: 10, a: 1, b: 2, c: null }] },
      },
    }, nullRes);
    assert.equal(nullRes.statusCode, 409);
    assert.equal(nullRes.body.code, 'IDEMPOTENCY_PAYLOAD_MISMATCH');

    // 25. Schema validation: legacy submission without idempotency metadata remains valid
    const legacyValidDoc = new WDTSubmission({
      ...req1.body,
      companyId: req1.tenantScope.companyId,
      projectId: req1.tenantScope.projectId,
      referenceId: 'WDT-TEST-SCHEMA-LEGACY',
    });
    await legacyValidDoc.validate();

    // 26. Schema validation: complete idempotency metadata is accepted
    const validHash = 'v1:' + 'a'.repeat(64);
    const completeIdemDoc = new WDTSubmission({
      ...req1.body,
      submittedByUserId: String(req1.user.userId),
      companyId: req1.tenantScope.companyId,
      projectId: req1.tenantScope.projectId,
      referenceId: 'WDT-TEST-SCHEMA-COMPLETE',
      idempotencyKey: 'schema-valid-key-1',
      idempotencyPayloadHash: validHash,
    });
    await completeIdemDoc.validate();

    // 27. Schema validation: missing submittedByUserId is rejected
    await assert.rejects(
      new WDTSubmission({
        ...req1.body,
        companyId: req1.tenantScope.companyId,
        projectId: req1.tenantScope.projectId,
        referenceId: 'WDT-TEST-SCHEMA-NO-USER',
        idempotencyKey: 'schema-no-user',
        idempotencyPayloadHash: validHash,
      }).validate(),
      /submittedByUserId/
    );

    // 28. Schema validation: missing companyId or projectId is rejected
    await assert.rejects(
      new WDTSubmission({
        ...req1.body,
        submittedByUserId: String(req1.user.userId),
        companyId: null,
        projectId: req1.tenantScope.projectId,
        referenceId: 'WDT-TEST-SCHEMA-NO-COMP',
        idempotencyKey: 'schema-no-comp',
        idempotencyPayloadHash: validHash,
      }).validate(),
      /companyId/
    );

    // 29. Schema validation: missing idempotencyKey or invalid payloadHash is rejected
    await assert.rejects(
      new WDTSubmission({
        ...req1.body,
        submittedByUserId: String(req1.user.userId),
        companyId: req1.tenantScope.companyId,
        projectId: req1.tenantScope.projectId,
        referenceId: 'WDT-TEST-SCHEMA-NO-KEY',
        idempotencyPayloadHash: validHash,
      }).validate(),
      /idempotencyKey/
    );
    await assert.rejects(
      new WDTSubmission({
        ...req1.body,
        submittedByUserId: String(req1.user.userId),
        companyId: req1.tenantScope.companyId,
        projectId: req1.tenantScope.projectId,
        referenceId: 'WDT-TEST-SCHEMA-BAD-HASH',
        idempotencyKey: 'schema-bad-hash',
        idempotencyPayloadHash: 'not-a-v1-hash',
      }).validate(),
      /idempotencyPayloadHash/
    );

    // 30. Connection safety: autoIndex: false is configured on every mongoose.connect call in server/index.js
    const fs = require('fs');
    const path = require('path');
    const indexSrc = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
    const connectCalls = indexSrc.match(/mongoose\.connect\([^)]+\)/g) || [];
    assert.ok(connectCalls.length >= 2, 'Expected at least 2 mongoose.connect calls in server/index.js');
    for (const call of connectCalls) {
      assert.ok(call.includes('autoIndex: false'), `Missing autoIndex: false in ${call}`);
    }

    console.log('PASS: WDT workflow lifecycle, Manager queue scoping, and tenant isolation tests passed.');
  } finally {
    await mongoose.disconnect();
    await mongod.stop();
  }
})();
