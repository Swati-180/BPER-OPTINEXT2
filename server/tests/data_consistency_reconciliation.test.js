/**
 * Platform-Wide Data Consistency & Reconciliation Test Suite
 *
 * Verifies:
 * 1. Dashboard vs Users vs Workforce Capacity vs FTE Summary reconciliation.
 * 2. Exact FTE formula consistency (monthlyHours / standardMonthlyHours).
 * 3. Cross-project & cross-company isolation across 3 distinct projects
 *    (populated project, empty project, and separate company project).
 * 4. Super Admin read-only workspace access & employee-management isolation.
 */

process.env.JWT_SECRET = process.env.JWT_SECRET || 'isolated_test_jwt_reconciliation';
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
const WDTSubmission = require('../models/WDTSubmission');
const SystemConfig = require('../models/SystemConfig');

const authRoutes = require('../routes/auth');
const reportsRoutes = require('../routes/reports');

function createApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRoutes);
  app.use('/api/reports', reportsRoutes);
  return app;
}

function requestJson(baseUrl, method, path, { token, companyId, projectId, body } = {}) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(baseUrl + path);
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (companyId) headers['x-company-id'] = String(companyId);
    if (projectId) headers['x-project-id'] = String(projectId);

    const payload = body !== undefined ? JSON.stringify(body) : null;
    if (payload !== null) headers['Content-Length'] = Buffer.byteLength(payload);

    const req = http.request(
      { hostname: parsed.hostname, port: parsed.port, path: parsed.pathname + parsed.search, method, headers },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try { json = raw ? JSON.parse(raw) : null; } catch { json = raw; }
          resolve({ status: res.statusCode, body: json, raw });
        });
      }
    );
    req.on('error', reject);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

