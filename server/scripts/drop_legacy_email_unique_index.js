/**
 * drop_legacy_email_unique_index.js
 *
 * One-time migration for employee_invites uniqueness scoping.
 *
 * Historically the deployed DB carries a global unique index on `email` alone
 * (email_1), so an email could only ever have one invite document. It may also
 * carry a legacy unique index on the obsolete plaintext `inviteToken` field
 * (inviteToken_1): current invites store only tokenHash, so their absent
 * inviteToken is indexed as null and collides after the first such document.
 * Invite uniqueness is now scoped (see server/models/EmployeeInvite.js):
 *   - company_admin:            unique (email, companyId, role)
 *   - project-scoped roles:     unique (email, companyId, projectId, role)
 *
 * This script, in order:
 *   1. Preflight: fail if any scoped duplicates already exist in the data.
 *   2. Ensure the scoped compound indexes exist (created explicitly by name/spec;
 *      EmployeeInvite.createIndexes() is avoided because its plain { email: 1 }
 *      spec conflicts with the legacy unique index of the same name).
 *   3. Drop legacy unique indexes (`email_1`, `inviteToken_1`) — only when
 *      still single-field unique on their field. Absent/non-unique is a skip.
 *   4. Verify final indexes and print a summary.
 *
 * Safe ordering: compound indexes are created BEFORE the legacy index is
 * dropped, so there is never a window without uniqueness enforcement.
 * Idempotent: re-running after migration is a no-op success.
 *
 * Usage (from server/):
 *   node scripts/drop_legacy_email_unique_index.js [--dry-run]
 *
 * Requires MONGODB_URI (process env or server/.env). URI is never printed.
 */

const path = require('path');
const fs = require('fs');

const envPath = path.resolve(__dirname, '../.env');
if (fs.existsSync(envPath)) {
  require('dotenv').config({ path: envPath });
}

const mongoose = require('mongoose');
const EmployeeInvite = require('../models/EmployeeInvite');

const DRY_RUN = process.argv.includes('--dry-run');
const COMPOUND_INDEX_NAMES = ['uniq_company_admin_invite', 'uniq_project_invite'];
const LEGACY_INDEXES = [
  { name: 'email_1', field: 'email' },
  { name: 'inviteToken_1', field: 'inviteToken' }
];

function isSingleFieldKey(index, field) {
  const key = index.key || {};
  const fields = Object.keys(key);
  return fields.length === 1 && fields[0] === field && key[field] === 1;
}

function findLegacyIndex(indexes, legacy) {
  return indexes.find(idx => idx.name === legacy.name && isSingleFieldKey(idx, legacy.field));
}

async function findScopedDuplicates(collection) {
  const companyAdminDuplicates = await collection.aggregate([
    { $match: { role: 'company_admin' } },
    { $group: { _id: { email: '$email', companyId: '$companyId', role: '$role' }, count: { $sum: 1 } } },
    { $match: { count: { $gt: 1 } } },
    { $limit: 21 }
  ]).toArray();

  const projectScopedDuplicates = await collection.aggregate([
    { $match: { role: { $in: ['project_admin', 'super_manager', 'manager', 'employee'] } } },
    { $group: { _id: { email: '$email', companyId: '$companyId', projectId: '$projectId', role: '$role' }, count: { $sum: 1 } } },
    { $match: { count: { $gt: 1 } } },
    { $limit: 21 }
  ]).toArray();

  return [...companyAdminDuplicates, ...projectScopedDuplicates];
}

function printIndexSummary(label, indexes) {
  console.log(`\n${label}`);
  indexes.forEach(idx => {
    console.log(`  - ${idx.name}: key=${JSON.stringify(idx.key)}${idx.unique ? ' [unique]' : ''}`);
  });
}

