import { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';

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
  const hasSingleRoleAccess = allowedRole ? (user.role === allowedRole || isProjectAdminAllowed) : true;
  const hasMultiRoleAccess = allowedRoles && allowedRoles.length > 0
    ? (allowedRoles.includes(user.role) || isProjectAdminAllowed)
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
