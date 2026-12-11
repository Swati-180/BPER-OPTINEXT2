import React, { useState, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { 
  Building2, 
  FolderKanban, 
  ArrowRight, 
  LogOut, 
  RefreshCw, 
  Briefcase, 
  Search, 
  Layers,
  ShieldCheck,
  CheckCircle2,
  Clock,
  ArrowLeft,
  ArrowLeftRight
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardHeader, CardTitle, CardContent, CardDescription, CardFooter } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { apiFetch } from '../../lib/api';
import { saveTenantContext, loadTenantContext, type AppAuthUser } from '../../lib/authStorage';
import { UniversalDownloadButton } from '../../components/common/UniversalDownloadButton';

interface ProjectItem {
  _id: string;
  name: string;
  code: string;
  department: string;
  description?: string;
  status: 'active' | 'archived';
  myProjectRole?: 'company_admin' | 'project_admin' | 'manager' | 'employee';
  isSuperManager?: boolean;
  companyId: {
    _id: string;
    name: string;
    code: string;
    isActive: boolean;
  };
  createdAt: string;
}

const VALID_HUB_ROLES = ['company_admin', 'project_admin', 'manager', 'employee'];

export default function ProjectSelectionHub({ user, onLogout }: { user: AppAuthUser | null; onLogout: () => void }) {
  const navigate = useNavigate();
  const location = useLocation();
  const roleFilterParam = new URLSearchParams(location.search).get('role') || '';
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [errorDetails, setErrorDetails] = useState<{
    message: string;
    code?: string;
    status?: number;
    requestId?: string;
    isRetryable?: boolean;
  } | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const MAX_RETRIES = 3;
  const currentTenant = loadTenantContext();
  const isSuperAdmin = user?.role === 'superadmin' || user?.role === 'super_admin';
  const hasCompanyAdminRole = projects.some(p => p.myProjectRole === 'company_admin');
  const isProjectAdminOnly = !isSuperAdmin && !hasCompanyAdminRole && (Boolean(user?.isProjectAdmin) || projects.some(p => p.myProjectRole === 'project_admin'));

  const heldRoles = Array.from(new Set(projects.map(p => p.myProjectRole).filter(Boolean) as string[]));
  const isInvalidRoleParam = !!roleFilterParam && !VALID_HUB_ROLES.includes(roleFilterParam);
  const isUnheldRoleParam = !isSuperAdmin && !!roleFilterParam && VALID_HUB_ROLES.includes(roleFilterParam) && !heldRoles.includes(roleFilterParam);
  const isRoleGateBlocked = !loading && (isInvalidRoleParam || isUnheldRoleParam);

  useEffect(() => {
    if (!isRoleGateBlocked) return;
    const timer = setTimeout(() => {
      if (isInvalidRoleParam) {
        if (window.history.length > 1) navigate(-1);
        else navigate('/choose-portal', { replace: true });
      } else {
        navigate('/choose-portal', { replace: true });
      }
    }, 1500);
    return () => clearTimeout(timer);
  }, [isRoleGateBlocked, isInvalidRoleParam, navigate]);

  useEffect(() => {
    fetchMyProjects();
  }, []);

  const fetchMyProjects = async () => {
    try {
      setLoading(true);
      setErrorDetails(null);
      const res = await apiFetch('/projects/my');
      
      const contentType = res.headers.get('content-type') || '';
      const isJson = contentType.includes('application/json');
      const d = isJson ? await res.json().catch(() => ({})) : {};

      if (!res.ok) {
        let userMessage = 'Unable to load your authorized projects.';
        let isRetryable = false;

        switch (res.status) {
          case 401:
            userMessage = 'Your session has expired or you are not logged in. Please log in again.';
            isRetryable = false;
            break;
          case 403:
            userMessage = 'Access restricted: You do not have permission to view operational projects.';
            isRetryable = false;
            break;
          case 404:
            userMessage = 'The project service endpoint is currently unavailable (404 Not Found).';
            isRetryable = false;
            break;
          case 500:
          case 502:
          case 503:
          case 504:
            userMessage = 'The project service encountered a temporary server error. Please retry.';
            isRetryable = true;
            break;
          default:
            userMessage = d.error?.message || d.message || `Request failed with status ${res.status}.`;
            isRetryable = res.status >= 500;
        }

        setErrorDetails({
          message: userMessage,
          code: d.error?.code || `HTTP_${res.status}`,
          status: res.status,
          requestId: d.error?.requestId || res.headers.get('x-request-id') || undefined,
          isRetryable
        });
        return;
      }

      setProjects(d.projects || []);
      setRetryCount(0);
    } catch (err: any) {
      const isAuthError = err.message === 'Unauthorized';
      const isNetworkError = !err.status && (err.name === 'TypeError' || err.message?.includes('fetch') || err.message?.includes('NetworkError'));

      let message = 'Unable to connect to the project service. Please check your network connection.';
      if (isAuthError) {
        message = 'Your session has expired. Please log in again.';
      } else if (!isNetworkError && err.message) {
        message = err.message;
      }

      setErrorDetails({
        message,
        code: isAuthError ? 'AUTH_REQUIRED' : isNetworkError ? 'NETWORK_ERROR' : 'CLIENT_EXCEPTION',
        isRetryable: !isAuthError
      });
    } finally {
      setLoading(false);
    }
  };

  const handleRetry = () => {
    if (retryCount >= MAX_RETRIES) return;
    setRetryCount(prev => prev + 1);
    fetchMyProjects();
  };

  const handleSelectProject = (project: ProjectItem) => {
    const effectiveRole = project.myProjectRole === 'company_admin'
      ? 'admin'
      : (project.myProjectRole || user?.role || 'employee');
    saveTenantContext({
      companyId: project.companyId._id,
      projectId: project._id,
      role: effectiveRole,
      companyName: project.companyId.name,
      projectName: project.name,
      projectCode: project.code,
      department: project.department,
      isSuperManager: Boolean(project.isSuperManager)
    });
    navigate(
      isSuperAdmin || effectiveRole === 'admin' || effectiveRole === 'project_admin'
        ? '/admin/dashboard'
        : effectiveRole === 'manager'
          ? (project.isSuperManager ? '/manager/process-review' : '/manager/forms')
          : '/employee/dashboard'
    );
  };

  const adminVisibleProjects = projects;

  const filteredProjects = adminVisibleProjects
    .filter(p => !roleFilterParam || p.myProjectRole === roleFilterParam)
    .filter(p =>
    p.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
    p.code.toLowerCase().includes(searchQuery.toLowerCase()) ||
    p.companyId?.name?.toLowerCase().includes(searchQuery.toLowerCase()) ||
    p.department.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const roleFilterLabel = roleFilterParam === 'company_admin' ? 'Company Admin'
    : roleFilterParam === 'project_admin' ? 'Project Admin'
    : roleFilterParam === 'manager' ? 'Manager'
    : roleFilterParam === 'employee' ? 'Employee' : '';

  if (isRoleGateBlocked) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center px-4 text-center">
        <div className="w-20 h-20 bg-red-100 rounded-full flex items-center justify-center mb-6">
          <ShieldCheck className="w-10 h-10 text-red-600" />
        </div>
        {isInvalidRoleParam ? (
          <>
            <h1 className="text-4xl font-bold text-gray-900 mb-2">404 — Page Not Found</h1>
            <p className="text-gray-600 mb-8 max-w-md">
              The role “{roleFilterParam}” is not recognized. Redirecting you back…
            </p>
          </>
        ) : (
          <>
            <h1 className="text-4xl font-bold text-gray-900 mb-2">Role Not Available</h1>
            <p className="text-gray-600 mb-8 max-w-md">
              You don’t have the {roleFilterLabel} role. Redirecting you to role selection…
            </p>
          </>
        )}
        <Button
          onClick={() => {
            if (isInvalidRoleParam && window.history.length > 1) navigate(-1);
            else navigate('/choose-portal', { replace: true });
          }}
          className="bg-[#165BAA] hover:bg-[#124a8a] text-white text-xs h-9 px-4 gap-1.5 font-semibold"
        >
          Go back
        </Button>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col font-sans">
      {/* Top Header matching Super Admin branding */}
      <header className="h-16 bg-[#0A192F] text-white flex items-center justify-between px-8 border-b border-[#1E293B] shadow-md sticky top-0 z-30 shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-[#1E40AF] to-[#3B82F6] flex items-center justify-center font-black text-white shadow-lg tracking-wider text-sm shrink-0">
            ON
          </div>
          <div>
            <h1 className="text-sm font-black tracking-tight text-white uppercase flex items-center gap-2">
              OptiNXT Platform
              <span className={`text-[10px] px-2.5 py-0.5 rounded-full font-bold uppercase tracking-wider border ${
                isSuperAdmin 
                  ? 'bg-blue-500/20 text-blue-300 border-blue-400/40' 
                  : isProjectAdminOnly
                    ? 'bg-indigo-500/20 text-indigo-300 border-indigo-400/40'
                    : 'bg-emerald-500/20 text-emerald-300 border-emerald-400/30'
              }`}>
                {isSuperAdmin ? 'Super Admin' : isProjectAdminOnly ? 'Project Admin' : 'Company Admin'}
              </span>
            </h1>
            <p className="text-[11px] font-semibold text-blue-400/90 tracking-wide">Workforce Operational Workspaces</p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {isSuperAdmin && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => navigate('/super-admin')}
              className="border-blue-400/30 bg-blue-500/10 hover:bg-blue-500/20 text-blue-200 hover:text-white text-xs h-8.5 px-3.5 gap-1.5 rounded-lg font-bold"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Super Admin Overview
            </Button>
          )}
          <div className="h-5 w-[1px] bg-[#1E293B]" />
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-full bg-blue-600/30 border border-blue-400/40 text-blue-200 flex items-center justify-center font-bold text-xs shrink-0">
              {user?.name ? user.name.slice(0, 2).toUpperCase() : 'AD'}
            </div>
            <span className="text-xs font-bold text-slate-300 hidden md:inline">
              {user?.name || user?.email}
            </span>
          </div>
          {!isSuperAdmin && heldRoles.length > 1 && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => navigate('/choose-portal')}
              className="border-blue-400/30 bg-blue-500/10 hover:bg-blue-500/20 text-blue-200 hover:text-white text-xs h-8.5 px-3.5 gap-1.5 rounded-lg font-bold"
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
              Portal Selection
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={fetchMyProjects}
            className="border-slate-700 bg-[#112240] hover:bg-[#1E293B] text-slate-300 hover:text-white text-xs h-8.5 px-3 gap-1.5 rounded-lg font-semibold"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </Button>
          <Button 
            variant="ghost" 
            size="sm" 
            onClick={onLogout}
            className="text-slate-400 hover:text-red-400 hover:bg-red-500/10 text-xs h-8.5 px-3 gap-1.5 rounded-lg font-semibold"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </Button>
        </div>
      </header>

      {/* Main Container */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-6 py-10 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-2xl font-bold tracking-tight text-slate-900">Your Authorized Projects</h2>
            <p className="text-sm text-slate-500 mt-1">
              Select a project card to enter the existing OptiNXT workspace scoped to that company and project.
            </p>
          </div>

          <div className="flex items-center gap-3 w-full sm:w-auto">
            <div className="relative w-full sm:w-72">
              <Search className="w-4 h-4 absolute left-3 top-3 text-slate-400" />
              <Input
                placeholder="Search projects or companies..."
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                className="pl-9 h-10 bg-white border-slate-200 text-sm shadow-sm"
              />
            </div>
            <UniversalDownloadButton
              isChart={false}
              title="Authorized Projects List"
              filename="authorized-projects-list"
              getData={() => filteredProjects.map(p => ({
                'Project Name': p.name,
                'Project Code': p.code,
                'Department': p.department,
                'Status': p.status,
                'Company Name': p.companyId?.name,
                'Company Code': p.companyId?.code,
                'Created Date': p.createdAt ? new Date(p.createdAt).toISOString() : ''
              }))}
            />
          </div>
        </div>

        {roleFilterParam && (
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 border border-blue-200 text-blue-700 px-3 py-1 text-[11px] font-bold uppercase tracking-wider">
              <ShieldCheck className="w-3.5 h-3.5" />
              Showing {roleFilterLabel} projects
            </span>
          </div>
        )}

        {errorDetails && (
          <div className="p-5 rounded-2xl bg-red-50/90 border border-red-200 text-red-800 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="font-bold text-sm text-red-900">Project Service Notice</span>
                {errorDetails.code && (
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-red-200/60 text-red-800 font-semibold">
                    {errorDetails.code}
                  </span>
                )}
              </div>
              <p className="text-xs text-red-700 leading-relaxed">{errorDetails.message}</p>
              {errorDetails.requestId && (
                <p className="text-[10px] font-mono text-red-500">
                  Correlation ID: <span className="select-all font-semibold">{errorDetails.requestId}</span>
                </p>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {errorDetails.isRetryable && retryCount < MAX_RETRIES && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={handleRetry}
                  disabled={loading}
                  className="bg-white hover:bg-red-100/50 border-red-300 text-red-700 text-xs font-semibold h-8 px-3 gap-1.5"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                  Retry ({retryCount + 1}/{MAX_RETRIES})
                </Button>
              )}
              {errorDetails.status === 401 && (
                <Button
                  size="sm"
                  onClick={onLogout}
                  className="bg-red-600 hover:bg-red-700 text-white text-xs font-semibold h-8 px-3"
                >
                  Log In Again
                </Button>
              )}
            </div>
          </div>
        )}

        {loading ? (
          <div className="py-20 text-center text-sm text-slate-400 bg-white rounded-2xl border border-slate-200 shadow-sm">
            Loading your authorized projects...
          </div>
        ) : errorDetails ? null : filteredProjects.length === 0 ? (
          <div className="py-16 text-center bg-white rounded-2xl border border-dashed border-slate-300 p-8 shadow-sm max-w-md mx-auto">
            <FolderKanban className="w-12 h-12 text-slate-300 mx-auto mb-3" />
            <h3 className="text-base font-bold text-slate-800">No Projects Found</h3>
            <p className="text-xs text-slate-500 mt-1">
              You are not currently assigned to any active projects. Please contact your Super Admin to be granted project access.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {filteredProjects.map(proj => {
              const isCurrent = currentTenant?.projectId === proj._id;
              const roleLabel = proj.myProjectRole === 'company_admin' ? 'Company Admin'
                : proj.myProjectRole === 'project_admin' ? 'Project Admin'
                : proj.myProjectRole === 'manager' ? 'Manager'
                : proj.myProjectRole === 'employee' ? 'Employee'
                : isSuperAdmin ? 'Super Admin' : 'Member';
              return (
                <Card 
                  key={proj._id}
                  className={`group relative overflow-hidden transition-all duration-200 hover:shadow-lg border-slate-200 bg-white flex flex-col justify-between ${
                    isCurrent ? 'ring-2 ring-blue-600 border-transparent shadow-md' : ''
                  }`}
                >
                  <div className="h-2 w-full bg-gradient-to-r from-blue-600 to-indigo-600" />
                  
                  <CardHeader className="pb-3 pt-5">
                    <div className="flex items-center justify-between mb-2">
                      <div className="flex items-center gap-1.5">
                        <Building2 className="w-3.5 h-3.5 text-blue-600" />
                        <span className="text-xs font-semibold text-slate-600">
                          {proj.companyId?.name || 'Company'}
                        </span>
                      </div>
                      <span className="font-mono text-[10px] uppercase border border-slate-200 bg-slate-50 text-slate-600 px-1.5 py-0.5 rounded font-medium">
                        {proj.code}
                      </span>
                    </div>

                    <CardTitle className="text-lg font-bold text-slate-900 group-hover:text-blue-600 transition-colors">
                      {proj.name}
                    </CardTitle>
                    {proj.department && (
                      <CardDescription className="text-xs text-slate-500 flex items-center gap-1.5 mt-1">
                        <span>Department:</span>
                        <strong className="text-slate-700">{proj.department}</strong>
                      </CardDescription>
                    )}
                  </CardHeader>

                  <CardContent className="space-y-3">
                    {proj.description ? (
                      <p className="text-xs text-slate-600 line-clamp-2">
                        {proj.description}
                      </p>
                    ) : null}

                    <div className="flex items-center gap-4 text-[11px] text-slate-400 pt-2 border-t border-slate-100">
                      <span className="flex items-center gap-1">
                        <Clock className="w-3 h-3 text-slate-400" />
                        Active Workspace
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 border border-blue-200 text-blue-700 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider">
                        <ShieldCheck className="w-3 h-3" />
                        {roleLabel}
                      </span>
                    </div>
                  </CardContent>

                  <CardFooter className="pt-2 pb-5 border-t border-slate-100 bg-slate-50/50">
                    <Button
                      onClick={() => handleSelectProject(proj)}
                      className="w-full bg-[#165BAA] hover:bg-[#124a8a] text-white text-xs h-10 gap-2 font-semibold shadow-sm transition-transform active:scale-[0.99]"
                    >
                      <span>Open OptiNXT Workspace</span>
                      <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-1 transition-transform" />
                    </Button>
                  </CardFooter>
                </Card>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
