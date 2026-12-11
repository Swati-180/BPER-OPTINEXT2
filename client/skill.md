---
name: frontend
description: Exhaustive reference for the BPER-OPTINEXT2 frontend (React 19 + Vite + TypeScript). Use when working on routes, roles/portals, tenant context, auth storage, the query cache, the WDT form and drafts, employee/manager/admin/super-admin pages, reports and analytics, exports, client-side formulas, or frontend tests.
---

# BPER-OPTINEXT2 Frontend Reference

This is the single source of truth for AI agents working on the frontend. Paths are relative to the repository root (`/home/splintersword/Projects/Work/BPER-OPTINEXT2`) unless stated. The frontend lives in `client/`; the backend lives in `server/` and is documented in `server/skill.md`. Read both when changing the client→server contract (headers, error messages, response shapes).

---

## 1. Orientation

### 1.1 System shape

```
React 19 + Vite 6 (port 3001)  --fetch('/api/...', Bearer + tenant headers)-->  Express API (port 5000)
   |
   +-- two portals + super-admin governance, RBAC enforced client-side and server-side
   +-- localStorage auth/tenant state, generation-based query cache, window event bus
   +-- client-side Excel (xlsx), PDF (jspdf + html-to-image), Word (docx) exports
```

The frontend is **not** a thin view layer: it computes workload/FTE math, 6×6 scoring, fitment labels, filters/aggregates report payloads, and implements multi-step state machines (WDT form, onboarding, process selection). Keep `client/src/utils/workloadCalculations.ts` in parity with `server/utils/workloadCalculations.js`, and mirror backend formulas when changing either side.

### 1.2 Source map

| Area | Files |
|---|---|
| Entry/router | `client/src/main.tsx`, `client/src/App.tsx` (709 lines) |
| Layouts | `client/src/layouts/EmployeeLayout.tsx` (549), `ManagerLayout.tsx` (628), `sidebarConfig.ts`, `topbarConfig.ts` |
| Guards/shared components | `client/src/components/ProtectedRoute.tsx`, `AdminOnboardingGate.tsx`, `NoMembershipAccess.tsx`, `AppErrorBoundary.tsx`, `PortalSkeletons.tsx`, `ProcessListToggle.tsx`, `ProcessSelectionTimeline.tsx`, `common/*` |
| Lib | `client/src/lib/api.ts` (704), `queryCache.ts` (263), `authStorage.ts` (171), `config.ts`, `dashboardExcelExport.ts`, `pdfExport.ts`, `wordExport.ts` (490) |
| Utils | `client/src/utils/workloadCalculations.ts`, `processTaxonomyExport.ts` |
| Employee pages | `client/src/pages/employee/*` — `BPERForm.tsx` (858), `Step2.tsx` (2,315!), `FormStatus.tsx` (750), `ProcessSelectionPanel.tsx` (734), `MyActivityRequests.tsx` (589), `Profile.tsx` (529), `Dashboard.tsx` (431), `Step3.tsx`, `Step1.tsx`, `formTypes.ts`, `bperSubmissionStorage.ts` (335) |
| Manager pages | `client/src/pages/manager/*` — `Dashboard.tsx` (1,535), `DeepAnalysis.tsx` (2,093), `SixBySixAnalysis.tsx` (1,575), `UtilizationAnalysis.tsx` (1,191), `Forms.tsx` (1,433), `Users.tsx` (1,335), `CalculationCenter.tsx` (787), `FitmentAnalytics.tsx` (744), `WDTAnalytics.tsx` (708), `ConsolidationAnalysis.tsx` (720), `WorkforceCapacityPlanning.tsx` (440), `EmployeeInvites.tsx` (773), `ProcessManagementPage.tsx` (889), `ProcessReview.tsx`, `OrganizationAssumptions.tsx`, `TaxonomyManagement.tsx`, `AdminActivityRequests.tsx`, `PersonalProfile.tsx`, `ProcessOperationsHub.tsx`, `AuditLogs.tsx`, `APIDebug.tsx`, plus orphan pages (§9.5) |
| Admin pages | `client/src/pages/admin/*` — `ProjectSelectionHub.tsx`, `ProjectOnboarding.tsx`, `ProcessSelectionStep.tsx`, `ProcessSelectionEditPage.tsx`, `SuperManagerInvitesPage.tsx`, `SuperManagerInviteStep.tsx`, `TeamInvitesStep.tsx` |
| Super admin | `client/src/pages/superadmin/SuperAdminDashboard.tsx` (5,668 lines) |
| Auth/portal pages | `client/src/pages/PortalSelection.tsx`, `InviteSignup.tsx`, `InviteRegistration.tsx` (518), `Unauthorized.tsx` |
| Styling | `client/src/index.css` (342), `client/lib/utils.ts`, `client/components/ui/*` |
| Tests | `client/tests/*.mjs` (3), `client/src/pages/manager/*.test.mjs` (2), `client/e2e/*.spec.ts` (2), `client/playwright.config.ts`, `client/scripts/capture-auth-state.mjs` |

### 1.3 Commands

From `client/package.json` (`"type": "module"`):

| Script | Command |
|---|---|
| `npm run dev` | `vite --port=3001 --host=0.0.0.0` |
| `npm run build` | `vite build` |
| `npm run preview` | `vite preview` |
| `npm run clean` | `rm -rf dist` |
| `npm run lint` | `tsc --noEmit` (no ESLint installed; `// eslint-disable-next-line` comments are inert) |
| `npm run test:e2e` / `:headed` / `:ui` / `:report` | Playwright (dev server on 3001 and backend on 5000 must be running) |

There is **no `npm test`** script for the `.mjs` unit tests — run them directly (see §13).

Dependencies: React 19, react-dom, react-router-dom 7, Vite 6, TypeScript 5.8, Tailwind 4 + `@tailwindcss/vite`, shadcn/base-ui, `motion`, `lucide-react`, `recharts`, `xlsx`, `jspdf`, `html-to-image`, `docx`, `@google/genai` (unused in src), `@fontsource-variable/geist` (installed but unused), `dotenv`, `express` (declared but unused in client). Dev: `@playwright/test`, `tsx`, `@types/node`, `autoprefixer`. `vite` is duplicated in both dependencies and devDependencies.

### 1.4 Build/config files

- `client/vite.config.ts`: plugins `react()` + `tailwindcss()`; `define: {'process.env.GEMINI_API_KEY': JSON.stringify(env.GEMINI_API_KEY)}`; alias `@ → client/` (the **client root**, not `client/src/`); server port 3001; HMR disabled when `DISABLE_HMR=true`; watcher ignores `node_modules`, `.git`, `server`, `*.md`, `*.json` except `components.json`/`tsconfig.json`/`package.json`. **No `server.proxy`** — absolute `VITE_API_URL` is required for `/api` calls in deployed builds and for auth capture.
- `client/tsconfig.json`: ES2022, `moduleResolution: bundler`, `jsx: react-jsx`, `allowImportingTsExtensions`, `noEmit`, `paths {"@/*": ["./*"]}`, no `strict`/`noUnusedLocals`, no `include`/`exclude`.
- `client/vite-env.d.ts`: types only `VITE_API_URL?` and `GEMINI_API_KEY?`.
- `client/components.json`: shadcn `style: base-nova`, Tailwind CSS-first (`css: src/index.css`), `baseColor: neutral`, lucide icons, aliases `@/components`, `@/lib/utils`, `@/components/ui`, `@/lib`, `@/hooks` (the hooks directory does **not** exist).
- `client/index.html`: `<title>OptiNXT Platform</title>`, `#root`, `/src/main.tsx`. Brand logo asset: `client/public/optinext-logo.png` (served at `/optinext-logo.png`; used by the login/signup pages and referenced by email templates via `FRONTEND_URL`). Sidebar/registration monograms are programmatic text (`ON` badge + two-tone `OptiNXT` label), not images.
- `client/.env.example`: documents only `VITE_API_URL` (local default `http://localhost:5000`).
- `client/vercel.json`: SPA rewrite `/(.*) → /index.html`, output `dist`.
- `client/public/staticwebapp.config.json`: navigation fallback `/index.html` excluding `/assets/*` and `/api/*`; 404 override rewrites index with **statusCode 200**.
- Root `package.json` is an npm workspace (`client`, `server`); `npm run dev` from root runs both.

### 1.5 Styling conventions (`client/src/index.css`)

- Imports order matters: Google Fonts `Inter` + `Libre Baskerville` → `tailwindcss` → `tw-animate-css` → `shadcn/tailwind.css`; `@custom-variant dark`.
- `@theme inline` maps shadcn tokens; `--primary`/`--ring` = `#165BAA`; radius 0.5rem; app tokens `--ui-surface`, `--ui-border-soft`, `--ui-shadow-card`; motion tokens (`--motion-duration-enter: 220ms`, etc.).
- `@layer utilities`: `app-page`, `app-page-stagger` (children 1–12 staggered 40–645 ms), `app-reveal-down`, `app-no-reveal`, `app-card-surface`, `app-loading-line`, `app-skeleton-line`, `app-loading-dot`, `custom-scrollbar`, `app-stable-panel`.
- `animate-spin` is deliberately overridden with a vertical bobbing animation; only `.auth-spinner` rotates (login/signup buttons).
- `prefers-reduced-motion` disables reveals/skeletons.
- Fullscreen WDT overrides: `.wdt-workspace-fullscreen` (`z-index: 99999 !important`) and `.wdt-workspace-content`.
- `client/lib/utils.ts` exports `cn(...inputs)` = `twMerge(clsx(inputs))` — note it lives at **client root**, resolved via `@`.
- `client/components/ui/*` follow shadcn base-nova: CVA variants, `data-slot` attributes, semantic CSS-variable colors, Tailwind v4 arbitrary variants. `Button` variants default/outline/secondary/ghost/destructive/link and sizes default/xs/sm/lg/icon*; `Card` exports Header/Footer/Title/Action/Description/Content; `Select` uses `@base-ui/react/select` with portaled content.

---

## 2. App shell, routing and auth

### 2.1 `client/src/main.tsx`

`createRoot(...).render(<StrictMode><App /></StrictMode>)`. StrictMode double-invokes effects in dev — relevant to membership checks, tenant validation, and event listener registration.

### 2.2 `App.tsx` — state and global effects

- `const [user, setUser] = useState<AppAuthUser|null>(() => loadAuthUser())`; mirrored to `localStorage['bper.auth.user']`.
- Session key `bper.session.loginAt` (`sessionStorage`) written by login and `handleLogin`, removed by `handleLogout`. A duplicate unused constant exists in `employee/Dashboard.tsx`.
- Listeners: `bper:auth-cleared → setUser(null)`; `bper:password-change-required → setUser(prev => ({...prev, mustChangePassword:true}))` + `saveAuthUser` (no direct navigation — route guards react on the next render; on a public route there is no forced redirect).
- `handleLogin(userData)`: writes session time, calls `clearActiveUnderReviewReferenceId()` **only for employees**, `saveAuthUser`, `setUser`.
- `handleLogout()`: `clearAuthUser()` (clears user + tenant, dispatches events), removes session key, `setUser(null)`; does not navigate itself.
- Login/signup/change-password pages use **direct `fetch`** or `apiFetch` rather than the cached helpers; login stores `data.token` in `localStorage['bper.auth.token']`.

