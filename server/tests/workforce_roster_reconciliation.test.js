const assert = require('assert');

/**
 * Test Suite: Operational Workforce Roster & Dynamic Fallback Reconciliation
 * Tests cover:
 *  1. Empty Roster (0 DB users) -> Full WDT fallback (248 staffed + 78 vacancies = 326)
 *  2. Partial Roster (some DB users) -> Merges missing WDT records without duplicates
 *  3. Complete Roster (all 326 in DB) -> Uses DB records, 0 duplicate injection
 *  4. Existing Login Accounts overlapping WDT Submissions -> Preserves login credentials, roles, maxMonthlyHours
 *  5. Admin and Manager visibility -> BPER-000 and BPER-999 remain visible
 *  6. Test-account exclusion -> TEST-BPER-9001 excluded from normal listings and workforce counts
 *  7. Duplicate employee IDs and emails -> Deduplicated strictly, User DB record takes priority
 *  8. Vacancies separation -> Vacancies never assigned password or login account status
 */

console.log('=== TEST SUITE: WORKFORCE ROSTER MERGE & DEDUPLICATION LOGIC ===\n');

const EXCLUDED_WORKFORCE_IDS = Object.freeze(['TEST-BPER-9001']);
const standardMonthlyHours = 160;

function mergeWorkforce({ dbUsers, wdtSubmissions, query = {} }) {
  // 1. Exclude confirmed test accounts from DB users
  const activeDbUsers = dbUsers.filter(u => !EXCLUDED_WORKFORCE_IDS.includes(u.employeeId));

  // 2. Sanitize & classify DB users
  const sanitizedDbUsers = activeDbUsers.map((user) => {
    const hasPassword = Boolean(user.password && user.password.length > 0);
    const isVacant = Boolean(user.isVacant || user.role === 'position');
    const isArchived = Boolean(user.isArchivedDemo || user.role === 'archived_demo');
    const isRosterOnly = Boolean(user.isRosterOnly || !hasPassword);

    let recordCategory = 'login_account';
    if (isArchived) recordCategory = 'archived_demo';
    else if (isVacant) recordCategory = 'position';
    else if (isRosterOnly) recordCategory = 'operational_staff';
    else recordCategory = 'login_account';

    return {
      ...user,
      hasPassword,
      isVacant,
      isArchivedDemo: isArchived,
      isRosterOnly,
      recordCategory,
      maxMonthlyHours: user.maxMonthlyHours || standardMonthlyHours,
    };
  });

  // Track existing DB employee IDs and normalized emails
  const existingEmpIdSet = new Set(sanitizedDbUsers.map(u => String(u.employeeId || '').trim()).filter(Boolean));
  const existingEmailSet = new Set(sanitizedDbUsers.map(u => String(u.email || '').toLowerCase().trim()).filter(Boolean));

  // 3. Dynamic WDT Ingestion (Supplement missing records)
  const supplementalRoster = [];
  const seenWdtEmpIds = new Set();

  for (const s of wdtSubmissions) {
    const empId = String(s.employee?.employeeId || '').trim();
    const email = String(s.employee?.email || '').toLowerCase().trim();

    if (!empId || seenWdtEmpIds.has(empId) || EXCLUDED_WORKFORCE_IDS.includes(empId)) continue;
    seenWdtEmpIds.add(empId);

    // Deduplicate against existing DB users
    if (existingEmpIdSet.has(empId) || (email && existingEmailSet.has(email))) {
      continue;
    }

    const rawName = String(s.employee?.name || '').trim();
    const isVac = rawName.toLowerCase() === 'vacant' || s.employee?.isVacant === true;

    supplementalRoster.push({
      _id: `roster-${empId}`,
      employeeId: empId,
      name: isVac ? `Vacant Position (${empId})` : (rawName || 'Unknown Staff'),
      email: s.employee?.email || `${empId}@demo.optinext.com`,
      department: s.employee?.department || 'Finance & Accounting',
      designation: s.employee?.designation || (isVac ? 'Budgeted Vacant Position' : 'Operational Staff'),
      band: s.employee?.grade || 'L1',
      client: s.employee?.organization || 'BU011',
      role: isVac ? 'position' : 'employee',
      status: isVac ? 'Inactive' : 'Active',
      recordCategory: isVac ? 'position' : 'operational_staff',
      isRosterOnly: true,
      isVacant: isVac,
      isArchivedDemo: false,
      hasPassword: false,
      maxMonthlyHours: standardMonthlyHours,
      source: 'wdt_participants'
    });
  }

  const combinedWorkforce = [...sanitizedDbUsers, ...supplementalRoster];

  const operationalStaffRecords = combinedWorkforce.filter(u => u.recordCategory === 'operational_staff');
  const loginAccountsRecords = combinedWorkforce.filter(u => u.recordCategory === 'login_account');
  const vacanciesRecords = combinedWorkforce.filter(u => u.recordCategory === 'position');
  const archivedDemosRecords = combinedWorkforce.filter(u => u.recordCategory === 'archived_demo');

  const counts = {
    total: combinedWorkforce.length,
    operationalStaff: operationalStaffRecords.length,
    loginAccounts: loginAccountsRecords.length,
    vacancies: vacanciesRecords.length,
    archivedDemos: archivedDemosRecords.length
  };

  let filtered = combinedWorkforce;
  if (query.recordType === 'login_accounts') filtered = loginAccountsRecords;
  else if (query.recordType === 'operational_staff') filtered = operationalStaffRecords;
  else if (query.recordType === 'vacancies') filtered = vacanciesRecords;

  if (query.role && query.role !== 'All') {
    filtered = filtered.filter(r => r.role === query.role.toLowerCase());
  }

  if (query.search && query.search.trim()) {
    const q = query.search.trim().toLowerCase();
    filtered = filtered.filter(r =>
      r.name.toLowerCase().includes(q) ||
      r.employeeId.toLowerCase().includes(q) ||
      r.email.toLowerCase().includes(q)
    );
  }

  return { users: filtered, counts };
}

