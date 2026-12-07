/**
 * Project-Level Access Control for Project Admins — Comprehensive End-to-End Integration Suite
 *
 * Runs strictly against an isolated MongoMemoryServer instance (never touches staging/production DB).
 * Exercises real Express routers, middlewares (verifyToken, requireSuperAdmin, resolveTenantScope,
 * requireRolesOrProjectRole), and controllers.
 */

process.env.JWT_SECRET = process.env.JWT_SECRET || 'isolated_test_jwt_secret_project_admin';
process.env.NODE_ENV = 'test';

const assert = require('assert');
const http = require('http');
const express = require('express');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const User = require('../models/User');
const Company = require('../models/Company');
const Project = require('../models/Project');
const CompanyMembership = require('../models/CompanyMembership');
const UserProjectMembership = require('../models/UserProjectMembership');
const WdtSubmission = require('../models/WDTSubmission');
const EmployeeInvite = require('../models/EmployeeInvite');
const ActivityRequest = require('../models/ActivityRequest');
const AuditLog = require('../models/AuditLog');
const SystemConfig = require('../models/SystemConfig');

const authRoutes = require('../routes/auth');
const companyRoutes = require('../routes/company');
const projectRoutes = require('../routes/project');
const inviteRoutes = require('../routes/invite');
const wdtRoutes = require('../routes/wdt');
const reportsRoutes = require('../routes/reports');
const exportRoutes = require('../routes/export');
const activityRequestRoutes = require('../routes/activityRequests');
const configRoutes = require('../routes/config');
const analysisRoutes = require('../routes/analysis');

function createTestApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRoutes);
  app.use('/api/companies', companyRoutes);
  app.use('/api/projects', projectRoutes);
  app.use('/api/invite', inviteRoutes);
  app.use('/api/wdt', wdtRoutes);
  app.use('/api/reports', reportsRoutes);
  app.use('/api/export', exportRoutes);
  app.use('/api/activity-requests', activityRequestRoutes);
  app.use('/api/config', configRoutes);
  app.use('/api/analysis', analysisRoutes);
  return app;
}

function requestJson(baseUrl, method, path, { token, companyId, projectId, body } = {}) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(baseUrl + path);
    const headers = {
      'Content-Type': 'application/json'
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (companyId) headers['x-company-id'] = String(companyId);
    if (projectId) headers['x-project-id'] = String(projectId);

    const payload = body !== undefined ? JSON.stringify(body) : null;
    if (payload !== null) headers['Content-Length'] = Buffer.byteLength(payload);

    const req = http.request(
      {
        hostname: parsed.hostname,
        port: parsed.port,
        path: parsed.pathname + parsed.search,
        method,
        headers
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = raw ? JSON.parse(raw) : null;
          } catch (_) {
            json = raw;
          }
          resolve({ status: res.statusCode, headers: res.headers, body: json, raw });
        });
      }
    );
    req.on('error', reject);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

async function loginAs(baseUrl, email, password) {
  const res = await requestJson(baseUrl, 'POST', '/api/auth/login', {
    body: { email, password }
  });
  assert.strictEqual(res.status, 200, `Login failed for ${email}: ${res.raw}`);
  return res.body;
}

