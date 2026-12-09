const ProcessAnalysis = require('../models/ProcessAnalysis');
const WDTSubmission = require('../models/WDTSubmission');
const Taxonomy = require('../models/Taxonomy');
const { getApprovedProjectProcessScope, mergePendingScopeAssessments } = require('../services/projectScopeService');
const {
  getEffectiveStandardMonthlyHours,
  getEffectiveCategoryMap,
  resolveActivityCategory,
  registerReportCacheInvalidator
} = require('../services/assumptionsService');

const VALID_RATINGS = new Set(['L', 'M', 'H']);

function evaluateSixBySixAssessment(criteria = []) {
  const normalized = Array.from({ length: 12 }, (_, idx) => {
    const val = typeof criteria[idx] === 'string' ? criteria[idx].trim().toUpperCase() : '-';
    return VALID_RATINGS.has(val) ? val : '-';
  });

  const performanceScore = normalized.slice(0, 6).filter((val) => val === 'H').length;
  const characteristicScore = normalized.slice(6, 12).filter((val) => val === 'L').length;
  const score = performanceScore + characteristicScore;
  const isComplete = normalized.every((val) => VALID_RATINGS.has(val));

  const sensitivity = normalized[6];
  const criticality = normalized[7];
  const proximity = normalized[9];
  const hasProximityException = proximity === 'H';
  const hasSensitivityCriticalityException = sensitivity === 'H' && criticality === 'H';
  const hasException = hasProximityException || hasSensitivityCriticalityException;

  const consolidated = !isComplete ? null : (!hasException && score >= 7);

  return {
    criteria: normalized,
    score,
    isComplete,
    hasProximityException,
    hasSensitivityCriticalityException,
    hasException,
    consolidated,
  };
}

function computeScore(criteria = []) {
  return evaluateSixBySixAssessment(criteria).score;
}

function normalizeAnalysisRecord(record) {
  const evaluation = evaluateSixBySixAssessment(Array.isArray(record.criteria) ? record.criteria : []);

  return {
    ...record,
    criteria: evaluation.criteria,
    score: evaluation.score,
    isComplete: evaluation.isComplete,
    hasException: evaluation.hasException,
    consolidated: evaluation.consolidated,
  };
}

function isMockStandardOperatingProcedure(processName = '') {
  return /^Standard Operating Procedure\s+\d+$/i.test(String(processName).trim());
}

// --- 60-second In-Memory Cache with In-Flight Coalescing & Scope Isolation ---
const sixBySixCache = new Map();
const CACHE_TTL_MS = 60 * 1000; // 60 seconds TTL

function invalidateSixBySixCache() {
  sixBySixCache.clear();
}

function normalizeCacheKey(dept, tenantScope = {}) {
  const deptKey = !dept || dept === 'All Departments' ? '__ALL__' : String(dept).trim();
  const companyKey = tenantScope.companyId ? String(tenantScope.companyId) : 'default';
  const projectKey = tenantScope.projectId ? String(tenantScope.projectId) : 'default';
  return `${companyKey}::${projectKey}::${deptKey}`;
}

