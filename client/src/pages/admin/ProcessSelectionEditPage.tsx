import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertCircle, ArrowLeft } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { loadTenantContext } from '../../lib/authStorage';
import { TablePageSkeleton } from '../../components/PortalSkeletons';
import ProcessSelectionStep from './ProcessSelectionStep';
import type { ProjectOnboardingData } from '../../components/AdminOnboardingGate';

/**
 * Standalone process-list editor (step 2 of onboarding only) used after
 * onboarding completes. The onboarding document stays completed — only the
 * selection status reopens here.
 */
export default function ProcessSelectionEditPage() {
  const navigate = useNavigate();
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
      if (!res.ok) throw new Error(`Unable to load process selection (${res.status})`);
      setData(await res.json());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load process selection.');
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) {
    return (
      <div className="mx-auto max-w-5xl p-6">
        <TablePageSkeleton rows={7} />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl px-6 py-8">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Edit processes</h1>
          <p className="mt-1 text-sm text-slate-600">
            {[tenant?.companyName, tenant?.projectName].filter(Boolean).join(' · ')}
          </p>
        </div>
        <button
          type="button"
          onClick={() => navigate('/admin/process-operations')}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
        >
          <ArrowLeft size={14} /> Back to Process Operations
        </button>
      </div>

      {error || !data ? (
        <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          <AlertCircle size={16} className="mt-0.5 shrink-0" />
          <span>{error || 'Unable to load process selection.'}</span>
        </div>
      ) : (
        <ProcessSelectionStep
          data={data}
          onChanged={load}
          onAdvanced={() => navigate('/admin/process-operations')}
          isEditMode
        />
      )}
    </div>
  );
}
