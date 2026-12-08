import assert from 'node:assert/strict';
import {
  DEFAULT_STANDARD_MONTHLY_HOURS,
  getWorkingDaysPerMonth,
  calculateVolumesMonthlyFromFrequency,
  calculateVolumesPerFrequency,
  calculateMonthlyHours,
  calculateFte,
} from '../src/utils/workloadCalculations.ts';

const approxEqual = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

// 1. Working days per month (configurable, default 22)
assert.equal(getWorkingDaysPerMonth(), 22);
assert.equal(getWorkingDaysPerMonth(20), 20);
assert.equal(getWorkingDaysPerMonth(0), 22); // invalid fallback

// 2. All 6 frequencies: Period Volume -> Monthly Volume
assert.equal(calculateVolumesMonthlyFromFrequency(12, 'Annual'), 1);
assert.equal(calculateVolumesMonthlyFromFrequency(3, 'Quarterly'), 1);
assert.equal(calculateVolumesMonthlyFromFrequency(10, 'Monthly'), 10);
assert.ok(approxEqual(calculateVolumesMonthlyFromFrequency(12, 'Weekly'), 52));
assert.ok(approxEqual(calculateVolumesMonthlyFromFrequency(12, 'Fortnightly'), 26));
assert.equal(calculateVolumesMonthlyFromFrequency(5, 'Daily'), 110);
assert.equal(calculateVolumesMonthlyFromFrequency(5, 'Daily', 20), 100);

// 3. Exact inverse round-trip consistency
for (const freq of ['Annual', 'Quarterly', 'Monthly', 'Fortnightly', 'Weekly', 'Daily']) {
  for (const vol of [0, 1, 2.5, 12, 1000]) {
    const monthly = calculateVolumesMonthlyFromFrequency(vol, freq);
    const back = calculateVolumesPerFrequency(monthly, freq);
    assert.ok(approxEqual(back, vol), `Round-trip failed for ${freq} with ${vol}: got ${back}`);
  }
}

// 4. Zero, decimal, null/undefined, negative, and large values
assert.equal(calculateVolumesMonthlyFromFrequency(0, 'Daily'), 0);
assert.equal(calculateVolumesMonthlyFromFrequency(null, 'Monthly'), 0);
assert.equal(calculateVolumesMonthlyFromFrequency(undefined, 'Annual'), 0);
assert.equal(calculateVolumesMonthlyFromFrequency(-5, 'Weekly'), 0);
assert.ok(approxEqual(calculateVolumesMonthlyFromFrequency(1.5, 'Quarterly'), 0.5));
assert.equal(calculateVolumesMonthlyFromFrequency(1_000_000, 'Annual'), 1_000_000 / 12);

// 5. Monthly hours & FTE reconciliation with 160 standard monthly hours
const monthlyVol = calculateVolumesMonthlyFromFrequency(12, 'Annual'); // 1/mo
const hrs = calculateMonthlyHours(monthlyVol, 30); // (1 * 30) / 60 = 0.5 hrs
assert.equal(hrs, 0.5);
assert.equal(calculateFte(160, DEFAULT_STANDARD_MONTHLY_HOURS), 1);
assert.equal(calculateFte(80), 0.5);

console.log('PASS: All workload & frequency calculation tests passed.');