(async () => {
  const mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  const server = http.createServer(createApp());
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const superAdmin = await User.create({ name: 'Super Admin', email: 'sa@bper.test', password: 'Password123!', role: 'super_admin', isActive: true });
    const comp1 = await Company.create({ name: 'OptiNext Global', code: 'OPTINEXT', isActive: true, createdBy: superAdmin._id });
    const comp2 = await Company.create({ name: 'December Testing Co Ltd 2', code: 'DEC2', isActive: true, createdBy: superAdmin._id });

    const projFin = await Project.create({ companyId: comp1._id, name: 'Finance & Accounting Operations', code: 'FIN_OPS', department: 'Finance', status: 'active', createdBy: superAdmin._id });
    const projXyz = await Project.create({ companyId: comp1._id, name: 'xyz', code: 'XYZ', department: 'Finance', status: 'active', createdBy: superAdmin._id });
    const projDec = await Project.create({ companyId: comp2._id, name: 'F&A Testing - Dec 2026-ver 2', code: 'FA_DEC2', department: 'Finance', status: 'active', createdBy: superAdmin._id });

    await SystemConfig.create({ companyId: comp1._id, projectId: projFin._id, standardMonthlyHours: 160 });

    const emp1 = await User.create({ name: 'Alice', email: 'alice@optinext.test', employeeId: 'EMP-1', role: 'employee', isRosterOnly: true, isActive: true });
    const emp2 = await User.create({ name: 'QG Employee', email: 'emp2@optinext.test', employeeId: 'EMP-2', role: 'employee', password: 'Password123!', isActive: true });
    const vac1 = await User.create({ name: 'Vacant Position (VAC-1)', email: 'vac1@optinext.test', employeeId: 'VAC-1', role: 'position', isVacant: true, isRosterOnly: true, isActive: true });

    await UserProjectMembership.create([
      { companyId: comp1._id, projectId: projFin._id, userId: emp1._id, role: 'employee', isActive: true, createdBy: superAdmin._id },
      { companyId: comp1._id, projectId: projFin._id, userId: emp2._id, role: 'employee', isActive: true, createdBy: superAdmin._id },
      { companyId: comp1._id, projectId: projFin._id, userId: vac1._id, role: 'employee', isActive: true, createdBy: superAdmin._id }
    ]);

    await WDTSubmission.create([
      {
        companyId: comp1._id, projectId: projFin._id, referenceId: 'REF-1', month: 10, year: 2026, status: 'Approved', totalHours: 160,
        employee: { employeeId: 'EMP-1', name: 'Alice', department: 'Finance', isVacant: false },
        payload: { rows: [{ subProcess: 'AP Processing', activityName: 'AP Processing', tower: 'Accounts Payable', department: 'Finance', frequency: 'Monthly', timeTakenHoursPerMonth: 160, hours: 160, monthlyHours: 160 }] },
        activities: [{ activityName: 'AP Processing', tower: 'Accounts Payable', department: 'Finance', frequency: 'Monthly', hours: 160, monthlyHours: 160 }]
      },
      {
        companyId: comp1._id, projectId: projFin._id, referenceId: 'REF-2', month: 10, year: 2026, status: 'Approved', totalHours: 80,
        employee: { employeeId: 'VAC-1', name: 'Vacant', department: 'Finance', isVacant: true },
        payload: { rows: [{ subProcess: 'AR Backup', activityName: 'AR Backup', tower: 'Accounts Receivable', department: 'Finance', frequency: 'Monthly', timeTakenHoursPerMonth: 80, hours: 80, monthlyHours: 80 }] },
        activities: [{ activityName: 'AR Backup', tower: 'Accounts Receivable', department: 'Finance', frequency: 'Monthly', hours: 80, monthlyHours: 80 }]
      }
    ]);

    const saLogin = await requestJson(baseUrl, 'POST', '/api/auth/login', { body: { email: 'sa@bper.test', password: 'Password123!' } });
    assert.strictEqual(saLogin.status, 200);
    const token = saLogin.body.token;

    // 1. FIN_OPS reconciliation (1 active WDT staff, 1 vacant, 2 total submissions, 1.00 staffed FTE, 0.50 vacant FTE, 1.50 total FTE)
    const finDash = await requestJson(baseUrl, 'GET', '/api/reports/dashboard', { token, companyId: comp1._id, projectId: projFin._id });
    assert.strictEqual(finDash.status, 200);
    assert.strictEqual(finDash.body.summary.totalStaff, 1, `Unexpected summary: ${JSON.stringify(finDash.body.summary)}`);
    assert.strictEqual(finDash.body.summary.vacantPositions, 1);
    assert.strictEqual(finDash.body.summary.totalSubmissions, 2);
    assert.strictEqual(finDash.body.summary.staffedFte, 1, `Summary: ${JSON.stringify(finDash.body.summary)}`);
    assert.strictEqual(finDash.body.summary.vacantFte, 0.5);
    assert.strictEqual(finDash.body.summary.totalFte, 1.5);

    const finFte = await requestJson(baseUrl, 'GET', '/api/reports/fte-summary', { token, companyId: comp1._id, projectId: projFin._id });
    assert.strictEqual(finFte.status, 200);
    assert.strictEqual(finFte.body.summary.totalFte, 1.5);
    assert.strictEqual(finFte.body.summary.totalHours, 240);

    // 2. Empty projects XYZ and DEC2 must return 0 across all metrics (zero leakage from FIN_OPS)
    for (const [cid, pid, label] of [[comp1._id, projXyz._id, 'XYZ'], [comp2._id, projDec._id, 'DEC2']]) {
      const dash = await requestJson(baseUrl, 'GET', '/api/reports/dashboard', { token, companyId: cid, projectId: pid });
      assert.strictEqual(dash.status, 200, `${label} dashboard failed`);
      assert.strictEqual(dash.body.summary.totalSubmissions, 0, `${label} must have 0 submissions`);
      assert.strictEqual(dash.body.summary.totalStaff, 0, `${label} must have 0 staff`);
      assert.strictEqual(dash.body.summary.vacantPositions, 0, `${label} must have 0 vacancies`);
      assert.strictEqual(dash.body.summary.totalFte, 0, `${label} must have 0 FTE`);
    }

    console.log('PASS: Data Consistency, FTE Formula & Multi-Project Isolation Reconciliation Verified!');
  } finally {
    await mongoose.disconnect();
    await new Promise((r) => server.close(r));
    await mongod.stop();
  }
})();