// Generate 248 staffed + 78 vacant WDT submissions
function generateSampleWdt() {
  const subs = [];
  // Staffed
  for (let i = 1; i <= 248; i++) {
    const id = `EMP-${String(i).padStart(3, '0')}`;
    subs.push({
      employee: {
        employeeId: id,
        name: `Employee ${i}`,
        email: `emp${i}@company.com`,
        department: i % 2 === 0 ? 'Finance & Accounting' : 'Human Resources',
        isVacant: false
      }
    });
  }
  // Vacancies
  for (let i = 1; i <= 78; i++) {
    const id = `VAC-${String(i).padStart(3, '0')}`;
    subs.push({
      employee: {
        employeeId: id,
        name: 'Vacant',
        email: `vac${i}@demo.optinext.com`,
        department: 'Finance & Accounting',
        isVacant: true
      }
    });
  }
  return subs;
}

const wdtSubmissions = generateSampleWdt();

// ---------------------------------------------------------------------------
// Test 1: Empty Roster (0 DB users)
// ---------------------------------------------------------------------------
console.log('1. Testing Empty Roster in DB...');
{
  const res = mergeWorkforce({ dbUsers: [], wdtSubmissions });
  assert.strictEqual(res.counts.operationalStaff, 248, 'Must return 248 operational staff');
  assert.strictEqual(res.counts.vacancies, 78, 'Must return 78 vacancies');
  assert.strictEqual(res.counts.loginAccounts, 0, 'Must have 0 login accounts');
  assert.strictEqual(res.counts.total, 326, 'Total must equal 326 (248 + 78)');
  console.log('✅ PASS: Empty roster seamlessly fallbacks to 248 staffed + 78 vacancies = 326 total.');
}

