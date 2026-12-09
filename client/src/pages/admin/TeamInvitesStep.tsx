import { useState } from 'react';
import { Users } from 'lucide-react';
import EmployeeInvites from '../manager/EmployeeInvites';
import ManagerInvites from '../manager/ManagerInvites';
import PostOnboardingTip from './PostOnboardingTip';

export default function TeamInvitesStep() {
  const [tab, setTab] = useState<'employee' | 'manager'>('employee');

  return (
    <div className="space-y-5">
      <div>
        <div className="flex items-center gap-2 text-[#165BAA]">
          <Users size={18} />
          <h2 className="text-lg font-semibold text-slate-900">Invite your team</h2>
        </div>
        <p className="mt-1 text-sm text-slate-600">
          Optional. Invite managers and employees now — you can always invite people later.
        </p>
      </div>

      <PostOnboardingTip step="teamInvites" />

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
    </div>
  );
}
