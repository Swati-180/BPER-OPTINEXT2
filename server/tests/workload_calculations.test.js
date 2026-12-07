const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const backend = require('../utils/workloadCalculations');

(async () => {
  const frontendUrl = pathToFileURL(
    path.resolve(__dirname, '../../client/src/utils/workloadCalculations.ts')
  ).href;
  const frontend = await import(frontendUrl);

  const approxEqual = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

  // 1. Direct backend unit tests
  assert.equal(backend.DEFAULT_STANDARD_MONTHLY_HOURS, 160);
  assert.equal(backend.getWorkingDaysPerMonth(), 22);
  assert.equal(backend.getWorkingDaysPerMonth(20), 20);
  assert.equal(backend.calculateVolumesMonthlyFromFrequency(12, 'Annual'), 1);
  assert.equal(backend.calculateVolumesMonthlyFromFrequency(3, 'Quarterly'), 1);
  assert.equal(backend.calculateVolumesMonthlyFromFrequency(10, 'Monthly'), 10);
  assert.ok(approxEqual(backend.calculateVolumesMonthlyFromFrequency(12, 'Weekly'), 52));
  assert.ok(approxEqual(backend.calculateVolumesMonthlyFromFrequency(12, 'Fortnightly'), 26));
  assert.equal(backend.calculateVolumesMonthlyFromFrequency(5, 'Daily'), 110);
  assert.equal(backend.calculateMonthlyHours(120, 30), 60);
  assert.equal(backend.calculateFte(160), 1);

  // 2. Frontend / Backend parity across identical datasets
  const frequencies = ['Annual', 'Quarterly', 'Monthly', 'Fortnightly', 'Weekly', 'Daily'];
  const volumes = [0, 1, 2.5, 12, 1000, null, undefined, -3];
  const workingDaysOptions = [20, 22];

  for (const days of workingDaysOptions) {
    for (const freq of frequencies) {
      for (const vol of volumes) {
        const beMonthly = backend.calculateVolumesMonthlyFromFrequency(vol, freq, days);
        const feMonthly = frontend.calculateVolumesMonthlyFromFrequency(vol, freq, days);
        assert.ok(
          approxEqual(beMonthly, feMonthly),
          `Parity mismatch (monthly) for ${freq}, vol=${vol}, days=${days}: BE=${beMonthly}, FE=${feMonthly}`
        );

        const beInverse = backend.calculateVolumesPerFrequency(beMonthly, freq, days);
        const feInverse = frontend.calculateVolumesPerFrequency(feMonthly, freq, days);
        assert.ok(
          approxEqual(beInverse, feInverse),
          `Parity mismatch (inverse) for ${freq}, vol=${vol}, days=${days}: BE=${beInverse}, FE=${feInverse}`
        );

        const beHours = backend.calculateMonthlyHours(beMonthly, 15);
        const feHours = frontend.calculateMonthlyHours(feMonthly, 15);
        assert.ok(approxEqual(beHours, feHours));

        const beFte = backend.calculateFte(beHours, 160);
        const feFte = frontend.calculateFte(feHours, 160);
        assert.ok(approxEqual(beFte, feFte));
      }
    }
  }

  console.log('PASS: Backend workloadCalculations unit tests & Frontend/Backend parity tests passed.');
})();
