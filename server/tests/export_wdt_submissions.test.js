const test = require('node:test');
const assert = require('node:assert/strict');
const {
  isVacantSubmission,
  resolveSubmissionHours,
} = require('../controllers/exportController');
const { buildProcessScopeMatcher, mergePendingScopeAssessments } = require('../services/projectScopeService');

test('isVacantSubmission identifies vacant positions and occupied employees', () => {
  assert.equal(isVacantSubmission({ employee: { isVacant: true, name: 'Any' } }), true);
  assert.equal(isVacantSubmission({ employee: { isVacant: false, name: 'Vacant' } }), true);
  assert.equal(isVacantSubmission({ employee: { name: '  vacant  ' } }), true);
  assert.equal(isVacantSubmission({ employee: { isVacant: false, name: 'Jane Doe' } }), false);
  assert.equal(isVacantSubmission({ employee: {} }), false);
  assert.equal(isVacantSubmission(null), false);
});

test('resolveSubmissionHours prefers payload.rows, falls back to activities, then totalHours', () => {
  assert.equal(
    resolveSubmissionHours({
      totalHours: 999,
      payload: { rows: [{ timeTakenHoursPerMonth: 40 }, { timeTakenHoursPerMonth: 120 }] },
      activities: [{ hours: 10 }],
    }),
    160
  );

  assert.equal(
    resolveSubmissionHours({
      totalHours: 999,
      payload: { rows: [] },
      activities: [{ hours: 50 }, { hours: 30 }],
    }),
    80
  );

  assert.equal(
    resolveSubmissionHours({
      totalHours: 145.5,
      payload: { rows: [] },
      activities: [],
    }),
    145.5
  );

  assert.equal(resolveSubmissionHours(null), 0);
  assert.equal(resolveSubmissionHours({}), 0);
});

test('buildProcessScopeMatcher returns null when no approved selection exists (full catalogue)', () => {
  assert.equal(buildProcessScopeMatcher(null), null);
  assert.equal(buildProcessScopeMatcher({ status: 'draft', items: [{ majorProcess: 'HR', process: 'Payroll' }] }), null);
  assert.equal(buildProcessScopeMatcher({ status: 'approved', items: [] }), null);
});

test('buildProcessScopeMatcher filters submissions to approved project processes across 2 Major Processes', () => {
  const selection = {
    status: 'approved',
    items: [
      { majorProcess: 'Talent Acquisition', process: 'P1' },
      { majorProcess: 'Talent Acquisition', process: 'P2' },
      { majorProcess: 'Talent Acquisition', process: 'P3' },
      { majorProcess: 'Talent Acquisition', process: 'P4' },
      { majorProcess: 'ELCM', process: 'P5' },
      { majorProcess: 'ELCM', process: 'P6' },
      { majorProcess: 'ELCM', process: 'P7' },
      { majorProcess: 'ELCM', process: 'P8' },
      { majorProcess: 'ELCM', process: 'P9' },
    ],
  };
  const scope = buildProcessScopeMatcher(selection);
  assert.ok(scope);

  const filtered = scope.filterSubmissions([
    {
      referenceId: 'REF-1',
      payload: {
        rows: [
          { majorProcess: 'Talent Acquisition', process: 'P1', timeTakenHoursPerMonth: 80 },
          { majorProcess: 'ELCM', process: 'P9', timeTakenHoursPerMonth: 40 },
          { majorProcess: 'IR-ER', process: 'OutOfScope', timeTakenHoursPerMonth: 100 },
        ],
      },
      activities: [],
    },
  ]);

  assert.equal(filtered[0].payload.rows.length, 2);
  assert.equal(resolveSubmissionHours(filtered[0]), 120);
});

test('mergePendingScopeAssessments generates 29 pending rows when 0 ProcessAnalysis records exist', () => {
  const items = Array.from({ length: 29 }, (_, i) => ({
    majorProcess: 'Accounts Payable',
    process: `AP Process ${i + 1}`,
  }));
  const scope = buildProcessScopeMatcher({ status: 'approved', items });
  const result = mergePendingScopeAssessments([], scope, 'All Departments');
  assert.equal(result.length, 29);
  assert.ok(result.every((r) => r.isPendingAssessment === true && r.fte === 0 && r.score === 0));
});

test('mergePendingScopeAssessments does not duplicate existing ProcessAnalysis records', () => {
  const scope = buildProcessScopeMatcher({
    status: 'approved',
    items: [
      { majorProcess: 'Accounts Payable', process: 'Provision' },
      { majorProcess: 'Accounts Payable', process: 'Review' },
    ],
  });
  const existing = [{ tower: 'Accounts Payable', subProcessGroup: 'Provision', score: 8, isPendingAssessment: false }];
  const result = mergePendingScopeAssessments(existing, scope, 'All Departments');
  assert.equal(result.length, 2);
  assert.equal(result[0].score, 8);
  assert.equal(result[1].subProcessGroup, 'Review');
  assert.equal(result[1].isPendingAssessment, true);
});

test('mergePendingScopeAssessments returns existing data unchanged when no approved scope exists', () => {
  const existing = [{ tower: 'HR', subProcessGroup: 'Payroll', score: 9 }];
  assert.deepEqual(mergePendingScopeAssessments(existing, null, 'All Departments'), existing);
});
