import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertCircle, ArrowLeft, ArrowRight, Check, CheckCircle2, Clock, FolderKanban, Layers,
  Loader2, Mail, RefreshCw, ShieldCheck, UserPlus, Users, XCircle
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { loadTenantContext } from '../../lib/authStorage';
import type { ProjectOnboardingData } from '../../components/AdminOnboardingGate';
import ProcessSelectionStep from './ProcessSelectionStep';
import TeamInvitesStep from './TeamInvitesStep';

const STEP_META = [
  { key: 'superManagerInvite', label: 'Invite a Super Manager', hint: 'Optional', icon: UserPlus },
  { key: 'processSelection', label: 'Select processes', hint: 'Required', icon: Layers },
  { key: 'teamInvites', label: 'Invite your team', hint: 'Optional', icon: Users }
] as const;

const TERMINAL_STATUSES: Record<string, string[]> = {
  superManagerInvite: ['accepted', 'skipped'],
  processSelection: ['approved'],
  teamInvites: ['completed', 'skipped']
};

function isStepDone(data: ProjectOnboardingData, key: string) {
  const step = (data.onboarding.steps as Record<string, { status: string }>)[key];
  return Boolean(step && TERMINAL_STATUSES[key]?.includes(step.status));
}

type Invite = ProjectOnboardingData['superManagerInvites'][number];

function inviteStatus(invite: Invite) {
  if (invite.status === 'accepted' || invite.registrationStatus === 'registered') {
    return { label: 'Accepted', className: 'bg-emerald-100 text-emerald-800', icon: CheckCircle2 };
  }
  if (invite.status === 'expired') {
    return { label: 'Expired', className: 'bg-rose-100 text-rose-700', icon: AlertCircle };
  }
  if (invite.deliveryStatus === 'delivery_failed') {
    return { label: 'Delivery failed', className: 'bg-red-100 text-red-700', icon: XCircle };
  }
  if (invite.status === 'email_sent' || invite.deliveryStatus === 'email_sent') {
    return { label: 'Awaiting acceptance', className: 'bg-amber-100 text-amber-800', icon: Clock };
  }
  return { label: 'Ready to share', className: 'bg-slate-100 text-slate-700', icon: Mail };
}

