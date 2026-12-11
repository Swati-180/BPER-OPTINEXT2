import { useEffect, useState } from 'react';
import { ArrowRight, ShieldCheck, UserRound, Building2, Users } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { loadAuthUser, saveTenantContext } from '../lib/authStorage';
import NoMembershipAccess from '../components/NoMembershipAccess';
import { apiFetch } from '../lib/api';

type RoleKey = 'company_admin' | 'project_admin' | 'manager' | 'employee';

const ROLE_ORDER: RoleKey[] = ['company_admin', 'project_admin', 'manager', 'employee'];

const ROLE_CARDS: Record<RoleKey, { title: string; description: string; icon: any; destination: string }> = {
  company_admin: {
    title: 'Company Admin Portal',
    description: 'Manage your company, projects, and workforce invites.',
    icon: Building2,
    destination: '/admin/projects?role=company_admin',
  },
  project_admin: {
    title: 'Project Admin Portal',
    description: 'Manage your assigned project workspaces and analytics.',
    icon: ShieldCheck,
    destination: '/admin/projects?role=project_admin',
  },
  manager: {
    title: 'Manager Portal',
    description: 'Access forms, user management, and employee invites.',
    icon: Users,
    destination: '/admin/projects?role=manager',
  },
  employee: {
    title: 'Employee Portal',
    description: 'Submit OptiNXT forms, track status, and review your work profile.',
    icon: UserRound,
    destination: '/admin/projects?role=employee',
  },
};

function singleRoleDestination(role: RoleKey): string {
  if (role === 'company_admin' || role === 'project_admin') return ROLE_CARDS[role].destination;
  if (role === 'manager') return '/manager/forms';
  return '/employee/dashboard';
}

function fallbackRoles(user: NonNullable<ReturnType<typeof loadAuthUser>>): RoleKey[] {
  const roles = new Set<RoleKey>();
  const globalRole = String(user.role || '').toLowerCase();
  if (globalRole === 'admin') roles.add('company_admin');
  else if (globalRole === 'manager') roles.add('manager');
  else if (globalRole === 'employee') roles.add('employee');
  if (user.isProjectAdmin) roles.add('project_admin');
  return ROLE_ORDER.filter(r => roles.has(r));
}

export default function PortalSelectionPage() {
  const navigate = useNavigate();
  const [user] = useState(() => loadAuthUser());
  const [roles, setRoles] = useState<RoleKey[] | null>(null);
  const [singleDestination, setSingleDestination] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch('/projects/my');
        if (!res.ok) throw new Error('Failed to load projects');
        const data = await res.json().catch(() => ({}));
        const projects: any[] = Array.isArray(data?.projects) ? data.projects : [];
        const held = new Set<RoleKey>();
        projects.forEach(p => {
          const r = String(p.myProjectRole || '').toLowerCase();
          if ((ROLE_ORDER as string[]).includes(r)) held.add(r as RoleKey);
        });
        const resolved = ROLE_ORDER.filter(r => held.has(r));
        if (cancelled) return;

        // Single-project manager/employee logins bypass the project hub, so
        // persist tenant context here first — otherwise the topbar badge,
        // Switch Project, and Super Manager extras never appear, and a global
        // employee holding a manager membership is blocked by route guards.
        if (resolved.length === 1 && (resolved[0] === 'manager' || resolved[0] === 'employee')) {
          const matching = projects.filter(p => String(p.myProjectRole || '').toLowerCase() === resolved[0]);
          if (matching.length === 1) {
            const project = matching[0];
            const company = project.companyId && typeof project.companyId === 'object' ? project.companyId : null;
            saveTenantContext({
              companyId: String(company?._id || project.companyId || ''),
              projectId: String(project._id),
              role: String(project.myProjectRole || resolved[0]).toLowerCase(),
              companyName: company?.name,
              projectName: project.name,
              projectCode: project.code,
              department: project.department,
              isSuperManager: Boolean(project.isSuperManager)
            });
            setSingleDestination(
              resolved[0] === 'manager' && project.isSuperManager
                ? '/manager/process-review'
                : singleRoleDestination(resolved[0])
            );
          } else if (matching.length > 1) {
            setSingleDestination(`/admin/projects?role=${resolved[0]}`);
          }
        }

        // A successful empty response means no accessible company/project
        // membership — show the no-access screen instead of falling back.
        setRoles(resolved);
      } catch {
        if (!cancelled) setRoles(fallbackRoles(user));
      }
    })();
    return () => { cancelled = true; };
  }, [user]);

  if (!user) {
    navigate('/auth/login');
    return null;
  }

  if (user.mustChangePassword) {
    navigate('/auth/change-password');
    return null;
  }

  // Super Admin has governance access only and must never enter employee/manager portals
  if (user.role === 'super_admin') {
    navigate('/super-admin');
    return null;
  }

  if (!roles) {
    return (
      <div className="min-h-screen bg-[#EAF2FB] px-4 py-10 flex items-center justify-center">
        <p className="text-sm text-[#607A9A]">Loading your portals…</p>
      </div>
    );
  }

  // Single-role users pass straight through to their portal.
  if (roles.length === 1) {
    navigate(singleDestination || singleRoleDestination(roles[0]), { replace: true });
    return null;
  }

  if (roles.length === 0) {
    return <NoMembershipAccess />;
  }

  const gridColsClass = roles.length >= 4
    ? 'md:grid-cols-2 lg:grid-cols-4'
    : roles.length === 3
      ? 'md:grid-cols-3'
      : 'md:grid-cols-2';

  return (
    <div className="min-h-screen bg-[#EAF2FB] px-4 py-10 flex items-center justify-center">
      <div className="w-full max-w-6xl">
        <div className="mb-6 text-center">
          <p className="text-[11px] font-bold uppercase tracking-[0.22em] text-[#5E7EA6]">OptiNXT Platform</p>
          <h1 className="mt-2 text-4xl font-bold tracking-tight text-[#102846]">Choose your portal</h1>
          <p className="mt-2 text-sm text-[#607A9A]">Select the workspace you want to open for this session.</p>
        </div>

        <div className={`grid grid-cols-1 gap-4 ${gridColsClass} mx-auto`}>
          {roles.map(role => {
            const card = ROLE_CARDS[role];
            const Icon = card.icon;
            return (
              <button
                key={role}
                type="button"
                onClick={() => navigate(card.destination)}
                className="group rounded-3xl border border-[#D9E4F2] bg-white p-6 text-left shadow-[0_8px_24px_rgba(16,42,80,0.08)] transition-transform hover:-translate-y-1 cursor-pointer"
              >
                <div className="flex items-center justify-between">
                  <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#EAF4FF] text-[#1E5EAB]">
                    <Icon className="h-7 w-7" />
                  </div>
                  <ArrowRight className="h-5 w-5 text-[#90A4BC] transition-transform group-hover:translate-x-1" />
                </div>
                <h2 className="mt-5 text-2xl font-bold text-[#102846]">{card.title}</h2>
                <p className="mt-2 text-sm leading-relaxed text-[#607A9A]">
                  {card.description}
                </p>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
