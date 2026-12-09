const ProjectProcessSelection = require('../models/ProjectProcessSelection');

function normalizeKey(value) {
  return String(value || '').trim().toLowerCase();
}

/**
 * Builds a pure matcher from an approved ProjectProcessSelection document.
 * Returns null if no approved selection items exist (meaning full catalogue).
 */
function buildProcessScopeMatcher(selectionDoc) {
  if (!selectionDoc || selectionDoc.status !== 'approved') return null;
  const items = Array.isArray(selectionDoc.items) ? selectionDoc.items : [];
  if (items.length === 0) return null;

  const majorProcesses = new Set();
  const processPairs = new Set();

  for (const item of items) {
    const mp = normalizeKey(item?.majorProcess);
    const proc = normalizeKey(item?.process);
    if (mp) majorProcesses.add(mp);
    if (mp && proc) processPairs.add(`${mp}:::${proc}`);
  }

  if (processPairs.size === 0 && majorProcesses.size === 0) return null;

  function matchesRow(row) {
    const mp = normalizeKey(row?.majorProcess || row?.tower || row?.function);
    const proc = normalizeKey(row?.process || row?.processName);
    if (mp && proc && processPairs.has(`${mp}:::${proc}`)) {
      return true;
    }
    if (!proc && mp && majorProcesses.has(mp)) {
      return true;
    }
    return false;
  }

  function filterSubmissions(submissions) {
    if (!Array.isArray(submissions)) return [];
    return submissions.map((sub) => {
      const payloadRows = Array.isArray(sub?.payload?.rows) ? sub.payload.rows.filter(matchesRow) : [];
      const activities = Array.isArray(sub?.activities) ? sub.activities.filter(matchesRow) : [];
      return {
        ...sub,
        payload: sub?.payload ? { ...sub.payload, rows: payloadRows } : { rows: payloadRows },
        activities,
      };
    });
  }

  return { items, majorProcesses, processPairs, matchesRow, filterSubmissions };
}

/**
 * Loads the approved ProjectProcessSelection for the current tenant/project.
 * Returns null when no projectId is scoped or no approved selection exists.
 */
async function getApprovedProjectProcessScope(req) {
  const projectId = req?.tenantScope?.projectId;
  if (!projectId) return null;

  const query = { projectId, status: 'approved' };
  if (req?.tenantScope?.companyId) {
    query.companyId = req.tenantScope.companyId;
  }

  const selection = await ProjectProcessSelection.findOne(query)
    .select('status items')
    .lean();

  return buildProcessScopeMatcher(selection);
}

function mergePendingScopeAssessments(finalData, scope, department) {
  if (!scope || !Array.isArray(scope.items)) return finalData;
  const result = [...finalData];
  const represented = new Set(
    result.map((item) => `${normalizeKey(item?.tower)}:::${normalizeKey(item?.subProcessGroup)}`)
  );
  for (const selItem of scope.items) {
    const mp = String(selItem?.majorProcess || '').trim();
    const proc = String(selItem?.process || '').trim();
    if (!mp || !proc) continue;
    const key = `${normalizeKey(mp)}:::${normalizeKey(proc)}`;
    if (represented.has(key)) continue;
    represented.add(key);
    result.push({
      _id: `pending-${mp}-${proc}`,
      process: proc,
      displayProcess: proc,
      subProcessGroup: proc,
      tower: mp,
      department: department && department !== 'All Departments' ? department : 'Selected Scope',
      type: 'core',
      criteria: Array.from({ length: 12 }, () => '-'),
      score: 0,
      consolidated: null,
      assessmentStatus: 'Pending Assessment',
      isPendingAssessment: true,
      fte: 0,
    });
  }
  return result;
}

module.exports = {
  buildProcessScopeMatcher,
  getApprovedProjectProcessScope,
  mergePendingScopeAssessments,
};