async function runProjectAdminAccessControlTests() {
  console.log('--- Starting Project-Level Access Control for Project Admins Test Suite ---');
  let mongod;
  let server;

  try {
    mongod = await MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri());

    await Promise.all([
      User.init(),
      Company.init(),
      Project.init(),
      CompanyMembership.init(),
      UserProjectMembership.init(),
      WdtSubmission.init(),
      EmployeeInvite.init(),
      ActivityRequest.init(),
      AuditLog.init(),
      SystemConfig.init()
    ]);

    const app = createTestApp();
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    // ─── Seed Users, Companies, Projects & Memberships ─────────────────────
    const pw = 'TestPass@123';
    const superAdmin = await User.create({
      name: 'Platform Super Admin',
      email: 'super@bper.test',
      password: pw,
      role: 'super_admin',
      isActive: true
    });

    const comp1Admin = await User.create({
      name: 'Acme Company Admin',
      email: 'ca1@acme.test',
      password: pw,
      role: 'admin',
      isActive: true
    });

    const empExisting = await User.create({
      name: 'Alice Finance',
      email: 'alice@acme.test',
      password: pw,
      role: 'employee',
      employeeId: 'EMP-ALICE',
      department: 'Finance & Accounting',
      isActive: true
    });

    const mgrComp1 = await User.create({
      name: 'Marcus Manager',
      email: 'marcus@acme.test',
      password: pw,
      role: 'manager',
      employeeId: 'MGR-001',
      department: 'HR Operations',
      isActive: true
    });

    const plainEmp = await User.create({
      name: 'Bob Staff',
      email: 'bob@acme.test',
      password: pw,
      role: 'employee',
      employeeId: 'EMP-BOB',
      department: 'Finance & Accounting',
      isActive: true
    });

    const comp2Emp = await User.create({
      name: 'Beta Only Employee',
      email: 'only@beta.test',
      password: pw,
      role: 'employee',
      employeeId: 'EMP-BETA-ONLY',
      department: 'Operations',
      isActive: true
    });

    const comp1 = await Company.create({
      name: 'Acme Corp',
      code: 'ACME',
      isActive: true,
      createdBy: superAdmin._id
    });

    const comp2 = await Company.create({
      name: 'Beta Industries',
      code: 'BETA',
      isActive: true,
      createdBy: superAdmin._id
    });

    const projA = await Project.create({
      companyId: comp1._id,
      name: 'Project A - Finance & Accounting',
      code: 'FIN-A',
      department: 'Finance & Accounting',
      status: 'active',
      createdBy: superAdmin._id
    });

    const projB = await Project.create({
      companyId: comp1._id,
      name: 'Project B - HR Operations',
      code: 'HR-B',
      department: 'HR Operations',
      status: 'active',
      createdBy: superAdmin._id
    });

    const projC = await Project.create({
      companyId: comp1._id,
      name: 'Project C - IT Support',
      code: 'IT-C',
      department: 'IT Support',
      status: 'active',
      createdBy: superAdmin._id
    });

    const projComp2 = await Project.create({
      companyId: comp2._id,
      name: 'Beta Core Ops',
      code: 'BETA-1',
      department: 'Operations',
      status: 'active',
      createdBy: superAdmin._id
    });

    await CompanyMembership.create({
      companyId: comp1._id,
      userId: comp1Admin._id,
      role: 'company_admin',
      canCreateProjects: true,
      isActive: true,
      createdBy: superAdmin._id
    });

    await CompanyMembership.create({
      companyId: comp2._id,
      userId: comp2Emp._id,
      role: 'member',
      isActive: true,
      createdBy: superAdmin._id
    });

    // Alice starts as normal employee on Project C; Bob is employee on Project A; Marcus is manager on Project A
    await UserProjectMembership.create([
      {
        companyId: comp1._id,
        projectId: projC._id,
        userId: empExisting._id,
        role: 'employee',
        employeeId: 'EMP-ALICE',
        isActive: true,
        createdBy: superAdmin._id
      },
      {
        companyId: comp1._id,
        projectId: projA._id,
        userId: plainEmp._id,
        role: 'employee',
        employeeId: 'EMP-BOB',
        isActive: true,
        createdBy: superAdmin._id
      },
      {
        companyId: comp1._id,
        projectId: projA._id,
        userId: mgrComp1._id,
        role: 'manager',
        employeeId: 'MGR-001',
        isActive: true,
        createdBy: superAdmin._id
      },
      {
        companyId: comp1._id,
        projectId: projB._id,
        userId: comp1Admin._id,
        role: 'employee',
        isActive: true,
        createdBy: superAdmin._id
      }
    ]);

    // Seed scoped WDT submissions in Project A, Project B, and Beta Comp2
    await WdtSubmission.create([
      {
        referenceId: 'WDT-A-001',
        companyId: comp1._id,
        projectId: projA._id,
        month: 11,
        year: 2026,
        reportingPeriod: '2026-11',
        status: 'Under Review',
        employee: {
          employeeId: 'EMP-BOB',
          name: 'Bob Staff',
          email: 'bob@acme.test',
          department: 'Finance & Accounting'
        },
        payload: { rows: [] }
      },
      {
        referenceId: 'WDT-B-001',
        companyId: comp1._id,
        projectId: projB._id,
        month: 11,
        year: 2026,
        reportingPeriod: '2026-11',
        status: 'Under Review',
        employee: {
          employeeId: 'CA-1',
          name: 'Acme Company Admin',
          email: 'ca1@acme.test',
          department: 'HR Operations'
        },
        payload: { rows: [] }
      },
      {
        referenceId: 'WDT-C2-001',
        companyId: comp2._id,
        projectId: projComp2._id,
        month: 11,
        year: 2026,
        reportingPeriod: '2026-11',
        status: 'Under Review',
        employee: {
          employeeId: 'BETA-1',
          name: 'Beta Worker',
          email: 'worker@beta.test',
          department: 'Operations'
        },
        payload: { rows: [] }
      }
    ]);

    // Seed scoped Activity Requests in Project A & Project B
    await ActivityRequest.create([
      {
        companyId: comp1._id,
        projectId: projA._id,
        employee: {
          employeeId: 'EMP-BOB',
          name: 'Bob Staff',
          email: 'bob@acme.test',
          department: 'Finance & Accounting'
        },
        majorProcess: 'Record to Report',
        process: 'General Ledger',
        activityName: 'Reconciliation Audit',
        justification: 'Monthly reconciliation audit task',
        status: 'Pending'
      },
      {
        companyId: comp1._id,
        projectId: projB._id,
        employee: {
          employeeId: 'HR-1',
          name: 'HR Staff',
          email: 'hr1@acme.test',
          department: 'HR Operations'
        },
        majorProcess: 'Hire to Retire',
        process: 'Payroll',
        activityName: 'Payroll Review',
        justification: 'Monthly payroll check',
        status: 'Pending'
      }
    ]);

    const superLogin = await loginAs(baseUrl, 'super@bper.test', pw);
    const ca1Login = await loginAs(baseUrl, 'ca1@acme.test', pw);
    const mgrLogin = await loginAs(baseUrl, 'marcus@acme.test', pw);
    const empBobLogin = await loginAs(baseUrl, 'bob@acme.test', pw);

    // ─── Scenario 1: Super Admin ONLY Authority ────────────────────────────
    console.log('[Scenario 1] Verifying ONLY Super Admin can list/assign/edit/revoke Project Admins...');
    for (const [label, tok] of [
      ['Company Admin', ca1Login.token],
      ['Manager', mgrLogin.token],
      ['Employee', empBobLogin.token]
    ]) {
      const rGet = await requestJson(baseUrl, 'GET', `/api/companies/${comp1._id}/project-admins`, { token: tok });
      assert.strictEqual(rGet.status, 403, `${label} must get 403 on GET project-admins`);

      const rPost = await requestJson(baseUrl, 'POST', `/api/companies/${comp1._id}/project-admins`, {
        token: tok,
        body: { userId: empExisting._id, projectIds: [projA._id] }
      });
      assert.strictEqual(rPost.status, 403, `${label} must get 403 on POST project-admins`);

      const rPut = await requestJson(baseUrl, 'PUT', `/api/companies/${comp1._id}/project-admins/${empExisting._id}/projects`, {
        token: tok,
        body: { projectIds: [projA._id] }
      });
      assert.strictEqual(rPut.status, 403, `${label} must get 403 on PUT project-admins`);

      const rDel = await requestJson(baseUrl, 'DELETE', `/api/companies/${comp1._id}/project-admins/${empExisting._id}`, {
        token: tok
      });
      assert.strictEqual(rDel.status, 403, `${label} must get 403 on DELETE project-admins`);
    }

    // ─── Scenario 2: Assign Existing Account to Project A Only (Preserve Account & Global Role) ──
    console.log('[Scenario 2] Assigning existing employee Alice to Project A only (preserving account & role)...');
    const assignRes = await requestJson(baseUrl, 'POST', `/api/companies/${comp1._id}/project-admins`, {
      token: superLogin.token,
      body: { userId: empExisting._id, projectIds: [projA._id] }
    });
    assert.strictEqual(assignRes.status, 200, `Super Admin assign failed: ${assignRes.raw}`);
    assert.strictEqual(assignRes.body.createdNewUser, false);
    assert.strictEqual(assignRes.body.projectAdmin.assignedProjects.length, 1);
    assert.strictEqual(String(assignRes.body.projectAdmin.assignedProjects[0]._id), String(projA._id));

    // Verify no duplicate account and global role remained 'employee'
    const aliceCount = await User.countDocuments({ email: 'alice@acme.test' });
    assert.strictEqual(aliceCount, 1, 'Existing user must NOT be duplicated');
    const aliceDb = await User.findById(empExisting._id).lean();
    assert.strictEqual(aliceDb.role, 'employee', 'Existing global role must NOT be overwritten');

    const aliceLogin = await loginAs(baseUrl, 'alice@acme.test', pw);
    assert.strictEqual(aliceLogin.user.role, 'employee');
    assert.strictEqual(aliceLogin.user.isProjectAdmin, true);
    assert.deepStrictEqual(aliceLogin.user.projectAdminProjectIds, [String(projA._id)]);

    const aliceMe = await requestJson(baseUrl, 'GET', '/api/auth/me', { token: aliceLogin.token });
    assert.strictEqual(aliceMe.status, 200);
    assert.strictEqual(aliceMe.body.isProjectAdmin, true);
    assert.deepStrictEqual(aliceMe.body.projectAdminProjectIds, [String(projA._id)]);

    // ─── Scenario 3: Project A Allowed, Project B / Project C / Company Bypass Blocked ──
    console.log('[Scenario 3] Verifying Project A access succeeds and Project B / C / bypass attempts return 403...');
    const myProjsA = await requestJson(baseUrl, 'GET', '/api/projects/my', { token: aliceLogin.token });
    assert.strictEqual(myProjsA.status, 200);
    const projAMap = new Map(myProjsA.body.projects.map((p) => [String(p._id), p]));
    assert.strictEqual(projAMap.has(String(projA._id)), true);
    assert.strictEqual(projAMap.get(String(projA._id)).myProjectRole, 'project_admin');
    assert.strictEqual(projAMap.has(String(projB._id)), false, 'Unassigned Project B must NOT appear in /projects/my');
    assert.strictEqual(projAMap.get(String(projC._id))?.myProjectRole, 'employee', 'Project C must stay employee role');

    // Allowed operations on Project A
    const usersProjA = await requestJson(baseUrl, 'GET', '/api/auth/users', {
      token: aliceLogin.token,
      companyId: comp1._id,
      projectId: projA._id
    });
    assert.strictEqual(usersProjA.status, 200, `Expected 200 on Project A users: ${usersProjA.raw}`);

    const wdtProjA = await requestJson(baseUrl, 'GET', '/api/wdt/submissions', {
      token: aliceLogin.token,
      companyId: comp1._id,
      projectId: projA._id
    });
    assert.strictEqual(wdtProjA.status, 200);
    assert.strictEqual(wdtProjA.body.length, 1);
    assert.strictEqual(wdtProjA.body[0].referenceId, 'WDT-A-001');

    const reportsProjA = await requestJson(baseUrl, 'GET', '/api/reports/dashboard', {
      token: aliceLogin.token,
      companyId: comp1._id,
      projectId: projA._id
    });
    assert.strictEqual(reportsProjA.status, 200);

    const reqsProjA = await requestJson(baseUrl, 'GET', '/api/activity-requests/admin', {
      token: aliceLogin.token,
      companyId: comp1._id,
      projectId: projA._id
    });
    assert.strictEqual(reqsProjA.status, 200);
    assert.strictEqual(reqsProjA.body.length, 1);
    assert.strictEqual(reqsProjA.body[0].activityName, 'Reconciliation Audit');

    const exportProjA = await requestJson(baseUrl, 'GET', '/api/export/fte-report', {
      token: aliceLogin.token,
      companyId: comp1._id,
      projectId: projA._id
    });
    assert.strictEqual(exportProjA.status, 200);

    const readAssump = await requestJson(baseUrl, 'GET', '/api/config/assumptions', {
      token: aliceLogin.token,
      companyId: comp1._id,
      projectId: projA._id
    });
    assert.strictEqual(readAssump.status, 200);

    // Project Admin must NOT mutate global SystemConfig assumptions
    const writeAssump = await requestJson(baseUrl, 'PUT', '/api/config/assumptions', {
      token: aliceLogin.token,
      companyId: comp1._id,
      projectId: projA._id,
      body: { scenarioAssumptions: { efficiencyFactor: 0.1 } }
    });
    assert.strictEqual(writeAssump.status, 403, 'Project Admin must NOT modify global assumptions');

    // Invite creation & listing scoped to Project A
    const invCreateA = await requestJson(baseUrl, 'POST', '/api/invite/create', {
      token: aliceLogin.token,
      companyId: comp1._id,
      projectId: projA._id,
      body: {
        name: 'New Finance Staff',
        email: 'fin.staff@acme.test',
        role: 'employee',
        companyId: String(comp1._id),
        projectId: String(projA._id),
        deliveryMethod: 'manual'
      }
    });
    assert.strictEqual(invCreateA.status, 201, `Invite create on Project A failed: ${invCreateA.raw}`);

    // Blocked on Project B (direct URL/query params & headers)
    for (const ep of ['/api/auth/users', '/api/wdt/submissions', '/api/reports/dashboard', '/api/activity-requests/admin', '/api/reports/audit-logs']) {
      const blockedB = await requestJson(baseUrl, 'GET', `${ep}?companyId=${comp1._id}&projectId=${projB._id}`, {
        token: aliceLogin.token,
        companyId: comp1._id,
        projectId: projB._id
      });
      assert.strictEqual(blockedB.status, 403, `Expected 403 for Project B on ${ep}, got ${blockedB.status}`);
    }

    // Blocked when targeting Project C (where Alice is ONLY employee!)
    const blockedC = await requestJson(baseUrl, 'GET', '/api/auth/users', {
      token: aliceLogin.token,
      companyId: comp1._id,
      projectId: projC._id
    });
    assert.strictEqual(blockedC.status, 403, 'Employee membership on Project C must NOT grant Project Admin access');

    // Blocked when tampering ?companyId= without projectId
    const blockedCoOnly = await requestJson(baseUrl, 'GET', `/api/auth/users?companyId=${comp1._id}`, {
      token: aliceLogin.token
    });
    assert.strictEqual(blockedCoOnly.status, 403, 'Project Admin must NOT access company-wide endpoints without projectId');

    // Blocked creating invite for Project B even with Project A active header
    const blockedInvB = await requestJson(baseUrl, 'POST', '/api/invite/create', {
      token: aliceLogin.token,
      companyId: comp1._id,
      projectId: projA._id,
      body: {
        name: 'Rogue HR Staff',
        email: 'rogue@acme.test',
        role: 'employee',
        companyId: String(comp1._id),
        projectId: String(projB._id),
        deliveryMethod: 'manual'
      }
    });
    assert.strictEqual(blockedInvB.status, 403, 'Must block Project Admin from inviting into unassigned Project B');

    // Cross-project WDT reference lookup blocked
    const blockedWdtRefB = await requestJson(baseUrl, 'PATCH', '/api/wdt/submissions/WDT-B-001', {
      token: aliceLogin.token,
      companyId: comp1._id,
      projectId: projA._id,
      body: { status: 'Approved' }
    });
    assert.strictEqual(blockedWdtRefB.status, 403, 'Must block cross-project WDT approval');

    // Blocked calling Project Admin self-elevation even after becoming Project Admin
    const selfElevate = await requestJson(baseUrl, 'PUT', `/api/companies/${comp1._id}/project-admins/${empExisting._id}/projects`, {
      token: aliceLogin.token,
      body: { projectIds: [projA._id, projB._id] }
    });
    assert.strictEqual(selfElevate.status, 403, 'Project Admin cannot modify their own project assignments');

    // ─── Scenario 4: Multi-Project Assignment (Project A + Project B) ───────
    console.log('[Scenario 4] Assigning Project A + Project B via Super Admin and verifying multi-project scope...');
    // Reject cross-company project injection first
    const crossCompAssign = await requestJson(baseUrl, 'PUT', `/api/companies/${comp1._id}/project-admins/${empExisting._id}/projects`, {
      token: superLogin.token,
      body: { projectIds: [projA._id, projComp2._id] }
    });
    assert.strictEqual(crossCompAssign.status, 400, 'Should reject attaching Company 2 project under Company 1');

    const multiAssign = await requestJson(baseUrl, 'PUT', `/api/companies/${comp1._id}/project-admins/${empExisting._id}/projects`, {
      token: superLogin.token,
      body: { projectIds: [projA._id, projB._id] }
    });
    assert.strictEqual(multiAssign.status, 200);
    assert.strictEqual(multiAssign.body.projectAdmin.assignedProjects.length, 2);

    // Alice can now access BOTH Project A and Project B (using existing JWT!)
    const wdtProjBNow = await requestJson(baseUrl, 'GET', '/api/wdt/submissions', {
      token: aliceLogin.token,
      companyId: comp1._id,
      projectId: projB._id
    });
    assert.strictEqual(wdtProjBNow.status, 200);
    assert.strictEqual(wdtProjBNow.body.length, 1);
    assert.strictEqual(wdtProjBNow.body[0].referenceId, 'WDT-B-001');

    const reportsProjANow = await requestJson(baseUrl, 'GET', '/api/reports/dashboard', {
      token: aliceLogin.token,
      companyId: comp1._id,
      projectId: projA._id
    });
    assert.strictEqual(reportsProjANow.status, 200);

    // Project C (still employee-only) stays 403 for admin endpoints
    const stillBlockedC = await requestJson(baseUrl, 'GET', '/api/auth/users', {
      token: aliceLogin.token,
      companyId: comp1._id,
      projectId: projC._id
    });
    assert.strictEqual(stillBlockedC.status, 403);

    // ─── Scenario 5: Cross-Company Isolation ────────────────────────────────
    console.log('[Scenario 5] Verifying Cross-Company isolation...');
    const crossCompReq = await requestJson(baseUrl, 'GET', '/api/wdt/submissions', {
      token: aliceLogin.token,
      companyId: comp2._id,
      projectId: projComp2._id
    });
    assert.strictEqual(crossCompReq.status, 403, 'Company 1 Project Admin must NOT access Company 2 project');

    // PA candidate list must be scoped to the requested company and include all of its users (incl. employees)
    const comp1CandidatesRes = await requestJson(baseUrl, 'GET', `/api/companies/${comp1._id}/project-admins`, { token: superLogin.token });
    assert.strictEqual(comp1CandidatesRes.status, 200);
    const comp1CandidateEmails = comp1CandidatesRes.body.candidateUsers.map(u => u.email);
    assert.ok(comp1CandidateEmails.includes('bob@acme.test'), 'Company 1 candidates must include its employee users');
    assert.ok(comp1CandidateEmails.includes('alice@acme.test'), 'Company 1 candidates must include Alice');
    assert.ok(!comp1CandidateEmails.includes('only@beta.test'), 'Company 1 candidates must exclude Company 2-only users');
    assert.ok(!comp1CandidateEmails.includes('super@bper.test'), 'Platform super admin must not be a company candidate');

    // ─── Scenario 6: Partial & Full Revocation Take Effect Immediately ───────
    console.log('[Scenario 6] Testing immediate effect of partial revocation (Project A) & full revocation...');
    const removeProjARes = await requestJson(baseUrl, 'PUT', `/api/companies/${comp1._id}/project-admins/${empExisting._id}/projects`, {
      token: superLogin.token,
      body: { projectIds: [projB._id] }
    });
    assert.strictEqual(removeProjARes.status, 200);

    // Immediately Project A returns 403 on same token, Project B returns 200
    const projAAfterPartialRevoke = await requestJson(baseUrl, 'GET', '/api/reports/dashboard', {
      token: aliceLogin.token,
      companyId: comp1._id,
      projectId: projA._id
    });
    assert.strictEqual(projAAfterPartialRevoke.status, 403, 'Project A must be immediately blocked after removal');

    const projBAfterPartialRevoke = await requestJson(baseUrl, 'GET', '/api/reports/dashboard', {
      token: aliceLogin.token,
      companyId: comp1._id,
      projectId: projB._id
    });
    assert.strictEqual(projBAfterPartialRevoke.status, 200, 'Project B must remain accessible');

    // Full revocation via DELETE
    const fullRevokeRes = await requestJson(baseUrl, 'DELETE', `/api/companies/${comp1._id}/project-admins/${empExisting._id}`, {
      token: superLogin.token
    });
    assert.strictEqual(fullRevokeRes.status, 200);

    const projBAfterFullRevoke = await requestJson(baseUrl, 'GET', '/api/wdt/submissions', {
      token: aliceLogin.token,
      companyId: comp1._id,
      projectId: projB._id
    });
    assert.strictEqual(projBAfterFullRevoke.status, 403, 'Project B must be blocked immediately after full revocation');

    const aliceMeRevoked = await requestJson(baseUrl, 'GET', '/api/auth/me', { token: aliceLogin.token });
    assert.strictEqual(aliceMeRevoked.status, 200);
    assert.strictEqual(aliceMeRevoked.body.isProjectAdmin, false);
    assert.deepStrictEqual(aliceMeRevoked.body.projectAdminProjectIds, []);

    // Verify Alice's existing employee membership on Project C remained active!
    const aliceEmpMembershipC = await UserProjectMembership.findOne({
      userId: empExisting._id,
      projectId: projC._id,
      role: 'employee',
      isActive: true
    });
    assert.ok(aliceEmpMembershipC, 'Unrelated employee membership on Project C must remain intact after PA revocation');

    // ─── Scenario 7: Unchanged Access Rules for Company Admin, Manager, Employee ──
    console.log('[Scenario 7] Verifying Company Admin, Manager, and Employee permissions remain unchanged...');
    // Company Admin accesses Project A & Project B and can update assumptions, blocked on Comp 2
    const caProjA = await requestJson(baseUrl, 'GET', '/api/wdt/submissions', {
      token: ca1Login.token,
      companyId: comp1._id,
      projectId: projA._id
    });
    assert.strictEqual(caProjA.status, 200);

    const caAssumpWrite = await requestJson(baseUrl, 'PUT', '/api/config/assumptions', {
      token: ca1Login.token,
      companyId: comp1._id,
      projectId: projA._id,
      body: { scenarioAssumptions: { efficiencyFactor: 0.15 } }
    });
    assert.strictEqual(caAssumpWrite.status, 200);

    const caCrossComp = await requestJson(baseUrl, 'GET', '/api/wdt/submissions', {
      token: ca1Login.token,
      companyId: comp2._id,
      projectId: projComp2._id
    });
    assert.strictEqual(caCrossComp.status, 403);

    // Manager accesses assigned Project A
    const mgrProjA = await requestJson(baseUrl, 'GET', '/api/wdt/submissions', {
      token: mgrLogin.token,
      companyId: comp1._id,
      projectId: projA._id
    });
    assert.strictEqual(mgrProjA.status, 200);

    const mgrUnassignedB = await requestJson(baseUrl, 'GET', '/api/wdt/submissions', {
      token: mgrLogin.token,
      companyId: comp1._id,
      projectId: projB._id
    });
    assert.strictEqual(mgrUnassignedB.status, 403);

    // Normal Employee stays blocked from admin endpoints
    const empBlocked = await requestJson(baseUrl, 'GET', '/api/auth/users', {
      token: empBobLogin.token,
      companyId: comp1._id,
      projectId: projA._id
    });
    assert.strictEqual(empBlocked.status, 403);

    // ─── Scenario 8: Secure Activation Workflow for Newly Created Project Admin ──
    console.log('[Scenario 8] Verifying secure activation workflow, resend, project sync, and single-use link...');
    // Ensure no SMTP configured initially to verify clear delivery failure reporting + fallback link
    const prevSmtpUser = process.env.SMTP_USER;
    const prevSmtpPass = process.env.SMTP_PASS;
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASS;

    const createNewPa = await requestJson(baseUrl, 'POST', `/api/companies/${comp1._id}/project-admins`, {
      token: superLogin.token,
      body: {
        name: 'New PA User',
        email: 'newpa@acme.test',
        projectIds: [projA._id, projB._id]
      }
    });
    assert.strictEqual(createNewPa.status, 201, `Create new PA failed: ${createNewPa.raw}`);
    assert.strictEqual(createNewPa.body.createdNewUser, true);
    assert.strictEqual(createNewPa.body.projectAdmin.assignedProjects.length, 2);
    assert.strictEqual(createNewPa.body.projectAdmin.accountStatus, 'pending_activation');
    assert.strictEqual(createNewPa.body.projectAdmin.user.password, undefined, 'Must never expose password hash');
    assert.ok(createNewPa.body.activation, 'Activation metadata must be returned');
    assert.strictEqual(createNewPa.body.activation.status, 'pending_activation');
    assert.strictEqual(createNewPa.body.activation.emailSent, false);
    assert.strictEqual(createNewPa.body.activation.deliveryStatus, 'link_copied');
    const activationDays = createNewPa.body.activation.expiresInDays || 7;
    assert.ok(
      createNewPa.body.message.includes(`${activationDays}-day single-use activation link generated`),
      'Must clearly report the configured single-use activation link lifetime'
    );
    assert.ok(createNewPa.body.activation.activationLink, 'Copyable single-use activation link must be provided');

    const newPaUserId = createNewPa.body.projectAdmin.user._id;
    const newPaDbBefore = await User.findById(newPaUserId).lean();
    assert.strictEqual(newPaDbBefore.isRosterOnly, true, 'Pending user must be roster-only until link activation');
    assert.ok(!newPaDbBefore.password, 'Pending user must NOT have any pre-created password');

    const firstToken = createNewPa.body.activation.activationLink.split('/register/')[1];
    assert.ok(firstToken && firstToken.length >= 32);

    // Login MUST be rejected prior to activation
    const preActivationLogin = await requestJson(baseUrl, 'POST', '/api/auth/login', {
      body: { email: 'newpa@acme.test', password: 'AnyPassword123' }
    });
    assert.strictEqual(preActivationLogin.status, 401, 'Pending activation user must not be able to log in');

    // Non-Super Admins MUST get 403 on resend-activation
    const caResendBlocked = await requestJson(baseUrl, 'POST', `/api/companies/${comp1._id}/project-admins/${newPaUserId}/resend-activation`, {
      token: ca1Login.token
    });
    assert.strictEqual(caResendBlocked.status, 403, 'Company Admin must NOT resend Project Admin activation');

    // Super Admin edits projects BEFORE activation (keep ONLY Project A, remove Project B)
    const editPendingProjects = await requestJson(baseUrl, 'PUT', `/api/companies/${comp1._id}/project-admins/${newPaUserId}/projects`, {
      token: superLogin.token,
      body: { projectIds: [projA._id] }
    });
    assert.strictEqual(editPendingProjects.status, 200);
    assert.strictEqual(editPendingProjects.body.projectAdmin.assignedProjects.length, 1);

    // Super Admin resends activation link -> old token becomes invalid (410)
    const resendPaRes = await requestJson(baseUrl, 'POST', `/api/companies/${comp1._id}/project-admins/${newPaUserId}/resend-activation`, {
      token: superLogin.token
    });
    assert.strictEqual(resendPaRes.status, 200);
    assert.ok(resendPaRes.body.activation.activationLink);
    const secondToken = resendPaRes.body.activation.activationLink.split('/register/')[1];
    assert.notStrictEqual(secondToken, firstToken, 'Resend must issue a new activation token');

    const supersededCheck = await requestJson(baseUrl, 'GET', `/api/invite/register/${firstToken}`);
    assert.strictEqual(supersededCheck.status, 410, 'Superseded activation token must be rejected with 410');

    // Verify new token details show ONLY Project A (sync preserved after edit!)
    const activeTokenInfo = await requestJson(baseUrl, 'GET', `/api/invite/register/${secondToken}`);
    assert.strictEqual(activeTokenInfo.status, 200);
    assert.strictEqual(activeTokenInfo.body.role, 'project_admin');
    assert.strictEqual(activeTokenInfo.body.isExistingAccount, false);
    assert.strictEqual(activeTokenInfo.body.projects.length, 1);
    assert.strictEqual(String(activeTokenInfo.body.projects[0]._id), String(projA._id));

    // User sets their own password via single-use activation link
    const chosenPassword = 'MyOwnSecurePass@2026!';
    const activateRes = await requestJson(baseUrl, 'POST', `/api/invite/register/${secondToken}`, {
      body: { password: chosenPassword }
    });
    assert.strictEqual(activateRes.status, 200, `Activation failed: ${activateRes.raw}`);

    // Single-use enforcement: replay MUST return 410
    const replayRes = await requestJson(baseUrl, 'POST', `/api/invite/register/${secondToken}`, {
      body: { password: 'AnotherPassword123!' }
    });
    assert.strictEqual(replayRes.status, 410, 'Single-use activation link must reject replay with 410');

    // Resend after activation MUST return 400
    const resendAfterActivation = await requestJson(baseUrl, 'POST', `/api/companies/${comp1._id}/project-admins/${newPaUserId}/resend-activation`, {
      token: superLogin.token
    });
    assert.strictEqual(resendAfterActivation.status, 400);

    // User logs in with self-chosen password and has ONLY Project A access
    const newPaLogin = await loginAs(baseUrl, 'newpa@acme.test', chosenPassword);
    assert.strictEqual(newPaLogin.user.role, 'admin');
    assert.strictEqual(newPaLogin.user.isProjectAdmin, true);

    const newPaReportsA = await requestJson(baseUrl, 'GET', '/api/reports/dashboard', {
      token: newPaLogin.token,
      companyId: comp1._id,
      projectId: projA._id
    });
    assert.strictEqual(newPaReportsA.status, 200);

    const newPaBlockedB = await requestJson(baseUrl, 'GET', '/api/reports/dashboard', {
      token: newPaLogin.token,
      companyId: comp1._id,
      projectId: projB._id
    });
    assert.strictEqual(newPaBlockedB.status, 403, 'Removed Project B must remain blocked after activation');

    const newPaBlockedC = await requestJson(baseUrl, 'GET', '/api/reports/dashboard', {
      token: newPaLogin.token,
      companyId: comp1._id,
      projectId: projC._id
    });
    assert.strictEqual(newPaBlockedC.status, 403, 'New Project Admin must be blocked on unassigned Project C');

    const newPaAssumpWrite = await requestJson(baseUrl, 'PUT', '/api/config/assumptions', {
      token: newPaLogin.token,
      companyId: comp1._id,
      projectId: projA._id,
      body: { scenarioAssumptions: { efficiencyFactor: 0.2 } }
    });
    assert.strictEqual(newPaAssumpWrite.status, 403, 'New Project Admin must NOT mutate global SystemConfig');

    const listComp1Pas = await requestJson(baseUrl, 'GET', `/api/companies/${comp1._id}/project-admins`, {
      token: superLogin.token
    });
    assert.strictEqual(listComp1Pas.status, 200);
    const activePas = listComp1Pas.body.projectAdmins.filter((pa) => pa.isActive && pa.assignedProjects.length > 0);
    assert.strictEqual(activePas.length, 1);
    assert.strictEqual(activePas[0].user.email, 'newpa@acme.test');
    assert.strictEqual(activePas[0].accountStatus, 'active');

    // ─── Scenario 9: Multi-Project Project Admin Invite Lifecycle, Revocation & Expiry ──
    console.log('[Scenario 9] Verifying multi-project PA invite flow, expiry, and revocation...');
    const multiInviteCreate = await requestJson(baseUrl, 'POST', '/api/invite/create', {
      token: superLogin.token,
      body: {
        name: 'Invited PA Multi',
        email: 'invitedpa@acme.test',
        role: 'project_admin',
        companyId: String(comp1._id),
        projectIds: [String(projA._id), String(projB._id)],
        deliveryMethod: 'manual'
      }
    });
    assert.strictEqual(multiInviteCreate.status, 201, `Multi-project PA invite failed: ${multiInviteCreate.raw}`);
    const multiToken1 = multiInviteCreate.body.inviteToken;
    const multiInviteId = multiInviteCreate.body.invite._id;

    const multiInfo = await requestJson(baseUrl, 'GET', `/api/invite/register/${multiToken1}`);
    assert.strictEqual(multiInfo.status, 200);
    assert.strictEqual(multiInfo.body.projects.length, 2, 'Invite lookup must list all assigned projects');

    // Resend via invite endpoint -> invalidates multiToken1
    const multiResend = await requestJson(baseUrl, 'POST', `/api/invite/${multiInviteId}/resend`, {
      token: superLogin.token,
      body: { deliveryMethod: 'manual' }
    });
    assert.strictEqual(multiResend.status, 200);
    const multiToken2 = multiResend.body.inviteToken;
    const oldMultiBlocked = await requestJson(baseUrl, 'POST', `/api/invite/register/${multiToken1}`, {
      body: { password: 'Password@123' }
    });
    assert.strictEqual(oldMultiBlocked.status, 410);

    // Accept multi-project invite -> gets access to BOTH Proj A and Proj B
    const multiAccept = await requestJson(baseUrl, 'POST', `/api/invite/register/${multiToken2}`, {
      body: { password: 'MultiPaPass@123' }
    });
    assert.strictEqual(multiAccept.status, 200);
    const multiLogin = await loginAs(baseUrl, 'invitedpa@acme.test', 'MultiPaPass@123');
    assert.strictEqual((await requestJson(baseUrl, 'GET', '/api/reports/dashboard', { token: multiLogin.token, companyId: comp1._id, projectId: projA._id })).status, 200);
    assert.strictEqual((await requestJson(baseUrl, 'GET', '/api/reports/dashboard', { token: multiLogin.token, companyId: comp1._id, projectId: projB._id })).status, 200);
    assert.strictEqual((await requestJson(baseUrl, 'GET', '/api/reports/dashboard', { token: multiLogin.token, companyId: comp1._id, projectId: projC._id })).status, 403);

    // Expired link rejection
    const expiredRawToken = 'expired_' + Date.now();
    await EmployeeInvite.create({
      companyId: comp1._id,
      projectId: projA._id,
      projectIds: [projA._id],
      name: 'Expired PA',
      email: 'expiredpa@acme.test',
      role: 'project_admin',
      tokenHash: require('crypto').createHash('sha256').update(expiredRawToken).digest('hex'),
      expiresAt: new Date(Date.now() - 60 * 1000),
      registrationStatus: 'not_registered'
    });
    const expiredAccept = await requestJson(baseUrl, 'POST', `/api/invite/register/${expiredRawToken}`, {
      body: { password: 'Password@123' }
    });
    assert.strictEqual(expiredAccept.status, 410, 'Expired activation token must be rejected with 410');

    // Revoking pending Project Admin invalidates their activation link immediately
    const revocableCreate = await requestJson(baseUrl, 'POST', `/api/companies/${comp1._id}/project-admins`, {
      token: superLogin.token,
      body: { name: 'Revocable Pending PA', email: 'revpending@acme.test', projectIds: [projA._id] }
    });
    assert.strictEqual(revocableCreate.status, 201);
    const revToken = revocableCreate.body.activation.activationLink.split('/register/')[1];
    const revPendingUserId = revocableCreate.body.projectAdmin.user._id;

    const revokePendingRes = await requestJson(baseUrl, 'DELETE', `/api/companies/${comp1._id}/project-admins/${revPendingUserId}`, {
      token: superLogin.token
    });
    assert.strictEqual(revokePendingRes.status, 200);
    const revokedTokenAttempt = await requestJson(baseUrl, 'POST', `/api/invite/register/${revToken}`, {
      body: { password: 'Password@123' }
    });
    assert.strictEqual(revokedTokenAttempt.status, 410, 'Revoked pending PA link must return 410');

    // ─── Scenario 10: Mocked SMTP Delivery (Email Dispatched, Zero Plaintext Password) ──
    console.log('[Scenario 10] Verifying invitation email delivery & absence of plain-text passwords...');
    const nodemailer = require('nodemailer');
    const origCreateTransport = nodemailer.createTransport;
    const sentEmails = [];
    nodemailer.createTransport = () => ({
      sendMail: async (mail) => {
        sentEmails.push(mail);
        return { messageId: 'test-msg-id-1', accepted: [mail.to], response: '250 OK' };
      }
    });
    process.env.SMTP_USER = 'noreply@bper.test';
    process.env.SMTP_PASS = 'mock-app-pass';

    try {
      const smtpCreateRes = await requestJson(baseUrl, 'POST', `/api/companies/${comp1._id}/project-admins`, {
        token: superLogin.token,
        body: {
          name: 'SMTP PA User',
          email: 'smtppa@acme.test',
          projectIds: [projA._id, projB._id]
        }
      });
      assert.strictEqual(smtpCreateRes.status, 201);
      assert.strictEqual(smtpCreateRes.body.activation.emailSent, true);
      assert.strictEqual(smtpCreateRes.body.activation.deliveryStatus, 'email_sent');
      assert.strictEqual(smtpCreateRes.body.activation.activationLink, null, 'Secret activation token should not be returned when emailed successfully');
      assert.ok(smtpCreateRes.body.message.includes('sent the activation email'), 'Clear success message required');
      assert.strictEqual(sentEmails.length, 1);
      assert.strictEqual(sentEmails[0].to, 'smtppa@acme.test');
      assert.ok(sentEmails[0].html.includes('/register/'), 'Email must contain single-use activation URL');
      assert.ok(sentEmails[0].html.includes('Acme Corp'), 'Email must show company scope');
      assert.ok(sentEmails[0].html.includes('Project A - Finance &amp; Accounting') || sentEmails[0].html.includes('Project A'), 'Email must show assigned project');
      assert.ok(!sentEmails[0].html.toLowerCase().includes('temporary password'), 'Email must never contain a plain-text password');

      // Resend via SMTP
      const smtpUserId = smtpCreateRes.body.projectAdmin.user._id;
      const smtpResendRes = await requestJson(baseUrl, 'POST', `/api/companies/${comp1._id}/project-admins/${smtpUserId}/resend-activation`, {
        token: superLogin.token
      });
      assert.strictEqual(smtpResendRes.status, 200);
      assert.strictEqual(smtpResendRes.body.activation.emailSent, true);
      assert.strictEqual(sentEmails.length, 2);

      // Extract second token from emailed HTML and activate
      const match = sentEmails[1].html.match(/\/register\/([a-f0-9]+)/);
      assert.ok(match && match[1], 'Resent email must contain valid activation link');
      const smtpActivate = await requestJson(baseUrl, 'POST', `/api/invite/register/${match[1]}`, {
        body: { password: 'SmtpActivated@123' }
      });
      assert.strictEqual(smtpActivate.status, 200);
      const smtpLogin = await loginAs(baseUrl, 'smtppa@acme.test', 'SmtpActivated@123');
      assert.strictEqual(smtpLogin.user.isProjectAdmin, true);
    } finally {
      nodemailer.createTransport = origCreateTransport;
      if (prevSmtpUser !== undefined) process.env.SMTP_USER = prevSmtpUser; else delete process.env.SMTP_USER;
      if (prevSmtpPass !== undefined) process.env.SMTP_PASS = prevSmtpPass; else delete process.env.SMTP_PASS;
    }

    // ─── Scenario 11: Company Creation -> Project Creation -> Auto-Scoped PA ─
    console.log('[Scenario 11] Verifying Company -> Project creation with auto-scoped PA...');
    const compXRes = await requestJson(baseUrl, 'POST', '/api/companies', {
      token: superLogin.token,
      body: { name: 'Gamma Corp', code: 'GAMMA', description: 'Chain flow company' }
    });
    assert.strictEqual(compXRes.status, 201, `Create Company X failed: ${compXRes.raw}`);
    const compX = compXRes.body.company;

    // Non-Super Admin cannot assign PA during project creation
    const caCreateProjWithPa = await requestJson(baseUrl, 'POST', '/api/projects', {
      token: ca1Login.token,
      body: {
        companyId: comp1._id,
        name: 'Forbidden CA PA Proj',
        code: 'FCA1',
        department: 'Finance',
        projectAdmin: { email: 'capafail@acme.test', name: 'Fail', accountSetupMethod: 'invite' }
      }
    });
    assert.strictEqual(caCreateProjWithPa.status, 403, 'Non-Super Admin must not assign Project Admin during project creation');

    // Create Project G1 under Gamma Corp with Option A (invite) new Project Admin
    const projG1Res = await requestJson(baseUrl, 'POST', '/api/projects', {
      token: superLogin.token,
      body: {
        companyId: compX._id,
        name: 'Gamma Finance Ops',
        code: 'GFIN1',
        department: 'Finance & Accounting',
        projectAdmin: {
          name: 'Gamma PA Option A',
          email: 'gammapa_a@gamma.test',
          accountSetupMethod: 'invite'
        }
      }
    });
    assert.strictEqual(projG1Res.status, 201, `Project G1 creation failed: ${projG1Res.raw}`);
    const projG1 = projG1Res.body.project;
    assert.ok(projG1Res.body.projectAdminAssignment);
    assert.strictEqual(projG1Res.body.projectAdminAssignment.accountSetupMethod, 'invite');
    assert.strictEqual(projG1Res.body.projectAdminAssignment.projectAdmin.assignedProjects.length, 1);
    assert.strictEqual(String(projG1Res.body.projectAdminAssignment.projectAdmin.assignedProjects[0]._id), String(projG1._id));

    // Create Project G2 under Gamma Corp with Option B (temp_password) new Project Admin
    const projG2Res = await requestJson(baseUrl, 'POST', '/api/projects', {
      token: superLogin.token,
      body: {
        companyId: compX._id,
        name: 'Gamma HR Ops',
        code: 'GHR2',
        department: 'HR Operations',
        projectAdmin: {
          name: 'Gamma PA Option B',
          email: 'gammapa_b@gamma.test',
          accountSetupMethod: 'temp_password'
        }
      }
    });
    assert.strictEqual(projG2Res.status, 201, `Project G2 creation failed: ${projG2Res.raw}`);
    const projG2 = projG2Res.body.project;
    assert.ok(projG2Res.body.projectAdminAssignment.temporaryPassword, 'Option B must return temporaryPassword once');
    assert.strictEqual(projG2Res.body.projectAdminAssignment.requiresPasswordChange, true);
    assert.strictEqual(projG2Res.body.projectAdminAssignment.projectAdmin.assignedProjects.length, 1);
    assert.strictEqual(String(projG2Res.body.projectAdminAssignment.projectAdmin.assignedProjects[0]._id), String(projG2._id));

    // Activate Gamma PA A and verify G1 allowed, G2 blocked
    const g1Token = projG1Res.body.projectAdminAssignment.activation.activationLink.split('/register/')[1];
    assert.strictEqual((await requestJson(baseUrl, 'POST', `/api/invite/register/${g1Token}`, { body: { password: 'GammaAPass@123' } })).status, 200);
    const g1Login = await loginAs(baseUrl, 'gammapa_a@gamma.test', 'GammaAPass@123');
    assert.strictEqual((await requestJson(baseUrl, 'GET', '/api/reports/dashboard', { token: g1Login.token, companyId: compX._id, projectId: projG1._id })).status, 200);
    assert.strictEqual((await requestJson(baseUrl, 'GET', '/api/reports/dashboard', { token: g1Login.token, companyId: compX._id, projectId: projG2._id })).status, 403);

    // ─── Scenario 12: Option B Temporary Password + Forced First-Login Password Change ─
    console.log('[Scenario 12] Verifying Option B temporary password lifecycle & mandatory first-login change...');
    const tempPwPaRes = await requestJson(baseUrl, 'POST', `/api/companies/${comp1._id}/project-admins`, {
      token: superLogin.token,
      body: {
        name: 'Temp Password PA',
        email: 'temppa@acme.test',
        projectIds: [projA._id],
        accountSetupMethod: 'temp_password'
      }
    });
    assert.strictEqual(tempPwPaRes.status, 201, `Create Option B PA failed: ${tempPwPaRes.raw}`);
    const issuedTempPw = tempPwPaRes.body.temporaryPassword;
    assert.ok(issuedTempPw && issuedTempPw.length >= 16, 'Strong temporary password must be generated');
    assert.strictEqual(tempPwPaRes.body.accountSetupMethod, 'temp_password');
    assert.strictEqual(tempPwPaRes.body.requiresPasswordChange, true);
    assert.strictEqual(tempPwPaRes.body.activation, null, 'Option B must not email/create invite link');
    assert.strictEqual(tempPwPaRes.body.projectAdmin.accountStatus, 'password_change_required');

    // Verify password is NEVER stored plain-text in MongoDB & never leaked in GET /project-admins
    const tempPaDb = await User.findById(tempPwPaRes.body.projectAdmin.user._id).lean();
    assert.notStrictEqual(tempPaDb.password, issuedTempPw, 'Password must be hashed in DB');
    assert.ok(tempPaDb.password.startsWith('$2'), 'Password must be bcrypt-hashed');
    assert.strictEqual(tempPaDb.mustChangePassword, true);

    const listAfterTemp = await requestJson(baseUrl, 'GET', `/api/companies/${comp1._id}/project-admins`, { token: superLogin.token });
    const tempSummary = listAfterTemp.body.projectAdmins.find((p) => p.user.email === 'temppa@acme.test');
    assert.ok(tempSummary);
    assert.strictEqual(tempSummary.accountStatus, 'password_change_required');
    assert.strictEqual(tempSummary.user.password, undefined);
    assert.strictEqual(tempSummary.temporaryPassword, undefined);

    // Login with temporary password returns mustChangePassword: true
    const tempLogin = await loginAs(baseUrl, 'temppa@acme.test', issuedTempPw);
    assert.strictEqual(tempLogin.mustChangePassword, true);
    assert.strictEqual(tempLogin.user.mustChangePassword, true);

    // Protected endpoints MUST be locked (403 PASSWORD_CHANGE_REQUIRED) until password is changed
    for (const lockedCall of [
      requestJson(baseUrl, 'GET', '/api/projects/my', { token: tempLogin.token }),
      requestJson(baseUrl, 'GET', '/api/reports/dashboard', { token: tempLogin.token, companyId: comp1._id, projectId: projA._id }),
      requestJson(baseUrl, 'GET', '/api/auth/users', { token: tempLogin.token, companyId: comp1._id, projectId: projA._id })
    ]) {
      const blocked = await lockedCall;
      assert.strictEqual(blocked.status, 403, `Expected 403 before password change, got ${blocked.status}: ${blocked.raw}`);
      assert.strictEqual(blocked.body.code, 'PASSWORD_CHANGE_REQUIRED');
    }

    // Reject reusing temp password or too-short password
    assert.strictEqual((await requestJson(baseUrl, 'POST', '/api/auth/me/change-password', {
      token: tempLogin.token,
      body: { currentPassword: issuedTempPw, newPassword: issuedTempPw }
    })).status, 400);

    assert.strictEqual((await requestJson(baseUrl, 'POST', '/api/auth/me/change-password', {
      token: tempLogin.token,
      body: { currentPassword: issuedTempPw, newPassword: 'short' }
    })).status, 400);

    // Change to strong permanent password -> returns fresh unrestricted token
    const permPw = 'PermStrongPass@2026!';
    const changePwRes = await requestJson(baseUrl, 'POST', '/api/auth/me/change-password', {
      token: tempLogin.token,
      body: { currentPassword: issuedTempPw, newPassword: permPw }
    });
    assert.strictEqual(changePwRes.status, 200, `Password change failed: ${changePwRes.raw}`);
    assert.strictEqual(changePwRes.body.mustChangePassword, false);
    assert.ok(changePwRes.body.token);

    // Old temporary password can no longer log in
    assert.strictEqual((await requestJson(baseUrl, 'POST', '/api/auth/login', {
      body: { email: 'temppa@acme.test', password: issuedTempPw }
    })).status, 401);

    // New password logs in cleanly and accesses ONLY Project A (Project B blocked)
    const freshPermLogin = await loginAs(baseUrl, 'temppa@acme.test', permPw);
    assert.strictEqual(freshPermLogin.mustChangePassword, false);
    assert.strictEqual((await requestJson(baseUrl, 'GET', '/api/reports/dashboard', { token: freshPermLogin.token, companyId: comp1._id, projectId: projA._id })).status, 200);
    assert.strictEqual((await requestJson(baseUrl, 'GET', '/api/reports/dashboard', { token: freshPermLogin.token, companyId: comp1._id, projectId: projB._id })).status, 403);

    // ─── Scenario 13: Super Admin Has Zero Employee-Level Connection ────────
    console.log('[Scenario 13] Verifying Super Admin is isolated from employee records, WDT forms, and employee invites...');
    assert.strictEqual((await requestJson(baseUrl, 'POST', '/api/wdt/submit', {
      token: superLogin.token,
      companyId: comp1._id,
      projectId: projA._id,
      body: { employee: { name: 'SA', email: 'super@bper.test' }, month: 11, year: 2026, payload: { rows: [] } }
    })).status, 403, 'Super Admin must not submit employee WDT forms');

    assert.strictEqual((await requestJson(baseUrl, 'GET', '/api/wdt/submissions', {
      token: superLogin.token,
      companyId: comp1._id,
      projectId: projA._id
    })).status, 403, 'Super Admin must not list employee WDT submissions');

    assert.strictEqual((await requestJson(baseUrl, 'GET', '/api/wdt/submissions/WDT-A-001', {
      token: superLogin.token,
      companyId: comp1._id,
      projectId: projA._id
    })).status, 403, 'Super Admin must not inspect employee WDT submissions');

    assert.strictEqual((await requestJson(baseUrl, 'PATCH', '/api/wdt/submissions/WDT-A-001', {
      token: superLogin.token,
      companyId: comp1._id,
      projectId: projA._id,
      body: { status: 'Approved' }
    })).status, 403, 'Super Admin must not review employee WDT submissions');

    assert.strictEqual((await requestJson(baseUrl, 'GET', '/api/activity-requests/my', { token: superLogin.token })).status, 403);
    assert.strictEqual((await requestJson(baseUrl, 'GET', '/api/activity-requests/admin', { token: superLogin.token, companyId: comp1._id, projectId: projA._id })).status, 403);

    assert.strictEqual((await requestJson(baseUrl, 'POST', '/api/invite/create', {
      token: superLogin.token,
      body: {
        name: 'Emp Attempt',
        email: 'emp.attempt@acme.test',
        role: 'employee',
        companyId: String(comp1._id),
        projectId: String(projA._id),
        deliveryMethod: 'manual'
      }
    })).status, 403, 'Super Admin must not invite operational employees');

    assert.strictEqual((await requestJson(baseUrl, 'POST', '/api/invite/create', {
      token: superLogin.token,
      body: {
        name: 'Mgr Attempt',
        email: 'mgr.attempt@acme.test',
        role: 'manager',
        companyId: String(comp1._id),
        projectId: String(projA._id),
        deliveryMethod: 'manual'
      }
    })).status, 403, 'Super Admin must not invite operational managers');

    // Super Admin /api/auth/users must NOT return plain employees (bob@acme.test)
    const saUsersRes = await requestJson(baseUrl, 'GET', '/api/auth/users', { token: superLogin.token });
    assert.strictEqual(saUsersRes.status, 200);
    assert.strictEqual(saUsersRes.body.users.some((u) => u.email === 'bob@acme.test'), false, 'Plain employee must not appear in Super Admin directory');

    // Super Admin cannot modify or reset password on employee account
    assert.strictEqual((await requestJson(baseUrl, 'PATCH', `/api/auth/users/${plainEmp._id}`, {
      token: superLogin.token,
      body: { name: 'Edited Emp' }
    })).status, 403, 'Super Admin must not modify employee records');

    assert.strictEqual((await requestJson(baseUrl, 'POST', `/api/auth/users/${plainEmp._id}/reset-password`, {
      token: superLogin.token,
      body: { tempPassword: 'TempPass123!' }
    })).status, 403, 'Super Admin must not reset employee passwords');

    console.log('\nPASS: All Project-Level Access Control, Quick Creation & Isolation scenarios passed!');
  } finally {
    if (server) {
      if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
    await mongoose.disconnect();
    if (mongod) await mongod.stop();
  }
}

runProjectAdminAccessControlTests()
  .then(() => {
    process.exit(0);
  })
  .catch((err) => {
    console.error('FAIL:', err);
    process.exit(1);
  });