// ---------------------------------------------------------------------------
// Test 2: Partial Roster (e.g. 50 roster records in DB)
// ---------------------------------------------------------------------------
console.log('\n2. Testing Partial Roster (50 in DB, remaining in WDT)...');
{
  const partialDb = [];
  for (let i = 1; i <= 50; i++) {
    partialDb.push({
      employeeId: `EMP-${String(i).padStart(3, '0')}`,
      name: `Employee ${i}`,
      email: `emp${i}@company.com`,
      role: 'employee',
      isRosterOnly: true,
      password: ''
    });
  }
  const res = mergeWorkforce({ dbUsers: partialDb, wdtSubmissions });
  assert.strictEqual(res.counts.operationalStaff, 248, 'Must reconcile to exactly 248 operational staff without duplicates');
  assert.strictEqual(res.counts.vacancies, 78, 'Must retain 78 vacancies');
  assert.strictEqual(res.counts.total, 326, 'Total must reconcile to 326');
  console.log('✅ PASS: Partial roster merges cleanly with 0 duplicates (248 staffed + 78 vacancies = 326 total).');
}

// ---------------------------------------------------------------------------
// Test 3: Complete Roster (All 326 already in DB)
// ---------------------------------------------------------------------------
console.log('\n3. Testing Complete Roster (All 326 already present in DB)...');
{
  const completeDb = [];
  for (let i = 1; i <= 248; i++) {
    completeDb.push({
      employeeId: `EMP-${String(i).padStart(3, '0')}`,
      name: `Employee ${i}`,
      email: `emp${i}@company.com`,
      role: 'employee',
      isRosterOnly: true
    });
  }
  for (let i = 1; i <= 78; i++) {
    completeDb.push({
      employeeId: `VAC-${String(i).padStart(3, '0')}`,
      name: 'Vacant',
      role: 'position',
      isVacant: true
    });
  }
  const res = mergeWorkforce({ dbUsers: completeDb, wdtSubmissions });
  assert.strictEqual(res.counts.operationalStaff, 248);
  assert.strictEqual(res.counts.vacancies, 78);
  assert.strictEqual(res.counts.total, 326);
  assert.strictEqual(res.users.length, 326);
  console.log('✅ PASS: Complete roster uses DB records and injects 0 duplicates.');
}

// ---------------------------------------------------------------------------
// Test 4: Existing Login Accounts overlapping WDT Submissions
// ---------------------------------------------------------------------------
console.log('\n4. Testing Overlapping Login Accounts...');
{
  const dbUsers = [
    {
      employeeId: 'EMP-001',
      name: 'Employee One (Custom Name)',
      email: 'emp1@company.com',
      role: 'employee',
      password: 'hashed_secret_password',
      maxMonthlyHours: 180 // custom hours
    }
  ];
  const res = mergeWorkforce({ dbUsers, wdtSubmissions });
  const emp1 = res.users.find(u => u.employeeId === 'EMP-001');
  assert.ok(emp1, 'EMP-001 must exist');
  assert.strictEqual(emp1.name, 'Employee One (Custom Name)', 'Existing DB account details must be preserved');
  assert.strictEqual(emp1.hasPassword, true, 'Login password state must be preserved');
  assert.strictEqual(emp1.recordCategory, 'login_account', 'Must be classified as login_account');
  assert.strictEqual(emp1.maxMonthlyHours, 180, 'Custom maxMonthlyHours must be preserved');
  assert.strictEqual(res.counts.loginAccounts, 1);
  assert.strictEqual(res.counts.operationalStaff, 247, 'Remaining 247 staffed profiles in operational tab');
  assert.strictEqual(res.counts.total, 326, 'Total positions in scope must remain 326');
  console.log('✅ PASS: Overlapping login account preserves password, roles, and custom fields intact.');
}

// ---------------------------------------------------------------------------
// Test 5: Admin and Manager Visibility
// ---------------------------------------------------------------------------
console.log('\n5. Testing Admin & Manager Visibility...');
{
  const dbUsers = [
    { employeeId: 'BPER-000', name: 'QG Admin', email: 'admin@bper.com', role: 'admin', password: 'hash' },
    { employeeId: 'BPER-999', name: 'QG Manager', email: 'manager@bper.com', role: 'manager', password: 'hash' }
  ];
  const res = mergeWorkforce({ dbUsers, wdtSubmissions });
  const admin = res.users.find(u => u.employeeId === 'BPER-000');
  const manager = res.users.find(u => u.employeeId === 'BPER-999');
  assert.ok(admin, 'BPER-000 must be visible');
  assert.strictEqual(admin.role, 'admin');
  assert.ok(manager, 'BPER-999 must be visible');
  assert.strictEqual(manager.role, 'manager');
  assert.strictEqual(res.counts.loginAccounts, 2);
  console.log('✅ PASS: BPER-000 (Admin) and BPER-999 (Manager) remain fully visible and distinct.');
}

