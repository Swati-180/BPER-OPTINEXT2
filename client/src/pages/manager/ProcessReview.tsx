import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useReducedMotion } from 'motion/react';
import { Link } from 'react-router-dom';
import {
  AlertCircle, CheckCircle2, ChevronDown, ChevronRight, Clock, Layers, Loader2, Plus, Search, Send, ShieldCheck, Trash2, X
} from 'lucide-react';
import { apiFetch, createCustomActivity, createCustomProcess, getTaxonomyProcesses } from '../../lib/api';
import { loadTenantContext } from '../../lib/authStorage';
import type { ProcessSelectionItem } from '../../components/AdminOnboardingGate';
import ProcessSelectionTimeline, { type ProcessSelectionHistoryEntry } from '../../components/ProcessSelectionTimeline';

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

export default function ProcessReview() {
  const tenant = loadTenantContext();
  const projectId = tenant?.projectId;
  const [items, setItems] = useState<ProcessSelectionItem[]>([]);
  const [history, setHistory] = useState<ProcessSelectionHistoryEntry[]>([]);
  const [status, setStatus] = useState<string>('draft');
  const [loading, setLoading] = useState(true);
  const [selectionLoaded, setSelectionLoaded] = useState(false);
  const [busyAction, setBusyAction] = useState<'changes' | 'approve' | 'custom' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const reduceMotion = useReducedMotion() ?? false;

  useEffect(() => {
    if (error) {
      errorRef.current?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
    }
  }, [error, reduceMotion]);
  const [notice, setNotice] = useState<string | null>(null);
  const [note, setNote] = useState('');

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
  const initialised = useRef(false);

  const editable = status === 'in_review';

  useEffect(() => {
    if (!tenant?.isSuperManager || !projectId) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    apiFetch(`/projects/${projectId}/process-selection/review`)
      .then(async res => {
        if (!res.ok) throw new Error(`Unable to load the process list (${res.status})`);
        return res.json();
      })
      .then(payload => {
        if (cancelled) return;
        const selection = payload.processSelection || {};
        setItems(Array.isArray(selection.items) ? selection.items : []);
        setHistory(Array.isArray(selection.history) ? selection.history : []);
        setStatus(String(selection.status || 'draft'));
        setSelectionLoaded(true);
        setLoading(false);
      })
      .catch(err => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Unable to load the process list.');
        setLoading(false);
      });
    return () => { cancelled = true; };
  }, [projectId, tenant?.isSuperManager]);

  // Pre-check everything the admin selected (processes + sub-processes).
  useEffect(() => {
    if (!selectionLoaded || initialised.current) return;
    initialised.current = true;
    const processKeys = new Set<string>();
    const leafMap: Record<string, Set<string>> = {};
    for (const item of items) {
      const key = keyOf(item.majorProcess, item.process);
      processKeys.add(key);
      leafMap[key] = new Set([...(item.subProcesses || []), ...(item.activities || [])]);
    }
    setSelectedProcesses(processKeys);
    setLeaves(leafMap);
    // Open the paths the admin selected by default (others stay collapsed).
    setExpanded(Object.fromEntries([...new Set(items.map(item => item.majorProcess))].map(major => [major, true])));
  }, [selectionLoaded, items]);

  const loadCatalog = useCallback(async (forceRefresh = false) => {
    if (!tenant?.isSuperManager) return [] as TaxonomyRow[];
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
  }, [tenant?.department, tenant?.isSuperManager]);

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

  // View-only search filter over the catalog tree (mirrors
  // ProcessSelectionStep). Selections are never touched: hidden selected
  // items stay selected and are still submitted.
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

  const catalogKeys = useMemo(
    () => new Set(catalog.map(row => keyOf(row.majorProcess, row.process))),
    [catalog]
  );

  // Selected items outside the catalog (e.g. previously hand-added processes)
  // stay visible and removable instead of being silently preserved.
  const customItems = items.filter(item => !catalogKeys.has(keyOf(item.majorProcess, item.process)));

  const buildItems = (): ProcessSelectionItem[] => {
    const built: ProcessSelectionItem[] = [];
    const known = new Set<string>();
    for (const row of catalog) {
      const key = keyOf(row.majorProcess, row.process);
      if (!selectedProcesses.has(key)) continue;
      const selectedLeaves: string[] = Array.from<string>(leaves[key] || new Set<string>());
      built.push({
        majorProcess: row.majorProcess,
        process: row.process,
        subProcesses: selectedLeaves,
        activities: selectedLeaves
      });
      known.add(key);
    }
    for (const item of items) {
      const key = keyOf(item.majorProcess, item.process);
      if (selectedProcesses.has(key) && !known.has(key)) built.push(item);
    }
    return built;
  };

  const totalActivities = Array.from(selectedProcesses).reduce(
    (sum, key) => sum + (leaves[key]?.size || 0), 0
  );

  const hasEdits = (() => {
    const canonical = (list: ProcessSelectionItem[]) => {
      const map = new Map<string, string>();
      for (const item of list) {
        const leafSet = [...new Set([...(item.subProcesses || []), ...(item.activities || [])])].sort();
        map.set(keyOf(item.majorProcess, item.process), leafSet.join('\u0001'));
      }
      return map;
    };
    const current = canonical(buildItems());
    const baseline = canonical(items);
    if (current.size !== baseline.size) return true;
    for (const [key, value] of current) {
      if (baseline.get(key) !== value) return true;
    }
    return false;
  })();

  const toggleProcess = (key: string) => {
    if (!editable) return;
    setSelectedProcesses(previous => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleLeaf = (key: string, leaf: string) => {
    if (!editable) return;
    setLeaves(previous => {
      const next = new Set(previous[key] || []);
      if (next.has(leaf)) next.delete(leaf);
      else next.add(leaf);
      return { ...previous, [key]: next };
    });
  };

  if (!tenant?.isSuperManager) {
    return (
      <div className="mx-auto max-w-3xl px-6 py-12">
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-center">
          <AlertCircle size={22} className="mx-auto text-amber-700" />
          <h1 className="mt-3 text-lg font-semibold text-amber-900">Super Manager access required</h1>
          <p className="mt-1 text-sm text-amber-800">
            This screen is only available to the Super Manager of the active project.
          </p>
          <Link to="/manager/forms" className="mt-4 inline-block text-sm font-semibold text-[#165BAA] underline">
            Back to forms
          </Link>
        </div>
      </div>
    );
  }

  const applyReviewAction = async (kind: 'changes' | 'approve') => {
    if (!projectId) return;
    if (kind === 'changes' && !note.trim()) {
      setError(hasEdits
        ? 'Please add a note explaining your changes for the admin.'
        : 'Please add a note explaining your requested changes for the admin.');
      setNotice(null);
      return;
    }
    if (kind === 'approve' && hasEdits && !note.trim()) {
      setError('Please add a note explaining your changes for the admin.');
      setNotice(null);
      return;
    }
    const payloadItems = buildItems();
    setBusyAction(kind);
    setError(null);
    setNotice(null);
    try {
      const endpoint = kind === 'approve' ? 'approve-review' : 'send-back';
      const res = await apiFetch(`/projects/${projectId}/process-selection/${endpoint}`, {
        method: 'POST',
        body: JSON.stringify({ items: payloadItems, note })
      });
      if (!res.ok) {
        const payload = await res.json().catch(() => ({}));
        throw new Error(payload?.message || `Request failed (${res.status})`);
      }
      const payload = await res.json();
      setItems(payloadItems);
      setStatus(String(payload.processSelection?.status || (kind === 'approve' ? 'sm_approved' : 'changes_requested')));
      if (Array.isArray(payload.processSelection?.history)) {
        setHistory(payload.processSelection.history);
      }
      setNotice(kind === 'approve'
        ? 'Process list approved — sent to the admin for final approval.'
        : (hasEdits
          ? 'Changes made sent back to the admin.'
          : 'Change requests sent back to the admin.'));
    } catch (err) {
      setError(err instanceof Error
        ? err.message
        : (kind === 'approve' ? 'Unable to approve the process list.' : 'Unable to send the process list back.'));
    } finally {
      setBusyAction(null);
    }
  };

  const handleAddCustom = async () => {
    if (!editable || busyAction !== null) return;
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
    const leafNames: string[] = Array.from<string>(
      new Set(customLeavesText.split(',').map(value => value.trim()).filter(value => value.length > 0))
    );
    const departmentId = tenant?.department || 'All';
    setBusyAction('custom');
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
      setBusyAction(null);
    }
  };

  return (
    <div className="mx-auto max-w-5xl px-6 py-8">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-[#165BAA]">
          <Layers size={20} />
        </div>
        <div>
          <h1 className="text-xl font-bold text-slate-900">Process list review</h1>
          <p className="mt-1 text-sm text-slate-600">
            {tenant.projectName} · Uncheck to remove, check to add, then request changes or approve the list.
          </p>
        </div>
      </div>

      {status !== 'in_review' && (
        <div className="mt-5 flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
          <Clock size={16} /> No process list is currently awaiting review. You can inspect it below; review actions are disabled.
        </div>
      )}
      {error && (
        <div ref={errorRef} className="mt-5 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          <AlertCircle size={16} className="mt-0.5 shrink-0" /> {error}
        </div>
      )}
      {notice && (
        <div className="mt-5 flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
          <CheckCircle2 size={16} className="mt-0.5 shrink-0" /> {notice}
        </div>
      )}

      <div className="mt-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-800">
            Selected processes ({selectedProcesses.size})
          </h2>
          <p className="text-xs text-slate-500">{totalActivities} sub-processes / activities</p>
        </div>

        {loading || loadingCatalog ? (
          <div className="mt-4 flex items-center gap-2 text-sm text-slate-500">
            <Loader2 size={16} className="animate-spin" /> Loading…
          </div>
        ) : catalogError ? (
          <div className="mt-4 text-sm text-red-600">
            {catalogError}
            <button type="button" onClick={() => window.location.reload()} className="ml-2 underline">Reload</button>
          </div>
        ) : (
          <>
            {customItems.length > 0 && (
              <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50/60 p-4">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Added processes</p>
                <div className="mt-2 space-y-2">
                  {customItems.map(item => {
                    const key = keyOf(item.majorProcess, item.process);
                    return (
                      <div key={key} className="flex items-center gap-2 rounded-lg bg-white px-3 py-2 shadow-sm">
                        <label className="flex min-w-0 flex-1 items-center gap-2 text-sm font-medium text-slate-700">
                          <input
                            type="checkbox"
                            checked={selectedProcesses.has(key)}
                            disabled={!editable}
                            onChange={() => toggleProcess(key)}
                          />
                          <span className="truncate">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-[#165BAA]">{item.majorProcess} · </span>
                            {item.process}
                          </span>
                        </label>
                        <button
                          type="button"
                          disabled={!editable}
                          onClick={() => toggleProcess(key)}
                          className="rounded-lg p-1 text-red-600 hover:bg-red-50 disabled:opacity-40"
                          title="Remove process"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="relative mt-4">
              <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <label className="sr-only" htmlFor="sm-process-search">Search processes</label>
              <input
                id="sm-process-search"
                type="text"
                value={searchQuery}
                onChange={event => setSearchQuery(event.target.value)}
                placeholder="Search processes and sub-processes…"
                className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-8 text-sm text-slate-800 outline-none focus:border-[#165BAA]"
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

            <div className="mt-4 max-h-[460px] overflow-y-auto rounded-xl border border-slate-200 bg-slate-50/60 p-4">
              {grouped.length === 0 && (
                <p className="text-sm text-slate-500">No processes are available in the catalog for this department.</p>
              )}
              {grouped.length > 0 && isSearching && visibleGroups.length === 0 && (
                <p className="text-sm text-slate-500">{`No processes match "${searchQuery.trim()}".`}</p>
              )}
              {visibleGroups.map(({ major, fullRows, entries }) => {
                const open = expanded[major] === true || isSearching;
                const selectedInGroup = fullRows.filter(row => selectedProcesses.has(keyOf(row.majorProcess, row.process))).length;
                return (
                  <div key={major} className="border-b border-slate-200 py-2 last:border-0">
                    <button
                      type="button"
                      onClick={() => setExpanded(previous => ({ ...previous, [major]: !open }))}
                      className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-white"
                    >
                      {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                      <span className="text-sm font-semibold text-slate-800">{major}</span>
                      <span className="ml-auto text-[11px] text-slate-500">{selectedInGroup}/{fullRows.length} selected</span>
                    </button>
                    {open && (
                      <div className="mt-1 space-y-2 pl-6">
                        {entries.map(({ row, leaves: visibleLeaves }) => {
                          const key = keyOf(row.majorProcess, row.process);
                          const checked = selectedProcesses.has(key);
                          const selectedLeaves = leaves[key] || new Set<string>();
                          return (
                            <div key={row._id || key} className={`rounded-lg px-3 py-2 shadow-sm ${checked ? 'border border-primary/40 bg-primary/5' : 'border border-transparent bg-white'}`}>
                              <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
                                <input type="checkbox" checked={checked} disabled={!editable} onChange={() => toggleProcess(key)} />
                                {row.process}
                              </label>
                              {((checked || isSearching) && visibleLeaves.length > 0) && (
                                <div className="mt-2 flex flex-wrap gap-2 pl-6">
                                  {visibleLeaves.map(leaf => (
                                    <label key={leaf} className="flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-600">
                                      <input
                                        type="checkbox"
                                        checked={selectedLeaves.has(leaf)}
                                        disabled={!editable}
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
          </>
        )}
      </div>

      {status === 'in_review' && (
        <div className="mt-5 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-sm font-semibold text-slate-800">Add custom process</h2>
          <p className="mt-1 text-xs text-slate-500">
            Creates a new catalog process (and any sub-processes you list), checks it, and adds it to this review.
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700" htmlFor="sm-custom-major">Major process</label>
              <select
                id="sm-custom-major"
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
              <label className="mb-1 block text-xs font-semibold text-slate-700" htmlFor="sm-custom-process">Process name</label>
              <input
                id="sm-custom-process"
                value={customProcessName}
                onChange={event => setCustomProcessName(event.target.value)}
                placeholder="New process name"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-[#165BAA] focus:ring-2 focus:ring-blue-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700" htmlFor="sm-custom-leaves">Sub-processes / activities</label>
              <input
                id="sm-custom-leaves"
                value={customLeavesText}
                onChange={event => setCustomLeavesText(event.target.value)}
                placeholder="Comma separated (optional)"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-[#165BAA] focus:ring-2 focus:ring-blue-100"
              />
            </div>
          </div>
          <button
            type="button"
            disabled={busyAction !== null || !customProcessName.trim() || !(showNewMajor ? newMajorName.trim() : customMajor)}
            onClick={handleAddCustom}
            className="mt-3 inline-flex items-center gap-2 rounded-lg border border-[#165BAA] px-3 py-2 text-xs font-semibold text-[#165BAA] hover:bg-blue-50 disabled:opacity-50"
          >
            {busyAction === 'custom' ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
            Add custom process
          </button>
        </div>
      )}

      {status === 'in_review' && (
        <div className="mt-5 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-slate-700">
              Note for the admin{hasEdits ? ' *' : ''}
            </span>
            {hasEdits && (
              <span className="mb-1 block text-[11px] text-slate-400">Required because you changed the list.</span>
            )}
            <textarea
              value={note}
              onChange={e => setNote(e.target.value)}
              rows={3}
              placeholder="Explain the changes you made…"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-[#165BAA] focus:ring-2 focus:ring-blue-100"
            />
          </label>
          <div className="mt-3 flex flex-wrap justify-end gap-2">
            <button
              type="button"
              disabled={busyAction !== null || loading || loadingCatalog}
              onClick={() => applyReviewAction('changes')}
              className="inline-flex items-center gap-2 rounded-lg bg-[#165BAA] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#124a8a] disabled:opacity-50"
            >
              {busyAction === 'changes' ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
              {hasEdits ? 'Changes Made' : 'Request changes'}
            </button>
            {!hasEdits && (
              <button
                type="button"
                disabled={busyAction !== null || loading || loadingCatalog}
                onClick={() => applyReviewAction('approve')}
                className="inline-flex items-center gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-sm font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
              >
                {busyAction === 'approve' ? <Loader2 size={15} className="animate-spin" /> : <ShieldCheck size={15} />}
                Approve list
              </button>
            )}
          </div>
        </div>
      )}

      <ProcessSelectionTimeline history={history} />
    </div>
  );
}
