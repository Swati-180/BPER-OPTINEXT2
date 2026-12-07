import type { EmployeeSnapshot, WdtPayload } from "./formTypes";
import { API_BASE_URL } from "../../lib/config";
import { loadTenantContext } from "../../lib/authStorage";

export type BperSubmissionStatus = "Under Review" | "Approved" | "Changes Requested";

export interface BperReviewEvent {
  reviewedAt: string;
  managerName: string;
  status: BperSubmissionStatus;
  comment: string;
}

export interface BperSubmissionRecord {
  referenceId: string;
  submittedAt: string;
  month: number;
  year: number;
  status: BperSubmissionStatus;
  employee: EmployeeSnapshot;
  payload: WdtPayload;
  totalHours: number;
  coreCount: number;
  supportCount: number;
  pendingFrom: string;
  reviewHistory: BperReviewEvent[];
}

const STORAGE_KEY = "bper.employee.submissions";
const ACTIVE_UNDER_REVIEW_KEY = "bper.employee.activeUnderReviewRef";
const DRAFT_KEY = "bper.employee.formDraft";

async function readJson<T>(response: Response): Promise<T | null> {
  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) return null;
  return response.json().catch(() => null);
}

function emitDataUpdatedEvent() {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('bper:data-updated'));
}

export async function saveBperDraft(payload: WdtPayload | null) {
  if (typeof window === "undefined") return;
  if (!payload) {
    window.localStorage.removeItem(DRAFT_KEY);
  } else {
    window.localStorage.setItem(DRAFT_KEY, JSON.stringify(payload));
  }
}

export function loadBperDraft(): WdtPayload | null {
  if (typeof window === "undefined") return null;
  const draft = window.localStorage.getItem(DRAFT_KEY);
  if (!draft) return null;
  try {
    return JSON.parse(draft);
  } catch {
    return null;
  }
}

const DEFAULT_MANAGER_NAME = "Manager";

export function buildBperSubmission(payload: WdtPayload, profile?: EmployeeSnapshot, existingRefId?: string): BperSubmissionRecord {
  const emp = profile || payload.employee;
  const totalHours = payload.rows.reduce((sum, row) => sum + Number(row.timeTakenHoursPerMonth || 0), 0);
  const coreCount = payload.rows.filter((row) => row.activityCategory !== "support").length;
  const supportCount = payload.rows.filter((row) => row.activityCategory === "support").length;
  const now = new Date();
  const submittedAt = now.toISOString();
  const month = now.getMonth() + 1;
  const year = now.getFullYear();
  const referenceId = existingRefId || `BPER-${emp.employeeId || "NEW"}-${Date.now().toString().slice(-5)}`;

  return {
    referenceId,
    submittedAt,
    month,
    year,
    status: "Under Review",
    employee: emp,
    payload: { ...payload, employee: emp },
    totalHours,
    coreCount,
    supportCount,
    pendingFrom: DEFAULT_MANAGER_NAME,
    reviewHistory: [],
  };
}

export async function loadBperSubmissions(options?: {
  summary?: boolean;
  department?: string;
  mine?: boolean;
  signal?: AbortSignal;
}): Promise<BperSubmissionRecord[]> {
  const token = localStorage.getItem('bper.auth.token');
  const tenant = loadTenantContext();
  const params = new URLSearchParams();
  if (options?.summary) {
    params.append('summary', 'true');
  }
  if (options?.mine) {
    params.append('mine', 'true');
  }
  if (options?.department && options.department !== 'All Departments') {
    params.append('department', options.department);
  }
  const queryString = params.toString() ? `?${params.toString()}` : '';
  const response = await fetch(`${API_BASE_URL}/api/wdt/submissions${queryString}`, {
    signal: options?.signal,
    headers: {
      'Authorization': `Bearer ${token}`,
      ...(tenant?.companyId ? { 'x-company-id': tenant.companyId } : {}),
      ...(tenant?.projectId ? { 'x-project-id': tenant.projectId } : {})
    }
  });
  if (!response.ok) {
    const message =
      response.status === 401
        ? 'Authentication required. Please log in again.'
        : response.status === 403
          ? 'You are not authorized to view these submissions.'
          : `Failed to load submissions (${response.status}).`;
    const err = new Error(message) as Error & { status?: number };
    err.status = response.status;
    throw err;
  }
  const data = await readJson<BperSubmissionRecord[]>(response);
  return Array.isArray(data) ? data : [];
}

export async function loadBperSubmissionDetail(referenceId: string): Promise<BperSubmissionRecord | null> {
  try {
    const token = localStorage.getItem('bper.auth.token');
    const tenant = loadTenantContext();
    const response = await fetch(`${API_BASE_URL}/api/wdt/submissions/${encodeURIComponent(referenceId)}`, {
      headers: {
        'Authorization': `Bearer ${token}`,
        ...(tenant?.companyId ? { 'x-company-id': tenant.companyId } : {}),
        ...(tenant?.projectId ? { 'x-project-id': tenant.projectId } : {})
      }
    });
    const data = await readJson<BperSubmissionRecord>(response);
    return response.ok && data ? data : null;
  } catch (error) {
    console.error('Failed to load submission detail:', error);
    return null;
  }
}

