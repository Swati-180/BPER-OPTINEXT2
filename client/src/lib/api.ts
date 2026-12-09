/**
 * Production API utility for BPER-OPTINEXT2
 * Centralizes authentication headers and error handling.
 */

const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000';
import * as XLSX from 'xlsx';
import { clearAuthUser, loadAuthUser, loadTenantContext } from './authStorage';
import { queryCache, DEFAULT_STALE_TIME_MS, STATIC_STALE_TIME_MS, type QueryCacheOptions } from './queryCache';

const BASE_URL = `${API_BASE_URL}/api`;

// Debounce guard: prevent multiple rapid auth clears from concurrent 401 responses
let _lastAuthClearTime = 0;
const AUTH_CLEAR_DEBOUNCE_MS = 3000;

function debouncedClearAuth() {
  const now = Date.now();
  if (now - _lastAuthClearTime < AUTH_CLEAR_DEBOUNCE_MS) return;
  _lastAuthClearTime = now;
  clearAuthUser();
}

export async function apiFetch(endpoint: string, options: RequestInit = {}) {
  const token = localStorage.getItem('bper.auth.token');
  const tenant = loadTenantContext();
  const authUser = loadAuthUser();
  const companyId = tenant?.companyId || (authUser as any)?.companyId;
  const projectId = tenant?.projectId || (authUser as any)?.projectId;
  
  const headers = {
    'Content-Type': 'application/json',
    ...(token ? { 'Authorization': `Bearer ${token}` } : {}),
    ...(companyId ? { 'x-company-id': companyId } : {}),
    ...(projectId ? { 'x-project-id': projectId } : {}),
    ...options.headers,
  };

  try {
    const response = await fetch(`${BASE_URL}${endpoint}`, { ...options, headers });
    
    // Handle 401 only when the user had a token — prevents spurious logouts
    // from background polling or race conditions during server restarts.
    if (response.status === 401 && token) {
      console.warn(`API 401 on ${endpoint}: Session expired or unauthorized.`);
      debouncedClearAuth();
      throw new Error('Unauthorized');
    }

    if (response.status === 403 && token && typeof window !== 'undefined') {
      response
        .clone()
        .json()
        .then((errData: any) => {
          if (errData?.code === 'PASSWORD_CHANGE_REQUIRED') {
            window.dispatchEvent(new CustomEvent('bper:password-change-required'));
            return;
          }
          if (!tenant?.projectId) return;
          const msg = String(errData?.message || '').toLowerCase();
          if (
            msg.includes('membership in this project') ||
            msg.includes('project admin access in this company has been revoked') ||
            msg.includes('project is archived')
          ) {
            window.dispatchEvent(
              new CustomEvent('bper:project-access-revoked', {
                detail: { projectId: tenant.projectId, message: errData?.message },
              })
            );
          }
        })
        .catch(() => null);
    }

    return response;
  } catch (error: any) {
    // Network errors (ECONNREFUSED, timeouts) should NOT clear auth.
    // Only re-throw so callers can handle them gracefully.
    if (error?.message === 'Unauthorized') {
      throw error;
    }
    console.error(`API Fetch Error [${endpoint}]:`, error);
    throw error;
  }
}

export async function apiGetJson<T>(endpoint: string, cacheOptions?: QueryCacheOptions): Promise<T> {
  const tenant = loadTenantContext();
  const authUser = loadAuthUser();
  const companyId = tenant?.companyId || (authUser as any)?.companyId || 'default';
  const projectId = tenant?.projectId || (authUser as any)?.projectId || 'default';
  const scopedCacheKey = `${companyId}::${projectId}::${endpoint}`;
  return queryCache.fetchWithCache<T>(
    scopedCacheKey,
    async () => {
      const response = await apiFetch(endpoint);
      const contentType = response.headers.get('content-type') || '';
      const data = contentType.includes('application/json')
        ? await response.json().catch(() => null)
        : null;

      if (!response.ok) {
        const message = data?.message || `Request failed with status ${response.status}`;
        console.error(`API Error [${endpoint}]:`, { status: response.status, message, data });
        throw new Error(message);
      }

      return data as T;
    },
    cacheOptions
  );
}

export function getDashboardReport(department?: string) {
  const query = department && department !== 'All Departments'
    ? `?department=${encodeURIComponent(department)}`
    : '';
  return apiGetJson<any>(`/reports/dashboard${query}`);
}

