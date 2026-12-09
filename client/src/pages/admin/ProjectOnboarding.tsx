import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertCircle, ArrowLeft, ArrowRight, Check, CheckCircle2, Clock, FolderKanban, Layers,
  Loader2, Mail, RefreshCw, ShieldCheck, Sliders, UserPlus, Users, XCircle
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { loadTenantContext } from '../../lib/authStorage';
import type { ProjectOnboardingData } from '../../components/AdminOnboardingGate';
import ProcessSelectionStep from './ProcessSelectionStep';
import TeamInvitesStep from './TeamInvitesStep';
import SuperManagerInviteStep from './SuperManagerInviteStep';
import OrganizationAssumptionsPage from '../manager/OrganizationAssumptions';

const STEP_META = [
  { key: 'superManagerInvite', label: 'Invite a Super Manager', hint: 'Optional', icon: UserPlus },
  { key: 'processSelection', label: 'Select processes', hint: 'Required', icon: Layers },
  { key: 'assumptions', label: 'Organization Assumptions', hint: 'Required', icon: Sliders },
  { key: 'teamInvites', label: 'Invite your team', hint: 'Optional', icon: Users }
] as const;

const TERMINAL_STATUSES: Record<string, string[]> = {
  superManagerInvite: ['accepted', 'skipped'],
  processSelection: ['approved'],
  assumptions: ['completed', 'skipped'],
  teamInvites: ['completed', 'skipped']
};

function isStepDone(data: ProjectOnboardingData, key: string) {
  const step = (data.onboarding.steps as Record<string, { status: string }>)[key];
  return Boolean(step && TERMINAL_STATUSES[key]?.includes(step.status));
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

  // One blocking reason at a time, in prerequisite order, while Finish is
  // disabled — SM invite-or-skip, then process approval, then assumptions.
  // (Accepted or explicitly skipped both satisfy the SM step.)
  const finishBlocker = data.onboarding.ready
    ? null
    : smInviteStatus !== 'accepted' && smInviteStatus !== 'skipped'
      ? (smInviteStatus === 'invited'
        ? 'Waiting for the Super Manager to accept — or revoke the invitation and skip this step.'
        : 'Invite a Super Manager, or skip this step, to finish onboarding.')
      : data.processSelection.status !== 'approved'
        ? (data.processSelection.status === 'in_review'
          ? 'Waiting for the Super Manager to review the process list.'
          : 'Select and approve the processes to finish onboarding.')
        : data.onboarding.steps.assumptions?.status !== 'completed'
          ? 'Complete Organization Assumptions to finish onboarding.'
          : 'Complete the remaining steps to finish onboarding.';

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
  const selectedMajorProcesses = [...new Set(data.processSelection.items.map(item => item.majorProcess))];

  const markAssumptionsComplete = () => {
    if (!tenant?.projectId || isStepDone(data, 'assumptions')) return;
    void apiFetch(`/projects/${tenant.projectId}/onboarding/assumptions/complete`, {
      method: 'POST',
      body: JSON.stringify({})
    }).then(() => onChanged()).catch(() => {});
  };

  const canAdvance = active < STEP_META.length - 1
    && (activeDone || active === 2 || (active === 0 && (smInviteStatus === 'invited' || smInviteStatus === 'skipped')));

  const goToStep = (index: number) => {
    if (active === 2 && index > 2) markAssumptionsComplete();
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

        <div className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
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
              {active === 2 && (
                <OrganizationAssumptionsPage
                  embedded
                  selectedMajorProcesses={selectedMajorProcesses}
                  onSaved={markAssumptionsComplete}
                />
              )}
              {active === 3 && <TeamInvitesStep />}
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
                {!data.onboarding.ready && !finishing && finishBlocker && (
                  <span className="hidden max-w-xs text-right text-xs text-slate-500 sm:inline">
                    {finishBlocker}
                  </span>
                )}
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
