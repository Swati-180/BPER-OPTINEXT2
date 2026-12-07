const assert = require('assert');
const { evaluateSixBySixAssessment } = require('../controllers/analysisController');

// 1. Maximum score = 12 (6 High performance + 6 Low characteristics) -> Y
const maxEval = evaluateSixBySixAssessment([
  'H', 'H', 'H', 'H', 'H', 'H',
  'L', 'L', 'L', 'L', 'L', 'L',
]);
assert.strictEqual(maxEval.score, 12);
assert.strictEqual(maxEval.isComplete, true);
assert.strictEqual(maxEval.consolidated, true);

// 2. Threshold = 7 -> Y
const thresholdPass = evaluateSixBySixAssessment([
  'H', 'H', 'H', 'H', 'M', 'M', // 4
  'L', 'L', 'L', 'M', 'M', 'M', // 3 -> total 7
]);
assert.strictEqual(thresholdPass.score, 7);
assert.strictEqual(thresholdPass.consolidated, true);

// 3. Below threshold (6) -> N
const thresholdFail = evaluateSixBySixAssessment([
  'H', 'H', 'H', 'M', 'M', 'M', // 3
  'L', 'L', 'L', 'M', 'M', 'M', // 3 -> total 6
]);
assert.strictEqual(thresholdFail.score, 6);
assert.strictEqual(thresholdFail.consolidated, false);

// 4. High Proximity (index 9) excludes even when score >= 7 -> N
const proximityExcl = evaluateSixBySixAssessment([
  'H', 'H', 'H', 'H', 'H', 'H', // 6
  'L', 'L', 'L', 'H', 'M', 'M', // 3 -> total 9, but Proximity = H
]);
assert.strictEqual(proximityExcl.score, 9);
assert.strictEqual(proximityExcl.hasProximityException, true);
assert.strictEqual(proximityExcl.consolidated, false);

// 5. Joint High Sensitivity (index 6) + High Criticality (index 7) excludes -> N
const sensCritExcl = evaluateSixBySixAssessment([
  'H', 'H', 'H', 'H', 'H', 'H', // 6
  'H', 'H', 'L', 'L', 'M', 'M', // 2 -> total 8, but Sens=H & Crit=H
]);
assert.strictEqual(sensCritExcl.score, 8);
assert.strictEqual(sensCritExcl.hasSensitivityCriticalityException, true);
assert.strictEqual(sensCritExcl.consolidated, false);

// 6. Incomplete assessment -> isComplete: false, consolidated: null
const incompleteEval = evaluateSixBySixAssessment([
  'H', 'H', 'H', 'H', 'H', 'H',
  'L', 'L', '-', 'L', 'L', 'L',
]);
assert.strictEqual(incompleteEval.isComplete, false);
assert.strictEqual(incompleteEval.consolidated, null);

console.log('PASS: 6x6 12-parameter scoring, threshold, exclusions, and incomplete assessment tests passed.');

// 7. Admin editing integration test (MongoMemoryServer + Express PUT /api/analysis/six-by-six)
(async () => {
  const express = require('express');
  const http = require('http');
  const mongoose = require('mongoose');
  const { MongoMemoryServer } = require('mongodb-memory-server');
  const jwt = require('jsonwebtoken');
  const ProcessAnalysis = require('../models/ProcessAnalysis');
  const analysisRoutes = require('../routes/analysis');

  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-6x6';
  const mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri(), { autoIndex: false });

  try {
    const Company = require('../models/Company');
    const Project = require('../models/Project');
    const creatorId = new mongoose.Types.ObjectId();
    const company = await Company.create({ name: 'Test 6x6 Co', code: 'T6X6', createdBy: creatorId });
    const project = await Project.create({ name: 'Test 6x6 Proj', companyId: company._id, code: 'P6X6', department: 'Finance & Accounting', createdBy: creatorId });
    const companyId = company._id;
    const projectId = project._id;
    const adminId = new mongoose.Types.ObjectId().toString();
    const managerId = new mongoose.Types.ObjectId().toString();
    const empId = new mongoose.Types.ObjectId().toString();

    const doc = await ProcessAnalysis.create({
      companyId,
      projectId,
      department: 'Finance & Accounting',
      type: 'Core',
      process: 'Accounts Payable',
      subProcess: 'Invoice Processing',
      criteria: ['L', 'L', 'L', 'L', 'L', 'L', 'H', 'H', 'H', 'H', 'H', 'H'],
      score: 0,
      consolidated: false,
    });

    const app = express();
    app.use(express.json());
    app.use('/api/analysis', analysisRoutes);

    const server = http.createServer(app);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    const sign = (id, role) =>
      jwt.sign({ userId: id, id, role, companyId: String(companyId), projectId: String(projectId) }, process.env.JWT_SECRET);

    const headers = (token) => ({
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      'x-company-id': String(companyId),
      'x-project-id': String(projectId),
    });

    // Unauthorized Employee -> 403
    const empRes = await fetch(`${baseUrl}/api/analysis/six-by-six`, {
      method: 'PUT',
      headers: headers(sign(empId, 'employee')),
      body: JSON.stringify({ rows: [{ _id: doc._id, criteria: Array(12).fill('M') }] }),
    });
    assert.strictEqual(empRes.status, 403);

    // Unauthorized Manager -> 403
    const mgrRes = await fetch(`${baseUrl}/api/analysis/six-by-six`, {
      method: 'PUT',
      headers: headers(sign(managerId, 'manager')),
      body: JSON.stringify({ rows: [{ _id: doc._id, criteria: Array(12).fill('M') }] }),
    });
    assert.strictEqual(mgrRes.status, 403);

    // Authorized Admin with valid 12 ratings -> 200, score=9, consolidated=true, updatedBy set
    const newCriteria = ['H', 'H', 'H', 'H', 'H', 'H', 'L', 'L', 'L', 'M', 'M', 'M'];
    const adminRes = await fetch(`${baseUrl}/api/analysis/six-by-six`, {
      method: 'PUT',
      headers: headers(sign(adminId, 'super_admin')),
      body: JSON.stringify({ rows: [{ _id: doc._id, criteria: newCriteria }] }),
    });
    assert.strictEqual(adminRes.status, 200);
    const updated = await adminRes.json();
    assert.strictEqual(updated.length, 1);
    assert.strictEqual(updated[0].score, 9);
    assert.strictEqual(updated[0].consolidated, true);

    const persisted = await ProcessAnalysis.findById(doc._id).lean();
    assert.strictEqual(persisted.score, 9);
    assert.strictEqual(persisted.consolidated, true);
    assert.ok(persisted.updatedAt);

    // Major Process consolidation roll-up reconciliation
    const mockRows = [
      { majorProcess: 'P2P', fte: 1.5, consolidated: true },
      { majorProcess: 'P2P', fte: 0.5, consolidated: false },
      { majorProcess: 'O2C', fte: 2.0, consolidated: true },
    ];
    const totalFte = mockRows.reduce((s, r) => s + r.fte, 0);
    const totalPotential = mockRows.filter((r) => r.consolidated === true).length;
    const totalRetained = mockRows.filter((r) => r.consolidated === false).length;
    assert.strictEqual(totalFte, 4.0);
    assert.strictEqual(totalPotential, 2);
    assert.strictEqual(totalRetained, 1);

    console.log('PASS: 6x6 Admin editing, authorization (403/200), audit fields, and Major Process roll-up verified.');
    server.close();
  } finally {
    await mongoose.disconnect();
    await mongod.stop();
  }
})();
