const assert = require('assert');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const WDTSubmission = require('../models/WDTSubmission');
const User = require('../models/User');
const {
  getDashboardReport,
  getFteSummaryReport,
  getFteConsolidationSummaryReport,
  invalidateScopedReportsCache,
} = require('../controllers/reportsController');

function createMockRes() {
  const res = {
    statusCode: 200,
    headers: {},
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
  return res;
}

async function runMemoizationTests() {
  console.log('=== RUNNING FLATTENED-ROW MEMOIZATION & ISOLATION TESTS ===\n');

  const mongoServer = await MongoMemoryServer.create();
  const uri = mongoServer.getUri();
  await mongoose.connect(uri);

  try {
    // Insert manager user
    await User.create({
      _id: new mongoose.Types.ObjectId(),
      employeeId: 'MGR-001',
      name: 'Manager User',
      email: 'manager@test.com',
      password: 'password123',
      role: 'manager',
      isActive: true,
    });

    // Insert submissions for Scope A: Oct 2026, Finance & Accounting
    await WDTSubmission.create([
      {
        referenceId: 'SUB-FIN-01',
        month: 10,
        year: 2026,
        status: 'Approved',
        employee: {
          employeeId: 'EMP-FIN-01',
          name: 'Alice Fin',
          department: 'Finance & Accounting',
          tower: 'Accounts Payable',
          isVacant: false,
        },
        payload: {
          rows: [
            {
              subProcess: 'Invoice Processing',
              majorProcess: 'Accounts Payable',
              tower: 'Accounts Payable',
              activityCategory: 'core',
              timeTakenHoursPerMonth: 80,
              approvalStatus: 'Approved',
            },
            {
              subProcess: 'Vendor Queries',
              majorProcess: 'Accounts Payable',
              tower: 'Accounts Payable',
              activityCategory: 'core',
              timeTakenHoursPerMonth: 80,
              approvalStatus: 'Approved',
            },
          ],
        },
        totalHours: 160,
      },
      {
        referenceId: 'SUB-FIN-02',
        month: 10,
        year: 2026,
        status: 'Approved',
        employee: {
          employeeId: 'EMP-FIN-02',
          name: 'Bob Fin',
          department: 'Finance & Accounting',
          tower: 'Accounts Receivable',
          isVacant: false,
        },
        payload: {
          rows: [
            {
              subProcess: 'Billing Operations',
              majorProcess: 'Accounts Receivable',
              tower: 'Accounts Receivable',
              activityCategory: 'core',
              timeTakenHoursPerMonth: 160,
              approvalStatus: 'Approved',
            },
          ],
        },
        totalHours: 160,
      },
    ]);

    // Insert submission for Scope B: Oct 2026, Human Resources
    await WDTSubmission.create([
      {
        referenceId: 'SUB-HR-01',
        month: 10,
        year: 2026,
        status: 'Approved',
        employee: {
          employeeId: 'EMP-HR-01',
          name: 'Carol HR',
          department: 'Human Resources',
          tower: 'Talent Acquisition',
          isVacant: false,
        },
        payload: {
          rows: [
            {
              subProcess: 'Candidate Sourcing',
              majorProcess: 'Talent Acquisition',
              tower: 'Talent Acquisition',
              activityCategory: 'core',
              timeTakenHoursPerMonth: 160,
              approvalStatus: 'Approved',
            },
          ],
        },
        totalHours: 160,
      },
    ]);

    // Insert submission for Scope C: Nov 2026, Finance & Accounting
    await WDTSubmission.create([
      {
        referenceId: 'SUB-FIN-NOV-01',
        month: 11,
        year: 2026,
        status: 'Approved',
        employee: {
          employeeId: 'EMP-FIN-01',
          name: 'Alice Fin',
          department: 'Finance & Accounting',
          tower: 'Accounts Payable',
          isVacant: false,
        },
        payload: {
          rows: [
            {
              subProcess: 'Invoice Processing Nov',
              majorProcess: 'Accounts Payable',
              tower: 'Accounts Payable',
              activityCategory: 'core',
              timeTakenHoursPerMonth: 40,
              approvalStatus: 'Approved',
            },
          ],
        },
        totalHours: 40,
      },
    ]);

    invalidateScopedReportsCache();

    const managerReqFinanceOct = {
      user: { role: 'manager' },
      query: { month: '10', year: '2026', department: 'Finance & Accounting' },
    };

    // Test 1: Cold request populates flattened rows and returns expected metrics
    console.log('Test 1: Requesting Dashboard, FTE Summary, and Consolidation for Finance & Accounting (Oct 2026)...');
    const resDash1 = createMockRes();
    const t0 = Date.now();
    await getDashboardReport(managerReqFinanceOct, resDash1);
    const dTime = Date.now() - t0;
    assert.strictEqual(resDash1.statusCode, 200);
    assert.strictEqual(resDash1.body.summary.staffedFte, 2); // 320 hrs / 160 = 2 FTE
    assert.strictEqual(resDash1.body.charts.towerFte.length, 2);

    // Test 2: Memoization reuse across subsequent endpoints
    const resFte1 = createMockRes();
    const t1 = Date.now();
    await getFteSummaryReport(managerReqFinanceOct, resFte1);
    const fteTime = Date.now() - t1;
    assert.strictEqual(resFte1.statusCode, 200);
    assert.strictEqual(resFte1.body.summary.totalFte, 2);
    assert.strictEqual(resFte1.body.charts.byTower.length, 2);

    const resConsol1 = createMockRes();
    const t2 = Date.now();
    await getFteConsolidationSummaryReport(managerReqFinanceOct, resConsol1);
    const consolTime = Date.now() - t2;
    assert.strictEqual(resConsol1.statusCode, 200);
    assert.strictEqual(resConsol1.body.summary.totalActivities, 3);

    console.log(`  -> Dashboard: ${dTime}ms, FTE Summary: ${fteTime}ms, Consolidation: ${consolTime}ms`);
    console.log('  -> Data equivalence verified between Dashboard and FTE Summary: PASS');

    // Test 3: Department Isolation
    console.log('\nTest 3: Testing Department Isolation (Human Resources vs Finance & Accounting)...');
    const managerReqHrOct = {
      user: { role: 'manager' },
      query: { month: '10', year: '2026', department: 'Human Resources' },
    };
    const resHrDash = createMockRes();
    await getDashboardReport(managerReqHrOct, resHrDash);
    assert.strictEqual(resHrDash.statusCode, 200);
    assert.strictEqual(resHrDash.body.summary.staffedFte, 1); // 160 hrs / 160 = 1 FTE
    assert.strictEqual(resHrDash.body.charts.towerFte.length, 1);
    assert.strictEqual(resHrDash.body.charts.towerFte[0].tower, 'Talent Acquisition');
    console.log('  -> HR department isolated without Finance data leakage: PASS');

    // Test 4: Reporting Period Isolation
    console.log('\nTest 4: Testing Reporting Period Isolation (Nov 2026 vs Oct 2026)...');
    const managerReqNov = {
      user: { role: 'manager' },
      query: { month: '11', year: '2026', department: 'Finance & Accounting' },
    };
    const resNovDash = createMockRes();
    await getDashboardReport(managerReqNov, resNovDash);
    assert.strictEqual(resNovDash.statusCode, 200);
    assert.strictEqual(resNovDash.body.summary.staffedFte, 0.25); // 40 hrs / 160 = 0.25 FTE
    assert.strictEqual(resNovDash.body.charts.towerFte.length, 1);
    assert.strictEqual(resNovDash.body.charts.towerFte[0].hours, 40);
    console.log('  -> Nov 2026 period isolated without Oct data leakage: PASS');

    // Test 5: Cache Invalidation
    console.log('\nTest 5: Testing Cache Invalidation upon new submission...');
    // Add another submission to Oct Finance
    await WDTSubmission.create({
      referenceId: 'SUB-FIN-03',
      month: 10,
      year: 2026,
      status: 'Approved',
      employee: {
        employeeId: 'EMP-FIN-03',
        name: 'Dan Fin',
        department: 'Finance & Accounting',
        tower: 'Accounts Payable',
        isVacant: false,
      },
      payload: {
        rows: [
          {
            subProcess: 'Audit Prep',
            majorProcess: 'Accounts Payable',
            tower: 'Accounts Payable',
            activityCategory: 'core',
            timeTakenHoursPerMonth: 80,
            approvalStatus: 'Approved',
          },
        ],
      },
      totalHours: 80,
    });

    // Invalidate
    invalidateScopedReportsCache();

    const resDashInvalidated = createMockRes();
    await getDashboardReport(managerReqFinanceOct, resDashInvalidated);
    assert.strictEqual(resDashInvalidated.statusCode, 200);
    assert.strictEqual(resDashInvalidated.body.summary.staffedFte, 2.5); // (320 + 80) / 160 = 2.5 FTE
    assert.strictEqual(resDashInvalidated.body.charts.towerFte[0].hours, 240); // 160 + 80 = 240 hrs
    console.log('  -> Invalidation cleared flattened rows and picked up new submission: PASS');

    console.log('\n>>> ALL MEMOIZATION AND ISOLATION TESTS PASSED! <<<');
  } finally {
    await mongoose.disconnect();
    await mongoServer.stop();
  }
}

runMemoizationTests().catch((err) => {
  console.error('Test execution failed:', err);
  process.exit(1);
});