export async function saveBperSubmission(
  record: BperSubmissionRecord,
  options?: { idempotencyKey?: string }
) {
  try {
    const token = localStorage.getItem('bper.auth.token');
    const tenant = loadTenantContext();
    const idempotencyKey = options?.idempotencyKey;
    const response = await fetch(`${API_BASE_URL}/api/wdt/submit`, {
      method: 'POST',
      headers: { 
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`,
        ...(tenant?.companyId ? { 'x-company-id': tenant.companyId } : {}),
        ...(tenant?.projectId ? { 'x-project-id': tenant.projectId } : {}),
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {})
      },
      body: JSON.stringify(
        idempotencyKey ? { ...record, idempotencyKey } : record
      )
    });
    
    if (!response.ok) {
      const errorData = await readJson<{ message?: string; code?: string }>(response);
      const err = new Error(errorData?.message || `Server error: ${response.status}`) as Error & {
        status?: number;
        code?: string;
      };
      err.status = response.status;
      if (errorData?.code) err.code = errorData.code;
      throw err;
    }
    
    const data = await readJson<{ referenceId?: string }>(response);
    if (typeof window !== 'undefined') {
      if (data?.referenceId) {
        window.localStorage.setItem(ACTIVE_UNDER_REVIEW_KEY, data.referenceId);
      }
    }
    emitDataUpdatedEvent();
    return data;
  } catch (error: any) {
    console.error('Failed to save submission:', error);
    throw error;
  }
}

export function getLatestBperSubmission() {
  return loadBperSubmissions()[0] || null;
}

export function formatBperSubmittedDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleDateString([], { year: "numeric", month: "short", day: "2-digit" });
}

export function formatDateISO(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return date.toISOString().slice(0, 10);
}

export function getActiveUnderReviewReferenceId() {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(ACTIVE_UNDER_REVIEW_KEY);
}

export function clearActiveUnderReviewReferenceId() {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(ACTIVE_UNDER_REVIEW_KEY);
}

export async function applyManagerReviewToSubmission(input: {
  referenceId: string;
  status: "Approved" | "Changes Requested" | "Grant Edit";
  comment: string;
  managerName?: string;
}) {
  try {
    const token = localStorage.getItem('bper.auth.token');
    const tenant = loadTenantContext();
    const response = await fetch(`${API_BASE_URL}/api/wdt/submissions/${input.referenceId}`, {
      method: 'PATCH',
      headers: { 
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`,
        ...(tenant?.companyId ? { 'x-company-id': tenant.companyId } : {}),
        ...(tenant?.projectId ? { 'x-project-id': tenant.projectId } : {})
      },
      body: JSON.stringify({
        status: input.status,
        comment: input.comment,
        managerName: input.managerName || "Manager"
      })
    });
    
    if (response.ok) {
      clearActiveUnderReviewReferenceId();
      const updated = await readJson<BperSubmissionRecord>(response);
      emitDataUpdatedEvent();
      return updated;
    }
  } catch (error) {
    console.error('Failed to update submission:', error);
    return null;
  }
}

export async function resetEmployeeReviewQueueToSinglePending(input: {
  employeeId: string;
  payload: WdtPayload;
}) {
  if (typeof window === "undefined") return null;

  const records = await loadBperSubmissions();
  const pending = buildBperSubmission(input.payload);

  const next = [pending, ...records.filter((record) => record.employee.employeeId !== input.employeeId)];

  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  window.localStorage.setItem(ACTIVE_UNDER_REVIEW_KEY, pending.referenceId);

  return pending;
}

function normalizeRecord(value: unknown): BperSubmissionRecord | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Partial<BperSubmissionRecord> & { status?: string; reviewHistory?: BperReviewEvent[] };

  if (!record.referenceId || !record.submittedAt || !record.employee || !record.payload) return null;

  const normalizedStatus: BperSubmissionStatus =
    record.status === "Approved" || record.status === "Changes Requested"
      ? record.status
      : "Under Review";

  const normalizedHistory = Array.isArray(record.reviewHistory)
    ? record.reviewHistory.filter(
        (item) =>
          item &&
          typeof item.reviewedAt === "string" &&
          typeof item.managerName === "string" &&
          typeof item.comment === "string" &&
          (item.status === "Under Review" || item.status === "Approved" || item.status === "Changes Requested")
      )
    : [];

  return {
    referenceId: record.referenceId,
    submittedAt: record.submittedAt,
    status: normalizedStatus,
    employee: record.employee,
    payload: record.payload,
    totalHours: Number(record.totalHours || 0),
    coreCount: Number(record.coreCount || 0),
    supportCount: Number(record.supportCount || 0),
    pendingFrom:
      typeof record.pendingFrom === "string" && record.pendingFrom.trim().length > 0
        ? record.pendingFrom
        : normalizedStatus === "Under Review"
          ? DEFAULT_MANAGER_NAME
          : "NA",
    month: Number(record.month || 0),
    year: Number(record.year || 0),
    reviewHistory: normalizedHistory,
  };
}

function sortBySubmittedAtDesc(records: BperSubmissionRecord[]) {
  return [...records].sort((a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime());
}

function retainLatestUnderReview(records: BperSubmissionRecord[]) {
  let seenUnderReview = false;

  return records.filter((record) => {
    if (record.status !== "Under Review") return true;
    if (seenUnderReview) return false;
    seenUnderReview = true;
    return true;
  });
}