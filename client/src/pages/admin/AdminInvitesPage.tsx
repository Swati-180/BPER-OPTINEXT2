import { useState } from 'react';
import { Mail, ShieldCheck, UserCircle } from 'lucide-react';
import EmployeeInvites from '../manager/EmployeeInvites';
import SuperManagerInvitesPage from './SuperManagerInvitesPage';
import { getNormalizedTenantRole, loadAuthUser } from '../../lib/authStorage';

type InviteRoleKey = 'employee' | 'manager' | 'super_manager';

// One tab for all admin invites: the role selector switches between the
// existing per-role dashboards, which keep their own UIs unchanged —
// Employee/Manager use the bulk status/upload dashboard, Super Manager
// uses its single-invite panel (onboarding data + Replace flow). No
// transitions: switching roles swaps the panel instantly.
const ROLE_OPTIONS: Array<{ key: InviteRoleKey; label: string; icon: typeof Mail }> = [
  { key: 'employee', label: 'Employee', icon: Mail },
  { key: 'manager', label: 'Manager', icon: UserCircle },
  { key: 'super_manager', label: 'Super Manager', icon: ShieldCheck },
];

export default function AdminInvitesPage() {
  const user = loadAuthUser();

  // Same entitlement the old manager/super-manager invite routes enforced:
  // global admin, project-admin flag, or company/project tenant admin.
  const canInvitePrivilegedRoles = Boolean(user)
    && user?.role !== 'super_admin'
    && (user?.role === 'admin'
      || Boolean(user?.isProjectAdmin)
      || getNormalizedTenantRole() === 'company_admin'
      || getNormalizedTenantRole() === 'project_admin');

  const visibleRoles = ROLE_OPTIONS.filter(
    role => role.key === 'employee' || canInvitePrivilegedRoles,
  );

  // Role is local state, initialized once from the ?role= deep link/shim
  // param. It deliberately does NOT write back to the URL on switch:
  // ManagerLayout's tenant-validation effect depends on location.search and
  // swaps the whole page for a spinner on any search change, which would
  // unmount this page on every role switch.
  const [activeRole, setActiveRole] = useState<InviteRoleKey>(() => {
    const requestedRole = new URLSearchParams(window.location.search).get('role');
    return visibleRoles.some(role => role.key === requestedRole)
      ? (requestedRole as InviteRoleKey)
      : 'employee';
  });

  const selectRole = (key: InviteRoleKey) => {
    setActiveRole(key);
  };

  return (
    <div className="space-y-5">
      <div
        className="inline-flex flex-wrap gap-1 rounded-full border border-slate-200 bg-white p-1 shadow-sm"
        role="tablist"
        aria-label="Invite role"
      >
        {visibleRoles.map(role => {
          const Icon = role.icon;
          const selected = role.key === activeRole;
          return (
            <button
              key={role.key}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => selectRole(role.key)}
              className={`rounded-full px-4 py-2 text-sm font-semibold ${
                selected
                  ? 'bg-primary text-primary-foreground'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <span className="inline-flex items-center gap-2">
                <Icon size={14} />
                {role.label}
              </span>
            </button>
          );
        })}
      </div>

      <div
        key={activeRole}
        role="tabpanel"
        aria-label={`${ROLE_OPTIONS.find(role => role.key === activeRole)?.label} invites`}
      >
        {activeRole === 'super_manager' ? (
          <SuperManagerInvitesPage />
        ) : (
          <EmployeeInvites inviteRole={activeRole} />
        )}
      </div>
    </div>
  );
}
