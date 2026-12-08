import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle, CheckCircle2, Clock, Layers, Loader2, Plus, Send, Trash2
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { loadTenantContext } from '../../lib/authStorage';
import type { ProcessSelectionItem } from '../../components/AdminOnboardingGate';
import ProcessSelectionTimeline, { type ProcessSelectionHistoryEntry } from '../../components/ProcessSelectionTimeline';

function parseList(value: string) {
  return value.split(',').map(part => part.trim()).filter(Boolean);
}

export default function ProcessReview() {
  const tenant = loadTenantContext();
  const projectId = tenant?.projectId;
  const [items, setItems] = useState<ProcessSelectionItem[]>([]);
  const [history, setHistory] = useState<ProcessSelectionHistoryEntry[]>([]);
  const [status, setStatus] = useState<string>('draft');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [newMajor, setNewMajor] = useState('');
  const [newProcess, setNewProcess] = useState('');
  const [newLeaves, setNewLeaves] = useState('');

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
        setLoading(false);
      })
      .catch(err => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Unable to load the process list.');
        setLoading(false);
      });
    return () => { cancelled = true; };
  }, [projectId, tenant?.isSuperManager]);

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

  const addProcess = () => {
    const major = newMajor.trim();
    const process = newProcess.trim();
    if (!major || !process) {
      setError('A major process and process name are required.');
      return;
    }
    const leaves = parseList(newLeaves);
    setItems(previous => [...previous, {
      majorProcess: major,
      process,
      subProcesses: leaves,
      activities: leaves
    }]);
    setNewMajor('');
    setNewProcess('');
    setNewLeaves('');
    setError(null);
  };

  const updateLeaves = (index: number, value: string) => {
    const leaves = parseList(value);
    setItems(previous => previous.map((item, i) => i === index
      ? { ...item, subProcesses: leaves, activities: leaves }
      : item));
  };

  const removeItem = (index: number) => {
    setItems(previous => previous.filter((_, i) => i !== index));
  };

  const sendBack = async () => {
    if (!projectId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch(`/projects/${projectId}/process-selection/send-back`, {
        method: 'POST',
        body: JSON.stringify({ items, note })
      });
      if (!res.ok) {
        const payload = await res.json().catch(() => ({}));
        throw new Error(payload?.message || `Request failed (${res.status})`);
      }
      const payload = await res.json();
      setStatus(String(payload.processSelection?.status || 'changes_requested'));
      if (Array.isArray(payload.processSelection?.history)) {
        setHistory(payload.processSelection.history);
      }
      setNotice('Process list sent back to the admin with your changes.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send the process list back.');
    } finally {
      setBusy(false);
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
            {tenant.projectName} · Edit the admin's selection, then send it back with your changes.
          </p>
        </div>
      </div>

      {status !== 'in_review' && (
        <div className="mt-5 flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
          <Clock size={16} /> No process list is currently awaiting review. You can inspect it below; sending it back is disabled.
        </div>
      )}
      {error && (
        <div className="mt-5 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          <AlertCircle size={16} className="mt-0.5 shrink-0" /> {error}
        </div>
      )}
      {notice && (
        <div className="mt-5 flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
          <CheckCircle2 size={16} className="mt-0.5 shrink-0" /> {notice}
        </div>
      )}

      <div className="mt-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="text-sm font-semibold text-slate-800">Selected processes ({items.length})</h2>
        {loading ? (
          <div className="mt-4 flex items-center gap-2 text-sm text-slate-500"><Loader2 size={16} className="animate-spin" /> Loading…</div>
        ) : items.length === 0 ? (
          <p className="mt-3 text-sm text-slate-500">No processes have been selected for this project yet.</p>
        ) : (
          <div className="mt-4 space-y-3">
            {items.map((item, index) => (
              <div key={`${item.majorProcess}-${item.process}-${index}`} className="rounded-xl border border-slate-200 bg-slate-50/60 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[#165BAA]">{item.majorProcess}</p>
                    <p className="mt-0.5 text-sm font-semibold text-slate-800">{item.process}</p>
                  </div>
                  <button
                    type="button"
                    disabled={status !== 'in_review'}
                    onClick={() => removeItem(index)}
                    className="rounded-lg p-1.5 text-red-600 hover:bg-red-50 disabled:opacity-40"
                    title="Remove process"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
                <label className="mt-3 block">
                  <span className="mb-1 block text-[11px] font-medium text-slate-500">Sub-processes / activities (comma separated)</span>
                  <input
                    value={(item.subProcesses || []).join(', ')}
                    disabled={status !== 'in_review'}
                    onChange={event => updateLeaves(index, event.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs outline-none focus:border-[#165BAA] focus:ring-2 focus:ring-blue-100 disabled:opacity-60"
                  />
                </label>
              </div>
            ))}
          </div>
        )}
      </div>

      {status === 'in_review' && (
        <div className="mt-5 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-sm font-semibold text-slate-800">Add a process</h2>
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            <input value={newMajor} onChange={e => setNewMajor(e.target.value)} placeholder="Major process" className="rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-[#165BAA]" />
            <input value={newProcess} onChange={e => setNewProcess(e.target.value)} placeholder="Process" className="rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-[#165BAA]" />
            <input value={newLeaves} onChange={e => setNewLeaves(e.target.value)} placeholder="Sub-processes (comma separated)" className="rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-[#165BAA]" />
          </div>
          <button type="button" onClick={addProcess} className="mt-3 inline-flex items-center gap-2 rounded-lg border border-[#165BAA] px-3 py-2 text-xs font-semibold text-[#165BAA] hover:bg-blue-50">
            <Plus size={14} /> Add process
          </button>
        </div>
      )}

      {status === 'in_review' && (
        <div className="mt-5 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-slate-700">Note for the admin</span>
            <textarea
              value={note}
              onChange={e => setNote(e.target.value)}
              rows={3}
              placeholder="Explain the changes you made…"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-[#165BAA] focus:ring-2 focus:ring-blue-100"
            />
          </label>
          <button
            type="button"
            disabled={busy || loading}
            onClick={sendBack}
            className="mt-3 inline-flex items-center gap-2 rounded-lg bg-[#165BAA] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#124a8a] disabled:opacity-50"
          >
            {busy ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
            Send back to admin
          </button>
        </div>
      )}

      <ProcessSelectionTimeline history={history} />
    </div>
  );
}
