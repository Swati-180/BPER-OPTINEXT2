import { History } from 'lucide-react';

export interface ProcessSelectionHistoryEntry {
  action: string;
  note?: string;
  actorName?: string | null;
  actorEmail?: string | null;
  at?: string;
}

const ACTION_LABELS: Record<string, string> = {
  draft_saved: 'Draft saved',
  submitted_for_review: 'Submitted for Super Manager review',
  changes_requested: 'Changes requested',
  changes_made: 'Changes made',
  sm_approved: 'Approved by Super Manager',
  approved: 'Approved'
};

function formatWhen(value?: string) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString();
}

export default function ProcessSelectionTimeline({ history }: {
  history?: ProcessSelectionHistoryEntry[];
}) {
  const entries = [...(history || [])].reverse();
  if (entries.length === 0) return null;

  return (
    <section className="mt-5 rounded-2xl border border-slate-200 bg-white p-5">
      <div className="flex items-center gap-2 text-slate-800">
        <History size={16} className="text-[#165BAA]" />
        <h3 className="text-sm font-semibold">Review history</h3>
      </div>
      <ol className="mt-4 space-y-3">
        {entries.map((entry, index) => (
          <li key={`${entry.action}-${entry.at || index}`} className="flex gap-3">
            <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-[#165BAA]" />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-slate-800">
                {ACTION_LABELS[entry.action] || entry.action.replace(/_/g, ' ')}
                {entry.actorName && (
                  <span className="font-normal text-slate-500"> · {entry.actorName}</span>
                )}
              </p>
              <p className="text-[11px] text-slate-400">{formatWhen(entry.at)}</p>
              {entry.note && <p className="mt-0.5 text-xs text-slate-600">“{entry.note}”</p>}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
