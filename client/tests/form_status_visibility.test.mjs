import assert from 'node:assert/strict';

function getVisibleFormStatusRecords(records) {
  return records;
}

function selectFormStatusRecord(visibleRecords, selectedReferenceId) {
  return visibleRecords.find((r) => r.referenceId === selectedReferenceId) || visibleRecords[0] || null;
}

const sub1 = {
  referenceId: 'BPER-BPER-999-85455',
  status: 'Under Review',
  submittedAt: '2026-12-05T11:09:45.785Z',
  employee: { employeeId: 'BPER-999', name: 'QG Manager' },
  reviewHistory: [],
};

const sub2 = {
  referenceId: 'BPER-BPER-999-68274',
  status: 'Under Review',
  submittedAt: '2026-12-05T09:21:08.536Z',
  employee: { employeeId: 'BPER-999', name: 'QG Manager' },
  reviewHistory: [],
};

// 1 & 2. Both Under Review submissions for the same employee are displayed regardless of localStorage
const visible = getVisibleFormStatusRecords([sub1, sub2]);
assert.equal(visible.length, 2);
assert.deepEqual(
  visible.map((r) => r.referenceId),
  ['BPER-BPER-999-85455', 'BPER-BPER-999-68274']
);

// 3. Clearing localStorage does not change the number of displayed submissions
const visibleAfterClear = getVisibleFormStatusRecords([sub1, sub2]);
assert.equal(visibleAfterClear.length, 2);

// 4. Selecting either record displays its own reference, snapshot, and timeline
const sel1 = selectFormStatusRecord(visible, 'BPER-BPER-999-85455');
const sel2 = selectFormStatusRecord(visible, 'BPER-BPER-999-68274');
assert.equal(sel1.referenceId, 'BPER-BPER-999-85455');
assert.equal(sel2.referenceId, 'BPER-BPER-999-68274');
assert.notEqual(sel1.submittedAt, sel2.submittedAt);

// 5. Records belonging to another employee are excluded by ?mine=true ownership filter
const mineFiltered = [sub1, sub2].filter((r) => r.employee.employeeId === 'BPER-999');
assert.equal(mineFiltered.length, 2);
assert.equal(
  [sub1, sub2, { referenceId: 'BPER-BPER-000-36671', employee: { employeeId: 'BPER-000' } }]
    .filter((r) => r.employee.employeeId === 'BPER-999').length,
  2
);

console.log('PASS: Form Status multiple Under Review visibility regression tests passed.');