### 2.3 Login landing precedence

`LoginPage` validates email (regex) and password (≥8), POSTs `/api/auth/login` directly, builds `AppAuthUser` from `data.user` plus `isProjectAdmin`/`projectAdminProjectIds`/`mustChangePassword`, then navigates (all `replace:true`):

1. `mustChangePassword` → `/auth/change-password`
2. `role === 'super_admin'` → `/super-admin`
3. `role === 'admin'` → `/admin/projects`
4. `role === 'manager'` **or** `isProjectAdmin` **or** `hasManagerMembership` (backend flag: active `manager`/`super_manager` project membership, incl. employee-global users) → `/choose-portal`
5. else → `/employee-portal`

A global role literally `project_admin` without `isProjectAdmin` falls through to `/employee-portal`.

`ForceChangePasswordPage` requires `mustChangePassword`, POSTs `/auth/me/change-password`, persists any returned token, clears the flag, and lands per the same hierarchy. `ManagerChoosePortalRoute` sends super_admin/admin/employee away and renders `PortalSelectionPage` for managers and project admins.

### 2.4 Complete route table

| Path | Element / guard |
|---|---|
| `/` | `Navigate → /auth/login` |
| `/auth/login` | public `LoginPage` |
| `/auth/signup` | public `InviteSignupPage` |
| `/auth/change-password` | public route, self-guarding `ForceChangePasswordPage` |
| `/register/invite/:token`, `/register/:token` | public `InviteRegistration` |
| `/choose-portal` | `ManagerChoosePortalRoute` (role dispatch) |
| `/super-admin/*` | `ProtectedRoute allowedRoles={["super_admin"]}` → `SuperAdminDashboard` |
| `/admin/projects` | `ProtectedRoute ["admin","project_admin","manager","employee"]` → `ProjectSelectionHub` (super admin deliberately excluded; `manager`/`employee` included because multi-project users of those roles are routed here by `PortalSelectionPage` and the layouts' Switch Project — membership check + backend `/projects/my` filtering still enforce tenant isolation) |
| `/employee-portal` | super_admin → `/super-admin`, else → `/employee/dashboard` (any non-super role) |
| `/manager-portal` | manager → `ManagerHomeRedirect`, admin → `/admin/projects`, super_admin → `/super-admin`, else employee portal |
| `/admin-portal` | admin/isProjectAdmin → `/admin/projects`; super_admin check comes **after** this; manager → manager portal, others → employee portal |
| `/unauthorized` | public `Unauthorized` |
| `/employee/*` | `ProtectedRoute ["employee","manager","admin"]` → `EmployeeLayout` → nested routes |
| `/manager/*` | `ProtectedRoute ["manager"]` → `ManagerLayout` → nested routes |
| `/admin/*` | `ProtectedRoute ["admin","project_admin","super_admin"]` → `AdminOnboardingGate` → `ManagerLayout` → nested routes |
| `*` | `Navigate → /` (two-hop redirect to login) |

Nested `/employee/*`: `dashboard`, `profile`, `form`, `form/:refId` (resubmit), `status`, `activity-requests`, `*` → dashboard. Wrapper has `key={user?.id || user?.employeeId || 'anon'}` to force remount on identity change.

Nested `/manager/*`: `users`, `forms`, `employee-invites`, `process-review`, `dashboard` → `ManagerHomeRedirect`, `*` → `ManagerHomeRedirect` (no manager-port assumptions route; `/manager/assumptions` hits the wildcard → `ManagerHomeRedirect`).

Nested `/admin/*`: `dashboard`, `all-records`/`forms` (`ManagerForms`), `users`, `wdt-analytics`, `workforce-capacity`, `6x6-analysis`, `deep-analysis`, `process-operations`, `process-operations/edit`, `api-debug`, `fitment-scorer` (**→ `DeepAnalysis`**, not the scorer page), `process-analytics`, `employee-360`, `calculation-center`, `utilization-analysis`, `assumptions`, `invites` (`AdminInvitesPage`, unified invite tab with `?role=employee|manager|super_manager`). Pure redirect shims: `activity-requests → process-operations?tab=requests`, `process-management → ?tab=process`, `taxonomy → ?tab=taxonomy`, `audit-logs → ?tab=audit`, `employee-invites → invites?role=employee`, `manager-invites → invites?role=manager`, `super-manager-invites → invites?role=super_manager`. `my-profile`/`invites` send super_admin to `/admin/dashboard`. Manager/Super Manager role segments inside `invites` additionally require global admin/isProjectAdmin or tenant role `admin`/`project_admin` (others see only Employee; deep links fall back to it).

`ManagerHomeRedirect` → tenant `isSuperManager ? '/manager/process-review' : '/manager/forms'`.

### 2.5 Guards and gates

**`ProtectedRoute`** props `{children, user, allowedRole?, allowedRoles?}` (both may be supplied; both must pass).
- No user → `/auth/login` with `state={{from: location}}` (only place that saves it).
- `mustChangePassword` and not on change-password route → `/auth/change-password`.
- Membership effect (`[user._id, user.id, user.email, needsMembershipCheck]`): `apiGetJson('/projects/my')`; projects > 0 → allowed; **`.catch → allowed`** (fail-open: an outage must not lock everyone out); skeleton while checking; `denied → <NoMembershipAccess />`.
- Role logic: `isProjectAdminAllowed` when `user.isProjectAdmin` and the project_admin role is in the allow-list; `tenantRole = loadTenantContext()?.role` lowercased; each allowed role checked against global role, project-admin flag, or tenant role. Consequence: an employee with a manager tenant membership can access `/manager/*`; a global manager with an employee tenant membership can access `/employee/*`.
- Failure → super_admin → `/super-admin`, else `/unauthorized`.

**`AdminOnboardingGate`** blocks the whole `/admin/*` workspace until `GET /projects/:projectId/onboarding` reports completed; super admins and users without a tenant project are skipped; API failure **fails open**. Keeps the current screen mounted across refreshes; listens `bper:tenant-changed`; renders `ProjectOnboarding` with `onCompleted → /admin/dashboard`. Exports `ProcessSelectionItem` and `ProjectOnboardingData` types used across admin pages.

**`NoMembershipAccess`** full-screen "No company or project access" card; logout calls the passed `onLogout` else `clearAuthUser()`, then navigates login.

**`AppErrorBoundary`** class component; fallback "Something went wrong while loading this section" + reload button; wrapped **inside** both layouts, so the error UI keeps app chrome. No reset without full reload.

**`PortalSkeletons`** exports `SkeletonBlock`, `InlineLoadingBlock`, `TableLoadingRow`, `DashboardSkeleton`, `ProfileSkeleton`, `FormPageSkeleton`, `TablePageSkeleton({rows})`, `InlineUpdatingBadge`. All skeleton elements are `aria-hidden`.

### 2.6 Portal and invite pages

**`PortalSelectionPage`** (`RoleKey = company_admin|project_admin|manager|employee`, `ROLE_ORDER` same): all four cards route to `/admin/projects?role=<key>`; `singleRoleDestination()` sends manager → `/manager/forms`, employee → `/employee/dashboard`. On mount `apiFetch('/projects/my')` collects `p.myProjectRole` values; when exactly one role and one matching project, it **writes tenant context** via `saveTenantContext({companyId,projectId,role,companyName,projectName,projectCode,department,isSuperManager})` and routes to process review for Super Managers. This bootstrap is load-bearing: without it the topbar badge, Switch Project, Super Manager extras, and route guards fail for a global employee with a manager membership. Empty roles → `NoMembershipAccess`; API failure → `fallbackRoles(user)` from global role. **Quirk:** the API may report `admin` instead of `company_admin`, which is not in `ROLE_ORDER` → zero roles unless the fallback path triggers.

**`InviteSignupPage`** always posts `role:'manager'` (`org`/`role` query params ignored), validates name/email/org/department (F&A or HR only) and password ≥8, stores token, calls `onLogin`, navigates `/choose-portal`. Employee self-signup is rejected by the backend.

**`InviteRegistration`** uses **direct `fetch`** to `${API_ENDPOINTS.BASE}/invite/...` (no Bearer/tenant headers): `GET /register/:token`, `POST /request-verification/:token`, `POST /verify-email/:token`, `POST /register/:token`. Auto-fills the code from `data.devCode` when SMTP is unconfigured. New accounts require password ≥6; existing accounts require `existingUserPassword`. Buttons navigate `/login` which is not a real route (two-hop redirect).

---

## 3. Layouts, storage and the global event bus

### 3.1 `EmployeeLayout`

Exports `EmployeeDraftGuardContext`, `useEmployeeDraftGuard()` (throws outside provider), default `EmployeeLayout({children,user,onLogout})`.

- Nav items fixed: Dashboard, Form, Form Status, Activity Requests, My Profile.
- `beforeunload` guard only when `hasUnsavedDraft && pathname === '/employee/form'` (the `/employee/form/:refId` resubmit path is **not** guarded).
- `requestNavigation(path)` defers navigation when a draft is unsaved on the form route; logout uses the magic pending path `'logout'`.
- Topbar: tenant badge from `bper.auth.tenant`, "Switch Project" → `/admin/projects?role=<activeRole>`, messages/notifications with badge `0`.
- Footer: when global `manager`, `hasManagerMembership`, tenant `isSuperManager`, or normalized tenant role `manager`/`super_manager`, "Manager Portal" → tenant `isSuperManager ? '/manager/process-review' : '/manager/forms'`.
- `LeaveWarningModal` (portal): "Save Draft & Leave" calls `window.__bperSaveDraftBeforeLeave?.()`, reading `window.__bperLastDraftError` on failure; "Discard" confirms, calls `deleteWdtDraft()`, then removes `localStorage['bper_wdt_draft']` — **the actual local draft key is `bper.employee.formDraft`**, so a discarded draft resurrects locally.
- Context value `{hasUnsavedDraft, setHasUnsavedDraft}`; `registerSaveDraftHandler` is declared in the interface but never provided.

### 3.2 `ManagerLayout`

- Validates tenant on route change: super admin with `?companyId=&projectId=` writes a minimal tenant context; non-super users with no scope auto-bootstrap from `/projects/my` (any global role); `/admin` routes require `?projectId` or stored tenant, then check `/projects/my` for membership and `canManage` (company_admin/project_admin or global admin). Failures show "Project Access Denied" with an authorized-projects button.
- `bper:project-access-revoked` → clears tenant, shows the access-denied card with the event message.
- Derived `isAdmin` from global role, normalized tenant company-admin (`getNormalizedTenantRole(tenant)==='company_admin'` — accepts saved `'admin'` or `'company_admin'`), `activeProjectRole==='project_admin'`, or `user.isProjectAdmin` on admin routes; `basePath = /admin | /manager`.
- Admin sidebar: Dashboard, Forms, (non-super-admin) Users/Invite, WDT Analytics, Workforce Capacity, 6x6 Analysis, Deep Analysis, Process Operations, Calculation Center, Assumptions. Manager sidebar: Process Review only when `tenant.isSuperManager`, then Forms/Users/Employee Invites (no Assumptions tab for super-manager or normal manager; Assumptions remains admin-sidebar only).
- No unsaved-draft guard here; logout calls `onLogout()` directly.
- Main content id `manager-content-root`; validation spinner / access-denied card / `<AppErrorBoundary>{children}</AppErrorBoundary>`.

### 3.3 Storage keys

| Key | Where | Notes |
|---|---|---|
| `bper.auth.token` | login/signup/change-password; read by `api.ts` and download helpers | Raw JWT |
| `bper.auth.user` | `saveAuthUser`/`clearAuthUser` | JSON `AppAuthUser` |
| `bper.auth.tenant` | `saveTenantContext`/`clearTenantContext` | JSON `ActiveTenantContext` — canonical tenant key |
| `bper.invites` | `authStorage` invite helpers | Legacy client-side invite records |
| `bper.session.loginAt` | `sessionStorage` via App | Removed on logout |
| `bper.employee.formDraft` | `BPERForm` autosave | Local WDT payload |
| `bper.employee.activeUnderReviewRef` | submit/review/login | Tracking only |
| `bper.employee.submissions` | dead helper only | Legacy |
| `bper.submit.attempt.<user>.<company>.<project>` | `BPERForm.handleSubmit` | Idempotency key + payload snapshot |
| `bper.processManagement.viewMode` | `ProcessManagementPage` | tree/list preference |
| `bper.tenant.context` | **never written** | BPERForm reads this legacy key for idempotency scope → always `default` |
| `bper_wdt_draft` | never written | EmployeeLayout discards this wrong key |

### 3.4 Event bus

| Event | Dispatched by | Consumers / effect |
|---|---|---|
| `bper:auth-cleared` | `clearAuthUser()` | App → `setUser(null)`; `queryCache` → `clearAll()`; Dashboard cache invalidation |
| `bper:password-change-required` | `apiFetch` on 403 with `code` | App → flags `mustChangePassword` |
| `bper:project-access-revoked` | `apiFetch` on 403 with matching message | `ManagerLayout` → clear tenant + deny card |
| `bper:tenant-changed` | `saveTenantContext`/`clearTenantContext` | both layouts, `AdminOnboardingGate`, manager `Users`/`Dashboard`, `queryCache` → `clearAll()` |
| `bper:data-updated` | `bperSubmissionStorage` after submit/review | `queryCache` → invalidate `/reports/*`; analytics pages refresh. **Does not invalidate `/wdt/*` or `/activity-requests/*`.** |
| `bper:assumptions-updated` | `OrganizationAssumptions` on save | `queryCache` → reports+config; Dashboard, WDTAnalytics, DeepAnalysis refresh |
| window globals `__bperSaveDraftBeforeLeave`, `__bperLastDraftError` | set by `BPERForm` | consumed by `EmployeeLayout.LeaveWarningModal` |

---

## 4. Shared libraries

### 4.1 `client/src/lib/api.ts` — the client→backend contract

`API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000'`; `BASE_URL = ${API_BASE_URL}/api`. **This duplicates `config.ts`'s constant** — both must be changed together.

`apiFetch(endpoint, options)`:
- Reads `localStorage['bper.auth.token']`, `loadTenantContext()` (fallback to auth user's `companyId`/`projectId`).
- Headers: `Content-Type: application/json`, `Authorization: Bearer <token>` if present, `x-company-id`, `x-project-id`, then `...options.headers` — **caller headers can override auth/tenant headers**.
- `401` **only when a token existed** → console warning + `debouncedClearAuth()` (3 s guard `_lastAuthClearTime`) → throws `Error('Unauthorized')`. Without a token or on network errors, auth is not cleared.
- `403` with token: `response.clone().json()` (fire-and-forget); `errData?.code === 'PASSWORD_CHANGE_REQUIRED'` → `bper:password-change-required`; else, if a tenant project is selected and the lowercased message contains `'membership in this project'`, `'project admin access in this company has been revoked'`, or `'project is archived'` → `bper:project-access-revoked` with `{projectId, message}`. **Keep these exact substrings stable on the backend.**
- `apiGetJson<T>(endpoint, cacheOptions?)` wraps `apiFetch` in `queryCache.fetchWithCache`, parses JSON only when content-type includes `application/json`, throws `Error(data?.message || 'Request failed with status N')`.

Complete export/endpoint map:

| Export | Endpoint |
|---|---|
| `getDashboardReport(department?)` | `GET /reports/dashboard[?department=]` |
| `getUtilizationReport(department?)` | `GET /reports/utilization[?department=]` |
| `getFteSummaryReport(department?)` | `GET /reports/fte-summary[?department=]` |
| `getFteConsolidationSummaryReport(department?)` | `GET /reports/fte-consolidation-summary[?department=]` |
| `getFitmentSummaryReport(department?)` | `GET /reports/fitment-summary[?department=]` |
| `getEmployeeFitment(employeeId)` | `GET /fitment/<id>` |
| `updateEmployeeFitment(employeeId, parameters)` | `POST /fitment` `{employeeId,parameters}` |
| `getFteAnalysisReport(department?, options?)` | `GET /reports/fte-analysis` (`includeActivities`, `page`, `limit`, `search`, `tower`, `process`, `subProcess`, `export`) |
| `getConsolidationAnalysisReport(department?)` | `GET /reports/consolidation-analysis[?department=]` |
| `getFitmentAnalysisReport()` | `GET /reports/fitment-analysis` |
| `getUtilizationAnalysisReport(department?)` | `GET /reports/utilization-analysis[?department=]` |
| `getWorkforceCapacityReport(department?, gradePerspective='historical')` | `GET /reports/workforce-capacity?gradePerspective=...[&department=]` (always sends perspective) |
| `getTowersForDepartment(deptId)` | `GET /activities/towers/<id>` |
| `getProcessesForTower(towerId)` | `GET /activities/processes/<id>` |
| `getActivitiesForProcess(tower, process)` | `GET /activities/list?tower=&process=` |
| `searchActivities(searchTerm, deptId?)` | `GET /activities/search?q=[&deptId=]` |
| `getTaxonomyProcesses(deptId?, cacheOptions?)` | `GET /taxonomy/processes[?department=]`; skips `deptId === 'All'` |
| `createCustomActivity(payload)` | `POST /activities/custom`, then invalidates taxonomy cache |
| `createCustomTower(payload)` | `POST /activities/tower/custom`, then invalidates |
| `createCustomProcess(payload)` | `POST /activities/process/custom`, then invalidates |
| `submitActivityRequest(data)` | `POST /activity-requests` |
| `getMyActivityRequests()` | `GET /activity-requests/my` |
| `getAdminActivityRequests(status?, search?)` | `GET /activity-requests/admin[?status=&search=]` |
| `approveActivityRequest(id, remarks?)` | `PATCH /activity-requests/<id>/approve` |
| `rejectActivityRequest(id, reason, remarks?)` | `PATCH /activity-requests/<id>/reject` |
| `getOrganizationAssumptions()` | `GET /config/assumptions` |
| `updateOrganizationAssumptions(payload)` | `PUT /config/assumptions` |
| `getWdtDraft(month?, year?)` | `GET /wdt/draft[?month=&year=]` → `data.draft || null` |
| `saveWdtDraft({currentStep,payload,clientUpdatedAt,month?,year?})` | `PUT /wdt/draft` → `{ok,status,draft?,message?}` |
| `deleteWdtDraft(month?, year?)` | `DELETE /wdt/draft[?month=&year=]` → boolean |
| `requestWdtEditAccess(id,{reason,targetArea,details})` | `POST /wdt/<id>/request-edit` → `{ok,status,message?,submission?}` |
| `decideWdtEditRequest(id,{decision,comment?})` | `POST /wdt/<id>/decide-edit` |
| `exportToCSV(data, filename, headers?)` | local Blob download `<filename>-YYYY-MM-DD.csv` |
| `exportToExcelClient(data, filename, headers?)` | local `xlsx` workbook `<filename>-YYYY-MM-DD.xlsx` |
| `downloadExcel(endpoint, filename, queryParams?)` | raw `fetch` to `${API_BASE_URL}/api<endpoint>?qs`, **Bearer only, no tenant headers**, 45 s abort |
| `queryCache` | re-export from `lib/queryCache.ts` (most consumers import it from `lib/api`) |

Exported interfaces: `TaxonomyItem`, `Tower`, `Process`, `Activity`, `SearchActivity`, `ActivityRequestItem`, `ProcessCategoryMapping`, `OrganizationAssumptions`, `UpdateAssumptionsPayload`, `WdtFormDraftData`.

Sentinel inconsistency: report helpers omit `?department=` for `'All Departments'`; taxonomy helpers skip `'All'`; activity requests use `'All'` status. Do not unify without checking every caller.

`parseApiResponse<T>(response, defaultErrMsg)` uses JSON `message` → error text → `"<default> (Status N)"`. Some helpers (`updateEmployeeFitment`, WDT draft/edit) intentionally do **not** throw on non-OK and return `{ok,status,...}` instead.

### 4.2 `client/src/lib/queryCache.ts`

Exports `QueryCacheManager`, singleton `queryCache`, `QueryCacheOptions`, `DEFAULT_STALE_TIME_MS = 60_000`, `STATIC_STALE_TIME_MS = 300_000` (**exported but unused** — no caller passes `staleTime`, so all cached GETs expire after 60 s).

- Key: `${companyId||'c'}::${projectId}::<email>::<role>::<endpoint>`, or `global::email::role::endpoint` when no project.
- Entries: `{data, timestamp, expiresAt, userEmail, userRole, generation}`. `get()` checks identity, generation, and TTL — but **does not re-check tenant identity**; isolation relies on the scoped key plus `bper:tenant-changed → clearAll()`.
- `fetchWithCache`: cache read (unless `forceRefresh`) → join in-flight only if same generation → fetcher → cache only if generation still matches → identity-safe in-flight cleanup. **Quirk:** `forceRefresh:true` still joins a same-generation in-flight promise.
- `invalidateMatching(pattern)`: evicts matching entries and increments a deduplicated generation rule. `getGeneration(endpoint)` sums all matching rules. String patterns use `includes`; RegExp flags `g`/`y` are stripped for determinism.
- Invalidation endpoint extraction uses `parts.slice(2).join('::')`, which for tenant-scoped keys yields `email::role::endpoint`, not the bare endpoint; current regexes with leading `.*` still match.
- Constructor listeners: `bper:auth-cleared`/`bper:tenant-changed` → `clearAll()`; `bper:data-updated` → `/.*\/reports\/.*/`; `bper:assumptions-updated` → `/.*(\/reports\/|\/config\/).*/`.

### 4.3 `client/src/lib/authStorage.ts`

Types: `PortalRole`, `AuthSource`, `AppAuthUser` (includes `mustChangePassword`, `isProjectAdmin`, `projectAdminProjectIds`, `effectiveMaxMonthlyHours`, `standardMonthlyHours`, `source`), `InviteRecord`, `ActiveTenantContext` (`companyId`, `projectId`, `role?`, `companyName?`, `projectName?`, `projectCode?`, `department?`, `isSuperManager?`).

Functions: `loadTenantContext`, `saveTenantContext` (dispatches `bper:tenant-changed`), `clearTenantContext`, `loadAuthUser`, `saveAuthUser`, `clearAuthUser` (clears tenant too, dispatches `bper:auth-cleared`), `loadInvites`, `saveInvites`, `createInvite`, `findInviteByToken`, `findInviteByEmail`, `acceptInvite`, `getInviteSignupLink`, `getNormalizedTenantRole` (collapses saved tenant role `'admin'`/`'company_admin'` → `'company_admin'`; admin-area pages must derive company/project-admin authority from this membership role, not only the global `User.role`), `isCompanyAdminContext`. Hardcoded defaults `'QG User2'` and `'QGGlobal'`.

`client/src/lib/config.ts`: `API_BASE_URL` + `API_ENDPOINTS` map (BASE/AUTH/ANALYSIS/WDT/FITMENT/TAXONOMY/REPORTS/ACTIVITIES/INVITE) — used by `App.tsx`, `InviteRegistration`, and `bperSubmissionStorage`.

### 4.4 Export utilities

**`dashboardExcelExport.ts`** — `exportDashboardExcel(params)` builds 5 sheets: "Executive KPIs", "18 Functional Towers", "Top Activities", "Team Utilization", "Consolidation & Assumptions". Hardcoded titles/notes (`'Enterprise BPER Dashboard — Executive Summary'`, `'All 18 Functional Towers'`, `'Unassigned'`, `'Action Required'/'Queue Clear'`, `'INR <n> Cr'`, keyword fallback `['reconciliation','reporting','processing','entry','verification','audit']`, `/20 days`), fixed filename `Admin-Executive-Dashboard-YYYY-MM-DD.xlsx`. `roleLabel` is in the interface but ignored. Baseline resolution: `completeness.baselineHoursPerMonth || baselineHoursPerMonth || scenarioParameters.standardMonthlyHours || 160`.

**`pdfExport.ts`** — `exportDashboardPdf(sections)` clones sections off-screen (hides buttons matching `pdf|word|excel|exporting|generating` or containing `.lucide-download`, expands `overflow-*` containers), captures JPEG (`quality .88`, `pixelRatio 1.5`), paginates A4, saves fixed `Manager-Dashboard-Report.pdf`. Forces a page break before the bottom sections. Publishes `window.__lastPdfExportTimings` and logs `[PDF_PROFILER_TIMINGS]`. `exportChartPdf(el, filename)` captures at pixelRatio 4.

**`wordExport.ts`** — `exportDashboardWord(options)` builds a `docx` document: title `<role> Executive Dashboard Report`, 5 sections (KPI table, tower table, top activities **capped at 50**, optional utilization, optional consolidation), colors `0F2649/1E5EA9/F4F7FB/D9E4F2`, Arial, `en-IN` dates, baseline fallback 160, efficiency 0.35, cost 10 Lakhs, literal `'100% submission rate'`. Filename `<role>-Dashboard-Report-YYYY-MM-DD.docx`.

### 4.5 `client/src/utils/workloadCalculations.ts`

Constants 160 h baseline, 8 h/day, 22 working days. `getWorkingDaysPerMonth`, `calculateVolumesMonthlyFromFrequency` (Daily `vol*days`, Weekly `vol*52/12`, Fortnightly `vol*26/12`, Monthly `vol`, Quarterly `vol/3`, Annual `vol/12`), `calculateVolumesPerFrequency` (exact inverse), `calculateMonthlyHours = vol*mins/60`, `calculateFte = hours/std`. Non-finite/≤0 inputs become 0. **Comment says Daily default 20 but code uses 22.** Backend parity is tested in `server/tests/workload_calculations.test.js` and `client/tests/workload_calculations.test.mjs`.

`processTaxonomyExport.ts` exports `buildProcessTaxonomyExportRows({viewMode,department,filteredFlatData,treeData})` with `Process Name/Tower/Department/Category/Level` rows (`Major Process`, `Process`, `Sub-Process`). Currently referenced only by its test — `ProcessManagementPage` builds its own export rows.

---

## 5. Employee portal

### 5.1 `formTypes.ts`

`EmployeeSnapshot` (employeeId, name, email, title, department, client, assignedClient, location, primaryTower, band, employeeType, supervisorName/Title, maxMonthlyHours); `ProcessSelection {majorProcess,process,subProcess,isMiscellaneous}`; `WdtActivityRow` (activityCategory core|support, majorProcess, process, subProcess, frequency, volumesMonthly, volumesPerFrequency?, timePerTransactionMinutes, timeTakenHoursPerMonth, applicationsUsed, comments, isAiMapped?, aiConfidence?, originalCustomInput?, activityRequestId?, approvalStatus?, rejectionReason?); `WdtPayload {employee,rows,processSelection?}`. `processSelection` is typed singular but used as a list; several fields referenced by Step2 exports (`volume`, `unit`, `transactionTimeMinutes`, `monthlyHours`) are **not in the type**.

### 5.2 `bperSubmissionStorage.ts` — local draft + server submission

Constants: `STORAGE_KEY='bper.employee.submissions'` (dead), `ACTIVE_UNDER_REVIEW_KEY`, `DRAFT_KEY='bper.employee.formDraft'`, `DEFAULT_MANAGER_NAME='Manager'`. Types `BperSubmissionStatus = Under Review|Approved|Changes Requested`, `BperReviewEvent`, `BperSubmissionRecord`.

- `saveBperDraft(payload|null)`, `loadBperDraft()` — local payload draft.
- `buildBperSubmission(payload, profile?, existingRefId?)` computes `referenceId = existingRefId || BPER-<employeeId>-<last5 of Date.now()>`, month/year from **now**, `totalHours` as the sum of **all** rows (including rejected), counts core/support, `pendingFrom:'Manager'`.
- `loadBperSubmissions({summary?,department?,mine?,signal?})` → `GET /wdt/submissions` with explicit Bearer + tenant headers (manual `fetch`, not `apiFetch`).
- `loadBperSubmissionDetail(ref)` → `GET /wdt/submissions/:ref`, returns `null` on any error.
- `saveBperSubmission(record,{idempotencyKey?})` → `POST /wdt/submit` with optional `Idempotency-Key` header; on success writes active-under-review key and dispatches `bper:data-updated`.
- `applyManagerReviewToSubmission({referenceId,status,comment,managerName?})` → `PATCH /wdt/submissions/:ref` with `{status,comment,managerName:'Manager'}`; accepts `'Grant Edit'` in TS although the backend rejects it.
- Dead code: `resetEmployeeReviewQueueToSinglePending`, `getLatestBperSubmission`, `normalizeRecord`, `sortBySubmittedAtDesc`, `retainLatestUnderReview`.
- `emitDataUpdatedEvent()` dispatches `bper:data-updated`.

### 5.3 `BPERForm.tsx` — 4-step form lifecycle

State: profile, loading/submitting flags, `currentStep` 1–4, payload, success overlay, `windowStatus`, draft status, pending server draft, submit-in-flight ref. Uses `useEmployeeDraftGuard()`.

Mount: `Promise.all([apiFetch('/auth/me'), apiFetch('/wdt/window-status')])`; maps profile fields, forces department `'Finance & Accounting'` for admin/manager; on 401/404 removes auth keys and hard-redirects to `/login`; loads a server draft via `getWdtDraft()` when no `refId` and not locked. With `refId`, fetches `/wdt/submissions/:refId`, loads `payload`, jumps to step 3.

Draft mechanics:
- Local autosave on every payload change; server autosave debounced **1200 ms** via `triggerDraftSave()` → `saveWdtDraft({currentStep,payload,clientUpdatedAt:Date.now()})`. A **409 stale autosave is treated as success** and clears `hasUnsavedDraft` (server copy wins; local snapshot remains).
- `window.__bperSaveDraftBeforeLeave` bridge for `EmployeeLayout`; `window.__bperLastDraftError` carries failure text.
- "Continue Previous Draft" / "Start New Form" banner; "Start New Form" deletes the server draft but **does not clear the local draft**.
- Duplicate-submission banner when `hasSubmitted && existingStatus !== 'Changes Requested'`.

Steps: Step1 verification (window gating commented out), Step2 activity table, Step3 review/certify, Step4 final submit. Step2 insertion `onSelectionComplete` normalizes selections to arrays and builds rows with `activityCategory: isMiscellaneous ? 'support' : 'core'`; the parent's `processSelection`/`processSelectionState` keys are dropped as soon as Step2 emits `{employee,rows}`.

`handleSubmit()`:
- Client blank check (no meaningful rows / zero hours) and max-hours check using `profile.effectiveMaxMonthlyHours || profile.maxMonthlyHours || 160`, skipping only `role === 'admin'`.
- Idempotency reads the **wrong key** `bper.tenant.context` (canonical is `bper.auth.tenant`) → scopes default to `default`/`default`; key stored at `bper.submit.attempt.<user>.<company>.<project>` together with a payload snapshot reused on retry.
- Uses `crypto.randomUUID()` (with manual v4 fallback) and posts `{...submission, idempotencyKey}`. Requires a `referenceId` in the response. 400 clears the attempt key; 409 does not — retries may replay the old snapshot or hit `IDEMPOTENCY_PAYLOAD_MISMATCH`.
- On success clears the attempt key and local draft, sets `isSubmitted`, shows overlay.
- Success overlay "Download Summary" is `window.open(...)` + `document.write` + `print()`, not a file. Detail line shows a synthesized `BPER-<employeeId>-<submittedCount>` rather than the confirmed reference.

Debug artifacts: hidden `#debug-profile` div, `console.debug("DEBUG: onSelectionComplete received:", ...)`, `console.log("Generated rows:", ...)`.

### 5.4 `Step1.tsx`, `Step3.tsx`

`Step1` renders 12 read-only employee fields with `"N/A"` defaults. Both its closed-window notice and Next-button `disabled` are commented out (`TEMP-DISABLED`), so `windowStatus` is effectively unused.

`Step3` shows review totals excluding rejected rows, uses `loadAuthUser()?.effectiveMaxMonthlyHours || maxMonthlyHours || payload.employee.maxMonthlyHours || 160`, and disables Submit for blank data, over-limit, or an unchecked certification.

### 5.5 `Step2.tsx` — the 2,315-line activity table

State: rows, editor, `activeTab` default `'custom'`, search, taxonomy, map suggestion, request modal, full-screen flags, configured working days, validation error, hours exceeded.

Effects/API:
- `getOrganizationAssumptions()` → `/config/assumptions`; reads `screeningSettings.workingDaysPerMonth` (valid >0 else 22).
- `getMyActivityRequests()` → `/activity-requests/my`; syncs `activityRequestId`/`approvalStatus`/`rejectionReason` by id or lowercased activityName + compatible majorProcess.
- `apiFetch('/taxonomy/processes')` → taxonomy list (no department query despite the effect dependency).
- `onPayloadChange({employee, rows})` on mount — overwrites the parent payload, dropping process-selection keys.
- Escape exits full-screen modes; body overflow locked while modals/full-screen are open.

Math/validation:
- `updateRow()` converts frequency↔monthly volumes via `workloadCalculations` but omits `workingDaysPerMonth` → Daily always uses 22 even when assumptions say otherwise. `timeTakenHoursPerMonth = vol*mins/60`.
- Totals (core/support/total) **exclude rejected rows**; `effectiveLimit = employee.effectiveMaxMonthlyHours || maxMonthlyHours || 160`.
- `isStepValid`: ≥1 row; core rows require subProcess + frequency + vol>0 + min>0; empty support rows are allowed; started support rows require subProcess + vol>0 + min>0.
- "Add Row"/"Next: Review" disabled when over limit; "Add Additional Activity" has no hour guard and creates a support row with `majorProcess:'Additional Activities'`, `process:'Support Activity'`, `frequency:'Monthly'`.

NLP mapping: `POST /taxonomy/map {text}`; consumes `{mapped,noMatch?,suggestion,confidence,alternatives}`; UI confidence colors ≥70 green, ≥35 amber; "No exact matches found (HR & Finance only)". Applying a suggestion sets `isAiMapped`, `aiConfidence`, `originalCustomInput`. "Keep custom" opens `RequestActivityModal` with prefilled values.

Activity-request success patches the target row's subProcess, sets `activityRequestId` and `approvalStatus:'Pending'`, or appends a new support row; shows the approval banner.

Editor modal and two full-screen portals ("Main Process Table", "Additional Activities") use `createPortal`, clickable `CellPreview` cells, suggestion lists, and application suggestions `['SAP','ServiceNow','Excel','Power BI','Concur']`.

Export bug: two `UniversalDownloadButton` instances map nonexistent fields `volume`, `unit`, `transactionTimeMinutes`, `monthlyHours` → blank columns.

### 5.6 `ProcessSelectionPanel.tsx` — 3-stage taxonomy drill-down

Exports `ProcessSelectionDraftState {stage,selectedMajors,selectedProcesses,selectedSubProcesses,completedSelections}`. Stages `major → process → subprocess → review`. Props include `department`, `existingSubProcesses`, `onSelectionComplete`, `initialSelection`, `initialDraftState`, `onDraftStateChange`, `hideAdditionalActivities`.

API (all via `apiFetch`, `{cache:'no-store'}` on majors): `/taxonomy/major-processes?department=`, `/taxonomy/processes-by-major?major=&department=`, `/taxonomy/subprocesses-by-process?major=&process=&department=`. Numeric-only labels filtered with `/^[0-9.\s]+$/`. Hydration is one-shot (`hasHydratedRef`); every state change emits selection/draft callbacks. "Additional Activities" emits a single `{majorProcess:'',process:'',subProcess:'',isMiscellaneous:true}`. Leftover stray comment `// ... rest of the file remains same ...`.

### 5.7 `MyActivityRequests.tsx` + `RequestActivityModal`

`RequestActivityModal` (exported) is a portaled modal with `majorProcess`/`process` free-text `"__custom__"` options, justification, and `submitActivityRequest({majorProcess,process,activityName,justification,department: department||'General'})`. The UI notice says the request will not alter the current form, but Step2's success handler does patch a row.

`MyActivityRequests` page: `GET /activity-requests/my` + `/taxonomy/processes`, search/status filter (`All|Pending|Approved|Rejected`), stat cards, table, CSV export (maps nonexistent `reviewRemarks`), refresh and modal.

### 5.8 `FormStatus.tsx` — status, comments, resubmit, edit requests

Init: `Promise.all([apiFetch('/auth/me'), loadBperSubmissions({mine:true})])`; filters by form id (`<employeeId>-<last5 of reference>`), reference, date, status, pendingFrom. Timeline modes from status: Approved → review done/final done; Changes Requested → review done/final current; else review current/final upcoming.

Edit-access button hidden for `Changes Requested` or `editRequest.status === 'pending'`; modal requires reason/targetArea/details and calls `requestWdtEditAccess((record as any)._id || referenceId, {...})`, then reloads. `editRequest` fields are read via `as any` (not in the TS type).

Table rows offer "Update & Resubmit" → `/employee/form/:referenceId` for Changes Requested, "View Details" opens `CommentsModal` with `reviewHistory[0]` and full history. Export maps the first row's comment, matching backend `$slice:1`. `getActiveUnderReviewReferenceId` is imported but unused.

### 5.9 `Dashboard.tsx` (employee)

Fetches `/auth/me`, `/wdt/submissions?mine=true`, `/wdt/window-status`. Shows three cards (Form Status, Submission Deadline conic-gradient, Submission Activity) and a Recent Activity table (first 5, export). A `getSubmissionCountdown()` helper (15th deadline / 6th window) is computed but unused; the UI uses `windowStatus.isOpen`, `daysUntilNext`, and `31 - today`. Two help cards have buttons without handlers.

### 5.10 `Profile.tsx` (employee)

`GET /auth/me`; PATCH `/auth/me` with a restricted field set; POST `/auth/me/change-password` (≥8, confirm match). The Edit Profile button is wrapped in `{false && (...)}` (intentionally hidden) but the edit panel and `saveProfile` remain in source. Fallback employeeType `'Full-Time (FTE)'`, client `'BPER'`.

### 5.11 Hour-validation reconciliation (load-bearing mismatch)

| Layer | Limit source | Total definition | Enforcement |
|---|---|---|---|
| Step2 | `effectiveMaxMonthlyHours || maxMonthlyHours || 160` | Excludes rejected rows | disables Add Row / Next |
| Step3 | auth user → payload fallback | Excludes rejected rows | disables Submit |
| BPERForm submit | `profile.effectiveMaxMonthlyHours || maxMonthlyHours || 160` | **Includes all rows** | admin bypass, alerts |
| `buildBperSubmission` | — | **Includes all rows** | stored total may exceed displayed total |
| Backend | `hasCustomMaxHours ? maxMonthlyHours : assumptions std` | all rows | 400 on violation |

A form can display e.g. 140 h yet be rejected server-side for exceeding 160 h when rejected rows exist.

---

## 6. Manager and admin operations

### 6.1 `manager/Forms.tsx` — WDT review hub

Tabs: `overview|pending|edit_requests|history|user_approvals`. `isReadOnlyAdmin` is membership-derived: normalized tenant role `company_admin`/`project_admin` (or `isProjectAdmin`, or global admin/super_admin) **unless** the user is a reviewer (global `manager`, legacy `userType==='manager'`, or tenant `manager`/`super_manager`) — read-only admins see the "WDT Submissions Overview" with no review actions. `isPrivileged` (global admin/manager/super_admin, any tenant role in company_admin/project_admin/manager/super_manager, `userType==='manager'`, or legacy `admin@bper.com`) gates the pending-user-approvals fetch.

Queues derive from `loadBperSubmissions({summary:true})`: pending = `Under Review`, history = rest, edit requests = `editRequest.status==='pending'`. Detail rows load on demand and are cached locally. Supervisor "flags" are client-only and prepend `[System] Returned with N flags attached.` to the review comment.

Endpoints: `/auth/me`, `/wdt/submissions?summary=true`, `/auth/users`, `/export/wdt-submissions`, `/wdt/submissions/:ref`, `PATCH /wdt/submissions/:ref`, `POST /wdt/:id/decide-edit`, `POST /auth/users/bulk-update`.

**Two broken contracts:** `POST /auth/users/bulk-update` does not exist (backend has `PATCH /auth/users/bulk`); `status:'Recall'` is rejected by the backend (only `Approved`/`Changes Requested`). The pending-user-approval and Recall/Unlock buttons are effectively dead. The working edit-access path is `POST /wdt/:id/decide-edit {decision:'approve'}`.

### 6.2 `manager/Users.tsx` — user management

Record categories `all|operational_staff|login_accounts|vacancies|archived_demos`; filters for search/role/department/status; `?category=` seeds the tab. `GET /auth/users` accepts array or `{users}`/`{data}`; client computes `hasPassword`, `isVacant`, `isArchivedDemo`, `isRosterOnly`, `recordCategory`, `effectiveRole` and four counts.

- Create: `POST /auth/register` (whitelist-gated; role `employee` is rejected by the backend).
- Edit: `PATCH /auth/users/:id` with `{...editingUser, organization: editingUser.department}`; role dropdown disabled unless `currentUser.role === 'admin'`.
- Upload: XLSX parsed to rows → `POST /auth/users/upload`.
- Invite URL: purely client-side `getInviteSignupLink('QGGlobal')`.
- Test accounts filtered by `/^TEST-EMP-/i` or `@optinext.test`. Refetches on `bper:tenant-changed`.

### 6.3 `manager/PersonalProfile.tsx`

`GET /auth/me`; `PATCH /auth/me` (name, designation, location, organization, supervisorName/Title, client, band); `POST /auth/me/change-password` (≥8, confirm). Updates `saveAuthUser({...authUser,name,organization})`. Uses `ProfileSkeleton`.

### 6.4 `manager/TaxonomyManagement.tsx` + bulk upload modal

- CRUD: `GET /taxonomy/processes`, `POST /taxonomy/create`, `PUT /taxonomy/:id`, `DELETE /taxonomy/:id` (backend soft-delete). Comma-split trimmed subProcesses; `'All Departments'` → undefined department.
- `common/TaxonomyBulkUploadModal.tsx`: XLSX template with sheets "Taxonomy Upload Data" and "Column Guide & Rules"; header aliases (`majorProcess|major`, `process|processName`, `subProcess|activity|subprocessActivity`, `tags|systems|applications`, `department|tower|departmentTower`); duplicate key `major:::process:::sub`; rows validated `Valid|Duplicate|Error`; `POST /taxonomy/bulk-upload` with **singular `subProcess` and a comma-separated `tags` string**, then `queryCache.invalidateMatching(/.*(\/taxonomy\/|\/activities\/).*/)`.

### 6.5 `manager/AdminActivityRequests.tsx`

Queue tab (default `Pending`), `GET /activity-requests/admin?status=&search=`, approve via `PATCH /:id/approve {remarks}`, reject via `PATCH /:id/reject {reason,remarks}`, portaled confirmation modal, `isProcessing` guard. Export maps nonexistent `r.employeeId?.name` / `r.tower` instead of `r.employee` / `r.majorProcess` → blank columns.

### 6.6 `manager/EmployeeInvites.tsx` + `ManagerInvites.tsx`

`ManagerInvites` is a one-line wrapper: `<EmployeeInvites inviteRole="manager" />`. Tabs `status|upload`.

- `GET /invite/status` (raw tenant docs) filtered by role.
- `POST /invite/upload {rows}` → `{valid,invalid,total}` preview; `POST /invite/send {role,rows}` → `{created,failed,results,invalidRows,expiresInDays}`.
- `POST /invite/resend/:id`, `POST /invite/:id/mark-copied` after clipboard write.
- `StatusPill` precedence: accepted > registration_failed > expired > delivery_failed > link_copied > awaiting_signup > pending. Mutually exclusive "Dispatched Funnel" counters plus non-additive diagnostics.

### 6.7 `manager/ProcessReview.tsx` (Super Manager)

Hard client gate `tenant?.isSuperManager`; editable only at `in_review`. `GET /projects/:id/process-selection/review`; `getTaxonomyProcesses(tenant.department||'All',{forceRefresh:true})`; `POST /projects/:id/process-selection/send-back {items,note}` (button reads "Changes Made" if items differ, else "Request changes"); `POST /approve-review {items,note}` (`sm_approved` is **not** final). Custom process/activity creation via API helpers. Note is required for send-back always and for approve only when items changed. History via `ProcessSelectionTimeline`. On load, majors containing the admin's submitted items auto-open (others collapsed) and checked process cards are highlighted (`border-primary/40 bg-primary/5`), so the submitted list is visible without searching. A search box above the tree filters majors/processes/sub-processes view-only (matching majors auto-expand while searching; hidden selections are preserved on send-back/approve).

### 6.8 `manager/OrganizationAssumptions.tsx`

Props `{embedded?, selectedMajorProcesses?, onSaved?}`; embedded as onboarding step 3; standalone route is `/admin/assumptions` only (removed from `/manager/*` — no manager/super-manager tab or route). Read guard: `isAdmin` = global admin/super_admin or normalized tenant company-admin (`getNormalizedTenantRole()==='company_admin'`); project admins are read-only (backend also denies writes).

`GET /config/assumptions`; standalone also `GET /projects/:id/process-selection` to scope visible `processCategoryMappings` to majors in the approved list. `PUT /config/assumptions` with scenario/screening/mappings; dispatches `bper:assumptions-updated` and calls `onSaved()`. Validation: efficiency 0–1, cost 0–1000, std hours 1–744, threshold 0–744, ≥1 keyword. Distinguishes `err.rolledBack === true` ("Rollback Applied"), `false` (partial modification), else generic. Sends `workingDaysPerMonth`, which the backend schema does **not persist**.

### 6.9 `manager/ProcessManagementPage.tsx`, `ProcessOperationsHub.tsx`

`ProcessManagementPage`: tree/list browser scoped to the project's approved selection from `GET /projects/:id/process-selection`; catalog via `/activities/towers/:dept`, `/activities/processes/:tower`, `/activities/list`, `/activities/search`, `/taxonomy/processes`; departments hardcoded `All|HR|Finance & Accounting`; view mode in `localStorage['bper.processManagement.viewMode']`; debounced 300 ms search; "Upload Excel" opens the taxonomy modal; "Edit" → `/admin/process-operations/edit`. Without a tenant project (super-admin inspection) it falls back to the full catalog.

`ProcessOperationsHub`: tab shell driven by `?tab=process|taxonomy|requests|audit`, with lazy mounting via CSS hiding. On the `process` tab, non-super-admin with a project and a non-approved selection redirects to `/admin/process-operations/edit`.

### 6.10 Admin onboarding pages

- `ProjectSelectionHub` (`/admin/projects`): `GET /projects/my` with status-specific messages, retry up to 3 times, `requestId` from `error.requestId`/`x-request-id`. `?role=` must be a held role from `['company_admin','project_admin','manager','employee']`, else redirect to `/choose-portal`. `handleSelectProject()` writes full tenant context (mapping `company_admin → 'admin'`) and routes: admin/PA/non-super → `/admin/dashboard`, manager → process review or `/manager/forms`, else employee dashboard.
- `ProjectOnboarding`: 4-step full-screen wizard (SM invite → process selection → assumptions → team invites). Terminal statuses mirror backend (SM step terminal on `accepted` **or** `skipped` — invite is optional, hint "Optional"; a sent-but-unaccepted invite still blocks). `finishBlocker` order: SM invite-or-skip → process approval → assumptions completed. Calls `/onboarding/assumptions/complete` when leaving step 3 and `/onboarding/complete` (disabled unless `ready`); polls `onChanged()` every 8 s. Each step shows a tinted tip box (`PostOnboardingTip`, text-only) between its explanation paragraph and its form, saying where that step's data can be changed after onboarding (each tip names its admin portal destination in words, with no URLs; suppressed in standalone/edit contexts: assumptions only when `embedded`, process selection only when not `isEditMode`, Super Manager tip only while onboarding is not completed, and the skipped-state notice likewise hidden once completed).
- `SuperManagerInviteStep` (header copy explains in two paragraphs that inviting is optional/one-per-project and what an accepted SM does: process-list review for admin final approval plus manager-portal submissions/users/invites): `POST /invite/create {role:'super_manager',companyId,projectIds:[projectId],deliveryMethod:'email'}`, skip/resend/revoke endpoints; resend/revoke hidden once registered — an **accepted** SM instead gets "Replace Super Manager" (inline two-step confirm) calling `POST /projects/:id/onboarding/super-manager/release`, since accepted invites cannot be revoked (`/invite/:id/revoke` → 400) and block new SM invites; release revokes the invite, deactivates the SM membership, and reopens the step for a replacement (or skip). `SuperManagerInvitesPage` wraps it in a card.
- `AdminInvitesPage` (`/admin/invites`, the single admin "Invite" sidebar tab): role selector with **no transitions** (instant panel swap on switch; active segment is a plain color change). Role is kept in local state, initialized once from the `?role=employee|manager|super_manager` deep link/shim param and deliberately not written back to the URL on switch — `ManagerLayout`'s tenant-validation effect depends on `location.search` and would swap the page for its spinner + remount on every switch. Hosts the unchanged per-role dashboards — Employee/Manager → `EmployeeInvites` (`inviteRole`, remounted per switch via the keyed panel), Super Manager → `SuperManagerInvitesPage`. Manager/SM segments only render for entitled users (admin/isProjectAdmin/company_admin/project_admin tenant); others fall back to Employee. Old per-role paths are redirect shims (see §2.4).
- `TeamInvitesStep`: embeds `EmployeeInvites`/`ManagerInvites` in employee/manager tabs; marked "Optional".
- `ProcessSelectionStep`: `GET /taxonomy/processes`, `PUT/POST /projects/:id/process-selection` draft/submit/approve, custom process/activity creation. Locked at `in_review` or (`approved` and not edit mode). Submit requires accepted SM; completeness requires ≥1 process and ≥1 sub-process per process (draft exempt). On load, majors containing saved selections auto-open (others collapsed) and checked process cards are highlighted (`border-primary/40 bg-primary/5`) — applies in onboarding (including revisits after SM send-back) and on the edit page. A search box above the tree filters majors/processes/sub-processes view-only (matching majors auto-expand while searching, per-major checkbox acts on visible rows, Select All/Deselect All disabled while searching so hidden selections cannot be wiped; counts stay full-group based). On final approve in edit mode it returns to Process Operations.
- `ProcessSelectionEditPage`: loads `/projects/:id/onboarding` and renders `ProcessSelectionStep isEditMode`.

### 6.11 `superadmin/SuperAdminDashboard.tsx` (5,668 lines)

Props `{onLogout}`. Monolithic component with ~60 state variables, 9 modals, 4 main sections.

**Complete API inventory** (all via `apiFetch`):
`GET /config/assumptions`; `GET /companies[?includeArchived]`; `GET /companies/stats/overview`; per-company `GET /companies/:id/administrators?includeInactive=true&role=company_admin` and `GET /companies/:id/projects`; `GET /auth/users?recordType=all&includeMemberships=true`; `GET /invite/list`; `PUT /config/assumptions` (`inviteSettings.expiryDays`, super-admin only); `POST /invite/create-bulk`; `GET /companies/:id/project-admins`; `PATCH /companies/:id/status`; `POST /companies` / `PATCH /companies/:id`; `POST /projects` / `PATCH /projects/:id`; `PATCH /projects/:id/archive`; `PATCH /companies/:cid/administrators/:adminId/status`; `POST /companies/:cid/administrators/:adminId/replace`; `PATCH /auth/users/:id`; `DELETE /projects/:pid/members/:userId`; `POST /invite/create`; `PUT /companies/:cid/project-admins/:userId/projects`; `POST /companies/:cid/project-admins`; `POST /companies/:cid/project-admins/:userId/resend-activation`; `DELETE /companies/:cid/project-admins/:userId`; `POST /invite/:id/revoke`; `POST /invite/:id/resend`.

There is **no** `/reports/audit-logs` and **no** project-inspection call in this file — those tabs are dead UI.

**Sections**: Overview (KPI cards, quick actions, top-5 companies registry); Companies registry (search, show archived, pagination 10); Projects governance (grouped by company, create/edit/archive/launch); Company details page (7 sub-tabs overview/projects/admins/project-admins/users/invitations/settings); Access & Invitations (users/admins/invitations, expiry-days editor, CSV bulk invite); Project inspection (**dead** — no fetch); Logs (**dead** — no fetch, also absent from nav).

**Modals**: Create/Edit Company (with `returnToModalAfterCompany` chaining into project/admin/PA/invite flows); Create/Edit Project (auto code, optional embedded PA assignment); Quick Manage Company; User Details (memberships + revoke); Replace Company Admin; Guided Onboarding (4 steps: company created → invite company admin → create first project → complete); Invite Administrators (2-stage role/form, single or CSV bulk, preview, result panel); Assign/Edit Project Admin (company lock, project multi-select, 0 projects revokes all access). All destructive actions use `window.confirm`; errors/success via mutually exclusive toasts.

Helpers: `deriveProjectCode(name)` (first 3 letters of alphabetic tokens, numeric tokens whole, `_`-joined, max 30, fallback `PROJECT`), `uniquifyProjectCode`. Minor bugs: unused `token`/`expiryLabel`, direct state mutation `newInvite.companyId = companies[0]._id`, invite status filter calls `setUserPage(1)` instead of `setInvitePage(1)`, `fetchInitialData` uses an N+1 loop.

---

## 7. Analytics and reporting

### 7.1 Routing and role scoping

Analytics pages live under `/admin/*` (`ProtectedRoute ["admin","project_admin","super_admin"]` + onboarding gate), **not** under `/manager/*`. Manager sidebar has no analytics links. All `/reports/*` endpoints require `verifyToken + resolveTenantScope({required:true})` on the backend; `/analysis/six-by-six` PUT forbids global managers, so the Save Matrix button is misleading for them.

### 7.2 `manager/Dashboard.tsx` — workforce overview

Four independently loaded sections with module-level 60 s caches keyed by user email + tenant (invalidated by `bper:data-updated`, `bper:auth-cleared`, `bper:tenant-changed`): `/reports/dashboard`, `/reports/fte-summary`, `/reports/fte-consolidation-summary`, `/reports/fitment-summary`. Also `GET /projects/:id/process-selection` for the approved-process panel. No department filter is sent.

UI: role-labelled heading (`<projectName> — Workforce Overview` when a project is selected), KPI cards via `StandardDashboardSections`, status donut (`conic-gradient`), tower distribution (prefers `fteSummary.charts.byTower`), team utilization (top 5), top activities (max 50) with `TrendSpark`, consolidation banner (candidate activities / saved FTE / ₹Cr), fitment coverage note, recent submissions, empty-project state, quick-nav anchors and drill-downs into DeepAnalysis (`?tab=fte&subTab=tower|activities&towerFilter=`, `?tab=utilization&subTab=employee`, `?tab=consolidation`), `/forms?status=Under Review`, `/users?category=...`.

Exports: Excel (`exportDashboardExcel`), Word (`exportDashboardWord`), PDF (`exportDashboardPdf` with DOM refs), raw WDT (`apiFetch('/export/wdt-submissions')` blob → `BPER_Raw_WDT_Data_<date>.xlsx`), plus per-chart `UniversalDownloadButton`. Background refresh every 120 s when `document.hidden === false`.

Hardcoded strings independent of live data: "18 Towers", "248 filled staff (78 vacancies tracked separately)", "6 of 8 registered portal accounts assessed", fallback assumptions `35% efficiency · ₹10 Lakh/FTE · 160h · Threshold ≥26h`.

### 7.3 `manager/DeepAnalysis.tsx` — central analytics hub

Main tabs (`TabType`): `fte|consolidation|fitment|utilization|hrBenchmark`; URL `?tab=<x>&subTab=<y>` is parsed on mount and re-synced; unrecognized tabs default to `fte`.

| Tab | Subtabs | Endpoints |
|---|---|---|
| `fte` | overview, tower, department, activities | `/reports/fte-analysis` (lazy per tab, on-demand `includeActivities` with page/limit 50/search/tower, full `export`, contributor drilldown) |
| `consolidation` | overview, department, candidates | `/reports/consolidation-analysis` |
| `fitment` | overview, label, profiles | `/reports/fitment-analysis` |
| `utilization` | overview, frequency, process, employee, department | `/reports/utilization-analysis` |
| `hrBenchmark` | — | **none — 100% hardcoded**: 591.0 FTE, 25 BUs, 419.6 FTE (71.0%) consolidation, 171.4 FTE (29.0%) retained, 11 towers; Slide 10 process table; amber "Reference Only" notice |

Client caches per department (`fteCacheRef`, etc.) plus a single fitment cache; monotonic request-id refs discard stale responses; activities search debounced 300 ms; only the active tab fetches. `bper:assumptions-updated` clears caches; 120 s interval refreshes. Department filter options `CANONICAL_DEPARTMENTS = ['Finance & Accounting','HR','Logistics','SCM']`.

Outbound links: `/admin/utilization-analysis?tab=waterfall` and `/admin/fitment-scorer?...`. **Wiring bug:** `/admin/fitment-scorer` is routed to `DeepAnalysis`, whose tab parser maps `'scoring'` → `'fte'`, so "Open Fitment Scorer" and per-employee "Evaluate" land on the FTE tab; `FitmentAnalytics.tsx` (which implements that UI and reads `employeeId`) is never routed.

Its companion simulation test (`DeepAnalysis.test.mjs`) encodes lazy fetch, per-tab cache, department scoping, stale-response guard, pagination math (21,058 items / 50 = 422 pages), filter resets, and deterministic export params.

### 7.4 `manager/SixBySixAnalysis.tsx`

Editable 6×6 matrix. `GET /analysis/six-by-six?department=`, `PUT /analysis/six-by-six {rows}` (only changed rows), `POST /analysis/six-by-six/export {rows}` → `6x6-Matrix-<date>.xlsx`. Filters: department, tower, process, type, score range, consolidation; pagination 25/50/100; fullscreen via `createPortal`.

Criteria labels: Performance `ML/R/V/M/S/E` (Multiple Locations, Routine, Volumes, Manpower, SOPs, ERP/Tech); Characteristics `S/Cr/Co/P/R/Sk` (Sensitivity, Criticality, Controls, Proximity, Regulatory, Skill), values `H|M|L|-` cycling `-→H→M→L→-`.

Client scoring mirrors the backend: `score = #H(criteria[0..5]) + #L(criteria[6..11])`; all `'-'` → `consolidated:null`; explicit boolean honored; otherwise `hasException = criteria[9]==='H' || (criteria[6]==='H' && criteria[7]==='H')`; `consolidated = hasException ? false : score>=7`. Views: department bars, grand-total donut, major-process FTE roll-up, department summary, process panels, matrix table, score buckets `0-4/5-6/7-8/9-10/11-12` + pending.

### 7.5 `manager/UtilizationAnalysis.tsx`

`GET /reports/utilization-analysis?department=`; URL `?tab=overview|waterfall&department=`. Tabs overview/waterfall/byFrequency/byProcess/byEmployee/byDepartment. The exported `WorkforceCapacityWaterfall` uses five fixed stage IDs `available_capacity, additional_staffed, actual_staffed, planned_vacancy, total_workload` (SVG 1000×440, `yMax=90000` hardcoded, ticks 0–80k), with a detailed reconciliation table and governance notice. 30 s silent refresh (faster than other analytics pages). "Return to Deep Analysis" links back.

### 7.6 `manager/WDTAnalytics.tsx`

`GET /reports/utilization?department=`; renders "Slide 1/2 Specification" panels, core/support donut, frequency/process/employee bars, recent submissions, capacity distribution. Hardcoded "248 filled staff (78 vacancies)" and Slide 1 fallback estimates. Export via `downloadExcel('/export/wdt-submissions','bper-wdt',{department})`. 120 s refresh on both `bper:data-updated` and `bper:assumptions-updated`.

### 7.7 `manager/WorkforceCapacityPlanning.tsx`

Three "approved views" (actual / vacancy / gap) and a historical-vs-current grade toggle. `GET /reports/workforce-capacity?department=&gradePerspective=`; consumes `actualWorkforce`, `vacancyCapacityPlanning`, `workforceGapAnalysis` with grade-band tables and `isDataQualityStatus` badges for `Unmapped`. Only manual refresh (no polling). Export field-name bugs: View B maps `r.positions` (backend `headcount`); gap maps `staffedWorkload`, `vacantWorkload`, `totalRequiredWorkload`, `capacityGapHours`, `planningStatus` instead of the backend's `staffedWorkloadFte`, `vacantPlannedFte`, `requiredTotalFte`, `gapFte`, `status` — table rendering uses the correct fields.

### 7.8 `manager/CalculationCenter.tsx`

Read-only documentation UI, **no API calls**. Exports `CALCULATION_REGISTRY` with 8 docs (`total-fte`, `employee-capacity-distribution`, `top-activities-fte`, `consolidation-potential`, `fitment-coverage`, `core-vs-support`, `six-by-six-scoring`, `vacancy-impact`), a 5-stage roadmap (Source→Validation→Authorization→Aggregation→Outputs), and caveats. States fitment thresholds **FIT ≥70 / TRAIN TO FIT 40–69**, conflicting with the live scorer's 80/65.

### 7.9 `manager/AuditLogs.tsx`, `APIDebug.tsx`

`AuditLogs` (rendered at `?tab=audit` in ProcessOperationsHub): `GET /reports/audit-logs` directly, client-side search, table + Excel/CSV export. `APIDebug`: hardcoded `fetch('http://localhost:5000/api/activities/towers/All')` with Bearer token only — no `apiFetch`, no tenant headers, fixed dev host.

### 7.10 Orphan pages (present but not routed)

`FTEAnalysis.tsx`, `FitmentAnalysis.tsx`, `FitmentAnalytics.tsx`, `ConsolidationAnalysis.tsx`, `Placeholder.tsx`. Their functionality is mostly duplicated inside `DeepAnalysis` (except `FitmentAnalytics`'s scorer UI). Do not assume edits to these files affect the app unless you also route them.

- `FTEAnalysis`: `/reports/fte-analysis`, tabs + export `/export/fte-report`.
- `FitmentAnalysis`: `/reports/fitment-analysis`, hardcoded "6 sandbox evaluations (BPER-101…105)".
- `FitmentAnalytics`: `/reports/fitment-summary`, `/fitment/:id`, `POST /fitment`; local scoring **FIT ≥80 / TRAIN TO FIT ≥65**; default departments six values (`Finance,HR,IT,Operations,Corporate`) instead of the canonical four.
- `ConsolidationAnalysis`: `/reports/consolidation-analysis`, PAM audited baseline vs heuristic scenario, 70% Lift&Shift rule, Top-80 Pareto.
- `Placeholder`: "…interface will be implemented here."

### 7.11 Charts and download components

`charts/FTECharts.tsx`: `getFTEBand` thresholds `<0.25/<0.5/<0.75/<1.0/≥1.0`; `FTEBandChart` groups entries into 5 bands with clickable drill-down table (10/page) and PNG/Excel/CSV export; `FTEProgressBar` caps display at 150% with target lines at 75%/100%, derives `totalHours = fte*160`.

`dashboard/StandardDashboardSections.tsx`: `KpiCard`, `StandardWorkforceSummaryKpis` (Total Workforce Positions, Employees in Filled Positions, Open Vacant Positions, Submissions Awaiting Review with drill targets), `StandardFteReconciliationSection` (staffed/vacant/total FTE + hours, baseline fallback 160).

`common/UniversalDownloadButton.tsx`: PNG via `toPng` when `isChart && targetRef` (filters `.universal-download-ctrl`, `[data-download-ignore="true"]`, download buttons); Excel/CSV items appear **only when `getData` is provided** — passing just `tableData` yields no data options (several pages do this). Filename sanitized to `[^a-zA-Z0-9_-]` and date-suffixed. Escape/outside-click closes the menu.

---

## 8. Remaining shared components

- `common/PaginationBar.tsx`: props `{currentPage,totalItems,pageSize,onPageChange,onPageSizeChange?,pageSizeOptions=[10,20,50],itemLabel='items'}`; returns `null` for zero items; clamps page, ellipsis beyond 7 pages, "Showing start–end of N items".
- `ProcessListToggle.tsx`: collapsible list (auto-collapse when >5 rows), props `{rows,title,accentColor='#165BAA',defaultCollapsed?,showFTE=true,onEdit?,editLabel='Edit'}`. Totals exclude rows with `approvalStatus==='Rejected'`; `totalFte = totalHours/160` (**hardcoded 160**). Approval badges with `rejectionReason` tooltip, strikethrough for rejected hours, FTE colors ≥1 red / ≥0.75 amber.
- `ProcessSelectionTimeline.tsx`: reverses `history` (newest first), maps `draft_saved`, `submitted_for_review`, `changes_requested`, `changes_made`, `sm_approved`, `approved` to labels, shows actor and quoted note, formats `at` via `toLocaleString()`.

---

## 9. Cross-cutting conventions

### 9.1 Role vocabulary

Global `User.role`: `super_admin`, `admin`, `manager`, `employee` (plus `company_admin`/`project_admin` as project-scoped values from `/projects.myProjectRole`). Tenant context role is normalized inconsistently: `company_admin → 'admin'` in `ProjectSelectionHub`/`ManagerLayout`, while `PortalSelectionPage.ROLE_ORDER` expects `company_admin`. `user.isProjectAdmin` and `projectAdminProjectIds` come from `/auth/me`. Super admin is excluded from operational admin screens by route guards but can govern companies/projects.

### 9.2 Data sentinels

| Sentinel | Used by |
|---|---|
| `'All Departments'` | report API helpers (omits `department`) |
| `'All'` | taxonomy/activity helpers, process selection, activity-request status |
| `'All Records'` | `Users.tsx` record category |
| `'__custom__'` | `RequestActivityModal` free-text option |
| `'__ALL__'` | DeepAnalysis cache key for no department |

### 9.3 Error handling

`apiGetJson` throws `Error(data.message)` and reads the top-level `message` present in **both** backend error shapes (structured envelope and flat `{message}`). Only `ProjectSelectionHub` reads `error.code`/`requestId`. Most pages show a local error banner; `Forms.tsx` and `SuperAdminDashboard` use per-action banners/toasts. `apiFetch`-driven 401 clears auth after a 3 s debounce; network failures never log the user out.

### 9.4 Refresh intervals

| Page | Interval |
|---|---|
| Dashboard, FTEAnalysis, FitmentAnalysis, ConsolidationAnalysis, WDTAnalytics, SixBySixAnalysis (on change), DeepAnalysis | 120 s (only when `document.hidden === false` for Dashboard) |
| UtilizationAnalysis | 30 s |
| WorkforceCapacityPlanning | manual refresh only |
| ProjectOnboarding | 8 s `onChanged()` poll |

---

## 10. Tests and verification

There is **no client `test` npm script**. `tsx` is a devDependency; `node --test` works for the `node:test`-based files.

| File | Command | What it verifies |
|---|---|---|
| `client/tests/form_status_visibility.test.mjs` | `node client/tests/form_status_visibility.test.mjs` | Inlined model of FormStatus: multiple `Under Review` records visible, selection preserves its own referenceId, `mine=true` ownership filter. No source imports. |
| `client/tests/process_taxonomy_export.test.mjs` | `npx tsx client/tests/process_taxonomy_export.test.mjs` | `buildProcessTaxonomyExportRows` tree/list row shapes and fallbacks. Needs a TS loader. |
| `client/tests/workload_calculations.test.mjs` | `npx tsx client/tests/workload_calculations.test.mjs` | Defaults, all six frequency conversions/inverses, edge values, `calculateMonthlyHours(1,30)=0.5`, FTE 160→1 / 80→0.5. |
| `client/src/pages/manager/DeepAnalysis.test.mjs` | `node --test client/src/pages/manager/DeepAnalysis.test.mjs` | 9 pure simulations: lazy fetch, per-tab cache, department cache, stale-response guard, pagination (21,058 → 422 pages), page slicing, filter resets, search guard, export params. |
| `client/src/pages/manager/FormsSummary.test.mjs` | backend running + seeded, then `node --test ...` | Live HTTP against `http://localhost:5000`: login `admin@bper.com`/`Admin@123`; `?summary=true` payload < 600 KB with `rows.length<=1`, full list keeps >1 row, detail by referenceId has full rows. **Hardcoded credentials and host.** |
| `client/e2e/bper-smoke.spec.ts` | `npm run test:e2e` from `client/` | `/auth/login` 200 and visible content; screenshot. |
| `client/e2e/employee-account-isolation.spec.ts` | same | 4 tests with captured storage states `qg-manager.json`/`qg-employee.json`: manager sees only manager references with `?mine=true`, employee sees only theirs, dashboard counts reconcile, "View Details" dialog and Escape close. Tests `test.skip` when state files are absent. |
| `client/scripts/capture-auth-state.mjs` | `node scripts/capture-auth-state.mjs <manager\|employee>` | Headed Chromium login, waits up to 10 min for token + `/api/auth/me` identity, writes Playwright storageState to `BPER-Playwright-Auth/`. **Bug:** probes relative `/api/auth/me` on Vite port 3001 with no proxy → likely times out. |

Playwright config: `testDir './e2e'`, `fullyParallel: false`, `workers: 1`, single chromium Desktop Chrome, `baseURL http://localhost:3001`, screenshots/video/trace on failure, HTML report.

---

## 11. Known quirks and mismatches (read before changing behavior)

1. **Broken manager Forms bulk endpoint**: `POST /auth/users/bulk-update` does not exist (`PATCH /auth/users/bulk` does). Pending-user-approval buttons are dead.
2. **`Recall` status** sent by Forms is rejected by the backend (only `Approved|Changes Requested`); use the edit-request flow instead.
3. **Fitment scorer mis-routing**: `/admin/fitment-scorer` → `DeepAnalysis`; `parseMainTab('scoring')` → `fte`; `employeeId` ignored. `FitmentAnalytics.tsx` implements the real scorer but is unrouted.
4. **Tenant key mismatch**: BPERForm idempotency reads `bper.tenant.context`; canonical key is `bper.auth.tenant`. Scopes usually become `default`/`default`, so different projects for the same user collide.
5. **Draft discard clears the wrong key**: removes `bper_wdt_draft`; the real draft `bper.employee.formDraft` survives and is reloaded.
6. **Idempotency snapshot stickiness**: 409 does not clear the attempt key, so retries replay the old payload or hit `IDEMPOTENCY_PAYLOAD_MISMATCH`.
7. **Rejected-row hours mismatch**: Step2/Step3/ProcessListToggle exclude rejected rows; `buildBperSubmission` and backend include them — displayed totals can differ from enforced totals.
8. **Working-days config ignored**: `workingDaysPerMonth` from assumptions is fetched but not passed to frequency conversion (always 22).
9. **Window gating disabled** in Step1 (commented out) and on the backend submit path; `windowStatus.isOpen` is always true server-side.
10. **Draft 409 treated as success** → unsaved flag cleared even though the stale local copy remains.
11. **Step2 payload key loss**: `onPayloadChange({employee,rows})` drops `processSelection`/`processSelectionState`.
12. **Export field bugs**: Step2 (`volume`, `unit`, `transactionTimeMinutes`, `monthlyHours`), MyActivityRequests (`reviewRemarks`), AdminActivityRequests (`employeeId?.name`, `tower`), WorkforceCapacityPlanning (FTE field names).
13. **Fitment thresholds disagree**: CalculationCenter 70/40 vs FitmentAnalytics 80/65 vs backend model 80/65.
14. **Baseline/screening text drift**: 160 h everywhere, but one comment says 20 working days, `dashboardExcelExport` prints "8h × 20 days" and "1.0 FTE threshold", while banners say ≥26 h.
15. **Department vocabularies** differ (canonical four vs FitmentAnalytics six).
16. **Hardcoded workforce numbers** ("248", "78", "18 towers", "6 of 8 accounts", "591.0 FTE" HR benchmark) are independent of live data.
17. **`downloadExcel` omits tenant headers** (Bearer only) and has a 45 s timeout with the exact message `'Export request timed out after 45 seconds. Please try again.'`.
18. **`APIDebug` hardcodes localhost:5000** and bypasses `apiFetch`.
19. **Fail-open guards**: `ProtectedRoute` and `AdminOnboardingGate` allow access when `/projects/my` or onboarding fails.
20. **`/login` is not a route** (InviteRegistration, BPERForm hard redirect) → double redirect via `*` → `/`.
21. **Render-time navigation** in PortalSelection/ManagerChoosePortalRoute/ForceChangePasswordPage can double-fire under StrictMode.
22. **Orphan code/dead UI**: five unrouted analytics pages, super-admin inspection/logs tabs with no data fetch, disabled Profile edit panel, `Download Template` hidden CSV buttons, `roleLabel` ignored by Excel export, hidden `#debug-profile` div, leftover debug logging, stray comment in ProcessSelectionPanel.
23. **UniversalDownloadButton** needs `getData` for Excel/CSV entries; several pages pass only `tableData`.
24. **ProtectedRoute tenant-role override** lets an employee with a manager membership into `/manager/*` and vice versa — intentional, but a source of surprising access.
25. **StrictMode** double-invokes effects; keep event listeners and request guards idempotent (the analytics pages use monotonic request-id refs for this).

---

## 12. Appendix — quick lookup

### 12.1 Endpoint → client function map

| Backend route group | Main client callers |
|---|---|
| `/auth` | `App.tsx` (login/change-password), `InviteSignup`, `*Profile`, `Users`, `Forms`, `SuperAdminDashboard`, `bperSubmissionStorage` |
| `/wdt` | `lib/api.ts` draft/edit helpers, `bperSubmissionStorage`, `BPERForm`, `FormStatus`, `Dashboard`, `Forms` |
| `/reports` | `lib/api.ts` report helpers, `Dashboard`, `DeepAnalysis`, `SixBySixAnalysis` (via `/analysis`), `UtilizationAnalysis`, `WDTAnalytics`, `WorkforceCapacityPlanning`, orphan pages |
| `/analysis` | `SixBySixAnalysis` |
| `/export` | `Dashboard`, `Forms`, `WDTAnalytics`, `FTEAnalysis` (orphan), `downloadExcel` |
| `/taxonomy` | `Step2`, `ProcessSelectionPanel`, `TaxonomyManagement`, bulk-upload modal, `ProcessSelectionStep`, `ProcessReview`, `ProcessManagementPage` |
| `/activities` | `ProcessManagementPage`, custom-activity helpers, `TaxonomyBulkUploadModal` side effects |
| `/activity-requests` | `MyActivityRequests`, `RequestActivityModal`, `Step2`, `AdminActivityRequests` |
| `/config` | `OrganizationAssumptions`, `Step2`, `SuperAdminDashboard`, `getOrganizationAssumptions` |
| `/invite` | `InviteRegistration`, `EmployeeInvites`, `SuperManagerInviteStep`, `SuperAdminDashboard`, `ProjectSelectionHub` (via `/projects/my`) |
| `/companies`, `/projects` | `SuperAdminDashboard`, `ProjectSelectionHub`, `AdminOnboardingGate`, onboarding/process-selection pages, `ManagerLayout`, `ProtectedRoute` |
| `/fitment` | `FitmentAnalytics` (orphan), `lib/api.ts` helpers, Dashboard fitment summary |

### 12.2 Storage/event quick reference

See §3.3 (keys) and §3.4 (events). The four canonical localStorage keys are `bper.auth.token`, `bper.auth.user`, `bper.auth.tenant`, `bper.employee.formDraft`.

### 12.3 Where is X implemented?

| Concern | File |
|---|---|
| Routes/landing precedence | `src/App.tsx` |
| Auth state, password-change event | `src/App.tsx`, `src/lib/authStorage.ts` |
| API headers/401/403 handling | `src/lib/api.ts` |
| Cached GETs | `src/lib/queryCache.ts` |
| Tenant writes | `authStorage.saveTenantContext`, `pages/PortalSelection.tsx`, `pages/admin/ProjectSelectionHub.tsx`, `layouts/ManagerLayout.tsx` |
| WDT form/drafts/idempotency | `pages/employee/BPERForm.tsx`, `bperSubmissionStorage.ts`, `lib/api.ts` |
| Activity entry math | `pages/employee/Step2.tsx`, `src/utils/workloadCalculations.ts` |
| Taxonomy drill-down | `pages/employee/ProcessSelectionPanel.tsx` |
| Onboarding state machine UI | `components/AdminOnboardingGate.tsx`, `pages/admin/ProjectOnboarding.tsx`, `ProcessSelectionStep.tsx` |
| WDT review | `pages/manager/Forms.tsx`, `pages/manager/ProcessReview.tsx` |
| Governance | `pages/superadmin/SuperAdminDashboard.tsx` |
| Analytics hub | `pages/manager/DeepAnalysis.tsx` |
| 6x6 editing | `pages/manager/SixBySixAnalysis.tsx` |
| Excel/PDF/Word export | `src/lib/dashboardExcelExport.ts`, `pdfExport.ts`, `wordExport.ts`, `common/UniversalDownloadButton.tsx` |
| Styling/animations | `src/index.css`, `client/components/ui/*`, `layouts/sidebarConfig.ts`, `topbarConfig.ts` |
| Tests | `client/tests/`, `src/pages/manager/*.test.mjs`, `client/e2e/` |



