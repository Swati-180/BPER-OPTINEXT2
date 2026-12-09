import { useEffect, useMemo, useState } from 'react';
import { Check, Download, Flag, Loader2, X, FileSpreadsheet } from 'lucide-react';
import { apiFetch, decideWdtEditRequest, exportToCSV } from '../../lib/api';
import { getNormalizedTenantRole, loadAuthUser } from '../../lib/authStorage';
import { TableLoadingRow, TablePageSkeleton } from '../../components/PortalSkeletons';
import { UniversalDownloadButton } from '../../components/common/UniversalDownloadButton';
import { PaginationBar } from '../../components/common/PaginationBar';
import {
	applyManagerReviewToSubmission,
	loadBperSubmissions,
	loadBperSubmissionDetail,
	type BperSubmissionRecord,
} from '../employee/bperSubmissionStorage';

type QueueTab = 'overview' | 'pending' | 'edit_requests' | 'history' | 'user_approvals';

type PendingUserApproval = {
	id: string;
	name: string;
	email: string;
	role: string;
	requestedRole: 'Employee';
};

const initialPendingUserApprovals: PendingUserApproval[] = [];

function reviewBadgeClass(status: BperSubmissionRecord['status']) {
	if (status === 'Approved') return 'border-emerald-200 bg-emerald-100 text-emerald-800';
	if (status === 'Changes Requested') return 'border-amber-300 bg-amber-100 text-amber-800';
	return 'border-blue-200 bg-blue-100 text-blue-800';
}

function initialsOf(name: string) {
	return name
		.split(' ')
		.filter(Boolean)
		.slice(0, 2)
		.map((part) => part[0]?.toUpperCase() ?? '')
		.join('');
}

function getSubmissionAccountBadge(employeeId?: string, email?: string): { label: string; className: string } | null {
	const empId = String(employeeId || '').trim().toUpperCase();
	const normalizedEmail = String(email || '').trim().toLowerCase();
	if (/^TEST-EMP-/i.test(empId) || normalizedEmail.endsWith('@optinext.test')) {
		return {
			label: 'Test Account',
			className: 'border-amber-200 bg-amber-50 text-amber-800',
		};
	}
	if (empId === 'BPER-999') {
		return {
			label: 'System / Manager Account',
			className: 'border-indigo-200 bg-indigo-50 text-indigo-800',
		};
	}
	return null;
}