export function getUtilizationReport(department?: string) {
  const query = department && department !== 'All Departments'
    ? `?department=${encodeURIComponent(department)}`
    : '';
  return apiGetJson<any>(`/reports/utilization${query}`);
}

export function getFteSummaryReport(department?: string) {
  const query = department && department !== 'All Departments'
    ? `?department=${encodeURIComponent(department)}`
    : '';
  return apiGetJson<any>(`/reports/fte-summary${query}`);
}

export function getFteConsolidationSummaryReport(department?: string) {
  const query = department && department !== 'All Departments'
    ? `?department=${encodeURIComponent(department)}`
    : '';
  return apiGetJson<any>(`/reports/fte-consolidation-summary${query}`);
}

export function getFitmentSummaryReport(department?: string) {
  const query = department && department !== 'All Departments'
    ? `?department=${encodeURIComponent(department)}`
    : '';
  return apiGetJson<any>(`/reports/fitment-summary${query}`);
}

export function getEmployeeFitment(employeeId: string) {
  return apiGetJson<any>(`/fitment/${encodeURIComponent(employeeId)}`);
}

export async function updateEmployeeFitment(employeeId: string, parameters: any[]) {
  const response = await apiFetch('/fitment', {
    method: 'POST',
    body: JSON.stringify({ employeeId, parameters })
  });
  const contentType = response.headers.get('content-type') || '';
  const data = contentType.includes('application/json')
    ? await response.json().catch(() => null)
    : null;
  if (!response.ok) {
    throw new Error(data?.message || 'Failed to save fitment profile');
  }
  return data;
}

// Phase 9: Deep Analysis Reports
export function getFteAnalysisReport(
  department?: string,
  options?: {
    includeActivities?: boolean;
    page?: number;
    limit?: number;
    search?: string;
    tower?: string;
    process?: string;
    subProcess?: string;
    export?: boolean;
  }
) {
  const params = new URLSearchParams();
  if (department && department !== 'All Departments') {
    params.set('department', department);
  }
  if (options?.includeActivities) {
    params.set('includeActivities', 'true');
  }
  if (options?.page) {
    params.set('page', String(options.page));
  }
  if (options?.limit) {
    params.set('limit', String(options.limit));
  }
  if (options?.search) {
    params.set('search', options.search);
  }
  if (options?.tower) {
    params.set('tower', options.tower);
  }
  if (options?.process) {
    params.set('process', options.process);
  }
  if (options?.subProcess) {
    params.set('subProcess', options.subProcess);
  }
  if (options?.export) {
    params.set('export', 'true');
  }
  const queryString = params.toString() ? `?${params.toString()}` : '';
  return apiGetJson<any>(`/reports/fte-analysis${queryString}`);
}

export function getConsolidationAnalysisReport(department?: string) {
  const query = department && department !== 'All Departments'
    ? `?department=${encodeURIComponent(department)}`
    : '';
  return apiGetJson<any>(`/reports/consolidation-analysis${query}`);
}

export function getFitmentAnalysisReport() {
  return apiGetJson<any>('/reports/fitment-analysis');
}

export function getWorkforceCapacityReport(department?: string, gradePerspective: 'historical' | 'current' = 'historical') {
  const params = new URLSearchParams();
  if (department && department !== 'All Departments') params.set('department', department);
  if (gradePerspective) params.set('gradePerspective', gradePerspective);
  const query = params.toString() ? `?${params.toString()}` : '';
  return apiGetJson<any>(`/reports/workforce-capacity${query}`);
}

export function getUtilizationAnalysisReport(department?: string) {
  const query = department && department !== 'All Departments'
    ? `?department=${encodeURIComponent(department)}`
    : '';
  return apiGetJson<any>(`/reports/utilization-analysis${query}`);
}

// Process Management - Activities API

export interface TaxonomyItem {
  _id?: string;
  majorProcess: string;
  process: string;
  subProcesses: string[];
  department?: string;
}
export interface Tower {
  name: string;
  processCount: number;
}

export interface Process {
  name: string;
  activityCount: number;
}

export interface Activity {
  _id: string;
  name: string;
  isCustom: boolean;
  automationPotential: string;
  addedBy?: string;
  description?: string;
}

