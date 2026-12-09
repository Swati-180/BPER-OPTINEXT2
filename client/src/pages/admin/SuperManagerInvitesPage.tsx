import { useCallback, useEffect, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { loadTenantContext } from '../../lib/authStorage';
import { TablePageSkeleton } from '../../components/PortalSkeletons';
import SuperManagerInviteStep from './SuperManagerInviteStep';
import type { ProjectOnboardingData } from '../../components/AdminOnboardingGate';

/**
 * Standalone Super Manager invites tab: reuses the onboarding panel against
 * the tenant project's onboarding data (active SM invites + step status).
 */
export default function SuperManagerInvitesPage() {
  const tenant = loadTenantContext();
  const projectId = tenant?.projectId;
  const [data, setData] = useState<ProjectOnboardingData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!projectId) {
      setError('No project selected. Please choose a project first.');
      setLoading(false);
      return;
    }
    try {
      const res = await apiFetch(`/projects/${projectId}/onboarding`);
      if (!res.ok) throw new Error(`Unable to load Super Manager invites (${res.status})`);
      setData(await res.json());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Super Manager invites.');
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) {
    return (
      <div className="mx-auto max-w-4xl p-6">
        <TablePageSkeleton rows={5} />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl px-6 py-8">
      <div className="mb-6">
        <h1 className="text-xl font-bold text-slate-900">Super Manager Invites</h1>
        <p className="mt-1 text-sm text-slate-600">
          {[tenant?.companyName, tenant?.projectName].filter(Boolean).join(' · ')}
        </p>
      </div>

      {error || !data ? (
        <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          <AlertCircle size={16} className="mt-0.5 shrink-0" />
          <span>{error || 'Unable to load Super Manager invites.'}</span>
        </div>
      ) : (
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <SuperManagerInviteStep data={data} onChanged={load} showSkip={false} />
        </div>
      )}
    </div>
  );
}