async function computeSixBySixData(department, tenantScope = {}) {
  const [standardMonthlyHours, categoryMap, scope] = await Promise.all([
    getEffectiveStandardMonthlyHours(),
    getEffectiveCategoryMap(),
    getApprovedProjectProcessScope({ tenantScope })
  ]);
  // 1. Sync new processes from WDT submissions
  const { SYSTEM_TEST_ACCOUNT_IDS } = require('../utils/gradeStandardizer');
  const VALID_DEPARTMENTS = ['Finance & Accounting', 'HR', 'Logistics', 'SCM'];
  let matchStage = {
    'employee.employeeId': { $nin: SYSTEM_TEST_ACCOUNT_IDS },
  };
  if (tenantScope.companyId) {
    matchStage.companyId = tenantScope.companyId;
  }
  if (tenantScope.projectId) {
    matchStage.projectId = tenantScope.projectId;
  }
  if (department && department !== 'All Departments') {
     matchStage['employee.department'] = department;
  } else {
     matchStage['employee.department'] = { $in: VALID_DEPARTMENTS };
  }
  
  // High-performance aggregation: $project needed fields before $unwind to avoid duplicating large document structures
  const aggregatedProcesses = await WDTSubmission.aggregate([
     { $match: matchStage },
     {
       $project: {
         status: 1,
         'employee.department': 1,
         'payload.rows.majorProcess': 1,
         'payload.rows.subProcess': 1,
         'payload.rows.activityCategory': 1,
         'payload.rows.timeTakenHoursPerMonth': 1
       }
     },
     { $unwind: '$payload.rows' },
     { 
       $group: {
         _id: { 
           process: '$payload.rows.subProcess',
           department: '$employee.department',
           majorProcess: '$payload.rows.majorProcess',
           type: '$payload.rows.activityCategory'
         },
         totalHours: { 
           $sum: { 
             $cond: [
               { $eq: ['$status', 'Approved'] }, 
               { $convert: { input: '$payload.rows.timeTakenHoursPerMonth', to: 'double', onError: 0, onNull: 0 } }, 
               0
             ] 
           } 
         }
       }
     }
  ]);
  
  // 2. Synchronize newly aggregated processes into ProcessAnalysis using batching (O(1) lookups)
  const existingProcessQuery = {
    department: matchStage['employee.department']
  };
  if (tenantScope.companyId) existingProcessQuery.companyId = tenantScope.companyId;
  if (tenantScope.projectId) existingProcessQuery.projectId = tenantScope.projectId;

  const existingProcesses = await ProcessAnalysis.find(existingProcessQuery).select('process').lean();
  
  const existingProcessSet = new Set(existingProcesses.map(p => p.process));
  const newProcessDocs = [];

  for (const item of aggregatedProcesses) {
    const processName = item._id?.process;
    const deptName = item._id?.department || 'Finance & Accounting';

    if (!processName || !processName.trim()) continue;
    if (isMockStandardOperatingProcedure(processName)) continue;

    if (!existingProcessSet.has(processName)) {
      const effectiveType = resolveActivityCategory(item._id?.majorProcess, item._id?.type, categoryMap);
      newProcessDocs.push({
        companyId: tenantScope.companyId || null,
        projectId: tenantScope.projectId || null,
        process: processName,
        department: deptName,
        type: effectiveType || 'core',
        criteria: Array.from({ length: 12 }, () => '-'),
        score: 0,
        consolidated: null
      });
      existingProcessSet.add(processName);
    }
  }

  if (newProcessDocs.length > 0) {
    console.log(`[6x6 Report] Inserting ${newProcessDocs.length} new processes into ProcessAnalysis via insertMany...`);
    await ProcessAnalysis.insertMany(newProcessDocs, { ordered: false }).catch(err => {
      // Ignore duplicate key races if any
      if (err.code !== 11000) console.warn('[6x6 Report] insertMany warning:', err.message);
    });
  }

  // 3. Query with strict matching
  let query = {};
  if (tenantScope.companyId) query.companyId = tenantScope.companyId;
  if (tenantScope.projectId) query.projectId = tenantScope.projectId;

  if (department && department !== 'All Departments') {
     query.department = department;
  } else {
     // Return all authoritative departments
     query.department = { $in: VALID_DEPARTMENTS };
  }

  const data = await ProcessAnalysis.find(query).sort({ department: 1, type: 1 }).lean();
  const taxonomyData = await Taxonomy.find({}).lean();

  // Build O(1) index for Taxonomy lookup
  const subProcessToTax = new Map();
  const processToTax = new Map();
  const majorToTax = new Map();

  for (const t of taxonomyData) {
    if (Array.isArray(t.subProcesses)) {
      for (const sp of t.subProcesses) {
        if (!subProcessToTax.has(sp) || t.department === query.department) {
          subProcessToTax.set(sp, t);
        }
      }
    }
    if (!processToTax.has(t.process) || t.department === query.department) {
      processToTax.set(t.process, t);
    }
    if (!majorToTax.has(t.majorProcess) || t.department === query.department) {
      majorToTax.set(t.majorProcess, t);
    }
  }

  // Map aggregated processes for FTE lookup
  const fteLookup = {};
  aggregatedProcesses.forEach(item => {
    const key = `${item._id.department || 'General'}::${item._id.process}`;
    fteLookup[key] = (item.totalHours || 0) / standardMonthlyHours;
  });

  const enrichedData = data.map(record => {
    const normalized = normalizeAnalysisRecord(record);
    
    // O(1) taxonomy resolution
    const tax = subProcessToTax.get(normalized.process) ||
                processToTax.get(normalized.process) ||
                majorToTax.get(normalized.process);

    const key = `${normalized.department}::${normalized.process}`;
    const fte = fteLookup[key] || 0;

    let subProcessGroup = tax && tax.process ? tax.process : 'Unknown';
    if (subProcessGroup.startsWith('Payroll - ')) {
      subProcessGroup = subProcessGroup.replace('Payroll - ', '');
    }

    // Compute display activity name: strip subProcessGroup if process starts with it
    let displayProcess = normalized.process;
    const subPrefix = `${subProcessGroup} - `;
    if (displayProcess.startsWith(subPrefix)) {
      displayProcess = displayProcess.replace(subPrefix, '');
    }

    // 6x6 Scoring & Consolidation status resolution
    const isAllPending = !Array.isArray(normalized.criteria) || normalized.criteria.length === 0 || normalized.criteria.every(c => c === '-');
    const assessmentStatus = isAllPending ? 'Pending Assessment' : (normalized.consolidated ? 'Consolidatable' : 'Retained');

    return {
      ...normalized,
      assessmentStatus,
      isPendingAssessment: isAllPending,
      tower: tax ? tax.majorProcess : 'Unknown',
      subProcessGroup,
      displayProcess,
      fte: Number(fte.toFixed(2))
    };
  });

  const scopedData = scope
    ? enrichedData.filter((item) =>
        scope.matchesRow({ majorProcess: item.tower, process: item.subProcessGroup })
      )
    : enrichedData;

  const finalData = mergePendingScopeAssessments(scopedData, scope, department);

  console.log(`[6x6 Report] Successfully enriched and computed ${finalData.length} records.`);
  return finalData;
}

