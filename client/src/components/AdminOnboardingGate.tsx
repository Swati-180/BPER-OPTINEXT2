import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiFetch } from '../lib/api';
import { loadTenantContext } from '../lib/authStorage';
import { TablePageSkeleton } from './PortalSkeletons';
import ProjectOnboarding from '../pages/admin/ProjectOnboarding';

export interface ProcessSelectionItem {
  majorProcess: string;
  process: string;
  subProcesses: string[];
  activities: string[];
}

export interface ProjectOnboardingData {
  onboarding: {
    status: 'in_progress' | 'completed';
    completed: boolean;
    completedBy: string | null;
    completedAt: string | null;
    ready: boolean;
    steps: {
      superManagerInvite: { status: string; inviteId?: string | null; completedAt?: string | null };
      processSelection: { status: string; completedAt?: string | null };
      assumptions: { status: string; completedAt?: string | null };
      teamInvites: { status: string; completedAt?: string | null };
    };
  };
  processSelection: {
    status: string;
    items: ProcessSelectionItem[];
    history: Array<{
      action: string;
      note?: string;
      actorId?: string | null;
      actorName?: string | null;
      actorEmail?: string | null;
      at?: string;
    }>;
    submittedBy?: string | null;
    reviewedBy?: string | null;
    approvedAt?: string | null;
  };
  superManagerInvites: Array<{
    _id: string;
    name: string;
    email: string;
    status: string;
    deliveryStatus: string;
    registrationStatus: string;
    expiresAt?: string | null;
    createdAt?: string | null;
  }>;
  canInviteSuperManager: boolean;
}

/**
 * Blocks the admin workspace until the current project's shared onboarding is
 * complete. Rendered outside ManagerLayout so the checklist is genuinely
 * full-screen and cannot be bypassed through the sidebar.
 */
export default function AdminOnboardingGate({ user, children }: { user: any; children: ReactNode }) {
  const navigate = useNavigate();
  const tenant = loadTenantContext();
  const [state, setState] = useState<'loading' | 'onboarding' | 'ready'>('loading');
  const [data, setData] = useState<ProjectOnboardingData | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const refresh = useCallback(() => setRefreshKey(k => k + 1), []);

  useEffect(() => {
    // Super Admin keeps its own workspace. With no project selected, let
    // ManagerLayout perform its existing redirect to the project hub.
    if (user?.role === 'super_admin' || !tenant?.projectId) {
      setState('ready');
      return;
    }

    let cancelled = false;
    // Keep the current screen mounted during refreshes so form state and
    // success messages survive an action; only the first load shows a skeleton.
    setState(previous => (previous === 'ready' || previous === 'onboarding' ? previous : 'loading'));
    apiFetch(`/projects/${tenant.projectId}/onboarding`)
      .then(async res => {
        if (!res.ok) throw new Error(`Onboarding status unavailable (${res.status})`);
        return res.json() as Promise<ProjectOnboardingData>;
      })
      .then(payload => {
        if (cancelled) return;
        setData(payload);
        setState(payload.onboarding?.completed ? 'ready' : 'onboarding');
      })
      .catch(err => {
        // Fail open: a transient API problem must never trap an admin out of
        // their workspace.
        console.error('Unable to load project onboarding:', err);
        if (!cancelled) setState('ready');
      });

    const onTenantChanged = () => refresh();
    window.addEventListener('bper:tenant-changed', onTenantChanged);
    return () => {
      cancelled = true;
      window.removeEventListener('bper:tenant-changed', onTenantChanged);
    };
  }, [user?.role, tenant?.projectId, refreshKey, refresh]);

  if (state === 'loading') {
    return (
      <div className="min-h-screen bg-[#f5f8fc] p-8">
        <div className="mx-auto max-w-3xl"><TablePageSkeleton rows={5} /></div>
      </div>
    );
  }

  if (state === 'onboarding' && data) {
    return (
      <ProjectOnboarding
        data={data}
        onChanged={refresh}
        onCompleted={() => {
          setState('ready');
          navigate('/admin/dashboard', { replace: true });
        }}
      />
    );
  }

  return <>{children}</>;
}
