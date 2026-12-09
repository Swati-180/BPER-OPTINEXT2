/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useEffect, type FormEvent, lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate, Link, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { motion, AnimatePresence } from 'motion/react';
import { AlertCircle, Eye, EyeOff, Loader2 } from 'lucide-react';

// Layouts & Components
import EmployeeLayout from './layouts/EmployeeLayout';
import ManagerLayout from './layouts/ManagerLayout';
import ProtectedRoute from './components/ProtectedRoute';
import AdminOnboardingGate from './components/AdminOnboardingGate';
import PortalSelectionPage from './pages/PortalSelection';
import InviteSignupPage from './pages/InviteSignup';
import { TablePageSkeleton } from './components/PortalSkeletons';

// Primary Core Pages (eager loaded for instant first paint)
import EmployeeDashboard from './pages/employee/Dashboard';
import ManagerDashboard from './pages/manager/Dashboard';
import ManagerForms from './pages/manager/Forms';

// Secondary / Heavy Pages (lazy loaded with route-level code splitting)
const EmployeeProfile = lazy(() => import('./pages/employee/Profile'));
const BPERForm = lazy(() => import('./pages/employee/BPERForm'));
const FormStatus = lazy(() => import('./pages/employee/FormStatus'));
const MyActivityRequests = lazy(() => import('./pages/employee/MyActivityRequests'));

const ManagerUsers = lazy(() => import('./pages/manager/Users'));
const ManagerWDTAnalytics = lazy(() => import('./pages/manager/WDTAnalytics'));
const ManagerSixBySixAnalysis = lazy(() => import('./pages/manager/SixBySixAnalysis'));
const DeepAnalysis = lazy(() => import('./pages/manager/DeepAnalysis'));
const ProcessOperationsHub = lazy(() => import('./pages/manager/ProcessOperationsHub'));
const ProcessSelectionEditPage = lazy(() => import('./pages/admin/ProcessSelectionEditPage'));
const SuperManagerInvitesPage = lazy(() => import('./pages/admin/SuperManagerInvitesPage'));
const PersonalProfile = lazy(() => import('./pages/manager/PersonalProfile'));
const APIDebug = lazy(() => import('./pages/manager/APIDebug'));
const EmployeeInvites = lazy(() => import('./pages/manager/EmployeeInvites'));
const ManagerInvites = lazy(() => import('./pages/manager/ManagerInvites'));
const ProcessReview = lazy(() => import('./pages/manager/ProcessReview'));
const InviteRegistration = lazy(() => import('./pages/InviteRegistration'));
const CalculationCenter = lazy(() => import('./pages/manager/CalculationCenter'));
const WorkforceCapacityPlanning = lazy(() => import('./pages/manager/WorkforceCapacityPlanning'));
const OrganizationAssumptions = lazy(() => import('./pages/manager/OrganizationAssumptions'));
const UtilizationAnalysis = lazy(() => import('./pages/manager/UtilizationAnalysis'));
const SuperAdminDashboard = lazy(() => import('./pages/superadmin/SuperAdminDashboard'));
const ProjectSelectionHub = lazy(() => import('./pages/admin/ProjectSelectionHub'));

import Unauthorized from './pages/Unauthorized';
import { clearActiveUnderReviewReferenceId } from './pages/employee/bperSubmissionStorage';
import { clearAuthUser, getNormalizedTenantRole, loadAuthUser, loadTenantContext, saveAuthUser, type AppAuthUser, type PortalRole } from './lib/authStorage';
import { API_ENDPOINTS } from './lib/config';

const LOGIN_SESSION_KEY = 'bper.session.loginAt';

function Logo() {
  return (
    <div className="flex flex-col items-center mb-4 md:mb-6">
      <img
        src="https://quintesglobal.com/wp-content/uploads/2021/11/logo-quintesglobal-1.png"
        alt="QG Tools"
        className="block h-14 md:h-16 w-auto object-contain"
      />
    </div>
  );
}

interface FormErrors {
  email?: string;
  password?: string;
}


