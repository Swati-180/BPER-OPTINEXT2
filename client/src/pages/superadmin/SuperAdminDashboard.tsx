import React, { useState, useEffect, useRef } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  Building2,
  FolderKanban,
  Users,
  Plus,
  Search,
  CheckCircle2,
  XCircle,
  AlertCircle,
  AlertTriangle,
  ShieldCheck,
  LogOut,
  RefreshCw,
  ExternalLink,
  ChevronRight,
  Briefcase,
  Layers,
  ArrowUpRight,
  UserCheck,
  TrendingUp,
  Sliders,
  Filter,
  Check,
  X,
  Bell,
  HelpCircle,
  MoreVertical,
  Activity,
  Settings,
  LayoutDashboard,
  Shield,
  FileText,
  Clock,
  Sparkles,
  ChevronDown,
  ChevronLeft,
  ArrowLeft,
  Mail,
  Send,
  Copy,
  UserPlus,
  UserX,
  Lock,
  Trash2,
  Eye,
  Edit2,
  Link2,
  Upload,
  Download
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useNavigate } from 'react-router-dom';
import { saveTenantContext } from '../../lib/authStorage';
import { apiFetch, exportToCSV } from '../../lib/api';
import { UniversalDownloadButton } from '../../components/common/UniversalDownloadButton';

interface Company {
  _id: string;
  name: string;
  code: string;
  description?: string;
  domain?: string;
  isActive: boolean;
  createdAt: string;
}

interface Project {
  _id: string;
  companyId: string | { _id: string; name: string; code: string };
  name: string;
  code: string;
  department: string;
  description?: string;
  status: 'active' | 'archived';
  createdAt: string;
}

interface CompanyAdmin {
  _id: string;
  userId: {
    _id: string;
    name: string;
    email: string;
    role: string;
    isActive?: boolean;
  };
  role: string;
  canCreateProjects: boolean;
  isActive: boolean;
  createdAt?: string;
}

interface UserRecord {
  _id: string;
  name: string;
  email: string;
  role: string;
  department?: string;
  designation?: string;
  employeeId?: string;
  isActive: boolean;
  createdAt?: string;
  companyMemberships?: Array<{
    _id: string;
    companyId: string;
    companyName: string;
    companyCode: string;
    role: string;
    canCreateProjects: boolean;
    isActive: boolean;
  }>;
  projectMemberships?: Array<{
    _id: string;
    projectId: string;
    projectName: string;
    projectCode: string;
    department?: string;
    companyId?: string;
    companyName?: string;
    role: string;
    isActive: boolean;
  }>;
  primaryCompany?: string;
  primaryProject?: string;
}

interface GovernanceStats {
  totalCompanies: number;
  activeCompanies: number;
  inactiveCompanies: number;
  totalProjects: number;
  activeProjects: number;
  totalAdmins: number;
  totalManagers: number;
  totalEmployees: number;
  totalWorkforce: number;
  projectCountsMap: Record<string, number>;
  adminCountsMap: Record<string, number>;
}

interface ActivityLogItem {
  _id: string;
  action: string;
  targetType: string;
  description: string;
  createdAt: string;
  actor?: {
    name?: string;
    email?: string;
  };
}

interface PlatformInviteItem {
  _id: string;
  name: string;
  email: string;
  role: string;
  department?: string;
  company?: { _id: string; name: string; code: string };
  project?: { _id: string; name: string; code: string };
  status: string;
  deliveryStatus: string;
  registrationStatus: string;
  expiresAt: string;
  createdAt: string;
  inviteLink?: string;
  uploadedBy?: { name?: string; email?: string };
}

interface ProjectAdminSummary {
  user: {
    _id: string;
    name: string;
    email: string;
    role: string;
    designation?: string;
    department?: string;
    isActive?: boolean;
  };
  companyMembershipId: string | null;
  canCreateProjects: boolean;
  isActive: boolean;
  accountStatus?: 'active' | 'pending_activation' | 'password_change_required';
  mustChangePassword?: boolean;
  pendingActivation?: {
    inviteId: string | null;
    deliveryStatus: string;
    errorMessage?: string;
    sentAt?: string | null;
    expiresAt?: string | null;
  } | null;
  assignedProjects: Array<{
    _id: string;
    name: string;
    code: string;
    department?: string;
    status?: string;
  }>;
  assignedProjectIds: string[];
  createdAt?: string | null;
}

interface CandidateUser {
  _id: string;
  name: string;
  email: string;
  role: string;
  designation?: string;
  department?: string;
  isActive?: boolean;
}

// Simple project-code derivation: first 3 letters of each alphabetic token
// (numeric tokens kept whole), joined with underscores. E.g.
// "Finance Operations 2026" -> "FIN_OPS_2026".
function deriveProjectCode(name: string): string {
  const tokens = String(name || '').toUpperCase().match(/[A-Z0-9]+/g) || [];
  const parts = tokens.map(t => (/^\d+$/.test(t) ? t : t.slice(0, 3))).filter(Boolean);
  return parts.join('_').slice(0, 30).replace(/_+$/, '') || 'PROJECT';
}

function uniquifyProjectCode(base: string, existingCodes: Set<string>): string {
  if (!existingCodes.has(base)) return base;
  let suffix = 2;
  let candidate = `${base}_${suffix}`;
  while (existingCodes.has(candidate)) {
    suffix += 1;
    candidate = `${base}_${suffix}`;
  }
  return candidate;
}