export interface SearchActivity {
  _id: string;
  name: string;
  department: { name: string };
  tower: { name: string };
  process: { name: string };
  isCustom: boolean;
  automationPotential: string;
}

export async function getTowersForDepartment(deptId: string): Promise<Tower[]> {
  return apiGetJson<Tower[]>(`/activities/towers/${encodeURIComponent(deptId)}`);
}

export async function getProcessesForTower(towerId: string): Promise<Process[]> {
  return apiGetJson<Process[]>(`/activities/processes/${encodeURIComponent(towerId)}`);
}

export async function getActivitiesForProcess(tower: string, process: string): Promise<Activity[]> {
  const query = `?tower=${encodeURIComponent(tower)}&process=${encodeURIComponent(process)}`;
  return apiGetJson<Activity[]>(`/activities/list${query}`);
}

export async function searchActivities(searchTerm: string, deptId?: string): Promise<SearchActivity[]> {
  const query = deptId 
    ? `?q=${encodeURIComponent(searchTerm || '')}&deptId=${encodeURIComponent(deptId)}`
    : `?q=${encodeURIComponent(searchTerm || '')}`;
  return apiGetJson<SearchActivity[]>(`/activities/search${query}`);
}

export async function getTaxonomyProcesses(deptId?: string, cacheOptions?: QueryCacheOptions): Promise<any[]> {
  const query = deptId && deptId !== 'All' ? `?department=${encodeURIComponent(deptId)}` : '';
  return apiGetJson<any[]>(`/taxonomy/processes${query}`, cacheOptions);
}

function invalidateTaxonomyCache() {
  try {
    queryCache.invalidateMatching(/.*(\/taxonomy\/|\/activities\/).*/);
  } catch {
    // Cache invalidation is best-effort.
  }
}

