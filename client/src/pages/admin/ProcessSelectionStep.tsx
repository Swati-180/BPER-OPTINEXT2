import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle, CheckCircle2, ChevronDown, ChevronRight, Clock, Layers,
  Loader2, RefreshCw, Send, ShieldCheck
} from 'lucide-react';
import { apiFetch, getTaxonomyProcesses } from '../../lib/api';
import { loadTenantContext } from '../../lib/authStorage';
import ProcessSelectionTimeline from '../../components/ProcessSelectionTimeline';
import type { ProcessSelectionItem, ProjectOnboardingData } from '../../components/AdminOnboardingGate';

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

export default function ProcessSelectionStep({ data, onChanged, onAdvanced }: {
  data: ProjectOnboardingData;
  onChanged: () => void;
  onAdvanced: () => void;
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
  }, [selection.items]);

  useEffect(() => {
    let cancelled = false;
    setLoadingCatalog(true);
    setCatalogError(null);
    getTaxonomyProcesses(tenant?.department || 'All')
      .then(rows => {
        if (cancelled) return;
        setCatalog(Array.isArray(rows) ? rows : []);
        setLoadingCatalog(false);
      })
      .catch(err => {
        if (cancelled) return;
        setCatalogError(err instanceof Error ? err.message : 'Unable to load the process catalog.');
        setLoadingCatalog(false);
      });
    return () => { cancelled = true; };
  }, [tenant?.department]);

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
  const locked = status === 'in_review' || status === 'approved';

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

  const saveDraft = () => run('draft', base, { items }, 'PUT', 'Process list saved as a draft.');
  // Submit persists current selections first, so edits made after an earlier
  // draft save cannot send a stale stored list to the Super Manager.
  const submit = async () => {
    if (!projectId || items.length === 0 || !smAccepted) return;
    setBusy('submit');
    setError(null);
    setNotice(null);
    try {
      const draftRes = await apiFetch(base, { method: 'PUT', body: JSON.stringify({ items }) });
      if (!draftRes.ok) {
        const payload = await draftRes.json().catch(() => ({}));
        throw new Error(payload?.message || `Request failed (${draftRes.status})`);
      }
      const res = await apiFetch(`${base}/submit`, {
        method: 'POST',
        body: JSON.stringify({ note: '' })
      });
      if (!res.ok) {
        const payload = await res.json().catch(() => ({}));
        throw new Error(payload?.message || `Request failed (${res.status})`);
      }
      setNotice('Process list sent to the Super Manager for review.');
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(null);
    }
  };

  // Approve persists the currently visible selections first, so edits made
  // after an earlier draft save cannot approve a stale stored list.
  const approve = async () => {
    if (!projectId || items.length === 0) return;
    setBusy('approve');
    setError(null);
    setNotice(null);
    try {
      const draftRes = await apiFetch(base, { method: 'PUT', body: JSON.stringify({ items }) });
      if (!draftRes.ok) {
        const payload = await draftRes.json().catch(() => ({}));
        throw new Error(payload?.message || `Request failed (${draftRes.status})`);
      }
      const res = await apiFetch(`${base}/approve`, {
        method: 'POST',
        body: JSON.stringify({ note: 'Approved directly by the admin; Super Manager review was skipped.' })
      });
      if (!res.ok) {
        const payload = await res.json().catch(() => ({}));
        throw new Error(payload?.message || `Request failed (${res.status})`);
      }
      setNotice('Process list approved for this project.');
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(null);
    }
  };

  const latestNote = [...(selection.history || [])].reverse().find(entry => entry.note)?.note;
  const hasSavedDraft = (selection.history || []).some(entry => entry.action === 'draft_saved');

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

      {status !== 'approved' && status !== 'sm_approved' && (
        <div className={`flex items-start gap-2 rounded-xl border px-4 py-3 text-sm ${
          smAccepted
            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
            : smStatus === 'invited'
              ? 'border-amber-200 bg-amber-50 text-amber-800'
              : 'border-slate-200 bg-slate-50 text-slate-600'
        }`}>
          {smAccepted ? <CheckCircle2 size={16} className="mt-0.5 shrink-0" /> : <Clock size={16} className="mt-0.5 shrink-0" />}
          <span>
            {smAccepted
              ? 'A Super Manager has accepted — you can send this list for review.'
              : smStatus === 'invited'
                ? 'Super Manager invitation is still awaiting acceptance. You can approve directly for now.'
                : 'No Super Manager is active for this project. You can approve the list directly.'}
          </span>
          <button
            type="button"
            onClick={onChanged}
            className="ml-auto inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
          >
            <RefreshCw size={13} /> Refresh status
          </button>
        </div>
      )}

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
      {status === 'approved' && (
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
          {grouped.map(([major, rows]) => {
            const open = expanded[major] === true;
            const selectedInGroup = rows.filter(row => selectedProcesses.has(keyOf(row.majorProcess, row.process))).length;
            return (
              <div key={major} className="border-b border-slate-200 py-2 last:border-0">
                <button
                  type="button"
                  onClick={() => setExpanded(previous => ({ ...previous, [major]: !open }))}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-white"
                >
                  {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                  <span className="text-sm font-semibold text-slate-800">{major}</span>
                  <span className="ml-auto text-[11px] text-slate-500">{selectedInGroup}/{rows.length} selected</span>
                </button>
                {open && (
                  <div className="mt-1 space-y-2 pl-6">
                    {rows.map(row => {
                      const key = keyOf(row.majorProcess, row.process);
                      const checked = selectedProcesses.has(key);
                      const selectedLeaves = leaves[key] || new Set<string>();
                      return (
                        <div key={row._id || key} className="rounded-lg bg-white px-3 py-2 shadow-sm">
                          <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
                            <input type="checkbox" checked={checked} disabled={locked} onChange={() => toggleProcess(key)} />
                            {row.process}
                          </label>
                          {checked && (row.subProcesses || []).length > 0 && (
                            <div className="mt-2 flex flex-wrap gap-2 pl-6">
                              {row.subProcesses!.map(leaf => (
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

        <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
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
            {hasSavedDraft && !locked && status !== 'sm_approved' && (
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
            After saving a draft, you can approve the list directly instead.
          </p>
          {hasSavedDraft && !locked && (
            <button
              type="button"
              disabled={busy !== null || items.length === 0}
              onClick={approve}
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-40"
            >
              {busy === 'approve' ? <Loader2 size={14} className="animate-spin" /> : <ShieldCheck size={14} />}
              Approve
            </button>
          )}
        </div>
      </div>

      <ProcessSelectionTimeline history={selection.history} />
    </div>
  );
}
