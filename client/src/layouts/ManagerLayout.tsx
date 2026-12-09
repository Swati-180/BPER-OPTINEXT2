import { ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { 
  Users, 
  FileText, 
  LogOut, 
  Menu, 
  Bell, 
  MessagesSquare,
  UserCircle,
  Mail,
  ShieldCheck,
  BarChart,
  Activity,
  Layers,
  Grid3X3,
  Calculator,
  GitCompare,
  Sliders,
  Building2,
  FolderKanban,
  ShieldAlert,
  Loader2
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { motion } from 'motion/react';
import { labelTransition, sidebarTransition, sidebarVariants } from './sidebarConfig';
import { topbarBadgeClass, topbarIconButtonClass } from './topbarConfig';
import AppErrorBoundary from '../components/AppErrorBoundary';
import { apiFetch } from '../lib/api';
import { clearTenantContext, getNormalizedTenantRole, loadTenantContext, saveTenantContext, type ActiveTenantContext } from '../lib/authStorage';

interface ManagerLayoutProps {
  children: ReactNode;
  user: {
    name: string;
    role: string;
    email: string;
    isProjectAdmin?: boolean;
    hasManagerMembership?: boolean;
  };
  onLogout: () => void;
}

export default function ManagerLayout({ children, user, onLogout }: ManagerLayoutProps) {
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const location = useLocation();
  const pageTransitionKey = location.pathname;
  const navigate = useNavigate();
  const [isSidebarHovered, setIsSidebarHovered] = useState(false);
  const [activeTopbarPanel, setActiveTopbarPanel] = useState<'messages' | 'notifications' | null>(null);
  const [tenant, setTenant] = useState<ActiveTenantContext | null>(() => loadTenantContext());
  const [activeProjectRole, setActiveProjectRole] = useState<string | null>(null);
  const [isValidatingTenant, setIsValidatingTenant] = useState<boolean>(() =>
    location.pathname.startsWith('/admin') && user.role !== 'super_admin'
  );
  const [projectAccessDeniedMsg, setProjectAccessDeniedMsg] = useState<string | null>(null);
  const topbarPanelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    const isAdminRoute = location.pathname.startsWith('/admin');
    const isSuper = user.role === 'super_admin';

    const validateAndSyncTenant = async () => {
      const params = new URLSearchParams(location.search);
      const paramCompanyId = params.get('companyId');
      const paramProjectId = params.get('projectId');

      if (isSuper) {
        if (paramCompanyId && paramProjectId) {
          const current = loadTenantContext();
          if (!current || current.companyId !== paramCompanyId || current.projectId !== paramProjectId) {
            saveTenantContext({
              companyId: paramCompanyId,
              projectId: paramProjectId,
              companyName: current?.companyId === paramCompanyId ? current.companyName : 'Selected Company',
              projectName: current?.projectId === paramProjectId ? current.projectName : 'Active Project'
            });
          }
        }
        if (!cancelled) {
          setProjectAccessDeniedMsg(null);
          setIsValidatingTenant(false);
        }
        return;
      }

      if (!isAdminRoute) {
        // Keep the Super Manager flag fresh on the manager portal too, so the
        // Process Review entry appears even when arriving by direct URL.
        const currentCtx = loadTenantContext();
        if (!cancelled) {
          try {
            const res = await apiFetch('/projects/my');
            if (res.ok) {
              const payload = await res.json();
              const list: any[] = Array.isArray(payload?.projects) ? payload.projects : [];
              if (currentCtx?.projectId) {
                const matched = list.find(p => String(p._id) === String(currentCtx.projectId));
                if (matched && Boolean(matched.isSuperManager) !== Boolean(currentCtx.isSuperManager)) {
                  saveTenantContext({ ...currentCtx, isSuperManager: Boolean(matched.isSuperManager) });
                }
              } else if (list.length === 1) {
                // Direct entry with no tenant yet (e.g. single-project Super
                // Manager login): bootstrap context so the project badge,
                // Switch Project, and Process Review menu appear.
                const project = list[0];
                const company = project.companyId && typeof project.companyId === 'object' ? project.companyId : null;
                const projectRole = String(project.myProjectRole || 'manager').toLowerCase();
                saveTenantContext({
                  companyId: String(company?._id || project.companyId || ''),
                  projectId: String(project._id),
                  role: projectRole === 'company_admin' ? 'admin' : projectRole,
                  companyName: company?.name,
                  projectName: project.name,
                  projectCode: project.code,
                  department: project.department,
                  isSuperManager: Boolean(project.isSuperManager)
                });
              }
            }
          } catch {
            // Keep the existing tenant context; hub selection already saved the flag.
          }
        }
        if (!cancelled) {
          setProjectAccessDeniedMsg(null);
          setIsValidatingTenant(false);
        }
        return;
      }

      const current = loadTenantContext();
      const targetProjectId = paramProjectId || current?.projectId || null;

      if (!targetProjectId) {
        if (!cancelled) {
          setIsValidatingTenant(false);
          navigate('/admin/projects', { replace: true });
        }
        return;
      }

      if (!cancelled) {
        setIsValidatingTenant(true);
        setProjectAccessDeniedMsg(null);
      }

      try {
        const res = await apiFetch('/projects/my');
        if (!res.ok) {
          throw new Error('Unable to verify project access.');
        }
        const data = await res.json();
        const projects: any[] = Array.isArray(data?.projects) ? data.projects : [];
        const matched = projects.find(p => String(p._id) === String(targetProjectId));

        if (!matched) {
          clearTenantContext();
          if (!cancelled) {
            setActiveProjectRole(null);
            setProjectAccessDeniedMsg('Access Denied: You do not have permission to access this project, or your access was revoked.');
            setIsValidatingTenant(false);
          }
          return;
        }

        const matchedCompanyId = String(matched.companyId?._id || matched.companyId || '');
        if (paramCompanyId && matchedCompanyId && String(paramCompanyId) !== matchedCompanyId) {
          clearTenantContext();
          if (!cancelled) {
            setActiveProjectRole(null);
            setProjectAccessDeniedMsg('Access Denied: The specified project does not belong to the requested company.');
            setIsValidatingTenant(false);
          }
          return;
        }

        const roleInProject = String(matched.myProjectRole || '').toLowerCase();
        const canManage = roleInProject === 'company_admin' || roleInProject === 'project_admin' || (!roleInProject && user.role === 'admin');
        if (!canManage) {
          clearTenantContext();
          if (!cancelled) {
            setActiveProjectRole(null);
            setProjectAccessDeniedMsg('Access Denied: You do not have Project Admin or Company Admin permissions for this project.');
            setIsValidatingTenant(false);
          }
          return;
        }

        const nextCtx: ActiveTenantContext = {
          companyId: matchedCompanyId,
          projectId: String(matched._id),
          role: roleInProject === 'company_admin' ? 'admin' : (roleInProject || undefined),
          companyName: matched.companyId?.name || 'Selected Company',
          projectName: matched.name,
          projectCode: matched.code,
          department: matched.department,
          isSuperManager: Boolean(matched.isSuperManager)
        };

        if (
          !current ||
          current.companyId !== nextCtx.companyId ||
          current.projectId !== nextCtx.projectId ||
          current.projectName !== nextCtx.projectName
        ) {
          saveTenantContext(nextCtx);
        }

        if (!cancelled) {
          setTenant(nextCtx);
          setActiveProjectRole(roleInProject || (user.role === 'admin' ? 'company_admin' : null));
          setProjectAccessDeniedMsg(null);
          setIsValidatingTenant(false);
        }
      } catch (err: any) {
        if (!cancelled) {
          setIsValidatingTenant(false);
          setProjectAccessDeniedMsg(err?.message || 'Unable to verify project authorization.');
        }
      }
    };

    validateAndSyncTenant();

    const handleTenantChanged = (e: any) => {
      setTenant(e.detail || null);
    };
    const handleAccessRevoked = (e: any) => {
      clearTenantContext();
      setActiveProjectRole(null);
      setProjectAccessDeniedMsg(e?.detail?.message || 'Access Denied: Your access to this project has been revoked.');
      setIsValidatingTenant(false);
    };
    window.addEventListener('bper:tenant-changed', handleTenantChanged);
    window.addEventListener('bper:project-access-revoked', handleAccessRevoked);
    return () => {
      cancelled = true;
      window.removeEventListener('bper:tenant-changed', handleTenantChanged);
      window.removeEventListener('bper:project-access-revoked', handleAccessRevoked);
    };
  }, [location.pathname, location.search, user.role]);

  useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      if (!topbarPanelRef.current) return;
      if (topbarPanelRef.current.contains(event.target as Node)) return;
      setActiveTopbarPanel(null);
    }

    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  const isSuperAdmin = user.role === 'super_admin';
  const isAdminRoute = location.pathname.startsWith('/admin');
  const tenantAdmin = getNormalizedTenantRole(tenant) === 'company_admin';
  const isProjectAdminUser = activeProjectRole === 'project_admin' || (isAdminRoute && Boolean(user.isProjectAdmin));
  // Portal/base path is driven by the route and tenant scope — a company admin
  // landing on a project scoped to the manager portal must not render admin chrome.
  const isAdmin =
    isSuperAdmin ||
    tenantAdmin ||
    isProjectAdminUser ||
    (isAdminRoute && (user.role === 'admin' || user.role === 'company_admin'));
  const basePath = isAdmin ? '/admin' : '/manager';

  const navItems = isAdmin
    ? [
        { name: 'Dashboard', path: `${basePath}/dashboard`, icon: FileText },
        { name: 'Forms', path: `${basePath}/forms`, icon: FileText },
        ...(!isSuperAdmin ? [
          { name: 'Users', path: `${basePath}/users`, icon: Users },
          { name: 'Employee Invites', path: `${basePath}/employee-invites`, icon: Mail },
          { name: 'Manager Invites', path: `${basePath}/manager-invites`, icon: UserCircle },
          { name: 'Super Manager Invites', path: `${basePath}/super-manager-invites`, icon: ShieldCheck },
        ] : []),
        { name: 'WDT Analytics', path: `${basePath}/wdt-analytics`, icon: BarChart },
        { name: 'Workforce Capacity', path: `${basePath}/workforce-capacity`, icon: GitCompare },
        { name: '6x6 Analysis', path: `${basePath}/6x6-analysis`, icon: Grid3X3 },
        { name: 'Deep Analysis', path: `${basePath}/deep-analysis`, icon: Activity },
        { name: 'Process Operations', path: `${basePath}/process-operations`, icon: Layers },
        { name: 'Calculation Center', path: `${basePath}/calculation-center`, icon: Calculator },
        { name: 'Assumptions', path: `${basePath}/assumptions`, icon: Sliders },
      ]
    : [
        ...(tenant?.isSuperManager ? [{ name: 'Process Review', path: `${basePath}/process-review`, icon: Layers }] : []),
        { name: 'Forms', path: `${basePath}/forms`, icon: FileText },
        { name: 'Users', path: `${basePath}/users`, icon: Users },
        { name: 'Employee Invites', path: `${basePath}/employee-invites`, icon: Mail },
      ];

  const isSidebarExpanded = isSidebarOpen || isSidebarHovered;

  const currentPageName = useMemo(() => {
    const activeItem = navItems.find((item) => item.path === location.pathname);
    if (activeItem) return activeItem.name;

    const portalPrefix = isAdmin ? '/admin/' : '/manager/';
    if (location.pathname.startsWith(portalPrefix)) {
      const slug = location.pathname.replace(portalPrefix, '');
      if (!slug) return 'Dashboard';
      return slug
        .split('-')
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join(' ');
    }

    return 'Dashboard';
  }, [location.pathname, navItems]);

  return (
    <div className="flex h-screen bg-[#165BAA]/5 overflow-hidden relative">
      {/* Sidebar */}
      <motion.aside 
        initial={false}
        animate={isSidebarExpanded ? 'open' : 'closed'}
        variants={sidebarVariants}
        transition={sidebarTransition}
        className="bg-[#001529] text-white flex flex-col shadow-xl z-20 relative border-r border-white/10 shrink-0"
        onMouseEnter={() => {
          if (!isSidebarOpen) setIsSidebarHovered(true);
        }}
        onMouseLeave={() => setIsSidebarHovered(false)}
      >
        {/* Sidebar Header - Logo */}
        <div className="h-18 flex items-center px-5 border-b border-white/5 shrink-0 overflow-hidden">
          <div className="flex items-center gap-3 whitespace-nowrap">
            <motion.div
              transition={sidebarTransition}
              className="w-12 h-12 rounded-full bg-[#0F243A] shadow-[0_6px_16px_rgba(0,0,0,0.35)] flex items-center justify-center shrink-0"
            >
              <span className="text-[17px] font-bold tracking-tight text-[#4D89C9]">QG</span>
            </motion.div>
            <motion.span
              animate={{
                opacity: isSidebarExpanded ? 1 : 0,
                x: isSidebarExpanded ? 0 : -8,
                maxWidth: isSidebarExpanded ? 165 : 0,
                marginLeft: isSidebarExpanded ? 0 : -4,
              }}
              transition={labelTransition}
              className="font-medium text-[15px] tracking-tight text-white/90 overflow-hidden whitespace-nowrap"
            >
              Quintes Global
            </motion.span>
          </div>
        </div>

        {/* User Profile Section */}
        <div 
          className={`p-4 border-b border-white/5 shrink-0 transition-colors ${isAdmin && !isSuperAdmin ? 'cursor-pointer hover:bg-white/5' : ''}`}
          onClick={() => isAdmin && !isSuperAdmin && navigate(`${basePath}/my-profile`)}
        >
          <div className="flex items-center gap-3">
            <motion.div
              transition={sidebarTransition}
              className="w-10 h-10 rounded-full bg-white/10 flex items-center justify-center shrink-0 border border-white/10"
            >
              <UserCircle className="w-6 h-6 text-white" />
            </motion.div>
            <motion.div
              animate={{
                opacity: isSidebarExpanded ? 1 : 0,
                x: isSidebarExpanded ? 0 : -8,
                maxWidth: isSidebarExpanded ? 150 : 0,
              }}
              transition={labelTransition}
              className="overflow-hidden whitespace-nowrap min-w-0"
            >
              <p className="text-sm font-semibold truncate text-white/90">{user.name}</p>
              <p className="text-[10px] text-white/40 uppercase tracking-wider font-bold">
                {isSuperAdmin
                  ? 'Super Administrator'
                  : activeProjectRole === 'project_admin'
                    ? 'Project Administrator'
                    : isAdmin
                      ? 'Administrator'
                      : 'Manager'}
              </p>
            </motion.div>
          </div>
        </div>

        {/* Navigation */}
        <nav className="flex-1 py-4 overflow-y-auto custom-scrollbar overflow-x-hidden">
          <ul className="space-y-2 px-3">
            {navItems.map((item) => {
              const isActive = location.pathname === item.path;
              return (
                <li key={item.path}>
                  <motion.button
                    type="button"
                    onClick={() => {
                      if (isActive) return;
                      navigate(item.path);
                    }}
                    whileHover={{ x: isSidebarOpen ? 2 : 0 }}
                    whileTap={{ scale: 0.98 }}
                    transition={{ type: 'spring', stiffness: 300, damping: 24 }}
                    className={`flex items-center w-full h-12 gap-3 px-4 justify-start rounded-md group relative overflow-hidden transition-colors ${
                      isActive 
                        ? 'bg-[#165BAA] text-white shadow-lg' 
                        : 'text-white/65 hover:text-white hover:bg-white/5'
                    }`}
                  >
                    <motion.span
                      animate={{ scale: 1 }}
                      transition={sidebarTransition}
                      className={`${isSidebarExpanded ? 'w-5 ' : isActive ? '-ml-2 ' : '-ml-1 '}flex items-center justify-center shrink-0`}
                    >
                      <item.icon className={`w-5 h-5 shrink-0 ${isActive ? 'text-white' : 'text-white/90 group-hover:text-white'}`} />
                    </motion.span>
                    <motion.span
                      animate={{
                        opacity: isSidebarExpanded ? 1 : 0,
                        x: isSidebarExpanded ? 0 : -8,
                        maxWidth: isSidebarExpanded ? 150 : 0,
                      }}
                      transition={labelTransition}
                      className="flex items-center text-sm font-medium whitespace-nowrap overflow-hidden min-w-0 leading-none"
                    >
                      {item.name}
                    </motion.span>
                  </motion.button>
                </li>
              );
            })}
          </ul>
        </nav>

        {/* Sidebar Footer - Logout */}
        <div className="p-3 border-t border-white/5 shrink-0">
          {(user.role === 'manager' || user.hasManagerMembership || tenant?.isSuperManager || ['manager', 'super_manager'].includes(getNormalizedTenantRole(tenant) || '')) && (
            <motion.button
              type="button"
              onClick={() => navigate('/employee/dashboard')}
              className="mb-2 flex items-center w-full h-12 gap-3 px-4 justify-start rounded-md transition-colors duration-200 group text-white/65 hover:bg-white/5 hover:text-white"
            >
              <UserCircle className="w-5 h-5 shrink-0 text-white/90 group-hover:text-white" />
              <motion.span
                animate={{
                  opacity: isSidebarExpanded ? 1 : 0,
                  x: isSidebarExpanded ? 0 : -8,
                  maxWidth: isSidebarExpanded ? 150 : 0,
                }}
                transition={labelTransition}
                className="text-sm font-medium whitespace-nowrap overflow-hidden min-w-0"
              >
                Employee Portal
              </motion.span>
            </motion.button>
          )}

          <motion.button
            type="button"
            onClick={onLogout}
            className="flex items-center w-full h-12 gap-3 px-4 justify-start rounded-md transition-colors duration-200 group text-white/65 hover:bg-white/5 hover:text-white"
          >
            <LogOut className="w-5 h-5 shrink-0 text-white/90 group-hover:text-white" />
            <motion.span
              animate={{
                opacity: isSidebarExpanded ? 1 : 0,
                x: isSidebarExpanded ? 0 : -8,
                maxWidth: isSidebarExpanded ? 150 : 0,
              }}
              transition={labelTransition}
              className="flex items-center text-sm font-medium whitespace-nowrap overflow-hidden min-w-0 leading-none"
            >
              Logout
            </motion.span>
          </motion.button>
        </div>
      </motion.aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Topbar */}
        <header className="h-16 bg-white flex items-center justify-between px-6 shrink-0 z-10 shadow-sm border-b border-gray-100">
          <div className="flex items-center gap-4">
            <Button 
              variant="ghost" 
              size="icon" 
              onClick={() => setIsSidebarOpen(!isSidebarOpen)}
              className="text-gray-500 hover:bg-gray-100"
            >
              <Menu className="w-5 h-5" />
            </Button>
            <div className="hidden md:block">
              <nav className="flex items-center text-xs font-medium text-gray-400 uppercase tracking-widest">
                <span className="hover:text-[#165BAA] cursor-pointer transition-colors">BPER</span>
                <span className="mx-2">/</span>
                <span className="text-gray-900">{isSuperAdmin ? 'Governance Workspace' : (isAdmin ? 'Admin Portal' : 'Manager Portal')}</span>
              </nav>
            </div>

            {/* Active Company & Project Context Badge */}
            {tenant?.projectName && (
              <div className="flex items-center gap-3 pl-2 border-l border-slate-200">
                <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200/80 rounded-lg px-2.5 py-1">
                  <Building2 className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                  <span className="text-xs font-semibold text-slate-800 max-w-[130px] truncate" title={tenant.companyName}>
                    {tenant.companyName || 'Company'}
                  </span>
                  <span className="text-slate-300">/</span>
                  <FolderKanban className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                  <span className="text-xs font-bold text-slate-900 max-w-[140px] truncate" title={tenant.projectName}>
                    {tenant.projectName}
                  </span>
                  {tenant.projectCode && (
                    <span className="text-[9px] uppercase px-1 py-0.5 rounded font-mono text-slate-500 border border-slate-200 bg-white leading-none">
                      {tenant.projectCode}
                    </span>
                  )}
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    if (user.role === 'super_admin') {
                      navigate('/super-admin');
                      return;
                    }
                    const activeRole = tenant?.role === 'admin' ? 'company_admin' : tenant?.role;
                    navigate(activeRole ? `/admin/projects?role=${activeRole}` : '/admin/projects');
                  }}
                  className="text-xs text-blue-700 hover:text-blue-800 bg-blue-50/60 hover:bg-blue-100 border-blue-200 hover:border-blue-300 h-8 px-3 gap-1.5 rounded-lg font-bold shadow-sm"
                >
                  <FolderKanban className="w-3.5 h-3.5" />
                  Switch Project
                </Button>
              </div>
            )}
          </div>

          <div ref={topbarPanelRef} className="relative flex items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className={topbarIconButtonClass}
              onClick={() => setActiveTopbarPanel((prev) => (prev === 'messages' ? null : 'messages'))}
            >
              <MessagesSquare className="w-4.5 h-4.5" />
              <span className={topbarBadgeClass}>0</span>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className={`${topbarIconButtonClass} ml-1`}
              onClick={() => setActiveTopbarPanel((prev) => (prev === 'notifications' ? null : 'notifications'))}
            >
              <Bell className="w-4.5 h-4.5" />
              <span className={topbarBadgeClass}>0</span>
            </Button>

            {activeTopbarPanel && (
              <div className="absolute right-0 top-full z-30 mt-2 w-80 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
                <div className="border-b border-slate-100 px-4 py-3">
                  <p className="text-sm font-bold text-slate-800">
                    {activeTopbarPanel === 'messages' ? 'Messages' : 'Notifications'}
                  </p>
                </div>
                <div className="px-4 py-5 text-sm text-slate-500">
                  {activeTopbarPanel === 'messages'
                    ? 'No messages right now.'
                    : 'No notifications right now.'}
                </div>
              </div>
            )}
          </div>
        </header>

        {/* Page Content */}
        <main id="manager-content-root" className="relative flex-1 overflow-y-auto p-6 md:p-8 custom-scrollbar">
          <div className="max-w-7xl mx-auto min-h-full flex flex-col">
            <div className="mb-4 md:mb-5">
              <div className="flex items-center gap-2.5 text-[11px] md:text-xs font-bold uppercase tracking-[0.18em]">
                <span className="text-[#1E5EAB]">Overview</span>
                <span className="text-[#AFB8C5]">/</span>
                <span className="text-[#9AA4B2]">{currentPageName}</span>
              </div>
            </div>

            <div key={pageTransitionKey} className="flex-1 app-page app-page-stagger">
              {isValidatingTenant ? (
                <div className="flex flex-col items-center justify-center py-20 text-slate-500">
                  <Loader2 className="w-7 h-7 animate-spin text-[#165BAA] mb-3" />
                  <p className="text-sm font-semibold">Verifying project permissions...</p>
                </div>
              ) : projectAccessDeniedMsg ? (
                <div className="max-w-lg mx-auto my-12 bg-white rounded-2xl border border-red-200 shadow-sm p-8 text-center space-y-4">
                  <div className="w-12 h-12 rounded-2xl bg-red-50 text-red-600 flex items-center justify-center mx-auto">
                    <ShieldAlert className="w-6 h-6" />
                  </div>
                  <h2 className="text-lg font-bold text-slate-900">Project Access Denied</h2>
                  <p className="text-sm text-slate-600">{projectAccessDeniedMsg}</p>
                  <div className="pt-2 flex justify-center gap-3">
                    <Button
                      onClick={() => {
                        setProjectAccessDeniedMsg(null);
                        navigate('/admin/projects', { replace: true });
                      }}
                      className="bg-[#165BAA] hover:bg-[#124a8a] text-white text-xs font-semibold"
                    >
                      Go to Authorized Projects
                    </Button>
                  </div>
                </div>
              ) : (
                <AppErrorBoundary>{children}</AppErrorBoundary>
              )}
            </div>

            <footer className="mt-10 pt-6 border-t border-slate-200/70 text-center">
              <p className="text-xs font-bold tracking-[0.16em] uppercase text-slate-400">
                Business Process and Efforts Review &copy; 2026
              </p>
            </footer>
          </div>
        </main>
      </div>
    </div>
  );
}
