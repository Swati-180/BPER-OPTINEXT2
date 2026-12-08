const test = require('node:test');
const assert = require('node:assert');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const Taxonomy = require('../models/Taxonomy');
const AuditLog = require('../models/AuditLog');
const { bulkUploadTaxonomy } = require('../controllers/taxonomyController');

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(c) {
      this.statusCode = c;
      return this;
    },
    json(d) {
      this.body = d;
      return this;
    },
  };
}

test('bulkUploadTaxonomy enforces role, validates rows, deduplicates idempotently, and logs audit', async () => {
  const mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());

  try {
    const adminId = new mongoose.Types.ObjectId();

    // 1. Employee role rejected with 403
    const empRes = mockRes();
    await bulkUploadTaxonomy({
      user: { userId: adminId, role: 'employee' },
      body: { rows: [{ majorProcess: 'R2R', process: 'Close', subProcess: 'GL' }] },
    }, empRes);
    assert.strictEqual(empRes.statusCode, 403);

    // 2. First upload: 1 invalid row, 1 duplicate row, 2 valid unique sub-processes
    const res1 = mockRes();
    await bulkUploadTaxonomy({
      user: { userId: adminId, role: 'admin', name: 'Admin', email: 'admin@bper.com' },
      body: {
        fileName: 'taxonomy_v1.xlsx',
        rows: [
          { majorProcess: 'Record to Report', process: 'Book Closing', subProcess: 'GL Reconciliation', department: 'Finance & Accounting', tags: 'SAP, Excel' },
          { majorProcess: '  record to   report ', process: 'book closing', subProcess: 'gl reconciliation' },
          { majorProcess: 'Record to Report', process: 'Book Closing', subProcess: 'Accruals' },
          { majorProcess: 'Record to Report', process: '', subProcess: 'Missing Process' },
        ],
      },
    }, res1);
    assert.strictEqual(res1.statusCode, 200);
    assert.strictEqual(res1.body.success, true);
    assert.strictEqual(res1.body.summary.createdProcesses, 1);
    assert.strictEqual(res1.body.summary.addedSubProcesses, 2);
    assert.strictEqual(res1.body.summary.skippedDuplicates, 1);
    assert.strictEqual(res1.body.summary.errorCount, 1);
    assert.strictEqual(res1.body.rowErrors[0].row, 4);

    // 3. Re-uploading same rows is idempotent (0 new processes, 0 new sub-processes)
    const res2 = mockRes();
    await bulkUploadTaxonomy({
      user: { userId: adminId, role: 'manager', name: 'Mgr', email: 'mgr@bper.com' },
      body: {
        fileName: 'taxonomy_v1.xlsx',
        rows: [
          { majorProcess: 'Record to Report', process: 'Book Closing', subProcess: 'GL Reconciliation' },
          { majorProcess: 'Record to Report', process: 'Book Closing', subProcess: 'Accruals' },
        ],
      },
    }, res2);
    assert.strictEqual(res2.statusCode, 200);
    assert.strictEqual(res2.body.summary.createdProcesses, 0);
    assert.strictEqual(res2.body.summary.updatedProcesses, 0);
    assert.strictEqual(res2.body.summary.addedSubProcesses, 0);
    assert.strictEqual(await Taxonomy.countDocuments({}), 1);

    // 4. AuditLog recorded
    const logs = await AuditLog.find({ action: 'BULK_UPLOAD_TAXONOMY' }).lean();
    assert.strictEqual(logs.length, 2);
  } finally {
    await mongoose.disconnect();
    await mongod.stop();
  }
});
