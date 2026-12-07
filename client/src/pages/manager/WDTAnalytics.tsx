import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, BarChart3, BriefcaseBusiness, Clock3, Download, Filter, Layers3, TrendingUp, UserRound } from 'lucide-react';
import { downloadExcel, getUtilizationReport } from '../../lib/api';
import { calculateFte } from '../../utils/workloadCalculations';
import { formatDateISO } from '../employee/bperSubmissionStorage';
import { DashboardSkeleton } from '../../components/PortalSkeletons';
import { FTEBandChart } from '../../components/charts/FTECharts';
import { UniversalDownloadButton } from '../../components/common/UniversalDownloadButton';

type DepartmentFilter = 'All Departments' | string;

type UtilizationReport = {
  summary?: {
    totalHours?: number;
    totalSubmissions?: number;
    staffedHours?: number;
    staffedFte?: number;
    vacantHours?: number;
    vacantFte?: number;
    totalFte?: number;
    avgHoursPerSubmission?: number;
    approvalRatePct?: number;
  };
  statusCounts?: {
    approved?: number;
    underReview?: number;
    changesRequested?: number;
  };
  coreSupport?: {
    coreHours?: number;
    supportHours?: number;
    totalHours?: number;
  };
  standardMonthlyHours?: number;
  charts?: {
    byFrequency?: Array<{ label: string; hours: number }>;
    byProcess?: Array<{ label: string; hours: number }>;
    byEmployee?: Array<{ label: string; hours: number }>;
    byDepartment?: Array<{ label: string; hours: number; fte: number; utilizationPct: number; submissionCount: number }>;
    employeeFteData?: Array<{ label: string; fte: number }>;
  };
  vacancySummary?: {
    positionsCount?: number;
    totalHours?: number;
    fte?: number;
  };
  tables?: {
    recentSubmissions?: Array<{
      referenceId: string;
      employeeName: string;
      employeeId: string;
      department: string;
      totalHours: number;
      status: 'Under Review' | 'Approved' | 'Changes Requested';
      submittedAt: string;
    }>;
  };
};