function LoginPage({ onLogin }: { onLogin: (user: AppAuthUser) => void }) {
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<FormErrors>({});
  const [generalError, setGeneralError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  const validate = (): boolean => {
    const newErrors: FormErrors = {};
    if (!email) {
      newErrors.email = 'Work email is required';
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      newErrors.email = 'Please enter a valid work email address';
    }
    if (!password) {
      newErrors.password = 'Password is required';
    } else if (password.length < 8) {
      newErrors.password = 'Password must be at least 8 characters long';
    }
    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setGeneralError(null);
    if (!validate()) return;
    setIsLoading(true);

    try {
      const response = await fetch(`${API_ENDPOINTS.AUTH}/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });

      const contentType = response.headers.get('content-type') || '';
      const data = contentType.includes('application/json')
        ? await response.json().catch(() => null)
        : null;

      if (!response.ok) {
        throw new Error(data?.message || 'Login failed');
      }

      const nextUser: AppAuthUser = {
        name: data.user.name,
        email: data.user.email,
        role: data.user.role as PortalRole,
        mustChangePassword: Boolean(data.mustChangePassword || data.user?.mustChangePassword),
        isProjectAdmin: Boolean(data.user.isProjectAdmin),
        projectAdminProjectIds: Array.isArray(data.user.projectAdminProjectIds) ? data.user.projectAdminProjectIds : [],
        hasManagerMembership: Boolean(data.user.hasManagerMembership),
        organization: data.user.organization || '',
        source: 'normal',
      };

      if (typeof window !== 'undefined') {
        window.sessionStorage.setItem(LOGIN_SESSION_KEY, new Date().toISOString());
        window.localStorage.setItem('bper.auth.token', data.token);
      }

      saveAuthUser(nextUser);

      onLogin(nextUser);
      if (nextUser.mustChangePassword) {
        navigate('/auth/change-password', { replace: true });
      } else if (nextUser.role === 'super_admin') {
        navigate('/super-admin', { replace: true });
      } else if (nextUser.role === 'admin') {
        navigate('/admin/projects', { replace: true });
      } else if (nextUser.role === 'manager' || nextUser.hasManagerMembership) {
        navigate('/choose-portal', { replace: true });
      } else if (nextUser.isProjectAdmin) {
        navigate('/choose-portal', { replace: true });
      } else {
        navigate('/employee-portal', { replace: true });
      }
    } catch (err: any) {
      setGeneralError(err.message || 'Invalid credentials. Please check your email and password.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="h-screen w-full flex flex-col items-center justify-center bg-[#165BAA]/5 p-4 overflow-hidden">
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.4, ease: "easeOut" }}
        className="w-full max-w-105 flex flex-col items-center"
      >
        <Logo />
        <Card className="w-full border-none shadow-xl bg-card rounded-xl overflow-hidden">
          <CardHeader className="space-y-1 pb-4 pt-6 px-8">
            <div className="text-[11px] font-bold text-[#165BAA] uppercase tracking-wider mb-1">
              BPER Platform
            </div>
            <CardTitle className="text-3xl font-bold text-[#1A1A1A]">Sign In</CardTitle>
            <CardDescription className="text-sm text-[#666666]">
              Institutional access to BPER to start your session.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 px-8 pb-6">
            <AnimatePresence mode="wait">
              {generalError && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                >
                  <Alert variant="destructive" className="py-2 px-3 border-none bg-destructive/10 text-destructive">
                    <AlertCircle className="h-4 w-4" />
                    <AlertDescription className="text-xs ml-2">
                      {generalError}
                    </AlertDescription>
                  </Alert>
                </motion.div>
              )}
            </AnimatePresence>
            <form onSubmit={handleLogin} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="email" className="text-[11px] font-bold uppercase tracking-wider text-[#666666]">
                  Work Email
                </Label>
                <Input
                  id="email"
                  type="email"
                  placeholder="name@company.com"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (errors.email) setErrors(prev => ({ ...prev, email: undefined }));
                  }}
                  className={`h-11 bg-[#F8FAFC] border-[#E2E8F0] focus:ring-[#165BAA]/20 transition-colors ${errors.email ? 'border-destructive ring-destructive/20' : ''}`}
                />
                {errors.email && (
                  <p className="text-[10px] text-destructive font-medium flex items-center gap-1">
                    <AlertCircle className="h-3 w-3" /> {errors.email}
                  </p>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="password" title="Password" className="text-[11px] font-bold uppercase tracking-wider text-[#666666]">
                  Password
                </Label>
                <div className="relative">
                  <Input
                    id="password"
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (errors.password) setErrors(prev => ({ ...prev, password: undefined }));
                    }}
                    className={`h-11 bg-[#F8FAFC] border-[#E2E8F0] pr-10 focus:ring-[#165BAA]/20 transition-colors ${errors.password ? 'border-destructive ring-destructive/20' : ''}`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                {errors.password && (
                  <p className="text-[10px] text-destructive font-medium flex items-center gap-1">
                    <AlertCircle className="h-3 w-3" /> {errors.password}
                  </p>
                )}
              </div>
              <Button
                type="submit"
                disabled={isLoading}
                className="w-full h-12 text-base font-bold bg-[#165BAA] hover:bg-[#124a8a] shadow-lg transition-all duration-200 active:scale-[0.98] rounded-lg"
              >
                {isLoading ? (
                  <span className="inline-flex items-center gap-2">
                    <Loader2 className="h-4 w-4 auth-spinner" />
                    Authenticating
                  </span>
                ) : (
                  'Sign In'
                )}
              </Button>
            </form>
          </CardContent>
        </Card>
      </motion.div>
    </div>
  );
}


function ForceChangePasswordPage({ user, onLogin, onLogout }: { user: AppAuthUser | null; onLogin: (u: AppAuthUser) => void; onLogout: () => void }) {
  const navigate = useNavigate();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (!user) {
    return <Navigate to="/auth/login" replace />;
  }

  if (!user.mustChangePassword) {
    if (user.role === 'super_admin') return <Navigate to="/super-admin" replace />;
    if (user.role === 'admin' || user.isProjectAdmin) return <Navigate to="/admin/projects" replace />;
    if (user.role === 'manager' || user.hasManagerMembership) return <Navigate to="/choose-portal" replace />;
    return <Navigate to="/employee-portal" replace />;
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (!currentPassword) {
      setError('Please enter your temporary password.');
      return;
    }
    if (newPassword.length < 8) {
      setError('New password must be at least 8 characters long.');
      return;
    }
    if (newPassword === currentPassword) {
      setError('New password must be different from your temporary password.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const token = typeof window !== 'undefined' ? window.localStorage.getItem('bper.auth.token') : null;
      const res = await fetch(`${API_ENDPOINTS.AUTH}/me/change-password`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify({ currentPassword, newPassword })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.message || 'Failed to update password.');
      }

      if (data?.token && typeof window !== 'undefined') {
        window.localStorage.setItem('bper.auth.token', data.token);
      }

      const updatedUser: AppAuthUser = {
        ...user,
        name: data?.user?.name || user.name,
        email: data?.user?.email || user.email,
        role: (data?.user?.role || user.role) as PortalRole,
        mustChangePassword: false,
        isProjectAdmin: Boolean(data?.user?.isProjectAdmin ?? user.isProjectAdmin),
        hasManagerMembership: Boolean(data?.user?.hasManagerMembership ?? user.hasManagerMembership),
        projectAdminProjectIds: Array.isArray(data?.user?.projectAdminProjectIds)
          ? data.user.projectAdminProjectIds
          : (user.projectAdminProjectIds || [])
      };

      saveAuthUser(updatedUser);
      onLogin(updatedUser);

      if (updatedUser.role === 'super_admin') {
        navigate('/super-admin', { replace: true });
      } else if (updatedUser.role === 'admin') {
        navigate('/admin/projects', { replace: true });
      } else if (updatedUser.role === 'manager' || updatedUser.isProjectAdmin || updatedUser.hasManagerMembership) {
        navigate('/choose-portal', { replace: true });
      } else {
        navigate('/employee-portal', { replace: true });
      }
    } catch (err: any) {
      setError(err.message || 'Unable to change password.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen w-full flex flex-col items-center justify-center bg-[#165BAA]/5 p-4">
      <Card className="w-full max-w-md border-none shadow-xl bg-card rounded-xl overflow-hidden">
        <CardHeader className="space-y-1 pb-4 pt-6 px-7">
          <div className="text-[11px] font-bold text-amber-700 uppercase tracking-wider">
            Security Requirement
          </div>
          <CardTitle className="text-2xl font-bold text-[#1A1A1A]">Set Your Permanent Password</CardTitle>
          <CardDescription className="text-xs text-[#666666]">
            Your account ({user.email}) was created with a one-time temporary password. You must set your own permanent password before accessing any workspaces.
          </CardDescription>
        </CardHeader>
        <CardContent className="px-7 pb-7">
          {error && (
            <Alert variant="destructive" className="mb-4 py-2 px-3 border-none bg-destructive/10 text-destructive">
              <AlertCircle className="h-4 w-4" />
              <AlertDescription className="text-xs ml-2">{error}</AlertDescription>
            </Alert>
          )}
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1">
              <Label className="text-[11px] font-bold uppercase text-[#666666]">Temporary Password</Label>
              <div className="relative">
                <Input
                  type={showPass ? 'text' : 'password'}
                  value={currentPassword}
                  onChange={e => setCurrentPassword(e.target.value)}
                  placeholder="Enter temporary password"
                  required
                />
              </div>
            </div>
            <div className="space-y-1">
              <Label className="text-[11px] font-bold uppercase text-[#666666]">New Password (8+ chars)</Label>
              <div className="relative">
                <Input
                  type={showPass ? 'text' : 'password'}
                  value={newPassword}
                  onChange={e => setNewPassword(e.target.value)}
                  placeholder="Choose a strong new password"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPass(!showPass)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  {showPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
            <div className="space-y-1">
              <Label className="text-[11px] font-bold uppercase text-[#666666]">Confirm New Password</Label>
              <Input
                type={showPass ? 'text' : 'password'}
                value={confirmPassword}
                onChange={e => setConfirmPassword(e.target.value)}
                placeholder="Re-enter new password"
                required
              />
            </div>
            <div className="flex items-center justify-between gap-2 pt-2">
              <Button type="button" variant="outline" onClick={onLogout} className="text-xs h-10">
                Sign Out
              </Button>
              <Button type="submit" disabled={submitting} className="flex-1 h-10 bg-[#165BAA] hover:bg-[#124a8a] text-white text-xs font-bold">
                {submitting ? 'Updating Password...' : 'Save Password & Continue'}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}

function ManagerChoosePortalRoute({ user }: { user: AppAuthUser | null }) {
  if (!user) {
    return <Navigate to="/auth/login" replace />;
  }

  if (user.mustChangePassword) {
    return <Navigate to="/auth/change-password" replace />;
  }

  const role = String(user.role || '').toLowerCase();

  if (role === 'super_admin') {
    return <Navigate to="/super-admin" replace />;
  }

  if (role === 'admin') {
    return <Navigate to="/admin/projects" replace />;
  }

  if (role === 'employee' && !user.isProjectAdmin && !user.hasManagerMembership) {
    return <Navigate to="/employee-portal" replace />;
  }

  return <PortalSelectionPage />;
}

function ManagerHomeRedirect() {
  const target = loadTenantContext()?.isSuperManager
    ? '/manager/process-review'
    : '/manager/forms';
  return <Navigate to={target} replace />;
}

export default function App() {
  const [user, setUser] = useState<AppAuthUser | null>(() => loadAuthUser());

  useEffect(() => {
    const handleAuthCleared = () => {
      setUser(null);
    };
    const handlePasswordChangeRequired = () => {
      setUser((prev) => {
        if (!prev || prev.mustChangePassword) return prev;
        const next = { ...prev, mustChangePassword: true };
        saveAuthUser(next);
        return next;
      });
    };
    window.addEventListener('bper:auth-cleared', handleAuthCleared);
    window.addEventListener('bper:password-change-required', handlePasswordChangeRequired);
    return () => {
      window.removeEventListener('bper:auth-cleared', handleAuthCleared);
      window.removeEventListener('bper:password-change-required', handlePasswordChangeRequired);
    };
  }, []);

  const handleLogin = (userData: AppAuthUser) => {
    if (typeof window !== 'undefined') {
      window.sessionStorage.setItem(LOGIN_SESSION_KEY, new Date().toISOString());
    }
    if (userData.role === 'employee') {
      clearActiveUnderReviewReferenceId();
    }
    saveAuthUser(userData);
    setUser(userData);
  };

  const handleLogout = () => {
    clearAuthUser();
    if (typeof window !== 'undefined') {
      window.sessionStorage.removeItem(LOGIN_SESSION_KEY);
    }
    setUser(null);
  };

  return (
    <BrowserRouter>
      <Routes>
        {/* Public Routes */}
        <Route
          path="/"
          element={<Navigate to="/auth/login" replace />}
        />
        <Route
          path="/auth/login"
          element={<LoginPage onLogin={handleLogin} />}
        />
        <Route path="/auth/signup" element={<InviteSignupPage onLogin={handleLogin} />} />
        <Route path="/auth/change-password" element={<ForceChangePasswordPage user={user} onLogin={handleLogin} onLogout={handleLogout} />} />
        <Route path="/register/invite/:token" element={<InviteRegistration />} />
        <Route path="/register/:token" element={<InviteRegistration />} />
        <Route path="/choose-portal" element={<ManagerChoosePortalRoute user={user} />} />

        {/* Super Admin Route */}
        <Route
          path="/super-admin/*"
          element={
            <ProtectedRoute user={user} allowedRoles={["super_admin"]}>
              <Suspense fallback={<TablePageSkeleton rows={7} />}>
                <SuperAdminDashboard onLogout={handleLogout} />
              </Suspense>
            </ProtectedRoute>
          }
        />

        {/* Project Selection Hub — Company Admin / Project Admin / Manager (incl. Super Manager, whose global role is manager). Super Admin has no operational/employee access. */}
        <Route
          path="/admin/projects"
          element={
            <ProtectedRoute user={user} allowedRoles={["admin", "project_admin", "manager", "employee"]}>
              <Suspense fallback={<TablePageSkeleton rows={7} />}>
                <ProjectSelectionHub user={user} onLogout={handleLogout} />
              </Suspense>
            </ProtectedRoute>
          }
        />

        <Route
          path="/employee-portal"
          element={
            user ? (
              user.role === 'super_admin'
                ? <Navigate to="/super-admin" replace />
                : <Navigate to="/employee/dashboard" replace />
            ) : (
              <Navigate to="/auth/login" replace />
            )
          }
        />
        <Route
          path="/manager-portal"
          element={
            user ? (
              user.role === 'manager' || user.hasManagerMembership
                ? <ManagerHomeRedirect />
                : user.role === 'admin'
                  ? <Navigate to="/admin/projects" replace />
                  : user.role === 'super_admin'
                    ? <Navigate to="/super-admin" replace />
                    : <Navigate to="/employee-portal" replace />
            ) : (
              <Navigate to="/auth/login" replace />
            )
          }
        />
        <Route
          path="/admin-portal"
          element={
            user ? (
              (user.role === 'admin' || user.isProjectAdmin)
                ? <Navigate to="/admin/projects" replace />
                : user.role === 'super_admin'
                  ? <Navigate to="/super-admin" replace />
                  : <Navigate to={user.role === 'manager' || user.hasManagerMembership ? '/manager-portal' : '/employee-portal'} replace />
            ) : (
              <Navigate to="/auth/login" replace />
            )
          }
        />
        <Route path="/unauthorized" element={<Unauthorized />} />

        {/* Employee Routes */}
        <Route
          path="/employee/*"
          element={
            <div key={user?.id || user?.employeeId || 'anon'} className="contents">
              <ProtectedRoute user={user} allowedRoles={["employee", "manager", "admin"]}>
                <EmployeeLayout user={user} onLogout={handleLogout}>
                  <Suspense fallback={<TablePageSkeleton rows={7} />}>
                    <Routes>
                      <Route path="dashboard" element={<EmployeeDashboard />} />
                      <Route path="profile" element={<EmployeeProfile />} />
                      <Route path="form" element={<BPERForm />} />
                      <Route path="form/:refId" element={<BPERForm />} />
                      <Route path="status" element={<FormStatus />} />
                      <Route path="activity-requests" element={<MyActivityRequests />} />
                      <Route path="*" element={<Navigate to="/employee/dashboard" replace />} />
                    </Routes>
                  </Suspense>
                </EmployeeLayout>
              </ProtectedRoute>
            </div>
          }
        />

        {/* Manager Routes */}
        <Route
          path="/manager/*"
          element={
            <ProtectedRoute user={user} allowedRoles={["manager"]}>
              <ManagerLayout user={user} onLogout={handleLogout}>
                <Suspense fallback={<TablePageSkeleton rows={7} />}>
                  <Routes>
                    <Route path="users" element={<ManagerUsers />} />
                    <Route path="forms" element={<ManagerForms />} />
                    <Route path="employee-invites" element={<EmployeeInvites />} />
                    <Route path="process-review" element={<ProcessReview />} />
                    <Route path="dashboard" element={<ManagerHomeRedirect />} />
                    <Route path="*" element={<ManagerHomeRedirect />} />
                  </Routes>
                </Suspense>
              </ManagerLayout>
            </ProtectedRoute>
          }
        />

        {/* Admin, Project Admin & Super Admin Read-Only Workspace Routes */}
        <Route
          path="/admin/*"
          element={
            <ProtectedRoute user={user} allowedRoles={["admin", "project_admin", "super_admin"]}>
              <AdminOnboardingGate user={user}>
                <ManagerLayout user={user} onLogout={handleLogout}>
                  <Suspense fallback={<TablePageSkeleton rows={7} />}>
                    <Routes>
                      <Route path="dashboard" element={<ManagerDashboard />} />
                      <Route path="all-records" element={<ManagerForms />} />
                      <Route path="users" element={user?.role === 'super_admin' ? <Navigate to="/admin/dashboard" replace /> : <ManagerUsers />} />
                      <Route path="forms" element={<ManagerForms />} />
                      <Route path="wdt-analytics" element={<ManagerWDTAnalytics />} />
                      <Route path="workforce-capacity" element={<WorkforceCapacityPlanning />} />
                      <Route path="6x6-analysis" element={<ManagerSixBySixAnalysis />} />
                      <Route path="deep-analysis" element={<DeepAnalysis />} />
                      <Route path="process-operations" element={<ProcessOperationsHub />} />
                      <Route path="process-operations/edit" element={<ProcessSelectionEditPage />} />
                      <Route path="activity-requests" element={<Navigate to="/admin/process-operations?tab=requests" replace />} />
                      <Route path="process-management" element={<Navigate to="/admin/process-operations?tab=process" replace />} />
                      <Route path="taxonomy" element={<Navigate to="/admin/process-operations?tab=taxonomy" replace />} />
                      <Route path="audit-logs" element={<Navigate to="/admin/process-operations?tab=audit" replace />} />
                      <Route path="api-debug" element={<APIDebug />} />
                      <Route path="my-profile" element={user?.role === 'super_admin' ? <Navigate to="/admin/dashboard" replace /> : <PersonalProfile />} />
                      <Route path="employee-invites" element={user?.role === 'super_admin' ? <Navigate to="/admin/dashboard" replace /> : <EmployeeInvites />} />
                      <Route path="manager-invites" element={
                        user?.role === 'super_admin' || (user?.role !== 'admin' && !user?.isProjectAdmin && getNormalizedTenantRole() !== 'company_admin' && getNormalizedTenantRole() !== 'project_admin')
                          ? <Navigate to="/admin/dashboard" replace />
                          : <ManagerInvites />
                      } />
                      <Route path="super-manager-invites" element={
                        user?.role === 'super_admin' || (user?.role !== 'admin' && !user?.isProjectAdmin && getNormalizedTenantRole() !== 'company_admin' && getNormalizedTenantRole() !== 'project_admin')
                          ? <Navigate to="/admin/dashboard" replace />
                          : <SuperManagerInvitesPage />
                      } />
                      <Route path="fitment-scorer" element={<DeepAnalysis />} />
                      <Route path="process-analytics" element={<ProcessOperationsHub />} />
                      <Route path="employee-360" element={<PersonalProfile />} />
                      <Route path="calculation-center" element={<CalculationCenter />} />
                      <Route path="utilization-analysis" element={<UtilizationAnalysis />} />
                      <Route path="assumptions" element={<OrganizationAssumptions />} />
                      <Route path="*" element={<Navigate to="/admin/dashboard" replace />} />
                    </Routes>
                  </Suspense>
                </ManagerLayout>
              </AdminOnboardingGate>
            </ProtectedRoute>
          }
        />

        {/* Fallback */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}