const getSixBySixData = async (req, res) => {
  try {
    const { department } = req.query;
    const cacheKey = normalizeCacheKey(department, req.tenantScope || {});
    const now = Date.now();

    const cached = sixBySixCache.get(cacheKey);
    if (cached && cached.expiresAt > now && cached.data) {
      return res.json(cached.data);
    }

    // Coalesce in-flight promises so concurrent requests share a single execution
    if (cached && cached.inFlightPromise) {
      const data = await cached.inFlightPromise;
      return res.json(data);
    }

    const inFlightPromise = computeSixBySixData(department, req.tenantScope || {})
      .then((data) => {
        sixBySixCache.set(cacheKey, {
          data,
          expiresAt: Date.now() + CACHE_TTL_MS,
          inFlightPromise: null
        });
        return data;
      })
      .catch((err) => {
        // Clear failed in-flight request so future calls can retry
        sixBySixCache.delete(cacheKey);
        throw err;
      });

    sixBySixCache.set(cacheKey, {
      data: null,
      expiresAt: 0,
      inFlightPromise
    });

    const data = await inFlightPromise;
    res.json(data);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

const createProcessRecord = async (req, res) => {
  try {
    const payload = normalizeAnalysisRecord(req.body);
    const record = await ProcessAnalysis.create(payload);
    invalidateSixBySixCache();
    res.status(201).json(normalizeAnalysisRecord(record.toObject()));
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

const bulkUpdateProcessRecords = async (req, res) => {
  try {
    const { rows } = req.body;
    if (!Array.isArray(rows)) return res.status(400).json({ message: 'rows must be an array' });

    const ALLOWED_INPUT = new Set(['L', 'M', 'H', '-']);
    const actorId = String(req.user?.userId || req.user?.id || '');
    const results = [];
    for (const row of rows) {
      const incoming = Array.isArray(row.criteria) ? row.criteria : [];
      for (const val of incoming) {
        const normalized = typeof val === 'string' ? val.trim().toUpperCase() : '-';
        if (!ALLOWED_INPUT.has(normalized)) {
          return res.status(400).json({ message: `Invalid parameter rating "${val}". Allowed values: L, M, H, -.` });
        }
      }
      const record = await ProcessAnalysis.findById(row._id);
      if (record) {
        const evaluation = evaluateSixBySixAssessment(incoming);
        record.criteria = evaluation.criteria;
        record.score = evaluation.score;
        record.consolidated = evaluation.consolidated;
        record.updatedBy = actorId || undefined;
        record.updatedAt = new Date();
        await record.save();
        results.push(normalizeAnalysisRecord(record.toObject()));
      }
    }
    
    invalidateSixBySixCache();
    res.json(results);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

const exportSixBySixMatrix = async (req, res) => {
  try {
    const ExcelJS = require('exceljs');
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('6x6 Matrix', {
      views: [{ state: 'frozen', xSplit: 0, ySplit: 1, topLeftCell: 'A2', activePane: 'bottomLeft' }],
    });

    const columns = [
      { header: 'Major Process', key: 'Major Process', width: 22 },
      { header: 'Process', key: 'Process', width: 28 },
      { header: 'Sub Process', key: 'Sub Process', width: 32 },
      { header: 'Multiple Locations / BUs', key: 'Multiple Locations / BUs', width: 22 },
      { header: 'Routine', key: 'Routine', width: 14 },
      { header: 'Volumes', key: 'Volumes', width: 14 },
      { header: 'Manpower', key: 'Manpower', width: 14 },
      { header: 'SOPs', key: 'SOPs', width: 14 },
      { header: 'ERP / Technology', key: 'ERP / Technology', width: 18 },
      { header: 'Sensitivity', key: 'Sensitivity', width: 14 },
      { header: 'Criticality', key: 'Criticality', width: 14 },
      { header: 'Controls', key: 'Controls', width: 14 },
      { header: 'Proximity', key: 'Proximity', width: 14 },
      { header: 'Regulatory', key: 'Regulatory', width: 14 },
      { header: 'Skill', key: 'Skill', width: 14 },
      { header: 'Score', key: 'Score', width: 14 },
      { header: 'Cons Y/N', key: 'Cons Y/N', width: 14 },
    ];
    ws.columns = columns;

    const headerRow = ws.getRow(1);
    headerRow.height = 28;
    headerRow.eachCell((cell) => {
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F1F3D' } };
      cell.alignment = { wrapText: true, vertical: 'middle', horizontal: 'center' };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      };
    });

    for (const r of rows) {
      const added = ws.addRow(r);
      added.eachCell((cell) => {
        cell.alignment = { wrapText: true, vertical: 'middle' };
        cell.border = {
          top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        };
      });
    }

    if (rows.length > 0) {
      ws.autoFilter = { from: 'A1', to: `Q${rows.length + 1}` };
    }

    const buffer = await wb.xlsx.writeBuffer();
    const dateStr = new Date().toISOString().split('T')[0];
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="6x6-Matrix-${dateStr}.xlsx"`);
    return res.send(Buffer.from(buffer));
  } catch (err) {
    return res.status(500).json({ message: err.message });
  }
};

registerReportCacheInvalidator(invalidateSixBySixCache);

module.exports = {
  getSixBySixData,
  createProcessRecord,
  bulkUpdateProcessRecords,
  exportSixBySixMatrix,
  invalidateSixBySixCache,
  evaluateSixBySixAssessment,
  normalizeAnalysisRecord,
};
