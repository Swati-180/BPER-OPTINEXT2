import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle, CheckCircle2, ChevronDown, ChevronRight, Clock, Layers,
  Loader2, Plus, Search, Send, ShieldCheck, X
} from 'lucide-react';
import { apiFetch, createCustomActivity, createCustomProcess, getTaxonomyProcesses } from '../../lib/api';
import { loadTenantContext } from '../../lib/authStorage';
import ProcessSelectionTimeline from '../../components/ProcessSelectionTimeline';
import type { ProcessSelectionItem, ProjectOnboardingData } from '../../components/AdminOnboardingGate';
import PostOnboardingTip from './PostOnboardingTip';

interface TaxonomyRow {
  _id?: string;
  majorProcess: string;
  process: string;
  subProcesses?: string[];
  department?: string;
}

function keyOf(majorProcess: string, process: string) {
  return `${majorProcess}::${process}`;
}

export default function ProcessSelectionStep({ data, onChanged, onAdvanced, isEditMode = false }: {
  data: ProjectOnboardingData;
  onChanged: () => void;
  onAdvanced: () => void;
  isEditMode?: boolean;
}) {
  const tenant = loadTenantContext();
  const projectId = tenant?.projectId;
  const selection = data.processSelection;
  const smStatus = data.onboarding.steps.superManagerInvite.status;
  const smAccepted = smStatus === 'accepted';
  const status = selection.status;

  const [catalog, setCatalog] = useState<TaxonomyRow[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [selectedProcesses, setSelectedProcesses] = useState<Set<string>>(() => new Set());
  const [leaves, setLeaves] = useState<Record<string, Set<string>>>({});
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [searchQuery, setSearchQuery] = useState('');
  const [customMajor, setCustomMajor] = useState('');
  const [showNewMajor, setShowNewMajor] = useState(false);
  const [newMajorName, setNewMajorName] = useState('');
  const [customProcessName, setCustomProcessName] = useState('');
  const [customLeavesText, setCustomLeavesText] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const initialised = useRef(false);

  useEffect(() => {
    if (initialised.current) return;
    initialised.current = true;
    const processKeys = new Set<string>();
    const leafMap: Record<string, Set<string>> = {};
    for (const item of selection.items || []) {
      const key = keyOf(item.majorProcess, item.process);
      processKeys.add(key);
      leafMap[key] = new Set([...(item.subProcesses || []), ...(item.activities || [])]);
    }
    setSelectedProcesses(processKeys);
    setLeaves(leafMap);
    // Open the majors that contain selections by default (others stay
    // collapsed), so saved/sent-back selections are visible without searching.
    setExpanded(Object.fromEntries([...new Set((selection.items || []).map(item => item.majorProcess))].map(major => [major, true])));
  }, [selection.items]);

  const loadCatalog = useCallback(async (forceRefresh = false) => {
    setLoadingCatalog(true);
    setCatalogError(null);
    try {
      const rows = await getTaxonomyProcesses(
        tenant?.department || 'All',
        forceRefresh ? { forceRefresh: true } : undefined
      );
      const safeRows = Array.isArray(rows) ? rows : [];
      setCatalog(safeRows);
      return safeRows;
    } catch (err) {
      setCatalogError(err instanceof Error ? err.message : 'Unable to load the process catalog.');
      return [] as TaxonomyRow[];
    } finally {
      setLoadingCatalog(false);
    }
  }, [tenant?.department]);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  const grouped = useMemo(() => {
    const map = new Map<string, TaxonomyRow[]>();
    for (const row of catalog) {
      const major = row.majorProcess || 'Other';
      const list = map.get(major) || [];
      list.push(row);
      map.set(major, list);
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [catalog]);

  // View-only search filter over the catalog tree. Selections are never
  // touched: hidden (filtered-out) selected items stay selected and are
  // still submitted. Each visible entry carries the leaves to display:
  // all leaves when the major/process matches, only matching leaves when
  // just a sub-process matches.
  const normalizedQuery = searchQuery.trim().toLowerCase();
  const isSearching = normalizedQuery.length > 0;
  const visibleGroups = useMemo(() => {
    if (!isSearching) {
      return grouped.map(([major, rows]) => ({
        major,
        fullRows: rows,
        entries: rows.map(row => ({ row, leaves: row.subProcesses || [] })),
      }));
    }
    const result: Array<{
      major: string;
      fullRows: TaxonomyRow[];
      entries: Array<{ row: TaxonomyRow; leaves: string[] }>;
    }> = [];
    for (const [major, rows] of grouped) {
      const majorMatches = major.toLowerCase().includes(normalizedQuery);
      const entries: Array<{ row: TaxonomyRow; leaves: string[] }> = [];
      for (const row of rows) {
        const processMatches = row.process.toLowerCase().includes(normalizedQuery);
        const matchingLeaves = (row.subProcesses || []).filter(leaf =>
          leaf.toLowerCase().includes(normalizedQuery));
        if (!majorMatches && !processMatches && matchingLeaves.length === 0) continue;
        entries.push({
          row,
          leaves: majorMatches || processMatches ? (row.subProcesses || []) : matchingLeaves,
        });
      }
      if (entries.length > 0) result.push({ major, fullRows: rows, entries });
    }
    return result;
  }, [grouped, isSearching, normalizedQuery]);

  const buildItems = (): ProcessSelectionItem[] => {
    const items: ProcessSelectionItem[] = [];
    const known = new Set<string>();
    for (const row of catalog) {
      const key = keyOf(row.majorProcess, row.process);
      if (!selectedProcesses.has(key)) continue;
      const selectedLeaves: string[] = Array.from<string>(leaves[key] || new Set<string>());
      items.push({
        majorProcess: row.majorProcess,
        process: row.process,
        subProcesses: selectedLeaves,
        // Taxonomy stores activities as sub-processes; mirror them so both
        // fields used by the selection model stay in sync.
        activities: selectedLeaves
      });
      known.add(key);
    }
    for (const item of selection.items || []) {
      const key = keyOf(item.majorProcess, item.process);
      if (selectedProcesses.has(key) && !known.has(key)) items.push(item);
    }
    return items;
  };

  const totalActivities = Array.from(selectedProcesses).reduce(
    (sum, key) => sum + (leaves[key]?.size || 0), 0
  );
  const locked = status === 'in_review' || (status === 'approved' && !isEditMode);

  const toggleProcess = (key: string) => {
    if (locked) return;
    setSelectedProcesses(previous => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleLeaf = (key: string, leaf: string) => {
    if (locked) return;
    setLeaves(previous => {
      const next = new Set(previous[key] || []);
      if (next.has(leaf)) next.delete(leaf);
      else next.add(leaf);
      return { ...previous, [key]: next };
    });
  };

  const selectAll = () => {
    if (locked) return;
    const nextProcesses = new Set<string>();
    const nextLeaves: Record<string, Set<string>> = {};
    for (const row of catalog) {
      const key = keyOf(row.majorProcess, row.process);
      nextProcesses.add(key);
      if (Array.isArray(row.subProcesses) && row.subProcesses.length > 0) {
        nextLeaves[key] = new Set(row.subProcesses);
      }
    }
    setSelectedProcesses(nextProcesses);
    setLeaves(nextLeaves);
  };

  const deselectAll = () => {
    if (locked) return;
    setSelectedProcesses(new Set());
    setLeaves({});
  };

  const toggleMajor = (rows: TaxonomyRow[]) => {
    if (locked || rows.length === 0) return;
    const allSelected = rows.every(row => selectedProcesses.has(keyOf(row.majorProcess, row.process)));
    setSelectedProcesses(previous => {
      const next = new Set(previous);
      for (const row of rows) {
        const key = keyOf(row.majorProcess, row.process);
        if (allSelected) next.delete(key);
        else next.add(key);
      }
      return next;
    });
    setLeaves(previous => {
      const next = { ...previous };
      for (const row of rows) {
        const key = keyOf(row.majorProcess, row.process);
        if (allSelected) {
          delete next[key];
        } else if (Array.isArray(row.subProcesses) && row.subProcesses.length > 0) {
          next[key] = new Set(row.subProcesses);
        }
      }
      return next;
    });
  };

  const run = async (kind: string, endpoint: string, body: object, method: string, successMessage: string) => {
    if (!projectId) return;
    setBusy(kind);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch(endpoint, { method, body: JSON.stringify(body) });
      if (!res.ok) {
        const payload = await res.json().catch(() => ({}));
        throw new Error(payload?.message || `Request failed (${res.status})`);
      }
      setNotice(successMessage);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(null);
    }
  };

  const base = `/projects/${projectId}/process-selection`;
  const items = buildItems();

  // Every selected process needs at least one selected sub-process before it
  // can be submitted or approved (manual draft saves stay exempt as WIP).
  const completeValidationError = (() => {
    if (items.length === 0) return 'Select at least one process.';
    const incomplete = items.find(item =>
      new Set([...(item.subProcesses || []), ...(item.activities || [])]).size === 0
    );
    return incomplete ? `Select at least one sub-process for "${incomplete.process}".` : null;
  })();

  const saveDraft = () => run('draft', base, { items }, 'PUT', 'Process list saved as a draft.');
  // Submit sends the current selections with the request; the backend
  // persists them as part of the transition (no separate draft-save entry).
  const submit = async () => {
    if (!projectId || items.length === 0 || !smAccepted) return;
    if (completeValidationError) {
      setError(completeValidationError);
      setNotice(null);
      return;
    }
    setBusy('submit');
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch(`${base}/submit`, {
        method: 'POST',
        body: JSON.stringify({ items, note: '' })
      });
      if (!res.ok) {
        const payload = await res.json().catch(() => ({}));
        throw new Error(payload?.message || `Request failed (${res.status})`);
      }
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(null);
    }
  };

  // Approve sends the current selections with the request; the backend
  // persists them as part of the approval (no separate draft-save entry).
  const approve = async () => {
    if (!projectId || items.length === 0) return;
    if (completeValidationError) {
      setError(completeValidationError);
      setNotice(null);
      return;
    }
    setBusy('approve');
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch(`${base}/approve`, {
        method: 'POST',
        body: JSON.stringify({ items, note: '' })
      });
      if (!res.ok) {
        const payload = await res.json().catch(() => ({}));
        throw new Error(payload?.message || `Request failed (${res.status})`);
      }
      // In the standalone edit page, approving returns straight to Process
      // Operations; in onboarding it refreshes to the approved banner.
      if (isEditMode) {
        onAdvanced();
        return;
      }
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(null);
    }
  };

  const handleAddCustom = async () => {
    if (locked || busy !== null) return;
    const major = (showNewMajor ? newMajorName : customMajor).trim();
    const processName = customProcessName.trim();
    if (!major) {
      setError('Select or enter a major process for the custom process.');
      return;
    }
    if (!processName) {
      setError('Enter a name for the custom process.');
      return;
    }
    const leafNames: string[] = Array.from<string>(new Set(customLeavesText.split(',').map(value => value.trim()).filter(value => value.length > 0)));
    const departmentId = tenant?.department || 'All';
    setBusy('custom');
    setError(null);
    setNotice(null);
    try {
      const existingRow = catalog.find(row => row.majorProcess === major && row.process === processName);
      if (!existingRow) {
        await createCustomProcess({ towerId: major, departmentId, name: processName });
      }
      for (const leaf of leafNames) {
        if (!(existingRow?.subProcesses || []).includes(leaf)) {
          await createCustomActivity({ departmentId, towerId: major, processId: processName, name: leaf });
        }
      }
      const freshRows = await loadCatalog(true);
      const key = keyOf(major, processName);
      if (!freshRows.some(row => keyOf(row.majorProcess, row.process) === key)) {
        // Catalog endpoint didn't return the new row yet (e.g. department
        // filtering) — render it locally so it shows up checked immediately.
        setCatalog(previous => [...previous, {
          _id: `custom-${key}`,
          majorProcess: major,
          process: processName,
          subProcesses: leafNames,
          department: departmentId
        }]);
      }
      setSelectedProcesses(previous => new Set(previous).add(key));
      setLeaves(previous => ({
        ...previous,
        [key]: new Set([...(previous[key] || []), ...leafNames])
      }));
      setExpanded(previous => ({ ...previous, [major]: true }));
      setCustomMajor(major);
      setShowNewMajor(false);
      setNewMajorName('');
      setCustomProcessName('');
      setCustomLeavesText('');
      setNotice('Custom process added to the list.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add custom process.');
    } finally {
      setBusy(null);
    }
  };

  const latestNote = (selection.history || []).at(-1)?.note || undefined;

  return (
    <div className="space-y-5">
      <div>
        <div className="flex items-center gap-2 text-[#165BAA]">
          <Layers size={18} />
          <h2 className="text-lg font-semibold text-slate-900">Select processes</h2>
        </div>
        <p className="mt-1 text-sm text-slate-600">
          Choose the processes, sub-processes and activities that apply to this project. Then send the list
          to your Super Manager for review — or approve it directly.
        </p>
      </div>

      {!isEditMode && <PostOnboardingTip step="processSelection" />}

      {status === 'sm_approved' && (
        <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          <CheckCircle2 size={16} className="mt-0.5 shrink-0" />
          <span>
            <strong>Super Manager approved this list.</strong>{' '}
            Review the selection and click Approve for final approval.
            {latestNote ? <span className="block text-xs">{latestNote}</span> : null}
          </span>
        </div>
      )}
      {status === 'approved' && !isEditMode && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          <span className="flex items-center gap-2"><CheckCircle2 size={16} /> Process list approved for this project.</span>
          <button type="button" onClick={onAdvanced} className="rounded-lg bg-[#165BAA] px-3 py-2 text-xs font-semibold text-white hover:bg-[#124a8a]">
            Continue to team invites →
          </button>
        </div>
      )}
      {status === 'in_review' && (
        <div className="flex items-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-800">
          <Clock size={16} /> The Super Manager is reviewing this list. Edits unlock when changes are sent back.
        </div>
      )}
      {status === 'changes_requested' && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          <p className="flex items-center gap-2 font-semibold"><AlertCircle size={16} /> Changes requested by the Super Manager</p>
          {latestNote && <p className="mt-1 text-xs">{latestNote}</p>}
        </div>
      )}
      {status === 'changes_made' && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          <p className="flex items-center gap-2 font-semibold"><AlertCircle size={16} /> Changes made by the Super Manager</p>
          {latestNote && <p className="mt-1 text-xs">{latestNote}</p>}
        </div>
      )}

      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          <AlertCircle size={16} className="mt-0.5 shrink-0" /> {error}
        </div>
      )}
      {notice && (
        <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
          <CheckCircle2 size={16} className="mt-0.5 shrink-0" /> {notice}
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[1fr_280px]">
        <div className="min-w-0">
          <div className="mb-3 flex items-center gap-2">
            <div className="relative flex-1">
              <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <label className="sr-only" htmlFor="process-search">Search processes</label>
              <input
                id="process-search"
                type="text"
                value={searchQuery}
                onChange={event => setSearchQuery(event.target.value)}
                placeholder="Search processes and sub-processes…"
                disabled={loadingCatalog || Boolean(catalogError)}
                className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-8 text-sm text-slate-800 outline-none focus:border-[#165BAA] disabled:opacity-60"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:text-slate-600"
                >
                  <X size={14} />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={selectAll}
              disabled={locked || isSearching}
              title={isSearching ? 'Clear the search to select all processes' : undefined}
              className="shrink-0 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              Select All
            </button>
            <button
              type="button"
              onClick={deselectAll}
              disabled={locked || isSearching || selectedProcesses.size === 0}
              title={isSearching ? 'Clear the search to deselect all processes' : undefined}
              className="shrink-0 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              Deselect All
            </button>
          </div>
          <div className="max-h-[420px] overflow-y-auto rounded-xl border border-slate-200 bg-slate-50/60 p-4">
          {loadingCatalog && (
            <div className="flex items-center gap-2 text-sm text-slate-500"><Loader2 size={16} className="animate-spin" /> Loading processes…</div>
          )}
          {catalogError && (
            <div className="text-sm text-red-600">
              {catalogError}
              <button type="button" onClick={() => window.location.reload()} className="ml-2 underline">Reload</button>
            </div>
          )}
          {!loadingCatalog && !catalogError && grouped.length === 0 && (
            <p className="text-sm text-slate-500">No processes are available in the catalog for this department.</p>
          )}
          {!loadingCatalog && !catalogError && isSearching && visibleGroups.length === 0 && (
            <p className="text-sm text-slate-500">{`No processes match "${searchQuery.trim()}".`}</p>
          )}
          {visibleGroups.map(({ major, fullRows, entries }) => {
            const open = expanded[major] === true || isSearching;
            const selectedInGroup = fullRows.filter(row => selectedProcesses.has(keyOf(row.majorProcess, row.process))).length;
            const visibleSelected = entries.filter(entry => selectedProcesses.has(keyOf(entry.row.majorProcess, entry.row.process))).length;
            const allInGroup = entries.length > 0 && visibleSelected === entries.length;
            const someInGroup = visibleSelected > 0 && visibleSelected < entries.length;
            return (
              <div key={major} className="border-b border-slate-200 py-2 last:border-0">
                <div className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-white">
                  <input
                    type="checkbox"
                    checked={allInGroup}
                    ref={(el) => { if (el) el.indeterminate = someInGroup; }}
                    disabled={locked}
                    onChange={() => toggleMajor(entries.map(entry => entry.row))}
                    aria-label={`Select all processes in ${major}`}
                  />
                  <button
                    type="button"
                    onClick={() => setExpanded(previous => ({ ...previous, [major]: !open }))}
                    className="flex flex-1 items-center gap-2 text-left"
                  >
                    {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                    <span className="text-sm font-semibold text-slate-800">{major}</span>
                    <span className="ml-auto text-[11px] text-slate-500">{selectedInGroup}/{fullRows.length} selected</span>
                  </button>
                </div>
                {open && (
                  <div className="mt-1 space-y-2 pl-6">
                    {entries.map(({ row, leaves: visibleLeaves }) => {
                      const key = keyOf(row.majorProcess, row.process);
                      const checked = selectedProcesses.has(key);
                      const selectedLeaves = leaves[key] || new Set<string>();
                      return (
                        <div key={row._id || key} className={`rounded-lg px-3 py-2 shadow-sm ${checked ? 'border border-primary/40 bg-primary/5' : 'border border-transparent bg-white'}`}>
                          <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
                            <input type="checkbox" checked={checked} disabled={locked} onChange={() => toggleProcess(key)} />
                            {row.process}
                          </label>
                          {((checked || isSearching) && visibleLeaves.length > 0) && (
                            <div className="mt-2 flex flex-wrap gap-2 pl-6">
                              {visibleLeaves.map(leaf => (
                                <label key={leaf} className="flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-600">
                                  <input
                                    type="checkbox"
                                    checked={selectedLeaves.has(leaf)}
                                    disabled={locked}
                                    onChange={() => toggleLeaf(key, leaf)}
                                  />
                                  {leaf}
                                </label>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
          </div>
        </div>

        <div className="flex h-full flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Selection summary</p>
          <p className="text-sm text-slate-800"><span className="font-bold text-[#165BAA]">{selectedProcesses.size}</span> processes</p>
          <p className="text-sm text-slate-800"><span className="font-bold text-[#165BAA]">{totalActivities}</span> sub-processes / activities</p>
          <div className="space-y-2 border-t border-slate-200 pt-3">
            <button
              type="button"
              disabled={locked || busy !== null}
              onClick={saveDraft}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
            >
              {busy === 'draft' ? <Loader2 size={14} className="mx-auto animate-spin" /> : 'Save draft'}
            </button>
            {!locked && (
              <button
                type="button"
                disabled={busy !== null || !smAccepted || items.length === 0}
                onClick={submit}
                title={!smAccepted ? 'Invite and have a Super Manager accept before sending for review.' : undefined}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#165BAA] px-3 py-2 text-xs font-semibold text-white hover:bg-[#124a8a] disabled:opacity-40"
              >
                {busy === 'submit' ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
                Send to Super Manager
              </button>
            )}
          </div>
          <p className="text-[11px] leading-relaxed text-slate-500">
            Sending for review is only available once a Super Manager has accepted the invitation.
            Without one, approve the process list directly below.
          </p>
          {(status !== 'approved' || isEditMode) && (
            <button
              type="button"
              disabled={busy !== null || items.length === 0}
              onClick={approve}
              className="mt-auto flex w-full items-center justify-center gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-40"
            >
              {busy === 'approve' ? <Loader2 size={14} className="animate-spin" /> : <ShieldCheck size={14} />}
              Approve
            </button>
          )}
        </div>
      </div>

      {!locked && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="text-sm font-semibold text-slate-800">Add custom process</h3>
          <p className="mt-1 text-xs text-slate-500">
            Creates a new catalog process (and any sub-processes you list), checks it, and adds it to this selection.
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700" htmlFor="custom-major">Major process</label>
              <select
                id="custom-major"
                value={showNewMajor ? '__new__' : customMajor}
                onChange={event => {
                  if (event.target.value === '__new__') {
                    setShowNewMajor(true);
                  } else {
                    setShowNewMajor(false);
                    setCustomMajor(event.target.value);
                  }
                }}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-[#165BAA] focus:ring-2 focus:ring-blue-100"
              >
                <option value="">Select major process…</option>
                {grouped.map(([major]) => (
                  <option key={major} value={major}>{major}</option>
                ))}
                <option value="__new__">+ New major process</option>
              </select>
              {showNewMajor && (
                <input
                  value={newMajorName}
                  onChange={event => setNewMajorName(event.target.value)}
                  placeholder="New major process name"
                  className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-[#165BAA] focus:ring-2 focus:ring-blue-100"
                />
              )}
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700" htmlFor="custom-process">Process name</label>
              <input
                id="custom-process"
                value={customProcessName}
                onChange={event => setCustomProcessName(event.target.value)}
                placeholder="New process name"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-[#165BAA] focus:ring-2 focus:ring-blue-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700" htmlFor="custom-leaves">Sub-processes / activities</label>
              <input
                id="custom-leaves"
                value={customLeavesText}
                onChange={event => setCustomLeavesText(event.target.value)}
                placeholder="Comma separated (optional)"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-[#165BAA] focus:ring-2 focus:ring-blue-100"
              />
            </div>
          </div>
          <button
            type="button"
            disabled={busy !== null || !customProcessName.trim() || !(showNewMajor ? newMajorName.trim() : customMajor)}
            onClick={handleAddCustom}
            className="mt-3 inline-flex items-center gap-2 rounded-lg border border-[#165BAA] px-3 py-2 text-xs font-semibold text-[#165BAA] hover:bg-blue-50 disabled:opacity-50"
          >
            {busy === 'custom' ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
            Add custom process
          </button>
        </div>
      )}

      <ProcessSelectionTimeline history={selection.history} />
    </div>
  );
}