export default function SuperAdminDashboard({ onLogout }: { onLogout: () => void }) {
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState<'overview' | 'companies' | 'company-details' | 'projects' | 'project-inspection' | 'access-invitations' | 'admins' | 'access' | 'invitations' | 'logs' | 'settings'>('overview');
  const [accessSubTab, setAccessSubTab] = useState<'users' | 'admins' | 'invitations'>('users');
  const [inspectedProjectData, setInspectedProjectData] = useState<any>(null);
  const [loadingInspection, setLoadingInspection] = useState(false);
  const [inspectionReturnTab, setInspectionReturnTab] = useState<'projects' | 'company-details'>('projects');

  // Dedicated Company Details View state
  const [detailedCompany, setDetailedCompany] = useState<Company | null>(null);
  const [companyDetailsTab, setCompanyDetailsTab] = useState<'overview' | 'projects' | 'admins' | 'project-admins' | 'users' | 'invitations' | 'settings'>('overview');

  const [companies, setCompanies] = useState<Company[]>([]);
  const [selectedCompany, setSelectedCompany] = useState<Company | null>(null);
  const [companyProjects, setCompanyProjects] = useState<Project[]>([]);
  const [companyAdmins, setCompanyAdmins] = useState<CompanyAdmin[]>([]);
  const [companyProjectAdmins, setCompanyProjectAdmins] = useState<ProjectAdminSummary[]>([]);
  const [projectAdminCandidates, setProjectAdminCandidates] = useState<CandidateUser[]>([]);
  const [loadingProjectAdmins, setLoadingProjectAdmins] = useState(false);
  const [allCompanyAdmins, setAllCompanyAdmins] = useState<Array<{ company: Company; admins: CompanyAdmin[] }>>([]);
  const [allCompanyProjects, setAllCompanyProjects] = useState<Array<{ company: Company; projects: Project[] }>>([]);
  const [stats, setStats] = useState<GovernanceStats | null>(null);
  const [activityLogs, setActivityLogs] = useState<ActivityLogItem[]>([]);
  const [platformInvites, setPlatformInvites] = useState<PlatformInviteItem[]>([]);

  // Users state
  const [usersList, setUsersList] = useState<UserRecord[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [userSearchQuery, setUserSearchQuery] = useState('');
  const [userCompanyFilter, setUserCompanyFilter] = useState('all');
  const [userRoleFilter, setUserRoleFilter] = useState('all');
  const [userStatusFilter, setUserStatusFilter] = useState('all');
  const [userPage, setUserPage] = useState(1);
  const [selectedUserForDetails, setSelectedUserForDetails] = useState<UserRecord | null>(null);

  // Companies Search & Pagination
  const [companySearchQuery, setCompanySearchQuery] = useState('');
  const [includeArchived, setIncludeArchived] = useState(false);
  const [companyPage, setCompanyPage] = useState(1);
  const reduceMotion = useReducedMotion() ?? false;

  // Company Admins Search & Pagination
  const [showRevokedPas, setShowRevokedPas] = useState(false);
  const [adminSearchQuery, setAdminSearchQuery] = useState('');
  const [adminPage, setAdminPage] = useState(1);

  // Invitations Search & Pagination
  const [inviteSearchQuery, setInviteSearchQuery] = useState('');
  const [inviteStatusFilter, setInviteStatusFilter] = useState('all');
  const [invitePage, setInvitePage] = useState(1);
  const [inviteCompanyFilter, setInviteCompanyFilter] = useState('all');

  const [loading, setLoading] = useState(true);
  const [loadingProjects, setLoadingProjects] = useState(false);
  const [loadingInvites, setLoadingInvites] = useState(false);
  const [inviteExpiryDays, setInviteExpiryDays] = useState(7);
  const [inviteExpiryDraft, setInviteExpiryDraft] = useState('7');
  const [savingExpiry, setSavingExpiry] = useState(false);
  const [errorMsg, setErrorMsgState] = useState('');
  const [successMsg, setSuccessMsgState] = useState('');
  // Mutually exclusive: setting a non-empty error clears any stale success toast and vice versa.
  const setErrorMsg = (msg: string) => {
    if (msg) setSuccessMsgState('');
    setErrorMsgState(msg);
  };
  const setSuccessMsg = (msg: string) => {
    if (msg) setErrorMsgState('');
    setSuccessMsgState(msg);
  };
  const [lastUpdated, setLastUpdated] = useState<string>('');

  // Modals state
  const [showCreateCompanyModal, setShowCreateCompanyModal] = useState(false);
  const [editingCompanyId, setEditingCompanyId] = useState<string | null>(null);
  const [showCreateProjectModal, setShowCreateProjectModal] = useState(false);
  const [editingProject, setEditingProject] = useState<Project | null>(null);
  const [modalTargetCompanyId, setModalTargetCompanyId] = useState<string>('');
  const [isGlobalModalAction, setIsGlobalModalAction] = useState<boolean>(false);
  const [returnToModalAfterAction, setReturnToModalAfterAction] = useState<boolean>(false);
  const [returnToModalAfterCompany, setReturnToModalAfterCompany] = useState<'create-project' | 'assign-admin' | 'assign-pa' | 'invite-modal' | null>(null);

  // Onboarding Wizard state
  const [showOnboardingModal, setShowOnboardingModal] = useState<boolean>(false);
  const [onboardingCompany, setOnboardingCompany] = useState<Company | null>(null);
  const [onboardingStep, setOnboardingStep] = useState<number>(1);
  const [onboardingAdmin, setOnboardingAdmin] = useState({ name: '', email: '', canCreateProjects: true });
  const [onboardingProject, setOnboardingProject] = useState({ name: '', code: '', department: 'Finance & Accounting', description: '' });
  const [onboardingAdminsCreated, setOnboardingAdminsCreated] = useState<string[]>([]);
  const [onboardingProjectsCreated, setOnboardingProjectsCreated] = useState<string[]>([]);

  const [showProjectsViewModal, setShowProjectsViewModal] = useState(false);
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [generatedInviteLink, setGeneratedInviteLink] = useState<string | null>(null);
  const [inviteResultOutcome, setInviteResultOutcome] = useState<{
    deliveryStatus: string;
    errorMessage?: string;
    deliveryMethod: 'email' | 'manual' | '';
    email: string;
    role?: string;
    companyName?: string;
    projectNames?: string[];
  } | null>(null);
  const [inviteReturnToProjectsView, setInviteReturnToProjectsView] = useState(false);
  const [onboardingInvitePending, setOnboardingInvitePending] = useState(false);

  // Replace Admin Modal state
  const [showReplaceAdminModal, setShowReplaceAdminModal] = useState(false);
  const [adminToReplace, setAdminToReplace] = useState<{ company: Company; admin: CompanyAdmin } | null>(null);
  const [replaceForm, setReplaceForm] = useState({ name: '', email: '', canCreateProjects: true });

  // Project Admin Assignment / Edit Modal state
  const [showProjectAdminModal, setShowProjectAdminModal] = useState(false);
  const [projectAdminModalMode, setProjectAdminModalMode] = useState<'assign' | 'edit'>('assign');
  const [paCompanyLocked, setPaCompanyLocked] = useState(false);
  const [paAssignmentSource, setPaAssignmentSource] = useState<'existing' | 'new'>('existing');
  const [paModalCompanyId, setPaModalCompanyId] = useState<string>('');
  const [paModalProjects, setPaModalProjects] = useState<Project[]>([]);
  const [paModalCandidates, setPaModalCandidates] = useState<CandidateUser[]>([]);
  const [paModalExistingAdmins, setPaModalExistingAdmins] = useState<ProjectAdminSummary[]>([]);
  const [loadingPaModalCompany, setLoadingPaModalCompany] = useState(false);
  const [paSelectedUserId, setPaSelectedUserId] = useState('');
  const [paEmail, setPaEmail] = useState('');
  const [paName, setPaName] = useState('');
  const [paSelectedProjectIds, setPaSelectedProjectIds] = useState<string[]>([]);
  const [paCanCreateProjects, setPaCanCreateProjects] = useState(false);
  const [editingProjectAdmin, setEditingProjectAdmin] = useState<ProjectAdminSummary | null>(null);
  const [resendingActivationUserId, setResendingActivationUserId] = useState<string | null>(null);
  const [paActivationResult, setPaActivationResult] = useState<{
    userId: string;
    name: string;
    email: string;
    emailSent: boolean;
    message: string;
    activationLink?: string | null;
    expiresAt?: string | null;
  } | null>(null);
  // Create Project -> optional Project Admin assignment state
  const [createProjAssignPa, setCreateProjAssignPa] = useState(false);
  const [createProjPaSource, setCreateProjPaSource] = useState<'existing' | 'new'>('new');
  const [createProjPaUserId, setCreateProjPaUserId] = useState('');
  const [createProjPaName, setCreateProjPaName] = useState('');
  const [createProjPaEmail, setCreateProjPaEmail] = useState('');
  const [createProjPaCandidates, setCreateProjPaCandidates] = useState<CandidateUser[]>([]);

  // Invite modal company-scoped projects for Project Admin invitations
  const [inviteCompanyProjects, setInviteCompanyProjects] = useState<Project[]>([]);

  // Forms state
  const [newCompany, setNewCompany] = useState({ name: '', code: '', description: '', domain: '' });
  const [newProject, setNewProject] = useState({ name: '', code: '', department: 'Finance & Accounting', description: '' });
  const [newInvite, setNewInvite] = useState({
    name: '',
    email: '',
    role: 'company_admin',
    companyId: '',
    projectId: '',
    projectIds: [] as string[],
    department: '',
    deliveryMethod: 'email' as 'email' | 'manual' | ''
  });
  const [submitting, setSubmitting] = useState(false);
  const [copiedInviteId, setCopiedInviteId] = useState<string | null>(null);

  // Bulk invitation state (super admin, CSV upload)
  const [inviteMode, setInviteMode] = useState<'single' | 'bulk'>('single');
  const [inviteStage, setInviteStage] = useState<'role' | 'form'>('role');
  const [inviteSlideDirection, setInviteSlideDirection] = useState<'forward' | 'back'>('forward');
  const [bulkCsvText, setBulkCsvText] = useState('');
  const [bulkRows, setBulkRows] = useState<Array<{ name: string; email: string; rowNum: number }>>([]);
  const [bulkInvalidRows, setBulkInvalidRows] = useState<Array<{ rowNum: number; error: string }>>([]);
  const [bulkPreviewed, setBulkPreviewed] = useState(false);
  const [bulkResult, setBulkResult] = useState<{
    created: number;
    failed: number;
    results: Array<{ email: string; deliveryStatus: string; inviteLink?: string; errorMessage?: string }>;
    invalidRows: Array<{ rowNum: number; email?: string; error: string }>;
  } | null>(null);
  const [submittingBulk, setSubmittingBulk] = useState(false);

  const expiryLabel = `${inviteExpiryDays}-day`;

  const openInviteModal = (preset: {
    mode?: 'single' | 'bulk';
    role?: string;
    companyId?: string;
    projectIds?: string[];
    fromOnboarding?: boolean;
    startAtForm?: boolean;
  } = {}) => {
    const effectiveRole = preset.role || (preset.mode === 'bulk' ? 'project_admin' : newInvite.role);
    setInviteMode(effectiveRole === 'project_admin' ? (preset.mode || 'single') : 'single');
    setInviteStage(preset.fromOnboarding || preset.startAtForm ? 'form' : 'role');
    setInviteSlideDirection('forward');
    setGeneratedInviteLink(null);
    setInviteResultOutcome(null);
    setBulkResult(null);
    setBulkPreviewed(false);
    if (preset.fromOnboarding) setOnboardingInvitePending(true);
    setNewInvite(prev => ({
      ...prev,
      role: effectiveRole,
      companyId: preset.companyId ?? prev.companyId,
      projectIds: preset.projectIds ?? (preset.companyId && preset.companyId !== prev.companyId ? [] : prev.projectIds),
      projectId: '',
      deliveryMethod: 'email' as 'email' | 'manual' | ''
    }));
    setShowInviteModal(true);
  };

  const openCompanyAdminInviteModal = (companyId?: string, opts?: { returnToProjectsView?: boolean; startAtForm?: boolean }) => {
    if (opts?.returnToProjectsView) setShowProjectsViewModal(false);
    setInviteReturnToProjectsView(Boolean(opts?.returnToProjectsView));
    openInviteModal({
      mode: 'single',
      role: 'company_admin',
      companyId: companyId || companies[0]?._id || '',
      projectIds: [],
      startAtForm: opts?.startAtForm
    });
  };

  const goToInviteForm = () => {
    setInviteSlideDirection('forward');
    setInviteStage('form');
  };

  const goToInviteRolePicker = () => {
    setInviteSlideDirection('back');
    setInviteStage('role');
  };

  const closeInviteModal = () => {
    setShowInviteModal(false);
    setInviteStage('role');
    setInviteSlideDirection('forward');
    setGeneratedInviteLink(null);
    setInviteResultOutcome(null);
    setOnboardingInvitePending(false);
    if (inviteReturnToProjectsView) {
      setShowProjectsViewModal(true);
      setInviteReturnToProjectsView(false);
    }
  };

  const renderInviteRolePicker = () => (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label className="text-xs font-bold text-slate-700">Role to assign *</Label>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {[
            { value: 'company_admin', label: 'Company Admin', desc: 'Manage company settings, projects, and members. Invite one person at a time.', Icon: Building2 },
            { value: 'project_admin', label: 'Project Admin', desc: 'Manage assigned projects and their teams. Invite one person, or many via CSV.', Icon: ShieldCheck }
          ].map(option => {
            const selected = newInvite.role === option.value;
            return (
              <button
                key={option.value}
                type="button"
                onClick={() => {
                  setNewInvite({ ...newInvite, role: option.value, projectIds: [], projectId: '' });
                  if (option.value === 'company_admin') {
                    setInviteMode('single');
                    setBulkResult(null);
                    setBulkPreviewed(false);
                    setBulkRows([]);
                    setBulkInvalidRows([]);
                  }
                }}
                className={`p-3 rounded-xl border text-left cursor-pointer transition-all ${selected ? 'border-blue-500 bg-blue-50/70' : 'border-slate-200 hover:bg-slate-50'}`}
              >
                <span className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                  <option.Icon className="w-3.5 h-3.5 text-[#165BAA]" />
                  {option.label}
                </span>
                <span className="block text-[11px] text-slate-500 mt-0.5 leading-snug">{option.desc}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
        <Button type="button" variant="outline" onClick={closeInviteModal} className="text-xs h-9">
          Cancel
        </Button>
        <Button
          type="button"
          onClick={goToInviteForm}
          disabled={!newInvite.role}
          className="bg-[#165BAA] hover:bg-[#124a8a] text-white text-xs h-9 px-4 gap-1.5 font-semibold disabled:opacity-50"
        >
          Continue
          <ChevronRight className="w-3.5 h-3.5" />
        </Button>
      </div>
    </div>
  );

  const renderInviteScopeFields = () => (
    <div className="space-y-4">
      <div className="space-y-1">
        <Label className="text-xs font-bold text-slate-700">Assign company *</Label>
        <select
          value={newInvite.companyId || companies[0]?._id || ''}
          onChange={e => {
            const val = e.target.value;
            if (val === '__create_new__') {
              setReturnToModalAfterCompany('invite-modal');
              setShowInviteModal(false);
              setShowCreateCompanyModal(true);
              return;
            }
            setNewInvite({ ...newInvite, companyId: val, projectIds: [], projectId: '' });
          }}
          className="w-full min-h-[38px] h-10 px-3 py-2 text-xs leading-normal border border-slate-300 rounded-lg bg-white text-slate-800 font-medium focus:outline-none focus:ring-2 focus:ring-[#165BAA]"
        >
          {companies.length === 0 && <option value="">-- No companies yet --</option>}
          {companies.map(c => (
            <option key={c._id} value={c._id}>{c.name} ({c.code})</option>
          ))}
          <option value="__create_new__">+ Create new company</option>
        </select>
      </div>

      {newInvite.role === 'project_admin' && (
        <div className="space-y-1.5">
          <Label className="text-xs font-bold text-slate-700">
            Assign projects * ({newInvite.projectIds.length} selected)
          </Label>
          {inviteCompanyProjects.length === 0 ? (
            <div className="p-3 rounded-lg border border-amber-200 bg-amber-50 text-[11px] text-amber-800">
              No projects found under the selected company. Create a project first before inviting a Project Admin.
            </div>
          ) : (
            <div className="max-h-40 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100 bg-slate-50/40">
              {inviteCompanyProjects.map(proj => {
                const checked = newInvite.projectIds.includes(proj._id);
                return (
                  <label key={proj._id} className="flex items-center gap-2.5 px-3 py-2 text-xs cursor-pointer hover:bg-white">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => setNewInvite({
                        ...newInvite,
                        projectIds: checked
                          ? newInvite.projectIds.filter(id => id !== proj._id)
                          : [...newInvite.projectIds, proj._id]
                      })}
                      className="rounded border-slate-300 text-[#165BAA]"
                    />
                    <span className="font-semibold text-slate-800">{proj.name}</span>
                    <span className="text-[10px] font-mono text-slate-500">{proj.code}</span>
                  </label>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );


  const token =
    localStorage.getItem('bper.auth.token') ||
    localStorage.getItem('token') ||
    localStorage.getItem('bper_token');



  const skipInitialArchivedEffect = useRef(true);
  useEffect(() => {
    fetchInitialData();
    fetchUsersList();
    fetchPlatformInvites();
    apiFetch('/config/assumptions')
      .then(res => res.ok ? res.json() : null)
      .then(data => {
        const days = Number(data?.inviteSettings?.expiryDays);
        if (Number.isInteger(days) && days >= 1 && days <= 365) {
          setInviteExpiryDays(days);
          setInviteExpiryDraft(String(days));
        }
      })
      .catch(() => { /* Keep the 7-day default when configuration is unavailable. */ });
  }, []);

  // Toggling Show Archived only changes company/project visibility — refetch
  // just the governance data in place, not users/invites/config/details.
  useEffect(() => {
    if (skipInitialArchivedEffect.current) {
      skipInitialArchivedEffect.current = false;
      return;
    }
    fetchInitialData({ selectDetails: false });
  }, [includeArchived]);

  const fetchInitialData = async (options?: { selectDetails?: boolean }) => {
    try {
      setLoading(true);
      setErrorMsg('');
      const archivedQuery = includeArchived ? '?includeArchived=true' : '';
      const [compRes, statsRes] = await Promise.all([
        apiFetch(`/companies${archivedQuery}`),
        apiFetch('/companies/stats/overview').catch(() => null)
      ]);

      if (!compRes.ok) throw new Error('Failed to load companies.');
      const compData = await compRes.json();
      const list: Company[] = compData.companies || [];
      setCompanies(list);

      if (statsRes && statsRes.ok) {
        const statsData = await statsRes.json();
        setStats(statsData);
      }

      setLastUpdated(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));

      // Fetch company admins & projects across companies for governance tabs
      const adminGroups: Array<{ company: Company; admins: CompanyAdmin[] }> = [];
      const projectGroups: Array<{ company: Company; projects: Project[] }> = [];
      for (const comp of list) {
        try {
          const [aRes, pRes] = await Promise.all([
            apiFetch(`/companies/${comp._id}/administrators?includeInactive=true&role=company_admin${includeArchived ? '&includeArchived=true' : ''}`),
            apiFetch(`/companies/${comp._id}/projects${archivedQuery}`)
          ]);
          if (aRes.ok) {
            const aData = await aRes.json();
            adminGroups.push({ company: comp, admins: aData.administrators || [] });
          }
          if (pRes.ok) {
            const pData = await pRes.json();
            projectGroups.push({ company: comp, projects: pData.projects || [] });
          }
        } catch (e) {
          // continue
        }
      }
      setAllCompanyAdmins(adminGroups);
      setAllCompanyProjects(projectGroups);

      if (list.length > 0 && options?.selectDetails !== false) {
        const target = selectedCompany ? (list.find(c => c._id === selectedCompany._id) || list[0]) : list[0];
        selectCompany(target);
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'Error loading governance dashboard');
    } finally {
      setLoading(false);
    }
  };

  const fetchUsersList = async () => {
    try {
      setLoadingUsers(true);
      const res = await apiFetch('/auth/users?recordType=all&includeMemberships=true');
      if (res.ok) {
        const data = await res.json();
        setUsersList(data.users || []);
      }
    } catch (err: any) {
      console.error('Error fetching users list:', err);
    } finally {
      setLoadingUsers(false);
    }
  };

  const fetchPlatformInvites = async () => {
    try {
      setLoadingInvites(true);
      const res = await apiFetch('/invite/list');
      if (res.ok) {
        const data = await res.json();
        setPlatformInvites(data.invites || []);
      }
    } catch (err: any) {
      console.error('Error fetching platform invites:', err);
    } finally {
      setLoadingInvites(false);
    }
  };

  const saveInviteExpiry = async () => {
    const days = Number(inviteExpiryDraft);
    if (!Number.isInteger(days) || days < 1 || days > 365) {
      setErrorMsg('Invite expiry must be a whole number between 1 and 365 days.');
      return;
    }
    setSavingExpiry(true);
    setErrorMsg('');
    try {
      const res = await apiFetch('/config/assumptions', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ inviteSettings: { expiryDays: days } })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || 'Failed to update invite expiry.');
      setInviteExpiryDays(days);
      setSuccessMsg(`Invite links now expire after ${days} days (applies to newly created and resent links).`);
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to update invite expiry.');
    } finally {
      setSavingExpiry(false);
    }
  };

  const parseBulkCsv = (text: string) => {
    const lines = text.trim().split(/\r?\n/).filter(Boolean);
    if (lines.length === 0) return { rows: [], invalidRows: [] as Array<{ rowNum: number; error: string }> };
    const headers = lines[0].toLowerCase().split(',').map(h => h.trim().replace(/^"|"$/g, ''));
    const hasHeader = headers.some(h => h.includes('email'));
    const nameIdx = hasHeader ? Math.max(0, headers.findIndex(h => h.includes('name'))) : 0;
    const emailIdx = hasHeader ? Math.max(0, headers.findIndex(h => h.includes('email'))) : 1;
    const bodyLines = hasHeader ? lines.slice(1) : lines;
    const rows: Array<{ name: string; email: string; rowNum: number }> = [];
    const invalidRows: Array<{ rowNum: number; error: string }> = [];
    const seen = new Set<string>();

    bodyLines.forEach((line, index) => {
      const parts = line.split(',').map(p => p.trim().replace(/^"|"$/g, ''));
      const rowNum = index + 1;
      const email = String(parts[emailIdx] || '').toLowerCase();
      const name = String(parts[nameIdx] || '').trim() || email.split('@')[0];
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        invalidRows.push({ rowNum, error: 'A valid email address is required.' });
      } else if (seen.has(email)) {
        invalidRows.push({ rowNum, error: 'Duplicate email address in CSV.' });
      } else {
        seen.add(email);
        rows.push({ name, email, rowNum });
      }
    });
    return { rows, invalidRows };
  };

  const previewBulkCsv = () => {
    const parsed = parseBulkCsv(bulkCsvText);
    setBulkRows(parsed.rows);
    setBulkInvalidRows(parsed.invalidRows);
    setBulkPreviewed(true);
    setBulkResult(null);
  };

  const handleBulkFileUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setBulkCsvText(String(reader.result || ''));
      setBulkPreviewed(false);
      setBulkResult(null);
    };
    reader.readAsText(file);
    event.target.value = '';
  };

  const downloadBulkTemplate = () => {
    exportToCSV(
      [{ name: 'Jane Doe', email: 'jane.doe@example.com' }],
      'admin-invite-template',
      ['name', 'email']
    );
  };

  const handleBulkSubmit = async () => {
    const parsed = bulkPreviewed
      ? { rows: bulkRows, invalidRows: bulkInvalidRows }
      : parseBulkCsv(bulkCsvText);
    if (!parsed.rows.length) {
      setErrorMsg('No valid email rows found in the CSV.');
      return;
    }
    const effectiveCompanyId = newInvite.companyId || companies[0]?._id;
    if (!effectiveCompanyId) {
      setErrorMsg('Please select a company for these invitations.');
      return;
    }
    setSubmittingBulk(true);
    setErrorMsg('');
    try {
      const res = await apiFetch('/invite/create-bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rows: parsed.rows.map(({ name, email }) => ({ name, email })),
          role: newInvite.role,
          companyId: effectiveCompanyId,
          projectIds: newInvite.projectIds
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (Array.isArray(data.invalidRows) && data.invalidRows.length > 0) {
          setBulkResult({
            created: data.created || 0,
            failed: data.failed || 0,
            results: data.results || [],
            invalidRows: data.invalidRows
          });
        }
        throw new Error(data.message || 'Failed to create bulk invitations.');
      }
      setBulkResult({
        created: data.created || 0,
        failed: data.failed || 0,
        results: data.results || [],
        invalidRows: data.invalidRows || []
      });
      await fetchPlatformInvites();
      const results = data.results || [];
      const emailedCount = results.filter(r => r.deliveryStatus === 'email_sent').length;
      const fallbackCount = results.filter(r => r.inviteLink).length;
      if (fallbackCount === 0 && !(data.failed > 0) && (data.invalidRows || []).length === 0) {
        setSuccessMsg(`${emailedCount} invitation email${emailedCount === 1 ? '' : 's'} sent successfully. Invitation links expire in ${inviteExpiryDays} days.`);
        closeInviteModal();
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to create bulk invitations.');
    } finally {
      setSubmittingBulk(false);
    }
  };

  const fetchCompanyProjectAdmins = async (companyId: string) => {
    setLoadingProjectAdmins(true);
    try {
      const res = await apiFetch(`/companies/${companyId}/project-admins`);
      if (res.ok) {
        const data = await res.json();
        setCompanyProjectAdmins(data.projectAdmins || []);
        setProjectAdminCandidates(data.candidateUsers || []);
        if (Array.isArray(data.companyProjects)) {
          setCompanyProjects(data.companyProjects);
        }
      }
    } catch (err: any) {
      console.error('Error loading project admins:', err);
    } finally {
      setLoadingProjectAdmins(false);
    }
  };

  const selectCompany = async (company: Company) => {
    setSelectedCompany(company);
    setLoadingProjects(true);
    setLoadingProjectAdmins(true);
    try {
      const archivedQuery = includeArchived || !company.isActive ? '?includeArchived=true' : '';
      const [projRes, adminRes, projAdminRes] = await Promise.all([
        apiFetch(`/companies/${company._id}/projects${archivedQuery}`),
        apiFetch(`/companies/${company._id}/administrators?includeInactive=true&role=company_admin${archivedQuery ? '&includeArchived=true' : ''}`),
        apiFetch(`/companies/${company._id}/project-admins`)
      ]);

      if (projRes.ok) {
        const projData = await projRes.json();
        setCompanyProjects(projData.projects || []);
      }
      if (adminRes.ok) {
        const adminData = await adminRes.json();
        setCompanyAdmins(adminData.administrators || []);
      }
      if (projAdminRes.ok) {
        const paData = await projAdminRes.json();
        setCompanyProjectAdmins(paData.projectAdmins || []);
        setProjectAdminCandidates(paData.candidateUsers || []);
      }
    } catch (err: any) {
      console.error('Error loading company details:', err);
    } finally {
      setLoadingProjects(false);
      setLoadingProjectAdmins(false);
    }
  };

  const openCompanyDetailsPage = (company: Company, initialTab: 'overview' | 'projects' | 'admins' | 'project-admins' | 'users' | 'invitations' | 'settings' = 'overview') => {
    setPaActivationResult(null);
    setDetailedCompany(company);
    selectCompany(company);
    setActiveTab('company-details');
    setCompanyDetailsTab(initialTab);
  };

  const handleOpenProjectWorkspace = (project: Project, parentCompany?: Company) => {
    const targetCompanyId = typeof project.companyId === 'string'
      ? project.companyId
      : (project.companyId as any)?._id || parentCompany?._id || detailedCompany?._id || selectedCompany?._id;
    const targetCompany = companies.find(c => c._id === targetCompanyId) || parentCompany || detailedCompany || selectedCompany;

    if (!targetCompany) {
      setErrorMsg('Cannot resolve company context for this project.');
      return;
    }

    saveTenantContext({
      companyId: targetCompany._id,
      companyName: targetCompany.name,
      projectId: project._id,
      projectName: project.name,
      projectCode: project.code,
      department: project.department
    });

    navigate(`/admin/dashboard?companyId=${targetCompany._id}&projectId=${project._id}`);
  };

  const handleToggleCompanyStatus = async (company: Company) => {
    try {
      const newStatus = !company.isActive;
      const res = await apiFetch(`/companies/${company._id}/status${includeArchived || !company.isActive ? '?includeArchived=true' : ''}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: newStatus })
      });
      if (!res.ok) {
        const d = await res.json();
        throw new Error(d.message || 'Failed to update company status');
      }
      const data = await res.json().catch(() => ({}));
      const updatedCompany = data?.company ? { ...company, ...data.company } : { ...company, isActive: newStatus };
      setSuccessMsg(`Company "${company.name}" is now ${newStatus ? 'Active' : 'Inactive'}.`);
      // Update lists in place — no full dashboard refetch.
      if (!newStatus && !includeArchived) {
        setCompanies(prev => prev.filter(c => String(c._id) !== String(company._id)));
        setAllCompanyProjects(prev => prev.filter(g => String(g.company._id) !== String(company._id)));
      } else {
        setCompanies(prev => (prev.some(c => String(c._id) === String(company._id))
          ? prev.map(c => (String(c._id) === String(company._id) ? updatedCompany : c))
          : [updatedCompany, ...prev]));
      }
      if (selectedCompany?._id === company._id) {
        setSelectedCompany(updatedCompany);
      }
      if (detailedCompany?._id === company._id) {
        setDetailedCompany(updatedCompany);
      }
    } catch (err: any) {
      setErrorMsg(err.message);
    }
  };

  const handleCreateCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCompany.name || !newCompany.code) {
      setErrorMsg('Company Name and Code are required.');
      return;
    }
    setSubmitting(true);
    setErrorMsg('');
    try {
      const isEdit = Boolean(editingCompanyId);
      const res = await apiFetch(isEdit ? `/companies/${editingCompanyId}${includeArchived ? '?includeArchived=true' : ''}` : '/companies', {
        method: isEdit ? 'PATCH' : 'POST',
        body: JSON.stringify(newCompany)
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Failed to save company');
      setSuccessMsg(`Company "${data.company.name}" ${isEdit ? 'updated' : 'created'} successfully!`);
      setShowCreateCompanyModal(false);
      setNewCompany({ name: '', code: '', description: '', domain: '' });
      await fetchInitialData();
      selectCompany(data.company);

      if (isEdit) {
        setEditingCompanyId(null);
        return;
      }

      if (returnToModalAfterCompany) {
        const targetModal = returnToModalAfterCompany;
        setReturnToModalAfterCompany(null);
        if (targetModal === 'create-project') {
          setIsGlobalModalAction(true);
          setModalTargetCompanyId(data.company._id);
          setShowCreateProjectModal(true);
        } else if (targetModal === 'assign-admin') {
          openCompanyAdminInviteModal(data.company._id, { startAtForm: true });
        } else if (targetModal === 'assign-pa') {
          setPaCompanyLocked(false);
          setPaModalCompanyId(data.company._id);
          setPaSelectedProjectIds([]);
          setShowProjectAdminModal(true);
        } else if (targetModal === 'invite-modal') {
          openInviteModal({ mode: inviteMode, companyId: data.company._id, startAtForm: true });
        }
        return;
      }

      // Trigger Guided Onboarding Workflow
      setOnboardingCompany(data.company);
      setOnboardingStep(1);
      setOnboardingAdminsCreated([]);
      setOnboardingProjectsCreated([]);
      setOnboardingAdmin({ name: '', email: '', canCreateProjects: true });
      setOnboardingProject({ name: '', code: '', department: 'Finance & Accounting', description: '' });
      setShowOnboardingModal(true);
    } catch (err: any) {
      setErrorMsg(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  useEffect(() => {
    const cid = isGlobalModalAction ? modalTargetCompanyId : (selectedCompany?._id || modalTargetCompanyId);
    if (!showCreateProjectModal || !cid || cid === '__create_new__') {
      setCreateProjPaCandidates([]);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch(`/companies/${cid}/project-admins`);
        if (res.ok && !cancelled) {
          const d = await res.json();
          setCreateProjPaCandidates(d.candidateUsers || []);
        }
      } catch {
        if (!cancelled) setCreateProjPaCandidates([]);
      }
    })();
    return () => { cancelled = true; };
  }, [showCreateProjectModal, isGlobalModalAction, modalTargetCompanyId, selectedCompany]);

  const getProjectCodesForCompany = (companyId?: string | null) => {
    const codes = new Set<string>();
    if (!companyId) return codes;
    const fromAll = allCompanyProjects.find(g => String(g.company?._id) === String(companyId))?.projects || [];
    fromAll.forEach(p => { if (p.code) codes.add(String(p.code).toUpperCase()); });
    if (String(selectedCompany?._id) === String(companyId)) {
      companyProjects.forEach(p => { if (p.code) codes.add(String(p.code).toUpperCase()); });
    }
    return codes;
  };

  const effectiveCompanyIdForProject = isGlobalModalAction ? modalTargetCompanyId : (selectedCompany?._id || modalTargetCompanyId);
  const finalProjectCode = newProject.code.trim().toUpperCase();
  const isProjectCodeDuplicate = !!finalProjectCode
    && !(editingProject && finalProjectCode === String(editingProject.code || '').toUpperCase())
    && getProjectCodesForCompany(effectiveCompanyIdForProject).has(finalProjectCode);

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    const effectiveCompanyId = isGlobalModalAction ? modalTargetCompanyId : (selectedCompany?._id || modalTargetCompanyId);
    const targetComp = companies.find(c => c._id === effectiveCompanyId) || selectedCompany;
    if (!targetComp || !effectiveCompanyId) {
      setErrorMsg('Please select a company for this project.');
      return;
    }
    if (!newProject.name || !newProject.department) {
      setErrorMsg('Project Name and Department are required.');
      return;
    }
    if (finalProjectCode && isProjectCodeDuplicate) {
      setErrorMsg(`Project with code '${finalProjectCode}' already exists under this company.`);
      return;
    }
    if (createProjAssignPa) {
      if (createProjPaSource === 'existing' && !createProjPaUserId) {
        setErrorMsg('Select an existing user for Project Admin assignment.');
        return;
      }
      if (createProjPaSource === 'new' && (!createProjPaName.trim() || !createProjPaEmail.trim())) {
        setErrorMsg('Full name and work email are required to create a new Project Admin.');
        return;
      }
    }

    setSubmitting(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const requestBody: any = {
        ...newProject,
        code: finalProjectCode,
        companyId: effectiveCompanyId
      };
      if (createProjAssignPa) {
        requestBody.projectAdmin = createProjPaSource === 'existing'
          ? {
            userId: createProjPaUserId,
            accountSetupMethod: 'invite'
          }
          : {
            name: createProjPaName.trim(),
            email: createProjPaEmail.trim(),
            accountSetupMethod: 'invite'
          };
      }

      const isEdit = Boolean(editingProject);
      const res = await apiFetch(isEdit ? `/projects/${editingProject!._id}` : '/projects', {
        method: isEdit ? 'PATCH' : 'POST',
        body: JSON.stringify(requestBody)
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Failed to save project');

      const assignData = data.projectAdminAssignment;
      if (assignData?.activation) {
        setPaActivationResult({
          userId: assignData.projectAdmin?.user?._id || '',
          name: assignData.projectAdmin?.user?.name || createProjPaName.trim(),
          email: assignData.projectAdmin?.user?.email || createProjPaEmail.trim(),
          emailSent: Boolean(assignData.activation.emailSent),
          message: assignData.message,
          activationLink: assignData.activation.activationLink || null,
          expiresAt: assignData.activation.expiresAt || null
        });
        setSuccessMsg(data.message || assignData.message);
      } else {
        setSuccessMsg(data.message || `Project "${data.project.name}" ${isEdit ? 'updated' : 'created'} successfully!`);
      }

      setEditingProject(null);
      setShowCreateProjectModal(false);
      setNewProject({ name: '', code: '', department: 'Finance & Accounting', description: '' });
      setCreateProjAssignPa(false);
      setCreateProjPaUserId('');
      setCreateProjPaName('');
      setCreateProjPaEmail('');

      // Refresh current company view and return to manage modal if triggered from there
      await selectCompany(targetComp);
      await fetchInitialData();
      fetchUsersList();
      fetchPlatformInvites();
      if (returnToModalAfterAction) {
        setShowProjectsViewModal(true);
      }
    } catch (err: any) {
      setErrorMsg(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleProjectArchive = async (project: Project, parentCompany?: Company) => {
    const nextStatus = project.status === 'archived' ? 'active' : 'archived';
    try {
      const res = await apiFetch(`/projects/${project._id}/archive`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Failed to update project status');
      setSuccessMsg(`Project "${project.name}" ${nextStatus === 'archived' ? 'archived' : 'restored'} successfully.`);
      const targetCompanyId = typeof project.companyId === 'string'
        ? project.companyId
        : (project.companyId as any)?._id || parentCompany?._id || selectedCompany?._id;
      const updatedProject = data?.project;
      if (updatedProject) {
        // Update lists in place — no full dashboard refetch.
        const applyToList = (list: Project[]) => {
          const exists = list.some(p => String(p._id) === String(project._id));
          if (nextStatus === 'archived' && !includeArchived) {
            return list.filter(p => String(p._id) !== String(project._id));
          }
          if (!exists) return [...list, updatedProject];
          return list.map(p => (String(p._id) === String(project._id)
            ? { ...p, ...updatedProject, companyId: p.companyId }
            : p));
        };
        setAllCompanyProjects(prev => prev.map(group => {
          const groupCompanyId = String((group.company as any)?._id || '');
          const inGroup = groupCompanyId === String(targetCompanyId)
            || group.projects.some(p => String(p._id) === String(project._id));
          return inGroup ? { ...group, projects: applyToList(group.projects) } : group;
        }));
        if (selectedCompany?._id && String(selectedCompany._id) === String(targetCompanyId)) {
          setCompanyProjects(prev => applyToList(prev));
        }
      } else {
        const targetComp = companies.find(c => c._id === targetCompanyId) || parentCompany || selectedCompany;
        if (targetComp) await selectCompany(targetComp);
        await fetchInitialData({ selectDetails: false });
      }
    } catch (err: any) {
      setErrorMsg(err.message);
    }
  };

  const handleToggleAdminStatus = async (companyId: string, adminId: string, currentStatus: boolean) => {
    try {
      const res = await apiFetch(`/companies/${companyId}/administrators/${adminId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !currentStatus })
      });
      if (!res.ok) {
        const d = await res.json();
        throw new Error(d.message || 'Failed to update admin status');
      }
      setSuccessMsg(`Administrator access ${!currentStatus ? 'reactivated' : 'deactivated'} successfully.`);
      if (selectedCompany) selectCompany(selectedCompany);
      fetchInitialData();
    } catch (err: any) {
      setErrorMsg(err.message);
    }
  };

  const handleReplaceAdminSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminToReplace || !replaceForm.email) return;
    setSubmitting(true);
    try {
      const res = await apiFetch(`/companies/${adminToReplace.company._id}/administrators/${adminToReplace.admin._id}/replace`, {
        method: 'POST',
        body: JSON.stringify({
          newAdminEmail: replaceForm.email,
          newAdminName: replaceForm.name,
          canCreateProjects: replaceForm.canCreateProjects
        })
      });
      if (!res.ok) {
        const d = await res.json();
        throw new Error(d.message || 'Failed to replace administrator');
      }
      setSuccessMsg(`Administrator replaced with ${replaceForm.email} successfully.`);
      setShowReplaceAdminModal(false);
      setReplaceForm({ name: '', email: '', canCreateProjects: true });
      setAdminToReplace(null);
      if (selectedCompany) selectCompany(selectedCompany);
      fetchInitialData();
    } catch (err: any) {
      setErrorMsg(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleUserStatus = async (user: UserRecord) => {
    try {
      const newActive = !user.isActive;
      const res = await apiFetch(`/auth/users/${user._id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: newActive })
      });
      if (!res.ok) {
        const d = await res.json();
        throw new Error(d.message || 'Failed to update user status');
      }
      setSuccessMsg(`User "${user.name}" is now ${newActive ? 'Active' : 'Deactivated'}.`);
      fetchUsersList();
      fetchInitialData();
      if (selectedUserForDetails && selectedUserForDetails._id === user._id) {
        setSelectedUserForDetails({ ...selectedUserForDetails, isActive: newActive });
      }
    } catch (err: any) {
      setErrorMsg(err.message);
    }
  };

  const handleRevokeProjectMembership = async (projectId: string, userId: string, projectName: string) => {
    if (!window.confirm(`Revoke membership in project "${projectName}"? The user account will remain intact.`)) return;
    try {
      const res = await apiFetch(`/projects/${projectId}/members/${userId}`, {
        method: 'DELETE'
      });
      if (!res.ok) {
        const d = await res.json();
        throw new Error(d.message || 'Failed to revoke project membership');
      }
      setSuccessMsg(`Project membership in "${projectName}" revoked successfully.`);
      fetchUsersList();
      if (selectedCompany) selectCompany(selectedCompany);
    } catch (err: any) {
      setErrorMsg(err.message);
    }
  };

  // ─── ENTERPRISE INVITATION CREATION ─────────────────────────────────────────
  useEffect(() => {
    const targetCompanyId = newInvite.companyId || companies[0]?._id;
    if (!showInviteModal || newInvite.role !== 'project_admin' || !targetCompanyId) {
      setInviteCompanyProjects([]);
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch(`/companies/${targetCompanyId}/projects`);
        if (res.ok && !cancelled) {
          const data = await res.json();
          setInviteCompanyProjects(data.projects || []);
        }
      } catch (err) {
        if (!cancelled) console.error('Failed to load projects for invitation:', err);
      }
    })();
    return () => { cancelled = true; };
  }, [showInviteModal, newInvite.companyId, newInvite.role, companies]);

  const handleCreateEnterpriseInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newInvite.name || !newInvite.email || !newInvite.role) {
      setErrorMsg('Name, email, and role are required for invitation.');
      return;
    }
    if (!newInvite.companyId && companies.length > 0) {
      newInvite.companyId = companies[0]._id;
    }
    if (newInvite.role === 'project_admin' && (!newInvite.projectIds || newInvite.projectIds.length === 0) && !newInvite.projectId) {
      setErrorMsg('Please select at least one project for the Project Admin invitation.');
      return;
    }

    setSubmitting(true);
    setErrorMsg('');
    try {
      const res = await apiFetch('/invite/create', {
        method: 'POST',
        body: JSON.stringify(newInvite)
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Failed to create invitation');

      // Update feedback based on delivery status
      const delStatus = data.deliveryStatus || data.invite?.deliveryStatus;
      const errMsg = data.errorMessage || data.invite?.errorMessage;

      const companyName = companies.find(c => c._id === newInvite.companyId)?.name || '';
      const projectNames = newInvite.role === 'project_admin'
        ? inviteCompanyProjects.filter(p => newInvite.projectIds.includes(p._id)).map(p => `${p.name} (${p.code})`)
        : [];
      setInviteResultOutcome({
        deliveryStatus: delStatus,
        errorMessage: errMsg,
        deliveryMethod: 'email',
        email: newInvite.email,
        role: newInvite.role,
        companyName,
        projectNames
      });

      if (delStatus === 'email_sent') {
        setSuccessMsg(`Invitation sent to ${newInvite.email}!`);
      } else {
        setSuccessMsg(`Invitation created for ${newInvite.email}, but the email could not be sent.`);
      }

      setGeneratedInviteLink(delStatus === 'email_sent' ? null : (data.invite?.inviteLink || data.inviteLink || null));

      if (onboardingInvitePending) {
        setOnboardingAdminsCreated(prev => [...prev, newInvite.name]);
        setOnboardingStep(3);
        setOnboardingInvitePending(false);
      }

      setNewInvite(prev => ({
        ...prev,
        name: '',
        email: '',
        projectId: '',
        department: '',
        deliveryMethod: 'email' as 'email' | 'manual' | ''
      }));
      fetchPlatformInvites();
    } catch (err: any) {
      setErrorMsg(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  // ─── PROJECT-LEVEL ACCESS CONTROL FOR PROJECT ADMINS ────────────────────────
  useEffect(() => {
    if (!showProjectAdminModal || !paModalCompanyId) {
      setPaModalProjects([]);
      setPaModalCandidates([]);
      setPaModalExistingAdmins([]);
      return;
    }
    let cancelled = false;
    (async () => {
      setLoadingPaModalCompany(true);
      try {
        const res = await apiFetch(`/companies/${paModalCompanyId}/project-admins`);
        if (res.ok && !cancelled) {
          const data = await res.json();
          setPaModalProjects(data.companyProjects || []);
          setPaModalCandidates(data.candidateUsers || []);
          setPaModalExistingAdmins(data.projectAdmins || []);
        } else if (!cancelled) {
          const errData = await res.json().catch(() => ({}));
          setErrorMsg(errData.message || 'Failed to load company projects and governance accounts.');
          setPaModalProjects([]);
          setPaModalCandidates([]);
        }
      } catch (err) {
        if (!cancelled) console.error('Failed loading Project Admin modal context:', err);
      } finally {
        if (!cancelled) setLoadingPaModalCompany(false);
      }
    })();
    return () => { cancelled = true; };
  }, [showProjectAdminModal, paModalCompanyId]);

  const openAssignProjectAdminModal = (companyIdOverride?: string, defaultSource: 'existing' | 'new' = 'existing', lockCompany: boolean = false) => {
    setErrorMsg('');
    setProjectAdminModalMode('assign');
    setEditingProjectAdmin(null);
    const targetCid = companyIdOverride || detailedCompany?._id || companies[0]?._id || '';
    setPaCompanyLocked(lockCompany);
    setPaModalCompanyId(targetCid);
    setPaAssignmentSource(defaultSource);
    setPaSelectedUserId('');
    setPaEmail('');
    setPaName('');
    setPaSelectedProjectIds([]);
    setPaCanCreateProjects(false);
    setShowProjectAdminModal(true);
  };

  const openEditProjectAdminModal = (pa: ProjectAdminSummary) => {
    setErrorMsg('');
    setProjectAdminModalMode('edit');
    setEditingProjectAdmin(pa);
    setPaCompanyLocked(true);
    setPaModalCompanyId(detailedCompany?._id || '');
    setPaAssignmentSource('existing');
    setPaSelectedUserId(pa.user._id);
    setPaEmail(pa.user.email);
    setPaName(pa.user.name);
    setPaSelectedProjectIds([...(pa.assignedProjectIds || [])]);
    setPaCanCreateProjects(!!pa.canCreateProjects);
    setShowProjectAdminModal(true);
  };

  const handleTogglePaProjectId = (projectId: string) => {
    setPaSelectedProjectIds(prev =>
      prev.includes(projectId)
        ? prev.filter(id => id !== projectId)
        : [...prev, projectId]
    );
  };

  const handleSelectPaCandidate = (userId: string) => {
    setPaSelectedUserId(userId);
    const existingList = paModalExistingAdmins.length > 0 ? paModalExistingAdmins : companyProjectAdmins;
    const existingSummary = existingList.find(pa => pa.user._id === userId);
    if (existingSummary) {
      setPaSelectedProjectIds([...(existingSummary.assignedProjectIds || [])]);
      setPaCanCreateProjects(!!existingSummary.canCreateProjects);
    } else {
      setPaSelectedProjectIds([]);
      setPaCanCreateProjects(false);
    }
  };

  const handleSaveProjectAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetCompanyId = paModalCompanyId || detailedCompany?._id;
    if (!targetCompanyId) {
      setErrorMsg('Please select a target company.');
      return;
    }

    if (projectAdminModalMode === 'assign' && paAssignmentSource === 'existing' && !paSelectedUserId) {
      setErrorMsg('Select an existing user for Project Admin assignment.');
      return;
    }
    if (projectAdminModalMode === 'assign' && paAssignmentSource === 'new' && (!paEmail.trim() || !paName.trim())) {
      setErrorMsg('Name and email are required to create a new Project Admin.');
      return;
    }
    if (projectAdminModalMode === 'assign' && paSelectedProjectIds.length === 0) {
      setErrorMsg('Please select at least one project for this Project Admin.');
      return;
    }

    setSubmitting(true);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      let res: Response;
      if (projectAdminModalMode === 'edit' && editingProjectAdmin) {
        res = await apiFetch(`/companies/${targetCompanyId}/project-admins/${editingProjectAdmin.user._id}/projects`, {
          method: 'PUT',
          body: JSON.stringify({
            projectIds: paSelectedProjectIds,
            canCreateProjects: paCanCreateProjects
          })
        });
      } else {
        const payload: any = {
          projectIds: paSelectedProjectIds,
          canCreateProjects: paCanCreateProjects,
          accountSetupMethod: 'invite'
        };
        if (paAssignmentSource === 'existing') {
          payload.userId = paSelectedUserId;
        } else {
          payload.email = paEmail.trim();
          payload.name = paName.trim();
        }
        res = await apiFetch(`/companies/${targetCompanyId}/project-admins`, {
          method: 'POST',
          body: JSON.stringify(payload)
        });
      }

      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Failed to save Project Admin access');

      if (data.activation) {
        setPaActivationResult({
          userId: data.projectAdmin?.user?._id || '',
          name: data.projectAdmin?.user?.name || paName.trim(),
          email: data.projectAdmin?.user?.email || paEmail.trim(),
          emailSent: Boolean(data.activation.emailSent),
          message: data.message,
          activationLink: data.activation.activationLink || null,
          expiresAt: data.activation.expiresAt || null
        });
        setSuccessMsg(data.message);
      } else {
        setPaActivationResult(null);
        setSuccessMsg(data.message || 'Project Admin access saved successfully.');
      }

      setShowProjectAdminModal(false);
      setEditingProjectAdmin(null);
      if (detailedCompany && detailedCompany._id === targetCompanyId) {
        await fetchCompanyProjectAdmins(targetCompanyId);
      }
      await fetchInitialData();
      fetchUsersList();
      fetchPlatformInvites();
    } catch (err: any) {
      setErrorMsg(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendProjectAdminActivation = async (pa: ProjectAdminSummary) => {
    if (!detailedCompany) return;
    setResendingActivationUserId(pa.user._id);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await apiFetch(`/companies/${detailedCompany._id}/project-admins/${pa.user._id}/resend-activation`, {
        method: 'POST'
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Failed to resend invitation email');

      setPaActivationResult({
        userId: pa.user._id,
        name: pa.user.name,
        email: pa.user.email,
        emailSent: Boolean(data.activation?.emailSent),
        message: data.message,
        activationLink: data.activation?.activationLink || null,
        expiresAt: data.activation?.expiresAt || null
      });

      setSuccessMsg(data.message);
      await fetchCompanyProjectAdmins(detailedCompany._id);
      fetchPlatformInvites();
    } catch (err: any) {
      setErrorMsg(err.message);
    } finally {
      setResendingActivationUserId(null);
    }
  };

  const handleRevokeAllProjectAdminAccess = async (pa: ProjectAdminSummary) => {
    if (!detailedCompany) return;
    if (!window.confirm(`Revoke ALL Project Admin access for "${pa.user.name}" in ${detailedCompany.name}? Their user account and non-admin roles will be preserved.`)) {
      return;
    }
    try {
      const res = await apiFetch(`/companies/${detailedCompany._id}/project-admins/${pa.user._id}`, {
        method: 'DELETE'
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Failed to revoke Project Admin access');
      setSuccessMsg(data.message || `Project Admin access revoked for "${pa.user.name}".`);
      await fetchCompanyProjectAdmins(detailedCompany._id);
      fetchUsersList();
    } catch (err: any) {
      setErrorMsg(err.message);
    }
  };

  const handleQuickRemoveSingleProject = async (pa: ProjectAdminSummary, projectId: string, projectName: string) => {
    if (!detailedCompany) return;
    if (!window.confirm(`Remove Project Admin access to "${projectName}" for "${pa.user.name}"?`)) {
      return;
    }
    try {
      const remainingIds = (pa.assignedProjectIds || []).filter(id => id !== projectId);
      const res = await apiFetch(`/companies/${detailedCompany._id}/project-admins/${pa.user._id}/projects`, {
        method: 'PUT',
        body: JSON.stringify({
          projectIds: remainingIds,
          canCreateProjects: pa.canCreateProjects
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Failed to update project access');
      setSuccessMsg(`Removed "${projectName}" access for "${pa.user.name}".`);
      await fetchCompanyProjectAdmins(detailedCompany._id);
      fetchUsersList();
    } catch (err: any) {
      setErrorMsg(err.message);
    }
  };

  const handleRevokeInvite = async (inviteId: string) => {
    if (!window.confirm('Are you sure you want to revoke this invitation? They will no longer be able to accept it.')) return;
    try {
      const res = await apiFetch(`/invite/${inviteId}/revoke`, { method: 'POST' });
      if (!res.ok) {
        const d = await res.json();
        throw new Error(d.message || 'Failed to revoke invite');
      }
      setSuccessMsg('Invitation revoked successfully.');
      fetchPlatformInvites();
    } catch (err: any) {
      setErrorMsg(err.message);
    }
  };

  const handleResendInvite = async (inviteId: string, deliveryMethod: 'email' | 'manual' = 'email', email = '', role?: string, companyName?: string, projectNames?: string[]) => {
    try {
      const res = await apiFetch(`/invite/${inviteId}/resend`, {
        method: 'POST',
        body: JSON.stringify({ deliveryMethod })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Failed to resend invite');

      const delStatus = data.deliveryStatus || data.invite?.deliveryStatus;
      const errMsg = data.errorMessage || data.invite?.errorMessage;
      const recipientEmail = data.invite?.email || email;

      setInviteResultOutcome({
        deliveryStatus: delStatus,
        errorMessage: errMsg,
        deliveryMethod,
        email: recipientEmail,
        role,
        companyName,
        projectNames
      });

      if (deliveryMethod === 'email' && delStatus === 'email_sent') {
        setSuccessMsg(`Invitation resent to ${recipientEmail}!`);
      } else {
        setSuccessMsg(`Invitation recreated for ${recipientEmail}, but the email could not be sent.`);
      }

      setGeneratedInviteLink(delStatus === 'email_sent' ? null : (data.invite?.inviteLink || data.inviteLink || null));
      setShowInviteModal(true);
      fetchPlatformInvites();
    } catch (err: any) {
      setErrorMsg(err.message);
    }
  };

  const copyToClipboard = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedInviteId(id);
    setTimeout(() => setCopiedInviteId(null), 2500);
  };

  // ─── FILTERING & PAGINATION CALCULATIONS ────────────────────────────────────
  const PAGE_SIZE = 10;

  // Companies Filter & Pagination
  const filteredCompanies = companies.filter(c =>
    c.name.toLowerCase().includes(companySearchQuery.toLowerCase()) ||
    c.code.toLowerCase().includes(companySearchQuery.toLowerCase())
  );
  const isProjectAdminRevoked = (pa: ProjectAdminSummary) => !pa.isActive || pa.assignedProjects.length === 0;
  const visibleProjectAdmins = showRevokedPas
    ? companyProjectAdmins
    : companyProjectAdmins.filter(pa => !isProjectAdminRevoked(pa));
  const totalCompanyPages = Math.max(1, Math.ceil(filteredCompanies.length / PAGE_SIZE));
  const paginatedCompanies = filteredCompanies.slice((companyPage - 1) * PAGE_SIZE, companyPage * PAGE_SIZE);

  // Users Filter & Pagination
  const filteredUsers = usersList.filter(u => {
    const q = userSearchQuery.toLowerCase().trim();
    const matchesQuery = !q ||
      (u.name && u.name.toLowerCase().includes(q)) ||
      (u.email && u.email.toLowerCase().includes(q)) ||
      (u.employeeId && u.employeeId.toLowerCase().includes(q));

    const matchesRole = userRoleFilter === 'all' || u.role.toLowerCase() === userRoleFilter.toLowerCase();
    const matchesStatus = userStatusFilter === 'all' ||
      (userStatusFilter === 'active' && u.isActive) ||
      (userStatusFilter === 'inactive' && !u.isActive);

    const matchesCompany = userCompanyFilter === 'all' ||
      u.companyMemberships?.some(cm => cm.companyId === userCompanyFilter) ||
      u.projectMemberships?.some(pm => pm.companyId === userCompanyFilter);

    return matchesQuery && matchesRole && matchesStatus && matchesCompany;
  });
  const totalUserPages = Math.max(1, Math.ceil(filteredUsers.length / PAGE_SIZE));
  const paginatedUsers = filteredUsers.slice((userPage - 1) * PAGE_SIZE, userPage * PAGE_SIZE);

  // Company Admins Flattened & Filtered
  const flattenedAdmins: Array<{ company: Company; admin: CompanyAdmin }> = [];
  allCompanyAdmins.forEach(group => {
    group.admins.forEach(adm => {
      flattenedAdmins.push({ company: group.company, admin: adm });
    });
  });
  const filteredAdmins = flattenedAdmins.filter(item => {
    const q = adminSearchQuery.toLowerCase().trim();
    if (!q) return true;
    return item.company.name.toLowerCase().includes(q) ||
      item.company.code.toLowerCase().includes(q) ||
      (item.admin.userId?.name && item.admin.userId.name.toLowerCase().includes(q)) ||
      (item.admin.userId?.email && item.admin.userId.email.toLowerCase().includes(q));
  });
  const totalAdminPages = Math.max(1, Math.ceil(filteredAdmins.length / PAGE_SIZE));
  const paginatedAdmins = filteredAdmins.slice((adminPage - 1) * PAGE_SIZE, adminPage * PAGE_SIZE);

  // Invitations Filtered & Paginated
  const filteredInvites = platformInvites.filter(inv => {
    const q = inviteSearchQuery.toLowerCase().trim();
    const matchesQuery = !q ||
      (inv.name && inv.name.toLowerCase().includes(q)) ||
      (inv.email && inv.email.toLowerCase().includes(q));

    const isExpired = inv.expiresAt && new Date() > new Date(inv.expiresAt);
    const isAccepted = inv.registrationStatus === 'registered';
    const isRevoked = inv.status === 'revoked' || inv.registrationStatus === 'revoked';

    let matchesStatus = true;
    if (inviteStatusFilter === 'pending') {
      matchesStatus = !isAccepted && !isRevoked && !isExpired && inv.deliveryStatus !== 'delivery_failed';
    } else if (inviteStatusFilter === 'accepted') {
      matchesStatus = isAccepted;
    } else if (inviteStatusFilter === 'expired') {
      matchesStatus = !isAccepted && !isRevoked && isExpired;
    } else if (inviteStatusFilter === 'revoked') {
      matchesStatus = isRevoked;
    } else if (inviteStatusFilter === 'failed') {
      matchesStatus = inv.deliveryStatus === 'delivery_failed';
    }

    const matchesCompany = inviteCompanyFilter === 'all' || (inv.company && inv.company._id === inviteCompanyFilter);

    return matchesQuery && matchesStatus && matchesCompany;
  });
  const totalInvitePages = Math.max(1, Math.ceil(filteredInvites.length / PAGE_SIZE));
  const paginatedInvites = filteredInvites.slice((invitePage - 1) * PAGE_SIZE, invitePage * PAGE_SIZE);

  const getActivityIcon = (action: string) => {
    switch (action) {
      case 'COMPANY_CREATED':
      case 'PROJECT_CREATED':
        return <Plus className="w-4 h-4 text-emerald-600" />;
      case 'COMPANY_ACTIVATED':
      case 'COMPANY_DEACTIVATED':
        return <Building2 className="w-4 h-4 text-blue-600" />;
      case 'COMPANY_ADMIN_ASSIGNED':
      case 'INVITATION_ACCEPTED':
        return <UserCheck className="w-4 h-4 text-amber-600" />;
      case 'INVITATION_CREATED':
      case 'INVITATION_RESENT':
        return <Mail className="w-4 h-4 text-blue-500" />;
      default:
        return <Activity className="w-4 h-4 text-slate-500" />;
    }
  };

  const navItems = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'companies', label: 'Companies', icon: Building2 },
    { id: 'projects', label: 'Projects', icon: FolderKanban },
    { id: 'access-invitations', label: 'Access & Invitations', icon: ShieldCheck },
  ];

  return (
    <div className="h-screen w-screen bg-[#F8FAFC] flex font-sans text-slate-900 overflow-hidden">

      {/* 1. SIDEBAR */}
      <aside className="w-64 h-full bg-[#0A192F] text-slate-300 flex flex-col shrink-0 border-r border-[#1E293B] select-none z-20">

        {/* Brand Header */}
        <div className="p-5 flex items-center gap-3 border-b border-[#1E293B]/80 shrink-0">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-[#1E40AF] to-[#3B82F6] flex items-center justify-center font-black text-white shadow-lg tracking-wider text-sm shrink-0">
            ON
          </div>
          <div className="min-w-0">
            <h1 className="text-sm font-black tracking-tight text-white uppercase flex items-center gap-1.5">
              OptiNXT Platform
            </h1>
            <p className="text-[11px] font-semibold text-blue-400/90 tracking-wide">
              Super Admin Portal
            </p>
          </div>
        </div>

        {/* Navigation Items */}
        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
          {navItems.map(item => {
            const Icon = item.icon;
            const isActive = activeTab === item.id || (item.id === 'companies' && activeTab === 'company-details');
            return (
              <button
                key={item.id}
                onClick={() => {
                  setActiveTab(item.id as any);
                }}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-xs font-semibold transition-all ${isActive
                  ? 'bg-[#1E293B] text-white shadow-xs font-bold border-l-2 border-blue-500'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-[#112240]'
                  }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-blue-400' : 'text-slate-400'}`} />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Profile Footer */}
        <div className="p-4 border-t border-[#1E293B]/80 bg-[#071322] shrink-0">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-full bg-blue-600/30 border border-blue-400/40 text-blue-200 flex items-center justify-center font-bold text-xs shrink-0">
                SA
              </div>
              <div className="min-w-0">
                <p className="text-xs font-bold text-white truncate leading-tight">Super Admin</p>
                <p className="text-[10px] text-slate-400 truncate leading-tight mt-0.5">superadmin@bper.test</p>
              </div>
            </div>
            <button
              onClick={onLogout}
              title="Sign Out"
              className="p-1.5 text-slate-400 hover:text-red-400 hover:bg-red-500/10 rounded-lg transition-colors shrink-0"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* 2. MAIN VIEW CONTAINER */}
      <div className="flex-1 h-full flex flex-col min-w-0 overflow-y-auto">

        {/* Top Header */}
        <header className="h-16 bg-white border-b border-slate-200/90 px-8 flex items-center justify-between sticky top-0 z-10 shadow-xs shrink-0">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-500">
            <span
              onClick={() => setActiveTab('overview')}
              className="hover:text-blue-600 cursor-pointer transition-colors"
            >
              OptiNXT
            </span>
            <span className="text-slate-300">/</span>
            <span
              onClick={() => setActiveTab('overview')}
              className="hover:text-blue-600 cursor-pointer transition-colors"
            >
              Super Admin
            </span>
            {activeTab !== 'overview' && (
              <>
                <span className="text-slate-300">/</span>
                <span className="text-slate-900 font-bold">
                  {activeTab === 'access-invitations' ? 'Access & Invitations' :
                    activeTab === 'company-details' ? `${detailedCompany?.name || 'Company'} Management` :
                      activeTab.charAt(0).toUpperCase() + activeTab.slice(1)}
                </span>
              </>
            )}
          </div>

          <div className="flex items-center gap-4">
            <button
              onClick={() => {
                fetchInitialData();
                fetchUsersList();
                fetchPlatformInvites();
              }}
              title="Refresh Data"
              className="p-2 text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-lg transition-colors"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-full bg-[#165BAA] text-white flex items-center justify-center font-bold text-xs shadow-xs">
                SA
              </div>
              <span className="text-xs font-bold text-slate-800 hidden md:inline">Platform Super Admin</span>
            </div>
          </div>
        </header>

        {/* Global Notifications — floating toasts above modals (z-50) so errors set inside a modal stay visible */}
        {(errorMsg || successMsg) && (
          <div className="fixed bottom-4 right-4 z-[70] flex flex-col gap-2 pointer-events-none">
            {errorMsg && (
              <div className="pointer-events-auto w-full max-w-md bg-red-50 border border-red-200 rounded-xl shadow-lg px-4 py-3 text-xs text-red-800 flex items-center justify-between animate-fadeIn">
                <span className="flex items-center gap-2 font-medium">
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                  {errorMsg}
                </span>
                <button onClick={() => setErrorMsg('')} className="text-red-500 hover:text-red-800 font-bold ml-4">✕</button>
              </div>
            )}
            {successMsg && (
              <div className="pointer-events-auto w-full max-w-md bg-emerald-50 border border-emerald-200 rounded-xl shadow-lg px-4 py-3 text-xs text-emerald-800 flex items-center justify-between animate-fadeIn">
                <span className="flex items-center gap-2 font-medium">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  {successMsg}
                </span>
                <button onClick={() => setSuccessMsg('')} className="text-emerald-500 hover:text-emerald-800 font-bold ml-4">✕</button>
              </div>
            )}
          </div>
        )}
        {paActivationResult && activeTab !== 'company-details' && (
          <div className={`border-b px-8 py-3.5 text-xs animate-fadeIn shrink-0 space-y-2 ${paActivationResult.emailSent
            ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
            : 'bg-blue-50 border-blue-200 text-slate-900'
            }`}>
            <div className="flex items-start justify-between gap-4">
              <span className="font-bold">{paActivationResult.message}</span>
              <button type="button" onClick={() => setPaActivationResult(null)} className="font-bold opacity-70 hover:opacity-100">✕</button>
            </div>
            {paActivationResult.activationLink && (
              <div className="flex items-center gap-2"><span className="text-[11px] font-bold shrink-0">Fallback link</span>
                <input
                  type="text"
                  readOnly
                  value={paActivationResult.activationLink}
                  className="flex-1 h-8 px-2.5 text-[11px] font-mono bg-white border border-blue-300 rounded-lg text-slate-700"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => copyToClipboard(paActivationResult.activationLink!, `global-pa-${paActivationResult.userId}`)}
                  className="h-8 text-[11px] px-2.5 gap-1 bg-white border-blue-300 text-blue-900 hover:bg-blue-100 font-semibold"
                >
                  <Copy className="w-3 h-3" />
                  {copiedInviteId === `global-pa-${paActivationResult.userId}` ? 'Copied!' : 'Copy fallback link'}
                </Button>
              </div>
            )}
          </div>
        )}

        {/* Subpage Back Header */}
        {activeTab !== 'overview' && (
          <div className="bg-white border-b border-slate-200/80 px-8 py-3.5 flex items-center justify-between shrink-0">
            <div className="flex items-center gap-3">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  if (activeTab === 'company-details') {
                    setActiveTab('companies');
                  } else {
                    setActiveTab('overview');
                  }
                }}
                className="text-xs h-8 px-3 gap-1.5 font-bold border-slate-200 text-slate-700 hover:bg-slate-100 rounded-lg shadow-2xs"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                {activeTab === 'company-details' ? 'Back to Companies' : 'Back to Overview'}
              </Button>
              <div className="h-4 w-px bg-slate-200" />
              <span className="text-xs font-bold text-slate-800">
                {activeTab === 'companies' ? 'Companies Directory' :
                  activeTab === 'company-details' ? `Managing ${detailedCompany?.name}` :
                    activeTab === 'access-invitations' ? 'Access & Invitations' : activeTab}
              </span>
            </div>
            <span className="text-[11px] font-medium text-slate-400">
              Multi-Tenant Governance Active
            </span>
          </div>
        )}

        {/* Content Body */}
        <main className="p-8 space-y-6 flex-1">

          {/* TAB 1: OVERVIEW */}
          {activeTab === 'overview' && (
            <>
              {/* Heading & Main Actions */}
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-2">
                <div>
                  <h1 className="text-2xl font-black text-slate-900 tracking-tight">Platform overview</h1>
                  <p className="text-xs font-medium text-slate-500 mt-1">
                    Manage companies, projects, Company Admins, Project Admins, and platform governance.
                  </p>
                </div>

                <div className="flex flex-wrap xl:flex-nowrap items-center gap-2 shrink-0">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      openCompanyAdminInviteModal('')
                    }}
                    className="border-slate-300 text-slate-700 hover:bg-slate-100 text-xs h-9 px-3.5 gap-2 font-semibold rounded-lg shadow-xs"
                  >
                    <UserCheck className="w-4 h-4 text-amber-600" />
                    Invite Admin
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setIsGlobalModalAction(true);
                      setReturnToModalAfterAction(false);
                      setModalTargetCompanyId('');
                      setNewProject({ name: '', code: '', department: 'Finance & Accounting', description: '' });
                      setCreateProjAssignPa(false);
                      setShowCreateProjectModal(true);
                    }}
                    className="border-slate-300 text-slate-700 hover:bg-slate-100 text-xs h-9 px-3.5 gap-2 font-semibold rounded-lg shadow-xs"
                  >
                    <FolderKanban className="w-4 h-4 text-blue-600" />
                    Create Project
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => {
                      setReturnToModalAfterCompany(null);
                      setShowCreateCompanyModal(true);
                    }}
                    className="bg-[#165BAA] hover:bg-[#124a8a] text-white text-xs h-9 px-4 gap-2 font-bold rounded-lg shadow-sm transition-all"
                  >
                    <Plus className="w-4 h-4" />
                    Create Company
                  </Button>
                </div>
              </div>

              {/* 3 KPI Cards */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                <div
                  onClick={() => setActiveTab('companies')}
                  className="bg-white rounded-2xl p-6 border border-slate-200/90 shadow-xs hover:border-blue-400 hover:shadow-md transition-all cursor-pointer group"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Total Companies</span>
                    <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center group-hover:scale-110 transition-transform">
                      <Building2 className="w-5 h-5" />
                    </div>
                  </div>
                  <p className="text-3xl font-black text-slate-900 mt-3">{stats?.totalCompanies ?? companies.length}</p>
                  <p className="text-xs text-slate-500 font-medium mt-1 flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-emerald-500" />
                    {stats?.activeCompanies ?? companies.filter(c => c.isActive).length} active enterprise tenants
                  </p>
                </div>

                <div
                  onClick={() => setActiveTab('projects')}
                  className="bg-white rounded-2xl p-6 border border-slate-200/90 shadow-xs hover:border-indigo-400 hover:shadow-md transition-all cursor-pointer group"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Total Projects</span>
                    <div className="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center group-hover:scale-110 transition-transform">
                      <FolderKanban className="w-5 h-5" />
                    </div>
                  </div>
                  <p className="text-3xl font-black text-slate-900 mt-3">{stats?.totalProjects ?? 0}</p>
                  <p className="text-xs text-slate-500 font-medium mt-1 flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-blue-500" />
                    {stats?.activeProjects ?? 0} active project workspaces
                  </p>
                </div>

                <div
                  onClick={() => {
                    setActiveTab('access-invitations');
                    setAccessSubTab('admins');
                  }}
                  className="bg-white rounded-2xl p-6 border border-slate-200/90 shadow-xs hover:border-amber-400 hover:shadow-md transition-all cursor-pointer group"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Company Admins</span>
                    <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center group-hover:scale-110 transition-transform">
                      <ShieldCheck className="w-5 h-5" />
                    </div>
                  </div>
                  <p className="text-3xl font-black text-slate-900 mt-3">{stats?.totalAdmins ?? 0}</p>
                  <p className="text-xs text-slate-500 font-medium mt-1">
                    Tenant administrators across companies
                  </p>
                </div>
              </div>

              {/* Companies Registry Overview List */}
              <div className="space-y-4 pt-2">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-lg font-black text-slate-900 tracking-tight">Companies Registry</h2>
                    <p className="text-xs text-slate-500 font-medium">Enterprise companies registered in OptiNXT</p>
                  </div>
                  <span className="text-xs font-semibold text-slate-500">
                    Showing top {Math.min(5, companies.length)} of {companies.length}
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-3">
                  {companies.length === 0 ? (
                    <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center text-xs text-slate-400">
                      No companies configured yet.
                    </div>
                  ) : (
                    companies.slice(0, 5).map(c => {
                      const projCount = stats?.projectCountsMap[c._id] ?? 0;
                      const adminCount = stats?.adminCountsMap[c._id] ?? 0;

                      return (
                        <div
                          key={c._id}
                          className="bg-white rounded-2xl border border-slate-200/90 p-5 shadow-xs hover:border-slate-300 hover:shadow-sm transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                        >
                          <div className="flex items-center gap-4 min-w-0">
                            <div className="w-11 h-11 rounded-xl bg-gradient-to-tr from-blue-100 to-indigo-100 text-[#165BAA] font-extrabold flex items-center justify-center text-sm shrink-0 border border-blue-200/60 shadow-2xs">
                              {c.name.charAt(0)}
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <h3 className="text-sm font-extrabold text-slate-900 truncate">{c.name}</h3>
                                <span className="font-mono text-[10px] font-bold text-slate-600 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                                  {c.code}
                                </span>
                                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${c.isActive
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : 'bg-red-50 text-red-700 border-red-200'
                                  }`}>
                                  {c.isActive ? 'Active' : 'Inactive'}
                                </span>
                              </div>

                              <p className="text-xs text-slate-500 truncate mt-1">
                                {c.domain || c.description || 'Enterprise Multi-Tenant Environment'}
                              </p>

                              <div className="flex items-center gap-4 text-xs text-slate-600 font-medium mt-2">
                                <span className="flex items-center gap-1.5">
                                  <FolderKanban className="w-3.5 h-3.5 text-indigo-500" />
                                  <strong className="text-slate-900">{projCount}</strong> Projects
                                </span>
                                <span>•</span>
                                <span className="flex items-center gap-1.5">
                                  <ShieldCheck className="w-3.5 h-3.5 text-amber-500" />
                                  <strong className="text-slate-900">{adminCount}</strong> Admins
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                selectCompany(c);
                                setShowProjectsViewModal(true);
                              }}
                              className="text-xs h-8 px-3 gap-1.5 font-semibold border-slate-200 text-slate-700 hover:bg-slate-100"
                            >
                              Quick View
                            </Button>
                            <Button
                              size="sm"
                              onClick={() => openCompanyDetailsPage(c)}
                              className="bg-[#165BAA] hover:bg-[#124a8a] text-white text-xs h-8 px-3 gap-1.5 font-bold rounded-lg shadow-xs"
                            >
                              Manage Company
                              <ChevronRight className="w-3.5 h-3.5" />
                            </Button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                <div className="pt-2 flex justify-start">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setActiveTab('companies')}
                    className="text-xs font-bold text-blue-600 hover:text-blue-800 hover:bg-blue-50 px-3 gap-1.5"
                  >
                    View All Companies ({companies.length})
                    <ChevronRight className="w-3.5 h-3.5" />
                  </Button>
                </div>
              </div>
            </>
          )}

          {/* TAB 2: COMPANIES REGISTRY */}
          {activeTab === 'companies' && (
            <div className="space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h1 className="text-xl font-extrabold text-slate-900">Registered Companies</h1>
                  <p className="text-xs text-slate-500 mt-0.5">Comprehensive enterprise tenant organization registry</p>
                </div>
                <Button
                  size="sm"
                  onClick={() => setShowCreateCompanyModal(true)}
                  className="bg-[#165BAA] hover:bg-[#124a8a] text-white text-xs h-9 px-4 gap-1.5 font-bold rounded-lg shadow-sm"
                >
                  <Plus className="w-4 h-4" />
                  New Company
                </Button>
              </div>

              {/* Companies Table Container */}
              <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs divide-y divide-slate-100 overflow-hidden">
                {/* Search & Status Filter Bar */}
                <div className="p-4 bg-slate-50/50 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-3 flex-1 max-w-lg">
                    <div className="relative flex-1">
                      <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
                      <Input
                        placeholder="Search by company name or code..."
                        value={companySearchQuery}
                        onChange={e => {
                          setCompanySearchQuery(e.target.value);
                          setCompanyPage(1);
                        }}
                        className="pl-8 h-8 text-xs bg-white"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setIncludeArchived(prev => !prev);
                        setCompanyPage(1);
                      }}
                      className={`h-8 px-3 text-xs font-semibold rounded-lg border transition-colors ${includeArchived
                        ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                        : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'}`}
                    >
                      {includeArchived ? 'Hide Archived' : 'Show Archived'}
                    </button>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-xs text-slate-500 font-medium">
                      Total Companies: <strong className="text-slate-900 font-bold">{filteredCompanies.length}</strong>
                    </span>
                    <UniversalDownloadButton
                      isChart={false}
                      title="Companies Registry"
                      filename="companies-registry"
                      getData={() => filteredCompanies.map(c => ({
                        'Company Name': c.name,
                        'Company Code': c.code,
                        'Status': c.isActive ? 'Active' : 'Inactive',
                        'Company ID': c._id,
                        'Description': c.description || ''
                      }))}
                    />
                  </div>
                </div>

                {paginatedCompanies.length === 0 ? (
                  <div className="p-12 text-center text-xs text-slate-400">
                    No companies match your search or filter criteria.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    <AnimatePresence initial={false}>
                    {paginatedCompanies.map(c => {
                      const projCount = stats?.projectCountsMap[c._id] ?? 0;
                      const adminCount = stats?.adminCountsMap[c._id] ?? 0;
                      return (
                        <motion.div
                          key={c._id}
                          layout
                          initial={{ opacity: 0, y: reduceMotion ? 0 : 8 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, height: 0 }}
                          transition={{ duration: reduceMotion ? 0 : 0.22, ease: [0.2, 0.8, 0.2, 1] }}
                          className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 overflow-hidden hover:bg-slate-50 transition-colors"
                        >
                          <div className="flex items-center gap-3">
                            <div className="w-10 h-10 rounded-xl bg-blue-100 text-blue-700 font-bold flex items-center justify-center text-xs shrink-0">
                              {c.name.charAt(0)}
                            </div>
                            <div>
                              <div className="flex items-center gap-2">
                                <h4 className="text-sm font-bold text-slate-900">{c.name}</h4>
                                <span className="font-mono text-[10px] bg-slate-100 px-1.5 py-0.5 rounded border border-slate-200">
                                  {c.code}
                                </span>
                                <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold border ${c.isActive ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-red-50 text-red-700 border-red-200'
                                  }`}>
                                  {c.isActive ? 'Active' : 'Inactive'}
                                </span>
                              </div>
                              <p className="text-xs text-slate-500 mt-0.5">{c.domain || c.description || 'Enterprise Tenant'}</p>
                            </div>
                          </div>

                          <div className="flex items-center gap-4 text-xs font-semibold">
                            <span className="text-slate-600">{projCount} Projects</span>
                            <span className="text-slate-600">{adminCount} Admins</span>
                            {!c.isActive && (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => handleToggleCompanyStatus(c)}
                                className="text-xs h-8 px-3 gap-1 font-semibold border-emerald-200 text-emerald-700 hover:bg-emerald-50"
                              >
                                Reactivate
                              </Button>
                            )}
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                selectCompany(c);
                                setShowProjectsViewModal(true);
                              }}
                              className="text-xs h-8 px-3 gap-1 font-semibold border-slate-300"
                            >
                              Quick View
                            </Button>
                            <Button
                              size="sm"
                              onClick={() => openCompanyDetailsPage(c)}
                              className="bg-[#165BAA] hover:bg-[#124a8a] text-white text-xs h-8 px-3 gap-1 font-bold rounded-lg shadow-2xs"
                            >
                              Manage
                              <ChevronRight className="w-3.5 h-3.5" />
                            </Button>
                          </div>
                        </motion.div>
                      );
                    })}
                    </AnimatePresence>
                  </div>
                )}

                {/* Companies Pagination */}
                {totalCompanyPages > 1 && (
                  <div className="p-3 bg-slate-50 flex items-center justify-between text-xs text-slate-600">
                    <span>Page {companyPage} of {totalCompanyPages}</span>
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={companyPage <= 1}
                        onClick={() => setCompanyPage(p => Math.max(1, p - 1))}
                        className="h-7 text-xs px-2.5 gap-1"
                      >
                        <ChevronLeft className="w-3 h-3" /> Previous
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={companyPage >= totalCompanyPages}
                        onClick={() => setCompanyPage(p => Math.min(totalCompanyPages, p + 1))}
                        className="h-7 text-xs px-2.5 gap-1"
                      >
                        Next <ChevronRight className="w-3 h-3" />
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 2B: PROJECTS GOVERNANCE DIRECTORY (Super Admin In-App Only — No Employee Operational Workspace) */}
          {activeTab === 'projects' && (
            <div className="space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h1 className="text-xl font-extrabold text-slate-900 tracking-tight">Projects Governance</h1>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Create projects across corporate tenants and manage Project Admin access boundaries.
                  </p>
                </div>
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setIncludeArchived(prev => !prev)}
                    className={`h-9 px-3 text-xs font-semibold rounded-lg border transition-colors ${includeArchived
                      ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                      : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'}`}
                  >
                    {includeArchived ? 'Hide Archived' : 'Show Archived'}
                  </button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => openAssignProjectAdminModal(companies[0]?._id, 'new')}
                    disabled={companies.length === 0}
                    className="text-xs h-9 px-3.5 gap-1.5 font-semibold border-indigo-200 text-indigo-800 hover:bg-indigo-50"
                  >
                    <ShieldCheck className="w-4 h-4 text-indigo-600" />
                    Create Project Admin
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => {
                      setIsGlobalModalAction(true);
                      setReturnToModalAfterAction(false);
                      setModalTargetCompanyId('');
                      setNewProject({ name: '', code: '', department: 'Finance & Accounting', description: '' });
                      setCreateProjAssignPa(false);
                      setShowCreateProjectModal(true);
                    }}
                    className="bg-[#165BAA] hover:bg-[#124a8a] text-white text-xs h-9 px-4 gap-1.5 font-bold rounded-lg shadow-sm"
                  >
                    <Plus className="w-4 h-4" />
                    Create Project
                  </Button>
                </div>
              </div>

              {allCompanyProjects.length === 0 ? (
                <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center text-xs text-slate-400">
                  No companies or projects found. Create a company first to configure projects.
                </div>
              ) : (
                <div className="space-y-4">
                  <AnimatePresence initial={false}>
                  {allCompanyProjects.map(({ company, projects }) => (
                    <motion.div
                      key={company._id}
                      layout
                      initial={{ opacity: 0, y: reduceMotion ? 0 : 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, height: 0 }}
                      transition={{ duration: reduceMotion ? 0 : 0.22, ease: [0.2, 0.8, 0.2, 1] }}
                      className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden"
                    >
                      <div className="p-4 bg-slate-50/70 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5">
                          <Building2 className="w-4 h-4 text-[#165BAA]" />
                          <span className="font-bold text-slate-900 text-sm">{company.name}</span>
                          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-500">
                            {company.code}
                          </span>
                          <span className="text-[11px] text-slate-500">
                            ({projects.length} project{projects.length === 1 ? '' : 's'})
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => openCompanyDetailsPage(company, 'project-admins')}
                            className="text-xs h-8 px-3 gap-1 font-semibold border-indigo-200 text-indigo-700 hover:bg-indigo-50"
                          >
                            <ShieldCheck className="w-3.5 h-3.5" />
                            Manage Project Admins
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              selectCompany(company);
                              setIsGlobalModalAction(false);
                              setReturnToModalAfterAction(false);
                              setModalTargetCompanyId(company._id);
                              setNewProject({ name: '', code: '', department: 'Finance & Accounting', description: '' });
                              setCreateProjAssignPa(false);
                              setCreateProjPaUserId('');
                              setCreateProjPaName('');
                              setCreateProjPaEmail('');
                              setShowCreateProjectModal(true);
                            }}
                            className="text-xs h-8 px-3 gap-1 font-semibold"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            Add Project
                          </Button>
                        </div>
                      </div>
                      {projects.length === 0 ? (
                        <div className="p-6 text-xs text-slate-400">
                          No projects configured yet under {company.name}.
                        </div>
                      ) : (
                        <div className="divide-y divide-slate-100">
                          <AnimatePresence initial={false}>
                          {projects.map(p => (
                            <motion.div
                              key={p._id}
                              layout
                              initial={{ opacity: 0, y: reduceMotion ? 0 : 8 }}
                              animate={{ opacity: 1, y: 0 }}
                              exit={{ opacity: 0, height: 0 }}
                              transition={{ duration: reduceMotion ? 0 : 0.22, ease: [0.2, 0.8, 0.2, 1] }}
                              className="p-4 flex items-center justify-between gap-4 overflow-hidden text-xs hover:bg-slate-50/70"
                            >
                              <div>
                                <div className="flex items-center gap-2">
                                  <span className="font-bold text-slate-900">{p.name}</span>
                                  <span className="font-mono text-[10px] text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded border border-slate-200">
                                    {p.code}
                                  </span>
                                </div>
                                {p.department && <p className="text-[11px] text-slate-500 mt-0.5">Department: {p.department}</p>}
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => {
                                    selectCompany(company);
                                    setEditingProject(p);
                                    setIsGlobalModalAction(false);
                                    setModalTargetCompanyId(company._id);
                                    setNewProject({ name: p.name, code: p.code, department: p.department, description: p.description || '' });
                                    setCreateProjAssignPa(false);
                                    setShowCreateProjectModal(true);
                                  }}
                                  className="text-xs h-7 px-2.5 gap-1 border-slate-300 font-semibold text-slate-700 hover:bg-slate-50"
                                >
                                  <Edit2 className="w-3.5 h-3.5" />
                                  Edit
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => handleToggleProjectArchive(p, company)}
                                  className={`text-xs h-7 px-2.5 gap-1 font-semibold ${p.status === 'archived'
                                    ? 'border-emerald-200 text-emerald-700 hover:bg-emerald-50'
                                    : 'border-red-200 text-red-600 hover:bg-red-50'}`}
                                >
                                  {p.status === 'archived' ? 'Restore' : 'Archive'}
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => handleOpenProjectWorkspace(p, company)}
                                  className="text-xs h-7 px-3 gap-1.5 font-semibold text-blue-700 border-blue-200 hover:bg-blue-50"
                                >
                                  <ExternalLink className="w-3.5 h-3.5" />
                                  Launch Workspace
                                </Button>
                              </div>
                            </motion.div>
                          ))}
                          </AnimatePresence>
                        </div>
                      )}
                    </motion.div>
                  ))}
                  </AnimatePresence>
                </div>
              )}
            </div>
          )}

          {/* TAB 2B: SUPER ADMIN READ-ONLY PROJECT WORKSPACE INSPECTION */}
          {activeTab === 'project-inspection' && (
            <div className="space-y-6">
              {loadingInspection ? (
                <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center text-xs text-slate-500">
                  Loading read-only project workspace summary...
                </div>
              ) : !inspectedProjectData ? (
                <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center text-xs text-slate-400">
                  Project workspace data unavailable.
                </div>
              ) : (
                <>
                  {/* Read-Only Banner & Project Header */}
                  <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-indigo-50 text-indigo-800 border border-indigo-200">
                          <Eye className="w-3.5 h-3.5" />
                          Super Admin – Read Only
                        </span>
                        <span className="text-[11px] font-semibold text-slate-500">
                          Company: <strong className="text-slate-800">{inspectedProjectData.company?.name} ({inspectedProjectData.company?.code})</strong>
                        </span>
                      </div>
                      <div className="flex items-center gap-2.5">
                        <h1 className="text-xl font-black text-slate-900">{inspectedProjectData.project?.name}</h1>
                        <span className="font-mono text-xs font-bold bg-slate-100 text-slate-700 px-2 py-0.5 rounded border border-slate-200">
                          {inspectedProjectData.project?.code}
                        </span>
                        <span className="text-[10px] px-2.5 py-0.5 rounded-full font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 uppercase">
                          {inspectedProjectData.project?.status || 'active'}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500">
                        Department: <strong className="text-slate-700">{inspectedProjectData.project?.department}</strong>
                        {inspectedProjectData.project?.description ? ` — ${inspectedProjectData.project.description}` : ''}
                      </p>
                    </div>
                  </div>

                  {/* Aggregate KPIs */}
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                    <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs">
                      <span className="text-[11px] font-bold text-slate-500 uppercase">Total Project FTE</span>
                      <p className="text-2xl font-black text-[#165BAA] mt-2">{inspectedProjectData.summary?.totalFte ?? 0}</p>
                      <p className="text-[11px] text-slate-500 mt-1">Baseline: {inspectedProjectData.summary?.baselineHours ?? 160}h/mo</p>
                    </div>
                    <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs">
                      <span className="text-[11px] font-bold text-slate-500 uppercase">Total Monthly Hours</span>
                      <p className="text-2xl font-black text-slate-900 mt-2">{inspectedProjectData.summary?.totalHours ?? 0}</p>
                      <p className="text-[11px] text-slate-500 mt-1">{inspectedProjectData.summary?.totalActivities ?? 0} logged activities</p>
                    </div>
                    <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs">
                      <span className="text-[11px] font-bold text-slate-500 uppercase">Total Submissions</span>
                      <p className="text-2xl font-black text-slate-900 mt-2">{inspectedProjectData.summary?.totalSubmissions ?? 0}</p>
                      <p className="text-[11px] text-emerald-700 mt-1">{inspectedProjectData.summary?.approvedCount ?? 0} approved</p>
                    </div>
                    <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs">
                      <span className="text-[11px] font-bold text-slate-500 uppercase">Review Queue</span>
                      <p className="text-2xl font-black text-amber-600 mt-2">{inspectedProjectData.summary?.underReviewCount ?? 0}</p>
                      <p className="text-[11px] text-slate-500 mt-1">{inspectedProjectData.summary?.changesRequestedCount ?? 0} changes requested</p>
                    </div>
                  </div>

                  {/* Governance Info (Read-Only) */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-3">
                      <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wider">Assigned Project Admins</h3>
                      {(inspectedProjectData.governance?.projectAdmins || []).length === 0 ? (
                        <p className="text-xs text-slate-400">No Project Admins assigned to this project.</p>
                      ) : (
                        <div className="space-y-2">
                          {inspectedProjectData.governance.projectAdmins.map((pa: any) => (
                            <div key={pa._id} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between text-xs">
                              <span className="font-bold text-slate-800">{pa.name}</span>
                              <span className="text-slate-500 font-mono text-[11px]">{pa.email}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-3">
                      <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wider">Company Administrators</h3>
                      {(inspectedProjectData.governance?.companyAdmins || []).length === 0 ? (
                        <p className="text-xs text-slate-400">No Company Admins assigned.</p>
                      ) : (
                        <div className="space-y-2">
                          {inspectedProjectData.governance.companyAdmins.map((ca: any) => (
                            <div key={ca._id} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between text-xs">
                              <span className="font-bold text-slate-800">{ca.name}</span>
                              <span className="text-slate-500 font-mono text-[11px]">{ca.email}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Aggregate Analytics Tables (No Employee PII) */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                    <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-3">
                      <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wider">Aggregate FTE by Tower</h3>
                      {(inspectedProjectData.charts?.byTower || []).length === 0 ? (
                        <p className="text-xs text-slate-400">No aggregate tower metrics recorded yet.</p>
                      ) : (
                        <div className="divide-y divide-slate-100">
                          {inspectedProjectData.charts.byTower.map((t: any) => (
                            <div key={t.name} className="py-2.5 flex items-center justify-between text-xs">
                              <span className="font-semibold text-slate-800">{t.name}</span>
                              <span className="font-mono text-slate-600">{t.fte} FTE ({t.monthlyHours}h)</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-3">
                      <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wider">Top Process Activities (Aggregate)</h3>
                      {(inspectedProjectData.charts?.topActivities || []).length === 0 ? (
                        <p className="text-xs text-slate-400">No aggregate activity metrics recorded yet.</p>
                      ) : (
                        <div className="divide-y divide-slate-100">
                          {inspectedProjectData.charts.topActivities.map((a: any, idx: number) => (
                            <div key={`${a.name}-${idx}`} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                              <div className="min-w-0">
                                <p className="font-semibold text-slate-800 truncate">{a.name}</p>
                                <p className="text-[11px] text-slate-400 truncate">{a.tower} • {a.department}</p>
                              </div>
                              <span className="font-mono text-slate-600 shrink-0">{a.fte} FTE</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {/* TAB 3: DEDICATED COMPANY DETAILS PAGE */}
          {activeTab === 'company-details' && detailedCompany && (
            <div className="space-y-6">
              {/* Header card for the selected company */}
              <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="flex items-center gap-4">
                  <div className="w-14 h-14 rounded-2xl bg-gradient-to-tr from-[#165BAA] to-[#3B82F6] text-white font-black text-xl flex items-center justify-center shadow-md">
                    {detailedCompany.name.charAt(0)}
                  </div>
                  <div>
                    <div className="flex items-center gap-2.5">
                      <h1 className="text-xl font-black text-slate-900 tracking-tight">{detailedCompany.name}</h1>
                      <span className="font-mono text-xs font-bold bg-slate-100 text-slate-700 px-2 py-0.5 rounded border border-slate-200">
                        {detailedCompany.code}
                      </span>
                      <span className={`text-[10px] px-2.5 py-0.5 rounded-full font-bold border ${detailedCompany.isActive ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-red-50 text-red-700 border-red-200'
                        }`}>
                        {detailedCompany.isActive ? 'Active Enterprise Tenant' : 'Inactive'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 mt-1">
                      {detailedCompany.domain ? `Domain: ${detailedCompany.domain}` : detailedCompany.description || 'Dedicated multi-tenant company partition'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setEditingCompanyId(detailedCompany._id);
                      setNewCompany({ name: detailedCompany.name, code: detailedCompany.code, description: detailedCompany.description || '', domain: detailedCompany.domain || '' });
                      setReturnToModalAfterCompany(null);
                      setShowCreateCompanyModal(true);
                    }}
                    className="text-xs h-9 px-3.5 gap-1.5 font-bold border-slate-300 text-slate-700"
                  >
                    <Edit2 className="w-4 h-4 text-blue-600" />
                    Edit Company
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      openCompanyAdminInviteModal(detailedCompany._id)
                    }}
                    className="text-xs h-9 px-3.5 gap-1.5 font-bold border-slate-300 text-slate-700"
                  >
                    <UserPlus className="w-4 h-4 text-amber-600" />
                    Invite Admin
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => {
                      setIsGlobalModalAction(false);
                      setReturnToModalAfterAction(false);
                      setModalTargetCompanyId(detailedCompany._id);
                      setNewProject({ name: '', code: '', department: 'Finance & Accounting', description: '' });
                      setShowCreateProjectModal(true);
                    }}
                    className="bg-[#165BAA] hover:bg-[#124a8a] text-white text-xs h-9 px-4 gap-1.5 font-bold rounded-lg shadow-sm"
                  >
                    <Plus className="w-4 h-4" />
                    Add Project
                  </Button>
                </div>
              </div>

              {/* Sub-navigation for Company Details */}
              <div className="flex items-center gap-2 border-b border-slate-200 pb-2 overflow-x-auto">
                {[
                  { id: 'overview', label: 'Overview' },
                  { id: 'projects', label: `Projects (${companyProjects.length})` },
                  { id: 'admins', label: `Administrators (${companyAdmins.length})` },
                  {
                    id: 'project-admins',
                    label: `Project Admins (${companyProjectAdmins.filter(pa => pa.isActive && pa.assignedProjects.length > 0).length})`
                  },
                  { id: 'users', label: 'Governance Accounts' },
                  { id: 'invitations', label: 'Invitations' },
                  { id: 'settings', label: 'Company Settings' }
                ].map(tab => (
                  <button
                    key={tab.id}
                    onClick={() => setCompanyDetailsTab(tab.id as any)}
                    className={`px-3 py-2 text-xs font-bold rounded-lg transition-all whitespace-nowrap ${companyDetailsTab === tab.id
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                      }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {/* SECTION: Overview */}
              {companyDetailsTab === 'overview' && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                  <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs">
                    <span className="text-xs font-bold text-slate-500 uppercase">Configured Workspaces</span>
                    <p className="text-2xl font-black text-slate-900 mt-2">{companyProjects.length}</p>
                    <p className="text-xs text-slate-500 mt-1">Dedicated WDT & FTE analytics boundaries</p>
                  </div>
                  <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs">
                    <span className="text-xs font-bold text-slate-500 uppercase">Assigned Admins</span>
                    <p className="text-2xl font-black text-slate-900 mt-2">{companyAdmins.length}</p>
                    <p className="text-xs text-slate-500 mt-1">Delegated company administrators</p>
                  </div>
                  <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs">
                    <span className="text-xs font-bold text-slate-500 uppercase">Tenant Status</span>
                    <p className="text-2xl font-black text-emerald-600 mt-2">{detailedCompany.isActive ? 'Active' : 'Suspended'}</p>
                    <p className="text-xs text-slate-500 mt-1">Tenant ID: {detailedCompany._id}</p>
                  </div>
                </div>
              )}

              {/* SECTION: Projects */}
              {companyDetailsTab === 'projects' && (
                <div className="bg-white rounded-2xl border border-slate-200 shadow-xs divide-y divide-slate-100 overflow-hidden">
                  <div className="p-4 bg-slate-50/50 flex items-center justify-between">
                    <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                      Projects Scoped to {detailedCompany.name} ({companyProjects.length})
                    </h3>
                    <Button
                      size="sm"
                      onClick={() => {
                        setIsGlobalModalAction(false);
                        setReturnToModalAfterAction(false);
                        setModalTargetCompanyId(detailedCompany._id);
                        setNewProject({ name: '', code: '', department: 'Finance & Accounting', description: '' });
                        setCreateProjAssignPa(false);
                        setCreateProjPaUserId('');
                        setCreateProjPaName('');
                        setCreateProjPaEmail('');
                        setShowCreateProjectModal(true);
                      }}
                      className="bg-[#165BAA] hover:bg-[#124a8a] text-white text-xs h-8 px-3 gap-1 font-semibold"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Project
                    </Button>
                  </div>

                  {companyProjects.length === 0 ? (
                    <div className="p-12 text-center text-xs text-slate-400">
                      No projects configured yet under this company.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {companyProjects.map(p => (
                        <div key={p._id} className="p-4 flex items-center justify-between gap-4 text-xs hover:bg-slate-50">
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="font-bold text-slate-900 text-sm">{p.name}</span>
                              <span className="font-mono text-[10px] text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded border border-slate-200">
                                {p.code}
                              </span>
                            </div>
                            {p.department && (
                              <p className="text-slate-500 text-xs mt-0.5">Department: {p.department}</p>
                            )}
                            {p.description && (
                              <p className="text-slate-400 text-xs mt-0.5">{p.description}</p>
                            )}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setEditingProject(p);
                                setIsGlobalModalAction(false);
                                setModalTargetCompanyId(detailedCompany._id);
                                setNewProject({ name: p.name, code: p.code, department: p.department, description: p.description || '' });
                                setCreateProjAssignPa(false);
                                setShowCreateProjectModal(true);
                              }}
                              className="text-xs h-8 px-2.5 gap-1 border-slate-300 font-semibold text-slate-700 hover:bg-slate-50"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                              Edit
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => handleToggleProjectArchive(p, detailedCompany)}
                              className={`text-xs h-8 px-2.5 gap-1 font-semibold ${p.status === 'archived'
                                ? 'border-emerald-200 text-emerald-700 hover:bg-emerald-50'
                                : 'border-red-200 text-red-600 hover:bg-red-50'}`}
                            >
                              {p.status === 'archived' ? 'Restore' : 'Archive'}
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => handleOpenProjectWorkspace(p, detailedCompany)}
                              className="text-xs h-8 px-3 gap-1.5 font-semibold text-blue-700 border-blue-200 hover:bg-blue-50"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                              Launch Workspace
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* SECTION: Administrators */}
              {companyDetailsTab === 'admins' && (
                <div className="bg-white rounded-2xl border border-slate-200 shadow-xs divide-y divide-slate-100 overflow-hidden">
                  <div className="p-4 bg-slate-50/50 flex items-center justify-between">
                    <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                      Company Administrators for {detailedCompany.name} ({companyAdmins.length})
                    </h3>
                    <Button
                      size="sm"
                      onClick={() => {
                        openCompanyAdminInviteModal(detailedCompany._id)
                      }}
                      className="bg-[#165BAA] hover:bg-[#124a8a] text-white text-xs h-8 px-3 gap-1 font-semibold"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      Invite Admin
                    </Button>
                  </div>

                  {companyAdmins.length === 0 ? (
                    <div className="p-12 text-center text-xs text-slate-400">
                      No administrators assigned yet. Platform Super Admin retains master control.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {companyAdmins.map(a => (
                        <div key={a._id} className="p-4 flex items-center justify-between text-xs hover:bg-slate-50">
                          <div className="flex items-center gap-3">
                            <div className="w-9 h-9 rounded-full bg-blue-100 text-blue-800 font-bold flex items-center justify-center text-xs">
                              {a.userId?.name?.charAt(0) || 'A'}
                            </div>
                            <div>
                              <p className="font-bold text-slate-900 text-sm leading-tight">{a.userId?.name || 'Administrator'}</p>
                              <p className="text-xs text-slate-500 leading-tight mt-0.5">{a.userId?.email}</p>
                            </div>
                          </div>

                          <div className="flex items-center gap-3">
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${a.isActive ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-red-50 text-red-700 border-red-200'
                              }`}>
                              {a.isActive ? 'Active Admin' : 'Deactivated'}
                            </span>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => handleToggleAdminStatus(detailedCompany._id, a._id, a.isActive)}
                              className="text-xs h-7 px-2.5 font-semibold"
                            >
                              {a.isActive ? 'Deactivate' : 'Reactivate'}
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setAdminToReplace({ company: detailedCompany, admin: a });
                                setShowReplaceAdminModal(true);
                              }}
                              className="text-xs h-7 px-2.5 font-semibold text-blue-600 border-blue-200 hover:bg-blue-50"
                            >
                              Replace
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* SECTION: Project Admins (Project-Level Access Control) */}
              {companyDetailsTab === 'project-admins' && (
                <div className="bg-white rounded-2xl border border-slate-200 shadow-xs divide-y divide-slate-100 overflow-hidden">
                  <div className="p-4 bg-slate-50/50 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                        <ShieldCheck className="w-4 h-4 text-[#165BAA]" />
                        Project Admins for {detailedCompany.name} ({companyProjectAdmins.filter(pa => pa.isActive && pa.assignedProjects.length > 0).length})
                      </h3>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Super Admin only. Assign existing users or new accounts to one or multiple specific projects without altering global roles or other projects.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setShowRevokedPas(prev => !prev)}
                        className={`h-8 px-3 text-xs font-semibold rounded-lg border transition-colors ${showRevokedPas
                          ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                          : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'}`}
                      >
                        {showRevokedPas ? 'Hide Revoked' : 'Show Revoked'}
                      </button>
                      <Button
                        size="sm"
                        onClick={() => openAssignProjectAdminModal(detailedCompany._id, 'existing', true)}
                        className="bg-[#165BAA] hover:bg-[#124a8a] text-white text-xs h-8 px-3 gap-1 font-semibold"
                      >
                        <UserPlus className="w-3.5 h-3.5" />
                        Assign Project Admin
                      </Button>
                    </div>
                  </div>

                  {loadingProjectAdmins ? (
                    <div className="p-10 text-center text-xs text-slate-400">
                      Loading project admin assignments...
                    </div>
                  ) : visibleProjectAdmins.length === 0 ? (
                    <div className="p-12 text-center space-y-2">
                      <p className="text-xs text-slate-500 font-medium">
                        {showRevokedPas && companyProjectAdmins.length > 0
                          ? `No active Project Admins for ${detailedCompany.name}.`
                          : `No Project Admins assigned yet for ${detailedCompany.name}.`}
                      </p>
                      <p className="text-[11px] text-slate-400">
                        Use "Assign Project Admin" above to grant an existing user or new account Project Admin access to selected projects.
                      </p>
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {paActivationResult && (
                        <div className={`p-4 text-xs flex flex-col gap-2 ${paActivationResult.emailSent
                          ? 'bg-emerald-50/80 text-emerald-900 border-b border-emerald-200'
                          : 'bg-blue-50/80 text-slate-900 border-b border-blue-200'
                          }`}>
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex items-start gap-2">
                              <CheckCircle2 className={`w-4 h-4 shrink-0 mt-0.5 ${paActivationResult.emailSent ? 'text-emerald-600' : 'text-blue-600'}`} />
                              <div>
                                <p className="font-bold">{paActivationResult.message}</p>
                                {paActivationResult.expiresAt && (
                                  <p className="text-[11px] opacity-80 mt-0.5">
                                    Invitation expires on {new Date(paActivationResult.expiresAt).toLocaleString()}.
                                  </p>
                                )}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => setPaActivationResult(null)}
                              className="text-slate-400 hover:text-slate-700 p-0.5"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          {paActivationResult.activationLink && (
                            <div className="flex items-center gap-2 pl-6"><span className="text-[11px] font-bold shrink-0">Fallback link</span>
                              <input
                                type="text"
                                readOnly
                                value={paActivationResult.activationLink}
                                className="flex-1 h-8 px-2.5 text-[11px] font-mono bg-white border border-blue-300 rounded-lg text-slate-700"
                              />
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => copyToClipboard(paActivationResult.activationLink!, `pa-${paActivationResult.userId}`)}
                                className="h-8 text-[11px] px-2.5 gap-1 bg-white border-blue-300 text-blue-900 hover:bg-blue-100 font-semibold"
                              >
                                <Copy className="w-3 h-3" />
                                {copiedInviteId === `pa-${paActivationResult.userId}` ? 'Copied!' : 'Copy fallback link'}
                              </Button>
                            </div>
                          )}
                        </div>
                      )}
                      {visibleProjectAdmins.map(pa => (
                        <div key={pa.user._id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs hover:bg-slate-50/70">
                          <div className="space-y-2 flex-1">
                            <div className="flex flex-wrap xl:flex-nowrap items-center gap-2 shrink-0">
                              <div className="w-9 h-9 rounded-full bg-indigo-100 text-indigo-800 font-bold flex items-center justify-center text-xs shrink-0">
                                {pa.user.name?.charAt(0)?.toUpperCase() || 'P'}
                              </div>
                              <div>
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-bold text-slate-900 text-sm leading-tight">
                                    {pa.user.name}
                                  </span>
                                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${pa.isActive && pa.assignedProjects.length > 0
                                    ? pa.accountStatus === 'pending_activation'
                                      ? 'bg-amber-50 text-amber-700 border-amber-200'
                                      : pa.accountStatus === 'password_change_required'
                                        ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                                        : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : 'bg-red-50 text-red-700 border-red-200'
                                    }`}>
                                    {pa.isActive && pa.assignedProjects.length > 0
                                      ? pa.accountStatus === 'pending_activation'
                                        ? 'Pending Activation'
                                        : pa.accountStatus === 'password_change_required'
                                          ? 'Password Change Required'
                                          : 'Active Project Admin'
                                      : 'Revoked'}
                                  </span>
                                  {pa.canCreateProjects && (
                                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200">
                                      Can Create Projects
                                    </span>
                                  )}
                                </div>
                                <p className="text-xs text-slate-500 mt-0.5">{pa.user.email}</p>
                                {pa.accountStatus === 'password_change_required' && (
                                  <p className="text-[11px] mt-1 font-medium text-indigo-700">
                                    Temporary password issued — user will be required to set a permanent password on first login.
                                  </p>
                                )}
                                {pa.accountStatus === 'pending_activation' && pa.pendingActivation && !isProjectAdminRevoked(pa) && (
                                  <p className={`text-[11px] mt-1 font-medium ${pa.pendingActivation.deliveryStatus === 'email_sent'
                                    ? 'text-emerald-700'
                                    : 'text-blue-700'
                                    }`}>
                                    {pa.pendingActivation.deliveryStatus === 'email_sent'
                                      ? `Activation email dispatched${pa.pendingActivation.sentAt ? ` on ${new Date(pa.pendingActivation.sentAt).toLocaleString()}` : ''} — awaiting password setup.`
                                      : `Invitation pending setup${pa.pendingActivation.expiresAt ? ` (expires ${new Date(pa.pendingActivation.expiresAt).toLocaleDateString()})` : ''} — resend anytime.`}
                                  </p>
                                )}
                              </div>
                            </div>

                            <div className="pl-11">
                              <p className="text-[11px] font-semibold text-slate-500 mb-1.5">
                                Assigned Projects ({pa.assignedProjects.length} of {companyProjects.length}):
                              </p>
                              {pa.assignedProjects.length === 0 ? (
                                <span className="text-[11px] text-slate-400 italic">No active projects assigned</span>
                              ) : (
                                <div className="flex flex-wrap gap-1.5">
                                  {pa.assignedProjects.map(proj => (
                                    <span
                                      key={proj._id}
                                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-50 text-blue-800 border border-blue-200 text-[11px] font-semibold"
                                    >
                                      <FolderKanban className="w-3 h-3 text-blue-600" />
                                      <span>{proj.name}</span>
                                      <span className="text-[10px] font-mono text-blue-500">({proj.code})</span>
                                      <button
                                        type="button"
                                        title={`Remove access to ${proj.name}`}
                                        onClick={() => handleQuickRemoveSingleProject(pa, proj._id, proj.name)}
                                        className="ml-0.5 text-blue-500 hover:text-red-600 rounded p-0.5 transition-colors"
                                      >
                                        <X className="w-3 h-3" />
                                      </button>
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0 pl-11 sm:pl-0">
                            {pa.accountStatus === 'pending_activation' && pa.isActive && pa.assignedProjects.length > 0 && (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={resendingActivationUserId === pa.user._id}
                                onClick={() => handleResendProjectAdminActivation(pa)}
                                className="text-xs h-8 px-3 font-semibold text-blue-700 border-blue-200 bg-blue-50/50 hover:bg-blue-100 gap-1"
                              >
                                <RefreshCw className={`w-3.5 h-3.5 ${resendingActivationUserId === pa.user._id ? 'animate-spin' : ''}`} />
                                {resendingActivationUserId === pa.user._id ? 'Sending...' : 'Resend Invitation'}
                              </Button>
                            )}
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => openEditProjectAdminModal(pa)}
                              className="text-xs h-8 px-3 font-semibold text-blue-700 border-blue-200 hover:bg-blue-50 gap-1"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                              Edit Projects
                            </Button>
                            {isProjectAdminRevoked(pa) ? (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => openEditProjectAdminModal(pa)}
                                className="text-xs h-8 px-3 font-semibold text-emerald-700 border-emerald-200 hover:bg-emerald-50 gap-1"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Reactivate
                              </Button>
                            ) : (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => handleRevokeAllProjectAdminAccess(pa)}
                                className="text-xs h-8 px-3 font-semibold text-red-600 border-red-200 hover:bg-red-50 gap-1"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                Revoke All
                              </Button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* SECTION: Users & Roles (Scoped to Company) */}
              {companyDetailsTab === 'users' && (
                <div className="space-y-4">
                  <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
                    <p className="text-xs text-slate-600">
                      Showing users with assigned memberships in <strong className="text-slate-900">{detailedCompany.name}</strong>.
                    </p>
                  </div>
                  {/* Users table filtered to this company */}
                  <div className="bg-white rounded-2xl border border-slate-200 shadow-xs divide-y divide-slate-100 overflow-hidden">
                    <div className="divide-y divide-slate-100">
                      {usersList
                        .filter(u => u.companyMemberships?.some(cm => cm.companyId === detailedCompany._id) || u.projectMemberships?.some(pm => pm.companyId === detailedCompany._id))
                        .map(u => (
                          <div key={u._id} className="p-4 flex items-center justify-between text-xs hover:bg-slate-50">
                            <div>
                              <p className="font-bold text-slate-900 text-sm">{u.name}</p>
                              <p className="text-slate-500">{u.email} • Role: <strong className="uppercase">{u.role}</strong></p>
                            </div>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => setSelectedUserForDetails(u)}
                              className="text-xs h-7 px-2.5"
                            >
                              Inspect Details
                            </Button>
                          </div>
                        ))}
                    </div>
                  </div>
                </div>
              )}

              {/* SECTION: Invitations (Scoped to Company) */}
              {companyDetailsTab === 'invitations' && (
                <div className="bg-white rounded-2xl border border-slate-200 shadow-xs divide-y divide-slate-100 overflow-hidden">
                  <div className="p-4 bg-slate-50/50 flex items-center justify-between">
                    <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                      Invitations for {detailedCompany.name}
                    </h3>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {platformInvites
                      .filter(i => i.company && i.company._id === detailedCompany._id)
                      .map(inv => (
                        <div key={inv._id} className="p-4 flex items-center justify-between text-xs hover:bg-slate-50">
                          <div>
                            <p className="font-bold text-slate-900">{inv.name} ({inv.email})</p>
                            <p className="text-slate-500">Role: {inv.role.replace(/_/g, ' ')} • Status: {inv.status} • {inv.deliveryStatus === 'email_sent' ? 'Emailed' : inv.deliveryStatus === 'delivery_failed' ? 'Email failed' : 'Fallback link ready'} • Expires: {inv.expiresAt ? new Date(inv.expiresAt).toLocaleDateString() : '—'}</p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            {inv.status !== 'accepted' && inv.status !== 'revoked' && (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => handleResendInvite(inv._id, 'email', inv.email, inv.role, inv.company?.name || '', inv.project ? [`${inv.project.name} (${inv.project.code})`] : [])}
                                className="text-xs h-7 px-2.5 gap-1 border-slate-300 font-semibold text-blue-600 hover:bg-blue-50"
                              >
                                <RefreshCw className="w-3.5 h-3.5" />
                                Resend Email
                              </Button>
                            )}
                            {inv.inviteLink && (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => copyToClipboard(inv.inviteLink!, inv._id)}
                                className="text-xs h-7 px-2.5 gap-1"
                              >
                                Copy fallback link
                              </Button>
                            )}
                          </div>
                        </div>
                      ))}
                  </div>
                </div>
              )}

              {/* SECTION: Settings */}
              {companyDetailsTab === 'settings' && (
                <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs space-y-4">
                  <h3 className="text-sm font-bold text-slate-900">Company Status & Tenant Controls</h3>
                  <div className="flex items-center justify-between py-3 border-t border-slate-100">
                    <div>
                      <p className="text-xs font-bold text-slate-800">Tenant Active State</p>
                      <p className="text-xs text-slate-500">Deactivating a company blocks logins and access to all its projects.</p>
                    </div>
                    <Button
                      size="sm"
                      variant={detailedCompany.isActive ? 'destructive' : 'default'}
                      onClick={() => handleToggleCompanyStatus(detailedCompany)}
                      className="text-xs h-8 px-3 font-semibold"
                    >
                      {detailedCompany.isActive ? 'Deactivate Company' : 'Reactivate Company'}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 4: ACCESS & INVITATIONS (Users, Company Admins, Invitations) */}
          {(activeTab === 'access-invitations' || activeTab === 'invitations' || activeTab === 'admins' || activeTab === 'access') && (
            <div className="space-y-6">
              {/* Access & Invitations Navigation Sub-Tabs */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200">
                <div>
                  <h1 className="text-xl font-extrabold text-slate-900 tracking-tight">Access & Invitations</h1>
                  <p className="text-xs text-slate-500 mt-0.5">Manage governance accounts, company administrators, project administrators, and administrator invitations</p>
                </div>

                <div className="flex items-center gap-2 bg-slate-100 p-1 rounded-xl border border-slate-200">
                  <button
                    onClick={() => setAccessSubTab('users')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${accessSubTab === 'users'
                      ? 'bg-white text-blue-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                      }`}
                  >
                    Governance Accounts ({usersList.length})
                  </button>
                  <button
                    onClick={() => setAccessSubTab('admins')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${accessSubTab === 'admins'
                      ? 'bg-white text-blue-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                      }`}
                  >
                    Company Admins ({stats?.totalAdmins ?? 0})
                  </button>
                  <button
                    onClick={() => setAccessSubTab('invitations')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${accessSubTab === 'invitations'
                      ? 'bg-white text-blue-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                      }`}
                  >
                    Invitations ({platformInvites.length})
                  </button>
                </div>
              </div>

              {/* Sub-tab 1: Users & Roles (Full Searchable & Paginated Table) */}
              {accessSubTab === 'users' && (
                <div className="space-y-6">
                  {/* Summary Cards */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                    <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs">
                      <span className="text-xs font-bold text-slate-500 uppercase">Super Admins</span>
                      <p className="text-2xl font-black text-slate-900 mt-2">
                        {usersList.filter(u => u.role === 'super_admin').length || 1}
                      </p>
                      <p className="text-xs text-slate-500 mt-1">Platform-wide full access</p>
                    </div>
                    <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs">
                      <span className="text-xs font-bold text-slate-500 uppercase">Company Admins</span>
                      <p className="text-2xl font-black text-slate-900 mt-2">{stats?.totalAdmins ?? 0}</p>
                      <p className="text-xs text-slate-500 mt-1">Scoped tenant administrators</p>
                    </div>
                    <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs">
                      <span className="text-xs font-bold text-slate-500 uppercase">Project Admins</span>
                      <p className="text-2xl font-black text-slate-900 mt-2">
                        {usersList.filter(u => u.projectMemberships?.some(pm => pm.role === 'project_admin')).length}
                      </p>
                      <p className="text-xs text-slate-500 mt-1">Project-scoped administrators</p>
                    </div>
                  </div>

                  {/* Users Directory Table Container */}
                  <div className="bg-white rounded-2xl border border-slate-200 shadow-xs divide-y divide-slate-100 overflow-hidden">
                    {/* Filter & Search Bar */}
                    <div className="p-4 bg-slate-50/50 flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-3 flex-1">
                        <div className="relative w-64">
                          <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
                          <Input
                            placeholder="Search name, email, ID..."
                            value={userSearchQuery}
                            onChange={e => {
                              setUserSearchQuery(e.target.value);
                              setUserPage(1);
                            }}
                            className="pl-8 h-8 text-xs bg-white"
                          />
                        </div>

                        {/* Company Filter */}
                        <select
                          value={userCompanyFilter}
                          onChange={e => {
                            setUserCompanyFilter(e.target.value);
                            setUserPage(1);
                          }}
                          className="bper-select-filter min-w-[140px] text-xs rounded-lg border border-slate-300 bg-white text-slate-700 font-medium hover:border-slate-400 focus:border-blue-500"
                        >
                          <option value="all">All Companies</option>
                          {companies.map(c => (
                            <option key={c._id} value={c._id}>{c.name}</option>
                          ))}
                        </select>

                        {/* Role Filter */}
                        <select
                          value={userRoleFilter}
                          onChange={e => {
                            setUserRoleFilter(e.target.value);
                            setUserPage(1);
                          }}
                          className="bper-select-filter min-w-[110px] text-xs rounded-lg border border-slate-300 bg-white text-slate-700 font-medium hover:border-slate-400 focus:border-blue-500"
                        >
                          <option value="all">All Governance Roles</option>
                          <option value="super_admin">Super Admin</option>
                          <option value="admin">Company / Project Admin</option>
                        </select>

                        {/* Status Filter */}
                        <select
                          value={userStatusFilter}
                          onChange={e => {
                            setUserStatusFilter(e.target.value);
                            setUserPage(1);
                          }}
                          className="bper-select-filter min-w-[125px] text-xs rounded-lg border border-slate-300 bg-white text-slate-700 font-medium hover:border-slate-400 focus:border-blue-500"
                        >
                          <option value="all">All Statuses</option>
                          <option value="active">Active Only</option>
                          <option value="inactive">Deactivated Only</option>
                        </select>
                      </div>

                      <div className="flex items-center gap-3">
                        <span className="text-xs text-slate-500 font-medium">
                          Showing {filteredUsers.length} of {usersList.length} users
                        </span>
                        <UniversalDownloadButton
                          isChart={false}
                          title="Super Admin Users Directory"
                          filename="superadmin-users-directory"
                          getData={() => filteredUsers.map(u => ({
                            'Name': u.name,
                            'Email': u.email,
                            'Role': u.role,
                            'Status': u.isActive ? 'Active' : 'Inactive',
                            'Assigned Company': u.company?.name || 'Unassigned',
                            'Department': u.department || '—'
                          }))}
                        />
                      </div>
                    </div>

                    {/* Table View */}
                    <div className="bper-table-container border border-slate-200 rounded-xl overflow-x-auto shadow-2xs">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead className="bg-slate-50 text-slate-600 font-bold uppercase tracking-wider text-[11px] border-b border-slate-200">
                          <tr>
                            <th className="py-3.5 px-4 whitespace-nowrap">Full Name</th>
                            <th className="py-3.5 px-4 whitespace-nowrap">Email</th>
                            <th className="py-3.5 px-4 whitespace-nowrap">Company</th>
                            <th className="py-3.5 px-4 whitespace-nowrap">Project</th>
                            <th className="py-3.5 px-4 whitespace-nowrap">Role</th>
                            <th className="py-3.5 px-4 whitespace-nowrap">Account Status</th>
                            <th className="py-3.5 px-4 text-right whitespace-nowrap">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {paginatedUsers.length === 0 ? (
                            <tr>
                              <td colSpan={7} className="py-12 text-center text-slate-400">
                                No users match the selected search or filter criteria.
                              </td>
                            </tr>
                          ) : (
                            paginatedUsers.map(u => (
                              <tr key={u._id} className="hover:bg-slate-50/80 transition-colors">
                                <td className="py-3 px-4 font-bold text-slate-900 whitespace-nowrap">
                                  {u.name}
                                </td>
                                <td className="py-3 px-4 text-slate-600 font-mono text-[11px] whitespace-nowrap">
                                  {u.email}
                                </td>
                                <td className="py-3 px-4 text-slate-700 font-medium whitespace-nowrap">
                                  {u.primaryCompany || 'Unassigned'}
                                </td>
                                <td className="py-3 px-4 text-slate-600 whitespace-nowrap max-w-xs truncate">
                                  {u.primaryProject || 'Unassigned'}
                                </td>
                                <td className="py-3 px-4 whitespace-nowrap">
                                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200 uppercase">
                                    {u.role.replace(/_/g, ' ')}
                                  </span>
                                </td>
                                <td className="py-3 px-4 whitespace-nowrap">
                                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${u.isActive ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-red-50 text-red-700 border-red-200'
                                    }`}>
                                    {u.isActive ? 'Active' : 'Deactivated'}
                                  </span>
                                </td>
                                <td className="py-3 px-4 text-right whitespace-nowrap">
                                  <div className="flex items-center justify-end gap-1.5">
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      onClick={() => setSelectedUserForDetails(u)}
                                      className="h-7 text-xs px-2 text-blue-600 hover:text-blue-800 hover:bg-blue-50"
                                    >
                                      Details
                                    </Button>
                                    {u.role !== 'super_admin' && (
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        onClick={() => handleToggleUserStatus(u)}
                                        className={`h-7 text-[11px] px-2 font-semibold ${u.isActive ? 'text-red-600 border-red-200 hover:bg-red-50' : 'text-emerald-700 border-emerald-200 hover:bg-emerald-50'
                                          }`}
                                      >
                                        {u.isActive ? 'Deactivate' : 'Reactivate'}
                                      </Button>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>

                    {/* Pagination Bar */}
                    {totalUserPages > 1 && (
                      <div className="p-3 bg-slate-50 flex items-center justify-between text-xs text-slate-600">
                        <span>Page {userPage} of {totalUserPages}</span>
                        <div className="flex items-center gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={userPage <= 1}
                            onClick={() => setUserPage(p => Math.max(1, p - 1))}
                            className="h-7 text-xs px-2.5 gap-1"
                          >
                            <ChevronLeft className="w-3 h-3" /> Previous
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={userPage >= totalUserPages}
                            onClick={() => setUserPage(p => Math.min(totalUserPages, p + 1))}
                            className="h-7 text-xs px-2.5 gap-1"
                          >
                            Next <ChevronRight className="w-3 h-3" />
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Sub-tab 2: Company Administrators */}
              {accessSubTab === 'admins' && (
                <div className="space-y-6">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div>
                      <h1 className="text-xl font-extrabold text-slate-900">Company Administrators</h1>
                      <p className="text-xs text-slate-500 mt-0.5">Assigned tenant administrators managing projects and workforce access</p>
                    </div>
                    <Button
                      size="sm"
                      onClick={() => {
                        openCompanyAdminInviteModal('')
                      }}
                      className="bg-[#165BAA] hover:bg-[#124a8a] text-white text-xs h-9 px-4 gap-2 font-bold rounded-lg shadow-sm"
                    >
                      <UserPlus className="w-4 h-4" />
                      Invite Admin
                    </Button>
                  </div>

                  {/* Company Admins Container with Search */}
                  <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs divide-y divide-slate-100 overflow-hidden">
                    <div className="p-4 bg-slate-50/50 flex items-center justify-between gap-4">
                      <div className="relative w-80">
                        <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
                        <Input
                          placeholder="Search admin name, email, or company..."
                          value={adminSearchQuery}
                          onChange={e => {
                            setAdminSearchQuery(e.target.value);
                            setAdminPage(1);
                          }}
                          className="pl-8 h-8 text-xs bg-white"
                        />
                      </div>
                      <span className="text-xs text-slate-500 font-medium">
                        Total Admins: <strong className="text-slate-900">{filteredAdmins.length}</strong>
                      </span>
                    </div>

                    {paginatedAdmins.length === 0 ? (
                      <div className="p-12 text-center text-xs text-slate-400">
                        No company administrators found.
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-100">
                        {paginatedAdmins.map(item => (
                          <div key={item.admin._id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-slate-50 text-xs">
                            <div className="flex items-center gap-3">
                              <div className="w-9 h-9 rounded-full bg-blue-100 text-blue-800 font-bold flex items-center justify-center text-xs shrink-0">
                                {item.admin.userId?.name?.charAt(0) || 'A'}
                              </div>
                              <div>
                                <p className="font-bold text-slate-900 text-sm">{item.admin.userId?.name || 'Administrator'}</p>
                                <p className="text-slate-500 font-mono text-[11px]">{item.admin.userId?.email}</p>
                                <div className="flex items-center gap-2 mt-1">
                                  <span className="font-semibold text-slate-700 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                                    {item.company.name} ({item.company.code})
                                  </span>
                                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${item.admin.isActive ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-red-50 text-red-700 border-red-200'
                                    }`}>
                                    {item.admin.isActive ? 'Active Admin' : 'Deactivated'}
                                  </span>
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => handleToggleAdminStatus(item.company._id, item.admin._id, item.admin.isActive)}
                                className="h-7 text-xs px-2.5 font-semibold"
                              >
                                {item.admin.isActive ? 'Deactivate' : 'Reactivate'}
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => {
                                  setAdminToReplace(item);
                                  setShowReplaceAdminModal(true);
                                }}
                                className="h-7 text-xs px-2.5 font-semibold text-blue-600 border-blue-200 hover:bg-blue-50"
                              >
                                Replace
                              </Button>
                              <Button
                                size="sm"
                                onClick={() => openCompanyDetailsPage(item.company)}
                                className="h-7 text-xs px-2.5 font-semibold bg-[#165BAA] hover:bg-[#124a8a] text-white"
                              >
                                View Company
                              </Button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Pagination */}
                    {totalAdminPages > 1 && (
                      <div className="p-3 bg-slate-50 flex items-center justify-between text-xs text-slate-600">
                        <span>Page {adminPage} of {totalAdminPages}</span>
                        <div className="flex items-center gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={adminPage <= 1}
                            onClick={() => setAdminPage(p => Math.max(1, p - 1))}
                            className="h-7 text-xs px-2.5 gap-1"
                          >
                            <ChevronLeft className="w-3 h-3" /> Previous
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={adminPage >= totalAdminPages}
                            onClick={() => setAdminPage(p => Math.min(totalAdminPages, p + 1))}
                            className="h-7 text-xs px-2.5 gap-1"
                          >
                            Next <ChevronRight className="w-3 h-3" />
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Sub-tab 3: Invitations (Searchable & Paginated Table) */}
              {accessSubTab === 'invitations' && (
                <div className="space-y-6">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div>
                      <h1 className="text-xl font-extrabold text-slate-900">Administrator invitations</h1>
                      <p className="text-xs text-slate-500 mt-0.5">Send email invitations to Company Admins and Project Admins, one at a time or in bulk via CSV. Links expire after {inviteExpiryDays} days.</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2">
                        <Clock className="w-4 h-4 text-slate-400 shrink-0" />
                        <div className="leading-tight">
                          <Label htmlFor="invite-expiry-days" className="block text-[11px] font-bold text-slate-700">Invitation expiry</Label>
                          <span className="block text-[10px] text-slate-400">New and resent invitations</span>
                        </div>
                        <Input
                          id="invite-expiry-days"
                          type="number"
                          min={1}
                          max={365}
                          value={inviteExpiryDraft}
                          onChange={e => setInviteExpiryDraft(e.target.value)}
                          className="h-7 w-16 text-xs px-2"
                        />
                        <span className="text-[11px] text-slate-500">days</span>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={savingExpiry || inviteExpiryDraft === String(inviteExpiryDays)}
                          onClick={saveInviteExpiry}
                          className="h-7 px-2.5 text-[11px] font-semibold"
                        >
                          {savingExpiry ? 'Saving…' : 'Save'}
                        </Button>
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => openInviteModal({ mode: 'bulk' })}
                        className="bg-white text-xs h-9 px-4 gap-2 font-bold rounded-lg shadow-sm border-slate-300 text-slate-700 hover:bg-slate-50"
                      >
                        <Upload className="w-4 h-4" />
                        Invite by CSV
                      </Button>
                      <Button
                        size="sm"
                        onClick={() => openInviteModal({ mode: 'single' })}
                        className="bg-[#165BAA] hover:bg-[#124a8a] text-white text-xs h-9 px-4 gap-2 font-bold rounded-lg shadow-sm"
                      >
                        <UserPlus className="w-4 h-4" />
                        Invite administrator
                      </Button>
                    </div>
                  </div>

                  {/* Invitation Stats Bar */}
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                    <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
                      <span className="text-[11px] font-bold text-slate-400 uppercase">Total Invitations</span>
                      <p className="text-xl font-black text-slate-900 mt-1">{platformInvites.length}</p>
                    </div>
                    <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
                      <span className="text-[11px] font-bold text-slate-400 uppercase">Awaiting Acceptance</span>
                      <p className="text-xl font-black text-amber-600 mt-1">
                        {platformInvites.filter(i => i.registrationStatus === 'not_registered' && i.status !== 'revoked').length}
                      </p>
                    </div>
                    <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
                      <span className="text-[11px] font-bold text-slate-400 uppercase">Accepted Accounts</span>
                      <p className="text-xl font-black text-emerald-600 mt-1">
                        {platformInvites.filter(i => i.registrationStatus === 'registered').length}
                      </p>
                    </div>
                    <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
                      <span className="text-[11px] font-bold text-slate-400 uppercase">Revoked / Expired</span>
                      <p className="text-xl font-black text-slate-500 mt-1">
                        {platformInvites.filter(i => i.status === 'revoked' || (i.expiresAt && new Date() > new Date(i.expiresAt))).length}
                      </p>
                    </div>
                  </div>

                  {/* Invitations Table */}
                  <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs divide-y divide-slate-100 overflow-hidden">
                    <div className="p-4 bg-slate-50/50 flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-3 flex-1">
                        <div className="relative w-72">
                          <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
                          <Input
                            placeholder="Search email or recipient name..."
                            value={inviteSearchQuery}
                            onChange={e => {
                              setInviteSearchQuery(e.target.value);
                              setInvitePage(1);
                            }}
                            className="pl-8 h-8 text-xs bg-white"
                          />
                        </div>

                        {/* Status Filter */}
                        <select
                          value={inviteStatusFilter}
                          onChange={e => {
                            setInviteStatusFilter(e.target.value);
                            setUserPage(1);
                          }}
                          className="bper-select-filter min-w-[125px] text-xs rounded-lg border border-slate-300 bg-white text-slate-700 font-medium hover:border-slate-400 focus:border-blue-500"
                        >
                          <option value="all">All Statuses</option>
                          <option value="pending">Pending</option>
                          <option value="accepted">Accepted</option>
                          <option value="expired">Expired</option>
                          <option value="revoked">Revoked</option>
                          <option value="failed">Failed</option>
                        </select>

                        {/* Company Filter */}
                        <select
                          value={inviteCompanyFilter}
                          onChange={e => {
                            setInviteCompanyFilter(e.target.value);
                            setInvitePage(1);
                          }}
                          className="bper-select-filter min-w-[140px] text-xs rounded-lg border border-slate-300 bg-white text-slate-700 font-medium hover:border-slate-400 focus:border-blue-500"
                        >
                          <option value="all">All Companies</option>
                          {companies.map(c => (
                            <option key={c._id} value={c._id}>{c.name}</option>
                          ))}
                        </select>
                      </div>

                      <div className="flex items-center gap-2">
                        <span className="text-xs text-slate-500 font-medium">
                          Showing {filteredInvites.length} of {platformInvites.length}
                        </span>
                        <UniversalDownloadButton
                          isChart={false}
                          title="Platform Invitations Table"
                          filename="platform-invitations"
                          getData={() => filteredInvites.map(i => ({
                            'Email': i.email,
                            'Invited Role': i.role,
                            'Company': i.company?.name || 'Unassigned',
                            'Status': i.status,
                            'Registration Status': i.registrationStatus,
                            'Invited At': i.createdAt ? new Date(i.createdAt).toISOString() : '',
                            'Expires At': i.expiresAt ? new Date(i.expiresAt).toISOString() : ''
                          }))}
                        />
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={fetchPlatformInvites}
                          className="text-xs h-7 px-2.5 gap-1 border-slate-300 font-semibold"
                        >
                          <RefreshCw className="w-3 h-3" />
                          Refresh
                        </Button>
                      </div>
                    </div>

                    {loadingInvites ? (
                      <div className="p-12 text-center text-xs text-slate-400">Loading invitations...</div>
                    ) : paginatedInvites.length === 0 ? (
                      <div className="p-12 text-center text-xs text-slate-400">
                        No invitations match the selected criteria.
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-100">
                        {paginatedInvites.map(inv => {
                          const isExpired = inv.expiresAt && new Date() > new Date(inv.expiresAt);
                          const isAccepted = inv.registrationStatus === 'registered';
                          const isRevoked = inv.status === 'revoked' || inv.registrationStatus === 'revoked';

                          return (
                            <div key={inv._id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-slate-50 transition-colors text-xs">
                              <div className="space-y-1 min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <strong className="text-slate-900 font-bold">{inv.name}</strong>
                                  <span className="text-slate-500 font-mono text-[11px]">({inv.email})</span>
                                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200 uppercase">
                                    {inv.role.replace(/_/g, ' ')}
                                  </span>
                                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${isAccepted
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : isRevoked
                                      ? 'bg-red-50 text-red-700 border-red-200'
                                      : isExpired
                                        ? 'bg-slate-100 text-slate-600 border-slate-200'
                                        : 'bg-amber-50 text-amber-700 border-amber-200'
                                    }`}>
                                    {isAccepted ? 'Accepted' : isRevoked ? 'Revoked' : isExpired ? 'Expired' : 'Awaiting Acceptance'}
                                  </span>
                                </div>
                                <div className="flex items-center gap-3 text-slate-500 text-[11px]">
                                  {inv.company && <span>Company: <strong>{inv.company.name}</strong></span>}
                                  {inv.project && <span>Project: <strong>{inv.project.name}</strong></span>}
                                  <span>{inv.deliveryStatus === 'email_sent' ? 'Emailed' : inv.deliveryStatus === 'delivery_failed' ? 'Email failed' : inv.deliveryStatus === 'link_copied' ? 'Fallback link ready' : 'Not sent yet'}</span>
                                  <span>Invited: {new Date(inv.createdAt).toLocaleDateString()}</span>
                                  <span>Expires: {new Date(inv.expiresAt).toLocaleDateString()}</span>
                                </div>
                              </div>

                              <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
                                {!isAccepted && !isRevoked && inv.inviteLink && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => copyToClipboard(inv.inviteLink!, inv._id)}
                                    className="text-xs h-7 px-2.5 gap-1 border-slate-300 font-semibold"
                                  >
                                    {copiedInviteId === inv._id ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                                    {copiedInviteId === inv._id ? 'Copied' : 'Copy fallback link'}
                                  </Button>
                                )}
                                {!isAccepted && !isRevoked && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => handleResendInvite(inv._id, 'email', inv.email, inv.role, inv.company?.name || '', inv.project ? [`${inv.project.name} (${inv.project.code})`] : [])}
                                    className="text-xs h-7 px-2.5 gap-1 border-slate-300 font-semibold text-blue-600 hover:bg-blue-50"
                                  >
                                    <RefreshCw className="w-3 h-3" />
                                    Resend Email
                                  </Button>
                                )}
                                {!isAccepted && !isRevoked && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => handleRevokeInvite(inv._id)}
                                    className="text-xs h-7 px-2.5 gap-1 border-red-200 text-red-600 hover:bg-red-50 font-semibold"
                                  >
                                    <X className="w-3 h-3" />
                                    Revoke
                                  </Button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Pagination */}
                    {totalInvitePages > 1 && (
                      <div className="p-3 bg-slate-50 flex items-center justify-between text-xs text-slate-600">
                        <span>Page {invitePage} of {totalInvitePages}</span>
                        <div className="flex items-center gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={invitePage <= 1}
                            onClick={() => setInvitePage(p => Math.max(1, p - 1))}
                            className="h-7 text-xs px-2.5 gap-1"
                          >
                            <ChevronLeft className="w-3 h-3" /> Previous
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={invitePage >= totalInvitePages}
                            onClick={() => setInvitePage(p => Math.min(totalInvitePages, p + 1))}
                            className="h-7 text-xs px-2.5 gap-1"
                          >
                            Next <ChevronRight className="w-3 h-3" />
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 5: PLATFORM ACTIVITY LOGS */}
          {activeTab === 'logs' && (
            <div className="space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h1 className="text-xl font-extrabold text-slate-900">Platform Activity Logs</h1>
                  <p className="text-xs text-slate-500 mt-0.5">Immutable audit trail of actions taken across the platform</p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={fetchInitialData}
                  className="text-xs h-8.5 px-3 gap-1.5 border-slate-300 font-semibold"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Refresh Logs
                </Button>
              </div>

              <div className="bg-white rounded-2xl border border-slate-200 shadow-xs divide-y divide-slate-100 overflow-hidden">
                {activityLogs.length === 0 ? (
                  <div className="p-12 text-center text-xs text-slate-400">No activity logs recorded.</div>
                ) : (
                  activityLogs.map(log => (
                    <div key={log._id} className="p-4 flex items-start gap-4 hover:bg-slate-50 transition-colors">
                      <div className="w-9 h-9 rounded-xl bg-slate-100 flex items-center justify-center shrink-0 mt-0.5">
                        {getActivityIcon(log.action)}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs font-bold text-slate-900">{log.action.replace(/_/g, ' ')}</p>
                          <span className="text-[11px] text-slate-400 font-mono">
                            {new Date(log.createdAt).toLocaleString()}
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 mt-1 leading-relaxed">{log.description}</p>
                        {log.actor?.email && (
                          <p className="text-[10px] text-slate-400 mt-1">Actor: {log.actor.email}</p>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </main>
      </div>

      {/* MODAL 1: Create Company */}
      {showCreateCompanyModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full p-6 border border-slate-200 animate-fadeIn">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div>
                <h3 className="text-base font-extrabold text-slate-900">{editingCompanyId ? 'Edit Company' : 'Create New Company'}</h3>
                <p className="text-xs text-slate-500">{editingCompanyId ? 'Update this tenant’s details.' : 'Add an independent corporate tenant to the platform.'}</p>
              </div>
              <button
                onClick={() => {
                  setShowCreateCompanyModal(false);
                  setEditingCompanyId(null);
                  const targetModal = returnToModalAfterCompany;
                  setReturnToModalAfterCompany(null);
                  if (targetModal === 'create-project') setShowCreateProjectModal(true);
                  else if (targetModal === 'assign-admin') openCompanyAdminInviteModal(modalTargetCompanyId || undefined, { startAtForm: true });
                  else if (targetModal === 'assign-pa') setShowProjectAdminModal(true);
                  else if (targetModal === 'invite-modal') openInviteModal({ mode: inviteMode, startAtForm: true });
                }}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCreateCompany} className="space-y-4 py-4">
              <div className="space-y-1">
                <Label className="text-xs font-bold text-slate-700">Company Name *</Label>
                <Input
                  placeholder="e.g. Acme Corporation"
                  value={newCompany.name}
                  onChange={e => setNewCompany({ ...newCompany, name: e.target.value })}
                  required
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-bold text-slate-700">Company Code * (Unique Identifier)</Label>
                <Input
                  placeholder="e.g. ACME"
                  value={newCompany.code}
                  onChange={e => setNewCompany({ ...newCompany, code: e.target.value.toUpperCase() })}
                  readOnly={Boolean(editingCompanyId)}
                  required
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-bold text-slate-700">Corporate Domain (Optional)</Label>
                <Input
                  placeholder="e.g. acme.com"
                  value={newCompany.domain}
                  onChange={e => setNewCompany({ ...newCompany, domain: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-bold text-slate-700">Description</Label>
                <Input
                  placeholder="Brief business description"
                  value={newCompany.description}
                  onChange={e => setNewCompany({ ...newCompany, description: e.target.value })}
                />
              </div>
              <div className="flex justify-end gap-2 pt-4 border-t border-slate-100">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setShowCreateCompanyModal(false);
                    setEditingCompanyId(null);
                    const targetModal = returnToModalAfterCompany;
                    setReturnToModalAfterCompany(null);
                    if (targetModal === 'create-project') setShowCreateProjectModal(true);
                    else if (targetModal === 'assign-admin') openCompanyAdminInviteModal(modalTargetCompanyId || undefined, { startAtForm: true });
                    else if (targetModal === 'assign-pa') setShowProjectAdminModal(true);
                    else if (targetModal === 'invite-modal') openInviteModal({ mode: inviteMode, startAtForm: true });
                  }}
                  className="text-xs h-9"
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={submitting} className="bg-[#165BAA] hover:bg-[#124a8a] text-white text-xs h-9 font-semibold">
                  {submitting ? 'Saving...' : editingCompanyId ? 'Save Changes' : 'Create Company'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: Create Project */}
      {showCreateProjectModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full p-6 border border-slate-200 animate-fadeIn max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div>
                <h3 className="text-base font-extrabold text-slate-900">
                  {editingProject
                    ? `Edit Project: ${editingProject.name}`
                    : isGlobalModalAction
                      ? (modalTargetCompanyId ? `Create Project in ${companies.find(c => c._id === modalTargetCompanyId)?.name || 'Selected Company'}` : 'Create Project')
                      : `Create Project in ${companies.find(c => c._id === (modalTargetCompanyId || selectedCompany?._id))?.name || selectedCompany?.name || 'Company'}`}
                </h3>
                <p className="text-xs text-slate-500">Projects provide dedicated scoping for WDT and FTE analytics.</p>
              </div>
              <button
                onClick={() => {
                  setEditingProject(null);
                  setShowCreateProjectModal(false);
                  if (returnToModalAfterAction) setShowProjectsViewModal(true);
                }}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCreateProject} className="space-y-4 py-4">
              {/* Company Selection Dropdown for Global Action */}
              {isGlobalModalAction ? (
                <div className="space-y-1 bg-blue-50/50 p-3 rounded-xl border border-blue-100">
                  <Label className="text-xs font-bold text-slate-800 flex items-center justify-between">
                    <span>Target Company *</span>
                    <span className="text-[10px] text-blue-600 font-semibold uppercase tracking-wider">Required</span>
                  </Label>
                  <select
                    id="project-target-company-select"
                    value={modalTargetCompanyId}
                    onChange={e => {
                      const val = e.target.value;
                      if (val === '__create_new__') {
                        setReturnToModalAfterCompany('create-project');
                        setShowCreateProjectModal(false);
                        setShowCreateCompanyModal(true);
                        return;
                      }
                      setModalTargetCompanyId(val);
                      setCreateProjPaUserId('');
                    }}
                    required
                    className="w-full min-h-[38px] h-10 px-3 py-2 text-xs leading-normal rounded-lg border border-slate-300 bg-white text-slate-800 font-medium focus:ring-2 focus:ring-[#165BAA] focus:outline-none"
                  >
                    <option value="" disabled>-- Select a company --</option>
                    {companies.map(c => (
                      <option key={c._id} value={c._id}>
                        {c.name} ({c.code})
                      </option>
                    ))}
                    <option value="__create_new__">+ Create New Company</option>
                  </select>
                  {modalTargetCompanyId && (
                    <p className="text-[11px] text-blue-700 font-semibold mt-1">
                      Selected: {companies.find(c => c._id === modalTargetCompanyId)?.name}
                    </p>
                  )}
                </div>
              ) : (
                <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200 text-xs text-slate-600 flex items-center justify-between">
                  <span>Target Company:</span>
                  <span className="font-bold text-slate-900">
                    {companies.find(c => c._id === (modalTargetCompanyId || selectedCompany?._id))?.name || selectedCompany?.name}
                  </span>
                </div>
              )}

              <div className="space-y-1">
                <Label className="text-xs font-bold text-slate-700">Project Name *</Label>
                <Input
                  placeholder="e.g. Finance Operations 2026"
                  value={newProject.name}
                  onChange={e => {
                    const nextName = e.target.value;
                    const existingCodes = getProjectCodesForCompany(effectiveCompanyIdForProject);
                    const prevDerived = deriveProjectCode(newProject.name);
                    const prevAuto = uniquifyProjectCode(prevDerived, existingCodes);
                    const autoUntouched = !newProject.code || newProject.code === prevDerived || newProject.code === prevAuto;
                    setNewProject({
                      ...newProject,
                      name: nextName,
                      code: autoUntouched ? uniquifyProjectCode(deriveProjectCode(nextName), existingCodes) : newProject.code
                    });
                  }}
                  required
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-bold text-slate-700">Project Code (Auto-generated, Scoped to Company)</Label>
                <Input
                  placeholder="e.g. FIN_OPS"
                  value={newProject.code}
                  onChange={e => setNewProject({ ...newProject, code: e.target.value.toUpperCase() })}
                />
                {isProjectCodeDuplicate && (
                  <p className="text-[11px] text-red-600 font-semibold mt-1">This project code is already used in this company. Please choose another.</p>
                )}
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-bold text-slate-700">Department *</Label>
                <Input
                  placeholder="e.g. Finance & Accounting"
                  value={newProject.department}
                  onChange={e => setNewProject({ ...newProject, department: e.target.value })}
                  required
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-bold text-slate-700">Description</Label>
                <Input
                  placeholder="Operational scope of this project"
                  value={newProject.description}
                  onChange={e => setNewProject({ ...newProject, description: e.target.value })}
                />
              </div>

              {/* Optional Project Admin assignment strictly scoped to this newly created project */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
                <label className="flex items-center gap-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={createProjAssignPa}
                    onChange={e => setCreateProjAssignPa(e.target.checked)}
                    className="rounded border-slate-300 text-[#165BAA] focus:ring-[#165BAA]"
                  />
                  <div>
                    <span className="text-xs font-bold text-slate-800 block">
                      Assign / Create Project Admin for this project (Optional)
                    </span>
                    <span className="text-[11px] text-slate-500">
                      Grants access strictly to this newly created project only.
                    </span>
                  </div>
                </label>

                {createProjAssignPa && (
                  <div className="space-y-3 pt-2 border-t border-slate-200/80">
                    <div className="grid grid-cols-2 gap-2 p-1 bg-slate-200/60 rounded-lg">
                      <button
                        type="button"
                        onClick={() => {
                          setCreateProjPaSource('existing');
                          setCreateProjPaName('');
                          setCreateProjPaEmail('');
                        }}
                        className={`py-1 px-2 rounded text-[11px] font-bold transition-all ${createProjPaSource === 'existing' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600'
                          }`}
                      >
                        Existing User Account
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCreateProjPaSource('new');
                          setCreateProjPaUserId('');
                        }}
                        className={`py-1 px-2 rounded text-[11px] font-bold transition-all ${createProjPaSource === 'new' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600'
                          }`}
                      >
                        Create New Account
                      </button>
                    </div>

                    {createProjPaSource === 'existing' ? (
                      <div className="space-y-2">
                        <select
                          value={createProjPaUserId}
                          onChange={e => setCreateProjPaUserId(e.target.value)}
                          disabled={isGlobalModalAction && (!modalTargetCompanyId || modalTargetCompanyId === '__create_new__')}
                          className="w-full min-h-[38px] h-10 px-3 py-2 text-xs leading-normal border border-slate-300 rounded-lg bg-white text-slate-800 font-medium focus:outline-none focus:ring-2 focus:ring-[#165BAA] disabled:bg-slate-100 disabled:text-slate-500"
                        >
                          <option value="">
                            {isGlobalModalAction && (!modalTargetCompanyId || modalTargetCompanyId === '__create_new__')
                              ? '-- Select a Target Company above first --'
                              : '-- Select an existing user --'}
                          </option>
                          {createProjPaCandidates.map(u => (
                            <option key={u._id} value={u._id}>
                              {u.name} ({u.email}) — {u.role}
                            </option>
                          ))}
                        </select>
                        {createProjPaCandidates.length === 0 && !(isGlobalModalAction && (!modalTargetCompanyId || modalTargetCompanyId === '__create_new__')) && (
                          <p className="text-[11px] text-slate-400">No existing users found for this company.</p>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <Input
                            placeholder="Full Name *"
                            value={createProjPaName}
                            onChange={e => setCreateProjPaName(e.target.value)}
                          />
                          <Input
                            type="email"
                            placeholder="Work Email *"
                            value={createProjPaEmail}
                            onChange={e => setCreateProjPaEmail(e.target.value)}
                          />
                        </div>
                        <div className="p-2.5 rounded-lg border border-blue-200 bg-blue-50/70 text-[11px] text-blue-900 flex items-start gap-2">
                          <Mail className="w-3.5 h-3.5 text-blue-600 shrink-0 mt-0.5" />
                          <p className="leading-relaxed">
                            We’ll email a secure sign-in link that expires in {inviteExpiryDays} days so the Project Admin can set their own password. If email isn’t available, you’ll get a fallback link to copy and share.
                          </p>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-4 border-t border-slate-100">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setShowCreateProjectModal(false);
                    if (returnToModalAfterAction) setShowProjectsViewModal(true);
                  }}
                  className="text-xs h-9"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={submitting || (isGlobalModalAction && !modalTargetCompanyId) || isProjectCodeDuplicate}
                  className="bg-[#165BAA] hover:bg-[#124a8a] text-white text-xs h-9 font-semibold disabled:opacity-50"
                >
                  {submitting ? 'Saving...' : editingProject ? 'Save Changes' : 'Create Project'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 4: Quick Manage Company & Workspaces Modal */}
      {showProjectsViewModal && selectedCompany && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="bg-white rounded-2xl shadow-2xl max-w-2xl w-full p-6 border border-slate-200 animate-fadeIn space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-blue-100 text-[#165BAA] font-bold flex items-center justify-center text-sm">
                  {selectedCompany.name.charAt(0)}
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-slate-900">{selectedCompany.name}</h3>
                  <p className="text-xs text-slate-500 font-medium">Quick Summary & Management Modal</p>
                </div>
              </div>
              <button onClick={() => setShowProjectsViewModal(false)} className="text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Configured Projects */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                  Configured Projects ({companyProjects.length})
                </h4>
                <Button
                  size="sm"
                  onClick={() => {
                    setIsGlobalModalAction(false);
                    setReturnToModalAfterAction(true);
                    setModalTargetCompanyId(selectedCompany._id);
                    setShowProjectsViewModal(false);
                    setShowCreateProjectModal(true);
                  }}
                  disabled={!selectedCompany.isActive}
                  className="bg-[#165BAA] hover:bg-[#124a8a] text-white text-xs h-8 px-3 gap-1 font-semibold"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Project
                </Button>
              </div>

              {companyProjects.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-400 bg-slate-50 rounded-xl border border-slate-100">
                  No projects configured yet for this company.
                </div>
              ) : (
                <div className="divide-y divide-slate-100 bg-slate-50/50 rounded-xl border border-slate-200/80 max-h-52 overflow-y-auto">
                  {companyProjects.map(p => (
                    <div key={p._id} className="p-3.5 flex items-center justify-between gap-3 text-xs">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-slate-900">{p.name}</span>
                          <span className="font-mono text-[10px] text-slate-500 bg-white px-1.5 py-0.5 rounded border border-slate-200">
                            {p.code}
                          </span>
                        </div>
                        {p.department && (
                          <p className="text-slate-500 text-[11px] mt-0.5">Department: {p.department}</p>
                        )}
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setShowProjectsViewModal(false);
                          handleOpenProjectWorkspace(p, selectedCompany);
                        }}
                        className="text-xs h-7 px-3 gap-1 font-semibold border-blue-200 text-blue-700 hover:bg-blue-50"
                      >
                        <ExternalLink className="w-3 h-3" />
                        Launch Workspace
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Configured Company Administrators */}
            <div className="space-y-3 pt-3 border-t border-slate-100">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                  Company Administrators ({companyAdmins.length})
                </h4>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    openCompanyAdminInviteModal(selectedCompany._id, { returnToProjectsView: true })
                  }}
                  className="text-xs h-8 px-3 gap-1 font-semibold border-slate-300"
                >
                  <UserPlus className="w-3.5 h-3.5 text-amber-600" />
                  Invite Admin
                </Button>
              </div>

              {companyAdmins.length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-400 bg-slate-50 rounded-xl border border-slate-100">
                  No company administrators assigned yet.
                </div>
              ) : (
                <div className="divide-y divide-slate-100 bg-slate-50/50 rounded-xl border border-slate-200/80 max-h-36 overflow-y-auto">
                  {companyAdmins.map(a => (
                    <div key={a._id} className="p-3 flex items-center justify-between text-xs">
                      <div className="flex items-center gap-2.5">
                        <div className="w-7 h-7 rounded-full bg-blue-100 text-blue-800 font-bold flex items-center justify-center text-xs">
                          {a.userId?.name?.charAt(0) || 'A'}
                        </div>
                        <div>
                          <p className="font-bold text-slate-900 leading-tight">{a.userId?.name || 'Administrator'}</p>
                          <p className="text-[11px] text-slate-500 leading-tight">{a.userId?.email}</p>
                        </div>
                      </div>
                      <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                        Active Admin
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex items-center justify-between pt-3 border-t border-slate-100">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setShowProjectsViewModal(false);
                  openCompanyDetailsPage(selectedCompany);
                }}
                className="text-xs font-bold text-blue-600 hover:text-blue-800 hover:bg-blue-50"
              >
                Open Full Dedicated Company Page →
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowProjectsViewModal(false)}
                className="text-xs h-9 px-4 font-semibold"
              >
                Close
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 5: User Details & Assigned Memberships Inspection Modal */}
      {selectedUserForDetails && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="bg-white rounded-2xl shadow-2xl max-w-lg w-full p-6 border border-slate-200 animate-fadeIn space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-blue-100 text-blue-800 font-bold flex items-center justify-center text-sm">
                  {selectedUserForDetails.name?.charAt(0) || 'U'}
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-slate-900">{selectedUserForDetails.name}</h3>
                  <p className="text-xs text-slate-500 font-mono">{selectedUserForDetails.email}</p>
                </div>
              </div>
              <button onClick={() => setSelectedUserForDetails(null)} className="text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 bg-slate-50 p-3 rounded-xl border border-slate-200 text-xs">
                <div>
                  <span className="text-slate-400 block text-[10px] uppercase font-bold">System Role</span>
                  <span className="font-bold text-slate-900 uppercase">{selectedUserForDetails.role}</span>
                </div>
                <div>
                  <span className="text-slate-400 block text-[10px] uppercase font-bold">Status</span>
                  <span className={`font-bold ${selectedUserForDetails.isActive ? 'text-emerald-700' : 'text-red-700'}`}>
                    {selectedUserForDetails.isActive ? 'Active Account' : 'Deactivated'}
                  </span>
                </div>
              </div>

              {/* Company Memberships */}
              <div className="space-y-2">
                <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                  Company Memberships ({selectedUserForDetails.companyMemberships?.length || 0})
                </h4>
                {selectedUserForDetails.companyMemberships?.length === 0 ? (
                  <p className="text-xs text-slate-400 italic">No direct company memberships assigned.</p>
                ) : (
                  <div className="divide-y divide-slate-100 bg-slate-50 rounded-xl border border-slate-200 max-h-32 overflow-y-auto">
                    {selectedUserForDetails.companyMemberships?.map(cm => (
                      <div key={cm._id} className="p-2.5 flex items-center justify-between text-xs">
                        <span className="font-bold text-slate-800">{cm.companyName} ({cm.companyCode})</span>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 uppercase">
                          {cm.role}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Project Memberships */}
              <div className="space-y-2">
                <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                  Project Memberships ({selectedUserForDetails.projectMemberships?.length || 0})
                </h4>
                {selectedUserForDetails.projectMemberships?.length === 0 ? (
                  <p className="text-xs text-slate-400 italic">No project memberships assigned.</p>
                ) : (
                  <div className="divide-y divide-slate-100 bg-slate-50 rounded-xl border border-slate-200 max-h-40 overflow-y-auto">
                    {selectedUserForDetails.projectMemberships?.map(pm => (
                      <div key={pm._id} className="p-2.5 flex items-center justify-between text-xs">
                        <div>
                          <p className="font-bold text-slate-900">{pm.projectName} ({pm.projectCode})</p>
                          <p className="text-[11px] text-slate-500">Company: {pm.companyName || 'Assigned'}</p>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-slate-200 text-slate-700 uppercase">
                            {pm.role}
                          </span>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => handleRevokeProjectMembership(pm.projectId, selectedUserForDetails._id, pm.projectName)}
                            className="h-6 text-[10px] text-red-600 hover:text-red-800 hover:bg-red-50 px-1.5"
                          >
                            Revoke
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="flex justify-between items-center pt-3 border-t border-slate-100">
              {selectedUserForDetails.role !== 'super_admin' && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => handleToggleUserStatus(selectedUserForDetails)}
                  className={`text-xs h-8 ${selectedUserForDetails.isActive ? 'text-red-600 border-red-200 hover:bg-red-50' : 'text-emerald-700 border-emerald-200 hover:bg-emerald-50'}`}
                >
                  {selectedUserForDetails.isActive ? 'Deactivate Account' : 'Reactivate Account'}
                </Button>
              )}
              <Button
                size="sm"
                variant="outline"
                onClick={() => setSelectedUserForDetails(null)}
                className="text-xs h-8 px-4"
              >
                Close
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 6: Replace Company Admin Modal */}
      {showReplaceAdminModal && adminToReplace && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full p-6 border border-slate-200 animate-fadeIn">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div>
                <h3 className="text-base font-extrabold text-slate-900">Replace Company Administrator</h3>
                <p className="text-xs text-slate-500">Deactivates current administrator and assigns new admin for {adminToReplace.company.name}.</p>
              </div>
              <button onClick={() => setShowReplaceAdminModal(false)} className="text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleReplaceAdminSubmit} className="space-y-4 py-4">
              <div className="bg-amber-50 p-3 rounded-xl border border-amber-200 text-xs text-amber-900">
                Current Admin: <strong className="font-bold">{adminToReplace.admin.userId?.name}</strong> ({adminToReplace.admin.userId?.email})
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-bold text-slate-700">New Admin Full Name</Label>
                <Input
                  placeholder="e.g. Jonathan Reed"
                  value={replaceForm.name}
                  onChange={e => setReplaceForm({ ...replaceForm, name: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-bold text-slate-700">New Admin Email Address *</Label>
                <Input
                  type="email"
                  placeholder="e.g. jreed@company.com"
                  value={replaceForm.email}
                  onChange={e => setReplaceForm({ ...replaceForm, email: e.target.value })}
                  required
                />
              </div>
              <div className="flex items-center gap-2 pt-1">
                <input
                  type="checkbox"
                  id="repCanCreateProjects"
                  checked={replaceForm.canCreateProjects}
                  onChange={e => setReplaceForm({ ...replaceForm, canCreateProjects: e.target.checked })}
                  className="rounded border-slate-300 text-[#165BAA]"
                />
                <label htmlFor="repCanCreateProjects" className="text-xs font-medium text-slate-700 cursor-pointer">
                  Grant project creation permissions
                </label>
              </div>
              <div className="flex justify-end gap-2 pt-4 border-t border-slate-100">
                <Button type="button" variant="outline" onClick={() => setShowReplaceAdminModal(false)} className="text-xs h-9">
                  Cancel
                </Button>
                <Button type="submit" disabled={submitting} className="bg-[#165BAA] hover:bg-[#124a8a] text-white text-xs h-9 font-semibold">
                  {submitting ? 'Replacing...' : 'Confirm Replacement'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 7: Guided Company Onboarding Modal */}
      {showOnboardingModal && onboardingCompany && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="bg-white rounded-2xl shadow-2xl max-w-lg w-full p-6 border border-slate-200 animate-fadeIn space-y-5">
            {/* Header with Step Progress */}
            <div className="border-b border-slate-100 pb-4">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <span className="w-6 h-6 rounded-full bg-[#165BAA] text-white text-xs font-bold flex items-center justify-center">
                    {onboardingStep}
                  </span>
                  <span className="text-xs font-bold text-slate-400 uppercase tracking-wider">
                    Step {onboardingStep} of 4: Guided Onboarding
                  </span>
                </div>
                <button
                  onClick={() => setShowOnboardingModal(false)}
                  className="text-slate-400 hover:text-slate-600"
                  title="Close and finish later"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Progress Tracker */}
              <div className="grid grid-cols-4 gap-2">
                {[
                  { step: 1, label: 'Company' },
                  { step: 2, label: 'Admin' },
                  { step: 3, label: 'Project' },
                  { step: 4, label: 'Ready' }
                ].map(s => (
                  <div key={s.step} className="space-y-1">
                    <div className={`h-1.5 rounded-full transition-all ${onboardingStep >= s.step ? 'bg-[#165BAA]' : 'bg-slate-200'
                      }`} />
                    <p className={`text-[10px] font-bold text-center ${onboardingStep >= s.step ? 'text-[#165BAA]' : 'text-slate-400'
                      }`}>
                      {s.label}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            {/* STEP 1: Company Confirmation */}
            {onboardingStep === 1 && (
              <div className="space-y-4 py-2">
                <div className="text-center py-4">
                  <div className="w-14 h-14 rounded-2xl bg-emerald-100 text-emerald-600 flex items-center justify-center mx-auto mb-3 shadow-sm">
                    <CheckCircle2 className="w-8 h-8" />
                  </div>
                  <h3 className="text-lg font-black text-slate-900">Company Created Successfully!</h3>
                  <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
                    Enterprise tenant <strong className="text-slate-900 font-bold">{onboardingCompany.name}</strong> ({onboardingCompany.code}) is now active in OptiNXT.
                  </p>
                </div>

                <div className="bg-slate-50 rounded-xl p-4 border border-slate-200 text-xs space-y-2">
                  <div className="flex justify-between text-slate-600">
                    <span>Company Name:</span>
                    <strong className="text-slate-900">{onboardingCompany.name}</strong>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>Company Code:</span>
                    <span className="font-mono font-bold text-slate-900">{onboardingCompany.code}</span>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>Status:</span>
                    <span className="text-emerald-700 font-bold">Active Isolated Tenant</span>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-4 border-t border-slate-100">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setShowOnboardingModal(false);
                      openCompanyDetailsPage(onboardingCompany);
                    }}
                    className="text-xs text-slate-500 hover:text-slate-700"
                  >
                    Skip setup & open company
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => setOnboardingStep(2)}
                    className="bg-[#165BAA] hover:bg-[#124a8a] text-white text-xs h-9 px-4 gap-1.5 font-bold rounded-lg shadow-sm"
                  >
                    Step 2: Invite Admin
                    <ChevronRight className="w-4 h-4" />
                  </Button>
                </div>
              </div>
            )}

            {/* STEP 2: Invite First Company Admin */}
            {onboardingStep === 2 && (
              <div className="space-y-4 py-2">
                <div>
                  <h3 className="text-base font-extrabold text-slate-900">Invite Company Administrator</h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Send an email invitation to manage projects and workforce for <strong className="text-slate-800">{onboardingCompany?.name}</strong>.
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-1.5 text-xs text-slate-600">
                  <p className="flex items-center gap-1.5">
                    <Mail className="w-3.5 h-3.5 text-[#165BAA]" />
                    We’ll email a secure sign-in link that expires in {inviteExpiryDays} days.
                  </p>
                  <p>The new Company Admin will set their own password on first sign-in.</p>
                  {onboardingAdminsCreated.length > 0 && (
                    <p className="text-emerald-700 font-semibold">
                      Invited: {onboardingAdminsCreated.join(', ')}
                    </p>
                  )}
                </div>

                <div className="flex items-center justify-between pt-4 border-t border-slate-100">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setOnboardingStep(3)}
                    className="text-xs text-slate-500 hover:text-slate-700"
                  >
                    Skip this step
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => openInviteModal({ mode: 'single', role: 'company_admin', companyId: onboardingCompany?._id || '', projectIds: [], fromOnboarding: true })}
                    className="bg-[#165BAA] hover:bg-[#124a8a] text-white text-xs h-9 px-4 gap-1.5 font-bold rounded-lg shadow-sm"
                  >
                    <Mail className="w-4 h-4" />
                    Invite Company Administrator
                    <ChevronRight className="w-4 h-4" />
                  </Button>
                </div>
              </div>
            )}

                        {/* STEP 3: Create First Project */}
            {onboardingStep === 3 && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!onboardingProject.name || !onboardingProject.department) {
                    setErrorMsg('Project Name and Department are required.');
                    return;
                  }
                  const onboardingFinalCode = onboardingProject.code.trim().toUpperCase();
                  if (onboardingFinalCode && getProjectCodesForCompany(onboardingCompany?._id).has(onboardingFinalCode)) {
                    setErrorMsg(`Project with code '${onboardingFinalCode}' already exists under this company.`);
                    return;
                  }
                  setSubmitting(true);
                  try {
                    const res = await apiFetch('/projects', {
                      method: 'POST',
                      body: JSON.stringify({
                        ...onboardingProject,
                        code: onboardingFinalCode,
                        companyId: onboardingCompany._id
                      })
                    });
                    const data = await res.json();
                    if (!res.ok) throw new Error(data.message || 'Failed to create project');
                    setOnboardingProjectsCreated([...onboardingProjectsCreated, onboardingProject.name]);
                    setSuccessMsg(`Project ${onboardingProject.name} created for ${onboardingCompany.name}!`);
                    await fetchInitialData();
                    setOnboardingStep(4);
                  } catch (err: any) {
                    setErrorMsg(err.message);
                  } finally {
                    setSubmitting(false);
                  }
                }}
                className="space-y-4 py-2"
              >
                <div>
                  <h3 className="text-base font-extrabold text-slate-900">Create First Project</h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Create an initial workspace for workforce data collection and analytics under <strong className="text-slate-800">{onboardingCompany.name}</strong>.
                  </p>
                </div>

                <div className="space-y-3">
                  <div className="space-y-1">
                    <Label className="text-xs font-bold text-slate-700">Project Name *</Label>
                    <Input
                      placeholder="e.g. Operations & Supply 2026"
                      value={onboardingProject.name}
                      onChange={e => {
                        const nextName = e.target.value;
                        const existingCodes = getProjectCodesForCompany(onboardingCompany?._id);
                        const prevDerived = deriveProjectCode(onboardingProject.name);
                        const prevAuto = uniquifyProjectCode(prevDerived, existingCodes);
                        const autoUntouched = !onboardingProject.code || onboardingProject.code === prevDerived || onboardingProject.code === prevAuto;
                        setOnboardingProject({
                          ...onboardingProject,
                          name: nextName,
                          code: autoUntouched ? uniquifyProjectCode(deriveProjectCode(nextName), existingCodes) : onboardingProject.code
                        });
                      }}
                      required
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label className="text-xs font-bold text-slate-700">Project Code (Auto-generated)</Label>
                      <Input
                        placeholder="e.g. OPS_2026"
                        value={onboardingProject.code}
                        onChange={e => setOnboardingProject({ ...onboardingProject, code: e.target.value.toUpperCase() })}
                      />
                      {onboardingProject.code.trim() && getProjectCodesForCompany(onboardingCompany?._id).has(onboardingProject.code.trim().toUpperCase()) && (
                        <p className="text-[11px] text-red-600 font-semibold mt-1">This project code is already used in this company. Please choose another.</p>
                      )}
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs font-bold text-slate-700">Department *</Label>
                      <Input
                        placeholder="e.g. Operations"
                        value={onboardingProject.department}
                        onChange={e => setOnboardingProject({ ...onboardingProject, department: e.target.value })}
                        required
                      />
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-4 border-t border-slate-100">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setOnboardingStep(4)}
                    className="text-xs text-slate-500 hover:text-slate-700"
                  >
                    Skip this step
                  </Button>
                  <Button
                    type="submit"
                    disabled={submitting}
                    className="bg-[#165BAA] hover:bg-[#124a8a] text-white text-xs h-9 px-4 gap-1.5 font-bold rounded-lg shadow-sm"
                  >
                    {submitting ? 'Creating...' : 'Create & Review'}
                    <ChevronRight className="w-4 h-4" />
                  </Button>
                </div>
              </form>
            )}

            {/* STEP 4: Review & Complete */}
            {onboardingStep === 4 && (
              <div className="space-y-4 py-2">
                <div className="text-center py-3">
                  <div className="w-12 h-12 rounded-2xl bg-blue-100 text-[#165BAA] flex items-center justify-center mx-auto mb-2 shadow-xs">
                    <Building2 className="w-6 h-6" />
                  </div>
                  <h3 className="text-lg font-black text-slate-900">Onboarding Complete!</h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Review configured details for <strong className="text-slate-900">{onboardingCompany.name}</strong>.
                  </p>
                </div>

                <div className="divide-y divide-slate-100 bg-slate-50 rounded-xl border border-slate-200 text-xs">
                  <div className="p-3 flex justify-between items-center">
                    <span className="text-slate-500">Company:</span>
                    <span className="font-bold text-slate-900">{onboardingCompany.name} ({onboardingCompany.code})</span>
                  </div>
                  <div className="p-3 flex justify-between items-center">
                    <span className="text-slate-500">Company Admins:</span>
                    <span className="font-semibold text-slate-800">
                      {onboardingAdminsCreated.length > 0 ? onboardingAdminsCreated.join(', ') : 'None assigned yet'}
                    </span>
                  </div>
                  <div className="p-3 flex justify-between items-center">
                    <span className="text-slate-500">Configured Projects:</span>
                    <span className="font-semibold text-slate-800">
                      {onboardingProjectsCreated.length > 0 ? onboardingProjectsCreated.join(', ') : 'None created yet'}
                    </span>
                  </div>
                  <div className="p-3 flex justify-between items-center">
                    <span className="text-slate-500">Workforce Data:</span>
                    <span className="font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                      Zero Baseline (Clean Slate)
                    </span>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-4 border-t border-slate-100">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setShowOnboardingModal(false)}
                    className="text-xs h-9 px-4 font-semibold text-slate-600"
                  >
                    Done (Return to Dashboard)
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => {
                      setShowOnboardingModal(false);
                      openCompanyDetailsPage(onboardingCompany);
                    }}
                    className="bg-[#165BAA] hover:bg-[#124a8a] text-white text-xs h-9 px-4 gap-1.5 font-bold rounded-lg shadow-sm"
                  >
                    Open Company Management
                    <ArrowUpRight className="w-4 h-4" />
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODAL 8: Invite Administrators (email-first) */}
      {showInviteModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="bg-white rounded-2xl shadow-2xl max-w-2xl w-full p-6 border border-slate-200 animate-fadeIn space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div>
                <h3 className="text-base font-extrabold text-slate-900">
                  {inviteResultOutcome
                    ? (inviteResultOutcome.deliveryStatus === 'email_sent' ? 'Invitation sent' : 'Invitation created')
                    : 'Invite administrators'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {inviteResultOutcome
                    ? (inviteResultOutcome.deliveryStatus === 'email_sent'
                        ? `We emailed a secure sign-in link to ${inviteResultOutcome.email}. It expires in ${inviteExpiryDays} days.`
                        : 'We created the invitation, but the email could not be sent. Use the fallback link below if needed.')
                    : `Send a secure email invitation that expires in ${inviteExpiryDays} days.`}
                </p>
              </div>
              <button onClick={closeInviteModal} className="text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            {!inviteResultOutcome && inviteStage === 'form' && newInvite.role === 'project_admin' && (
              <div className="flex gap-2 rounded-lg bg-slate-100 p-1">
                {(['single', 'bulk'] as const).map(mode => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => {
                      setInviteSlideDirection('forward');
                      setInviteMode(mode);
                      setBulkResult(null);
                    }}
                    className={`flex-1 rounded-md px-3 py-1.5 text-xs font-bold transition-colors ${inviteMode === mode
                      ? 'bg-white text-[#165BAA] shadow-sm'
                      : 'text-slate-500 hover:text-slate-700'}`}
                  >
                    {mode === 'single' ? 'One person' : 'Many people (CSV)'}
                  </button>
                ))}
              </div>
            )}

            {!inviteResultOutcome && inviteStage === 'form' && !onboardingInvitePending && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-slate-500">
                  Role: <strong className="text-slate-800">{newInvite.role === 'company_admin' ? 'Company Admin' : 'Project Admin'}</strong>
                </span>
                <Button type="button" variant="outline" size="sm" onClick={goToInviteRolePicker} className="text-[11px] h-7 px-2.5 gap-1.5 font-semibold">
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Change role
                </Button>
              </div>
            )}

            {inviteResultOutcome ? (
              <div className="space-y-4 py-2">
                <div className={`p-4 rounded-xl border text-xs space-y-1.5 ${inviteResultOutcome.deliveryStatus === 'email_sent'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-amber-50 border-amber-200 text-amber-900'}`}>
                  <p className="font-bold flex items-center gap-1.5 text-sm">
                    {inviteResultOutcome.deliveryStatus === 'email_sent'
                      ? <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                      : <AlertTriangle className="w-4 h-4 text-amber-600" />}
                    {inviteResultOutcome.deliveryStatus === 'email_sent' ? 'Invitation sent' : 'Invitation created — email not sent'}
                  </p>
                  <p className="text-[11px] leading-relaxed">
                    {inviteResultOutcome.deliveryStatus === 'email_sent'
                      ? <>We emailed a secure sign-in link to <strong>{inviteResultOutcome.email}</strong>. It expires in {inviteExpiryDays} days.</>
                      : <>The email to <strong>{inviteResultOutcome.email}</strong> could not be sent{inviteResultOutcome.errorMessage ? `: ${inviteResultOutcome.errorMessage}` : ''}. The invitation is still valid — use the fallback link below.</>}
                  </p>
                  {(inviteResultOutcome.role || inviteResultOutcome.companyName || (inviteResultOutcome.projectNames && inviteResultOutcome.projectNames.length > 0)) && (
                    <p className="text-[11px] leading-relaxed">
                      {inviteResultOutcome.role && (
                        <><span className="font-semibold">Role:</span> {inviteResultOutcome.role === 'company_admin' ? 'Company Admin' : inviteResultOutcome.role === 'project_admin' ? 'Project Admin' : inviteResultOutcome.role.replace(/_/g, ' ')} </>
                      )}
                      {inviteResultOutcome.companyName && (
                        <><span className="font-semibold">Company:</span> {inviteResultOutcome.companyName} </>
                      )}
                      {inviteResultOutcome.projectNames && inviteResultOutcome.projectNames.length > 0 && (
                        <><span className="font-semibold">Projects:</span> {inviteResultOutcome.projectNames.join(', ')}</>
                      )}
                    </p>
                  )}
                </div>

                {inviteResultOutcome.deliveryStatus !== 'email_sent' && generatedInviteLink && (
                  <details className="border border-amber-200 bg-amber-50/60 rounded-xl p-3">
                    <summary className="text-xs font-bold text-amber-900 cursor-pointer">Fallback link — copy and share manually</summary>
                    <div className="flex items-center gap-2 mt-3">
                      <Input readOnly value={generatedInviteLink} className="text-xs font-mono bg-white text-slate-800 select-all" />
                      <Button
                        size="sm"
                        onClick={() => copyToClipboard(generatedInviteLink, 'manual_modal')}
                        className="bg-[#165BAA] hover:bg-[#124a8a] text-white text-xs h-9 px-3 gap-1 shrink-0 font-semibold"
                      >
                        {copiedInviteId === 'manual_modal' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        {copiedInviteId === 'manual_modal' ? 'Copied' : 'Copy'}
                      </Button>
                    </div>
                    <p className="text-[11px] text-amber-800 mt-2">
                      Share this only if email delivery is unavailable. The link is single-use and expires in {inviteExpiryDays} days.
                    </p>
                  </details>
                )}

                <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setInviteResultOutcome(null);
                      setGeneratedInviteLink(null);
                      setInviteStage('role');
                      setInviteSlideDirection('forward');
                    }}
                    className="text-xs h-9 px-4 font-semibold"
                  >
                    Invite another
                  </Button>
                  <Button
                    onClick={closeInviteModal}
                    className="bg-slate-900 hover:bg-slate-800 text-white text-xs h-9 px-4 font-semibold"
                  >
                    Done
                  </Button>
                </div>
              </div>
            ) : inviteStage === 'role' ? (
              <div key="invite-role-picker" className={`animate-in fade-in ${inviteSlideDirection === 'back' ? 'slide-in-from-left-4' : 'slide-in-from-right-4'} invite-stage-slide`}>
                {renderInviteRolePicker()}
              </div>
            ) : inviteMode === 'single' ? (
              <form onSubmit={handleCreateEnterpriseInvite} className="space-y-4 animate-in fade-in slide-in-from-right-4 invite-stage-slide">
                {renderInviteScopeFields()}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <Label className="text-xs font-bold text-slate-700">Full name *</Label>
                    <Input
                      placeholder="e.g. Sarah Jenkins"
                      value={newInvite.name}
                      onChange={e => setNewInvite({ ...newInvite, name: e.target.value })}
                      required
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs font-bold text-slate-700">Email address *</Label>
                    <Input
                      type="email"
                      placeholder="e.g. sjenkins@company.com"
                      value={newInvite.email}
                      onChange={e => setNewInvite({ ...newInvite, email: e.target.value })}
                      required
                    />
                    <p className="text-[11px] text-slate-400">We’ll email this person a secure sign-in link.</p>
                  </div>
                </div>

                {newInvite.role !== 'company_admin' && (
                  <div className="space-y-1">
                    <Label className="text-xs font-bold text-slate-700">Department / operational area</Label>
                    <Input
                      placeholder="e.g. Finance & Accounting"
                      value={newInvite.department}
                      onChange={e => setNewInvite({ ...newInvite, department: e.target.value })}
                    />
                  </div>
                )}

                <div className="p-3 rounded-xl border border-blue-200 bg-blue-50/70 text-xs text-blue-900 flex items-start gap-2">
                  <Mail className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                  <p className="text-[11px] leading-relaxed">
                    We’ll email a secure sign-in link that expires in {inviteExpiryDays} days. If email delivery is unavailable, you’ll get a fallback link to copy and share.
                  </p>
                </div>

                <div className="flex justify-end gap-2 pt-4 border-t border-slate-100">
                  <Button type="button" variant="outline" onClick={closeInviteModal} className="text-xs h-9">
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    disabled={submitting || (newInvite.role === 'project_admin' && newInvite.projectIds.length === 0)}
                    className="bg-[#165BAA] hover:bg-[#124a8a] text-white text-xs h-9 font-semibold disabled:opacity-50"
                  >
                    {submitting ? 'Sending...' : 'Send invitation'}
                  </Button>
                </div>
              </form>
            ) : (
              <div className="space-y-4 animate-in fade-in slide-in-from-right-4 invite-stage-slide">
                {renderInviteScopeFields()}

                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <Label className="text-xs font-bold text-slate-700">CSV of recipients (name, email)</Label>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={downloadBulkTemplate}
                      className="h-7 px-2 text-[11px] gap-1"
                    >
                      <Download className="w-3 h-3" /> Sample CSV
                    </Button>
                  </div>
                  <textarea
                    value={bulkCsvText}
                    onChange={e => { setBulkCsvText(e.target.value); setBulkPreviewed(false); setBulkResult(null); }}
                    placeholder={'name,email\nJane Doe,jane.doe@example.com'}
                    rows={5}
                    className="w-full rounded-lg border border-slate-300 p-2.5 font-mono text-[11px] text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#165BAA]"
                  />
                  <p className="text-[11px] text-slate-500 leading-relaxed">
                    Please click <strong className="text-slate-700">Preview rows</strong> to verify the recipients’ names and emails before sending the invitations.
                  </p>
                  <div className="space-y-2">
                    <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 cursor-pointer">
                      <Upload className="w-3.5 h-3.5" /> Choose CSV file
                      <input type="file" accept=".csv,.txt" onChange={handleBulkFileUpload} className="hidden" />
                    </label>
                    <div>
                      <Button type="button" size="sm" variant="outline" onClick={previewBulkCsv} className="h-7 px-2 text-[11px]">
                        Preview rows
                      </Button>
                    </div>
                  </div>
                </div>

                {bulkPreviewed && (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-[11px] text-slate-700">
                    <p className="font-bold">
                      {bulkRows.length} ready to send • {bulkInvalidRows.length} invalid
                    </p>
                    <div className="max-h-40 overflow-y-auto mt-2">
                      <table className="w-full text-left">
                        <thead>
                          <tr className="text-slate-400">
                            <th className="py-1 pr-2 font-semibold">Row</th>
                            <th className="py-1 pr-2 font-semibold">Name</th>
                            <th className="py-1 pr-2 font-semibold">Email</th>
                            <th className="py-1 font-semibold">Status</th>
                          </tr>
                        </thead>
                        <tbody>
                          {bulkRows.map(row => (
                            <tr key={row.rowNum} className="border-t border-slate-200">
                              <td className="py-1 pr-2">{row.rowNum}</td>
                              <td className="py-1 pr-2">{row.name}</td>
                              <td className="py-1 pr-2 font-mono">{row.email}</td>
                              <td className="py-1 text-emerald-700 font-semibold">Ready</td>
                            </tr>
                          ))}
                          {bulkInvalidRows.map(row => (
                            <tr key={`invalid-${row.rowNum}`} className="border-t border-slate-200 text-red-600">
                              <td className="py-1 pr-2">{row.rowNum}</td>
                              <td className="py-1 pr-2" colSpan={2}>—</td>
                              <td className="py-1 font-semibold">{row.error}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {bulkResult && (() => {
                  const emailed = bulkResult.results.filter(r => r.deliveryStatus === 'email_sent');
                  const fallbackLinks = bulkResult.results.filter(r => r.inviteLink);
                  return (
                    <div className="space-y-2">
                      {emailed.length > 0 && (
                        <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-[11px] text-emerald-800 space-y-1">
                          <p className="font-bold">
                            {emailed.length} invitation email{emailed.length === 1 ? '' : 's'} sent successfully
                          </p>
                          <p>Invitation links expire in {inviteExpiryDays} days.</p>
                        </div>
                      )}

                      {fallbackLinks.length > 0 && (
                        <details className="border border-amber-200 bg-amber-50/60 rounded-lg p-3">
                          <summary className="text-[11px] font-bold text-amber-900 cursor-pointer">Fallback links — copy and share manually</summary>
                          <div className="max-h-28 overflow-y-auto space-y-1 pt-2">
                            {fallbackLinks.map(r => (
                              <div key={r.email} className="flex items-center gap-2 text-[11px]">
                                <span className="font-mono truncate flex-1">{r.email}: {r.inviteLink}</span>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  className="h-6 px-2 text-[10px]"
                                  onClick={() => copyToClipboard(r.inviteLink!, `bulk-${r.email}`)}
                                >
                                  {copiedInviteId === `bulk-${r.email}` ? 'Copied' : 'Copy'}
                                </Button>
                              </div>
                            ))}
                          </div>
                        </details>
                      )}

                      {bulkResult.invalidRows.length > 0 && (
                        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-[11px] text-red-700">
                          <p className="font-bold">Skipped rows</p>
                          <ul className="mt-1 space-y-0.5">
                            {bulkResult.invalidRows.map(row => (
                              <li key={row.rowNum}>Row {row.rowNum}{row.email ? ` (${row.email})` : ''}: {row.error}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  );
                })()}

                <div className="flex items-center justify-between gap-2 pt-4 border-t border-slate-100">
                  <span className="text-[11px] text-slate-500 font-medium">
                    {bulkPreviewed ? `${bulkRows.length} ready to send` : 'Add rows, preview, then send'}
                  </span>
                  <div className="flex gap-2">
                    <Button type="button" variant="outline" onClick={closeInviteModal} className="text-xs h-9">
                      Cancel
                    </Button>
                    <Button
                      type="button"
                      disabled={submittingBulk || !bulkPreviewed || bulkRows.length === 0 || (newInvite.role === 'project_admin' && newInvite.projectIds.length === 0)}
                      onClick={handleBulkSubmit}
                      className="bg-[#165BAA] hover:bg-[#124a8a] text-white text-xs h-9 font-semibold disabled:opacity-50"
                    >
                      {submittingBulk ? 'Sending...' : 'Send invitations'}
                    </Button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

            {/* MODAL 9: Assign / Edit Project Admin Modal */}
      {showProjectAdminModal && (paModalCompanyId || detailedCompany) && (() => {
        const modalCompanyObj = companies.find(c => c._id === (paModalCompanyId || detailedCompany?._id)) || detailedCompany;
        const modalProjList = paModalProjects.length > 0 || paModalCompanyId !== detailedCompany?._id ? paModalProjects : companyProjects;
        const modalCandList = paModalCandidates.length > 0 || paModalCompanyId !== detailedCompany?._id ? paModalCandidates : projectAdminCandidates;
        return (
          <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs z-50 flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-lg overflow-hidden animate-in fade-in zoom-in-95 duration-150">
              <div className="p-5 border-b border-slate-100 flex items-center justify-between bg-slate-50/60">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-[#165BAA]" />
                    {projectAdminModalMode === 'edit' ? 'Edit Project Admin Access' : 'Assign / Create Project Admin'}
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Company: <strong className="text-slate-700">{modalCompanyObj?.name || 'Select Company'}</strong>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowProjectAdminModal(false)}
                  className="text-slate-400 hover:text-slate-600 p-1 rounded-lg"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleSaveProjectAdmin} className="p-5 space-y-4 max-h-[82vh] overflow-y-auto">
                {projectAdminModalMode === 'assign' && (
                  paCompanyLocked ? (
                    <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200 text-xs text-slate-600 flex items-center justify-between">
                      <span>Target Company:</span>
                      <span className="font-bold text-slate-900">
                        {modalCompanyObj?.name} {modalCompanyObj?.code ? `(${modalCompanyObj.code})` : ''}
                      </span>
                    </div>
                  ) : (
                    <div className="space-y-1">
                      <Label className="text-xs font-bold text-slate-700">Target Company *</Label>
                      <select
                        id="pa-target-company-select"
                        value={paModalCompanyId}
                        onChange={e => {
                          const val = e.target.value;
                          if (val === '__create_new__') {
                            setReturnToModalAfterCompany('assign-pa');
                            setShowProjectAdminModal(false);
                            setShowCreateCompanyModal(true);
                            return;
                          }
                          setPaModalCompanyId(val);
                          setPaSelectedProjectIds([]);
                          setPaSelectedUserId('');
                        }}
                        className="w-full min-h-[38px] h-10 px-3 py-2 text-xs leading-normal border border-slate-300 rounded-lg bg-white text-slate-800 font-medium focus:outline-none focus:ring-2 focus:ring-[#165BAA]"
                      >
                        {companies.length === 0 && <option value="">-- No companies yet --</option>}
                        {companies.map(c => (
                          <option key={c._id} value={c._id}>{c.name} ({c.code})</option>
                        ))}
                        <option value="__create_new__">+ Create New Company</option>
                      </select>
                    </div>
                  )
                )}

                {projectAdminModalMode === 'edit' && editingProjectAdmin ? (
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between">
                    <div>
                      <p className="text-xs font-bold text-slate-900">{editingProjectAdmin.user.name}</p>
                      <p className="text-[11px] text-slate-500">{editingProjectAdmin.user.email}</p>
                    </div>
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-white border border-slate-200 text-slate-600 uppercase">
                      Global Role: {editingProjectAdmin.user.role}
                    </span>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-xl">
                      <button
                        type="button"
                        onClick={() => setPaAssignmentSource('existing')}
                        className={`py-1.5 px-3 rounded-lg text-xs font-bold transition-all ${paAssignmentSource === 'existing'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                          }`}
                      >
                        Existing User Account
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPaAssignmentSource('new');
                          setPaSelectedUserId('');
                        }}
                        className={`py-1.5 px-3 rounded-lg text-xs font-bold transition-all ${paAssignmentSource === 'new'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                          }`}
                      >
                        Create New Account
                      </button>
                    </div>

                    {paAssignmentSource === 'existing' ? (
                      <div className="space-y-2.5">
                        <div className="space-y-1">
                          <Label className="text-xs font-bold text-slate-700">Select User Account</Label>
                          <select
                            value={paSelectedUserId}
                            onChange={e => handleSelectPaCandidate(e.target.value)}
                            className="w-full min-h-[38px] h-10 px-3 py-2 text-xs leading-normal border border-slate-300 rounded-lg bg-white text-slate-800 font-medium focus:outline-none focus:ring-2 focus:ring-[#165BAA]"
                          >
                            <option value="">-- Choose an existing user --</option>
                            {modalCandList.map(u => (
                              <option key={u._id} value={u._id}>
                                {u.name} ({u.email}) — {u.role}
                              </option>
                            ))}
                          </select>
                        </div>
                        {modalCandList.length === 0 && (
                          <p className="text-[11px] text-slate-400">No existing users found for this company.</p>
                        )}
                        <p className="text-[11px] text-slate-500">
                          Existing accounts are preserved without duplicating records or changing their global role or access to other projects.
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <Label className="text-xs font-bold text-slate-700">Full Name *</Label>
                            <Input
                              placeholder="Jane Doe"
                              value={paName}
                              onChange={e => setPaName(e.target.value)}
                              required
                            />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs font-bold text-slate-700">Work Email *</Label>
                            <Input
                              type="email"
                              placeholder="jane@company.com"
                              value={paEmail}
                              onChange={e => setPaEmail(e.target.value)}
                              required
                            />
                          </div>
                        </div>

                        <div className="space-y-2 pt-1">
                          <Label className="text-xs font-bold text-slate-700 block">Account Setup Option *</Label>
                          <div className="grid grid-cols-1 gap-2.5">
                            <label className="p-3 rounded-xl border cursor-pointer transition-all flex items-start gap-3 border-blue-500 bg-blue-50/70">
                              <div>
                                <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                                  <Mail className="w-3.5 h-3.5 text-blue-600" />
                                  Email invitation
                                </span>
                                <p className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">
                                  We’ll email a secure sign-in link that expires in {inviteExpiryDays} days so the user can set their own password. If email isn’t available, you’ll get a fallback link to copy and share.
                                </p>
                              </div>
                            </label>

                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs font-bold text-slate-700">
                      Allowed Projects in {modalCompanyObj?.name || 'Company'} ({paSelectedProjectIds.length}/{modalProjList.length})
                    </Label>
                    {modalProjList.length > 0 && (
                      <div className="flex items-center gap-2 text-[11px]">
                        <button
                          type="button"
                          onClick={() => setPaSelectedProjectIds(modalProjList.map(p => p._id))}
                          className="text-blue-600 hover:underline font-semibold"
                        >
                          Select All
                        </button>
                        <span className="text-slate-300">|</span>
                        <button
                          type="button"
                          onClick={() => setPaSelectedProjectIds([])}
                          className="text-slate-500 hover:underline font-semibold"
                        >
                          Clear
                        </button>
                      </div>
                    )}
                  </div>

                  {loadingPaModalCompany ? (
                    <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-500 text-center">
                      Loading company projects...
                    </div>
                  ) : modalProjList.length === 0 ? (
                    <div className="p-4 rounded-xl border border-amber-200 bg-amber-50 text-xs text-amber-800">
                      No projects exist under {modalCompanyObj?.name || 'this company'} yet. Create a project first to assign access.
                    </div>
                  ) : (
                    <div className="max-h-52 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100">
                      {modalProjList.map(proj => {
                        const isChecked = paSelectedProjectIds.includes(proj._id);
                        return (
                          <label
                            key={proj._id}
                            className={`flex items-center justify-between px-3.5 py-2.5 text-xs cursor-pointer transition-colors ${isChecked ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                              }`}
                          >
                            <div className="flex items-center gap-3">
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={() => handleTogglePaProjectId(proj._id)}
                                className="w-4 h-4 rounded border-slate-300 text-[#165BAA] focus:ring-blue-500"
                              />
                              <div>
                                <p className="font-bold text-slate-800">{proj.name}</p>
                                {proj.department && (
                                  <p className="text-[11px] text-slate-500">{proj.department}</p>
                                )}
                              </div>
                            </div>
                            <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200">
                              {proj.code}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  )}

                  {projectAdminModalMode === 'edit' && paSelectedProjectIds.length === 0 && (
                    <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                      Saving with 0 projects selected will revoke this user's Project Admin access across {modalCompanyObj?.name}.
                    </p>
                  )}
                </div>

                <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setShowProjectAdminModal(false)}
                    className="text-xs h-9"
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    disabled={submitting || loadingPaModalCompany || modalProjList.length === 0}
                    className="bg-[#165BAA] hover:bg-[#124a8a] text-white text-xs h-9 font-semibold"
                  >
                    {submitting ? 'Saving...' : projectAdminModalMode === 'edit' ? 'Save Project Access' : 'Assign Project Admin'}
                  </Button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

    </div>
  );
}
