import { ReactNode, useEffect, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { loadTenantContext } from '../lib/authStorage';
import { apiGetJson } from '../lib/api';
import { TablePageSkeleton } from './PortalSkeletons';
import NoMembershipAccess from './NoMembershipAccess';

interface ProtectedRouteProps {
  children: ReactNode;
  user: any;
  allowedRole?: string;
  allowedRoles?: string[];
}

type MembershipCheck = 'checking' | 'allowed' | 'denied';

export default function ProtectedRoute({ children, user, allowedRole, allowedRoles }: ProtectedRouteProps) {
  const location = useLocation();
  const isSuperAdmin = String(user?.role || '').toLowerCase() === 'super_admin';
  const needsMembershipCheck = Boolean(user && !user.mustChangePassword && !isSuperAdmin);
  const [membershipCheck, setMembershipCheck] = useState<MembershipCheck>(
    needsMembershipCheck ? 'checking' : 'allowed'
  );

  useEffect(() => {
    if (!needsMembershipCheck) {
      setMembershipCheck('allowed');
      return;
    }
    let cancelled = false;
    setMembershipCheck('checking');
    apiGetJson<any>('/projects/my')
      .then(data => {
        if (!cancelled) {
          const projects = Array.isArray(data?.projects) ? data.projects : [];
          setMembershipCheck(projects.length > 0 ? 'allowed' : 'denied');
        }
      })
      .catch(() => {
        // Fail open: a projects-service outage must not lock everyone out.
        if (!cancelled) setMembershipCheck('allowed');
      });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?._id, user?.id, user?.email, needsMembershipCheck]);

  if (!user) {
    // Redirect to login if not authenticated
    return <Navigate to="/auth/login" state={{ from: location }} replace />;
  }

  if (user.mustChangePassword && location.pathname !== '/auth/change-password') {
    return <Navigate to="/auth/change-password" replace />;
  }

  if (membershipCheck === 'checking') {
    return <TablePageSkeleton rows={7} />;
  }

  if (membershipCheck === 'denied') {
    return <NoMembershipAccess />;
  }

  const isProjectAdminAllowed = Boolean(
    user?.isProjectAdmin &&
    ((allowedRole === 'project_admin') || (allowedRoles && allowedRoles.includes('project_admin')))
  );
  // Active tenant role (per-company/project membership) can differ from the
  // user's global role — e.g. a global employee who is manager/PA elsewhere.
  const tenantRole = String(loadTenantContext()?.role || '').toLowerCase() || null;
  const isTenantRoleAllowed = (role?: string) => Boolean(tenantRole && role && role.toLowerCase() === tenantRole);
  const hasSingleRoleAccess = allowedRole ? (user.role === allowedRole || isProjectAdminAllowed || isTenantRoleAllowed(allowedRole)) : true;
  const hasMultiRoleAccess = allowedRoles && allowedRoles.length > 0
    ? (allowedRoles.includes(user.role) || isProjectAdminAllowed || allowedRoles.some(r => isTenantRoleAllowed(r)))
    : true;

  if (!hasSingleRoleAccess || !hasMultiRoleAccess) {
    if (String(user.role || '').toLowerCase() === 'super_admin') {
      return <Navigate to="/super-admin" replace />;
    }
    // Redirect to unauthorized if role doesn't match
    return <Navigate to="/unauthorized" replace />;
  }

  return <>{children}</>;
}
