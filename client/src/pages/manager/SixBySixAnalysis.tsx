import { useMemo, useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { apiFetch, exportToExcelClient } from '../../lib/api';
import { Download, ChevronLeft, ChevronRight, AlertCircle, RefreshCw, Maximize2, Minimize2 } from 'lucide-react';
import { SkeletonBlock } from '../../components/PortalSkeletons';
import { UniversalDownloadButton } from '../../components/common/UniversalDownloadButton';

type Department = 'Finance & Accounting' | 'HR' | 'Logistics' | 'SCM';
type CriteriaValue = 'H' | 'M' | 'L' | '-';
type AnalysisTab = 'overview' | 'matrix' | 'distribution';

type ProcessRow = {
	_id?: string;
	process: string;
	tower?: string;
	department: Department;
	type: string;
	criteria: CriteriaValue[] | string[];
	score: number;
	consolidated: boolean | null;
	fte?: number;
	subProcessGroup?: string;
	displayProcess?: string;
};

const ACTIVITY_TYPES = ['All', 'Analytics', 'Transactional', 'Reporting', 'Functional'] as const;

function normalizeCriteria(input: unknown): CriteriaValue[] {
	const allowed: CriteriaValue[] = ['H', 'M', 'L'];
	const parsed = Array.isArray(input)
		? input
		: typeof input === 'string'
			? input.split(',')
			: [];

	const values = parsed
		.slice(0, 12)
		.map((value) => {
			const next = String(value || '').trim().toUpperCase();
			return allowed.includes(next as CriteriaValue) ? (next as CriteriaValue) : '-';
		});

	while (values.length < 12) values.push('-');
	return values as CriteriaValue[];
}

function computeScore(criteria: CriteriaValue[]) {
	const performanceScore = criteria.slice(0, 6).filter((value) => value === 'H').length;
	const characteristicScore = criteria.slice(6, 12).filter((value) => value === 'L').length;
	return performanceScore + characteristicScore;
}

function normalizeRow(raw: any): ProcessRow {
	const criteria = normalizeCriteria(raw?.criteria);
	const score = Number.isFinite(Number(raw?.score)) ? Number(raw.score) : computeScore(criteria);
	const isAllPending = criteria.every((c) => c === '-');

	let consolidated: boolean | null = null;
	if (isAllPending) {
		consolidated = null;
	} else if (typeof raw?.consolidated === 'boolean') {
		consolidated = raw.consolidated;
	} else {
		const proximity = criteria[9];
		const sensitivity = criteria[6];
		const criticality = criteria[7];
		const hasException = proximity === 'H' || (sensitivity === 'H' && criticality === 'H');
		consolidated = hasException ? false : score >= 7;
	}

	return {
		_id: raw?._id,
		process: String(raw?.process || 'Unnamed Process'),
		tower: raw?.tower ? String(raw.tower) : 'Unknown',
		department: (String(raw?.department || 'HR') as Department),
		type: String(raw?.type || 'general'),
		criteria,
		score,
		consolidated,
		fte: typeof raw?.fte === 'number' ? raw.fte : 0,
		subProcessGroup: raw?.subProcessGroup,
		displayProcess: raw?.displayProcess || String(raw?.process || 'Unnamed Process'),
	};
}

const PERFORMANCE_LABELS: Record<string, string> = {
  'ML': 'Multiple Locations',
  'R': 'Routine',
  'V': 'Volumes',
  'M': 'Manpower',
  'S': 'SOPs',
  'E': 'ERP/Tech'
};

const CHARACTERISTIC_LABELS: Record<string, string> = {
  'S': 'Sensitivity',
  'Cr': 'Criticality',
  'Co': 'Controls',
  'P': 'Proximity',
  'R': 'Regulatory',
  'Sk': 'Skill'
};



const SCORE_BUCKETS = [
	{ label: '0-4', min: 0, max: 4 },
	{ label: '5-6', min: 5, max: 6 },
	{ label: '7-8', min: 7, max: 8 },
	{ label: '9-10', min: 9, max: 10 },
	{ label: '11-12', min: 11, max: 12 },
];

export default function SixBySixAnalysisPage() {
	const donutChartRef = useRef<HTMLElement>(null);
	const taxonomyTableRef = useRef<HTMLDivElement>(null);
	const matrixViewRef = useRef<HTMLDivElement>(null);
	const [activeTab, setActiveTab] = useState<AnalysisTab>('overview');
	const [departmentFilter, setDepartmentFilter] = useState<'All Departments' | Department>('All Departments');
	const [towerFilter, setTowerFilter] = useState<string>('All');
	const [processFilter, setProcessFilter] = useState<string>('All');
	const [typeFilter, setTypeFilter] = useState<string>('All');
	const [scoreRangeFilter, setScoreRangeFilter] = useState<'All' | '0-4' | '5-6' | '7-8' | '9-12'>('All');
	const [consolidationFilter, setConsolidationFilter] = useState<'All' | 'consolidate' | 'not' | 'pending'>('All');
	const [currentPage, setCurrentPage] = useState<number>(1);
	const [pageSize, setPageSize] = useState<number>(50);
	const [processData, setProcessData] = useState<ProcessRow[]>([]);
	const [draftRows, setDraftRows] = useState<ProcessRow[]>([]);
	const [isLoading, setIsLoading] = useState(true);
	const [isSaving, setIsSaving] = useState(false);
	const [fetchError, setFetchError] = useState<string | null>(null);

	const fetchData = async () => {
		setIsLoading(true);
		setFetchError(null);
		try {
			const response = await apiFetch(`/analysis/six-by-six?department=${encodeURIComponent(departmentFilter)}`);
			const data = await response.json().catch(() => null);
			if (response.ok) {
				if (!Array.isArray(data)) {
					setFetchError('Invalid response received from 6x6 analysis service.');
					return;
				}
				const safeRows = data.map(normalizeRow);
				setProcessData(safeRows);
				setDraftRows(safeRows);
			} else {
				setFetchError(data?.message || `Failed to load 6x6 data (${response.status})`);
			}
		} catch (error: any) {
			console.error('Failed to fetch 6x6 data:', error);
			setFetchError(error?.message || 'Network error while loading 6x6 analysis data.');
		} finally {
			setIsLoading(false);
		}
	};

	useEffect(() => {
		fetchData();
	}, [departmentFilter]);

	const departments = useMemo(() => ['All Departments', 'Finance & Accounting', 'HR', 'Logistics', 'SCM'] as const, []);

	const uniqueTowers = useMemo(() => {
		const towers = new Set<string>();
		draftRows.forEach(r => { if (r.tower && r.tower !== 'Unknown') towers.add(r.tower); });
		return ['All', ...Array.from(towers).sort()];
	}, [draftRows]);

	const uniqueProcesses = useMemo(() => {
		let relevantRows = draftRows;
		if (towerFilter !== 'All') {
			relevantRows = relevantRows.filter(r => r.tower === towerFilter);
		}
		const processes = new Set<string>();
		relevantRows.forEach(r => processes.add(r.process));
		return ['All', ...Array.from(processes).sort()];
	}, [draftRows, towerFilter]);

	useEffect(() => {
		setProcessFilter('All');
	}, [towerFilter, departmentFilter]);

	useEffect(() => {
		setTowerFilter('All');
	}, [departmentFilter]);

	// Reset to page 1 whenever any filter changes
	useEffect(() => {
		setCurrentPage(1);
	}, [departmentFilter, towerFilter, processFilter, typeFilter, scoreRangeFilter, consolidationFilter]);

	const [matrixSearch, setMatrixSearch] = useState('');
	const [sortConfig, setSortConfig] = useState<{ key: string; dir: 'asc' | 'desc' } | null>(null);
	const [isMatrixFullscreen, setIsMatrixFullscreen] = useState(false);

	useEffect(() => {
		if (!isMatrixFullscreen) return;
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === 'Escape') setIsMatrixFullscreen(false);
		};
		window.addEventListener('keydown', onKeyDown);
		return () => window.removeEventListener('keydown', onKeyDown);
	}, [isMatrixFullscreen]);

	const toggleSort = (key: string) => {
		setSortConfig((prev) => {
			if (!prev || prev.key !== key) return { key, dir: 'asc' };
			if (prev.dir === 'asc') return { key, dir: 'desc' };
			return null;
		});
		setCurrentPage(1);
	};

	const filteredRows = useMemo(() => {
		let rows = draftRows;
		if (towerFilter !== 'All') rows = rows.filter(r => r.tower === towerFilter);
		if (processFilter !== 'All') rows = rows.filter(r => r.process === processFilter);
		if (typeFilter !== 'All') rows = rows.filter(r => r.type.toLowerCase() === typeFilter.toLowerCase());
		if (scoreRangeFilter !== 'All') {
			const [min, max] = scoreRangeFilter.split('-').map(Number);
			rows = rows.filter(r => r.score >= min && r.score <= max);
		}
		if (consolidationFilter === 'consolidate') rows = rows.filter(r => r.consolidated === true);
		if (consolidationFilter === 'not') rows = rows.filter(r => r.consolidated === false);
		if (consolidationFilter === 'pending') rows = rows.filter(r => r.consolidated === null);
		return rows;
	}, [draftRows, towerFilter, processFilter, typeFilter, scoreRangeFilter, consolidationFilter]);

	const matrixRows = useMemo(() => {
		let rows = filteredRows;
		const q = matrixSearch.trim().toLowerCase();
		if (q) {
			rows = rows.filter((r) =>
				(r.displayProcess || '').toLowerCase().includes(q) ||
				(r.process || '').toLowerCase().includes(q) ||
				(r.subProcessGroup || '').toLowerCase().includes(q) ||
				(r.department || '').toLowerCase().includes(q) ||
				(r.tower || '').toLowerCase().includes(q)
			);
		}
		if (sortConfig) {
			const { key, dir } = sortConfig;
			const mul = dir === 'asc' ? 1 : -1;
			const ratingRank = (v: unknown) => (v === 'H' ? 3 : v === 'M' ? 2 : v === 'L' ? 1 : 0);
			rows = [...rows].sort((a, b) => {
				if (key === 'process') return mul * (a.displayProcess || '').localeCompare(b.displayProcess || '');
				if (key === 'subProcess') return mul * (a.subProcessGroup || '').localeCompare(b.subProcessGroup || '');
				if (key === 'score') return mul * ((a.score ?? -1) - (b.score ?? -1));
				if (key === 'fte') return mul * ((Number((a as any).fte) || 0) - (Number((b as any).fte) || 0));
				if (key === 'cons') {
					const rank = (c: boolean | null) => (c === true ? 2 : c === false ? 1 : 0);
					return mul * (rank(a.consolidated) - rank(b.consolidated));
				}
				if (key.startsWith('crit-')) {
					const idx = Number(key.slice(5));
					return mul * (ratingRank(a.criteria?.[idx]) - ratingRank(b.criteria?.[idx]));
				}
				return 0;
			});
		}
		return rows;
	}, [filteredRows, matrixSearch, sortConfig]);

	// Pagination calculations for 6x6 Matrix tab
	const totalFilteredRows = matrixRows.length;
	const totalPages = Math.max(1, Math.ceil(totalFilteredRows / pageSize));

	// Prevent empty pages if filter reduces row count below current page
	useEffect(() => {
		if (currentPage > totalPages) {
			setCurrentPage(totalPages);
		}
	}, [currentPage, totalPages]);

	const paginatedRows = useMemo(() => {
		const startIdx = (currentPage - 1) * pageSize;
		return matrixRows.slice(startIdx, startIdx + pageSize);
	}, [matrixRows, currentPage, pageSize]);

	const handleCriteriaToggle = (processId: string, colIndex: number) => {
		if (isSaving) return;
		setDraftRows(prev => prev.map(row => {
			if ((row._id || row.process) !== processId) return row;
			const currentVal = row.criteria[colIndex];
			const nextVal = currentVal === '-' ? 'H' : currentVal === 'H' ? 'M' : currentVal === 'M' ? 'L' : '-';
			const newCriteria = [...row.criteria];
			newCriteria[colIndex] = nextVal as CriteriaValue;
			
			// PRD Algorithm: +1 for H in Performance (idx 0-5), +1 for L in Characteristics (idx 6-11)
			const performanceScore = newCriteria.slice(0, 6).filter(v => v === 'H').length;
			const characteristicScore = newCriteria.slice(6, 12).filter(v => v === 'L').length;
			const newScore = performanceScore + characteristicScore;
			
			const isAllPending = newCriteria.every(v => v === '-');
			let newConsolidated: boolean | null = null;
			if (isAllPending) {
				newConsolidated = null;
			} else {
				const proximity = newCriteria[9];
				const sensitivity = newCriteria[6];
				const criticality = newCriteria[7];
				const hasException = proximity === 'H' || (sensitivity === 'H' && criticality === 'H');
				newConsolidated = hasException ? false : (newScore >= 7);
			}
			
			return { 
				...row, 
				criteria: newCriteria, 
				score: newScore, 
				consolidated: newConsolidated 
			};
		}));
	};

	const [saveFeedback, setSaveFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

	const saveChanges = async () => {
		if (isSaving) return;
		const changedRows = draftRows.filter((draft) => {
			const orig = processData.find((p) => (p._id || p.process) === (draft._id || draft.process));
			if (!orig) return true;
			return JSON.stringify(orig.criteria) !== JSON.stringify(draft.criteria);
		});
		if (changedRows.length === 0) {
			setSaveFeedback({ type: 'success', message: 'No unsaved changes to save.' });
			return;
		}
		setIsSaving(true);
		setSaveFeedback(null);
		try {
			const response = await apiFetch('/analysis/six-by-six', {
				method: 'PUT',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ rows: changedRows })
			});
			if (response.ok) {
				await response.json().catch(() => null);
				setProcessData(draftRows);
				setSaveFeedback({ type: 'success', message: 'Matrix changes saved successfully' });
				setTimeout(() => setSaveFeedback(null), 4000);
			} else {
				const errData = await response.json().catch(() => null);
				setSaveFeedback({ type: 'error', message: errData?.message || `Save failed (${response.status}).` });
			}
		} catch (error: any) {
			console.error('Failed to save scores:', error);
			setSaveFeedback({ type: 'error', message: error?.message || 'Network error while saving.' });
		} finally {
			setIsSaving(false);
		}
	};

	const departmentStats = useMemo(() => {
		const map = new Map<Department, { consolidated: number; notConsolidated: number; pending: number }>();

		filteredRows.forEach((item) => {
			const existing = map.get(item.department) ?? { consolidated: 0, notConsolidated: 0, pending: 0 };
			if (item.consolidated === true) {
				existing.consolidated += 1;
			} else if (item.consolidated === false) {
				existing.notConsolidated += 1;
			} else {
				existing.pending += 1;
			}
			map.set(item.department, existing);
		});

		return Array.from(map.entries()).map(([department, values]) => ({
			department,
			...values,
			total: values.consolidated + values.notConsolidated + values.pending
		}));
	}, [filteredRows]);

	const majorProcessSummary = useMemo(() => {
		const map = new Map<string, { potentialFte: number; retainedFte: number; totalFte: number }>();
		for (const item of filteredRows) {
			if (item.consolidated !== true && item.consolidated !== false) continue;
			const major = (item as any).majorProcess || item.tower || item.department || 'General';
			const fteVal = typeof (item as any).fte === 'number' ? (item as any).fte : 0;
			const entry = map.get(major) || { potentialFte: 0, retainedFte: 0, totalFte: 0 };
			if (item.consolidated === true) entry.potentialFte += fteVal;
			else entry.retainedFte += fteVal;
			entry.totalFte = entry.potentialFte + entry.retainedFte;
			map.set(major, entry);
		}
		const rows = Array.from(map.entries()).map(([majorProcess, s]) => ({
			majorProcess,
			potentialFte: Number(s.potentialFte.toFixed(3)),
			retainedFte: Number(s.retainedFte.toFixed(3)),
			totalFte: Number(s.totalFte.toFixed(3)),
			pctConsolidation: s.totalFte > 0 ? `${((s.potentialFte / s.totalFte) * 100).toFixed(1)}%` : '0.0%',
		}));
		const overall = rows.reduce(
			(acc, r) => ({
				potentialFte: Number((acc.potentialFte + r.potentialFte).toFixed(3)),
				retainedFte: Number((acc.retainedFte + r.retainedFte).toFixed(3)),
				totalFte: Number((acc.totalFte + r.totalFte).toFixed(3)),
			}),
			{ potentialFte: 0, retainedFte: 0, totalFte: 0 }
		);
		return {
			rows,
			overall: {
				...overall,
				pctConsolidation: overall.totalFte > 0 ? `${((overall.potentialFte / overall.totalFte) * 100).toFixed(1)}%` : '0.0%',
			},
		};
	}, [filteredRows]);

	const [isExportingMatrix, setIsExportingMatrix] = useState(false);
	const [isExportingSummary, setIsExportingSummary] = useState(false);

	const exportMatrix = async () => {
		setIsExportingMatrix(true);
		try {
			const data = matrixRows.map(row => {
				const c = Array.isArray(row.criteria) ? row.criteria : [];
				const isIncomplete =
					row.consolidated === null ||
					c.length < 12 ||
					c.slice(0, 12).some((v: any) => !['L', 'M', 'H'].includes(String(v || '').toUpperCase()));
				return {
					'Major Process': (row as any).majorProcess || row.tower || row.department || 'General',
					'Process': row.displayProcess || '-',
					'Sub Process': row.subProcessGroup || '-',
					'Multiple Locations / BUs': c[0] || '-',
					'Routine': c[1] || '-',
					'Volumes': c[2] || '-',
					'Manpower': c[3] || '-',
					'SOPs': c[4] || '-',
					'ERP / Technology': c[5] || '-',
					'Sensitivity': c[6] || '-',
					'Criticality': c[7] || '-',
					'Controls': c[8] || '-',
					'Proximity': c[9] || '-',
					'Regulatory': c[10] || '-',
					'Skill': c[11] || '-',
					'Score': isIncomplete ? 'Incomplete' : row.score,
					'Cons Y/N': isIncomplete ? 'Incomplete' : (row.consolidated ? 'Y' : 'N'),
				};
			});
			const res = await apiFetch('/analysis/six-by-six/export', {
				method: 'POST',
				body: JSON.stringify({ rows: data }),
			});
			if (!res.ok) {
				throw new Error(`Export failed (${res.status})`);
			}
			const blob = await res.blob();
			const url = window.URL.createObjectURL(blob);
			const a = document.createElement('a');
			a.href = url;
			a.download = `6x6-Matrix-${new Date().toISOString().split('T')[0]}.xlsx`;
			document.body.appendChild(a);
			a.click();
			a.remove();
			window.URL.revokeObjectURL(url);
		} finally {
			setIsExportingMatrix(false);
		}
	};

	const exportSummary = () => {
		setIsExportingSummary(true);
		try {
			const exportRows = majorProcessSummary.rows.map((r) => ({
				'Major Process': r.majorProcess,
				'Consolidation Potential': r.potentialFte,
				'Retained': r.retainedFte,
				'Total FTE': r.totalFte,
				'% Consolidation': r.pctConsolidation,
			}));
			if (exportRows.length > 0) {
				exportRows.push({
					'Major Process': 'Total',
					'Consolidation Potential': majorProcessSummary.overall.potentialFte,
					'Retained': majorProcessSummary.overall.retainedFte,
					'Total FTE': majorProcessSummary.overall.totalFte,
					'% Consolidation': majorProcessSummary.overall.pctConsolidation,
				});
			}
			exportToExcelClient(exportRows.length > 0 ? exportRows : summaryRows, 'Major-Process-Summary');
		} finally {
			setIsExportingSummary(false);
		}
	};

	const exportConsolidatable = () => {
		const data = filteredRows.filter(r => r.consolidated === true).map(row => ({
			'Process / Activity': row.displayProcess,
			'Sub Process': row.subProcessGroup || '-',
			Tower: row.tower || 'Unknown',
			Department: row.department,
			Score: row.score,
			FTE: row.fte || 0
		}));
		exportToExcelClient(data, 'Consolidatable-Processes');
	};

	const exportNonConsolidatable = () => {
		const data = filteredRows.filter(r => r.consolidated === false).map(row => ({
			'Process / Activity': row.displayProcess,
			'Sub Process': row.subProcessGroup || '-',
			Tower: row.tower || 'Unknown',
			Department: row.department,
			Score: row.score,
			FTE: row.fte || 0
		}));
		exportToExcelClient(data, 'NonConsolidatable-Processes');
	};

	const exportPending = () => {
		const data = filteredRows.filter(r => r.consolidated === null).map(row => ({
			'Process / Activity': row.displayProcess,
			'Sub Process': row.subProcessGroup || '-',
			Tower: row.tower || 'Unknown',
			Department: row.department,
			Score: 'Pending Assessment',
			FTE: row.fte || 0
		}));
		exportToExcelClient(data, 'PendingAssessment-Processes');
	};

	const summaryRows = useMemo(() => {
		const grouped = new Map<string, { department: Department; type: string; total: number; consolidated: number; notConsolidated: number; pending: number }>();

		filteredRows.forEach((item) => {
			const key = `${item.department}::${item.type}`;
			const existing = grouped.get(key) ?? {
				department: item.department,
				type: item.type,
				total: 0,
				consolidated: 0,
				notConsolidated: 0,
				pending: 0,
			};

			existing.total += 1;
			if (item.consolidated === true) {
				existing.consolidated += 1;
			} else if (item.consolidated === false) {
				existing.notConsolidated += 1;
			} else {
				existing.pending += 1;
			}
			grouped.set(key, existing);
		});

		const order: Department[] = ['Finance & Accounting', 'HR', 'Logistics', 'SCM'];
		return Array.from(grouped.values()).sort((a, b) => {
			const deptDiff = order.indexOf(a.department) - order.indexOf(b.department);
			if (deptDiff !== 0) return deptDiff;
			return a.type.localeCompare(b.type);
		});
	}, [filteredRows]);

	const assessedRows = useMemo(
		() => filteredRows.filter((item) => item.consolidated !== null),
		[filteredRows]
	);

	const scoreDistribution = useMemo(
		() =>
			SCORE_BUCKETS.map((bucket) => ({
				...bucket,
				count: assessedRows.filter((item) => item.score >= bucket.min && item.score <= bucket.max).length,
			})),
		[assessedRows]
	);

	const total = filteredRows.length;
	const consolidatedCount = filteredRows.filter((item) => item.consolidated === true).length;
	const notConsolidatedCount = filteredRows.filter((item) => item.consolidated === false).length;
	const pendingCount = filteredRows.filter((item) => item.consolidated === null).length;

	const consolidatedPct = total === 0 ? 0 : Math.round((consolidatedCount / total) * 100);
	const notConsolidatedPct = total === 0 ? 0 : Math.round((notConsolidatedCount / total) * 100);
	const pendingPct = total === 0 ? 0 : Math.max(0, 100 - consolidatedPct - notConsolidatedPct);

	const maxDeptBar = Math.max(1, ...departmentStats.flatMap((item) => [item.consolidated, item.notConsolidated, item.pending]));
	const maxScoreBucket = Math.max(1, ...scoreDistribution.map((item) => item.count));

	return (
		<div className="space-y-3 animate-in fade-in duration-500">
			<section className="rounded-2xl border border-[#D9E4F2] bg-white p-3.5 shadow-[0_5px_16px_rgba(16,42,80,0.07)]">
				<div className="flex flex-col gap-2.5 md:flex-row md:items-start md:justify-between">
					<div>
						<h1 className="text-2xl font-bold text-[#0F2649]">6x6 Analysis</h1>
						<p className="mt-0.5 text-xs text-[#647D9D]">
							Process consolidation analysis using 6 Performance + 6 Characteristic criteria
						</p>
					</div>
				</div>

				<div className="mt-3 flex flex-col gap-3">
					<div className="flex flex-wrap items-center gap-2">
						<div className="inline-flex rounded-xl border border-[#DDE7F3] bg-[#F8FBFF] p-1">
							<TabButton label="Overview" active={activeTab === 'overview'} onClick={() => setActiveTab('overview')} />
							<TabButton label="6x6 Matrix" active={activeTab === 'matrix'} onClick={() => setActiveTab('matrix')} />
							<TabButton label="Score Distribution" active={activeTab === 'distribution'} onClick={() => setActiveTab('distribution')} />
						</div>
					</div>

					{activeTab === 'matrix' && (
					<div className="mb-3 flex flex-wrap items-center justify-between gap-3">
						<div className="flex flex-1 min-w-[260px] items-center gap-3">
							<input
								type="search"
								value={matrixSearch}
								onChange={(e) => {
									setMatrixSearch(e.target.value);
									setCurrentPage(1);
								}}
								placeholder="Search Process / Activity, Sub Process, Department, Tower..."
								aria-label="Search 6x6 Process Matrix"
								className="w-full rounded-xl border border-[#C8D7EC] bg-white px-3.5 py-2 text-sm text-[#1E304B] placeholder:text-[#7086A1] focus:border-[#2860D3] focus:outline-none"
							/>
							<span className="inline-flex shrink-0 items-center rounded-full border border-[#D4DFEE] bg-white px-3 py-1 text-xs font-semibold text-[#4A6482]">
								{totalFilteredRows} matching {totalFilteredRows === 1 ? 'record' : 'records'}
							</span>
						</div>
						{(matrixSearch || sortConfig || towerFilter !== 'All' || processFilter !== 'All' || typeFilter !== 'All' || scoreRangeFilter !== 'All' || consolidationFilter !== 'All') && (
							<button
								type="button"
								onClick={() => {
									setMatrixSearch('');
									setSortConfig(null);
									setTowerFilter('All');
									setProcessFilter('All');
									setTypeFilter('All');
									setScoreRangeFilter('All');
									setConsolidationFilter('All');
									setCurrentPage(1);
								}}
								className="inline-flex items-center rounded-xl border border-[#C8D7EC] bg-white px-3 py-1.5 text-xs font-semibold text-[#2860D3] hover:bg-[#EFF5FF] transition-colors"
							>
								Reset Filters & Sort
							</button>
						)}
					</div>
					)}
					<div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
						<select
							value={departmentFilter}
							onChange={(event) => setDepartmentFilter(event.target.value as 'All Departments' | Department)}
							disabled={isLoading}
							className="h-9 w-full min-w-0 rounded-xl border border-[#C8D7EC] bg-white px-3 text-xs font-semibold text-[#2B4467] outline-none focus:border-[#6E97CB] disabled:opacity-60 disabled:cursor-not-allowed"
						>
							{departments.map((department) => (
								<option key={department} value={department}>
									{department}
								</option>
							))}
						</select>

						<select value={towerFilter} onChange={e => setTowerFilter(e.target.value)} disabled={isLoading} className="h-9 w-full min-w-0 rounded-xl border border-[#C8D7EC] bg-white px-3 text-xs font-semibold text-[#2B4467] outline-none focus:border-[#6E97CB] disabled:opacity-60 disabled:cursor-not-allowed">
							<option value="All">All Towers</option>
							{uniqueTowers.filter(t => t !== 'All').map(t => (
								<option key={t} value={t}>{t.length > 20 ? t.substring(0,20) + '...' : t}</option>
							))}
						</select>

						<select value={processFilter} onChange={e => setProcessFilter(e.target.value)} disabled={isLoading} className="h-9 w-full min-w-0 rounded-xl border border-[#C8D7EC] bg-white px-3 text-xs font-semibold text-[#2B4467] outline-none focus:border-[#6E97CB] disabled:opacity-60 disabled:cursor-not-allowed">
							<option value="All">All Processes</option>
							{uniqueProcesses.filter(p => p !== 'All').map(p => (
								<option key={p} value={p}>{p.length > 25 ? p.substring(0,25) + '...' : p}</option>
							))}
						</select>

						<select value={typeFilter} onChange={e => setTypeFilter(e.target.value)} disabled={isLoading} className="h-9 w-full min-w-0 rounded-xl border border-[#C8D7EC] bg-white px-3 text-xs font-semibold text-[#2B4467] outline-none focus:border-[#6E97CB] disabled:opacity-60 disabled:cursor-not-allowed">
							{ACTIVITY_TYPES.map(t => (
								<option key={t} value={t}>{t === 'All' ? 'Activity Type (All)' : t}</option>
							))}
						</select>

						<select value={scoreRangeFilter} onChange={e => setScoreRangeFilter(e.target.value as typeof scoreRangeFilter)} disabled={isLoading} className="h-9 w-full min-w-0 rounded-xl border border-[#C8D7EC] bg-white px-3 text-xs font-semibold text-[#2B4467] outline-none focus:border-[#6E97CB] disabled:opacity-60 disabled:cursor-not-allowed">
							<option value="All">Score Range (All)</option>
							<option value="0-4">Low (0-4)</option>
							<option value="5-6">Medium (5-6)</option>
							<option value="7-8">High (7-8)</option>
							<option value="9-12">Optimal (9-12)</option>
						</select>

						<select value={consolidationFilter} onChange={e => setConsolidationFilter(e.target.value as typeof consolidationFilter)} disabled={isLoading} className="h-9 w-full min-w-0 rounded-xl border border-[#C8D7EC] bg-white px-3 text-xs font-semibold text-[#2B4467] outline-none focus:border-[#6E97CB] disabled:opacity-60 disabled:cursor-not-allowed">
							<option value="All">All Consolidation</option>
							<option value="consolidate">Consolidatable</option>
							<option value="not">Not Consolidatable</option>
							<option value="pending">Pending Assessment</option>
						</select>
					</div>
					<div className="flex items-center gap-3">
						{activeTab === 'matrix' && draftRows !== processData && (
							<button
								type="button"
								onClick={saveChanges}
								disabled={isSaving}
								className="inline-flex items-center gap-2 rounded-xl bg-[#165BAA] px-5 py-2.5 text-xs font-bold text-white shadow-lg transition-all hover:bg-[#124B8D] hover:-translate-y-0.5 disabled:opacity-50"
							>
								{isSaving ? 'Saving...' : 'Save Matrix Data'}
							</button>
						)}
					</div>
				</div>
			</section>

			{fetchError ? (
				<div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-center space-y-3">
					<div className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-red-100 text-red-600 mb-1">
						<AlertCircle className="h-6 w-6" />
					</div>
					<h3 className="text-base font-bold text-red-900">Failed to Load 6x6 Analysis Data</h3>
					<p className="text-xs text-red-700 max-w-md mx-auto">{fetchError}</p>
					<button
						type="button"
						onClick={() => fetchData()}
						className="inline-flex items-center gap-2 rounded-xl bg-red-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-red-700 transition-colors"
					>
						<RefreshCw className="h-3.5 w-3.5" /> Retry
					</button>
				</div>
			) : isLoading ? (
				activeTab === 'overview' ? (
					<SixBySixOverviewSkeleton />
				) : activeTab === 'matrix' ? (
					<SixBySixMatrixSkeleton />
				) : (
					<SixBySixDistributionSkeleton />
				)
			) : activeTab === 'overview' ? (
				<div className="space-y-3">
					<section className="grid grid-cols-1 gap-3 xl:grid-cols-2">
							<article className="flex min-h-[420px] flex-col rounded-2xl border border-[#D9E4F2] bg-white p-3.5 shadow-[0_5px_14px_rgba(16,42,80,0.05)]">
							<h3 className="text-lg font-bold text-[#102846]">Consolidation by Department</h3>
							<div className="mt-3.5 flex-1 rounded-xl border border-dashed border-[#E3EBF6] bg-[#FBFDFF] p-3">
								{departmentStats.length === 0 ? (
									<EmptyState />
								) : (
									<div className="h-full overflow-x-auto overflow-y-hidden pb-1">
										<div className="flex h-full min-w-max items-end gap-3 px-1">
										{departmentStats.map((item) => (
											<div key={item.department} className="flex w-28 flex-shrink-0 flex-col items-center gap-2">
												<div className="flex h-[260px] w-full items-end justify-center gap-1.5 rounded-lg bg-white/40 px-1 py-2">
													<div
														className="w-6 rounded-t-md bg-[#2FA497] shadow-[0_1px_0_rgba(0,0,0,0.03)]"
														style={{ height: `${Math.max(6, (item.consolidated / maxDeptBar) * 100)}%` }}
														title={`Consolidated: ${item.consolidated}`}
													/>
													<div
														className="w-6 rounded-t-md bg-[#E72A2A] shadow-[0_1px_0_rgba(0,0,0,0.03)]"
														style={{ height: `${Math.max(6, (item.notConsolidated / maxDeptBar) * 100)}%` }}
														title={`Not Consolidated: ${item.notConsolidated}`}
													/>
													<div
														className="w-6 rounded-t-md bg-[#94A3B8] shadow-[0_1px_0_rgba(0,0,0,0.03)]"
														style={{ height: `${Math.max(6, (item.pending / maxDeptBar) * 100)}%` }}
														title={`Pending Assessment: ${item.pending}`}
													/>
												</div>
												<p className="min-h-8 px-1 text-center text-[11px] font-semibold leading-tight text-[#5D7696]">
													{item.department}
												</p>
											</div>
										))}
										</div>
									</div>
								)}
							</div>
							<div className="mt-2.5 flex items-center gap-3 text-xs font-medium">
								<Legend colorClass="bg-[#2FA497]" label="Consolidate" />
								<Legend colorClass="bg-[#E72A2A]" label="Not Consolidate" />
								<Legend colorClass="bg-[#94A3B8]" label="Pending Assessment" />
							</div>
						</article>

						<article ref={donutChartRef} className="rounded-2xl border border-[#D9E4F2] bg-white p-3.5 shadow-[0_5px_14px_rgba(16,42,80,0.05)]">
							<div className="flex items-center justify-between">
								<h3 className="text-lg font-bold text-[#102846]">Grand Total</h3>
								<UniversalDownloadButton
									targetRef={donutChartRef}
									isChart={true}
									title="Consolidation Donut Chart"
									filename="consolidation-status-summary"
									getData={() => [
										{ Status: 'Consolidate', Count: consolidatedCount, Percentage: `${consolidatedPct}%` },
										{ Status: 'Not Consolidate', Count: notConsolidatedCount, Percentage: `${notConsolidatedPct}%` },
										{ Status: 'Pending Assessment', Count: pendingCount, Percentage: `${pendingPct}%` }
									]}
								/>
							</div>
							<div className="mt-4 flex flex-col items-center gap-2.5">
								<div
									className="relative h-48 w-48 rounded-full"
									style={{
										background: `conic-gradient(
											#2FA497 0% ${consolidatedPct}%,
											#E72A2A ${consolidatedPct}% ${consolidatedPct + notConsolidatedPct}%,
											#94A3B8 ${consolidatedPct + notConsolidatedPct}% 100%
										)`
									}}
								>
									<div className="absolute inset-10 rounded-full border border-[#E3EBF7] bg-white" />
									<div className="absolute inset-0 flex flex-col items-center justify-center">
										<p className="text-4xl font-bold leading-none text-[#102846]">{total}</p>
										<p className="mt-1 text-xs text-[#728BA8]">Total Processes</p>
									</div>
								</div>

								<div className="grid w-full grid-cols-3 gap-2">
									<div className="rounded-xl border border-[#CFE7E2] bg-[#F2FCF9] p-2 text-center">
										<p className="text-[10px] font-bold uppercase tracking-[0.1em] text-[#4A8E85]">Consolidate</p>
										<p className="mt-1 text-lg font-bold text-[#208777]">{consolidatedPct}%</p>
										<p className="text-[11px] text-[#5B7A9B]">{consolidatedCount} procs</p>
									</div>
									<div className="rounded-xl border border-[#F0D2D4] bg-[#FFF6F7] p-2 text-center">
										<p className="text-[10px] font-bold uppercase tracking-[0.1em] text-[#BF4347]">Not Consolidate</p>
										<p className="mt-1 text-lg font-bold text-[#CB3136]">{notConsolidatedPct}%</p>
										<p className="text-[11px] text-[#5B7A9B]">{notConsolidatedCount} procs</p>
									</div>
									<div className="rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] p-2 text-center">
										<p className="text-[10px] font-bold uppercase tracking-[0.1em] text-[#64748B]">Pending</p>
										<p className="mt-1 text-lg font-bold text-[#475569]">{pendingPct}%</p>
										<p className="text-[11px] text-[#5B7A9B]">{pendingCount} procs</p>
									</div>
								</div>

							</div>
						</article>
					</section>

					<section className="rounded-2xl border border-[#D9E4F2] bg-white shadow-[0_5px_14px_rgba(16,42,80,0.05)] overflow-hidden">
						<div className="border-b border-[#E4ECF7] px-4 py-3 flex items-center justify-between">
							<div>
								<h3 className="text-lg font-bold text-[#102846]">Consolidation by Major Process</h3>
								<p className="mt-0.5 text-xs text-[#647D9D]">FTE consolidation roll-up across major processes</p>
							</div>
							<button
								type="button"
								onClick={exportSummary}
								disabled={isExportingSummary}
								className="inline-flex items-center gap-2 h-9 rounded-xl border border-[#D6E2F0] bg-white px-3 text-xs font-semibold text-[#243A59] hover:bg-[#F4F8FF] disabled:opacity-60 transition-colors"
							>
								<Download className="h-3 w-3" />
								Excel
							</button>
						</div>
						<div className="overflow-x-auto">
							<table className="w-full border-collapse text-left">
								<thead>
									<tr className="bg-[#F5F8FD] text-[10px] font-bold uppercase tracking-[0.13em] text-[#617289] border-b border-[#E3EAF4]">
										<th className="px-4 py-2.5">Major Process</th>
										<th className="px-4 py-2.5 text-right">Consolidation Potential</th>
										<th className="px-4 py-2.5 text-right">Retained</th>
										<th className="px-4 py-2.5 text-right">Total FTE</th>
										<th className="px-4 py-2.5 text-right">% Consolidation</th>
									</tr>
								</thead>
								<tbody>
									{majorProcessSummary.rows.map((r) => (
										<tr key={r.majorProcess} className="border-b border-[#E8EEF7] hover:bg-[#F9FBFD]">
											<td className="px-4 py-2.5 text-xs font-semibold text-[#203A5D]">{r.majorProcess}</td>
											<td className="px-4 py-2.5 text-xs font-semibold text-emerald-700 text-right tabular-nums">{r.potentialFte.toFixed(3)}</td>
											<td className="px-4 py-2.5 text-xs text-[#314E72] text-right tabular-nums">{r.retainedFte.toFixed(3)}</td>
											<td className="px-4 py-2.5 text-xs font-semibold text-[#102846] text-right tabular-nums">{r.totalFte.toFixed(3)}</td>
											<td className="px-4 py-2.5 text-xs font-bold text-[#2860D3] text-right tabular-nums">{r.pctConsolidation}</td>
										</tr>
									))}
									{majorProcessSummary.rows.length > 0 && (
										<tr className="bg-[#F5F8FD] font-bold border-t border-[#D6E2F0]">
											<td className="px-4 py-2.5 text-xs text-[#102846]">Total</td>
											<td className="px-4 py-2.5 text-xs text-emerald-700 text-right tabular-nums">{majorProcessSummary.overall.potentialFte.toFixed(3)}</td>
											<td className="px-4 py-2.5 text-xs text-[#102846] text-right tabular-nums">{majorProcessSummary.overall.retainedFte.toFixed(3)}</td>
											<td className="px-4 py-2.5 text-xs text-[#102846] text-right tabular-nums">{majorProcessSummary.overall.totalFte.toFixed(3)}</td>
											<td className="px-4 py-2.5 text-xs text-[#2860D3] text-right tabular-nums">{majorProcessSummary.overall.pctConsolidation}</td>
										</tr>
									)}
								</tbody>
							</table>
						</div>
					</section>

					<section className="rounded-2xl border border-[#D9E4F2] bg-white shadow-[0_5px_14px_rgba(16,42,80,0.05)] overflow-hidden">
						<div className="border-b border-[#E4ECF7] px-4 py-3 flex items-center justify-between">
							<h3 className="text-lg font-bold text-[#102846]">Department Summary</h3>
							<button
								type="button"
								onClick={exportSummary}
								disabled={isExportingSummary}
								className="inline-flex items-center gap-2 h-9 rounded-xl border border-[#D6E2F0] bg-white px-3 text-xs font-semibold text-[#243A59] hover:bg-[#F4F8FF] disabled:opacity-60 transition-colors"
							>
								<Download className="h-3 w-3" />
								{isExportingSummary ? 'Exporting...' : 'Excel'}
							</button>
						</div>
						<div className="overflow-x-auto">
							<table className="w-full border-collapse text-left">
								<thead>
									<tr className="bg-[#F5F8FD] text-[10px] font-bold uppercase tracking-[0.13em] text-[#617D9D] border-b border-[#E3EAF4]">
										<th className="px-4 py-2.5">Department</th>
										<th className="px-4 py-2.5">Type</th>
										<th className="px-4 py-2.5">Total</th>
										<th className="px-4 py-2.5">Consolidate</th>
										<th className="px-4 py-2.5">Not Consolidate</th>
										<th className="px-4 py-2.5">Pending Assessment</th>
									</tr>
								</thead>
								<tbody>
									{summaryRows.length === 0 ? (
										<tr>
											<td colSpan={6} className="px-4 py-7 text-center text-xs text-[#7086A1]">
												No summary rows for this filter.
											</td>
										</tr>
									) : (
										summaryRows.map((item) => (
											<tr key={`${item.department}-${item.type}`} className="border-b border-[#E8EEF7] last:border-b-0">
												<td className="px-4 py-3 text-xs font-semibold text-[#203A5D]">{item.department}</td>
												<td className="px-4 py-3 text-xs text-[#314E72]">{item.type}</td>
												<td className="px-4 py-3 text-xs text-[#314E72]">{item.total}</td>
												<td className="px-4 py-3 text-xs font-semibold text-[#20916E]">{item.consolidated}</td>
												<td className="px-4 py-3 text-xs font-semibold text-[#D24545]">{item.notConsolidated}</td>
												<td className="px-4 py-3 text-xs font-semibold text-[#64748B]">{item.pending}</td>
											</tr>
										))
									)}
								</tbody>
							</table>
						</div>
					</section>

					{/* Consolidatable Processes Panel */}
					<section className="rounded-2xl border border-[#D9E4F2] bg-white shadow-[0_5px_14px_rgba(16,42,80,0.05)] overflow-hidden">
						<div className="border-b border-[#E4ECF7] px-4 py-3 flex items-center justify-between">
							<h3 className="text-lg font-bold text-[#208777]">Consolidatable — {consolidatedCount} processes</h3>
							<button
								type="button"
								onClick={exportConsolidatable}
								className="inline-flex items-center gap-2 h-9 rounded-xl border border-[#D6E2F0] bg-white px-3 text-xs font-semibold text-[#243A59] hover:bg-[#F4F8FF] transition-colors"
							>
								<Download className="h-3 w-3" />
								Excel
							</button>
						</div>
						<div className="overflow-x-auto max-h-96">
							<table className="w-full border-collapse text-left">
								<thead className="sticky top-0 bg-[#F2FCF9] z-10">
									<tr className="text-[10px] font-bold uppercase tracking-[0.13em] text-[#4A8E85] border-b border-[#CFE7E2]">
										<th className="px-4 py-2.5">Process / Activity</th>
										<th className="px-4 py-2.5">Sub Process</th>
										<th className="px-4 py-2.5">Tower</th>
										<th className="px-4 py-2.5">Department</th>
										<th className="px-4 py-2.5 text-right">Score</th>
										<th className="px-4 py-2.5 text-right">FTE</th>
									</tr>
								</thead>
								<tbody>
									{filteredRows.filter(r => r.consolidated === true).length === 0 ? (
										<tr>
											<td colSpan={6} className="px-4 py-7 text-center text-xs text-[#7086A1]">
												No consolidatable processes found.
											</td>
										</tr>
									) : (
										filteredRows.filter(r => r.consolidated === true).map((item) => (
											<tr key={item._id || `${item.process}-${item.department}`} className="border-b border-[#E8EEF7] last:border-b-0 hover:bg-[#F9FBFD]">
												<td className="px-4 py-3 text-xs font-semibold text-[#203A5D]">{item.displayProcess}</td>
												<td className="px-4 py-3 text-xs text-[#314E72]">{item.subProcessGroup || '-'}</td>
												<td className="px-4 py-3 text-xs text-[#314E72]">{item.tower && item.tower !== 'Unknown' ? item.tower : '-'}</td>
												<td className="px-4 py-3 text-xs text-[#314E72]">{item.department}</td>
												<td className="px-4 py-3 text-xs font-semibold text-[#20916E] text-right">{item.score}</td>
												<td className="px-4 py-3 text-xs text-[#314E72] text-right">{typeof item.fte === 'number' ? item.fte.toFixed(2) : '0.00'}</td>
											</tr>
										))
									)}
								</tbody>
							</table>
						</div>
					</section>

					{/* Non-Consolidatable Processes Panel */}
					<section className="rounded-2xl border border-[#D9E4F2] bg-white shadow-[0_5px_14px_rgba(16,42,80,0.05)] overflow-hidden">
						<div className="border-b border-[#E4ECF7] px-4 py-3 flex items-center justify-between">
							<h3 className="text-lg font-bold text-[#CB3136]">Non-Consolidatable — {notConsolidatedCount} processes</h3>
							<button
								type="button"
								onClick={exportNonConsolidatable}
								className="inline-flex items-center gap-2 h-9 rounded-xl border border-[#D6E2F0] bg-white px-3 text-xs font-semibold text-[#243A59] hover:bg-[#F4F8FF] transition-colors"
							>
								<Download className="h-3 w-3" />
								Excel
							</button>
						</div>
						<div className="overflow-x-auto max-h-96">
							<table className="w-full border-collapse text-left">
								<thead className="sticky top-0 bg-[#FFF6F7] z-10">
									<tr className="text-[10px] font-bold uppercase tracking-[0.13em] text-[#BF4347] border-b border-[#F0D2D4]">
										<th className="px-4 py-2.5">Process / Activity</th>
										<th className="px-4 py-2.5">Sub Process</th>
										<th className="px-4 py-2.5">Tower</th>
										<th className="px-4 py-2.5">Department</th>
										<th className="px-4 py-2.5 text-right">Score</th>
										<th className="px-4 py-2.5 text-right">FTE</th>
									</tr>
								</thead>
								<tbody>
									{filteredRows.filter(r => r.consolidated === false).length === 0 ? (
										<tr>
											<td colSpan={6} className="px-4 py-7 text-center text-xs text-[#7086A1]">
												No non-consolidatable processes found.
											</td>
										</tr>
									) : (
										filteredRows.filter(r => r.consolidated === false).map((item) => (
											<tr key={item._id || `${item.process}-${item.department}`} className="border-b border-[#E8EEF7] last:border-b-0 hover:bg-[#F9FBFD]">
												<td className="px-4 py-3 text-xs font-semibold text-[#203A5D]">{item.displayProcess}</td>
												<td className="px-4 py-3 text-xs text-[#314E72]">{item.subProcessGroup || '-'}</td>
												<td className="px-4 py-3 text-xs text-[#314E72]">{item.tower && item.tower !== 'Unknown' ? item.tower : '-'}</td>
												<td className="px-4 py-3 text-xs text-[#314E72]">{item.department}</td>
												<td className="px-4 py-3 text-xs font-semibold text-[#D24545] text-right">{item.score}</td>
												<td className="px-4 py-3 text-xs text-[#314E72] text-right">{typeof item.fte === 'number' ? item.fte.toFixed(2) : '0.00'}</td>
											</tr>
										))
									)}
								</tbody>
							</table>
						</div>
					</section>

					{/* Pending Assessment Processes Panel */}
					<section className="rounded-2xl border border-[#D9E4F2] bg-white shadow-[0_5px_14px_rgba(16,42,80,0.05)] overflow-hidden">
						<div className="border-b border-[#E4ECF7] px-4 py-3 flex items-center justify-between">
							<h3 className="text-lg font-bold text-[#475569]">Pending Assessment — {pendingCount} processes</h3>
							<button
								type="button"
								onClick={exportPending}
								className="inline-flex items-center gap-2 h-9 rounded-xl border border-[#D6E2F0] bg-white px-3 text-xs font-semibold text-[#243A59] hover:bg-[#F4F8FF] transition-colors"
							>
								<Download className="h-3 w-3" />
								Excel
							</button>
						</div>
						<div className="overflow-x-auto max-h-96">
							<table className="w-full border-collapse text-left">
								<thead className="sticky top-0 bg-[#F8FAFC] z-10">
									<tr className="text-[10px] font-bold uppercase tracking-[0.13em] text-[#64748B] border-b border-[#CBD5E1]">
										<th className="px-4 py-2.5">Process / Activity</th>
										<th className="px-4 py-2.5">Sub Process</th>
										<th className="px-4 py-2.5">Tower</th>
										<th className="px-4 py-2.5">Department</th>
										<th className="px-4 py-2.5 text-right">Score</th>
										<th className="px-4 py-2.5 text-right">FTE</th>
									</tr>
								</thead>
								<tbody>
									{filteredRows.filter(r => r.consolidated === null).length === 0 ? (
										<tr>
											<td colSpan={6} className="px-4 py-7 text-center text-xs text-[#7086A1]">
												No processes pending assessment.
											</td>
										</tr>
									) : (
										filteredRows.filter(r => r.consolidated === null).map((item) => (
											<tr key={item._id || `${item.process}-${item.department}`} className="border-b border-[#E8EEF7] last:border-b-0 hover:bg-[#F9FBFD]">
												<td className="px-4 py-3 text-xs font-semibold text-[#203A5D]">{item.displayProcess}</td>
												<td className="px-4 py-3 text-xs text-[#314E72]">{item.subProcessGroup || '-'}</td>
												<td className="px-4 py-3 text-xs text-[#314E72]">{item.tower && item.tower !== 'Unknown' ? item.tower : '-'}</td>
												<td className="px-4 py-3 text-xs text-[#314E72]">{item.department}</td>
												<td className="px-4 py-3 text-xs font-semibold text-[#64748B] text-right" title="Pending Assessment (Score not yet calculated)">—</td>
												<td className="px-4 py-3 text-xs text-[#314E72] text-right">{typeof item.fte === 'number' ? item.fte.toFixed(2) : '0.00'}</td>
											</tr>
										))
									)}
								</tbody>
							</table>
						</div>
					</section>
				</div>
			) : activeTab === 'matrix' ? (() => {
				const matrixContent = (
				<section className={isMatrixFullscreen ? 'fixed inset-0 z-[9999] flex flex-col h-screen w-screen bg-white overflow-hidden' : 'rounded-2xl border border-[#D9E4F2] bg-white shadow-[0_5px_14px_rgba(16,42,80,0.05)] overflow-hidden'}>
					<div className={isMatrixFullscreen ? 'sticky top-0 z-30 bg-white border-b border-[#E4ECF7] px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 shrink-0' : 'border-b border-[#E4ECF7] px-4 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 shrink-0'}>
						<div>
							<h3 className="text-xl font-bold text-[#102846]">6x6 Process Matrix</h3>
							<p className="mt-0.5 text-xs text-[#647D9D]">
								6 Performance Criteria (H=consolidation friendly) + 6 Characteristic Criteria (L=consolidation friendly)
							</p>
						</div>
						<div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
							{saveFeedback && (
								<span
									role="status"
									className={`inline-flex items-center rounded-xl border px-3 py-1.5 text-xs font-semibold ${
										saveFeedback.type === 'success'
											? 'border-emerald-200 bg-emerald-50 text-emerald-700'
											: 'border-rose-200 bg-rose-50 text-rose-700'
									}`}
								>
									{saveFeedback.message}
								</span>
							)}
							<button
								type="button"
								onClick={exportMatrix}
								disabled={isExportingMatrix}
								className="inline-flex items-center gap-2 h-10 rounded-xl border border-[#D6E2F0] bg-white px-4 text-sm font-semibold text-[#243A59] hover:bg-[#F4F8FF] disabled:opacity-60 transition-colors"
							>
								<Download className="h-4 w-4" />
								{isExportingMatrix ? 'Exporting...' : 'Excel'}
							</button>
							<button
								type="button"
								onClick={() => setIsMatrixFullscreen((prev) => !prev)}
								title={isMatrixFullscreen ? 'Exit Full Screen (Esc)' : 'Full Screen'}
								aria-label={isMatrixFullscreen ? 'Exit Full Screen' : 'Full Screen'}
								className="inline-flex items-center gap-2 h-10 rounded-xl border border-[#D6E2F0] bg-white px-3.5 text-sm font-semibold text-[#243A59] hover:bg-[#F4F8FF] transition-colors"
							>
								{isMatrixFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
								{isMatrixFullscreen ? 'Exit Full Screen' : 'Full Screen'}
							</button>
						</div>
					</div>

					{/* Accessible Criteria Legend */}
					<div className="bg-[#F8FBFE] border-b border-[#E4ECF7] px-4 py-3">
						<div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
							<div className="space-y-1">
								<span className="font-bold text-[#2860D3] uppercase tracking-wider text-[10px]">Performance Criteria (+1 for High):</span>
								<div className="flex flex-wrap gap-x-3 gap-y-1 text-[#475569]">
									{Object.entries(PERFORMANCE_LABELS).map(([k, v]) => (
										<span key={k} className="inline-flex items-center gap-1">
											<strong className="text-[#2860D3]">{k}:</strong> {v}
										</span>
									))}
								</div>
							</div>
							<div className="space-y-1">
								<span className="font-bold text-[#7A39DB] uppercase tracking-wider text-[10px]">Characteristic Criteria (+1 for Low):</span>
								<div className="flex flex-wrap gap-x-3 gap-y-1 text-[#475569]">
									{Object.entries(CHARACTERISTIC_LABELS).map(([k, v]) => (
										<span key={k} className="inline-flex items-center gap-1">
											<strong className="text-[#7A39DB]">{k}:</strong> {v}
										</span>
									))}
								</div>
							</div>
						</div>
					</div>

					<div ref={taxonomyTableRef} className={isMatrixFullscreen ? 'flex-1 min-h-0 overflow-y-auto overflow-x-hidden relative' : 'w-full overflow-x-auto relative'}>
						<table className={isMatrixFullscreen ? 'w-full table-fixed border-collapse text-left' : 'w-full border-collapse text-left min-w-[1100px]'}>
							<thead className="sticky top-0 z-20">
								<tr className="bg-[#F5F8FD] text-xs font-bold text-[#617289] border-b border-[#E3EAF4]">
									<th onClick={() => toggleSort('process')} className="px-3 py-2.5 sticky left-0 z-20 bg-[#F5F8FD] shadow-[1px_0_0_#E3EAF4] w-72 min-w-[18rem] cursor-pointer select-none hover:text-[#1E304B]">
										Process / Activity {sortConfig?.key === 'process' ? (sortConfig.dir === 'asc' ? '▲' : '▼') : ''}
									</th>
									<th onClick={() => toggleSort('subProcess')} className="px-3 py-2.5 bg-[#F5F8FD] border-r border-[#E3EAF4] w-[200px] min-w-[180px] cursor-pointer select-none hover:text-[#1E304B]">
										Sub Process {sortConfig?.key === 'subProcess' ? (sortConfig.dir === 'asc' ? '▲' : '▼') : ''}
									</th>
									<th className="px-3 py-2.5 bg-[#F5F8FD] border-r border-[#E3EAF4] text-center whitespace-nowrap">
										Type
									</th>
									{Object.entries(PERFORMANCE_LABELS).map(([label, fullName], idx) => (
										<th key={`p-${label}`} onClick={() => toggleSort(`crit-${idx}`)} title={`${label}: ${fullName} (Click to sort)`} className="px-2 py-2.5 text-center text-[#2860D3] cursor-pointer select-none border-x border-[#F0F4F9] min-w-[2.25rem]">
											{label}{sortConfig?.key === `crit-${idx}` ? (sortConfig.dir === 'asc' ? '▲' : '▼') : ''}
										</th>
									))}
									{Object.entries(CHARACTERISTIC_LABELS).map(([label, fullName], index) => (
										<th key={`c-${label}-${index}`} onClick={() => toggleSort(`crit-${index + 6}`)} title={`${label}: ${fullName} (Click to sort)`} className="px-2 py-2.5 text-center text-[#7A39DB] cursor-pointer select-none border-x border-[#F0F4F9] min-w-[2.25rem]">
											{label}{sortConfig?.key === `crit-${index + 6}` ? (sortConfig.dir === 'asc' ? '▲' : '▼') : ''}
										</th>
									))}
									<th onClick={() => toggleSort('score')} className="px-3 py-2.5 text-center min-w-[4rem] cursor-pointer select-none hover:text-[#1E304B]">
										Score {sortConfig?.key === 'score' ? (sortConfig.dir === 'asc' ? '▲' : '▼') : ''}
									</th>
									<th onClick={() => toggleSort('fte')} className="px-3 py-2.5 text-center min-w-[4rem] cursor-pointer select-none hover:text-[#1E304B]">
										FTE {sortConfig?.key === 'fte' ? (sortConfig.dir === 'asc' ? '▲' : '▼') : ''}
									</th>
									<th onClick={() => toggleSort('cons')} className="px-3 py-2.5 text-center min-w-[5.5rem] cursor-pointer select-none hover:text-[#1E304B]">
										Cons {sortConfig?.key === 'cons' ? (sortConfig.dir === 'asc' ? '▲' : '▼') : ''}
									</th>
								</tr>
							</thead>
							<tbody>
								{paginatedRows.length === 0 ? (
									<tr>
										<td colSpan={15} className="px-4 py-7 text-center text-xs text-[#7086A1]">
											No process rows available for this department.
										</td>
									</tr>
								) : (
									paginatedRows.map((item) => {
										const fte = typeof (item as any).fte === 'number' ? (item as any).fte as number : 0;
										const fteColor = fte >= 1.0 ? 'text-red-600' : fte >= 0.75 ? 'text-amber-600' : fte > 0 ? 'text-emerald-700' : 'text-slate-400';
										const rowBg = item.consolidated === true 
											? 'bg-emerald-50/30' 
											: item.consolidated === false 
												? 'bg-red-50/20' 
												: 'bg-white hover:bg-slate-50/50';
										const isPending = item.consolidated === null;
										return (
										<tr key={item._id || `${item.process}-${item.department}`} className={`border-b border-[#E8EEF7] last:border-b-0 ${rowBg}`}>
											<td className="px-3.5 py-3 sticky left-0 z-10 bg-white shadow-[1px_0_0_#E3EAF4] w-72 min-w-[18rem] whitespace-normal break-words">
												<p className="text-xs font-semibold text-[#1E304B] leading-snug">{item.displayProcess}</p>
												<p className="text-[10px] text-[#7086A1] mt-0.5">{item.tower && item.tower !== 'Unknown' ? `${item.department} • ${item.tower}` : item.department}</p>
											</td>
											<td className="px-3.5 py-3 bg-white border-r border-[#E8EEF7] w-[200px] min-w-[180px] whitespace-normal">
												<p className="text-xs font-medium text-[#4A6482] leading-snug">{item.subProcessGroup || '-'}</p>
											</td>
											<td className="px-3 py-3 bg-white border-r border-[#E8EEF7] text-center whitespace-nowrap">
												<span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold capitalize ${String(item.type || '').toLowerCase() === 'support' ? 'bg-amber-50 text-amber-700 border border-amber-200' : 'bg-blue-50 text-blue-700 border border-blue-200'}`}>
													{item.type || 'core'}
												</span>
											</td>

											{item.criteria.map((value, index) => (
												<td key={`${item.process}-${index}`} className="px-2 py-2.5 text-center">
													<button
														type="button"
														onClick={() => handleCriteriaToggle(item._id || item.process, index)}
														className={`inline-flex h-7 w-7 items-center justify-center rounded-md text-[11px] font-bold transition-all hover:ring-2 hover:ring-offset-1 hover:ring-[#E3EAF4] ${
															value === 'H'
																? 'bg-emerald-100 text-emerald-700'
																: value === 'M'
																	? 'bg-amber-100 text-amber-700'
																	: value === 'L'
																		? 'bg-red-100 text-red-700'
																		: 'bg-slate-100 text-slate-400'
														}`}
													>
														{value}
													</button>
												</td>
											))}

											<td className="px-3 py-2.5 text-center text-sm font-bold text-[#1A2E4D]">
												{isPending ? (
													<span className="text-xs font-semibold text-[#64748B]" title="Pending Assessment (Score not yet calculated)">—</span>
												) : (
													<span className="text-lg">{item.score}</span>
												)}
											</td>
											<td className={`px-3 py-2.5 text-center text-sm font-bold tabular-nums ${fteColor}`}>{fte.toFixed(2)}</td>
											<td className="px-3 py-2.5 text-center">
												<span
													className={`inline-flex min-w-10 items-center justify-center rounded-full px-2.5 py-0.5 text-xs font-bold ${
														item.consolidated === true
															? 'bg-emerald-100 text-emerald-700'
															: item.consolidated === false
																? 'bg-red-100 text-red-700'
																: 'bg-amber-100 text-amber-800'
													}`}
													title={item.consolidated === null ? 'Pending Assessment (Criteria unpopulated)' : item.consolidated ? 'Consolidatable' : 'Retained'}
												>
													{item.consolidated === true ? 'Y' : item.consolidated === false ? 'N' : 'Pending'}
												</span>
											</td>
										</tr>
										);
										})
									)
								}
							</tbody>
						</table>
					</div>

					{/* Pagination Footer */}
					{totalFilteredRows > 0 && (
						<div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-t border-[#E4ECF7] bg-[#F8FBFE] px-4 py-3 text-xs">
							<div className="flex items-center gap-3">
								<span className="text-[#5A7697]">
									Showing <strong className="text-[#102846]">{(currentPage - 1) * pageSize + 1}</strong>–<strong className="text-[#102846]">{Math.min(currentPage * pageSize, totalFilteredRows)}</strong> of <strong className="text-[#102846]">{totalFilteredRows}</strong> processes
								</span>
								<div className="flex items-center gap-1.5 pl-2 border-l border-[#D6E2F0]">
									<span className="text-[#647D9D]">Rows per page:</span>
									<select
										value={pageSize}
										onChange={(e) => {
											setPageSize(Number(e.target.value));
											setCurrentPage(1);
										}}
										className="h-7 rounded-lg border border-[#CBD5E1] bg-white px-2 text-xs font-semibold text-[#102846] outline-none focus:border-[#165BAA]"
									>
										<option value={25}>25</option>
										<option value={50}>50</option>
										<option value={100}>100</option>
									</select>
								</div>
							</div>

							<div className="flex items-center gap-1.5 self-center sm:self-auto">
								<button
									type="button"
									onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
									disabled={currentPage <= 1}
									className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-[#D6E2F0] bg-white font-medium text-[#243A59] hover:bg-[#EEF4FC] disabled:opacity-40 disabled:hover:bg-white transition-colors"
									aria-label="Previous page"
								>
									<ChevronLeft className="h-4 w-4" />
									<span className="hidden sm:inline">Prev</span>
								</button>

								<div className="flex items-center gap-1 px-1">
									{Array.from({ length: totalPages }, (_, i) => i + 1)
										.filter((p) => {
											// Show first, last, current, and adjacent pages
											return (
												p === 1 ||
												p === totalPages ||
												Math.abs(p - currentPage) <= 1
											);
										})
										.reduce<(number | string)[]>((acc, p, idx, arr) => {
											if (idx > 0 && (p as number) - (arr[idx - 1] as number) > 1) {
												acc.push('...');
											}
											acc.push(p);
											return acc;
										}, [])
										.map((p, idx) => {
											if (p === '...') {
												return (
													<span key={`dots-${idx}`} className="px-1.5 text-xs text-[#94A3B8]">
														…
													</span>
												);
											}
											const isCurrent = p === currentPage;
											return (
												<button
													key={`page-${p}`}
													type="button"
													onClick={() => setCurrentPage(p as number)}
													className={`h-8 min-w-[2rem] px-2 rounded-lg text-xs font-bold transition-all ${
														isCurrent
															? 'bg-[#165BAA] text-white shadow-sm'
															: 'bg-white border border-[#D6E2F0] text-[#243A59] hover:bg-[#EEF4FC]'
													}`}
												>
													{p}
												</button>
											);
										})}
								</div>

								<button
									type="button"
									onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
									disabled={currentPage >= totalPages}
									className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-[#D6E2F0] bg-white font-medium text-[#243A59] hover:bg-[#EEF4FC] disabled:opacity-40 disabled:hover:bg-white transition-colors"
									aria-label="Next page"
								>
									<span className="hidden sm:inline">Next</span>
									<ChevronRight className="h-4 w-4" />
								</button>
							</div>
						</div>
					)}
				</section>
				);
				return isMatrixFullscreen && typeof document !== 'undefined' ? createPortal(matrixContent, document.body) : matrixContent;
			})() : (
				<section className="rounded-2xl border border-[#D9E4F2] bg-white p-3.5 shadow-[0_5px_14px_rgba(16,42,80,0.05)]">
					<div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
						<div>
							<h3 className="text-xl font-bold text-[#102846]">Score Distribution</h3>
							<p className="mt-0.5 text-xs text-[#647D9D]">Distribution of assessed process score bands (excludes pending assessments)</p>
						</div>
						<div className="flex items-center gap-2">
							<div className="rounded-xl border border-[#DDE7F3] bg-[#F8FBFF] px-3 py-1.5 text-center">
								<span className="text-[10px] font-bold uppercase tracking-wider text-[#617D9D]">Assessed</span>
								<p className="text-sm font-bold text-[#102846]">{assessedRows.length}</p>
							</div>
							<div className="rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3 py-1.5 text-center">
								<span className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">Pending</span>
								<p className="text-sm font-bold text-[#475569]">{pendingCount}</p>
							</div>
						</div>
					</div>

					<div className="mt-3.5 rounded-xl border border-dashed border-[#E3EBF6] bg-[#FBFDFF] p-3">
						<div className="flex h-64 items-end justify-between gap-2.5">
							{scoreDistribution.map((bucket) => (
								<div key={bucket.label} className="flex w-full flex-col items-center gap-1.5">
									<div className="flex h-48 w-full items-end justify-center">
										<div
											className="w-full max-w-24 rounded-t-md bg-[#324ABF] transition-all duration-300"
											style={{ height: `${Math.max(4, (bucket.count / maxScoreBucket) * 100)}%` }}
											title={`${bucket.label}: ${bucket.count}`}
										/>
									</div>
									<p className="text-xs font-semibold text-[#617289]">{bucket.label}</p>
									<p className="-mt-1 text-xs text-[#7E94AF]">{bucket.count}</p>
								</div>
							))}
							<div key="pending-band" className="flex w-full flex-col items-center gap-1.5 border-l border-dashed border-[#D5E1F0] pl-2">
								<div className="flex h-48 w-full items-end justify-center">
									<div
										className="w-full max-w-24 rounded-t-md bg-[#94A3B8] transition-all duration-300"
										style={{ height: `${Math.max(4, (pendingCount / Math.max(maxScoreBucket, pendingCount, 1)) * 100)}%` }}
										title={`Pending Assessment: ${pendingCount}`}
									/>
								</div>
								<p className="text-xs font-semibold text-[#64748B]">Pending</p>
								<p className="-mt-1 text-xs text-[#7E94AF]">{pendingCount}</p>
							</div>
						</div>
					</div>
				</section>
			)}
		</div>
	);
}



function TabButton({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
	return (
		<button
			type="button"
			onClick={onClick}
			className={`rounded-lg px-3.5 py-1.5 text-sm font-semibold transition-colors ${
				active ? 'bg-white text-[#1B2F4F] shadow-[0_2px_8px_rgba(15,38,73,0.14)]' : 'text-[#687F9B] hover:text-[#425C7D]'
			}`}
		>
			{label}
		</button>
	);
}

function Legend({ colorClass, label }: { colorClass: string; label: string }) {
	return (
		<span className="inline-flex items-center gap-1.5 text-xs text-[#446182]">
			<span className={`h-2.5 w-2.5 rounded-sm ${colorClass}`} />
			{label}
		</span>
	);
}

function EmptyState() {
	return (
		<div className="flex h-full items-center justify-center text-xs text-[#8AA0BA]">
			No data for selected department
		</div>
	);
}

function SixBySixOverviewSkeleton() {
	return (
		<div className="space-y-3" aria-busy="true" aria-label="Loading 6x6 overview data">
			{/* Top Charts Section */}
			<section className="grid grid-cols-1 gap-3 xl:grid-cols-2">
				{/* Bar Chart Card Skeleton */}
				<article className="flex min-h-[420px] flex-col rounded-2xl border border-[#D9E4F2] bg-white p-3.5 shadow-[0_5px_14px_rgba(16,42,80,0.05)]">
					<SkeletonBlock className="h-5 w-52" />
					<div className="mt-3.5 flex-1 rounded-xl border border-dashed border-[#E3EBF6] bg-[#FBFDFF] p-4 flex flex-col justify-end">
						<div className="flex items-end justify-around gap-4 h-[260px] pb-4">
							{[1, 2, 3, 4].map((col) => (
								<div key={col} className="flex flex-col items-center gap-2 w-20">
									<div className="flex items-end justify-center gap-1.5 h-[220px] w-full">
										<SkeletonBlock className="w-5 h-[65%] rounded-t-md" />
										<SkeletonBlock className="w-5 h-[40%] rounded-t-md" />
										<SkeletonBlock className="w-5 h-[80%] rounded-t-md" />
									</div>
									<SkeletonBlock className="h-3 w-16" />
								</div>
							))}
						</div>
					</div>
					<div className="mt-3 flex items-center gap-4">
						<SkeletonBlock className="h-3.5 w-24 rounded" />
						<SkeletonBlock className="h-3.5 w-28 rounded" />
						<SkeletonBlock className="h-3.5 w-32 rounded" />
					</div>
				</article>

				{/* Grand Total Donut Card Skeleton */}
				<article className="flex min-h-[420px] flex-col rounded-2xl border border-[#D9E4F2] bg-white p-3.5 shadow-[0_5px_14px_rgba(16,42,80,0.05)]">
					<SkeletonBlock className="h-5 w-32" />
					<div className="mt-4 flex flex-col items-center justify-center gap-6 flex-1">
						{/* Donut Silhouette */}
						<div className="relative h-48 w-48 rounded-full border-12 border-slate-200/80 bg-slate-50 flex items-center justify-center">
							<div className="flex flex-col items-center gap-1.5">
								<SkeletonBlock className="h-8 w-16" />
								<SkeletonBlock className="h-3 w-24" />
							</div>
						</div>

						{/* 3 Metrics Cards */}
						<div className="grid w-full grid-cols-3 gap-2">
							{[1, 2, 3].map((card) => (
								<div key={card} className="rounded-xl border border-[#DDE7F3] bg-[#F8FBFF] p-3 text-center space-y-1.5">
									<SkeletonBlock className="h-2.5 w-16 mx-auto" />
									<SkeletonBlock className="h-6 w-12 mx-auto" />
									<SkeletonBlock className="h-3 w-14 mx-auto" />
								</div>
							))}
						</div>
					</div>
				</article>
			</section>

			{/* Department Summary Table Skeleton */}
			<section className="rounded-2xl border border-[#D9E4F2] bg-white shadow-[0_5px_14px_rgba(16,42,80,0.05)] overflow-hidden">
				<div className="border-b border-[#E4ECF7] px-4 py-3 flex items-center justify-between">
					<SkeletonBlock className="h-5 w-44" />
					<SkeletonBlock className="h-8 w-20 rounded-xl" />
				</div>
				<div className="p-4 space-y-3">
					{[1, 2, 3, 4].map((row) => (
						<div key={row}>
							<SkeletonBlock className="h-9 w-full rounded-lg" />
						</div>
					))}
				</div>
			</section>

			{/* Process Table Skeleton */}
			<section className="rounded-2xl border border-[#D9E4F2] bg-white shadow-[0_5px_14px_rgba(16,42,80,0.05)] overflow-hidden">
				<div className="border-b border-[#E4ECF7] px-4 py-3 flex items-center justify-between">
					<SkeletonBlock className="h-5 w-52" />
					<SkeletonBlock className="h-8 w-20 rounded-xl" />
				</div>
				<div className="p-4 space-y-3">
					{[1, 2, 3, 4, 5].map((row) => (
						<div key={row}>
							<SkeletonBlock className="h-10 w-full rounded-lg" />
						</div>
					))}
				</div>
			</section>
		</div>
	);
}

function SixBySixMatrixSkeleton() {
	return (
		<section className="rounded-2xl border border-[#D9E4F2] bg-white shadow-[0_5px_14px_rgba(16,42,80,0.05)] overflow-hidden" aria-busy="true" aria-label="Loading 6x6 matrix data">
			<div className="border-b border-[#E4ECF7] px-4 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
				<div>
					<SkeletonBlock className="h-6 w-48" />
					<SkeletonBlock className="h-3 w-80 mt-1" />
				</div>
				<SkeletonBlock className="h-10 w-24 rounded-xl" />
			</div>
			<div className="p-4 space-y-3">
				<SkeletonBlock className="h-8 w-full rounded-md" />
				{[1, 2, 3, 4, 5, 6, 7, 8].map((row) => (
					<div key={row}>
						<SkeletonBlock className="h-10 w-full rounded-lg" />
					</div>
				))}
			</div>
		</section>
	);
}

function SixBySixDistributionSkeleton() {
	return (
		<section className="rounded-2xl border border-[#D9E4F2] bg-white p-3.5 shadow-[0_5px_14px_rgba(16,42,80,0.05)]" aria-busy="true" aria-label="Loading score distribution data">
			<div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
				<div>
					<SkeletonBlock className="h-6 w-48" />
					<SkeletonBlock className="h-3 w-72 mt-1" />
				</div>
				<div className="flex items-center gap-2">
					<SkeletonBlock className="h-10 w-24 rounded-xl" />
					<SkeletonBlock className="h-10 w-24 rounded-xl" />
				</div>
			</div>
			<div className="mt-4 rounded-xl border border-dashed border-[#E3EBF6] bg-[#FBFDFF] p-6 h-64 flex items-end justify-around gap-4">
				{[1, 2, 3, 4, 5, 6].map((bucket) => (
					<div key={bucket} className="flex flex-col items-center gap-2 w-20">
						<div className="w-16 flex items-end" style={{ height: `${25 + bucket * 12}%` }}>
							<SkeletonBlock className="w-full h-full rounded-t-md" />
						</div>
						<SkeletonBlock className="h-3 w-12" />
					</div>
				))}
			</div>
		</section>
	);
}
