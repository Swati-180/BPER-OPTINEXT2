/**
 * execute_optinext_tenant_linking.js
 *
 * Atomically links unassigned historical records in production MongoDB Atlas to:
 * - Company: OptiNext Global (OPTINEXT)
 * - Project: Finance & Accounting Operations (FIN_OPS)
 *
 * Strict Safety Invariants:
 * 1. Modifies ONLY 3 collections:
 *    - wdtsubmissions: exactly 326 documents
 *    - processanalyses: exactly 1,885 documents
 *    - auditlogs: exactly 1 audit record
 * 2. Uses strict pre-condition filters to guarantee no existing tenant relationships can be overwritten.
 * 3. Executes within an atomic MongoDB replica set transaction (session.withTransaction).
 * 4. Verifies pre-write snapshot exists and matches live database before applying any writes.
 * 5. Requires explicit CLI flag: --execute
 */

const mongoose = require('mongoose');
const fs = require('fs');
const path = require('path');

const STRICT_UNASSIGNED_FILTER = {
  $and: [
    { $or: [{ companyId: { $exists: false } }, { companyId: null }] },
    { $or: [{ projectId: { $exists: false } }, { projectId: null }] }
  ]
};

async function executeTenantLinking() {
  console.log('================================================================');
  console.log('       OPTINEXT HISTORICAL TENANT LINKING EXECUTION             ');
  console.log('================================================================\n');

  const isExecuteMode = process.argv.includes('--execute');
  if (!isExecuteMode) {
    console.error('❌ SAFETY HALT: Execution flag --execute is missing. Running in read-only audit mode.');
    process.exit(1);
  }

  const envPath = path.join(__dirname, '../.env');
  if (!fs.existsSync(envPath)) {
    console.error('❌ Server .env not found.');
    process.exit(1);
  }

  const env = fs.readFileSync(envPath, 'utf8');
  const uri = env.match(/MONGODB_URI=(.*)/)[1].trim();

  // 1. Verify durable pre-migration snapshot exists and is readable
  const snapshotPath = 'D:/bper_db_backups/optinext_pre_linking_snapshot_2211.json';
  if (!fs.existsSync(snapshotPath)) {
    console.error('❌ Pre-migration snapshot not found at:', snapshotPath);
    process.exit(1);
  }

  const snapshot = JSON.parse(fs.readFileSync(snapshotPath, 'utf8'));
  if (snapshot.summary.totalRecords !== 2211 || snapshot.wdtsubmissions.length !== 326 || snapshot.processanalyses.length !== 1885) {
    console.error('❌ Snapshot integrity mismatch. Halting.');
    process.exit(1);
  }
  console.log('✅ Durable pre-migration snapshot verified: 2,211 records (326 WDT + 1,885 PAM).');

  await mongoose.connect(uri, { useNewUrlParser: true, useUnifiedTopology: true });
  const db = mongoose.connection.db;
  console.log(`Connected to Atlas database: ${db.databaseName}\n`);

  // 2. Resolve target company & project
  const company = await db.collection('companies').findOne({ code: 'OPTINEXT' });
  if (!company) {
    console.error('❌ Company OPTINEXT not found in database.');
    process.exit(1);
  }

  const project = await db.collection('projects').findOne({ companyId: company._id, code: 'FIN_OPS' });
  if (!project) {
    console.error('❌ Project FIN_OPS under company OPTINEXT not found.');
    process.exit(1);
  }

  console.log(`Resolved Target Company: ${company.name} (${company.code}, ID: ${company._id})`);
  console.log(`Resolved Target Project: ${project.name} (${project.code}, ID: ${project._id})\n`);

  // 3. Pre-write count verification
  const wdtEligible = await db.collection('wdtsubmissions').countDocuments(STRICT_UNASSIGNED_FILTER);
  const paEligible = await db.collection('processanalyses').countDocuments(STRICT_UNASSIGNED_FILTER);

  console.log(`Matching Unassigned WDT Submissions: ${wdtEligible} (Expected: 326)`);
  console.log(`Matching Unassigned PAM Records: ${paEligible} (Expected: 1885)`);

  if (wdtEligible !== 326 || paEligible !== 1885) {
    console.error('❌ Eligible document counts do not match exact expected counts. Aborting.');
    process.exit(1);
  }

  // 4. Resolve Actor for AuditLog
  const adminUser = await db.collection('users').findOne({ email: 'admin@bper.com' });
  if (!adminUser) {
    console.error('❌ Actor admin@bper.com not found for audit log.');
    process.exit(1);
  }

  // 5. Execute Atomic Multi-Document Transaction
  console.log('\nBeginning MongoDB Atlas Atomic Transaction...');
  const session = await mongoose.startSession();
  let transactionResult = null;

  try {
    await session.withTransaction(async () => {
      // Step A: Update wdtsubmissions
      const wdtUpdate = await db.collection('wdtsubmissions').updateMany(
        STRICT_UNASSIGNED_FILTER,
        { $set: { companyId: company._id, projectId: project._id } },
        { session }
      );

      if (wdtUpdate.modifiedCount !== 326) {
        throw new Error(`WDT update modified count mismatch: expected 326, got ${wdtUpdate.modifiedCount}`);
      }

      // Step B: Update processanalyses
      const paUpdate = await db.collection('processanalyses').updateMany(
        STRICT_UNASSIGNED_FILTER,
        { $set: { companyId: company._id, projectId: project._id } },
        { session }
      );

      if (paUpdate.modifiedCount !== 1885) {
        throw new Error(`PAM update modified count mismatch: expected 1885, got ${paUpdate.modifiedCount}`);
      }

      // Step C: Insert AuditLog record
      const auditEntry = {
        actor: {
          userId: adminUser._id,
          name: adminUser.name || 'Administrator',
          email: adminUser.email
        },
        action: 'HISTORICAL_TENANT_LINKING',
        targetType: 'TenantMigration',
        targetId: 'OPTINEXT_FIN_OPS',
        description: 'Linked 326 historical WDT submissions and 1,885 PAM records to OptiNext Global / FIN_OPS.',
        metadata: {
          companyId: company._id,
          projectId: project._id,
          wdtModifiedCount: wdtUpdate.modifiedCount,
          pamModifiedCount: paUpdate.modifiedCount,
          snapshotLocation: snapshotPath,
          timestamp: new Date().toISOString()
        },
        createdAt: new Date(),
        updatedAt: new Date()
      };

      await db.collection('auditlogs').insertOne(auditEntry, { session });

      transactionResult = {
        wdtModified: wdtUpdate.modifiedCount,
        paModified: paUpdate.modifiedCount,
        auditInserted: 1
      };
    });

    console.log('✅ Transaction committed successfully!');
    console.log(`   - WDT Submissions updated: ${transactionResult.wdtModified}`);
    console.log(`   - PAM Records updated: ${transactionResult.paModified}`);
    console.log(`   - AuditLog records inserted: ${transactionResult.auditInserted}`);
  } catch (err) {
    console.error('❌ Transaction ABORTED due to error. All changes rolled back automatically.');
    console.error('Error detail:', err.message);
    process.exit(1);
  } finally {
    await session.endSession();
  }

  // 6. Post-write verification
  const wdtRemaining = await db.collection('wdtsubmissions').countDocuments(STRICT_UNASSIGNED_FILTER);
  const paRemaining = await db.collection('processanalyses').countDocuments(STRICT_UNASSIGNED_FILTER);
  const wdtLinked = await db.collection('wdtsubmissions').countDocuments({ companyId: company._id, projectId: project._id });
  const paLinked = await db.collection('processanalyses').countDocuments({ companyId: company._id, projectId: project._id });

  console.log('\n--- POST-MIGRATION STATE VERIFICATION ---');
  console.log(`Remaining unassigned WDT: ${wdtRemaining} (Expected: 0)`);
  console.log(`Remaining unassigned PAM: ${paRemaining} (Expected: 0)`);
  console.log(`Total WDT linked to OptiNext/FIN_OPS: ${wdtLinked} (Expected: 326)`);
  console.log(`Total PAM linked to OptiNext/FIN_OPS: ${paLinked} (Expected: 1885)`);

  if (wdtRemaining === 0 && paRemaining === 0 && wdtLinked === 326 && paLinked === 1885) {
    console.log('\n🎉 ALL TENANT LINKING VERIFICATIONS PASSED 100%!');
  } else {
    console.error('\n❌ Post-write verification failed!');
    process.exit(1);
  }

  await mongoose.disconnect();
}

if (require.main === module) {
  executeTenantLinking().catch(err => {
    console.error('Fatal execution error:', err.message);
    process.exit(1);
  });
}

module.exports = { executeTenantLinking, STRICT_UNASSIGNED_FILTER };