function SuperManagerInviteStep({ data, onChanged }: {
  data: ProjectOnboardingData;
  onChanged: () => void;
}) {
  const tenant = loadTenantContext();
  const projectId = tenant?.projectId;
  const invites = data.superManagerInvites || [];
  const current = invites[0];
  const step = data.onboarding.steps.superManagerInvite;
  const reduceMotion = useReducedMotion() ?? false;

  const [name, setName] = useState(current?.name || '');
  const [email, setEmail] = useState(current?.email || '');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const run = async (key: string, endpoint: string, body: object, successMessage: string) => {
    if (!projectId) return;
    setBusy(key);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch(endpoint, { method: 'POST', body: JSON.stringify(body) });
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

  const sendInvite = () => {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError('Enter a valid email address for the Super Manager.');
      setNotice(null);
      return;
    }
    run('invite', '/invite/create', {
      name: name.trim(),
      email: email.trim(),
      role: 'super_manager',
      companyId: tenant?.companyId,
      projectIds: [projectId],
      deliveryMethod: 'email'
    }, 'Super Manager invitation created.');
  };

  const skip = () => run('skip', `/projects/${projectId}/onboarding/super-manager/skip`, {}, 'Step skipped. You can still invite a Super Manager later.');

  const resend = (invite: Invite) => run('resend', `/invite/${invite._id}/resend`, { deliveryMethod: 'email' }, 'Invitation resent.');

  const revoke = (invite: Invite) => run('revoke', `/invite/${invite._id}/revoke`, {}, 'Invitation revoked. You can now invite a replacement.');

  const release = (invite: Invite) => {
    setEmail(invite.email || '');
    setName(invite.name || '');
    run('release', `/projects/${projectId}/onboarding/super-manager/release`, {}, 'Super Manager released. Invite a replacement below.');
  };

  return (
    <div className="space-y-5">
      <div>
        <div className="flex items-center gap-2 text-[#165BAA]">
          <UserPlus size={18} />
          <h2 className="text-lg font-semibold text-slate-900">Invite a Super Manager</h2>
        </div>
        <p className="mt-1 text-sm text-slate-600">
          Optional. A Super Manager can review and refine the process list you select in the next step.
          Only one Super Manager is allowed per project at a time.
        </p>
      </div>

      <AnimatePresence initial={false}>
        {error && (
          <motion.div
            key="sm-error"
            initial={{ opacity: 0, y: reduceMotion ? 0 : 8, height: 0 }}
            animate={{ opacity: 1, y: 0, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: reduceMotion ? 0 : 0.22, ease: [0.2, 0.8, 0.2, 1] }}
            className="flex items-start gap-2 overflow-hidden rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
          >
            <AlertCircle size={16} className="mt-0.5 shrink-0" />
            <span>{error}</span>
          </motion.div>
        )}
      </AnimatePresence>
      <AnimatePresence initial={false}>
        {notice && (
          <motion.div
            key="sm-notice"
            initial={{ opacity: 0, y: reduceMotion ? 0 : 8, height: 0 }}
            animate={{ opacity: 1, y: 0, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: reduceMotion ? 0 : 0.22, ease: [0.2, 0.8, 0.2, 1] }}
            className="flex items-start gap-2 overflow-hidden rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700"
          >
            <CheckCircle2 size={16} className="mt-0.5 shrink-0" />
            <span>{notice}</span>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={current ? `invite-${current._id}` : 'form'}
          layout
          initial={{ opacity: 0, y: reduceMotion ? 0 : 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, height: 0 }}
          transition={{ duration: reduceMotion ? 0 : 0.22, ease: [0.2, 0.8, 0.2, 1] }}
          className="overflow-hidden"
        >
      {current ? (
        <div className="rounded-2xl border border-slate-200 bg-slate-50/60 p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-slate-900">{current.name || current.email}</p>
              <p className="text-xs text-slate-500">{current.email}</p>
            </div>
            {(() => {
              const meta = inviteStatus(current);
              const MetaIcon = meta.icon;
              return (
                <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold ${meta.className}`}>
                  <MetaIcon size={12} /> {meta.label}
                </span>
              );
            })()}
          </div>
          <p className="mt-3 text-xs text-slate-500">
            Step status: <span className="font-semibold text-slate-700">{step.status.replace(/_/g, ' ')}</span>
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            {current.registrationStatus !== 'registered' && (
              <>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => resend(current)}
                  className="inline-flex items-center gap-2 rounded-lg border border-[#D9E4F2] bg-white px-3 py-2 text-xs font-semibold text-[#165BAA] hover:bg-blue-50 disabled:opacity-50"
                >
                  {busy === 'resend' ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
                  Resend invitation
                </button>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => revoke(current)}
                  className="inline-flex items-center gap-2 rounded-lg border border-red-200 bg-white px-3 py-2 text-xs font-semibold text-red-600 hover:bg-red-50 disabled:opacity-50"
                >
                  {busy === 'revoke' ? <Loader2 size={14} className="animate-spin" /> : <XCircle size={14} />}
                  Revoke invitation
                </button>
              </>
            )}
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => release(current)}
              className="inline-flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
            >
              {busy === 'release' ? <Loader2 size={14} className="animate-spin" /> : <ShieldCheck size={14} />}
              Replace Super Manager
            </button>
          </div>
          <p className="mt-3 text-xs text-slate-500">
            Replacing revokes this invitation and the project's Super Manager access, then lets you invite someone new.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {step.status === 'skipped' && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
              You skipped this step. You can still invite a Super Manager now — or move on to the process list.
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block text-xs font-semibold text-slate-700">Full name</span>
              <input
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder="e.g. Alex Morgan"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-[#165BAA] focus:ring-2 focus:ring-blue-100"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-semibold text-slate-700">Email address</span>
              <input
                type="email"
                value={email}
                onChange={e => setEmail(e.target.value)}
                placeholder="super.manager@company.com"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-[#165BAA] focus:ring-2 focus:ring-blue-100"
              />
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy !== null}
              onClick={sendInvite}
              className="inline-flex items-center gap-2 rounded-lg bg-[#165BAA] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#124a8a] disabled:opacity-50"
            >
              {busy === 'invite' ? <Loader2 size={15} className="animate-spin" /> : <Mail size={15} />}
              Send invitation
            </button>
            {step.status !== 'skipped' && (
              <button
                type="button"
                disabled={busy !== null}
                onClick={skip}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
              >
                {busy === 'skip' ? <Loader2 size={15} className="animate-spin" /> : null}
                Skip for now
              </button>
            )}
          </div>
        </div>
      )}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

export default function ProjectOnboarding({ data, onChanged, onCompleted }: {
  data: ProjectOnboardingData;
  onChanged: () => void;
  onCompleted: () => void;
}) {
  const navigate = useNavigate();
  const tenant = loadTenantContext();

  // Leaving the project never completes/skips onboarding; saved step progress
  // persists server-side, so re-opening the project resumes where it left off.
  const exitToProjectSelection = () => {
    const hubRole = tenant?.role === 'admin'
      ? 'company_admin'
      : (tenant?.role === 'project_admin' ? 'project_admin' : tenant?.role);
    navigate(hubRole ? `/admin/projects?role=${hubRole}` : '/admin/projects');
  };
  const incompleteIndex = STEP_META.findIndex(step => !isStepDone(data, step.key));
  const firstIncompleteIndex = incompleteIndex === -1 ? STEP_META.length - 1 : incompleteIndex;
  const [active, setActive] = useState(firstIncompleteIndex);
  const [direction, setDirection] = useState(1);
  const reduceMotion = useReducedMotion() ?? false;
  const [finishing, setFinishing] = useState(false);
  const [finishError, setFinishError] = useState<string | null>(null);
  const doneCount = STEP_META.filter(step => isStepDone(data, step.key)).length;
  const activeDone = isStepDone(data, STEP_META[active].key);
  const smInviteStatus = data.onboarding.steps.superManagerInvite.status;

  // An invited (but not yet accepted) Super Manager does not block drafting:
  // Page 2 is reachable, only submit-for-review waits for acceptance. Page 3
  // unlocks once the mandatory process step is approved. Completed steps are
  // always revisitable.
  const canReachStep = (index: number) => {
    if (index === 0) return true;
    if (index === 1) {
      return smInviteStatus !== 'not_started'
        || isStepDone(data, 'processSelection')
        || isStepDone(data, 'teamInvites');
    }
    return isStepDone(data, 'processSelection') || isStepDone(data, 'teamInvites');
  };
  const canAdvance = active < STEP_META.length - 1
    && (activeDone || (active === 0 && smInviteStatus === 'invited'));

  const goToStep = (index: number) => {
    setDirection(index >= active ? 1 : -1);
    setActive(index);
  };

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
  }, [active, reduceMotion]);

  // Keep shared project status fresh (e.g. Super Manager acceptance, another
  // admin's progress) without a manual reload.
  useEffect(() => {
    if (data.onboarding.ready || data.onboarding.completed) return;
    const timer = window.setInterval(onChanged, 8000);
    return () => window.clearInterval(timer);
  }, [data.onboarding.ready, data.onboarding.completed, onChanged]);

  const finish = async () => {
    if (!tenant?.projectId) return;
    setFinishing(true);
    setFinishError(null);
    try {
      const res = await apiFetch(`/projects/${tenant.projectId}/onboarding/complete`, {
        method: 'POST',
        body: JSON.stringify({})
      });
      if (!res.ok) {
        const payload = await res.json().catch(() => ({}));
        throw new Error(payload?.message || `Unable to finish onboarding (${res.status})`);
      }
      onCompleted();
    } catch (err) {
      setFinishError(err instanceof Error ? err.message : 'Unable to finish onboarding.');
    } finally {
      setFinishing(false);
    }
  };

  return (
    <div className="app-page min-h-screen bg-[#f5f8fc]">
      <div className="mx-auto max-w-5xl px-6 py-10">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#165BAA]">Project onboarding</p>
            <h1 className="mt-1 text-2xl font-bold text-slate-900">
              Set up {tenant?.projectName || 'this project'}
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              {[tenant?.companyName, tenant?.projectCode].filter(Boolean).join(' · ')}
            </p>
          </div>
          <div className="flex min-w-[220px] flex-col items-stretch gap-2">
            <button
              type="button"
              onClick={exitToProjectSelection}
              className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-600 shadow-sm hover:bg-slate-50"
            >
              <FolderKanban size={14} /> Exit to project selection
            </button>
            <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
              <p className="text-xs font-semibold text-slate-600">{doneCount} of {STEP_META.length} steps complete</p>
              <div className="mt-2 flex gap-1.5">
                {STEP_META.map(step => (
                  <span
                    key={step.key}
                    className={`h-1.5 flex-1 rounded-full transition-colors ${isStepDone(data, step.key) ? 'bg-[#165BAA]' : 'bg-slate-200'}`}
                  />
                ))}
              </div>
            </div>
          </div>
        </div>

        <div className="mt-8 grid gap-3 sm:grid-cols-3">
          {STEP_META.map((step, index) => {
            const done = isStepDone(data, step.key);
            const reachable = canReachStep(index) || done;
            const StepIcon = step.icon;
            return (
              <button
                key={step.key}
                type="button"
                disabled={!reachable}
                onClick={() => reachable && goToStep(index)}
                className={`flex items-center gap-3 rounded-2xl border p-4 text-left transition ${
                  index === active
                    ? 'border-[#165BAA] bg-white shadow-md ring-2 ring-blue-100'
                    : 'border-slate-200 bg-white/70 hover:bg-white disabled:opacity-60'
                }`}
              >
                <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-bold transition-colors ${
                  done ? 'bg-emerald-100 text-emerald-700' : 'bg-blue-50 text-[#165BAA]'
                }`}>
                  {done ? <Check size={16} /> : index + 1}
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold text-slate-800">{step.label}</span>
                  <span className="mt-0.5 block text-[11px] text-slate-500">{step.hint}</span>
                </span>
                <StepIcon size={16} className="ml-auto shrink-0 text-slate-400" />
              </button>
            );
          })}
        </div>

        <div className="mt-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <AnimatePresence mode="wait" initial={false} custom={direction}>
            <motion.div
              key={active}
              custom={direction}
              initial={{ opacity: 0, x: reduceMotion ? 0 : 24 * direction }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: reduceMotion ? 0 : -24 * direction }}
              transition={{ duration: reduceMotion ? 0 : 0.22, ease: [0.2, 0.8, 0.2, 1] }}
            >
              {active === 0 && <SuperManagerInviteStep data={data} onChanged={onChanged} />}
              {active === 1 && (
                <ProcessSelectionStep
                  data={data}
                  onChanged={onChanged}
                  onAdvanced={() => goToStep(2)}
                />
              )}
              {active === 2 && <TeamInvitesStep />}
            </motion.div>
          </AnimatePresence>
        </div>

        {finishError && (
          <div className="mt-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            <AlertCircle size={16} className="mt-0.5 shrink-0" /> {finishError}
          </div>
        )}

        <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            disabled={active === 0}
            onClick={() => goToStep(Math.max(0, active - 1))}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
          >
            <ArrowLeft size={15} /> Back
          </button>
          <div className="flex items-center gap-3">
            {canAdvance && (
              <button
                type="button"
                onClick={() => goToStep(Math.min(active + 1, STEP_META.length - 1))}
                className="inline-flex items-center gap-2 rounded-lg border border-[#165BAA] bg-white px-4 py-2.5 text-sm font-semibold text-[#165BAA] hover:bg-blue-50"
              >
                Next step <ArrowRight size={15} />
              </button>
            )}
            {active === STEP_META.length - 1 && (
              <>
                <button
                  type="button"
                  disabled={!data.onboarding.ready || finishing}
                  onClick={finish}
                  className={`inline-flex items-center gap-2 rounded-lg bg-[#165BAA] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#124a8a] ${
                    !data.onboarding.ready || finishing ? 'opacity-50' : ''
                  }`}
                >
                  {finishing ? <Loader2 size={15} className="animate-spin" /> : null}
                  Finish onboarding <ArrowRight size={15} />
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
