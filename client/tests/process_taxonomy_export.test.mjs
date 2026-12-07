import assert from 'node:assert/strict';
import { buildProcessTaxonomyExportRows } from '../src/utils/processTaxonomyExport.ts';

// 1. Tree view with populated taxonomy (multiple towers, processes, activities)
const treeRows = buildProcessTaxonomyExportRows({
  viewMode: 'tree',
  department: 'Finance & Accounting',
  filteredFlatData: [],
  treeData: {
    towers: {
      t1: {
        data: { name: 'Order to Cash (O2C)', department: 'Finance & Accounting' },
        processes: {
          p1: {
            data: { name: 'Billing & Invoicing' },
            activities: [
              { name: 'Generate Customer Invoice', category: 'Core' },
              { name: 'Resolve Billing Dispute', category: 'Non-Core' },
            ],
          },
        },
      },
      t2: {
        data: { name: 'Record to Report (R2R)' },
        processes: {
          p2: {
            data: { name: 'General Ledger' },
            activities: [{ name: 'Post Journal Entry', category: 'Core' }],
          },
        },
      },
    },
  },
});

// 2 towers + 2 processes + 3 activities = 7 rows (no records dropped)
assert.equal(treeRows.length, 7);
assert.deepEqual(treeRows[0], {
  'Process Name': 'Order to Cash (O2C)',
  Tower: 'Order to Cash (O2C)',
  Department: 'Finance & Accounting',
  Category: '-',
  Level: 'Major Process',
});
assert.deepEqual(treeRows[1], {
  'Process Name': 'Billing & Invoicing',
  Tower: 'Order to Cash (O2C)',
  Department: 'Finance & Accounting',
  Category: '-',
  Level: 'Process',
});
assert.deepEqual(treeRows[2], {
  'Process Name': 'Generate Customer Invoice',
  Tower: 'Order to Cash (O2C)',
  Department: 'Finance & Accounting',
  Category: 'Core',
  Level: 'Sub-Process',
});
assert.equal(treeRows[4].Department, 'Finance & Accounting'); // falls back to selected department

// 2. List view with populated taxonomy
const listRows = buildProcessTaxonomyExportRows({
  viewMode: 'list',
  department: 'All',
  filteredFlatData: [
    {
      name: 'Procure to Pay (P2P)',
      tower: 'Procure to Pay (P2P)',
      department: 'Finance & Accounting',
      category: '-',
      level: 'Major Process',
    },
    {
      name: 'Invoice Matching',
      tower: 'Procure to Pay (P2P)',
      department: 'Finance & Accounting',
      category: 'Core',
      level: 'Sub-Process',
    },
  ],
  treeData: { towers: {} },
});

assert.equal(listRows.length, 2);
assert.equal(listRows[0].Tower, 'Procure to Pay (P2P)');
assert.equal(listRows[1]['Process Name'], 'Invoice Matching');
assert.equal(listRows[1].Level, 'Sub-Process');

// 3. Empty taxonomy (both views)
assert.deepEqual(
  buildProcessTaxonomyExportRows({
    viewMode: 'tree',
    department: 'All',
    filteredFlatData: [],
    treeData: { towers: {} },
  }),
  []
);
assert.deepEqual(
  buildProcessTaxonomyExportRows({
    viewMode: 'list',
    department: 'All',
    filteredFlatData: [],
    treeData: { towers: {} },
  }),
  []
);

console.log('PASS: Process Taxonomy export data preparation tests passed (tree, list, empty, no dropped records).');
