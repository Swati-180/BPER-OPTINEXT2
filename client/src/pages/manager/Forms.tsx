import { useEffect, useMemo, useState } from 'react';
import { Check, Download, Flag, Printer, X, FileSpreadsheet } from 'lucide-react';
import { apiFetch, decideWdtEditRequest, exportToCSV, exportToExcelClient } from '../../lib/api';
import { loadAuthUser } from '../../lib/authStorage';
import { TableLoadingRow, TablePageSkeleton } from '../../components/PortalSkeletons';
import { UniversalDownloadButton } from '../../components/common/UniversalDownloadButton';
import {
	applyManagerReviewToSubmission,
	loadBperSubmissions,
	loadBperSubmissionDetail,
	type BperSubmissionRecord,
} from '../employee/bperSubmissionStorage';

type QueueTab = 'pending' | 'edit_requests' | 'history';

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
	const [refreshTick, setRefreshTick] = useState(0);
	const [activeTab, setActiveTab] = useState<QueueTab>('pending');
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
			const isPrivileged = currentUser && (
				currentUser.role === 'admin' ||
				currentUser.role === 'manager' ||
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

	const editRequestsQueue = useMemo(() => {
		return allSubmissions.filter((item: any) => item.editRequest?.status === 'pending');
	}, [allSubmissions]);

	const activeQueue =
		activeTab === 'pending'
			? pendingQueue
			: activeTab === 'edit_requests'
				? editRequestsQueue
				: historyQueue;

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

	function handlePrintSelectedRecord() {
		if (!selectedRecord) return;
		window.print();
	}

		function handleExportExcelSelectedRecord() {
		if (!selectedRecord || selectedRows.length === 0) return;

		const rowsForExport = selectedRows.map((row, index) => ({
			'#': index + 1,
			'Form ID': selectedRecord.referenceId,
			'Employee ID': selectedRecord.employee.employeeId,
			'Employee Name': selectedRecord.employee.name,
			'Major Process': row.majorProcess || '',
			'Process': row.process || '',
			'Sub Process': row.subProcess || '',
			'Frequency': row.frequency || '',
			'Monthly Volume': Number(row.volumePerMonth || 0),
			'Time Taken (Mins)': Number(row.timeTakenMins || 0),
			'Monthly Workload Hours': Number(row.timeTakenHoursPerMonth || 0),
			'Applications Used': row.applicationsUsed || '',
			'Comments / Notes': row.comments || '',
		}));

		exportToExcelClient(rowsForExport, `wdt-${selectedRecord.referenceId}`);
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

	return (
		<div className="space-y-4 animate-in fade-in duration-500">
			{isQueueLoading ? (
				<TablePageSkeleton rows={7} />
			) : (
			<section className="rounded-2xl border border-[#D9E4F2] bg-white shadow-[0_6px_18px_rgba(16,42,80,0.08)] overflow-hidden">
				<div className="grid grid-cols-1 lg:grid-cols-[280px_1fr] lg:h-[650px]">
					<aside className="border-r border-[#DDE7F3] bg-[#F8FBFF] flex flex-col h-full overflow-hidden flex-shrink-0">
						<div className="px-4 py-3 border-b border-[#E1EAF6] flex-shrink-0">
							<h1 className="text-2xl font-bold text-[#0F2649]">Review Queue</h1>
							<p className="mt-0.5 text-xs font-semibold text-[#8CA0BA]">Team Submissions</p>
						</div>

						<div className="flex border-b border-[#E1EAF6] flex-shrink-0">
							<button
								type="button"
								onClick={() => setActiveTab('pending')}
								className={`flex-1 px-3 py-2.5 text-sm font-semibold transition-colors ${
									activeTab === 'pending'
										? 'text-[#1A5BA7] border-b-3 border-[#1A5BA7] bg-white'
										: 'text-[#8A9FB9] hover:text-[#5E7898]'
								}`}
							>
								Pending ({pendingQueue.length})
							</button>
							<button
								type="button"
								onClick={() => setActiveTab('edit_requests')}
								className={`flex-1 px-2 py-2.5 text-sm font-semibold transition-colors ${
									activeTab === 'edit_requests'
										? 'text-[#1A5BA7] border-b-3 border-[#1A5BA7] bg-white'
										: 'text-[#8A9FB9] hover:text-[#5E7898]'
								}`}
							>
								Edit Requests ({editRequestsQueue.length})
							</button>
							<button
								type="button"
								onClick={() => setActiveTab('history')}
								className={`flex-1 px-3 py-2.5 text-sm font-semibold transition-colors ${
									activeTab === 'history'
										? 'text-[#1A5BA7] border-b-3 border-[#1A5BA7] bg-white'
										: 'text-[#8A9FB9] hover:text-[#5E7898]'
								}`}
							>
								History
							</button>
						</div>

						<div className="space-y-2.5 p-2.5 overflow-y-auto flex-1 custom-scrollbar">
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
										className={`w-full rounded-xl border px-3 py-3 text-left transition-all ${
											selectedRecord?.referenceId === record.referenceId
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
										{(selectedRecord as any).editRequest?.status === 'pending' && (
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
														onClick={async () => {
															const comment = window.prompt('Optional rejection comment:') ?? '';
															const res = await decideWdtEditRequest((selectedRecord as any)._id || selectedRecord.referenceId, { decision: 'reject', comment });
															if (res.ok) {
																const refreshed = await loadBperSubmissions();
																if (Array.isArray(refreshed)) setAllSubmissions(refreshed);
															}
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
										<button
											type="button"
											onClick={handlePrintSelectedRecord}
											className="h-9 w-9 rounded-lg border border-[#D2DEED] bg-white text-[#6D85A5] flex items-center justify-center hover:bg-[#F7FAFF]"
										>
											<Printer className="h-4 w-4" />
										</button>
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
														{canReviewSelected ? (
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

											{canReviewSelected ? (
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
									className={`flex-1 rounded-xl py-2.5 text-sm font-semibold text-white ${
										isMutating ? 'opacity-70 cursor-not-allowed bg-slate-500 hover:bg-slate-500' :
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

			<section className="rounded-2xl border border-[#D9E4F2] bg-white shadow-[0_6px_18px_rgba(16,42,80,0.08)] overflow-hidden">
				<div className="border-b border-[#E1EAF6] px-5 py-4">
					<h3 className="text-xl font-bold text-[#0F2649]">Pending User Approvals</h3>
				</div>

				<div className="overflow-x-auto">
					<table className="w-full min-w-140 border-collapse text-left">
						<thead>
							<tr className="bg-[#F5F8FD] text-[11px] font-bold uppercase tracking-[0.12em] text-[#617D9D] border-b border-[#E3EAF4]">
								<th className="px-5 py-3">Name</th>
								<th className="px-5 py-3">Email</th>
								<th className="px-5 py-3">Role</th>
								<th className="px-5 py-3">Form Access</th>
								<th className="px-5 py-3 text-right">Actions</th>
							</tr>
						</thead>
						<tbody>
							{isPendingUsersLoading ? (
								<TableLoadingRow colSpan={5} />
							) : pendingUserApprovals.length === 0 ? (
								<tr>
									<td colSpan={5} className="px-5 py-8 text-center text-xs text-[#6D839F]">
										No pending user approvals.
									</td>
								</tr>
							) : (
								pendingUserApprovals.map((item) => (
									<tr key={item.id} className="border-b border-[#E7EDF6] last:border-b-0">
										<td className="px-5 py-4 text-sm font-semibold text-[#102846]">{item.name}</td>
										<td className="px-5 py-4 text-sm text-[#3A587D]">{item.email}</td>
										<td className="px-5 py-4">
											<span className="inline-flex rounded-full border border-[#C8D8EF] bg-[#EAF2FF] px-3 py-1 text-xs font-semibold uppercase text-[#1E5CCA]">
												{item.role || 'Employee'}
											</span>
										</td>
										<td className="px-5 py-4">
											<span className="inline-flex rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-700">
												Pending Approval
											</span>
										</td>
										<td className="px-5 py-4">
											<div className="flex justify-end gap-2">
												<button
													type="button"
													disabled={isMutating}
													onClick={() => resolvePendingUserApproval(item.id, true)}
													className="inline-flex items-center gap-1 rounded-lg bg-[#0D9E67] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0B8758] disabled:opacity-50"
													title="Grant access to submit forms even when the submission window is closed"
												>
													<Check className="h-3.5 w-3.5" />
													Grant Access
												</button>
												<button
													type="button"
													disabled={isMutating}
													onClick={() => resolvePendingUserApproval(item.id, false)}
													className="inline-flex items-center gap-1 rounded-lg bg-[#EB2020] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#CF1C1C] disabled:opacity-50"
												>
													<X className="h-3.5 w-3.5" />
													Deactivate
												</button>
											</div>
										</td>
									</tr>
								))
							)}
						</tbody>
					</table>
				</div>
			</section>

		</div>
	);
}

function Metric({ label, value, accent }: { label: string; value: string; accent: string }) {
	return (
		<div className="space-y-0.5">
			<p className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#8A9FBA]">{label}</p>
			<p className={`text-lg font-bold ${accent}`}>{value}</p>
		</div>
	);
}