export default function FormsPage() {
	const authUser = loadAuthUser();
	// Admin vs reviewer authority is membership-derived (tenant role), not the
	// preserved global User.role. Reviewers (manager/super_manager memberships)
	// keep the review queue; company/project admins get read-only oversight.
	const tenantRole = getNormalizedTenantRole();
	const globalRole = String(authUser?.role || '').toLowerCase();
	const isReviewer = globalRole === 'manager' || (authUser as any)?.userType === 'manager' || tenantRole === 'manager' || tenantRole === 'super_manager';
	const isReadOnlyAdmin = Boolean(
		authUser &&
		!isReviewer &&
		(tenantRole === 'company_admin' || tenantRole === 'project_admin' || authUser.isProjectAdmin ||
			['admin', 'company_admin', 'super_admin'].includes(globalRole))
	);
	const [refreshTick, setRefreshTick] = useState(0);
	const [activeTab, setActiveTab] = useState<QueueTab>(isReadOnlyAdmin ? 'overview' : 'pending');
	const [isDetailOpen, setIsDetailOpen] = useState(false);
	const [searchQuery, setSearchQuery] = useState('');
	const [towerFilter, setTowerFilter] = useState('all');
	const [statusFilter, setStatusFilter] = useState('all');
	const [currentPage, setCurrentPage] = useState(1);
	const [pageSize, setPageSize] = useState(15);
	const [isExportingRawWdt, setIsExportingRawWdt] = useState(false);
	const [rawWdtExportError, setRawWdtExportError] = useState<string | null>(null);
	const [rejectModalRecordId, setRejectModalRecordId] = useState<string | null>(null);
	const [rejectModalComment, setRejectModalComment] = useState('');

	async function handleExportRawWdtExcel() {
		if (isExportingRawWdt) return;
		setRawWdtExportError(null);
		setIsExportingRawWdt(true);
		const controller = new AbortController();
		const timeoutId = window.setTimeout(() => controller.abort(), 60_000);
		try {
			const response = await apiFetch('/export/wdt-submissions', { signal: controller.signal });
			if (!response.ok) {
				const errBody = await response.json().catch(() => null);
				throw new Error(errBody?.message || `Failed to export Raw WDT Excel (HTTP ${response.status})`);
			}
			const blob = await response.blob();
			const url = window.URL.createObjectURL(blob);
			const a = document.createElement('a');
			a.href = url;
			a.download = `BPER_Raw_WDT_Data_${new Date().toISOString().slice(0, 10)}.xlsx`;
			document.body.appendChild(a);
			a.click();
			a.remove();
			window.URL.revokeObjectURL(url);
		} catch (err: any) {
			console.error('Failed to export Raw WDT Excel:', err);
			const msg = err?.name === 'AbortError'
				? 'Export timed out after 60 seconds. Please try again.'
				: (err?.message || 'Failed to export Raw WDT Excel.');
			setRawWdtExportError(msg);
		} finally {
			window.clearTimeout(timeoutId);
			setIsExportingRawWdt(false);
		}
	}
	const [selectedReferenceId, setSelectedReferenceId] = useState<string | null>(null);
	const [flagRowIndex, setFlagRowIndex] = useState<number | null>(null);
	const [flagDraft, setFlagDraft] = useState('');
	const [savedFlags, setSavedFlags] = useState<Record<string, { rowIndex: number; note: string }[]>>({});
	const [pendingUserApprovals, setPendingUserApprovals] = useState<PendingUserApproval[]>(initialPendingUserApprovals);
	const [managerProfile, setManagerProfile] = useState<any>(null);
	const [allSubmissions, setAllSubmissions] = useState<BperSubmissionRecord[]>([]);
	const [isQueueLoading, setIsQueueLoading] = useState(true);
	const [isPendingUsersLoading, setIsPendingUsersLoading] = useState(true);
	const [isReviewModalOpen, setIsReviewModalOpen] = useState(false);
	const [reviewStatus, setReviewStatus] = useState<'Approved' | 'Changes Requested' | 'Recall'>('Approved');
	const [reviewComment, setReviewComment] = useState('');

	// On-demand detail state explicitly tracked by referenceId
	const [detailsCache, setDetailsCache] = useState<Record<string, BperSubmissionRecord>>({});
	const [loadingDetailIds, setLoadingDetailIds] = useState<Record<string, boolean>>({});

	const [isMutating, setIsMutating] = useState(false);

	useEffect(() => {
		let isCancelled = false;
		async function init() {
			setIsQueueLoading(true);
			setIsPendingUsersLoading(true);

			// Safely check current role from cached auth to determine if users call is required
			const currentUser = loadAuthUser();
			const currentTenantRole = getNormalizedTenantRole();
			const isPrivileged = currentUser && (
				currentUser.role === 'admin' ||
				currentUser.role === 'manager' ||
				currentUser.role === 'super_admin' ||
				['company_admin', 'project_admin', 'manager', 'super_manager'].includes(currentTenantRole || '') ||
				(currentUser as any).userType === 'manager' ||
				currentUser.email === 'admin@bper.com'
			);

			// 1. Queue-essential requests: profile & submissions summary
			const queuePromise = Promise.all([
				apiFetch('/auth/me').catch(() => null),
				loadBperSubmissions({ summary: true }).catch(() => [])
			]).then(async ([profileRes, subsData]) => {
				if (isCancelled) return null;
				let profileData = null;
				if (profileRes && profileRes.ok) {
					profileData = await profileRes.json().catch(() => null);
					setManagerProfile(profileData);
				}
				setAllSubmissions(Array.isArray(subsData) ? subsData : []);
				setIsQueueLoading(false);
				return profileData;
			}).catch((err) => {
				console.error('Forms queue loading error:', err);
				if (!isCancelled) {
					setAllSubmissions([]);
					setIsQueueLoading(false);
				}
				return null;
			});

			// 2. Pending user approvals request: runs concurrently without blocking queue
			if (isPrivileged) {
				apiFetch('/auth/users')
					.then(async (usersRes) => {
						if (isCancelled) return;
						if (usersRes && usersRes.ok) {
							const users = await usersRes.json().catch(() => []);
							const rawList = Array.isArray(users) ? users : (users.users || users.data || []);
							const pending = rawList.filter((u: any) =>
								u.role === 'employee' && u.formAccessGranted === false
							);
							setPendingUserApprovals(pending.map((u: any) => ({
								id: u._id,
								name: u.name,
								email: u.email,
								role: u.role,
								requestedRole: 'Employee'
							})));
						}
					})
					.catch((err) => {
						console.error('Pending user approvals loading error:', err);
					})
					.finally(() => {
						if (!isCancelled) {
							setIsPendingUsersLoading(false);
						}
					});
			} else {
				// If not privileged, do not fetch user approvals list
				setIsPendingUsersLoading(false);
			}
		}

		init();
		return () => {
			isCancelled = true;
		};
	}, [refreshTick]);

	const pendingQueue = useMemo(() => {
		const list = allSubmissions.filter((record) => record.status === 'Under Review');
		return [...list].sort((a, b) => {
			const aTime = Math.max(
				new Date(a.submittedAt).getTime(),
				...(a.reviewHistory || []).map((r) => (r.reviewedAt ? new Date(r.reviewedAt).getTime() : 0))
			);
			const bTime = Math.max(
				new Date(b.submittedAt).getTime(),
				...(b.reviewHistory || []).map((r) => (r.reviewedAt ? new Date(r.reviewedAt).getTime() : 0))
			);
			return bTime - aTime;
		});
	}, [allSubmissions]);

	const historyQueue = useMemo(() => {
		const list = allSubmissions.filter((record) => record.status !== 'Under Review');
		return [...list].sort((a, b) => {
			const aTime = Math.max(
				new Date(a.submittedAt).getTime(),
				...(a.reviewHistory || []).map((r) => (r.reviewedAt ? new Date(r.reviewedAt).getTime() : 0))
			);
			const bTime = Math.max(
				new Date(b.submittedAt).getTime(),
				...(b.reviewHistory || []).map((r) => (r.reviewedAt ? new Date(r.reviewedAt).getTime() : 0))
			);
			return bTime - aTime;
		});
	}, [allSubmissions]);

	useEffect(() => {
		setCurrentPage(1);
	}, [activeTab, searchQuery, towerFilter, statusFilter]);

	const editRequestsQueue = useMemo(() => {
		return allSubmissions.filter((item: any) => item.editRequest?.status === 'pending');
	}, [allSubmissions]);

	const returnedCount = useMemo(() => {
		return allSubmissions.filter((item) => item.status === 'Changes Requested').length;
	}, [allSubmissions]);

	const towerOptions = useMemo(() => {
		const set = new Set<string>();
		allSubmissions.forEach((item) => {
			if (item.employee?.department) set.add(item.employee.department);
		});
		return Array.from(set).sort();
	}, [allSubmissions]);

	const baseQueue =
		activeTab === 'pending'
			? pendingQueue
			: activeTab === 'edit_requests'
				? editRequestsQueue
				: activeTab === 'history'
					? historyQueue
					: allSubmissions;

	const activeQueue = useMemo(() => {
		const q = searchQuery.trim().toLowerCase();
		return baseQueue.filter((item) => {
			if (towerFilter !== 'all' && item.employee?.department !== towerFilter) return false;
			if (statusFilter !== 'all' && item.status !== statusFilter) return false;
			if (q) {
				const name = (item.employee?.name || '').toLowerCase();
				const empId = (item.employee?.employeeId || '').toLowerCase();
				const refId = (item.referenceId || '').toLowerCase();
				if (!name.includes(q) && !empId.includes(q) && !refId.includes(q)) return false;
			}
			return true;
		});
	}, [baseQueue, searchQuery, towerFilter, statusFilter]);

	const selectedSummaryRecord = useMemo(() => {
		if (!activeQueue.length) return null;
		const match = activeQueue.find((record) => record.referenceId === selectedReferenceId);
		return match || activeQueue[0];
	}, [activeQueue, selectedReferenceId]);

	useEffect(() => {
		if (!selectedSummaryRecord) return;
		setSelectedReferenceId(selectedSummaryRecord.referenceId);
	}, [selectedSummaryRecord?.referenceId]);

	// Fetch complete detail on demand when a record is selected, tracked explicitly by referenceId
	useEffect(() => {
		if (!selectedSummaryRecord) return;
		const refId = selectedSummaryRecord.referenceId;
		if (detailsCache[refId] || loadingDetailIds[refId]) return;

		let isCancelled = false;
		setLoadingDetailIds((prev) => ({ ...prev, [refId]: true }));

		loadBperSubmissionDetail(refId)
			.then((detail) => {
				if (isCancelled || !detail) return;
				setDetailsCache((prev) => ({ ...prev, [refId]: detail }));
			})
			.catch((err) => {
				console.error('Failed to load detail for:', refId, err);
			})
			.finally(() => {
				setLoadingDetailIds((prev) => ({ ...prev, [refId]: false }));
			});

		return () => {
			isCancelled = true;
		};
	}, [selectedSummaryRecord?.referenceId]);

	// Full record if detailed data is loaded, otherwise summary record with summary preview row
	const selectedRecord = useMemo(() => {
		if (!selectedSummaryRecord) return null;
		const cachedDetail = detailsCache[selectedSummaryRecord.referenceId];
		return cachedDetail || selectedSummaryRecord;
	}, [selectedSummaryRecord, detailsCache]);

	const isDetailLoading = Boolean(selectedSummaryRecord && loadingDetailIds[selectedSummaryRecord.referenceId]);
	const selectedRows = selectedRecord?.payload.rows ?? [];
	const selectedFlags = selectedRecord ? savedFlags[selectedRecord.referenceId] ?? [] : [];
	const flaggedCount = selectedFlags.length;
	// Calculate totalHours from summary totalHours if detail rows are still loading
	const totalHours = selectedRecord
		? (typeof selectedRecord.totalHours === 'number' && selectedRecord.totalHours > 0
			? selectedRecord.totalHours
			: selectedRows.reduce((sum, row) => sum + Number(row.timeTakenHoursPerMonth || 0), 0))
		: 0;
	const canReviewSelected = Boolean(selectedRecord && activeTab === 'pending' && selectedRecord.status === 'Under Review');
	const canUnlockSelected = Boolean(selectedRecord && activeTab === 'history' && selectedRecord.status === 'Approved');
	const latestReviewComment = selectedRecord?.reviewHistory[0]?.comment ?? '';

	function handleExportExcelSelectedRecord() {
		handleExportRawWdtExcel();
	}

	function handleExportSelectedRecord() {
		if (!selectedRecord || selectedRows.length === 0) return;

		const rowsForExport = selectedRows.map((row, index) => ({
			row: index + 1,
			referenceId: selectedRecord.referenceId,
			employeeId: selectedRecord.employee.employeeId,
			employeeName: selectedRecord.employee.name,
			majorProcess: row.majorProcess || '',
			process: row.process || '',
			subProcess: row.subProcess || '',
			frequency: row.frequency || '',
			volumePerMonth: Number(row.volumePerMonth || 0),
			timeTakenMins: Number(row.timeTakenMins || 0),
			timeTakenHoursPerMonth: Number(row.timeTakenHoursPerMonth || 0),
			applicationsUsed: row.applicationsUsed || '',
			comments: row.comments || '',
		}));

		exportToCSV(rowsForExport, `wdt-${selectedRecord.referenceId}`);
	}

	function refreshQueue() {
		setFlagRowIndex(null);
		setFlagDraft('');
		setReviewComment('');
		setIsReviewModalOpen(false);
		setRefreshTick((prev) => prev + 1);
	}

	useEffect(() => {
		if (!canReviewSelected) {
			setFlagRowIndex(null);
			setFlagDraft('');
		}
	}, [canReviewSelected]);

	function openReviewModal(status: 'Approved' | 'Changes Requested' | 'Recall') {
		setReviewStatus(status);
		// Pre-fill with a summary of flags if any
		if (status === 'Changes Requested' && flaggedCount > 0) {
			const summary = selectedFlags.map(f => `Row ${f.rowIndex + 1}: ${f.note}`).join('\n');
			setReviewComment(`Please address the following items:\n${summary}`);
		} else if (status === 'Recall') {
			setReviewComment('Edit access is granted. Please finish updating your submission.');
		} else {
			setReviewComment('');
		}
		setIsReviewModalOpen(true);
	}

	async function submitReview() {
		if (!selectedRecord || !managerProfile) return;
		setIsMutating(true);

		const commentPrefix = flaggedCount > 0 && reviewStatus === 'Changes Requested'
			? `[System] Returned with ${flaggedCount} flags attached.\n`
			: '';

		const finalComment = reviewComment.trim() || (reviewStatus === 'Approved' ? 'Submission approved.' : reviewStatus === 'Changes Requested' ? 'Changes requested.' : 'Edit access granted.');

		await applyManagerReviewToSubmission({
			referenceId: selectedRecord.referenceId,
			status: reviewStatus,
			comment: commentPrefix + finalComment,
			managerName: managerProfile.name,
		});

		setIsMutating(false);
		refreshQueue();
	}

	function saveFlag() {
		if (!selectedRecord || flagRowIndex === null || !flagDraft.trim()) return;

		setSavedFlags((prev) => {
			const existing = prev[selectedRecord.referenceId] ?? [];
			const nextForRecord = existing.some((item) => item.rowIndex === flagRowIndex)
				? existing.map((item) =>
					item.rowIndex === flagRowIndex ? { rowIndex: flagRowIndex, note: flagDraft.trim() } : item
				)
				: [...existing, { rowIndex: flagRowIndex, note: flagDraft.trim() }];
			return {
				...prev,
				[selectedRecord.referenceId]: nextForRecord,
			};
		});

		setFlagDraft('');
		setFlagRowIndex(null);
	}

	async function resolvePendingUserApproval(id: string, grant: boolean) {
		try {
			setIsMutating(true);
			if (grant) {
				// Grant form access — user can now submit even if window is closed
				await apiFetch('/auth/users/bulk-update', {
					method: 'POST',
					body: JSON.stringify({
						userIds: [id],
						action: 'grantFormAccess'
					})
				});
			} else {
				// Deactivate (reject) the user
				await apiFetch('/auth/users/bulk-update', {
					method: 'POST',
					body: JSON.stringify({
						userIds: [id],
						action: 'deactivate'
					})
				});
			}
			setPendingUserApprovals((prev) => prev.filter((item) => item.id !== id));
		} catch (error) {
			console.error('Failed to update user form access', error);
		} finally {
			setIsMutating(false);
		}
	}

	if (isReadOnlyAdmin) {
		const adminApprovedCount = allSubmissions.filter((item) => item.status === 'Approved').length;
		const adminPendingCount = allSubmissions.filter((item) => item.status === 'Under Review').length;
		const adminReturnedCount = allSubmissions.filter((item) => item.status === 'Changes Requested').length;
		const adminFiltered = allSubmissions.filter((item) => {
			if (towerFilter !== 'all' && item.employee?.department !== towerFilter) return false;
			if (statusFilter !== 'all' && item.status !== statusFilter) return false;
			const q = searchQuery.trim().toLowerCase();
			if (q) {
				const name = (item.employee?.name || '').toLowerCase();
				const empId = (item.employee?.employeeId || '').toLowerCase();
				const refId = (item.referenceId || '').toLowerCase();
				if (!name.includes(q) && !empId.includes(q) && !refId.includes(q)) return false;
			}
			return true;
		});

		return (
			<div className="max-w-7xl mx-auto px-6 py-6 space-y-6 bg-[#F8FAFC] animate-in fade-in duration-500">
				<header className="flex flex-wrap items-start justify-between gap-4">
					<div className="flex flex-col gap-1">
						<p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">OVERVIEW / FORMS</p>
						<h1 className="text-2xl font-bold text-slate-900">WDT Submissions Overview</h1>
						<p className="text-sm text-slate-500">
							Read-only monitoring of employee WDT submissions and manager review progress.
						</p>
					</div>
					<div className="flex flex-col items-end gap-2">
						<button
							type="button"
							onClick={handleExportRawWdtExcel}
							disabled={isExportingRawWdt}
							className="inline-flex items-center gap-2 rounded-xl border border-[#107C41] bg-[#107C41] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0C5A30] disabled:opacity-60 disabled:cursor-not-allowed transition-colors shadow-xs"
						>
							{isExportingRawWdt ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileSpreadsheet className="h-3.5 w-3.5" />}
							<span>{isExportingRawWdt ? 'Exporting Raw WDT...' : 'Export Raw WDT Excel'}</span>
						</button>
						{rawWdtExportError && (
							<div className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs text-rose-700">
								<span>{rawWdtExportError}</span>
								<button type="button" onClick={() => setRawWdtExportError(null)} aria-label="Dismiss export error" className="hover:text-rose-900">
									<X className="h-3.5 w-3.5" />
								</button>
							</div>
						)}
					</div>
				</header>

				<div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
					<button
						type="button"
						onClick={() => { setStatusFilter('all'); setIsDetailOpen(false); }}
						className={`rounded-xl border border-[#E2E8F0] bg-white p-4 text-left shadow-xs transition-all hover:shadow-md ${statusFilter === 'all' ? 'ring-2 ring-[#185FA5] bg-blue-50/20' : ''
							}`}
					>
						<p className="text-xs font-semibold text-slate-500">Total Submissions</p>
						<p className="mt-1.5 text-2xl font-bold tabular-nums text-slate-900">{allSubmissions.length}</p>
					</button>

					<button
						type="button"
						onClick={() => { setStatusFilter('Under Review'); setIsDetailOpen(false); }}
						className={`rounded-xl border border-[#E2E8F0] bg-white p-4 text-left shadow-xs transition-all hover:shadow-md ${statusFilter === 'Under Review' ? 'ring-2 ring-[#185FA5] bg-blue-50/20' : ''
							}`}
					>
						<div className="flex items-center justify-between">
							<p className="text-xs font-semibold text-slate-500">Awaiting Manager Review</p>
							<span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700 border border-amber-200">Pending</span>
						</div>
						<p className="mt-1.5 text-2xl font-bold tabular-nums text-slate-900">{adminPendingCount}</p>
					</button>

					<button
						type="button"
						onClick={() => { setStatusFilter('Approved'); setIsDetailOpen(false); }}
						className={`rounded-xl border border-[#E2E8F0] bg-white p-4 text-left shadow-xs transition-all hover:shadow-md ${statusFilter === 'Approved' ? 'ring-2 ring-[#185FA5] bg-blue-50/20' : ''
							}`}
					>
						<div className="flex items-center justify-between">
							<p className="text-xs font-semibold text-slate-500">Approved by Manager</p>
							<span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 border border-emerald-200">Approved</span>
						</div>
						<p className="mt-1.5 text-2xl font-bold tabular-nums text-slate-900">{adminApprovedCount}</p>
					</button>

					<button
						type="button"
						onClick={() => { setStatusFilter('Changes Requested'); setIsDetailOpen(false); }}
						className={`rounded-xl border border-[#E2E8F0] bg-white p-4 text-left shadow-xs transition-all hover:shadow-md ${statusFilter === 'Changes Requested' ? 'ring-2 ring-[#185FA5] bg-blue-50/20' : ''
							}`}
					>
						<div className="flex items-center justify-between">
							<p className="text-xs font-semibold text-slate-500">Returned for Revision</p>
							<span className="rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700 border border-rose-200">Action Needed</span>
						</div>
						<p className="mt-1.5 text-2xl font-bold tabular-nums text-slate-900">{adminReturnedCount}</p>
					</button>
				</div>

				{isQueueLoading ? (
					<TablePageSkeleton rows={7} />
				) : isDetailOpen && selectedRecord ? (
					<section className="rounded-xl border border-[#E2E8F0] bg-white shadow-sm overflow-hidden">
						<div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] bg-[#F8FAFC] px-6 py-4">
							<button
								type="button"
								onClick={() => setIsDetailOpen(false)}
								className="rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
							>
								← Back to All Submissions
							</button>
							<div className="flex items-center gap-2">
								<span className="inline-flex items-center rounded-full border border-[#D6E2F0] bg-white px-3 py-1 text-xs font-semibold text-[#5F7898]">
									Read-Only · Managed by Assigned Manager
								</span>
								<button
									type="button"
									onClick={handleExportRawWdtExcel}
									disabled={isExportingRawWdt}
									className="inline-flex items-center gap-1.5 rounded-lg border border-[#107C41] bg-[#107C41] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0C5A30] disabled:opacity-60"
								>
									{isExportingRawWdt ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileSpreadsheet className="h-3.5 w-3.5" />}
									<span>{isExportingRawWdt ? 'Exporting...' : 'Export Raw WDT Excel'}</span>
								</button>
							</div>
						</div>

						<div className="p-6 space-y-5">
							<div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E2E8F0] pb-4">
								<div>
									<h2 className="text-lg font-bold text-slate-900">
										{selectedRecord.employee.name} {selectedRecord.employee.employeeId ? `(${selectedRecord.employee.employeeId})` : ''}
									</h2>
									<p className="text-xs text-slate-500 mt-0.5">
										Ref: <span className="font-mono font-semibold text-[#185FA5]">{selectedRecord.referenceId}</span> · Tower: {selectedRecord.employee.department || '—'} · Total Hours: <span className="font-semibold text-slate-800">{Number(selectedRecord.totalHours || 0).toFixed(1)}h</span>
									</p>
								</div>
								<span className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-semibold ${reviewBadgeClass(selectedRecord.status)}`}>
									{selectedRecord.status}
								</span>
							</div>

							<div className="overflow-x-auto rounded-lg border border-[#E2E8F0]">
								<table className="w-full border-collapse text-left text-sm">
									<thead>
										<tr className="bg-[#F8FAFC] text-[11px] font-bold uppercase tracking-wider text-slate-500 border-b border-[#E2E8F0]">
											<th className="px-4 py-2.5">Major Process / Process</th>
											<th className="px-4 py-2.5">Sub-Process / Activity</th>
											<th className="px-4 py-2.5">Systems</th>
											<th className="px-4 py-2.5 text-right">Hours</th>
										</tr>
									</thead>
									<tbody className="divide-y divide-[#E2E8F0]">
										{selectedRows.map((row, idx) => (
											<tr key={idx} className="hover:bg-slate-50/70">
												<td className="px-4 py-2.5 font-medium text-slate-800">{row.process || row.majorProcess || '—'}</td>
												<td className="px-4 py-2.5 text-slate-600">{row.subProcess || row.process || '—'}</td>
												<td className="px-4 py-2.5 text-slate-500">{Array.isArray(row.systems) ? row.systems.join(', ') : row.systems || '—'}</td>
												<td className="px-4 py-2.5 text-right tabular-nums font-semibold text-slate-800">{Number(row.timeTakenHoursPerMonth || 0).toFixed(1)}h</td>
											</tr>
										))}
									</tbody>
								</table>
							</div>

							<div className="grid grid-cols-1 gap-4 md:grid-cols-2">
								<div className="rounded-lg border border-[#E2E8F0] bg-slate-50/70 p-4">
									<p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Self-Assessment Narrative</p>
									<p className="mt-2 text-sm text-slate-700">{selectedRows[0]?.comments || 'No comments provided.'}</p>
								</div>
								<div className="rounded-lg border border-[#E2E8F0] bg-slate-50/70 p-4">
									<p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Supporting Documents</p>
									<p className="mt-2 text-sm text-slate-700">No additional documents attached.</p>
								</div>
							</div>
						</div>
					</section>
				) : (
					<section className="rounded-xl border border-[#E2E8F0] bg-white shadow-sm overflow-hidden">
						<div className="px-5 py-4 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
							<input
								type="text"
								value={searchQuery}
								onChange={(e) => setSearchQuery(e.target.value)}
								placeholder="Search employee name, ID, or reference..."
								className="w-full sm:w-80 rounded-lg border border-[#E2E8F0] px-3 py-1.5 text-sm outline-none focus:border-[#185FA5]"
							/>
							<div className="flex flex-wrap items-center gap-2">
								<select
									value={towerFilter}
									onChange={(e) => setTowerFilter(e.target.value)}
									className="rounded-lg border border-[#E2E8F0] px-3 py-1.5 text-sm text-slate-700 outline-none focus:border-[#185FA5]"
								>
									<option value="all">All Towers</option>
									{towerOptions.map((t) => (
										<option key={t} value={t}>{t}</option>
									))}
								</select>
								<select
									value={statusFilter}
									onChange={(e) => setStatusFilter(e.target.value)}
									className="rounded-lg border border-[#E2E8F0] px-3 py-1.5 text-sm text-slate-700 outline-none focus:border-[#185FA5]"
								>
									<option value="all">All Statuses</option>
									<option value="Under Review">Under Review</option>
									<option value="Approved">Approved</option>
									<option value="Changes Requested">Changes Requested</option>
								</select>
							</div>
						</div>
						<div className="overflow-x-auto">
							<table className="w-full border-collapse text-left text-sm">
								<thead>
									<tr className="bg-[#F8FAFC] text-[11px] font-bold uppercase tracking-wider text-slate-500 border-b border-[#E2E8F0]">
										<th className="px-5 py-3.5">Employee</th>
										<th className="px-5 py-3.5">Employee ID</th>
										<th className="px-5 py-3.5">Tower / Department</th>
										<th className="px-5 py-3.5">Status</th>
										<th className="px-5 py-3.5">Total Hours</th>
										<th className="px-5 py-3.5 text-right">Action</th>
									</tr>
								</thead>
								<tbody className="divide-y divide-[#E2E8F0]">
									{adminFiltered
										.slice((currentPage - 1) * pageSize, currentPage * pageSize)
										.map((record) => (
											<tr key={record.referenceId} className="hover:bg-slate-50/70">
												<td className="px-5 py-3.5 font-semibold text-slate-900">{record.employee.name}</td>
												<td className="px-5 py-3.5 font-mono text-xs text-slate-600">{record.employee.employeeId || '—'}</td>
												<td className="px-5 py-3.5 text-slate-600">{record.employee.department || '—'}</td>
												<td className="px-5 py-3.5">
													<span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${reviewBadgeClass(record.status)}`}>
														{record.status}
													</span>
												</td>
												<td className="px-5 py-3.5 tabular-nums text-slate-700">{Number(record.totalHours || 0).toFixed(1)}h</td>
												<td className="px-5 py-3.5 text-right">
													<button
														type="button"
														onClick={() => { setSelectedReferenceId(record.referenceId); setIsDetailOpen(true); }}
														className="rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-semibold text-[#185FA5] hover:bg-blue-50"
													>
														View Details
													</button>
												</td>
											</tr>
										))}
								</tbody>
							</table>
						</div>
						<div className="px-5 pb-4">
							<PaginationBar
								currentPage={currentPage}
								totalItems={adminFiltered.length}
								pageSize={pageSize}
								onPageChange={setCurrentPage}
								onPageSizeChange={setPageSize}
								itemLabel="submissions"
							/>
						</div>
					</section>
				)}
			</div>
		);
	}

	return (
		<div className="max-w-7xl mx-auto px-6 py-6 space-y-6 bg-[#F8FAFC] animate-in fade-in duration-500">
			<header className="flex flex-col gap-1">
				<p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">OVERVIEW / FORMS</p>
				<h1 className="text-2xl font-bold text-slate-900">WDT Submissions &amp; Review Hub</h1>
				<p className="text-sm text-slate-500">
					Monitor submission progress, manage pending approvals, and review employee WDT entries.
				</p>
			</header>

			<div className={`grid grid-cols-1 gap-4 sm:grid-cols-2 ${isReadOnlyAdmin ? 'lg:grid-cols-3' : 'lg:grid-cols-4'}`}>
				<button
					type="button"
					onClick={() => { setActiveTab('overview'); setStatusFilter('all'); }}
					className={`rounded-xl border border-[#E2E8F0] bg-white p-4 text-left shadow-xs transition-all hover:shadow-md ${activeTab === 'overview' ? 'border-t-2 border-t-[#185FA5] bg-blue-50/30' : ''
						}`}
				>
					<p className="text-xs font-semibold text-slate-500">Total Operational Staff</p>
					<p className="mt-1.5 text-2xl font-bold tabular-nums text-slate-900">{allSubmissions.length}</p>
					<p className="mt-1 text-xs text-slate-500">{historyQueue.length} Completed · {pendingQueue.length} Pending</p>
				</button>

				<button
					type="button"
					onClick={() => { setActiveTab('pending'); setStatusFilter('all'); }}
					className={`rounded-xl border border-[#E2E8F0] bg-white p-4 text-left shadow-xs transition-all hover:shadow-md ${activeTab === 'pending' && statusFilter !== 'Changes Requested' ? 'border-t-2 border-t-[#185FA5] bg-blue-50/30' : ''
						}`}
				>
					<div className="flex items-center justify-between">
						<p className="text-xs font-semibold text-slate-500">Awaiting Manager Review</p>
						<span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700 border border-amber-200">Pending</span>
					</div>
					<p className="mt-1.5 text-2xl font-bold tabular-nums text-slate-900">{pendingQueue.length}</p>
					<p className="mt-1 text-xs text-slate-500">Submissions awaiting review</p>
				</button>

				{!isReadOnlyAdmin && (
					<button
						type="button"
						onClick={() => { setActiveTab('edit_requests'); setStatusFilter('all'); }}
						className={`rounded-xl border border-[#E2E8F0] bg-white p-4 text-left shadow-xs transition-all hover:shadow-md ${activeTab === 'edit_requests' ? 'border-t-2 border-t-[#185FA5] bg-blue-50/30' : ''
							}`}
					>
						<div className="flex items-center justify-between">
							<p className="text-xs font-semibold text-slate-500">Pending Edit Requests</p>
							<span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700 border border-amber-200">Requests</span>
						</div>
						<p className="mt-1.5 text-2xl font-bold tabular-nums text-slate-900">{editRequestsQueue.length}</p>
						<p className="mt-1 text-xs text-slate-500">Employee unlock requests</p>
					</button>
				)}

				<button
					type="button"
					onClick={() => { setActiveTab('history'); setStatusFilter('Changes Requested'); }}
					className={`rounded-xl border border-[#E2E8F0] bg-white p-4 text-left shadow-xs transition-all hover:shadow-md ${statusFilter === 'Changes Requested' ? 'border-t-2 border-t-[#185FA5] bg-blue-50/30' : ''
						}`}
				>
					<div className="flex items-center justify-between">
						<p className="text-xs font-semibold text-slate-500">Returned for Revision</p>
						<span className="rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700 border border-rose-200">Action Needed</span>
					</div>
					<p className="mt-1.5 text-2xl font-bold tabular-nums text-slate-900">{returnedCount}</p>
					<p className="mt-1 text-xs text-slate-500">Changes requested</p>
				</button>
			</div>

			<div className="border-b border-[#E2E8F0] flex flex-wrap gap-6">
				<button
					type="button"
					onClick={() => { setActiveTab('overview'); setStatusFilter('all'); }}
					className={`pb-2.5 text-sm font-semibold border-b-2 transition-colors ${activeTab === 'overview' ? 'border-[#185FA5] text-[#185FA5]' : 'border-transparent text-slate-500 hover:text-slate-700'
						}`}
				>
					Submission Overview ({allSubmissions.length})
				</button>
				{!isReadOnlyAdmin && (
					<button
						type="button"
						onClick={() => { setActiveTab('pending'); setStatusFilter('all'); setIsDetailOpen(false); }}
						className={`pb-2.5 text-sm font-semibold border-b-2 transition-colors ${activeTab === 'pending' ? 'border-[#185FA5] text-[#185FA5]' : 'border-transparent text-slate-500 hover:text-slate-700'
							}`}
					>
						Review Queue ({pendingQueue.length})
					</button>
				)}
				{!isReadOnlyAdmin && (
					<button
						type="button"
						onClick={() => { setActiveTab('edit_requests'); setStatusFilter('all'); }}
						className={`pb-2.5 text-sm font-semibold border-b-2 transition-colors ${activeTab === 'edit_requests' ? 'border-[#185FA5] text-[#185FA5]' : 'border-transparent text-slate-500 hover:text-slate-700'
							}`}
					>
						Edit Requests ({editRequestsQueue.length})
					</button>
				)}
				<button
					type="button"
					onClick={() => { setActiveTab('history'); setStatusFilter('all'); }}
					className={`pb-2.5 text-sm font-semibold border-b-2 transition-colors ${activeTab === 'history' ? 'border-[#185FA5] text-[#185FA5]' : 'border-transparent text-slate-500 hover:text-slate-700'
						}`}
				>
					Review History ({historyQueue.length})
				</button>
				<button
					type="button"
					onClick={() => setActiveTab('user_approvals')}
					className={`pb-2.5 text-sm font-semibold border-b-2 transition-colors ${activeTab === 'user_approvals' ? 'border-[#185FA5] text-[#185FA5]' : 'border-transparent text-slate-500 hover:text-slate-700'
						}`}
				>
					User Access Approvals ({pendingUserApprovals.length})
				</button>
			</div>

			{isQueueLoading ? (
				<TablePageSkeleton rows={7} />
			) : isDetailOpen && selectedRecord ? (
				<section className="rounded-xl border border-[#E2E8F0] bg-white shadow-xs overflow-hidden">
					<div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] bg-[#F8FAFC] px-6 py-4">
						<div className="flex items-center gap-3">
							<button
								type="button"
								onClick={() => setIsDetailOpen(false)}
								className="rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
							>
								← Back to {activeTab === 'overview' ? 'Submission Overview' : 'Review History'}
							</button>
							<div>
								<h2 className="text-lg font-bold text-slate-900">
									{selectedRecord.employee.name} {selectedRecord.employee.employeeId ? `(${selectedRecord.employee.employeeId})` : ''}
								</h2>
								<p className="text-xs text-slate-500">
									Ref: <span className="font-mono font-semibold text-[#185FA5]">{selectedRecord.referenceId}</span> · Tower: {selectedRecord.employee.department || '—'} · Status: <span className="font-semibold text-slate-800">{selectedRecord.status}</span>
								</p>
							</div>
						</div>
						<div className="flex items-center gap-2">
							{isReadOnlyAdmin && (
								<span className="inline-flex items-center rounded-full border border-[#D6E2F0] bg-white px-3 py-1 text-xs font-semibold text-[#5F7898]">
									Managed by Assigned Manager
								</span>
							)}
						</div>
					</div>
					<div className="p-6 space-y-5">
						<div className="overflow-x-auto rounded-lg border border-[#E2E8F0]">
							<table className="w-full border-collapse text-left text-sm">
								<thead>
									<tr className="bg-[#F8FAFC] text-[11px] font-bold uppercase tracking-wider text-slate-500 border-b border-[#E2E8F0]">
										<th className="px-4 py-2.5">Major Process / Process</th>
										<th className="px-4 py-2.5">Sub-Process / Activity</th>
										<th className="px-4 py-2.5">Systems</th>
										<th className="px-4 py-2.5 text-right">Hours</th>
									</tr>
								</thead>
								<tbody className="divide-y divide-[#E2E8F0]">
									{selectedRows.map((row, idx) => (
										<tr key={idx} className="hover:bg-slate-50/70">
											<td className="px-4 py-2.5 font-medium text-slate-800">{row.process || row.majorProcess || '—'}</td>
											<td className="px-4 py-2.5 text-slate-600">{row.subProcess || row.process || '—'}</td>
											<td className="px-4 py-2.5 text-slate-500">{Array.isArray(row.systems) ? row.systems.join(', ') : row.systems || '—'}</td>
											<td className="px-4 py-2.5 text-right tabular-nums font-semibold text-slate-800">{Number(row.timeTakenHoursPerMonth || 0).toFixed(1)}h</td>
										</tr>
									))}
								</tbody>
							</table>
						</div>
						<div className="grid grid-cols-1 gap-4 md:grid-cols-2">
							<div className="rounded-lg border border-[#E2E8F0] bg-slate-50/70 p-4">
								<p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Self-Assessment Narrative</p>
								<p className="mt-2 text-sm text-slate-700">{selectedRows[0]?.comments || 'No comments provided.'}</p>
							</div>
							<div className="rounded-lg border border-[#E2E8F0] bg-slate-50/70 p-4">
								<p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Summary</p>
								<p className="mt-2 text-sm font-semibold text-slate-800">Total Hours: {Number(selectedRecord.totalHours || 0).toFixed(1)}h</p>
							</div>
						</div>
					</div>
				</section>
			) : activeTab === 'overview' || activeTab === 'history' ? (
				<section className="rounded-xl border border-[#E2E8F0] bg-white shadow-xs overflow-hidden">
					<div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] px-5 py-3.5">
						<input
							type="text"
							value={searchQuery}
							onChange={(e) => setSearchQuery(e.target.value)}
							placeholder="Search employee or ID..."
							className="w-full sm:w-72 rounded-lg border border-[#E2E8F0] px-3 py-1.5 text-sm outline-none focus:border-[#185FA5]"
						/>
						<select
							value={towerFilter}
							onChange={(e) => setTowerFilter(e.target.value)}
							className="rounded-lg border border-[#E2E8F0] px-3 py-1.5 text-sm text-slate-700 outline-none focus:border-[#185FA5]"
						>
							<option value="all">All Towers</option>
							{towerOptions.map((t) => (
								<option key={t} value={t}>{t}</option>
							))}
						</select>
					</div>
					<div className="overflow-x-auto">
						<table className="w-full border-collapse text-left text-sm">
							<thead>
								<tr className="bg-[#F8FAFC] text-[11px] font-bold uppercase tracking-wider text-slate-500 border-b border-[#E2E8F0]">
									<th className="px-5 py-3">Employee</th>
									<th className="px-5 py-3">ID</th>
									<th className="px-5 py-3">Tower / Department</th>
									<th className="px-5 py-3">Status</th>
									<th className="px-5 py-3">Total Hours</th>
									<th className="px-5 py-3 text-right">Action</th>
								</tr>
							</thead>
							<tbody className="divide-y divide-[#E2E8F0]">
								{activeQueue
									.slice((currentPage - 1) * pageSize, currentPage * pageSize)
									.map((record) => (
										<tr key={record.referenceId} className="hover:bg-slate-50/70">
											<td className="px-5 py-3 font-semibold text-slate-900">{record.employee.name}</td>
											<td className="px-5 py-3 font-mono text-xs text-slate-600">{record.employee.employeeId || '—'}</td>
											<td className="px-5 py-3 text-slate-600">{record.employee.department || '—'}</td>
											<td className="px-5 py-3">
												<span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${reviewBadgeClass(record.status)}`}>
													{record.status}
												</span>
											</td>
											<td className="px-5 py-3 tabular-nums text-slate-700">{Number(record.totalHours || 0).toFixed(1)}h</td>
											<td className="px-5 py-3 text-right">
												<button
													type="button"
													onClick={() => {
														setSelectedReferenceId(record.referenceId);
														setIsDetailOpen(true);
													}}
													className="rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-semibold text-[#185FA5] hover:bg-blue-50"
												>
													View Details
												</button>
											</td>
										</tr>
									))}
							</tbody>
						</table>
					</div>
				</section>
			) : (
				<section className="rounded-xl border border-[#E2E8F0] bg-white shadow-xs overflow-hidden">
					<div className="grid grid-cols-1 lg:grid-cols-[320px_1fr] lg:h-[650px]">
						<aside className="border-r border-[#E2E8F0] bg-white flex flex-col h-full overflow-hidden flex-shrink-0">
							<div className="px-4 py-3 border-b border-[#E2E8F0] space-y-2 flex-shrink-0">
								<h2 className="text-base font-bold text-slate-900">Review Queue</h2>
								<input
									type="text"
									value={searchQuery}
									onChange={(e) => setSearchQuery(e.target.value)}
									placeholder="Search employee or ID..."
									className="w-full rounded-lg border border-[#E2E8F0] px-2.5 py-1.5 text-xs outline-none focus:border-[#185FA5]"
								/>
								<div className="grid grid-cols-2 gap-1.5">
									<select
										value={towerFilter}
										onChange={(e) => setTowerFilter(e.target.value)}
										className="truncate pr-7 rounded-lg border border-[#E2E8F0] px-2 py-1 text-[11px] text-slate-700 outline-none focus:border-[#185FA5]"
									>
										<option value="all">All Towers</option>
										{towerOptions.map((t) => (
											<option key={t} value={t}>{t}</option>
										))}
									</select>
									<select
										value={statusFilter}
										onChange={(e) => setStatusFilter(e.target.value)}
										className="truncate pr-7 rounded-lg border border-[#E2E8F0] px-2 py-1 text-[11px] text-slate-700 outline-none focus:border-[#185FA5]"
									>
										<option value="all">All Statuses</option>
										<option value="Under Review">Under Review</option>
										<option value="Approved">Approved</option>
										<option value="Changes Requested">Changes Requested</option>
									</select>
								</div>
							</div>

							<div className="divide-y divide-[#E2E8F0] overflow-y-auto flex-1 custom-scrollbar">
								{activeQueue.length === 0 ? (
									<div className="rounded-xl border border-[#DCE6F3] bg-white px-3 py-4 text-xs text-[#7086A1]">
										No submissions in this queue.
									</div>
								) : (
									activeQueue.map((record) => (
										<button
											key={record.referenceId}
											type="button"
											onClick={() => setSelectedReferenceId(record.referenceId)}
											className={`w-full rounded-xl border px-3 py-3 text-left transition-all ${selectedRecord?.referenceId === record.referenceId
												? 'border-[#B7CBE7] bg-white shadow-[0_4px_12px_rgba(16,42,80,0.08)]'
												: 'border-[#DDE7F3] bg-white hover:border-[#BCD1EB]'
												}`}
										>
											<div className="flex items-center gap-2.5">
												<div className="h-8 w-8 rounded-full bg-[#E8EEF7] text-[#5C7597] text-xs font-bold flex items-center justify-center">
													{initialsOf(record.employee.name)}
												</div>
												<div className="min-w-0">
													<p className="text-base font-bold text-[#102846] truncate">{record.employee.name}</p>
													{(() => {
														const badge = getSubmissionAccountBadge(record.employee.employeeId, record.employee.email);
														return badge ? (
															<span className={`mt-1 inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${badge.className}`}>
																{badge.label}
															</span>
														) : null;
													})()}
													<p className="text-xs font-semibold uppercase tracking-[0.13em] text-[#8CA0BA]">{record.employee.title || 'Employee'}</p>
													{record.employee.employeeId && (
														<p className="text-xs text-[#5D789A] mt-0.5">Employee ID: {record.employee.employeeId}</p>
													)}
													<p className="text-xs font-mono text-[#1C5FA8] mt-0.5 truncate" title={record.referenceId}>
														Reference: {record.referenceId}
													</p>
												</div>
											</div>

											<span
												className={`mt-3 inline-flex items-center rounded-full border px-3 py-1 text-xs font-bold uppercase tracking-widest ${reviewBadgeClass(record.status)}`}
											>
												{record.status === 'Approved' ? 'Final Approval Granted' : record.status}
											</span>

											<p className="mt-2 text-xs italic text-[#6F86A4] line-clamp-2">
												{record.payload.rows[0]?.comments ||
													(record.status === 'Approved'
														? 'Final approval granted. Review completed.'
														: record.status === 'Changes Requested'
															? 'Changes are required from the employee.'
															: 'Awaiting manager review.')}
											</p>
										</button>
									))
								)}
							</div>
						</aside>

						<div className="bg-[#F4F8FD] flex flex-col h-full overflow-hidden">
							{selectedRecord ? (
								<>
									<div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-[#E1EAF6] flex-shrink-0">
										<div>
											<h2 className="text-2xl font-bold text-[#1C5FA8]">WDT Detailed Analysis</h2>
											<p className="mt-1 text-sm text-[#5D789A]">
												Employee: {selectedRecord.employee.name}
												{selectedRecord.employee.employeeId ? ` (${selectedRecord.employee.employeeId})` : ''}
												{(() => {
													const badge = getSubmissionAccountBadge(selectedRecord.employee.employeeId, selectedRecord.employee.email);
													return badge ? (
														<span className={`ml-2 inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${badge.className}`}>
															{badge.label}
														</span>
													) : null;
												})()}
												{' · '}
												<span className="font-mono font-semibold text-[#1C5FA8]">Reference: {selectedRecord.referenceId}</span>
												{' · '}
												Status: <span className="font-semibold text-[#102846]">{selectedRecord.status}</span>
											</p>
											{!isReadOnlyAdmin && (selectedRecord as any).editRequest?.status === 'pending' && (
												<div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
													<p className="font-bold">Pending Edit Access Request</p>
													<p className="mt-1"><span className="font-semibold">Reason:</span> {(selectedRecord as any).editRequest.reason}</p>
													<p><span className="font-semibold">Target:</span> {(selectedRecord as any).editRequest.targetArea}</p>
													<p><span className="font-semibold">Details:</span> {(selectedRecord as any).editRequest.details}</p>
													<div className="mt-2.5 flex gap-2">
														<button
															type="button"
															onClick={async () => {
																const comment = window.prompt('Optional approval comment:') ?? '';
																const res = await decideWdtEditRequest((selectedRecord as any)._id || selectedRecord.referenceId, { decision: 'approve', comment });
																if (res.ok) {
																	const refreshed = await loadBperSubmissions();
																	if (Array.isArray(refreshed)) setAllSubmissions(refreshed);
																}
															}}
															className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
														>
															Grant Edit Access
														</button>
														<button
															type="button"
															onClick={() => {
																setRejectModalRecordId((selectedRecord as any)._id || selectedRecord.referenceId);
																setRejectModalComment('');
															}}
															className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700"
														>
															Reject Request
														</button>
													</div>
												</div>
											)}
										</div>
										<div className="flex items-center gap-2">
											<UniversalDownloadButton
												isChart={false}
												title={`WDT Activities (${selectedRecord.referenceId})`}
												filename={`wdt-${selectedRecord.referenceId}`}
												getData={() => selectedRows.map((r, i) => ({
													'Sr No': i + 1,
													'Process': r.process || r.majorProcess,
													'Sub Process': r.subProcess || r.process,
													'Monthly Hours': Number(r.timeTakenHoursPerMonth || 0).toFixed(1),
													'Daily Volume': r.dailyVolume || 0,
													'Frequency': r.frequency || 'Daily',
													'Automation Potential': r.automationPotential || 'Medium',
													'Comments': r.comments || ''
												}))}
											/>
										</div>
									</div>

									<div className="space-y-2.5 px-5 py-4 overflow-y-auto flex-1 custom-scrollbar">
										{isDetailLoading && (
											<div className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 flex items-center justify-between animate-pulse">
												<div className="flex items-center gap-3">
													<div className="h-4 w-4 rounded-full border-2 border-blue-600 border-t-transparent animate-spin" />
													<p className="text-xs font-semibold text-blue-900">Loading full activity rows for this submission...</p>
												</div>
												<span className="text-[11px] font-bold uppercase tracking-wider text-blue-700">On-demand</span>
											</div>
										)}
										{selectedRows.map((row, index) => {
											const isFlagOpen = canReviewSelected && flagRowIndex === index;
											const savedRowFlag = selectedFlags.find((item) => item.rowIndex === index);

											return (
												<div key={`${row.process}-${row.subProcess}-${index}`} className="overflow-hidden rounded-xl border border-[#DCE6F3] bg-white">
													<div className="flex items-start justify-between gap-4 px-4 py-3.5">
														<div>
															<p className="text-lg font-bold text-[#1E5EA9]">{row.subProcess || row.process}</p>
															<p className="mt-0.5 text-sm text-[#3E5778]">{row.process || row.majorProcess}</p>
														</div>
														<div className="flex items-center gap-3">
															<p className="text-2xl font-bold text-[#0F2242]">{Number(row.timeTakenHoursPerMonth || 0).toFixed(1)}</p>
															{isReadOnlyAdmin ? (
																<div className="flex items-center justify-end">
																	<span className="inline-flex items-center rounded-full border border-[#D6E2F0] bg-[#F8FAFC] px-3 py-1.5 text-xs font-semibold text-[#5F7898]">
																		Managed by Assigned Manager
																	</span>
																</div>
															) : canReviewSelected ? (
																<button
																	type="button"
																	onClick={() => {
																		setFlagRowIndex(index);
																		setFlagDraft(savedRowFlag?.note ?? '');
																	}}
																	className={`rounded-md p-1.5 transition-colors ${isFlagOpen || savedRowFlag ? 'text-red-500' : 'text-[#B8C6D8] hover:text-[#7E95B1]'}`}
																	aria-label="Flag task"
																>
																	<Flag className="h-4 w-4" />
																</button>
															) : (
																<span className="inline-flex items-center rounded-md bg-slate-100 px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-500">
																	Reviewed
																</span>
															)}
														</div>
													</div>

													{savedRowFlag && !isFlagOpen && (
														<div className="border-t border-[#F2D3D7] bg-[#FFF6F7] px-4 py-2.5">
															<p className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#C42E2F]">Saved Flag</p>
															<p className="mt-1 text-xs text-[#8A3E49]">{savedRowFlag.note}</p>
														</div>
													)}

													{isFlagOpen && (
														<div className="border-t border-[#F0C3C7] bg-[#FFF3F4] px-4 py-3">
															<p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#C42E2F]">Supervisor Revision Request</p>
															<textarea
																value={flagDraft}
																onChange={(event) => setFlagDraft(event.target.value)}
																placeholder="Please clarify if this coordination included the weekend surge shift..."
																className="mt-2.5 h-20 w-full resize-none rounded-xl border border-[#F2C5CA] bg-white px-3 py-2.5 text-xs text-[#4C627E] outline-none focus:border-[#E79AA4] focus:ring-2 focus:ring-[#FAD9DE]"
															/>
															<div className="mt-2.5 flex items-center justify-end gap-3">
																<button type="button" onClick={() => setFlagRowIndex(null)} className="text-xs font-semibold text-[#6E829D] hover:text-[#4D6380]">
																	Discard
																</button>
																<button
																	type="button"
																	onClick={saveFlag}
																	className="rounded-lg bg-[#E92D2D] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#CF2424]"
																>
																	Save Flag
																</button>
															</div>
														</div>
													)}
												</div>
											);
										})}

										<div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
											<div className="rounded-xl border border-[#DDE7F3] bg-white p-4">
												<p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#8FA4BE]">Self-Assessment Narrative</p>
												<p className="mt-2.5 text-sm text-[#3E5878]">{selectedRows[0]?.comments || 'No comments provided.'}</p>
											</div>
											<div className="rounded-xl border border-[#DDE7F3] bg-white p-4 flex items-center justify-center text-center">
												<p className="text-sm text-[#97AABF]">No additional documents attached.</p>
											</div>
										</div>
									</div>

									<div className="border-t border-[#DFE8F4] bg-white px-5 py-3.5 flex-shrink-0">
										<div className="flex flex-col gap-3">
											{!canReviewSelected && (
												<div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-700 leading-relaxed">
													<span className="font-semibold text-slate-900">Review Completed:</span>{' '}
													<span className="font-medium text-slate-800">
														{selectedRecord.status === 'Approved' ? 'Approved' : 'Returned for Revision'}
													</span>
													{latestReviewComment ? (
														<>
															<span className="mx-1.5 text-slate-400">·</span>
															<span className="text-slate-600">{latestReviewComment}</span>
														</>
													) : ''}
												</div>
											)}

											<div className="grid grid-cols-1 gap-3 xl:grid-cols-[1fr_auto] xl:items-center">
												<div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-y-4 gap-x-3 items-center">
													<Metric label="Total Hours" value={totalHours.toFixed(1)} accent="text-[#0F2444]" />
													<Metric label="Flags Raised" value={String(flaggedCount).padStart(2, '0')} accent="text-[#D92D2D]" />
													<Metric label="Avg Turnaround" value={`${selectedRows.length ? (totalHours / selectedRows.length).toFixed(1) : '0.0'}h`} accent="text-[#0F2444]" />
													<Metric label="Submission Rate" value="100%" accent="text-[#0F2444]" />
													<Metric label="Team Compliance" value="50%" accent="text-[#169F54]" />
												</div>

												{isReadOnlyAdmin ? (
													<div className="flex items-center justify-end">
														<span className="inline-flex items-center rounded-full border border-[#D6E2F0] bg-[#F8FAFC] px-3 py-1.5 text-xs font-semibold text-[#5F7898]">
															Managed by Assigned Manager
														</span>
													</div>
												) : canReviewSelected ? (
													<div className="flex flex-wrap items-center justify-end gap-2.5">
														<button
															type="button"
															onClick={() => openReviewModal('Recall')}
															className="rounded-xl border border-[#CFDBEB] bg-white px-4 py-2.5 text-sm font-semibold text-[#374F70] hover:bg-[#F7FAFF]"
														>
															Recall
														</button>
														<button
															type="button"
															onClick={() => openReviewModal('Changes Requested')}
															className="rounded-xl border border-[#CFDBEB] bg-white px-4 py-2.5 text-sm font-semibold text-[#374F70] hover:bg-[#F7FAFF]"
														>
															Return for Revision
														</button>
														<button
															type="button"
															onClick={() => openReviewModal('Approved')}
															className="inline-flex items-center gap-2 rounded-xl bg-[#031F45] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#062B5F]"
														>
															<Check className="h-4 w-4" />
															Complete Review
														</button>
													</div>
												) : canUnlockSelected ? (
													<div className="flex flex-wrap items-center justify-end gap-2.5">
														<button
															type="button"
															onClick={() => openReviewModal('Recall')}
															className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm font-semibold text-amber-700 hover:bg-amber-100"
														>
															Unlock / Recall
														</button>
													</div>
												) : null}
											</div>
										</div>
									</div>
								</>
							) : (
								<div className="px-8 py-12 text-[#7087A2]">No forms available to review right now.</div>
							)}
						</div>
					</div>
				</section>
			)}

			{isReviewModalOpen && (
				<div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
					<div className="w-full max-w-lg rounded-2xl border border-[#DDE7F3] bg-white shadow-2xl">
						<div className="flex items-center justify-between border-b border-[#E1EAF6] px-6 py-4">
							<h3 className="text-xl font-bold text-[#102846]">Confirm {reviewStatus}</h3>
							<button onClick={() => setIsReviewModalOpen(false)} className="text-[#8CA0BA] hover:text-[#5C7597]">
								<X size={20} />
							</button>
						</div>
						<div className="p-6">
							<p className="text-sm text-[#4D6380]">
								You are about to {reviewStatus === 'Approved' ? 'approve' : reviewStatus === 'Changes Requested' ? 'request changes for' : 'Recall access to'} <strong>{selectedRecord?.employee.name}'s</strong> submission.
							</p>
							<div className="mt-4">
								<label className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#8FA4BE]">
									Review Comments / Guidance
								</label>
								<textarea
									value={reviewComment}
									onChange={(e) => setReviewComment(e.target.value)}
									placeholder="Add general comments or specific instructions..."
									className="mt-2 h-32 w-full resize-none rounded-xl border border-[#CFDBEB] p-3 text-sm outline-none focus:border-[#1A5BA7] focus:ring-2 focus:ring-[#EBF4FF]"
								/>
							</div>
							<div className="mt-6 flex gap-3">
								<button
									onClick={() => setIsReviewModalOpen(false)}
									className="flex-1 rounded-xl border border-[#CFDBEB] py-2.5 text-sm font-semibold text-[#374F70] hover:bg-slate-50"
								>
									Cancel
								</button>
								<button
									onClick={submitReview}
									disabled={isMutating}
									className={`flex-1 rounded-xl py-2.5 text-sm font-semibold text-white ${isMutating ? 'opacity-70 cursor-not-allowed bg-slate-500 hover:bg-slate-500' :
										reviewStatus === 'Approved' ? 'bg-[#031F45] hover:bg-[#062B5F]' : reviewStatus === 'Recall' ? 'bg-[#D98326] hover:bg-[#C97218]' : 'bg-[#E92D2D] hover:bg-[#CF2424]'
										}`}
								>
									{`Confirm ${reviewStatus}`}
								</button>
							</div>
						</div>
					</div>
				</div>
			)}

			{rejectModalRecordId && (
				<div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
					<div className="w-full max-w-md rounded-2xl border border-[#DDE7F3] bg-white p-6 shadow-2xl">
						<h3 className="text-lg font-bold text-slate-900">Reject Edit Access Request</h3>
						<p className="mt-1 text-xs text-slate-500">Provide an optional reason for declining this edit request.</p>
						<textarea
							rows={3}
							value={rejectModalComment}
							onChange={(e) => setRejectModalComment(e.target.value)}
							placeholder="Optional rejection comment..."
							className="mt-3 w-full rounded-xl border border-[#DDE7F3] px-3 py-2 text-sm text-slate-700 outline-none focus:border-[#185FA5]"
						/>
						<div className="mt-4 flex justify-end gap-2">
							<button
								type="button"
								onClick={() => setRejectModalRecordId(null)}
								className="rounded-xl border border-[#CFDBEB] px-4 py-2 text-xs font-semibold text-[#374F70] hover:bg-slate-50"
							>
								Cancel
							</button>
							<button
								type="button"
								onClick={async () => {
									const targetId = rejectModalRecordId;
									setRejectModalRecordId(null);
									const res = await decideWdtEditRequest(targetId, { decision: 'reject', comment: rejectModalComment.trim() });
									if (res.ok) {
										const refreshed = await loadBperSubmissions();
										if (Array.isArray(refreshed)) setAllSubmissions(refreshed);
									}
								}}
								className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700"
							>
								Confirm Rejection
							</button>
						</div>
					</div>
				</div>
			)}
		</div>
	);
}

function Metric({ label, value, accent }: { label: string; value: string; accent: string }) {
	return (
		<div>
			<p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#8FA4BE]">{label}</p>
			<p className={`mt-1 text-lg font-extrabold tabular-nums ${accent}`}>{value}</p>
		</div>
	);
}