export async function createCustomActivity(payload: {
  departmentId: string;
  towerId: string;
  processId: string;
  name: string;
  description?: string;
  automationPotential?: string;
  notes?: string;
}): Promise<{ message: string; activity: any }> {
  const response = await apiFetch('/activities/custom', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

  const contentType = response.headers.get('content-type') || '';
  const data = contentType.includes('application/json')
    ? await response.json().catch(() => null)
    : null;

  if (!response.ok) {
    throw new Error(data?.message || 'Failed to create custom activity');
  }

  invalidateTaxonomyCache();
  return data;
}

export async function createCustomTower(payload: {
  departmentId: string;
  name: string;
}): Promise<{ message: string; tower: Tower }> {
  const response = await apiFetch('/activities/tower/custom', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

  const contentType = response.headers.get('content-type') || '';
  const data = contentType.includes('application/json')
    ? await response.json().catch(() => null)
    : null;

  if (!response.ok) {
    throw new Error(data?.message || 'Failed to create tower');
  }

  invalidateTaxonomyCache();
  return data;
}

export async function createCustomProcess(payload: {
  towerId: string;
  departmentId: string;
  name: string;
}): Promise<{ message: string; process: Process }> {
  const response = await apiFetch('/activities/process/custom', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

  const contentType = response.headers.get('content-type') || '';
  const data = contentType.includes('application/json')
    ? await response.json().catch(() => null)
    : null;

  if (!response.ok) {
    throw new Error(data?.message || 'Failed to create process');
  }

  invalidateTaxonomyCache();
  return data;
}

// CSV Export Helper
export function exportToCSV(data: any[], filename: string, headers?: string[]) {
  if (!data || data.length === 0) {
    console.error('No data to export');
    return;
  }

  const keys = headers || Object.keys(data[0]);
  const csv = [
    keys.join(','),
    ...data.map((row) =>
      keys
        .map((key) => {
          const value = row[key];
          if (value === null || value === undefined) return '';
          const str = String(value);
          return str.includes(',') || str.includes('"') || str.includes('\n')
            ? `"${str.replace(/"/g, '""')}"`
            : str;
        })
        .join(',')
    ),
  ].join('\n');

  const blob = new Blob([csv], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${filename}-${new Date().toISOString().split('T')[0]}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

// Frontend Excel Export Helper using xlsx
export function exportToExcelClient(data: any[], filename: string, headers?: string[]) {
  if (!data || data.length === 0) {
    console.error('No data to export');
    return;
  }

  // Filter out any metadata fields starting with underscore (like _id) if we want, or just leave as is
  const ws = XLSX.utils.json_to_sheet(data);
  if (headers && headers.length > 0) {
    XLSX.utils.sheet_add_aoa(ws, [headers], { origin: 'A1' });
  }

  const colKeys = headers && headers.length > 0 ? headers : Object.keys(data[0] || {});
  ws['!cols'] = colKeys.map((key) => {
    let maxLen = key.length;
    for (const row of data) {
      const val = row?.[key];
      const len = val === null || val === undefined ? 0 : String(val).length;
      if (len > maxLen) maxLen = len;
    }
    return { wch: Math.min(44, Math.max(14, maxLen + 4)) };
  });

  if (ws['!ref']) {
    ws['!autofilter'] = { ref: ws['!ref'] };
  }
  (ws as any)['!views'] = [{ state: 'frozen', xSplit: 0, ySplit: 1, topLeftCell: 'A2', activePane: 'bottomLeft' }];
  ws['!rows'] = [{ hpt: 24 }];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');

  // Generate file and trigger download
  const dateStr = new Date().toISOString().split('T')[0];
  XLSX.writeFile(wb, `${filename}-${dateStr}.xlsx`);
}

/**
 * Download an Excel file from an API export endpoint.
 * @param endpoint - API path, e.g. '/export/wdt-submissions'
 * @param filename - suggested download filename (without extension)
 * @param queryParams - optional query string parameters
 */
export async function downloadExcel(endpoint: string, filename: string, queryParams?: Record<string, string>) {
  const token = localStorage.getItem('bper.auth.token');
  const qs = queryParams ? '?' + new URLSearchParams(queryParams).toString() : '';
  const url = `${API_BASE_URL}/api${endpoint}${qs}`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 45000);

  let response: Response;
  try {
    response = await fetch(url, {
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      signal: controller.signal,
    });
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw new Error('Export request timed out after 45 seconds. Please try again.');
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }

  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data?.message || `Export failed (${response.status})`);
  }

  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  const dateStr = new Date().toISOString().slice(0, 10);
  link.download = `${filename}-${dateStr}.xlsx`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(objectUrl);
}

export interface ActivityRequestItem {
  _id: string;
  employee: {
    userId?: string;
    name: string;
    email: string;
    department?: string;
    designation?: string;
    tower?: string;
  };
  majorProcess: string;
  process: string;
  activityName: string;
  justification: string;
  status: 'Pending' | 'Approved' | 'Rejected';
  reviewedBy?: {
    userId?: string;
    name?: string;
    email?: string;
  };
  reviewedAt?: string;
  adminRemarks?: string;
  rejectionReason?: string;
  createdAt: string;
  updatedAt: string;
}

async function parseApiResponse<T>(response: Response, defaultErrMsg: string): Promise<T> {
  const contentType = response.headers.get('content-type') || '';
  const isJson = contentType.includes('application/json');
  const data = isJson ? await response.json().catch(() => null) : null;

  if (!response.ok) {
    const errorText = !isJson ? await response.text().catch(() => '') : '';
    const message = data?.message || errorText || `${defaultErrMsg} (Status ${response.status})`;
    throw new Error(message);
  }

  return (data || {}) as T;
}

export async function submitActivityRequest(data: {
  majorProcess: string;
  process: string;
  activityName: string;
  justification: string;
  department?: string;
}): Promise<{ message: string; request: ActivityRequestItem }> {
  const response = await apiFetch('/activity-requests', {
    method: 'POST',
    body: JSON.stringify(data),
  });
  return parseApiResponse<{ message: string; request: ActivityRequestItem }>(response, 'Failed to submit activity request.');
}

export function getMyActivityRequests(): Promise<ActivityRequestItem[]> {
  return apiGetJson<ActivityRequestItem[]>('/activity-requests/my');
}

export function getAdminActivityRequests(status?: string, search?: string): Promise<ActivityRequestItem[]> {
  const params = new URLSearchParams();
  if (status && status !== 'All') params.append('status', status);
  if (search && search.trim()) params.append('search', search.trim());
  const qs = params.toString() ? `?${params.toString()}` : '';
  return apiGetJson<ActivityRequestItem[]>(`/activity-requests/admin${qs}`);
}

export async function approveActivityRequest(id: string, remarks?: string): Promise<{ message: string; request: ActivityRequestItem }> {
  const response = await apiFetch(`/activity-requests/${id}/approve`, {
    method: 'PATCH',
    body: JSON.stringify({ remarks }),
  });
  return parseApiResponse<{ message: string; request: ActivityRequestItem }>(response, 'Failed to approve activity request.');
}

export async function rejectActivityRequest(id: string, reason: string, remarks?: string): Promise<{ message: string; request: ActivityRequestItem }> {
  const response = await apiFetch(`/activity-requests/${id}/reject`, {
    method: 'PATCH',
    body: JSON.stringify({ reason, remarks }),
  });
  return parseApiResponse<{ message: string; request: ActivityRequestItem }>(response, 'Failed to reject activity request.');
}

export interface ProcessCategoryMapping {
  majorProcess: string;
  category: 'core' | 'support';
}

export interface OrganizationAssumptions {
  key: string;
  scenarioAssumptions: {
    efficiencyFactor: number;
    costPerFteLakhs: number;
  };
  screeningSettings: {
    standardMonthlyHours: number;
    workingDaysPerMonth?: number;
    screeningThresholdHours: number;
    screeningKeywords: string[];
  };
  inviteSettings?: {
    expiryDays: number;
  };
  processCategoryMappings?: ProcessCategoryMapping[];
  unmappedProcesses?: string[];
  isDefault: boolean;
  updatedAt?: string | null;
  updatedBy?: string | null;
}

export interface UpdateAssumptionsPayload {
  scenarioAssumptions?: {
    efficiencyFactor?: number;
    costPerFteLakhs?: number;
  };
  screeningSettings?: {
    standardMonthlyHours?: number;
    workingDaysPerMonth?: number;
    screeningThresholdHours?: number;
    screeningKeywords?: string[];
  };
  inviteSettings?: {
    expiryDays?: number;
  };
  processCategoryMappings?: ProcessCategoryMapping[];
  unmappedProcesses?: string[];
}

export function getOrganizationAssumptions(): Promise<OrganizationAssumptions> {
  return apiGetJson<OrganizationAssumptions>('/config/assumptions');
}

export async function updateOrganizationAssumptions(
  payload: UpdateAssumptionsPayload
): Promise<{ message: string; data?: OrganizationAssumptions; rolledBack?: boolean; error?: string }> {
  const response = await apiFetch('/config/assumptions', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
  return parseApiResponse<{ message: string; data?: OrganizationAssumptions; rolledBack?: boolean; error?: string }>(
    response,
    'Failed to update organization assumptions.'
  );
}

export { queryCache };

export interface WdtFormDraftData {
  _id?: string;
  currentStep: number;
  payload: any;
  clientUpdatedAt: number;
  updatedAt?: string;
}

export async function getWdtDraft(month?: number, year?: number): Promise<WdtFormDraftData | null> {
  const qs = month && year ? `?month=${month}&year=${year}` : '';
  const res = await apiFetch(`/wdt/draft${qs}`);
  if (!res.ok) return null;
  const data = await res.json().catch(() => null);
  return data?.draft || null;
}

export async function saveWdtDraft(draft: {
  currentStep: number;
  payload: any;
  clientUpdatedAt: number;
  month?: number;
  year?: number;
}): Promise<{ ok: boolean; status: number; draft?: WdtFormDraftData; message?: string }> {
  const res = await apiFetch('/wdt/draft', {
    method: 'PUT',
    body: JSON.stringify(draft),
  });
  const data = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, draft: data?.draft, message: data?.message };
}

export async function deleteWdtDraft(month?: number, year?: number): Promise<boolean> {
  const qs = month && year ? `?month=${month}&year=${year}` : '';
  const res = await apiFetch(`/wdt/draft${qs}`, { method: 'DELETE' });
  return res.ok;
}

export async function requestWdtEditAccess(
  submissionId: string,
  payload: { reason: string; targetArea: string; details: string }
): Promise<{ ok: boolean; status: number; message?: string; submission?: any }> {
  const res = await apiFetch(`/wdt/${encodeURIComponent(submissionId)}/request-edit`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, message: data?.message, submission: data?.submission };
}

export async function decideWdtEditRequest(
  submissionId: string,
  payload: { decision: 'approve' | 'reject'; comment?: string }
): Promise<{ ok: boolean; status: number; message?: string; submission?: any }> {
  const res = await apiFetch(`/wdt/${encodeURIComponent(submissionId)}/decide-edit`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, message: data?.message, submission: data?.submission };
}
