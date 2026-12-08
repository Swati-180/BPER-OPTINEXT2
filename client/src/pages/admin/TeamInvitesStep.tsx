import { useEffect, useState } from 'react';
import {
  AlertCircle, CheckCircle2, Clock, Loader2, RefreshCw, Users
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { loadTenantContext } from '../../lib/authStorage';
import EmployeeInvites from '../manager/EmployeeInvites';
import ManagerInvites from '../manager/ManagerInvites';
import type { ProjectOnboardingData } from '../../components/AdminOnboardingGate';

export default function TeamInvitesStep({ data, onChanged }: {
  data: ProjectOnboardingData;
  onChanged: () => void;
}) {
  const tenant = loadTenantContext();
  const projectId = tenant?.projectId;
  const status = data.onboarding.steps.teamInvites.status;
  const done = ['completed', 'skipped'].includes(status);
  const [tab, setTab] = useState<'employee' | 'manager'>('employee');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Invite actions happen inside the embedded invite pages; poll the shared
  // project status so Finish unlocks as soon as an invitation is created.
  useEffect(() => {
    if (done || !projectId) return;
    const timer = window.setInterval(onChanged, 8000);
    return () => window.clearInterval(timer);
  }, [done, projectId, onChanged]);

  const skip = async () => {
    if (!projectId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch(`/projects/${projectId}/onboarding/team-invites/skip`, {
        method: 'POST',
        body: JSON.stringify({})
      });
      if (!res.ok) {
        const payload = await res.json().catch(() => ({}));
        throw new Error(payload?.message || `Request failed (${res.status})`);
      }
      setNotice('Team invites skipped.');
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to skip team invites.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <div className="flex items-center gap-2 text-[#165BAA]">
          <Users size={18} />
          <h2 className="text-lg font-semibold text-slate-900">Invite your team</h2>
        </div>
        <p className="mt-1 text-sm text-slate-600">
          Optional. Invite managers and employees now, or skip this step — you can always invite people later.
        </p>
      </div>

      <div className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-sm ${
        done
          ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
          : 'border-slate-200 bg-slate-50 text-slate-600'
      }`}>
        {done ? <CheckCircle2 size={16} /> : <Clock size={16} />}
        <span>
          {status === 'completed'
            ? 'Team invitations created — this step is complete.'
            : status === 'skipped'
              ? 'This step was skipped. You can still invite people below.'
              : 'No team invitations recorded yet.'}
        </span>
        <button
          type="button"
          onClick={onChanged}
          className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
        >
          <RefreshCw size={13} /> Refresh progress
        </button>
      </div>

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

      <div className="flex gap-2 border-b border-slate-200">
        {(['employee', 'manager'] as const).map(key => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`rounded-t-lg px-4 py-2 text-sm font-semibold ${
              tab === key
                ? 'border-b-2 border-[#165BAA] text-[#165BAA]'
                : 'text-slate-500 hover:text-slate-700'
            }`}
          >
            {key === 'employee' ? 'Employee invites' : 'Manager invites'}
          </button>
        ))}
      </div>

      <div className="rounded-xl border border-slate-200 bg-slate-50/40 p-4">
        {tab === 'employee' ? <EmployeeInvites /> : <ManagerInvites />}
      </div>

      {!done && (
        <div className="flex justify-end">
          <button
            type="button"
            disabled={busy}
            onClick={skip}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
          >
            {busy ? <Loader2 size={15} className="animate-spin" /> : null}
            Skip this step
          </button>
        </div>
      )}
    </div>
  );
}
