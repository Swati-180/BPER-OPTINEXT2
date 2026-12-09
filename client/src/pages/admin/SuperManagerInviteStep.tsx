import { useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertCircle, CheckCircle2, Clock, Loader2, Mail, RefreshCw, UserPlus, UserX, XCircle
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { loadTenantContext } from '../../lib/authStorage';
import type { ProjectOnboardingData } from '../../components/AdminOnboardingGate';
import PostOnboardingTip from './PostOnboardingTip';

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

export default function SuperManagerInviteStep({ data, onChanged, showSkip = true }: {
  data: ProjectOnboardingData;
  onChanged: () => void;
  showSkip?: boolean;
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
  const [confirmingRelease, setConfirmingRelease] = useState(false);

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

  // Accepted invites cannot be revoked via /invite/:id/revoke (400); the
  // onboarding release endpoint revokes them and deactivates the SM
  // membership so a replacement can be invited.
  const releaseSuperManager = async () => {
    try {
      await run('release', `/projects/${projectId}/onboarding/super-manager/release`, {}, 'Super Manager released. You can now invite a replacement.');
    } finally {
      setConfirmingRelease(false);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <div className="flex items-center gap-2 text-[#165BAA]">
          <UserPlus size={18} />
          <h2 className="text-lg font-semibold text-slate-900">Invite a Super Manager</h2>
        </div>
        <p className="mt-1 text-sm text-slate-600">
          Inviting a Super Manager is optional. You can skip this step and finish onboarding without one.
          Only one Super Manager is allowed per project at a time.
        </p>
        <p className="mt-2 text-sm text-slate-600">
          The Super Manager reviews the process list from the next step and approves it for
          your final approval, and uses the manager portal to review employee submissions, manage users,
          and invite employees.
        </p>
      </div>

      {/* Tip only while onboarding is in progress; a completed project
          lands here directly, where the message is redundant. */}
      {!data.onboarding.completed && <PostOnboardingTip step="superManagerInvite" />}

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
            {current.registrationStatus !== 'registered' ? (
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
            ) : confirmingRelease ? (
              <div className="w-full rounded-xl border border-red-200 bg-red-50 px-4 py-3">
                <p className="text-sm text-red-700">
                  Release {current.name || current.email}? Their Super Manager project access is removed
                  immediately. You can invite a replacement afterwards.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void releaseSuperManager()}
                    className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-3 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                  >
                    {busy === 'release' ? <Loader2 size={14} className="animate-spin" /> : <UserX size={14} />}
                    Release Super Manager
                  </button>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => setConfirmingRelease(false)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => setConfirmingRelease(true)}
                className="inline-flex items-center gap-2 rounded-lg border border-red-200 bg-white px-3 py-2 text-xs font-semibold text-red-600 hover:bg-red-50 disabled:opacity-50"
              >
                <UserX size={14} />
                Replace Super Manager
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Post-completion the skipped context is stale; show the notice only mid-onboarding. */}
          {step.status === 'skipped' && !data.onboarding.completed && (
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
            {showSkip && step.status !== 'skipped' && (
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
