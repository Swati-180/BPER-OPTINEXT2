const test = require('node:test');
const assert = require('node:assert');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const SystemConfig = require('../models/SystemConfig');
const {
  getEffectiveStandardMonthlyHours,
  invalidateAssumptionsCache,
} = require('../services/assumptionsService');
const { calculateFte } = require('../utils/workloadCalculations');

test('Monthly hours configuration, cache invalidation, and FTE reconciliation (160 -> 161 -> 160)', async () => {
  const mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());

  try {
    const totalHours = 79913.91;
    const staffedHours = 60000.0;
    const vacantHours = 19913.91;

    // 1. Start with 160
    await SystemConfig.findOneAndUpdate(
      { key: SystemConfig.DEFAULT_ASSUMPTIONS_KEY },
      { $set: { 'screeningSettings.standardMonthlyHours': 160 } },
      { upsert: true }
    );
    invalidateAssumptionsCache();

    let eff = await getEffectiveStandardMonthlyHours();
    assert.strictEqual(eff, 160);
    assert.strictEqual(Number(calculateFte(totalHours, eff).toFixed(2)), 499.46);
    assert.strictEqual(Number(calculateFte(staffedHours, eff).toFixed(2)), 375.0);
    assert.strictEqual(Number(calculateFte(vacantHours, eff).toFixed(2)), 124.46);

    // 2. Change to 161 and invalidate cache
    await SystemConfig.findOneAndUpdate(
      { key: SystemConfig.DEFAULT_ASSUMPTIONS_KEY },
      { $set: { 'screeningSettings.standardMonthlyHours': 161 } },
      { upsert: true }
    );
    invalidateAssumptionsCache();

    eff = await getEffectiveStandardMonthlyHours();
    assert.strictEqual(eff, 161);
    assert.strictEqual(Number(calculateFte(totalHours, eff).toFixed(2)), 496.36);
    assert.strictEqual(Number(calculateFte(staffedHours, eff).toFixed(2)), 372.67);
    assert.strictEqual(Number(calculateFte(vacantHours, eff).toFixed(2)), 123.69);

    // 3. Change back to 160 and invalidate cache
    await SystemConfig.findOneAndUpdate(
      { key: SystemConfig.DEFAULT_ASSUMPTIONS_KEY },
      { $set: { 'screeningSettings.standardMonthlyHours': 160 } },
      { upsert: true }
    );
    invalidateAssumptionsCache();

    eff = await getEffectiveStandardMonthlyHours();
    assert.strictEqual(eff, 160);
    assert.strictEqual(Number(calculateFte(totalHours, eff).toFixed(2)), 499.46);
  } finally {
    invalidateAssumptionsCache();
    await mongoose.disconnect();
    await mongod.stop();
  }
});