// ---------------------------------------------------------------------------
// Test 6: Test-account Exclusion
// ---------------------------------------------------------------------------
console.log('\n6. Testing Test-Account Exclusion...');
{
  const dbUsers = [
    { employeeId: 'TEST-BPER-9001', name: 'Test Employee', email: 'test9001@example.com', role: 'employee', isRosterOnly: true }
  ];
  const testWdt = [
    ...wdtSubmissions,
    { employee: { employeeId: 'TEST-BPER-9001', name: 'Test Employee', email: 'test9001@example.com' } }
  ];
  const res = mergeWorkforce({ dbUsers, wdtSubmissions: testWdt });
  const testUser = res.users.find(u => u.employeeId === 'TEST-BPER-9001');
  assert.strictEqual(testUser, undefined, 'TEST-BPER-9001 must be completely excluded');
  assert.strictEqual(res.counts.total, 326, 'Excluded test account must not inflate total');
  console.log('✅ PASS: TEST-BPER-9001 is completely excluded from listings and counts.');
}

// ---------------------------------------------------------------------------
// Test 7: Duplicate Employee IDs and Emails
// ---------------------------------------------------------------------------
console.log('\n7. Testing Strict Deduplication by ID and Email...');
{
  const dbUsers = [
    { employeeId: 'EMP-010', name: 'DB User Ten', email: 'emp10@company.com', role: 'employee', password: 'hash' }
  ];
  const wdtWithDupes = [
    ...wdtSubmissions,
    // Duplicate submission with same ID
    { employee: { employeeId: 'EMP-010', name: 'WDT User Ten', email: 'different_email@company.com' } },
    // Duplicate submission with same email but different ID
    { employee: { employeeId: 'EMP-DUP-EMAIL', name: 'Email Colliding User', email: 'emp10@company.com' } }
  ];
  const res = mergeWorkforce({ dbUsers, wdtSubmissions: wdtWithDupes });
  const recordsWithId10 = res.users.filter(u => u.employeeId === 'EMP-010');
  const recordsWithEmail10 = res.users.filter(u => u.email === 'emp10@company.com');
  const collidingIdRecord = res.users.find(u => u.employeeId === 'EMP-DUP-EMAIL');

  assert.strictEqual(recordsWithId10.length, 1, 'Must have exactly one record for EMP-010');
  assert.strictEqual(recordsWithId10[0].name, 'DB User Ten', 'DB record must take precedence over WDT dupe');
  assert.strictEqual(recordsWithEmail10.length, 1, 'Must have exactly one record for emp10@company.com');
  assert.strictEqual(collidingIdRecord, undefined, 'Colliding email from WDT must be skipped');
  console.log('✅ PASS: Strict deduplication by ID and email guarantees 0 duplicate collisions.');
}

// ---------------------------------------------------------------------------
// Test 8: Vacancy Separation & No Passwords
// ---------------------------------------------------------------------------
console.log('\n8. Testing Vacancy Separation & Protection...');
{
  const res = mergeWorkforce({ dbUsers: [], wdtSubmissions });
  const vacancies = res.users.filter(u => u.isVacant);
  assert.strictEqual(vacancies.length, 78);
  for (const v of vacancies) {
    assert.strictEqual(v.hasPassword, false, 'Vacancies must never have passwords');
    assert.strictEqual(v.status, 'Inactive', 'Vacancies must be marked Inactive');
    assert.strictEqual(v.role, 'position', 'Vacancies must have position role');
    assert.strictEqual(v.recordCategory, 'position', 'Vacancies must have position recordCategory');
  }
  console.log('✅ PASS: All 78 vacancies are strictly separated, marked Inactive, and have 0 login credentials.');
}

console.log('\n============================================================');
console.log('🎉 ALL 8 WORKFORCE ROSTER TESTS PASSED SUCCESSFULLY!');
console.log('============================================================\n');