function safeNumber(value: unknown, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function getStatusClass(status: 'Under Review' | 'Approved' | 'Changes Requested') {
  if (status === 'Approved') return 'bg-emerald-100 text-emerald-700 border-emerald-200';
  if (status === 'Changes Requested') return 'bg-amber-100 text-amber-700 border-amber-200';
  return 'bg-blue-100 text-blue-700 border-blue-200';
}

export default function WDTAnalyticsPage() {
  const categoryChartRef = useRef<HTMLElement>(null);
  const frequencyChartRef = useRef<HTMLElement>(null);
  const submissionsTableRef = useRef<HTMLElement>(null);
  const [departmentFilter, setDepartmentFilter] = useState<DepartmentFilter>('All Departments');
  const [report, setReport] = useState<UtilizationReport | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [isDownloading, setIsDownloading] = useState(false);

  async function loadReport(department: DepartmentFilter, blocking = false) {
    if (blocking || !report) {
      setIsLoading(true);
    }
    if (blocking) setError(null);
    try {
      const data = await getUtilizationReport(department);
      setReport(data);
    } catch (err: any) {
      if (blocking || !report) {
        setError(err?.message || 'Failed to load utilization report.');
      } else {
        console.warn('WDT background refresh failed (swallowed):', err?.message);
      }
    } finally {
      setIsLoading(false);
    }
  }

  useEffect(() => {
    loadReport(departmentFilter, true);
  }, [departmentFilter]);

  useEffect(() => {
    const refreshOnDataUpdate = () => {
      loadReport(departmentFilter);
    };

    const refreshInterval = window.setInterval(() => {
      loadReport(departmentFilter);
    }, 120_000);

    window.addEventListener('bper:data-updated', refreshOnDataUpdate as EventListener);
    window.addEventListener('bper:assumptions-updated', refreshOnDataUpdate as EventListener);

    return () => {
      window.clearInterval(refreshInterval);
      window.removeEventListener('bper:data-updated', refreshOnDataUpdate as EventListener);
      window.removeEventListener('bper:assumptions-updated', refreshOnDataUpdate as EventListener);
    };
  }, [departmentFilter]);

  const summary = report?.summary || {};
  const statusCounts = report?.statusCounts || {};
  const coreSupport = report?.coreSupport || {};

  const rawByFrequency = Array.isArray(report?.charts?.byFrequency) ? report!.charts!.byFrequency! : [];

  const FREQUENCY_ORDER_MAP: Record<string, number> = {
    'daily': 1,
    'weekly': 2,
    'fortnightly': 3,
    'monthly': 4,
    'quarterly': 5,
    'half yearly': 6,
    'half-yearly': 6,
    'annual': 7,
    'annually': 7,
    'yearly': 7,
    'as and when required': 8,
    'ad hoc': 8,
    'adhoc': 8,
  };

  const byFrequency = useMemo(() => {
    return [...rawByFrequency].sort((a, b) => {
      const keyA = (a.label || '').trim().toLowerCase();
      const keyB = (b.label || '').trim().toLowerCase();
      const rankA = FREQUENCY_ORDER_MAP[keyA] ?? 999;
      const rankB = FREQUENCY_ORDER_MAP[keyB] ?? 999;
      return rankA - rankB;
    });
  }, [rawByFrequency]);

  const maxFrequencyHours = useMemo(() => {
    return Math.max(...byFrequency.map((item) => safeNumber(item.hours)), 1);
  }, [byFrequency]);

  const byProcess = Array.isArray(report?.charts?.byProcess) ? report!.charts!.byProcess! : [];
  const byEmployee = Array.isArray(report?.charts?.byEmployee) ? report!.charts!.byEmployee! : [];
  const byDepartment = Array.isArray(report?.charts?.byDepartment) ? report!.charts!.byDepartment! : [];
  const recentRecords = Array.isArray(report?.tables?.recentSubmissions) ? report!.tables!.recentSubmissions! : [];

  const departments = useMemo(() => {
    const options = byDepartment.map((item) => item.label).filter(Boolean);
    return ['All Departments', ...Array.from(new Set(options)).sort((a, b) => (a as string).localeCompare(b as string))];
  }, [byDepartment]);

  const coreHours = safeNumber(coreSupport.coreHours);
  const supportHours = safeNumber(coreSupport.supportHours);
  const coreSupportTotal = safeNumber(coreSupport.totalHours) || coreHours + supportHours;
  const corePercent = coreSupportTotal === 0 ? 0 : (coreHours / coreSupportTotal) * 100;
  const supportPercent = coreSupportTotal === 0 ? 0 : (supportHours / coreSupportTotal) * 100;
  const totalFte = calculateFte(coreSupportTotal);

  // Build per-employee FTE data for band chart (using full named employee population if provided by API)
  const employeeFteData = Array.isArray(report?.charts?.employeeFteData) && report!.charts!.employeeFteData!.length > 0
    ? report!.charts!.employeeFteData!
    : byEmployee.map(item => ({ label: item.label, fte: calculateFte(safeNumber(item.hours)) }));

  async function handleExcelDownload() {
    setIsDownloading(true);
    setDownloadError(null);
    try {
      const params = departmentFilter !== 'All Departments' ? { department: departmentFilter } : undefined;
      await downloadExcel('/export/wdt-submissions', 'bper-wdt', params);
    } catch (err: any) {
      const msg = err?.message || 'Failed to download Excel report. Please ensure you have manager access.';
      console.error('Excel download failed:', msg);
      setDownloadError(msg);
    } finally {
      setIsDownloading(false);
    }
  }

  if (isLoading) {
    return <DashboardSkeleton />;
  }

  if (error) {
    return (
      <div className="rounded-2xl border border-red-200 bg-red-50 p-5 text-red-700">
        <div className="flex items-start gap-3">
          <AlertCircle className="mt-0.5 h-5 w-5" />
          <div>
            <p className="text-sm font-semibold">Unable to load WDT analytics</p>
            <p className="mt-1 text-xs">{error}</p>
            <button
              type="button"
              onClick={() => loadReport(departmentFilter)}
              className="mt-3 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100"
            >
              Retry
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4 animate-in fade-in duration-500">
      {downloadError && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs font-semibold text-red-700 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
            <span>{downloadError}</span>
          </div>
          <button
            type="button"
            onClick={() => setDownloadError(null)}
            className="text-red-500 hover:text-red-800 text-xs px-2 py-0.5 rounded"
          >
            Dismiss
          </button>
        </div>
      )}

      <section className="rounded-2xl border border-[#D9E4F2] bg-white p-5 shadow-[0_6px_18px_rgba(16,42,80,0.08)]">
        <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
          <div>
            <h1 className="text-3xl font-bold text-[#0F2649]">WDT Analytics</h1>
            <p className="mt-1 text-sm text-[#637F9F]">
              {safeNumber(summary.totalHours).toFixed(1)} total hours across {safeNumber(summary.totalSubmissions)} submissions
            </p>
          </div>

          <div className="flex items-center gap-2">
            <label className="relative w-full md:w-64">
              <Filter className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8CA0BA]" />
              <select
                value={departmentFilter}
                onChange={(event) => setDepartmentFilter(event.target.value)}
                className="h-11 w-full rounded-xl border border-[#D6E2F0] bg-white pl-10 pr-3 text-sm font-medium text-[#243A59] outline-none focus:border-[#6E97CB] focus:ring-2 focus:ring-[#D7E6F7]"
              >
                {departments.map((department) => (
                  <option key={department} value={department}>
                    {department}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              onClick={handleExcelDownload}
              disabled={isDownloading}
              className="inline-flex items-center gap-2 h-11 rounded-xl border border-[#D6E2F0] bg-white px-4 text-sm font-semibold text-[#243A59] hover:bg-[#F4F8FF] disabled:opacity-60 transition-colors"
            >
              <Download className="h-4 w-4" />
              {isDownloading ? 'Downloading...' : 'Excel'}
            </button>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
          <KpiCard icon={Clock3} label="Total Hours" value={safeNumber(summary.totalHours).toFixed(2)} helper="Total Organizational Workload" />
          <KpiCard icon={TrendingUp} label="Total FTE" value={calculateFte(safeNumber(summary.totalHours), Number(report?.standardMonthlyHours || (report as any)?.assumptions?.standardMonthlyHours || (report as any)?.summary?.standardMonthlyHours || 160)).toFixed(2)} helper={`Total Workload ÷ ${Number(report?.standardMonthlyHours || (report as any)?.assumptions?.standardMonthlyHours || (report as any)?.summary?.standardMonthlyHours || 160)}h baseline`} />
          <KpiCard icon={BriefcaseBusiness} label="Recorded Profiles" value={String(safeNumber(summary.totalSubmissions))} helper={`${safeNumber((report as any)?.collectionStatus?.recordedProfiles?.filledCount, safeNumber(summary.totalStaff))} Filled · ${safeNumber((report as any)?.collectionStatus?.recordedProfiles?.vacantCount, safeNumber(summary.vacantPositions))} Vacant`} />
          <KpiCard icon={BarChart3} label="Avg Hours / Profile" value={safeNumber(summary.avgHoursPerSubmission).toFixed(1)} helper="Operational workload average" />
          <KpiCard icon={Layers3} label="Employee Approval Rate" value={`${safeNumber(summary.approvalRatePct)}%`} helper={`${safeNumber((report as any)?.collectionStatus?.recordedProfiles?.filledCount, safeNumber(summary.totalStaff))} filled staff (${safeNumber((report as any)?.collectionStatus?.recordedProfiles?.vacantCount, safeNumber(summary.vacantPositions))} vacancies)`} />
        </div>
      </section>

      {/* Slide 1: WDT Scope Funnel & Slide 2: Global Collection Status */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Slide 1: Scope Funnel */}
        <article className="rounded-2xl border border-[#D9E4F2] bg-white p-5 shadow-[0_6px_16px_rgba(16,42,80,0.06)] flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-[#102846]">WDT™ Scope Coverage Funnel</h3>
              <span className="text-[11px] font-semibold text-[#1853A2] bg-[#EBF2FC] px-2.5 py-1 rounded-full border border-[#D3E3F8]">Slide 1 Specification</span>
            </div>
            <p className="mt-1 text-xs text-[#6E86A3]">Hierarchical roll-up of individual user entries to organizational process towers</p>
          </div>

          <div className="mt-5 grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-xl border border-[#BBF7D0] bg-[#F0FDF4] p-3 text-center">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[#16A34A]">Major Processes</p>
              <p className="mt-1 text-2xl font-extrabold text-[#15803D]">
                {((report as any)?.scopeFunnel?.majorProcessesCount ?? Math.max(1, departments.length - 1)).toLocaleString()}
              </p>
              <p className="mt-0.5 text-[10px] text-[#4ADE80]">Top-level towers</p>
            </div>
            <div className="rounded-xl border border-[#DDD6FE] bg-[#F5F3FF] p-3 text-center">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[#7C3AED]">Processes</p>
              <p className="mt-1 text-2xl font-extrabold text-[#6D28D9]">
                {((report as any)?.scopeFunnel?.processesCount ?? Math.max(1, Math.round(byProcess.length * 0.4))).toLocaleString()}
              </p>
              <p className="mt-0.5 text-[10px] text-[#A78BFA]">Functional blocks</p>
            </div>
            <div className="rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] p-3 text-center">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[#2563EB]">Sub Processes</p>
              <p className="mt-1 text-2xl font-extrabold text-[#1D4ED8]">
                {((report as any)?.scopeFunnel?.subProcessesCount ?? byProcess.length).toLocaleString()}
              </p>
              <p className="mt-0.5 text-[10px] text-[#60A5FA]">Granular tasks</p>
            </div>
            <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-center">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[#64748B]">Line Items</p>
              <p className="mt-1 text-2xl font-extrabold text-[#0F2649]">
                {((report as any)?.scopeFunnel?.lineItemsCount ?? safeNumber(summary.totalActivities, safeNumber(summary.totalSubmissions) * 10)).toLocaleString()}
              </p>
              <p className="mt-0.5 text-[10px] text-[#94A3B8]">Logged entries</p>
            </div>
          </div>
        </article>

        {/* Slide 2: Global Data Collection Status */}
        <article className="rounded-2xl border border-[#D9E4F2] bg-white p-5 shadow-[0_6px_16px_rgba(16,42,80,0.06)] flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-[#102846]">Data Collection Status</h3>
              <span className="text-[11px] font-semibold text-[#1853A2] bg-[#EBF2FC] px-2.5 py-1 rounded-full border border-[#D3E3F8]">Slide 2 Specification</span>
            </div>
            <p className="mt-1 text-xs text-[#6E86A3]">Roster workflow completion status across in-scope personnel</p>
          </div>

          <div className="mt-5 grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] p-3 text-center">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[#475569]">Target in Scope</p>
              <p className="mt-1 text-2xl font-extrabold text-[#0F2649]">
                {(report as any)?.collectionStatus?.targetInScope?.count ?? 500}
              </p>
              <p className="mt-0.5 text-[10px] text-[#64748B]">Organizational target headcount</p>
              <p className="mt-1 text-[11px] font-bold text-[#0F2649]">100%</p>
            </div>
            <div className="rounded-xl border border-[#BAE6FD] bg-[#F0F9FF] p-3 text-center">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[#0284C7]">WDT Profiles Recorded</p>
              <p className="mt-1 text-2xl font-extrabold text-[#0369A1]">
                {(report as any)?.collectionStatus?.recordedProfiles?.count ?? safeNumber(summary.totalSubmissions)}
              </p>
              <p className="mt-0.5 text-[10px] text-[#0284C7]">
                {safeNumber((report as any)?.collectionStatus?.recordedProfiles?.filledCount, safeNumber(summary.totalStaff))} Filled · {safeNumber((report as any)?.collectionStatus?.recordedProfiles?.vacantCount, safeNumber(summary.vacantPositions))} Vacant
              </p>
              <p className="mt-1 text-[11px] font-bold text-[#0284C7]">
                {(report as any)?.collectionStatus?.recordedProfiles?.pct ?? 0}%
              </p>
            </div>
            <div className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] p-3 text-center">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[#059669]">Filled Employee Profiles</p>
              <p className="mt-1 text-2xl font-extrabold text-[#047857]">
                {(report as any)?.collectionStatus?.filledEmployees?.count ?? safeNumber(summary.totalStaff)}
              </p>
              <p className="mt-0.5 text-[10px] text-[#059669]">Named employees with WDT hours</p>
              <p className="mt-1 text-[11px] font-bold text-[#059669]">
                {(report as any)?.collectionStatus?.filledEmployees?.pct ?? 0}%
              </p>
            </div>
            <div className="rounded-xl border border-[#FED7AA] bg-[#FFF7ED] p-3 text-center">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[#EA580C]">Target Not Represented</p>
              <p className="mt-1 text-2xl font-extrabold text-[#C2410C]">
                {(report as any)?.collectionStatus?.targetNotRepresented?.count ?? 0}
              </p>
              <p className="mt-0.5 text-[10px] text-[#EA580C]">Remaining against target</p>
              <p className="mt-1 text-[11px] font-bold text-[#EA580C]">
                {(report as any)?.collectionStatus?.targetNotRepresented?.pct ?? 0}%
              </p>
            </div>
          </div>
        </article>
      </section>

      <section className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <article ref={categoryChartRef} className="rounded-2xl border border-[#D9E4F2] bg-white p-4 shadow-[0_6px_16px_rgba(16,42,80,0.06)]">
          <div className="flex items-center justify-between">
            <h3 className="text-lg font-bold text-[#102846]">Hours by Category</h3>
            <UniversalDownloadButton
              targetRef={categoryChartRef}
              isChart={true}
              title="Hours by Category Chart"
              filename="hours-by-category"
              getData={() => [
                { Category: 'Core Activities', Hours: safeNumber(coreSupport.coreHours), Percentage: `${corePercent}%` },
                { Category: 'Support Activities', Hours: safeNumber(coreSupport.supportHours), Percentage: `${supportPercent}%` }
              ]}
            />
          </div>
          <p className="mt-1 text-xs text-[#6E86A3]">Core and support distribution from submissions</p>

          <div className="mt-4 grid grid-cols-[112px_1fr] items-center gap-4">
            <div
              className="h-28 w-28 rounded-full"
              style={{
                background: `conic-gradient(#1E5EA9 ${corePercent}%, #61A5FA ${corePercent}% ${corePercent + supportPercent}%, #DCE8F7 0)`,
              }}
            >
              <div className="m-4 h-20 w-20 rounded-full border border-[#E3ECF8] bg-white flex items-center justify-center text-xs font-semibold text-[#5B7596]">
                Split
              </div>
            </div>

            <div className="space-y-2.5">
              <LegendRow label="Core Activities" value={safeNumber(coreSupport.coreHours).toFixed(2)} colorClass="bg-[#1E5EA9]" standardMonthlyHours={report?.standardMonthlyHours} />
              <LegendRow label="Support Activities" value={safeNumber(coreSupport.supportHours).toFixed(2)} colorClass="bg-[#61A5FA]" standardMonthlyHours={report?.standardMonthlyHours} />
            </div>
          </div>
        </article>

        <article ref={frequencyChartRef} className="rounded-2xl border border-[#D9E4F2] bg-white p-4 shadow-[0_6px_16px_rgba(16,42,80,0.06)]">
          <div className="flex items-center justify-between">
            <h3 className="text-lg font-bold text-[#102846]">Hours by Frequency</h3>
            <UniversalDownloadButton
              targetRef={frequencyChartRef}
              isChart={true}
              title="Hours by Frequency Chart"
              filename="hours-by-frequency"
              getData={() => byFrequency.map(f => ({
                'Frequency': f.label,
                'Hours': Number((f.hours || 0).toFixed(2))
              }))}
            />
          </div>
          <p className="mt-1 text-xs text-[#6E86A3]">Workload concentration across reporting frequencies</p>

          <div className="mt-4 space-y-3">
            {byFrequency.length === 0 ? (
              <EmptyChartState />
            ) : (
              byFrequency.map((item, idx) => {
                return (
                  <BarRow
                    key={item.label || idx}
                    label={item.label}
                    value={safeNumber(item.hours)}
                    widthPercent={(safeNumber(item.hours) / maxFrequencyHours) * 100}
                    colorClass="bg-[#2F6DB5]"
                    standardMonthlyHours={report?.standardMonthlyHours}
                  />
                );
              })
            )}
          </div>
        </article>
      </section>

      <section className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <article className="rounded-2xl border border-[#D9E4F2] bg-white p-4 shadow-[0_6px_16px_rgba(16,42,80,0.06)]">
          <div className="flex items-start justify-between">
            <div>
              <h3 className="text-lg font-bold text-[#102846]">Top Employees by Hours</h3>
              <p className="text-xs text-[#6E86A3]">Ranked by active named operational staff</p>
            </div>
            {report?.vacancySummary && (
              <span className="inline-flex items-center rounded-lg bg-blue-50 border border-blue-200 px-2.5 py-1 text-xs font-semibold text-blue-700">
                {report.vacancySummary.positionsCount || 0} Vacancies ({safeNumber(report.vacancySummary.totalHours).toFixed(2)} hrs)
              </span>
            )}
          </div>
          <div className="mt-4 space-y-3">
            {byEmployee.length === 0 ? (
              <EmptyChartState />
            ) : (
              byEmployee.map((item, idx) => {
                const max = byEmployee[0]?.hours || 1;
                return (
                  <BarRow
                    key={item.label || idx}
                    label={item.label}
                    value={safeNumber(item.hours)}
                    widthPercent={(safeNumber(item.hours) / max) * 100}
                    colorClass="bg-[#3F8BD7]"
                    icon={UserRound}
                  />
                );
              })
            )}
          </div>
        </article>

        <article className="rounded-2xl border border-[#D9E4F2] bg-white p-4 shadow-[0_6px_16px_rgba(16,42,80,0.06)]">
          <h3 className="text-lg font-bold text-[#102846]">Top Processes by Hours</h3>
          <div className="mt-4 space-y-3">
            {byProcess.length === 0 ? (
              <EmptyChartState />
            ) : (
              byProcess.map((item, idx) => {
                const max = byProcess[0]?.hours || 1;
                return (
                  <BarRow
                    key={item.label || idx}
                    label={item.label}
                    value={safeNumber(item.hours)}
                    widthPercent={(safeNumber(item.hours) / max) * 100}
                    colorClass="bg-[#4A86C5]"
                  />
                );
              })
            )}
          </div>
        </article>
      </section>

      <section ref={submissionsTableRef} className="rounded-2xl border border-[#D9E4F2] bg-white shadow-[0_6px_16px_rgba(16,42,80,0.06)] overflow-hidden">
        <div className="flex items-center justify-between border-b border-[#E3EBF6] px-5 py-3.5">
          <h3 className="text-lg font-bold text-[#102846]">Recent Submissions</h3>
          <div className="flex items-center gap-2">
            <StatusPill label="Under Review" value={safeNumber(statusCounts.underReview)} tone="blue" />
            <StatusPill label="Approved" value={safeNumber(statusCounts.approved)} tone="green" />
            <StatusPill label="Changes Requested" value={safeNumber(statusCounts.changesRequested)} tone="amber" />
            <UniversalDownloadButton
              targetRef={submissionsTableRef}
              isChart={false}
              title="Recent Submissions Table"
              filename="recent-wdt-submissions"
              getData={() => recentRecords.map(r => ({
                'Form ID': r.referenceId,
                'Employee Name': r.employeeName,
                'Employee ID': r.employeeId,
                'Department': r.department,
                'Total Hours': safeNumber(r.totalHours).toFixed(1),
                'Status': r.status,
                'Submission Date': r.submittedAt ? formatDateISO(r.submittedAt) : '—'
              }))}
            />
          </div>
        </div>

        <div className="bper-table-container">
          <table className="w-full min-w-[780px] border-collapse text-left">
            <thead>
              <tr className="bg-[#F5F8FD] text-[11px] font-bold uppercase tracking-[0.08em] text-[#557193] border-b border-[#E3EAF4]">
                <th className="px-5 py-3.5 whitespace-nowrap min-w-[140px]">Form ID</th>
                <th className="px-5 py-3.5 whitespace-nowrap min-w-[180px]">Employee</th>
                <th className="px-5 py-3.5 whitespace-nowrap min-w-[160px]">Department</th>
                <th className="px-5 py-3.5 whitespace-nowrap min-w-[100px]">Hours</th>
                <th className="px-5 py-3.5 whitespace-nowrap min-w-[120px]">Status</th>
                <th className="px-5 py-3.5 whitespace-nowrap min-w-[120px]">Date</th>
              </tr>
            </thead>
            <tbody>
              {recentRecords.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-8 text-center text-sm text-[#6E86A3]">
                    No submissions available for this filter.
                  </td>
                </tr>
              ) : (
                recentRecords.map((record) => (
                  <tr key={record.referenceId} className="border-b border-[#E8EEF7] last:border-b-0">
                    <td className="px-5 py-3.5 text-sm font-semibold text-[#1A5CA8]">{record.referenceId}</td>
                    <td className="px-5 py-3.5 text-sm font-semibold text-[#1A3556]">{record.employeeName}</td>
                    <td className="px-5 py-3.5 text-sm text-[#4F6785]">{record.department}</td>
                    <td className="px-5 py-3.5 text-sm font-semibold text-[#0E2646]">{safeNumber(record.totalHours).toFixed(1)}</td>
                    <td className="px-5 py-3.5">
                      <span className={`inline-flex rounded-md border px-2 py-1 text-xs font-semibold ${getStatusClass(record.status)}`}>
                        {record.status}
                      </span>
                    </td>
                    <td className="px-5 py-3.5 text-sm text-[#4F6785]">{formatDateISO(record.submittedAt)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {employeeFteData.length > 0 && (
        <section className="rounded-2xl border border-[#D9E4F2] bg-white p-4 shadow-[0_6px_16px_rgba(16,42,80,0.06)]">
          <h3 className="text-lg font-bold text-[#102846]">Employee Capacity Distribution</h3>
          <p className="mt-1 text-xs text-[#6E86A3]">{`Distribution of employees by capacity utilization, based on a ${Number(report?.standardMonthlyHours || (report as any)?.assumptions?.standardMonthlyHours || (report as any)?.summary?.standardMonthlyHours || 160)}-hour monthly baseline.`}</p>
          <div className="mt-4">
            <FTEBandChart data={employeeFteData} height={200} />
          </div>
        </section>
      )}
    </div>
  );
}

function KpiCard({
  icon: Icon,
  label,
  value,
  helper,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
  helper: string;
}) {
  return (
    <article className="rounded-xl border border-[#DCE7F4] bg-[#F8FBFF] p-3.5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#7D94B1]">{label}</p>
          <p className="mt-1 text-2xl font-bold text-[#112A4E]">{value}</p>
          <p className="mt-1 text-xs text-[#7088A4]">{helper}</p>
        </div>
        <div className="h-9 w-9 rounded-lg border border-[#D8E4F4] bg-white flex items-center justify-center text-[#376EB4]">
          <Icon className="h-4 w-4" />
        </div>
      </div>
    </article>
  );
}

function LegendRow({
  label,
  value,
  colorClass,
  standardMonthlyHours = 160
}: {
  label: string;
  value: string;
  colorClass: string;
  standardMonthlyHours?: number;
}) {
  const baseline = Number(standardMonthlyHours) > 0 ? Number(standardMonthlyHours) : 160;
  const fte = Number(value) / baseline;
  return (
    <div className="flex flex-col justify-center rounded-lg border border-[#E3EBF7] bg-[#F9FBFF] px-3 py-2.5">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className={`h-2.5 w-2.5 rounded-full ${colorClass}`} />
          <span className="text-sm font-medium text-[#355173]">{label}</span>
        </div>
        <span className="text-sm font-semibold text-[#102846]">{value}h</span>
      </div>
      <div className="mt-1 flex items-center justify-between">
        <div className="pl-4 text-xs font-semibold text-[#6E86A3]">
          {label.replace(' Activities', '')} FTE
        </div>
        <div className="text-xs font-bold text-[#4B6889]">
          {fte.toFixed(2)}
        </div>
      </div>
    </div>
  );
}

function BarRow({
  label,
  value,
  widthPercent,
  colorClass,
  icon: Icon,
  standardMonthlyHours = 160
}: {
  label: string;
  value: number;
  widthPercent: number;
  colorClass: string;
  icon?: React.ComponentType<{ className?: string }>;
  key?: React.Key;
  standardMonthlyHours?: number;
}) {
  const baseline = Number(standardMonthlyHours) > 0 ? Number(standardMonthlyHours) : 160;
  const fte = value / baseline;
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2 text-sm">
        <div className="inline-flex items-center gap-1.5 min-w-0">
          {Icon ? <Icon className="h-3.5 w-3.5 text-[#6A83A3]" /> : null}
          <span className="truncate text-[#355173]">{label}</span>
        </div>
        <div className="text-right whitespace-nowrap">
          <span className="font-semibold text-[#102846]">{value.toFixed(1)}h</span>
          <span className="font-bold text-[#718BAB]"> / {fte.toFixed(2)} FTE</span>
        </div>
      </div>
      <div className="h-2.5 rounded-full bg-[#E7EEF8] overflow-hidden">
        <div className={`h-full rounded-full ${colorClass}`} style={{ width: `${Math.max(8, widthPercent)}%` }} />
      </div>
    </div>
  );
}

function EmptyChartState() {
  return <div className="rounded-xl border border-dashed border-[#DCE6F3] py-8 text-center text-sm text-[#8BA0BA]">No data</div>;
}

function StatusPill({ label, value, tone }: { label: string; value: number; tone: 'blue' | 'green' | 'amber' }) {
  const className =
    tone === 'green'
      ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
      : tone === 'amber'
        ? 'border-amber-200 bg-amber-50 text-amber-700'
        : 'border-blue-200 bg-blue-50 text-blue-700';

  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold ${className}`}>
      {label}
      <span className="rounded-full bg-white/70 px-1.5 py-0.5 text-[10px] font-bold">{value}</span>
    </span>
  );
}