async function main() {
  const mongoUri = process.env.MONGODB_URI;
  if (!mongoUri) {
    console.error('MONGODB_URI is not set (process env or server/.env). Aborting.');
    process.exitCode = 1;
    return;
  }

  await mongoose.connect(mongoUri, { serverSelectionTimeoutMS: 10000 });
  const collection = EmployeeInvite.collection;
  console.log(`Connected to database "${mongoose.connection.name}"${DRY_RUN ? ' [DRY RUN — no changes will be made]' : ''}`);

  try {
    // 1. Preflight duplicate check
    const duplicates = await findScopedDuplicates(collection);
    if (duplicates.length > 0) {
      console.error('\nScoped duplicates already exist; resolve them before migrating:');
      duplicates.slice(0, 20).forEach(d => console.error(`  - ${JSON.stringify(d._id)} count=${d.count}`));
      console.error('Aborting without changes.');
      process.exitCode = 2;
      return;
    }
    console.log('Preflight OK: no scoped duplicates found.');

    let indexes = await collection.listIndexes().toArray();

    if (DRY_RUN) {
      const missing = COMPOUND_INDEX_NAMES.filter(name => !indexes.some(idx => idx.name === name));
      if (missing.length > 0) {
        console.log(`Would create indexes: ${missing.join(', ')}`);
      }
      for (const legacyDef of LEGACY_INDEXES) {
        const legacy = findLegacyIndex(indexes, legacyDef);
        if (legacy && legacy.unique) {
          console.log(`Would drop legacy unique index "${legacyDef.name}".`);
        } else {
          console.log(`Legacy index "${legacyDef.name}" is absent or non-unique — nothing to drop.`);
        }
      }
      printIndexSummary('Current indexes:', indexes);
      return;
    }

    // 2. Ensure scoped compound indexes exist (explicit specs; see header note)
    await collection.createIndex(
      { email: 1, companyId: 1, role: 1 },
      { unique: true, partialFilterExpression: { role: 'company_admin' }, name: 'uniq_company_admin_invite' }
    );
    const projectIndexSpec = {
      key: { email: 1, companyId: 1, projectId: 1, role: 1 },
      unique: true,
      partialFilterExpression: { role: { $in: ['project_admin', 'super_manager', 'manager', 'employee'] } },
      name: 'uniq_project_invite'
    };
    const existingProjectIndex = indexes.find(idx => idx.name === projectIndexSpec.name);
    if (existingProjectIndex && JSON.stringify(existingProjectIndex.partialFilterExpression || {}) !== JSON.stringify(projectIndexSpec.partialFilterExpression)) {
      await collection.dropIndex(projectIndexSpec.name);
      console.log(`Dropped outdated "${projectIndexSpec.name}" index to include super_manager.`);
    }
    await collection.createIndex(projectIndexSpec.key, {
      unique: projectIndexSpec.unique,
      partialFilterExpression: projectIndexSpec.partialFilterExpression,
      name: projectIndexSpec.name
    });
    indexes = await collection.listIndexes().toArray();
    const missingAfter = COMPOUND_INDEX_NAMES.filter(name => !indexes.some(idx => idx.name === name));
    if (missingAfter.length > 0) {
      console.error(`\nAborting: expected indexes still missing after createIndexes(): ${missingAfter.join(', ')}`);
      process.exitCode = 3;
      return;
    }
    console.log('Scoped compound indexes present.');

    // 3. Drop legacy unique indexes (guarded + idempotent)
    for (const legacyDef of LEGACY_INDEXES) {
      const legacy = findLegacyIndex(indexes, legacyDef);
      if (legacy && legacy.unique) {
        await collection.dropIndex(legacyDef.name);
        console.log(`Dropped legacy unique index "${legacyDef.name}".`);
      } else if (legacy) {
        console.log(`Index "${legacyDef.name}" exists but is non-unique — skipping drop (already migrated).`);
      } else {
        console.log(`Index "${legacyDef.name}" not present — skipping drop (already migrated).`);
      }
    }

    // 4. Verify final state
    indexes = await collection.listIndexes().toArray();
    const stillLegacyUnique = LEGACY_INDEXES.some(def =>
      indexes.some(idx => idx.name === def.name && isSingleFieldKey(idx, def.field) && idx.unique)
    );
    const compoundsPresent = COMPOUND_INDEX_NAMES.every(name => indexes.some(idx => idx.name === name));
    printIndexSummary('Final indexes:', indexes);
    if (stillLegacyUnique || !compoundsPresent) {
      console.error('\nVerification FAILED.');
      process.exitCode = 4;
      return;
    }
    console.log('\nMigration complete: invite uniqueness is now scoped by company/role/project.');
  } finally {
    await mongoose.disconnect();
  }
}

main().catch(err => {
  console.error('Migration script failed:', err.message);
  process.exitCode = 1;
});
