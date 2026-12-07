import { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { loadTenantContext } from '../lib/authStorage';

interface ProtectedRouteProps {
  children: ReactNode;
  user: any;
  allowedRole?: string;
  allowedRoles?: string[];
}

export default function ProtectedRoute({ children, user, allowedRole, allowedRoles }: ProtectedRouteProps) {
  const location = useLocation();

  if (!user) {
    // Redirect to login if not authenticated
    return <Navigate to="/auth/login" state={{ from: location }} replace />;
  }

  if (user.mustChangePassword && location.pathname !== '/auth/change-password') {
    return <Navigate to="/auth/change-password" replace />;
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
