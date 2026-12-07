export interface ProcessTaxonomyExportRow {
  'Process Name': string;
  Tower: string;
  Department: string;
  Category: string;
  Level: string;
}

export interface ProcessTaxonomyExportInput {
  viewMode: 'tree' | 'list';
  department: string;
  filteredFlatData?: Array<{
    name: string;
    tower?: string;
    towerName?: string;
    department?: string;
    category?: string;
    level?: string;
  }>;
  treeData?: {
    towers?: Record<
      string,
      {
        data?: { name?: string; department?: string };
        processes?: Record<
          string,
          {
            data?: { name?: string };
            activities?: Array<{ name: string; category?: string }>;
          }
        >;
      }
    >;
  };
}

/**
 * Builds flat export rows for Process Taxonomy from either List view or Tree view.
 */
export function buildProcessTaxonomyExportRows({
  viewMode,
  department,
  filteredFlatData = [],
  treeData = { towers: {} },
}: ProcessTaxonomyExportInput): ProcessTaxonomyExportRow[] {
  if (viewMode === 'list' && filteredFlatData.length > 0) {
    return filteredFlatData.map((item) => ({
      'Process Name': item.name,
      Tower: item.tower || item.towerName || '-',
      Department: item.department || 'All',
      Category: item.category || 'Core',
      Level: item.level || 'L2',
    }));
  }

  const rows: ProcessTaxonomyExportRow[] = [];
  Object.values(treeData.towers || {}).forEach((towerNode) => {
    const towerName = towerNode.data?.name || '-';
    const towerDept = towerNode.data?.department || department || 'All';
    rows.push({
      'Process Name': towerName,
      Tower: towerName,
      Department: towerDept,
      Category: '-',
      Level: 'Major Process',
    });

    Object.values(towerNode.processes || {}).forEach((procNode) => {
      const procName = procNode.data?.name || '-';
      rows.push({
        'Process Name': procName,
        Tower: towerName,
        Department: towerDept,
        Category: '-',
        Level: 'Process',
      });

      (procNode.activities || []).forEach((act) => {
        rows.push({
          'Process Name': act.name,
          Tower: towerName,
          Department: towerDept,
          Category: act.category || 'Core',
          Level: 'Sub-Process',
        });
      });
    });
  });

  return rows;
}
