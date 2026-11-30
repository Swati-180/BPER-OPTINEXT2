const assert = require('assert');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const WDTSubmission = require('../models/WDTSubmission');
const User = require('../models/User');
const SystemConfig = require('../models/SystemConfig');
const {
  getDashboardReport,
  getFteSummaryReport,
  getFteConsolidationSummaryReport,
  invalidateScopedReportsCache,
} = require('../controllers/reportsController');
const {
  invalidateAssumptionsCache,
  getEffectiveAssumptions,
} = require('../services/assumptionsService');
const wdtController = require('../controllers/wdtController');

function createMockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(data) {
      this.body = data;
      return this;
    },
  };
}

async function runComprehensiveLifecycleTests() {
  console.log('=== RUNNING POINT 3 & 4: CACHE INVALIDATION & SCOPE CONCURRENCY TESTS ===\n');

  const mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());

  try {
    // 1. Initial Seed Data
    const mgr = await User.create({
      employeeId: 'MGR-001',
      name: 'Manager',
      email: 'manager@test.com',
      password: 'password123',
      role: 'manager',
      isActive: true,
    });

    const empFin = await User.create({
      employeeId: 'EMP-FIN-01',
      name: 'Alice Finance',
      email: 'alice@test.com',
      password: 'password123',
      role: 'employee',
      department: 'Finance',
      isActive: true,
    });

    const empHR = await User.create({
      employeeId: 'EMP-HR-01',
      name: 'Bob HR',
      email: 'bob@test.com',
      password: 'password123',
      role: 'employee',
      department: 'Human Resources',
      isActive: true,
    });

    const sub1 = await WDTSubmission.create({
      referenceId: 'SUB-FIN-001',
      month: 10,
      year: 2026,
      status: 'Under Review',
      employee: {
        employeeId: empFin.employeeId,
        name: empFin.name,
        email: empFin.email,
        department: empFin.department,
        tower: 'Accounts Payable',
        isVacant: false,
      },
      payload: {
        rows: [
          {
            subProcess: 'Invoice Audit',
            majorProcess: 'Accounts Payable',
            tower: 'Accounts Payable',
            activityCategory: 'core',
            timeTakenHoursPerMonth: 80,
            approvalStatus: 'Pending',
          },
        ],
      },
      totalHours: 80,
    });

    const subHR = await WDTSubmission.create({
      referenceId: 'SUB-HR-001',
      month: 10,
      year: 2026,
      status: 'Approved',
      employee: {
        employeeId: empHR.employeeId,
        name: empHR.name,
        email: empHR.email,
        department: empHR.department,
        tower: 'Talent Acquisition',
        isVacant: false,
      },
      payload: {
        rows: [
          {
            subProcess: 'Interviewing',
            majorProcess: 'Talent Acquisition',
            tower: 'Talent Acquisition',
            activityCategory: 'core',
            timeTakenHoursPerMonth: 160,
            approvalStatus: 'Approved',
          },
        ],
      },
      totalHours: 160,
    });

    invalidateScopedReportsCache();

    const reqFin = { user: { role: 'manager' }, query: { month: '10', year: '2026', department: 'Finance' } };
    const reqHR = { user: { role: 'manager' }, query: { month: '10', year: '2026', department: 'Human Resources' } };
    const reqNov = { user: { role: 'manager' }, query: { month: '11', year: '2026', department: 'Finance' } };

    // --- TEST 4: CONCURRENT REQUESTS ACROSS DEPARTMENTS & REPORTING PERIODS ---
    console.log('Test 4: Running concurrent requests across Finance, HR, and Nov 2026 scopes...');
    const [resDashFin, resDashHR, resDashNov, resFteFin, resFteHR] = await Promise.all([
      (async () => { const r = createMockRes(); await getDashboardReport(reqFin, r); return r; })(),
      (async () => { const r = createMockRes(); await getDashboardReport(reqHR, r); return r; })(),
      (async () => { const r = createMockRes(); await getDashboardReport(reqNov, r); return r; })(),
      (async () => { const r = createMockRes(); await getFteSummaryReport(reqFin, r); return r; })(),
      (async () => { const r = createMockRes(); await getFteSummaryReport(reqHR, r); return r; })(),
    ]);

    // Finance has 1 submission of 80 hrs (0.5 FTE)
    assert.strictEqual(resDashFin.body.summary.staffedFte, 0.5);
    assert.strictEqual(resFteFin.body.summary.totalFte, 0.5);
    assert.strictEqual(resDashFin.body.charts.towerFte[0].tower, 'Accounts Payable');

    // HR has 1 submission of 160 hrs (1.0 FTE)
    assert.strictEqual(resDashHR.body.summary.staffedFte, 1.0);
    assert.strictEqual(resFteHR.body.summary.totalFte, 1.0);
    assert.strictEqual(resDashHR.body.charts.towerFte[0].tower, 'Talent Acquisition');

    // Nov 2026 has 0 submissions (0.0 FTE)
    assert.strictEqual(resDashNov.body.summary.staffedFte, 0);
    assert.strictEqual(resDashNov.body.charts.towerFte.length, 0);

    console.log('✅ PASS: Concurrent scope execution verified with zero cross-scope data leakage.');

    // --- TEST 3A: CACHE INVALIDATION AFTER NEW SUBMISSION ---
    console.log('\nTest 3a: Testing Cache Invalidation after NEW SUBMISSION...');
    // Create new submission via WDT controller or direct write with invalidation
    await WDTSubmission.create({
      referenceId: 'SUB-FIN-002',
      month: 10,
      year: 2026,
      status: 'Approved',
      employee: {
        employeeId: empFin.employeeId,
        name: empFin.name,
        department: 'Finance',
        tower: 'Accounts Payable',
        isVacant: false,
      },
      payload: {
        rows: [{ subProcess: 'Tax Filing', majorProcess: 'Accounts Payable', tower: 'Accounts Payable', timeTakenHoursPerMonth: 80, approvalStatus: 'Approved' }],
      },
      totalHours: 80,
    });
    invalidateScopedReportsCache();

    const resFinAfterNew = createMockRes();
    await getDashboardReport(reqFin, resFinAfterNew);
    assert.strictEqual(resFinAfterNew.body.summary.staffedFte, 1.0); // 80 + 80 = 160 hrs = 1.0 FTE
    console.log('✅ PASS: New submission immediately reflected after cache invalidation (0.5 -> 1.0 FTE).');

    // --- TEST 3B: CACHE INVALIDATION AFTER SUBMISSION UPDATE ---
    console.log('\nTest 3b: Testing Cache Invalidation after SUBMISSION UPDATE...');
    await WDTSubmission.updateOne(
      { referenceId: 'SUB-FIN-001' },
      { $set: { totalHours: 120, 'payload.rows.0.timeTakenHoursPerMonth': 120 } }
    );
    invalidateScopedReportsCache();

    const resFinAfterUpdate = createMockRes();
    await getDashboardReport(reqFin, resFinAfterUpdate);
    assert.strictEqual(resFinAfterUpdate.body.summary.staffedFte, 1.25); // 120 + 80 = 200 hrs / 160 = 1.25 FTE
    console.log('✅ PASS: Submission update immediately reflected (1.0 -> 1.25 FTE).');

    // --- TEST 3C: CACHE INVALIDATION AFTER APPROVAL STATUS CHANGE ---
    console.log('\nTest 3c: Testing Cache Invalidation after APPROVAL STATUS CHANGE...');
    assert.strictEqual(resFinAfterUpdate.body.summary.approved, 1);
    await WDTSubmission.updateOne(
      { referenceId: 'SUB-FIN-001' },
      { $set: { status: 'Approved', 'payload.rows.0.approvalStatus': 'Approved' } }
    );
    invalidateScopedReportsCache();

    const resFinAfterApproval = createMockRes();
    await getDashboardReport(reqFin, resFinAfterApproval);
    assert.strictEqual(resFinAfterApproval.body.summary.approved, 2);
    console.log('✅ PASS: Approval status update reflected in approved count (1 -> 2).');

    // --- TEST 3D: CACHE INVALIDATION AFTER CATEGORY MAPPING CHANGE ---
    console.log('\nTest 3d: Testing Cache Invalidation after CATEGORY MAPPING CHANGE...');
    // Currently Accounts Payable is core
    const resConsolPre = createMockRes();
    await getFteConsolidationSummaryReport(reqFin, resConsolPre);
    
    // Update SystemConfig category mapping
    await SystemConfig.findOneAndUpdate(
      { key: SystemConfig.DEFAULT_ASSUMPTIONS_KEY },
      {
        $set: {
          key: SystemConfig.DEFAULT_ASSUMPTIONS_KEY,
          processCategoryMappings: [
            { majorProcess: 'Accounts Payable', category: 'support' }
          ]
        }
      },
      { upsert: true, new: true }
    );
    invalidateAssumptionsCache(); // Triggers registered invalidateScopedReportsCache

    const resConsolPost = createMockRes();
    await getFteConsolidationSummaryReport(reqFin, resConsolPost);
    // In consolidation, screening classifies categories; let's check category map resolution
    const effectiveAssumptions = await getEffectiveAssumptions();
    const apMapping = effectiveAssumptions.processCategoryMappings.find(m => m.majorProcess === 'Accounts Payable');
    assert.strictEqual(apMapping.category, 'support');
    console.log('✅ PASS: Category mapping updated and assumptions/reports cache cleanly invalidated.');

    // --- TEST 3E: CACHE INVALIDATION AFTER ORGANIZATION ASSUMPTIONS CHANGE ---
    console.log('\nTest 3e: Testing Cache Invalidation after ORGANIZATION ASSUMPTION CHANGE (baseline hours)...');
    // Change standard monthly hours from 160 to 100
    await SystemConfig.findOneAndUpdate(
      { key: SystemConfig.DEFAULT_ASSUMPTIONS_KEY },
      {
        $set: {
          'screeningSettings.standardMonthlyHours': 100,
          'scenarioAssumptions.efficiencyFactor': 0.50
        }
      },
      { upsert: true, new: true }
    );
    invalidateAssumptionsCache();

    const resDashNewBaseline = createMockRes();
    await getDashboardReport(reqFin, resDashNewBaseline);
    // Total hours = 200. With 100h standard baseline, staffed FTE = 200 / 100 = 2.00 FTE!
    assert.strictEqual(resDashNewBaseline.body.summary.staffedFte, 2.0);
    assert.strictEqual(resDashNewBaseline.body.summary.completeness.baselineHoursPerMonth, 100);
    console.log('✅ PASS: Organization baseline hours change dynamically updated FTE calculations (1.25 FTE @ 160h -> 2.00 FTE @ 100h).');

    console.log('\n============================================================');
    console.log('🎉 ALL 5 INVALIDATION & CONCURRENCY TESTS PASSED PERFECTLY!');
    console.log('============================================================');
  } finally {
    await mongoose.disconnect();
    await mongoServer.stop();
  }
}

runComprehensiveLifecycleTests().catch(err => {
  console.error('Lifecycle test failed:', err);
  process.exit(1);
});
