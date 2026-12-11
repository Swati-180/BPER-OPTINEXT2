---
name: backend
description: Exhaustive reference for the BPER-OPTINEXT2 backend (Express + Mongoose). Use when working on API endpoints, authentication, RBAC, multi-tenant scoping, Mongoose models, WDT/invite/onboarding workflows, analytics and 6x6 scoring, reports, exports, caching, migrations, seeds, or backend tests.
---

# BPER-OPTINEXT2 Backend Reference

This document is the single source of truth for AI agents working on the backend. All paths are relative to the repository root (`/home/splintersword/Projects/Work/BPER-OPTINEXT2`) unless stated otherwise. The backend lives in `server/`; the frontend lives in `client/` and is documented here only where it defines the backend contract.

Read this file before changing backend code. Keep it updated when behavior changes.

---

## 1. Orientation

### 1.1 System shape

```
Client (React 19 + Vite, TypeScript)
   |  Authorization: Bearer <JWT>
   |  x-company-id / x-project-id  (tenant selection)
   v
Express 4 API  (server/index.js) --> MongoDB / Mongoose 7
   |
   +-- JWT auth, RBAC, tenant scoping, rate limits, audit, SMTP, ExcelJS
```

Two portals share one API: the **employee portal** (WDT form submission, status, activity requests) and the **manager/admin portal** (review, taxonomy, analytics, governance). A separate **super-admin** surface handles company/project governance and one-time bootstrap.

### 1.2 Backend file map

| Area | Files |
|---|---|
| Entry point | `server/index.js` |
| Routes | `server/routes/*.js` — auth, analysis, wdt, fitment, taxonomy, reports, activities, activityRequests, export, invite, adminWhitelist, config, company, project (14 files) |
| Controllers | `server/controllers/*.js` — auth, analysis, wdt, fitment, taxonomy, reports, export, invite, adminWhitelist, config, company, project, bootstrap, onboarding, processSelection, nlp, activityRequest (17 files) |
| Models | `server/models/*.js` — 17 Mongoose schemas (see §5) |
| Middleware | `server/middleware/*.js` — apiErrorHandler, rateLimiter, roleAccess, tenantAuth, tenantContext, verifyToken |
| Services | `server/services/onboardingService.js`, `server/services/assumptionsService.js` |
| Utilities | `server/utils/*.js` — auditLogger, emailService, gradeStandardizer, inviteExpiry, mockProcessData, workloadCalculations (+ gradeStandardizer.test.js) |
| Migrations/scripts | `server/scripts/*.js` (14), plus `server/seed_*.js`, `server/check_*.js`, `server/cleanup_*.js`, `server/verify_*.js`, `server/debug_*.js`, `server/repair_*.js`, `server/migrate_fields.js`, `server/final_taxonomy_cleanup.js`, `server/remove_*.js`, `server/preview_cleanup.js`, `server/create_manager.js`, `server/quick_check.js`, `server/status_check.js`, `server/test_api.js`, `server/test_cleanup.js` |
| Tests | `server/tests/*.test.js` (53 files, see §11) |
| Config | `server/package.json`, `server/.env`, `server/.env.example`, `server/Dockerfile`, `server/.dockerignore` |
| CI/CD | `.github/workflows/deploy-azure.yml`, `deploy-staging.yml`, `bper-recovery.yml`, `bper-traffic-rollout.yml`, `azure-diag-job.yml` |

Large hotspots: `controllers/reportsController.js` (~2,524 lines), `controllers/inviteController.js` (~81 KB), `controllers/companyController.js` (~65 KB), `controllers/authController.js` (~55 KB), `controllers/wdtController.js` (~39 KB), `routes/activities.js` (~11 KB, all logic inline).

### 1.3 Command reference

From `server/package.json`:

| Command | Action |
|---|---|
| `npm start` | `node index.js` |
| `npm run dev` | `nodemon index.js` |
| `npm run seed` | `node seed_bper.js` (destructive; guarded) |
| `npm run verify:reports` | `node verify_reports.js` |
| `npm run db:drop-legacy-email-index` | `node scripts/drop_legacy_email_unique_index.js` |

There is **no `test` script**. Tests are run individually (`node server/tests/<file>`) or with `node --test` for the `node:test`-based subset. From the repo root, `npm run dev` runs both workspaces (`client` and `server`); `npm run build` builds the client.

Runtime dependencies: `express@^4.18.2`, `mongoose@^7.0.0`, `bcryptjs@^2.4.3`, `jsonwebtoken@^9.0.0`, `nodemailer@^8.0.5`, `exceljs@^3.4.0`, `compression@^1.8.2`, `cors@^2.8.5`, `dotenv@^16.0.3`, `string-similarity@^4.0.4`, `@xenova/transformers@^2.17.2`. Dev: `mongodb-memory-server@^11.2.0`, `nodemon@^3.1.14`.

---

## 2. Startup, environment, deployment

### 2.1 Boot sequence (`server/index.js`)

1. Requires `path`, `fs`, `express`, `compression`, `mongoose`, `cors`, `dotenv`.
2. Loads env from the **first existing** file in this order (dotenv never overrides already-set keys):
   `server/.env`, repo-root `.env`, `process.cwd()/.env`, `process.cwd()/server/.env`, `process.cwd()/BPER-OPTINEXT2/server/.env`.
3. **Hard-fails before loading routes** if `JWT_SECRET` is missing/blank: logs `CRITICAL CONFIGURATION ERROR`, `process.exit(1)`.
4. Requires all 14 route modules except `activityRequests`, which is required inline at mount time.
5. `app.use` order: `correlationIdMiddleware` → `cors` → `compression` → `express.json({ limit: '10mb' })` → routes → `app.use('/api/*', notFoundHandler)` → `app.use(errorHandler)`.
6. `GET /api/health` is registered **before** API routes, unauthenticated:
   - connected (`mongoose.connection.readyState === 1`): `200 {status:'ok', database:'connected', readyState:1, timestamp}`
   - otherwise: `503 {status:'degraded', database:'disconnected', readyState:<n>, timestamp}`.
7. Route mounts (exact):

| Mount | Module |
|---|---|
| `/api/auth` | `routes/auth.js` |
| `/api/analysis` | `routes/analysis.js` |
| `/api/wdt` | `routes/wdt.js` |
| `/api/fitment` | `routes/fitment.js` |
| `/api/taxonomy` | `routes/taxonomy.js` |
| `/api/reports` | `routes/reports.js` |
| `/api/activities` | `routes/activities.js` |
| `/api/activity-requests` | `routes/activityRequests.js` |
| `/api/export` | `routes/export.js` |
| `/api/invite` | `routes/invite.js` |
| `/api/admin-whitelist` | `routes/adminWhitelist.js` |
| `/api/config` | `routes/config.js` |
| `/api/companies` | `routes/company.js` |
| `/api/projects` | `routes/project.js` |

8. `app.use('/api/*', notFoundHandler)` matches `/api/<x>` but **not** bare `/api`; unknown non-`/api` paths get Express's default HTML 404.
9. `startServer()` runs at module load **after** route wiring, but the listener opens only after the DB connects.

### 2.2 Database connection and fallback

- Test isolation rail: if `server/.local_test_db.json` contains `{uri, dbName}` and `uri` starts with `mongodb://127.0.0.1:27018` or `mongodb://localhost:27018`, it overrides `MONGODB_URI` with `${uri}/${dbName||'bper_isolated_local_test'}` and logs `[ISOLATION MODE]`. Parse failures only warn. Any other URI is ignored — a deliberate guard against touching real data.
- Primary: `mongoose.connect(MONGODB_URI || 'mongodb://127.0.0.1:27017/bper', { serverSelectionTimeoutMS: 5000, autoIndex: false })`. Credentials in the log are masked with `/:([^:@]{4})[^:@]*@/` (secrets shorter than 4 chars are **not** masked).
- **`autoIndex: false` everywhere**: declared Mongoose indexes are not created at runtime. Indexes come from external migrations (notably `scripts/drop_legacy_email_unique_index.js`) or Atlas.
- On connection failure:
  - `NODE_ENV === 'production'` **or** `ALLOW_INMEMORY_FALLBACK !== 'true'` → log and `process.exit(1)`. The fallback is opt-in and dev-only.
  - Otherwise `MongoMemoryServer.create()`, sets `process.env.MONGODB_URI` to the ephemeral URI, reconnects, then calls `seed()` from `seed_bper.js`. This is the **only** startup seeding path.
  - `mongodb-memory-server` is a dev dependency, so the Docker image (`npm install --omit=dev`) cannot use the fallback.
- Normal startup against a real DB does **not** seed. First Super Admin creation is the endpoint `POST /api/auth/bootstrap-super-admin`.
- Listener: `app.listen(port)`; on `EADDRINUSE` retries `port+1` up to 10 times (5000–5010 inclusive); any other error → `process.exit(1)`.
- **No graceful shutdown** (`SIGTERM`/`SIGINT`/`mongoose.disconnect()`), no `uncaughtException`/`unhandledRejection` handlers, no cron jobs. The only background timer in the backend is the rate limiter's 5-minute cleanup `setInterval`, which keeps the event loop alive.

### 2.3 Environment variables

Documented in `server/.env.example`:

| Variable | Purpose / default |
|---|---|
| `PORT` | API port, default `5000` |
| `NODE_ENV` | `development` / `production` / `staging`; gates error messages, seeding, in-memory fallback |
| `MONGODB_URI` | Mongo connection; default `mongodb://127.0.0.1:27017/bper` |
| `JWT_SECRET` | **Required**; signs JWTs (`expiresIn: '30d'`) |
| `FRONTEND_URL` | Used in email links; default `http://localhost:3001` |
| `CORS_ORIGIN` | Comma-separated extra allowed origins (localhost:3000/3001/5173 are always allowed) |
| `SMTP_HOST` / `SMTP_PORT` | Default `smtp.gmail.com` / `587` (`secure` only when 465) |
| `SMTP_USER` / `SMTP_PASS` | Gmail App Password (whitespace stripped from pass) |
| `SMTP_FROM` | Default `"BPER Platform" <SMTP_USER>` or `<no-reply@bper.local>` |

Referenced in code but **not** in `.env.example`:

| Variable | Where / meaning |
|---|---|
| `SUPER_ADMIN_BOOTSTRAP_KEY` | `bootstrapController`; missing → 500; one-time bootstrap secret |
| `ALLOW_INMEMORY_FALLBACK` | Must be exactly `'true'` to allow in-memory DB on connection failure |
| `HF_TOKEN` | `taxonomyController`; Hugging Face inference token for NLP mapping in production |
| `ALLOW_MULTIPLE_SUBMISSIONS_PER_PERIOD` | WDT; multiple submissions allowed unless exactly `'false'` |
| `API_BASE_URL`, `VERIFY_MANAGER_EMAIL/PASSWORD`, `VERIFY_EMPLOYEE_EMAIL/PASSWORD` | verification scripts only |

Root `.env.example` additionally mentions `GEMINI_API_KEY`, `APP_URL`, `FORCE_WINDOW_OPEN=true` (not consumed by the current backend code path).

### 2.4 Container and CI/CD

`server/Dockerfile`: two-stage `node:22-alpine`.
- `deps`: creates group `nodejs` (gid 1001) and user `nodeuser` (uid 1001), `COPY package*.json ./`, `npm install --omit=dev && npm cache clean --force`.
- `runner`: copies `/etc/passwd`, `node_modules`, `COPY . .`, `EXPOSE 5000`, `USER nodeuser`, `CMD ["node", "index.js"]`.
- Quirks: `npm install` (not `npm ci`; no `server/package-lock.json`), dev deps excluded, no `.env` baked in, no `HEALTHCHECK`.

`server/.dockerignore` excludes `node_modules/`, `.env`, `.git/`, `scratch/`, and globs `check_*.js`, `cleanup_*.js`, `debug_*.js`, `delete_*.js`, `fix_*.js`, `migrate_*.js`, `preview_*.js`, `quick_check.js`, `remove_*.js`, `seed_6x6*.js`, `seed_test_conditions.js`, `status_check.js`, `test_*.js`, `verify_*.js`, `*.md`. `seed_bper.js`, `scripts/`, `services/`, `utils/`, and all runtime code remain in the image.

Workflows (all `workflow_dispatch`):
- `deploy-azure.yml`: production ACA deploy, smoke tests, automatic rollback, traffic assertions pinned to revision `bper-backend--0000039`.
- `bper-traffic-rollout.yml`: manual weights for revisions 43 (canary/full) and 39 (rollback target).
- `bper-recovery.yml`: runs `node server/scripts/execute_bper_recovery.js`; verifies Rev 39 is at 100% before and after.
- `azure-diag-job.yml`: creates a temporary ACA job running `server/scripts/azure_mongo_diagnostics.js` with guaranteed cleanup.
- `deploy-staging.yml`: branch guard `review/bper-portal-points-1-10`, requires `MONGODB_URI_STAGING` targeting database **exactly** `BPER_STAGING`, isolated staging resources/credentials.

---

## 3. Middleware and error handling

### 3.1 `middleware/apiErrorHandler.js`

Exports `ApiError`, `correlationIdMiddleware`, `errorHandler`, `notFoundHandler`, `sanitizeLog`.

- `ApiError(statusCode, code, message, details = null)` sets `.statusCode`, `.code`, `.details`. **Exported but never used by app code** (only tests reference it); controllers throw plain `Error` with ad-hoc `statusCode`/`code`.
- `correlationIdMiddleware`: `req.id = req.headers['x-request-id'] || crypto.randomUUID()`, sets response header `x-request-id`. Incoming IDs are trusted verbatim.
- `sanitizeLog(data)`: masks Mongo URI credentials (`/:(...){4,}@/`), `Bearer <token>` → `Bearer ****`, and `password...` → `password="****"`.
- `errorHandler(err, req, res, next)`:
  - `statusCode = Number.isInteger(err.statusCode || err.status) ? ... : 500`
  - `code = err.code || 'INTERNAL_SERVER_ERROR'`; `message = err.message || 'An unexpected error occurred.'`
  - Mappings in order: `JsonWebTokenError` → `AUTH_TOKEN_INVALID`; `TokenExpiredError` → `AUTH_TOKEN_EXPIRED`; `ValidationError` → `VALIDATION_ERROR` with `details = Object.keys(err.errors).map(k => ({field:k,message:...}))`; `CastError` → `RESOURCE_NOT_FOUND`; `err.code === 11000` → `DUPLICATE_ENTRY`; `statusCode === 500 && NODE_ENV === 'production' && !err.isExplicitUserSafe` → generic user-safe message.
  - Logs `[API Error] [requestId] METHOD URL` with sanitized message/stack.
  - Response: `{ success:false, message, error:{ code, message, requestId, ...(details ? {details} : {}) } }`.
- `notFoundHandler`: `404 { success:false, message:"API endpoint '<originalUrl>' not found.", error:{code:'ROUTE_NOT_FOUND', message, requestId} }`.

### 3.2 `middleware/verifyToken.js`

Default export. Reads `Authorization: Bearer <token>` (the literal `Bearer ` prefix is case-sensitive), `jwt.verify(token, JWT_SECRET)`.

- Missing → `401 { success:false, message:'No token, authorization denied', error:{code:'AUTH_TOKEN_MISSING', message, requestId} }`.
- Expired → `401 AUTH_TOKEN_EXPIRED` / `Session has expired. Please log in again.`
- Invalid → `401 AUTH_TOKEN_INVALID` / `Token is not valid`.
- **Temporary-password gate**: if decoded `mustChangePassword === true`, only these paths pass (query string stripped):
  `/api/auth/me`, `/api/auth/me/change-password`, `/api/auth/change-password`, `/me`, `/me/change-password`, `/change-password`.
  Otherwise `403 {success:false, code:'PASSWORD_CHANGE_REQUIRED', message, error:{code:'PASSWORD_CHANGE_REQUIRED', message, requestId}}`.
- Success → `req.user = decoded`. Login JWT payload is `{userId, role, email, mustChangePassword}`; register JWT payload is `{userId}` only (hence DB fallbacks in role guards).

### 3.3 `middleware/tenantContext.js` — `resolveTenantScope(options = { required: true })`

Async middleware. Reads requested scope from `x-company-id` / `x-project-id` headers, falling back to `companyId` / `projectId` in query then body. Steps:

1. No `req.user` → `401 {message:'Authentication required for tenant context.'}`.
2. `actorId = req.user.userId || req.user.id || req.user._id`; `User.findById(actorId).select('role mustChangePassword')` **on every request**. If `mustChangePassword` → `403 {success:false, code:'PASSWORD_CHANGE_REQUIRED', message:'You must change your temporary password before accessing any project or tenant resources.'}` (no nested `error` object — differs from `verifyToken`).
3. Optional scope + no ids supplied → `req.tenantScope = {}`, next.
4. Company-only scope (companyId, no projectId): non-super-admin needs an active `CompanyMembership` with `role:'company_admin'` → else `403 'Forbidden: Company-wide access requires Company Admin privileges. Please select an authorized project.'`. Sets `req.isCompanyAdmin=true`, `req.userProjectRole='company_admin'`, `req.tenantScope={companyId}`.
5. No projectId otherwise: auto-resolve **only** for roles not in `['super_admin','admin','company_admin']` with exactly one active `UserProjectMembership` (with project-admin revocation check). Otherwise `required` → `400 'Tenant context requires x-project-id header or projectId parameter.'`; optional → empty scope.
6. With projectId: validate ObjectId; `Project.findById` (404 if missing); reject `status === 'archived'` or `isArchivedDemo` with `403 'Forbidden: This project is archived and cannot be accessed.'`; company must exist and be active (`400`); if raw companyId supplied it must equal `project.companyId` (`400 'Project does not belong to the specified company.'`).
7. Authorization: `super_admin` → `req.isSuperAdmin=true`, `req.userProjectRole='super_admin'`; active company `company_admin` membership → `req.isCompanyAdmin=true`, `req.userProjectRole='company_admin'`; else active `UserProjectMembership` required (`403 'Forbidden: You do not have an active membership in this project.'`) → `req.userProjectRole = membership.role`, `req.projectMembership = membership`.
8. Injects `req.tenantScope = {companyId, projectId}` as **ObjectIds from the resolved Project**, not raw strings.
9. `catch` → `500 {message:'Internal tenant scoping error.', error: err.message}`.

Note: the file's doc comment says super admins must provide both companyId and projectId, but the implementation requires only `projectId`; companyId is optional and only checked for equality.

### 3.4 `middleware/tenantAuth.js`

All guards use actor `req.user.userId || req.user.id || req.user._id`. Most wrap logic in `try/catch` → `500 {message:'Internal authorization error.', error: err.message}`. Responses are **flat** `{message}` (no standardized envelope).

| Export | Behavior |
|---|---|
| `requireCompanyAdmin` | 401 no user; companyId from `params.companyId || params.id || body.companyId || query.companyId`; 400 invalid ObjectId; `super_admin` bypass (`req.isSuperAdmin=true`); else active `CompanyMembership{role:'company_admin', isActive:true}` required → 403 `'Forbidden: You do not have company administrator privileges for this company.'`; sets `req.companyMembership`. |
| `requireProjectCreationPermission` | companyId from `body.companyId || params.companyId` only; super_admin bypass; active CompanyMembership required (403 no active membership); `company_admin` allowed; `project_admin` allowed only if `canCreateProjects === true`; sets `req.companyMembership`. |
| `requireProjectAdmin` | projectId from `params.projectId || params.id || body.projectId`; super_admin bypass; `Project.findById` (404); active company-level `company_admin` membership of parent company → allowed with `req.isCompanyAdmin=true`; else active `UserProjectMembership{role:'project_admin'}`. Revocation rule: a deactivated company-level `project_admin` membership with **no** active company membership → `403 'Your Project Admin access in this company has been revoked.'`; otherwise 403 `'...no project administration privileges'`. Sets `req.project`, `req.companyMembership`, `req.projectMembership`, `req.isCompanyAdmin`. |
| `requireProjectSuperManager` | bypass if `req.isSuperAdmin === true` or global `super_admin`; projectId from `req.tenantScope?.projectId || x-project-id || params.projectId || params.id`; active `UserProjectMembership{role:'super_manager'}` required → `403 'Super Manager access is required for this project.'`; sets `req.projectMembership`, `req.userProjectRole='super_manager'`. |
| `requireSuperAdmin` | strict global `role === 'super_admin'` (the `superadmin` alias accepted in controllers is **not** accepted here); `403 'Forbidden: Super Admin privileges required.'`. Async **without** try/catch — a DB error becomes an unhandled rejection under Express 4. |
| `requireRolesOrProjectRole(allowedGlobalRoles = [], allowedProjectRoles = ['project_admin'])` | Factory returning a sync middleware; lowercases both lists at creation. Precedence: no user → 401; `req.isSuperAdmin`/global `super_admin` → pass; `req.isCompanyAdmin === true` → **unconditional pass**; `req.userProjectRole` → allowed if in `allowedProjectRoles`, or if `manager`/`super_manager` and `'manager'` is in `allowedGlobalRoles`, else `403 'Insufficient project-level permissions.'`; else global role in list → pass; else `403 'Insufficient permissions'`. No DB access — relies on upstream `resolveTenantScope`. |

### 3.5 `middleware/roleAccess.js`

`requireRoles(allowedRoles = [])`: `401 {message:'No token, authorization denied'}` if no `req.user`; lowercases `req.user.role` and checks `allowedRoles.includes(role)` (caller's array is **not** normalized — pass lowercase strings); `403 {message:'Insufficient permissions'}`. Used by `routes/adminWhitelist.js` with `['admin']` (a `super_admin` does **not** pass). Imported but unused in `routes/wdt.js`.

### 3.6 `middleware/rateLimiter.js`

`createRateLimiter({ windowMs = 60000, max = 10, message = 'Too many requests, please try again later.', keyGenerator = null })`.

- Module-level `Map`; `setInterval(..., 5*60*1000)` purges expired records.
- Key: `req.ip || x-forwarded-for || req.socket?.remoteAddress || '127.0.0.1'` plus `req.baseUrl + req.path`; custom `keyGenerator(req)` overrides.
- First request → `{count:1, resetTime: now+windowMs}`; subsequent increments; `count > max` → `429` with `Retry-After: ceil((resetTime-now)/1000)` and flat `{message, retryAfterSeconds}`.
- Described as sliding-window in comments but implemented as a **fixed window**.

Rate-limit instances in `routes/invite.js` (all `windowMs: 60000`):

| Instance | max | Routes |
|---|---|---|
| `validateLimiter` | 30 | `GET /invite/register/:token` |
| `registrationLimiter` | 10 | `POST /invite/register/:token` |
| `codeRequestLimiter` | 5 | `POST /invite/request-verification/:token` |
| `codeVerifyLimiter` | 10 | `POST /invite/verify-email/:token` |
| `resendLimiter` | 10 | `POST /invite/:id/resend` |
| `bulkLimiter` | 5 | `POST /invite/create-bulk`, `/confirm`, `/send` |

### 3.7 Error-response conventions (important inconsistency)

- **Standardized envelope**: `verifyToken`, `apiErrorHandler`, and some `tenantContext`/`projects/my` errors → `{success:false, message, error:{code, message, requestId, details?}}`.
- **Flat messages**: all `tenantAuth` guards, `tenantContext` most paths, `roleAccess`, rate limiter 429s, and almost every controller `try/catch` → `{message: err.message}` (500) or explicit `{message}` / `{error}`.
- Controllers catch nearly everything, so the central `errorHandler` is mostly a fallback. When adding endpoints, follow the surrounding file's convention.

---

## 4. Authentication, roles and tenant isolation

### 4.1 Roles

**Global `User.role` enum**: `super_admin`, `admin`, `manager`, `employee`, `position`, `archived_demo` (plus legacy capitalized `Admin`, `Manager`, `Employee` normalized by a setter). Login-capable roles normally have passwords; `position`, `archived_demo`, `isRosterOnly`, `isVacant` records do not.

**Membership roles** (where real privilege lives):
- `CompanyMembership.role`: `company_admin`, `project_admin`, `member`; `canCreateProjects` boolean.
- `UserProjectMembership.role`: `project_admin`, `super_manager`, `manager`, `employee`.

`super_admin` and `company_admin` are **not** global User roles — they are memberships (except `super_admin` which is a global role too). Invite acceptance never elevates global role: inviting `company_admin`/`project_admin` creates a `User` with global `role:'admin'`; `super_manager` → global `role:'manager'`; granular privileges come from membership rows.

**Effective role precedence** (display in `GET /api/auth/users`): `super_admin` → `archived_demo` → `position` → scoped active `company_admin` → scoped `project_admin` → scoped `super_manager` → scoped `manager` → scoped `employee` → global `admin`/`company_admin` → global `manager`/`project_admin` → `employee`.

### 4.2 Auth lifecycle

- **Signup** (`POST /api/auth/signup` or `/register`): requires name/email/password; `AdminWhitelist` email gates global role (`admin` if whitelisted, otherwise `manager`); `role==='employee'` in body → `403 'strictly via email invitations'`; password ≥6; duplicate email/employeeId → 409; JWT `{userId}` only; 201 with user and computed hour fields. `POST /api/auth/request-access` is deprecated (always 410).
- **Login** (`POST /api/auth/login`): email/password; inactive → 403 pending approval; roster-only/vacant/position/no-password → 401 not configured for web login; sets `lastLoginAt`; JWT `{userId, role, email, mustChangePassword}` for 30 days; response includes `isProjectAdmin`, `projectAdminProjectIds`, `hasManagerMembership` (active `manager`/`super_manager` project membership in a valid project — lets the client route employee-global users holding such memberships to portal selection), `effectiveMaxMonthlyHours`.
- **`GET /api/auth/me`** / `PATCH /api/auth/me` / `POST /api/auth/me/change-password` (also `/api/auth/change-password`) / `POST /api/auth/users/:id/reset-password` — see §6.1.
- **One-time bootstrap** (`POST /api/auth/bootstrap-super-admin`): no auth; requires `SUPER_ADMIN_BOOTSTRAP_KEY`; constant-time SHA-256 `timingSafeEqual` check; `SystemConfig{key:'super_admin_bootstrap_state'}`; atomic `findOneAndUpdate` claim; subsequent calls → 410; creates/elevates user to `super_admin` with `mustChangePassword:false`; `AuditLog('SUPER_ADMIN_BOOTSTRAP')`.
- **No refresh-token endpoint.** JWT lifetime is 30 days.

### 4.3 Tenant model

```
Company (tenant root; globally unique uppercase code)
└── Project (companyId required; code unique per company)
    ├── CompanyMembership      (companyId + userId; company-level role)
    ├── UserProjectMembership  (companyId + projectId + userId; project-level role)
    ├── EmployeeInvite         (companyId + projectId + projectIds[])
    ├── ProjectOnboarding ──1:1── ProjectProcessSelection
    ├── WDTFormDraft / WDTSubmission / Fitment / ProcessAnalysis / ActivityRequest
```
`User`, `Taxonomy`, `SystemConfig`, `AdminWhitelist` are global/shared. `AuditLog` carries tenant IDs only inside `metadata` via `auditLogger`.

Clients select the active tenant with `x-company-id` / `x-project-id` headers (`client/src/lib/api.ts` reads `bper.auth.tenant` from localStorage and sends both). `resolveTenantScope` validates these against memberships and overwrites them with ObjectIds from the Project document.

Super Admin is explicitly blocked from employee-level workflows: `POST /api/wdt/submit`, WDT list/detail/review, and all `/api/activity-requests` endpoints return `403` for global `super_admin`. Super Admin may still govern companies/projects and view read-only project inspection.

### 4.4 Permission quick matrix

| Operation | Required authority |
|---|---|
| Company stats/create/status, project-admin governance, project inspection | `requireSuperAdmin` |
| Company detail/update/administrators/company projects | `requireCompanyAdmin` |
| Project create | `requireProjectCreationPermission` (`company_admin`, or `project_admin` with `canCreateProjects`) |
| Project detail/update/archive/members, onboarding, process-selection admin routes | `requireProjectAdmin` |
| Process-selection send-back/approve-review/review | `requireProjectSuperManager` |
| Reports / analysis / exports | manager-level global role, `req.isCompanyAdmin`, or project role `project_admin`/`super_manager`/`manager` (see per-endpoint guards and inline `ensureManager`) |
| `PUT /api/analysis/six-by-six` | `admin`, `company_admin`, `super_admin`, or project `project_admin` — **managers excluded** |
| Admin whitelist | global `admin` only |
| `POST /api/activities/tower/custom` | inline global `admin` only |
| Assumptions read | global `admin`/`super_admin`/`company_admin`/`manager` or active project `project_admin` |
| Assumptions write | global `super_admin`/`company_admin`/`admin`, or active company-level `company_admin` membership; project admins explicitly denied |
| Invite bulk / create-bulk | Super Admin only for `create-bulk`; `create` uses a role-based matrix |

---

## 5. Data model reference (`server/models/`)

All 17 schemas use `timestamps: true` (so `createdAt`/`updatedAt` exist), default ObjectId `_id`/`__v`, `module.exports = mongoose.model('<Name>', schema)`. **No virtuals, plugins, discriminators, or `select:false` fields anywhere.** In particular `User.password` is returned by default unless callers `.select('-password')`. Array elements declared as inline object literals get implicit subdocument `_id`s; nested single paths do not.

### 5.1 `User` — collection `users`

| Field | Type / constraints |
|---|---|
| `name` | String, required |
| `email` | String, unique, sparse, lowercase (not required, no trim) |
| `password` | String; conditionally required: `!isRosterOnly && !isVacant && role !== 'position' && (role in ['admin','super_admin','manager'])`. Bcrypt-hashed in `pre('save')` with 10 salt rounds when modified; if falsy/non-string, set to `undefined` (removed) |
| `employeeId` | String, unique, sparse |
| `designation`, `band`, `client`, `location`, `supervisorName`, `supervisorTitle`, `department`, `organization` | String, default `''` |
| `employeeType` | String, default `'Full-time'` |
| `role` | String enum `['super_admin','admin','manager','employee','position','archived_demo','Admin','Manager','Employee']`, default `employee`, lowercase+trim setter |
| `isActive`, `isVacant`, `isRosterOnly`, `isArchivedDemo` | Boolean, defaults `true`,`false`,`false`,`false` |
| `archivedAt`, `lastLoginAt` | Date, default null |
| `mustChangePassword` | Boolean, default false |
| `maxMonthlyHours` | Number, default 160, min 1, max 744 |
| `hasCustomMaxHours` | Boolean, default false |
| `formAccessGranted` | Boolean, default **false** (false → "Pending User Approvals", cannot submit forms) |

Hooks: `pre('validate')` infers `department` from `designation` keywords (finance/`f&a`/account → `F&A`; hr/human resource → `HR`; scm/supply chain → `SCM`; logistic → `Logistics`), falls back to `organization`, normalizes role, and sets `formAccessGranted=true` for new admin/manager. `pre('findOneAndUpdate')` applies the same department inference to the update. Method `comparePassword(candidate)` uses bcrypt. Indexes: `email_1` unique sparse, `employeeId_1` unique sparse.

### 5.2 `Company` — collection `companies`

`name` (required, trim, 2–100), `code` (required, unique, trim, uppercase, 2–20), `description` (default `''`), `isActive` (default true, indexed), `createdBy` (OID ref User, required, immutable). Indexes: `{code:1}` unique and `{isActive:1}` (both duplicated with field-level declarations). Tenant root.

### 5.3 `Project` — collection `projects`

`companyId` (OID ref Company, **required**), `name` (required, 2–100), `code` (required, uppercase, 2–20), `department` (required), `description` (default `''`), `status` enum `['active','archived','draft']` default active, `createdBy` (OID ref User, required, immutable). Indexes: `{companyId:1, code:1}` unique, `{companyId:1, status:1}`. Second tenant axis. `isArchivedDemo` is referenced in middleware but **not declared** in the schema (always falsy unless legacy data).

### 5.4 `CompanyMembership` — collection `companymemberships`

`userId`, `companyId` (OID refs, required), `role` enum `['company_admin','project_admin','member']` required, `canCreateProjects` (Boolean, default false), `isActive` (default true), `createdBy` (required, immutable), `deactivatedAt`/`deactivatedBy`/`reactivatedAt`/`reactivatedBy` (audit stamps).

Indexes: unique partial `{companyId:1,userId:1}` where `isActive:true` (`idx_active_company_membership_unique`); `{userId:1,isActive:1}`; `{companyId:1,role:1}`; `{companyId:1,canCreateProjects:1}`. At most one active membership per (company,user); historical inactive rows allowed.

### 5.5 `UserProjectMembership` — collection `userprojectmemberships`

`userId`, `companyId`, `projectId` (OID refs, required), `role` enum `['project_admin','super_manager','manager','employee']` required, `employeeId` (String, setter trims or nulls), `managerEmployeeId` (String), `formAccessGranted` (default **true**), `isActive`, `createdBy` (required, immutable), deactivation/reactivation stamps like CompanyMembership.

Indexes: unique partial `{projectId:1,userId:1}` where `isActive:true` (`idx_active_project_user_unique`); unique partial `{projectId:1,employeeId:1}` where `isActive:true` and employeeId is a non-empty string (`idx_project_employeeId_partial_unique`); `{companyId:1,projectId:1}`; `{projectId:1,role:1}`.

### 5.6 `EmployeeInvite` — collection `employee_invites` (most complex model)

- Nested `deliveryHistory[]` (`{_id:false}`): `channel` enum `email|manual_copy|manual_share_confirm`, `event` enum `sent|failed|copied|confirmed_shared`, `timestamp`, `errorMessage`, `adminId`.
- Nested `lifecycleHistory[]` (`{_id:false}`): archived prior tokenHash, deliveryStatus, registrationStatus, sentAt/linkCopiedAt/manuallySharedAt/expiresAt, errorMessage, archivedAt, reason (`resend`, `reinvited`, `revoked`, `accepted`, `replaced`).
- Main fields: `companyId`, `projectId` (nullable OIDs), `projectIds[]`, `name` (required), `email` (required, lowercase), `employeeId`, `role` enum `company_admin|project_admin|super_manager|manager|employee` default employee, `department`, `tokenHash` (SHA-256 hex **only**, never plaintext), `expiresAt` (default 7 days), email-verification fields (`emailVerificationTokenHash`, `emailVerificationExpiresAt`, `emailVerificationAttempts`, `emailVerificationLastSentAt`, `isEmailVerified`), `lockAcquiredAt`, `deliveryStatus` enum `pending|email_sent|link_copied|manually_shared|delivery_failed|unknown`, `sentAt`/`linkCopiedAt`/`manuallySharedAt`, `copyCount`, `errorMessage`, `registrationStatus` enum `not_registered|registered|expired|revoked|registration_failed`, `registeredAt`/`registrationFailedAt`/`revokedAt`, `registrationFailureReason`, `revokedBy`, `deliveryHistory[]`, `lifecycleHistory[]`, legacy `status` enum `pending|sent|registered|revoked|expired|failed`, `uploadedBy`, `targetUserId`.
- `pre('save')` derives legacy `status`: registration state > expiry > delivery failure > delivery success > pending.
- Indexes: unique partial `uniq_company_admin_invite` `{email,companyId,role}` where `role:'company_admin'`; unique partial `uniq_project_invite` `{email,companyId,projectId,role}` where `role:{$in:['project_admin','super_manager','manager','employee']}`. The plain `email` index is **non-unique** (legacy global unique dropped by migration).
- Static `EmployeeInvite.hashToken(token)` → sha256 hex.

### 5.7 `WDTSubmission` — collection `wdtsubmissions`

- Scope: `companyId`, `projectId` (nullable OIDs in schema, required by controller), `submittedByUserId` (**String**, not a ref), `idempotencyKey`, `idempotencyPayloadHash` (`v1:<64 hex>`), `batchId`, `reportingPeriod` (`YYYY-MM`), `importedAt`, `sourceExtractionDate`, `isHistoricalSnapshot` (default true).
- Identity: `referenceId` (required, unique — public lookup id), `submittedAt`, `month`, `year`, `status` enum `Under Review|Approved|Changes Requested` default `Under Review`.
- `employee` inline: `employeeId`, `name`, `email`, `department`, `designation`, `tower`, `grade`, `originalGradeAtSubmission`, `standardizedGradeAtSubmission`, `employeeType`, `organization`, `location` (all String), `occupancyStatus` enum `Occupied|Vacant` default Occupied, `isVacant` default false.
- `payload.rows[]`: `activityCategory`, `majorProcess`, `process`, `subProcess`, `frequency`, `volumesMonthly`, `timePerTransactionMinutes`, `timeTakenHoursPerMonth`, `fte`, `processShare`, `applicationsUsed`, `comments`, `originalCustomInput`, `isAiMapped`, `aiConfidence`, `activityRequestId` (String), `approvalStatus` enum `Pending|Approved|Rejected`, `rejectionReason`.
- Computed: `totalHours`, `utilization`, `coreCount`, `supportCount`, `pendingFrom`; `reviewHistory[]` `{reviewedAt, managerName, status, comment}`; `editRequest` `{status: none|pending|approved|rejected, reason, targetArea, details, requestedAt, requestedBy, decidedAt, decidedBy, decisionComment}`.
- Unique partial index on `{submittedByUserId, companyId, projectId, idempotencyKey}` gated by `$type` checks on all four fields.
- `pre('validate')` coherence check: idempotent submissions need a nonblank string `submittedByUserId`, valid ObjectId companyId/projectId, nonblank `idempotencyKey`, and `idempotencyPayloadHash` matching `/^v1:[a-f0-9]{64}$/i`.
- `pre('save')`: for each row with volume+minutes, `timeTakenHoursPerMonth = vol*min/60`; `fte = hours/std`; `totalHours = Σ hours` over rows whose `approvalStatus !== 'Rejected'`; `utilization = totalHours/std`; `processShare = rowHours/totalHours*100` (0 for rejected rows); sets `reportingPeriod` when month/year present; derives `employee.isVacant` from name `'vacant'` or flag; sets `occupancyStatus`; snapshots `originalGradeAtSubmission` and computes `standardizedGradeAtSubmission` via `standardizeGrade`. `std` comes from `getEffectiveStandardMonthlyHours()` with 160 fallback. **No guard on `payload.rows` existence** — a missing array throws.

### 5.8 `WDTFormDraft` — collection `wdtformdrafts`

`userId`, `companyId`, `projectId` (all required OIDs), `month` (default current), `year` (default current), `currentStep` (1–4, default 1), `payload` (Mixed), `clientUpdatedAt` (Number, default 0, used for last-write-wins). Unique `{userId,companyId,projectId,month,year}`.

### 5.9 `ProcessAnalysis` — collection `processanalyses`

`companyId`, `projectId` (nullable OIDs), `process`, `department`, `type` (all required String), `criteria[]` (String enum `H|M|L|-`), `score` (Number), `consolidated` (Boolean; `null` = unassessed/N/A), `lastUpdatedBy` (OID ref User). Unique `{companyId,projectId,process,department}`.

Hooks `pre('save')` and `pre('insertMany')` call `applyComputedFields`:
```
score = count('H', criteria[0..5]) + count('L', criteria[6..11])   // when criteria non-empty
isAllPending = criteria.length===0 || criteria.every(c => c === '-')
if (isAllPending) consolidated = null
if (consolidated === null) return                                  // explicit "unassessed"
hasException = criteria[9] === 'H'                                  // Proximity
            || (criteria[6] === 'H' && criteria[7] === 'H')         // Sensitivity + Criticality
consolidated = hasException ? false : score >= 7
```
`consolidated === undefined` differs from `null`: unset runs the exception logic; explicit null short-circuits. Criteria index map: 6 Sensitivity, 7 Criticality, 8 Controls, 9 Proximity, 10 Regulatory, 11 Skill.

### 5.10 `Fitment` — collection `fitments`

`companyId`, `projectId` (nullable OIDs), `employeeId` (String, required), `parameters[]` `{parameter, response, score, weight}`, `weightedScore`, `fitmentLabel` enum `FIT|TRAIN TO FIT|UNFIT` default UNFIT, `lastEvaluatedAt`. Unique `{projectId,employeeId}`. `pre('save')`: `weightedScore = round(Σ (score/5)*weight, 1)`; `>=80 → FIT`, `>=65 → TRAIN TO FIT`, else UNFIT; empty parameters leave old values untouched.

### 5.11 `ActivityRequest` — collection `activityrequests`

`companyId`/`projectId` (nullable OIDs from `req.tenantScope`), `employee` inline `{userId (ref), name (required), email (required), department default 'General', designation, tower}`, `majorProcess`/`process`/`activityName`/`justification` (required, trimmed), `status` enum `Pending|Approved|Rejected` default Pending, `reviewedBy` inline `{userId,name,email}`, `reviewedAt`, `adminRemarks`, `rejectionReason`. Indexes on companyId, projectId, status. Approval upserts the activity into `Taxonomy.subProcesses` via `$addToSet`, rolling back the request to Pending if that fails.

### 5.12 `Taxonomy` — collection `taxonomies` (global)

`majorProcess` (required), `process` (required), `subProcesses[]` (String), `tags[]` (String; NLP keyword boosting), `department` (optional), `portal` enum `employee|manager|all` default all, `isActive` default true. Unique `{majorProcess,process}`. Shared catalog — **not** tenant scoped. Approved ActivityRequests merge into `subProcesses`; WDT rows, ProcessAnalysis, and ProjectProcessSelection reference taxonomy strings by value.

### 5.13 `ProjectOnboarding` — collection `project_onboarding`

One document per `{companyId,projectId}` (unique `uniq_project_onboarding`). `status` enum `in_progress|completed` default in_progress. Four nested step sub-schemas (`{_id:false}`):
- `superManagerInvite`: `status` enum `not_started|invited|accepted|skipped`, `inviteId` (ref EmployeeInvite), `completedAt`.
- `processSelection`: `status` enum `not_started|draft|in_review|changes_requested|changes_made|sm_approved|approved`, `completedAt`.
- `assumptions`: `status` enum `not_started|completed|skipped`, `completedAt`.
- `teamInvites`: same enum as assumptions.
`completedBy`, `completedAt`. State machine lives in `services/onboardingService.js` (§7.3).

### 5.14 `ProjectProcessSelection` — collection `project_process_selections`

One document per project (unique `uniq_project_process_selection`). `companyId`, `projectId` (required), `items[]` `{majorProcess, process, subProcesses[], activities[]}` (`{_id:false}`), `status` enum `draft|in_review|changes_requested|changes_made|sm_approved|approved` default draft, `submittedBy`/`submittedAt`, `reviewedBy`/`reviewedAt`, `approvedAt`, `history[]` `{action, actorId, note, at}` (`{_id:false}`). Workflow in `processSelectionController.js` (§7.4).

### 5.15 `SystemConfig` — collection `system_configs` (global singleton)

`key` (required, unique, default `organization_assumptions`). Nested `scenarioAssumptions` `{efficiencyFactor default 0.35 min0 max1, costPerFteLakhs default 10 min0 max1000}`; `screeningSettings` `{standardMonthlyHours default160 min1 max744, screeningThresholdHours default26 min0 max744, screeningKeywords[] default ['automation','rpa','repeat'] with non-empty validator}`; `inviteSettings{expiryDays default7 min1 max365}`; `processCategoryMappings[]` `{majorProcess, category core|support}` with uniqueness validator; `updatedBy`; bootstrap fields `bootstrapCompleted`, `completedAt`.

Statics: `DEFAULT_ASSUMPTIONS_KEY`, `DEFAULT_SCENARIO_ASSUMPTIONS`, `DEFAULT_SCREENING_SETTINGS`, `DEFAULT_INVITE_SETTINGS`, `DEFAULT_PROCESS_CATEGORY_MAPPINGS` (18 entries: `Additional Activities - Meeting/Others/Training` and `Others` → support; the rest → core), `getDefaults()`. `workingDaysPerMonth` exists in `DEFAULT_SCREENING_SETTINGS` but is **not persisted** (not a schema field). `getDefaults()` returns a computed `isDefault:true` key that is not a schema field.

### 5.16 `AdminWhitelist` — collection `admin_whitelist` (global)

`email` (required, unique, lowercase, trim), `createdBy` (OID ref User, default null). Gates signup role assignment.

### 5.17 `AuditLog` — collection `auditlogs`

`actor` inline `{userId (OID ref, required), name (required), email (required)}`, `action` (required), `targetType` (required), `targetId` (**String**, required), `description`, `metadata{previousValue: Mixed, newValue: Mixed, ip: String}`. `auditLogger.logAction` also passes `companyId`/`projectId` keys into metadata, which are dropped by strict mode unless nested in `newValue`. Reports filter `metadata.newValue.projectId` etc.

### 5.18 Relationship / ownership map

```
Company ─┬─ Project ─┬─ CompanyMembership (company role)
         │           ├─ UserProjectMembership (project role)
         │           ├─ EmployeeInvite ──< ProjectOnboarding.superManagerInvite.inviteId
         │           ├─ ProjectOnboarding ──1:1── ProjectProcessSelection
         │           ├─ WDTFormDraft / WDTSubmission
         │           ├─ Fitment / ProcessAnalysis / ActivityRequest
         └─ (global) User, Taxonomy, SystemConfig, AdminWhitelist
```
`User` is global identity; membership tables create tenant association. String IDs (not refs): `WDTSubmission.submittedByUserId`, `payload.rows[].activityRequestId`, `editRequest.requestedBy/decidedBy`, `Fitment.employeeId`, `UserProjectMembership.employeeId/managerEmployeeId`, `AuditLog.targetId`.

---

## 6. API reference — governance and workflows

All endpoints are mounted under `/api`. Unless noted, every route uses `verifyToken`. "Required scope" means `resolveTenantScope({required:true})`; "optional scope" means `{required:false}`.

### 6.1 `/api/auth` (`controllers/authController.js`, `routes/auth.js`)

| Method + path | Middleware | Behavior |
|---|---|---|
| `POST /signup`, `POST /register` | public | Whitelist-gated registration; see §4.2. 201 `{message,token,user}`; 400/403/409/500. |
| `POST /request-access` | public | Always 410 deprecated. |
| `POST /login` | public | See §4.2. 200 `{token,mustChangePassword,user}`; 401/403. |
| `GET /me` | verifyToken | `User.findById(req.user.userId).select('-password')`, 404 if missing; injects `effectiveMaxMonthlyHours`, `standardMonthlyHours`, `isProjectAdmin`, `projectAdminProjectIds`, `hasManagerMembership`; overrides `maxMonthlyHours` with standard when no explicit custom override. |
| `PATCH /me` | verifyToken | Allowed fields: name, designation, location, organization, supervisorName, supervisorTitle, client, band, maxMonthlyHours, department. Empty name → 400; audits `PROFILE_UPDATED`; invalidates fitment cache. 200 `{message,user}`. |
| `POST /me/change-password`, `POST /change-password` | verifyToken | Body `{currentPassword,newPassword}`; new ≥8, must differ; verifies current; sets `mustChangePassword:false`; audits `PASSWORD_CHANGED`; signs fresh JWT; 200 `{message,token,mustChangePassword:false,user}`. |
| `GET /users` | verifyToken, optional scope, `requireRolesOrProjectRole(['manager','admin','company_admin','super_admin'],['project_admin'])` | Query `recordType` (`all|login_accounts|operational_staff|vacancies|archived_demos`), `role`, `department`, `status`, `search`, `companyId`, `projectId`, `page`, `limit`, `includeMemberships`. Excludes `super_admin`; super admins restricted to governance roles. **Write side effect on GET**: mutates users in place to fill missing name/employeeId/band/designation/client and auto BPER IDs. Computes 7 count breakdowns, `totalWorkforcePositions = operationalStaff + vacancies`, membership maps, `recordCategory`, tenant-scoped `effectiveRole`; optional WDT-participant fallback synthesizes `roster-*` records. 200 `{users,counts}`. |
| `PATCH /users/bulk` | verifyToken, **required scope**, role guard | Body `{userIds, action, role}`; super_admin → 403; actions `deactivate`, `activate`, `change_role` (global admin only), `grantFormAccess`, `revokeFormAccess`; scoped targets must be active members; audits `USER_DEACTIVATED|USER_ACTIVATED|USER_ROLE_CHANGED` (form-access actions also log as `USER_ROLE_CHANGED`); invalidates fitment cache. |
| `POST /users/upload` | verifyToken, required scope, role guard | Body `{users:[...]}`; super_admin → 403; per-row validation and 5 matching cases (exact email update, emp-id→email link, email→emp-id assignment, new roster-only user with no password, conflict detection); protects vacant/archived records; audits `USERS_BULK_UPLOADED`; 200 `{added,updated,skipped,failed,errors[]}`. |
| `PATCH /users/:id` | verifyToken, optional scope, role guard | `verifyActorCanManageTargetUser` check; super_admin restricted to governance targets; vacant positions cannot become login accounts; archived demos cannot reactivate; non-admins have `role,maxMonthlyHours,hasCustomMaxHours` stripped; `maxMonthlyHours` 1–744 or null/''/0 clears override; 200 `{message,user}`. |
| `POST /users/:id/reset-password` | verifyToken, optional scope, role guard | Body `{tempPassword}`; hashes via pre-save; no email sent. |
| `POST /bootstrap-super-admin` | public | One-time bootstrap; see §4.2. 201/400/401/410/500. |

`resolveUserMembershipFlags(userId)` (login/`me`/change-password) filters active `project_admin` project memberships whose company-level `project_admin` membership was deactivated, excludes archived/demo projects and inactive companies, and also computes `hasManagerMembership` from active `manager`/`super_manager` memberships in valid projects.

### 6.2 `/api/invite` (`controllers/inviteController.js`, `routes/invite.js`)

Helpers: `generateSecureToken()` = `crypto.randomBytes(32).toString('hex')`; `hashToken()` = sha256; `activeSuperManagerInviteFilter()` enforces at most one active SM per project; `resetExistingInvite()` archives old lifecycle on re-invite; `canActorManageInvite()` = super_admin, active company_admin of the company, or active project_admin/manager on the project. All public endpoints are rate-limited (§3.6).

Public lifecycle:

| Method + path | Behavior |
|---|---|
| `GET /register/:token` | Looks up by `tokenHash`; archived token → 410 superseded; registered/revoked/expired → 410. Returns `{name,email,role,department,company,project,projects,expiresAt,expiresInDays,isExistingAccount,isEmailVerified,hasVerificationCodeIssued,requiresEmailVerification}`. |
| `POST /request-verification/:token` | 60s resend cooldown → 429; 6-digit `crypto.randomInt(100000,999999)` code, sha256-hashed, 10-minute expiry, attempts reset; sends email; returns `devCode` **only** when SMTP unconfigured. |
| `POST /verify-email/:token` | Body `{code}`; ≥5 failed attempts → invalidate + 429; expired → 410; wrong → 401 with remaining attempts; success sets `isEmailVerified:true`. |
| `POST /register/:token` | Body `{password, existingUserPassword, verificationCode}`. Atomic lock via `findOneAndUpdate` with 30s stale-lock recovery. Existing-account path requires `existingUserPassword` (missing → 400 `requireExistingPassword:true`, wrong → 401) and **never elevates global role**. New-user path: email verification if code hash present, password ≥6, upgrades roster-only user or creates one (`company_admin|project_admin → role 'admin'`, `super_manager → 'manager'`). Assigns CompanyMembership (company_admin/project_admin get their role + `canCreateProjects`; others `member`) and per-project UserProjectMembership. Finalizes invite (`registered`, `targetUserId`, token archived into lifecycle with reason `accepted`, `tokenHash=null`), `AuditLog('INVITATION_ACCEPTED')`, best-effort onboarding `markStep(superManagerInvite,'accepted')`. 200 `{message,role}`. |

Enterprise endpoints:

| Method + path | Auth | Behavior |
|---|---|---|
| `POST /create` | verifyToken | Body `{name,email,role,companyId,projectId,projectIds,department,deliveryMethod}`. No `super_admin` invites. Permission matrix: Super Admin may invite only `company_admin|project_admin` with companyId; company_admin may invite `project_admin,manager,employee` (not company_admin); project_admin → `super_manager|manager|employee`; manager/super_manager → `employee`; employee → none. Scoped duplicate check (email+company+role+project overlap) → 409; one active SM per project → 409. Token/hash generated, expiry from config, link `${FRONTEND_URL}/register/<token>`, email or `link_copied`; reuses expired/revoked scoped docs; onboarding hooks; `AuditLog('INVITATION_CREATED')`. 201 `{message,deliveryStatus,inviteToken (once),inviteLink,expiresInDays,invite}`. |
| `POST /create-bulk` | verifyToken, bulkLimiter | **Super Admin only**. Body `{rows:[{name,email}], role:'company_admin'|'project_admin', companyId, projectId?, projectIds?}`, ≤100 rows. 201 `{created,failed,results,invalidRows,expiresInDays}`; raw link only for non-emailed rows. |
| `GET /list` | verifyToken | Query `search,status,companyId,projectId,page,limit` + `x-project-id`. Scoped by company/project memberships; super_admin sees only governance roles; raw tokens never exposed. 200 `{invites,total,page,limit}`. |
| `POST /:id/revoke` | verifyToken | Authority check; registered → 400; archives lifecycle (reason `revoked`), nulls tokenHash; SM revoke resets onboarding step; `AuditLog('INVITATION_REVOKED')`. |
| `POST /:id/resend` | verifyToken, resendLimiter | Body `{deliveryMethod}`. New token/hash/expiry; resets registration; delivers; appends deliveryHistory; `AuditLog('INVITATION_RESENT')`; returns raw token once. |
| `POST /upload` | verifyToken, required scope, role guard, bulkLimiter | Legacy: validates rows → `{valid,invalid,total}`. |
| `POST /send`, `POST /confirm` | verifyToken, required scope, role guard, bulkLimiter | Legacy bulk employee/manager invites from `req.tenantScope`; manager invites require admin actor; marks `teamInvites` step completed; `AuditLog('BULK_INVITATIONS_CREATED')`. |
| `POST /resend/:id` | verifyToken, resendLimiter | Alias of enterprise resend. |
| `POST /:id/mark-copied`, `POST /:id/confirm-shared` | verifyToken | Set `deliveryStatus='link_copied'` / `'manually_shared'` with timestamps; 200 `{success:true}`. |
| `GET /status` | verifyToken, required scope, role guard | Returns raw invite docs filtered by tenant scope (no sanitization). |

### 6.3 `/api/companies` (`controllers/companyController.js`, `routes/company.js`)

| Method + path | Authority | Behavior |
|---|---|---|
| `GET /stats/overview` | super admin | 9 parallel counts: active/inactive/archived companies and projects, admins/managers/employees, total workforce, per-company maps. |
| `POST /` | super admin | Body `{name,code,description,domain}`; uppercase unique code → 409; creates active company; 201. |
| `GET /` | verifyToken | `search,status,page,limit,includeArchived`; non-super-admin limited to active `company_admin` memberships. |
| `GET /:id`, `PATCH /:id` | `requireCompanyAdmin` | Archived/inactive → 404 unless `?includeArchived=true` + super admin. |
| `PATCH /:id/status` | super admin | `{isActive:boolean}` required. |
| `POST /:id/administrators` | `requireCompanyAdmin` | Body `{userId|email,name,role,canCreateProjects}`; creates placeholder user with random temp password if needed; upserts CompanyMembership. |
| `GET /:id/administrators` | `requireCompanyAdmin` | `includeInactive`, `role` filter; populates userId. |
| `PATCH /:companyId/administrators/:adminId/status` | `requireCompanyAdmin` | Sets deactivation/reactivation stamps; deactivating a company-level `project_admin` also deactivates their active `UserProjectMembership{role:'project_admin'}` in that company. |
| `POST /:companyId/administrators/:adminId/replace` | `requireCompanyAdmin` | Deactivates old membership, finds/creates new user, assigns company_admin. |
| `GET /:companyId/projects` | `requireCompanyAdmin` | Delegates to `projectController.listCompanyProjects`. |
| `GET /:companyId/projects/:projectId/inspection` | super admin | Read-only, **no PII**: metadata + governance admins + aggregate FTE/submission metrics, baseline 160, top-10 tower/department/activity charts; 200 `{readOnly:true,...}`. |
| `GET /:companyId/project-admins` | super admin | `{projectAdmins,companyProjects,candidateUsers}` with activation state from latest invites. |
| `POST /:companyId/project-admins` | super admin | Body `{userId|email,name,projectIds,canCreateProjects,accountSetupMethod:'invite'|'temp_password'}`. `assignProjectAdminInternal`: creates user with `mustChangePassword:true` for temp password, upserts CompanyMembership, syncs project memberships, creates activation invite, `AuditLog('PROJECT_ADMIN_ASSIGNED')`. Returns temporary password once. |
| `POST /:companyId/project-admins/:userId/resend-activation` | super admin | Regenerates activation invite; audit `PROJECT_ADMIN_ACTIVATION_RESENT`. |
| `PUT /:companyId/project-admins/:userId/projects` | super admin | Syncs memberships; 0 projects deactivates company membership; syncs/revokes open invites; audit `PROJECT_ADMIN_PROJECTS_UPDATED`. |
| `DELETE /:companyId/project-admins/:userId` | super admin | Deactivates all active PA memberships and invites; audit `PROJECT_ADMIN_REVOKED`. |

### 6.4 `/api/projects` (`controllers/projectController.js`, `routes/project.js`)

| Method + path | Authority | Behavior |
|---|---|---|
| `GET /my` | verifyToken | super_admin → all non-archived projects; others → administered companies + explicit project memberships (skipping deactivated PAs), inactive companies filtered; annotates `myProjectRole` (`company_admin` overrides, `super_manager→manager`) and `isSuperManager`. 200 `{success:true,projects}`; structured 500 `PROJECTS_FETCH_FAILED`. |
| `POST /` | `requireProjectCreationPermission` | Body `{companyId,name,department,code,description,projectAdmin}`; auto-generates unique code with `_2` suffix loop or explicit code 409; creates active project + creator `UserProjectMembership{role:'project_admin'}` unless super admin; `AuditLog('PROJECT_CREATED')`; optional PA assignment with `preserveExistingProjects:true`. |
| `GET /:id`, `PATCH /:id`, `PATCH /:id/archive` | `requireProjectAdmin` | Archived/demo → 404 unless super_admin + `includeArchived=true`; code uniqueness 409; `status` must be `active|archived|draft`. |
| `POST /:id/administrators` | `requireProjectAdmin` | Body `{userId,role}`; role ∈ `project_admin|super_manager|manager|employee`; assigning `project_admin` restricted to super admin/company admin; upserts membership with `formAccessGranted:true`. |
| `GET /:id/members` | `requireProjectAdmin` | Active memberships populated. |
| `DELETE /:id/members/:userId` | `requireProjectAdmin` | Deactivates membership with stamps, 404 if none. |

### 6.5 Onboarding (`controllers/onboardingController.js`, in `routes/project.js`)

All: verifyToken + `requireProjectAdmin`.

| Method + path | Behavior |
|---|---|
| `GET /:id/onboarding` | Parallel `getOrCreateOnboarding`, `getSelection`, `activeSuperManagerInvites`; self-heals a registered SM invite to step `accepted`; returns `{onboarding, processSelection, superManagerInvites, canInviteSuperManager: smInvites.length===0}`. |
| `GET /:id/process-selection` | Detailed process selection. |
| `POST /:id/onboarding/complete` | `completeIfReady`; 409 `{message,reason,onboarding}` with `not_ready` / `already_completed`. |
| `POST /:id/onboarding/super-manager/skip` | 409 if completed or active SM invites exist; else `markStep(superManagerInvite,'skipped')`. |
| `POST /:id/onboarding/team-invites/skip` | 409 if completed; else `markStep(teamInvites,'skipped')`. |
| `POST /:id/onboarding/assumptions/complete` | 409 if completed; else `markStep(assumptions,'completed')`. |
| `POST /:id/onboarding/super-manager/release` | 404 if no active SM invite; revokes all SM invites (lifecycle reason `replaced`), deactivates SM membership, `resetStep`, `AuditLog('ONBOARDING_SUPER_MANAGER_REPLACED')`. |

### 6.6 Process selection (`controllers/processSelectionController.js`, in `routes/project.js`)

Admin routes use `[verifyToken, resolveTenantScope({required:true}), requireProjectAdmin]`; SM routes use `requireProjectSuperManager`. `normalizeItems` caps at 500 items and requires `majorProcess`+`process`; `validateCompleteItems` requires ≥1 process and every process to have ≥1 sub-process/activity (drafts exempt). Every transition appends `history`, calls `onboardingService.markStep`, writes an `AuditLog`, and sends best-effort reviewer emails via `notifyReviewers`.

State machine: `draft → in_review → (changes_requested | changes_made | sm_approved) → approved`.

| Method + path | Behavior |
|---|---|
| `PUT /:id/process-selection` | Editable at all statuses except `in_review` (409). Normalizes items, sets `status='draft'`, clears review/approval stamps, appends `draft_saved` (history sliced to 1000), audits `PROCESS_SELECTION_DRAFT_SAVED`. |
| `POST /:id/process-selection/submit` | Same editable gate; validateCompleteItems; requires an accepted SM (`UserProjectMembership{role:'super_manager',isActive:true}`) else 409; sets `in_review`; audits `PROCESS_SELECTION_SUBMITTED`; email `review_requested`. |
| `POST /:id/process-selection/send-back` (SM) | Only from `in_review`; note required; `edited = !itemsEqual(...)` → `changes_made` else `changes_requested`; audits accordingly; emails submittedBy + project creator. |
| `POST /:id/process-selection/approve` (admin) | **Admin is final approver**; SM approval is never a prerequisite; in-flight review can be overridden; unchanged re-approval is a no-op 200; sets `approved`, `approvedAt`; audits `PROCESS_SELECTION_APPROVED`. |
| `POST /:id/process-selection/approve-review` (SM) | Only from `in_review`; sets `sm_approved` with `approvedAt:null`; note required if items changed; audits `PROCESS_SELECTION_SM_APPROVED`. |
| `GET /:id/process-selection/review` (SM) | Detailed process selection. |

### 6.7 `/api/admin-whitelist` (`routes/adminWhitelist.js`)

`router.use(verifyToken, requireRoles(['admin']))` — **global `admin` only**; `super_admin` does not pass this exact-match gate.

| Method + path | Behavior |
|---|---|
| `GET /` | All entries sorted desc. |
| `POST /` | `{email}` required; lowercased; duplicate → 409; 201 `{message,entry}`. |
| `DELETE /:id` | 404 if missing; 200 `{message}`. |

### 6.8 `/api/config` (`controllers/configController.js`, `routes/config.js`)

Inline guards `requireAssumptionsRead` and `requireAssumptionsWrite` are defined in the route file, not `middleware/`.

| Method + path | Behavior |
|---|---|
| `GET /assumptions` | verifyToken + read guard. Reads singleton; discovers unmapped major processes from `WDTSubmission.distinct('employee.employeeId', {month:10,year:2026})` excluding `SYSTEM_TEST_ACCOUNT_IDS` (best-effort); missing config → `{...getDefaults(),unmappedProcesses}`; otherwise merges defaults and normalizes values. |
| `PUT /assumptions` | verifyToken + write guard. Validates `efficiencyFactor` 0–1, `costPerFteLakhs` 0–1000, `standardMonthlyHours` 1–744, `workingDaysPerMonth` 1–31 (not persisted), `screeningThresholdHours` 0–744, non-empty unique keywords, process mappings with unique `majorProcess` and category core/support. `inviteSettings` (Super Admin only) expiryDays 1–365. Atomic `findOneAndUpdate` upsert; audits `UPDATE_ORGANIZATION_ASSUMPTIONS`; **compensating rollback** on audit failure (restores previous fields or deletes new doc, invalidates caches, 500 with `rolledBack`); on success `invalidateAssumptionsCache()` fires all registered report invalidators. 200 `{message,data}`. |

---

## 7. API reference — data, analytics and employee workflows

### 7.0 Shared report helpers (`controllers/reportsController.js`)

- `safeNumber(v)` → finite `Number(v)` else 0; `toPercent(v,total)` → `Number(((v/total)*100).toFixed(1))` or 0.
- `buildScopeMatch(department, month, year, tenantScope)`:
```js
{ month: month != null ? Number(month) : 10,
  year: year != null ? Number(year) : 2026,
  'employee.employeeId': { $nin: SYSTEM_TEST_ACCOUNT_IDS },   // ['BPER-000','BPER-999']
  ...(companyId && {companyId}), ...(projectId && {projectId}),
  ...(department && department !== 'All Departments' && {'employee.department': department}) }
```
**Default reporting period is October 2026.**
- `resolveRequestUser(req)`: token role/email/userId, DB fallback when token lacks role.
- `ensureManager(role,res,req)`: allows `req.isSuperAdmin`, global `super_admin`, `req.isCompanyAdmin`, project roles `project_admin|super_manager|manager`, or global `manager|admin|super_admin|company_admin`; else writes 403.
- `flattenRows(submissions, categoryMappingMap)`: for each submission chooses `payload.rows` (excluding `Rejected`), else legacy `activities`, else one synthetic row when `totalHours > 0`. Output includes referenceId, batchId, reportingPeriod (`YYYY-MM` fallback), employee fields, standardized grade (`standardizedGradeAtSubmission || standardizeGrade(...)`), vacancy flags, taxonomy strings, `activityCategory` via `resolveActivityCategory`, `monthlyHours`, `comments`.
- `classifyScreeningSignals(row, threshold=26, keywords=['automation','rpa','repeat'])`: `isHighVolume = monthlyHours >= threshold`; `hasKeyword = comments match`; signals `'High Volume & Keyword'`, `` `High Volume (>=${threshold}h)` ``, `'Keyword Flagged'`, `'None'`; `isScreened` when either.
- `buildTrend(row)`: `>=40 → 'up'`, `<=20 → 'down'`, else `'steady'`.
- Report-local submission window: `isOpen = date >= 20` (distinct from `/api/wdt/window-status`, which is forced open).

### 7.1 `/api/reports` (`routes/reports.js`)

Every route is `verifyToken + resolveTenantScope({required:true})`, read-only, 200 `{…}` or 500 `{message}`. All use `getScopedSubmissions()` (60s cache + in-flight coalescing) and `flattenRows`.

| Endpoint | Handler | Key output / behavior |
|---|---|---|
| `GET /dashboard` | `getDashboardReport` | Staffed/vacant hours and FTE (`hours/std`), status counts, `towerFte`, `topActivities` (max 50 + `totalActivitiesCount`), `teamUtilization` (top 6, `min(100, fte*100)`), roster reconciliation (`hasAuthoritativeRoster` from authoritative roster count vs submission named count), `staffedUtilizationPct` raw/capped, `targetHeadcount=500`, `workloadVsTargetPct`, `completeness.baselineHoursPerMonth=std`, `recentSubmissions` (8). Response `{generatedAt, submissionWindow, summary, charts, tables}`. |
| `GET /utilization` | `getUtilizationReport` | Per-employee status maps (Approved wins), `scopeFunnel`, `collectionStatus` with `targetInScopeHeadcount=500` and `targetNotRepresented`, core/support hours, `byFrequency`, `byProcess`, `byEmployee`, `byDepartment`, `vacancySummary`, `employeeFteData`, `recentSubmissions` (10). |
| `GET /fte-summary` | `getFteSummaryReport` | `totalHours`, `totalFte`, `byTower`, `byDepartment`, `topActivities` (12); 2dp FTE, 1dp hours. |
| `GET /fte-consolidation-summary` | `getFteConsolidationSummaryReport` | `resolveReportParameters`; mutually exclusive screening counters; `candidateFte = candidateHours/std`, **`savedFte = candidateFte * efficiencyFactor`**, **`estimatedSavingsCr = savedFte * (costPerFteLakhs/100)`**; `byDepartment`, `topConsolidationCandidates` (10); `scenarioParameters` notice that savings are hypothetical. |
| `GET /fitment-summary` | `getFitmentSummaryReport` | Dedicated cache with generation race guard; `coveragePct`, `avgWeightedScore`, label breakdown, score buckets `[0-39,40-64,65-79,80-100]`, operational vs pilot split (`isPilotAssessment` for employeeIds outside the operational roster), `topFitEmployees`/`lowFitEmployees` (10). |
| `GET /fte-analysis` | `getFteAnalysisReport` | Query `includeActivities|allActivities|export`, `tower`, `process`, `subProcess`, `search`, `page` (≥1), `limit` (1–1000). Detailed `byTower`/`byDepartment`, `allActivities` with pagination (`null` if activities not requested). |
| `GET /consolidation-analysis` | `getConsolidationAnalysisReport` | Same assumptions/what-if core plus `allCandidates`; PAM lookup from `ProcessAnalysis.find({})` keyed `${department}:::${process}` with process-name fallback; Pareto `isTop80`; **Lift & Shift vs KT** by `dedicationRatio = consolMajorHours / totalEmployeeHours >= 0.70`; `officialPamSummary` with `assessedConsolidationRatePct = consolidatableHours/(consolidatable+retained)*100` (pending excluded). |
| `GET /fitment-analysis` | `getFitmentAnalysisReport` | No cache; global `Fitment.find({})`; operational/pilot split, `evaluationStatus`, `dataNotice`, `scoreDistribution`, `byLabel`, `allProfiles`, `operationalProfiles`, `pilotProfiles`. |
| `GET /utilization-analysis` | `getUtilizationAnalysisReport` | Details by frequency/process/employee/department plus **capacity waterfall**: `availableStaffedCapacityHours = filledEmployeesCount*std`, `additionalStaffedWorkloadHours = actual - available`, `plannedVacancyWorkloadHours`, `totalOrganizationalWorkload`; stages `available_capacity → additional_staffed → actual_staffed → planned_vacancy → total_workload` with running hours/FTE. |
| `GET /workforce-capacity` | `getWorkforceCapacityReport` | Query `gradePerspective=historical|current`. Hard-coded verified contractor IDs `14406,35781,67815,85047` repaired to `Contract` for Oct-2026. Six approved grade bands + `Unmapped` (data quality). Views: `actualWorkforce` (occupied only), `vacancyCapacityPlanning`, `workforceGapAnalysis` (`netGapFte = (required-available)/std`, status `Capacity Deficit` vs `Balanced / Surplus`). |
| `GET /audit-logs` | `getAuditLogs` | Manager guard; non-super-admin with project scope filters `{$or:[{'metadata.projectId':pid},{'metadata.newValue.projectId':pid},{'metadata.newValue.projectIds':pid},{targetType:'Project',targetId:pid}]}`; `AuditLog.find().sort({createdAt:-1}).limit(100).lean()` → JSON array. |

### 7.2 `/api/analysis` (`controllers/analysisController.js`, `routes/analysis.js`)

All: `verifyToken + resolveTenantScope({required:true}) + requireRolesOrProjectRole(...)`.

| Method + path | Roles | Behavior |
|---|---|---|
| `GET /six-by-six?department=` | global `manager,admin,company_admin,super_admin` or project `project_admin` | `computeSixBySixData`: aggregates WDT **Approved-only** hours by `{process: subProcess, department, majorProcess, type: activityCategory}` via `$unwind` + `$group`; auto-creates missing `ProcessAnalysis` rows with 12 `'-'` criteria (skipping mock SOPs named `/^Standard Operating Procedure\s+\d+$/i`, ignoring 11000); enriches with taxonomy tower/group, `fte = hours/std`, `assessmentStatus` (`Pending Assessment` / `Consolidatable` / `Retained`). 60s `sixBySixCache`. |
| `POST /six-by-six` | same | Creates a normalized `ProcessAnalysis` record → invalidates cache → 201. |
| `PUT /six-by-six` | global `admin,company_admin,super_admin` or project `project_admin` (**managers excluded**) | Body `{rows:[{_id,criteria}]}`; validates ratings against `L,M,H,-`; recomputes score/consolidated; missing ids silently skipped; single cache invalidation after loop. |
| `POST /six-by-six/export` | same as GET | ExcelJS workbook, sheet `'6x6 Matrix'`, 17 columns (Major Process … Score, Cons Y/N), styled header, frozen top row, autoFilter; filename `6x6-Matrix-YYYY-MM-DD.xlsx`. |

`evaluateSixBySixAssessment(criteria)` (the authoritative scoring, also mirrored in the model hook):
```
normalized[i] = L|M,H → uppercase; anything else → '-'
performanceScore     = count('H', criteria[0..5])
characteristicScore  = count('L', criteria[6..11])
score                = performanceScore + characteristicScore      // 0..12
isComplete           = all 12 in {L,M,H}
hasProximityException = criteria[9] === 'H'
hasSensitivityCriticalityException = criteria[6] === 'H' && criteria[7] === 'H'
hasException = either
consolidated = !isComplete ? null : (!hasException && score >= 7)
```
`ALGORITHMS_GUIDE.md` documents only the score≥7 rule — the two exception gates are code-only.

### 7.3 `/api/wdt` (`controllers/wdtController.js`, `routes/wdt.js`)

`verifyToken` on all routes. Required scope only for `/submissions`, `/:id/request-edit`, `/:id/decide-edit`; optional scope for submit/window-status/drafts and the two `/submissions/:referenceId` routes. `requireRoles` is imported but **not applied** to any WDT route. Env toggle `ALLOW_MULTIPLE_SUBMISSIONS_PER_PERIOD !== 'false'` (default true).

Lifecycle:
```
(no record / multiple allowed) --POST /submit--> Under Review
Under Review --PATCH /submissions/:ref {status:'Approved'}--> Approved (pendingFrom='NA', locked)
Under Review --PATCH /submissions/:ref {status:'Changes Requested'}--> Changes Requested
     (pendingFrom = employee.name) --employee resubmits--> Under Review
Employee --POST /:id/request-edit--> editRequest='pending'
Manager --POST /:id/decide-edit approve--> editRequest='approved' + status='Changes Requested'
Manager --POST /:id/decide-edit reject--> editRequest='rejected' (status unchanged)
Drafts: GET/PUT/DELETE /draft, keyed (user, company, project, month, year)
```

| Method + path | Behavior |
|---|---|
| `POST /submit` | Super Admin → 403. Blank-form guard: reject zero rows or no meaningful rows (no description and no finite positive hours) → 400 `'Cannot submit a blank form…'`. Per-row hours must be finite ≥0; total > 0; `if (!isAdmin && totalHours > maxHours)` → 400 exceeding configured limit (admins bypass; `maxHours = hasCustomMaxHours ? user.maxMonthlyHours : std`). Enforces duplicate rules only when multiple submissions disabled. Requires effective tenant scope (400 if none) and `submittedByUserId` (401). Idempotency: `payloadHash = 'v1:' + sha256(JSON.stringify(canonicalize({submittedByUserId,companyId,projectId,month,year,employeeId,email,payload})))`; replay with same hash → 200, reused key with different hash → 409 `IDEMPOTENCY_PAYLOAD_MISMATCH`, legacy unhashed key → 409 `IDEMPOTENCY_CONFLICT`; unique-index race handled by re-fetch. Deletes the draft, invalidates report + 6x6 caches, best-effort confirmation email, 201 with created submission. Window-date check and `formAccessGranted` check are currently **commented out (TEMP-DISABLED)**. |
| `GET /window-status?month=&year=` | Always `isOpen:true`, `daysUntilNext:0`, message `'Submission Window is Open (Temp Enabled)'`; includes `hasSubmitted`/`existingStatus`/`referenceId` only when multiple submissions disabled; also `allowMultipleSubmissions`, current/requested month/year. |
| `GET /submissions?department=&mine=&summary=` | Manager/admin queue by scope and role; `mine=true` forces ownership. `summary=true` selects a projection that slices `payload.rows` to 1 for queue previews. Sorted `submittedAt:-1`, returns array. |
| `PATCH /submissions/:referenceId` | Body `{status,comment,managerName}`. Actor must be project `manager` or global `manager` (DB fallback). Only from `Under Review`; status must be `Approved` or `Changes Requested` (so a later `'Grant Edit'` branch is unreachable dead code). Project-scope mismatch → 403; authority via active company_admin OR active project role `project_admin|super_manager|manager` (with PA revocation check). Blank-approval guard. Atomic `findOneAndUpdate({status:'Under Review'}, {$set, $push reviewHistory at position 0})`; race → 409. Invalidates report + 6x6 caches, sends email, audits `SUBMISSION_REVIEWED`. **Returns the pre-update `submission` document**, not the updated one. |
| `GET /submissions/:referenceId` | 404/403 checks; admin determination from memberships; managers additionally require same department, `pendingFrom === currentUser.name`, or ownership. Returns full document. |
| `GET /draft?month=&year=` | `{draft: doc|null}`. |
| `PUT /draft` | Body `{currentStep,payload,clientUpdatedAt,month,year}`; stale `clientUpdatedAt` → **409 `'Stale autosave ignored.'`**; upsert keyed by (user,company,project,month,year); 11000 race retried as non-upsert update. |
| `DELETE /draft?month=&year=` | `{deleted:true}`. |
| `POST /:id/request-edit` | Body `reason,targetArea,details` all required. Ownership by String userId, employeeId (case-insensitive), or email. Conflicts: already `Changes Requested` or pending request → 409. Atomic `$set` of editRequest; writes `AuditLog` directly. |
| `POST /:id/decide-edit` | Actor must be manager role. Body `{decision:'approve'|'reject',comment?}`; pending request required else 409. Approve also sets `status='Changes Requested'` and pushes a `[Edit Request Approved]` reviewHistory entry; reject leaves status unchanged. **No cache invalidation here** — a freshness gap. |

Note: submit spreads `req.body` into the model, so the model default status `Under Review` applies and `pendingFrom` is not set on first submission.

### 7.4 `/api/export` (`controllers/exportController.js`, `routes/export.js`)

Both endpoints: `verifyToken + resolveTenantScope({required:true})`; authorization allows `super_admin`, `req.isCompanyAdmin`, project `project_admin|super_manager|manager`, or (no project role) global `manager|admin|company_admin|super_admin`; else 403 `'Manager or administrator access required.'`. Default query period month 10 / year 2026, test accounts excluded.

| Endpoint | Output |
|---|---|
| `GET /wdt-submissions` | ExcelJS workbook `bper-wdt-YYYY-MM-DD.xlsx`, 4 sheets: **Submission Summary** (Reference ID, Employee Name/ID, Department, Month, Year, Total Hours, FTE 2dp, Status color-coded, Submitted At `en-IN dd MMM yyyy`); **Activity Detail** (major/process/sub-process, category, frequency, volumes, minutes, hours, FTE 3dp, applications, comments, with fallbacks to `activities` or a synthetic 'Summary Process/Summary Activity' row); **FTE by Department** (staffed/vacant hours, FTE, `staffedUtil` capped at 100); **6x6 Process Assessment** (Department, Tower, Process Group, Process/Activity, Type, c0..c11, Score, Assessment Status, Operational FTE — strictly department-scoped, each WDT row counted once, unknown → `'Unavailable'`). |
| `GET /fte-report` | Workbook `bper-fte-YYYY-MM-DD.xlsx`, single sheet **FTE Analysis**: Employee, Department, Tower, Process, Sub-Process, Category, Hours/Month, FTE 3dp, FTE Band (`<0.25 → '0–0.25'`, `<0.5`, `<0.75`, `<1.0`, else `'1.0+'`). Streamed with `workbook.xlsx.write(res)`. |

### 7.5 `/api/taxonomy` (`controllers/taxonomyController.js`, `routes/taxonomy.js`)

All routes: `verifyToken` only — **no tenant scope middleware** (taxonomy is a global catalog). `department` filters canonicalize HR and Finance aliases.

| Method + path | Behavior |
|---|---|
| `GET /major-processes?department=` | Unique active `majorProcess`, nonblank and non-numeric, sorted. |
| `GET /processes-by-major?major=&department=` | Unique `process` (400 if `major` missing). |
| `GET /subprocesses-by-process?major=&process=&department=` | Sorted `subProcesses` (400 if missing params). |
| `GET /all-subprocesses-with-parents` | `[{subProcess,process,majorProcess}]`. |
| `GET /processes?department=` | Inline route handler; HR/Finance regex branches include null/blank-department docs by majorProcess heuristics; normalizes returned `department`. |
| `POST /map` | NLP mapping — see §8.6. |
| `POST /create` | Merges subProcesses into existing `(majorProcess,process)` doc or creates one; audits `TAXONOMY_SAVED`; invalidates candidate cache; 201. |
| `PUT /:id` | Updates fields, trims subProcesses, blank/`'All Departments'` department → undefined; audits `TAXONOMY_UPDATED`; 11000 → 409. |
| `DELETE /:id` | **Soft delete** (`isActive:false`); audits `TAXONOMY_DELETED`. |
| `POST /bulk-upload` | Body `{rows:[{majorProcess,process,subProcess,department,tags}],fileName,defaultDepartment}`. Global `employee` → 403. Groups by lowercased `(major,process)`, dedupes sub-processes/tags, reactivates inactive docs, `$addToSet` new subs, `$push` new tags; audits `BULK_UPLOAD_TAXONOMY`; invalidates candidate cache. 200 `{success,summary:{totalRows,validRows,createdProcesses,updatedProcesses,addedSubProcesses,skippedDuplicates,errorCount},rowErrors}`. |

### 7.6 `/api/activities` (`routes/activities.js` — all logic inline)

Shared portal filter: `$or:[{portal:'all'},{portal:userPortal},{portal:{$exists:false}},{portal:null}]` where `userPortal = employee|manager` from global role.

| Method + path | Behavior |
|---|---|
| `GET /towers/:deptId` | Unique `majorProcess` with `processCount`, with HR/Finance department classification branches. |
| `GET /processes/:towerId` | Unique `process` with `activityCount` from first matching doc's `subProcesses.length`. |
| `GET /list?tower=&process=` | 400 if missing; maps `subProcesses` to `{_id:'<docId>-<name>',name,isCustom:false,automationPotential:'Not Assessed'}`. |
| `GET /search?q=&deptId=` | Regex search over majorProcess/process/subProcesses + JS-side case-insensitive sub match; returns objects with `department.name`, `tower.name`, `process.name`. |
| `POST /custom` | `[resolveTenantScope({required:false}), requireRolesOrProjectRole(['admin','manager','super_admin'],['project_admin','manager'])]`. Pushes trimmed name into `subProcesses` (or builds an unsaved doc); 201 with `isCustom:true` metadata **not persisted** (only the string name is). |
| `POST /tower/custom` | Inline global `admin` check only. Creates placeholder `Taxonomy{majorProcess:name,process:'Default Process',subProcesses:[]}`; 201. |
| `POST /process/custom` | `requireCustomCreator` as `/custom`; duplicate check; creates empty `Taxonomy`; 201. |

Custom-activity writes do **not** call `invalidateCandidateCache()`, so the NLP candidate cache can be stale for up to 10 minutes.

### 7.7 `/api/fitment` (`controllers/fitmentController.js`, `routes/fitment.js`)

`verifyToken + resolveTenantScope({required:true})`.

| Method + path | Behavior |
|---|---|
| `GET /:employeeId` | Query `{employeeId}` plus projectId from scope if present; 404 `'Fitment profile not found'`. With only companyId in scope, **no company filter is applied**. |
| `POST /` | Upsert keyed by `employeeId` (+ injected companyId/projectId); `new:true, upsert:true, runValidators:true`; invalidates fitment summary cache; model pre-save computes weightedScore/label. |

### 7.8 `/api/activity-requests` (`controllers/activityRequestController.js`, `routes/activityRequests.js`)

`verifyToken`; `POST /` and `GET /my` use optional scope; admin routes use required scope + `requireRolesOrProjectRole(['admin','manager','company_admin','super_admin'],['project_admin'])`. **All five endpoints deny global `super_admin` with 403.**

| Method + path | Behavior |
|---|---|
| `POST /` | Requires majorProcess/process/activityName/justification; 409 if activity already in official taxonomy or identical pending request; creates `ActivityRequest` with scope and employee snapshot; 201. |
| `GET /my` | `$or:[{'employee.userId':id},{'employee.email':lower(email)}]`, sorted desc. |
| `GET /admin?status=&search=` | Scoped by projectId else companyId; status filter `Pending|Approved|Rejected`; search regex. |
| `PATCH /:id/approve` | Body `{remarks?}`. Atomic Pending→Approved; 404 missing / 409 already processed; then atomic `Taxonomy.findOneAndUpdate(...,{$addToSet:{subProcesses:...}},{upsert:true})`; on taxonomy failure rolls the request back to Pending and 500. Does **not** invalidate the NLP candidate cache. |
| `PATCH /:id/reject` | Requires nonblank `reason`; atomic Pending→Rejected; no taxonomy/workload changes. |

---

## 8. Domain workflows and algorithms

### 8.1 Onboarding state machine (`services/onboardingService.js`)

`STEP_DEFS` terminal states: `superManagerInvite: ['accepted','skipped']` (the SM invite is optional — an explicit skip satisfies the step; `not_started`/`invited` still block), `processSelection: ['approved']`, `assumptions: ['completed','skipped']`, `teamInvites: ['completed','skipped']`.

`isReady(doc)` requires: not completed, SM invite **accepted or skipped**, process selection **approved**, and `assumptions.status === 'completed'` — assumptions `skipped` does **not** satisfy the gate. Team invites are optional (auto-skipped on completion); the SM step has no auto-skip — it must be explicitly accepted or skipped. Process-selection submit-for-review still requires an accepted SM membership; without one the admin approves directly (`approveSelection` needs no SM).

- `getOrCreateOnboarding`: atomic `findOneAndUpdate` upsert per `{companyId,projectId}` with `$setOnInsert` of all steps.
- `markStep`: idempotent, status-based (not `completedAt`-based); protects terminal states; only two reopen exceptions (`skipped → invited` for SM, `approved → draft/in_review` for post-completion process edits); only terminal steps carry `completedAt`.
- `resetStep`: reopens a step to `not_started` only while onboarding is `in_progress`.
- `completeIfReady`: returns `already_completed`/`not_ready`/`completed`; auto-skips non-terminal teamInvites, then atomic transition to `completed` with `completedBy/At`.
- `serializeOnboarding` / `serializeSelection` / `serializeSelectionDetailed`: resolve history actor names/emails via `User.find`, hide a legacy hardcoded approval note.

### 8.2 Invitation lifecycle details

```
create/resend --> email or copyable single-use link (raw token once; sha256 stored)
              --> optional 6-digit email verification (10-min TTL, 5-attempt cap, 60s resend cooldown)
              --> public GET validate --> POST register (atomic 30s stale-lock recovery)
              --> user creation + memberships --> invite finalized (registered, token nulled)
              --> audit log; revoke/reset frees slot and reopens onboarding steps
```
Scoped duplicate rules allow the same email across different companies/projects. At most one active Super Manager invite per project. Expiry comes from `SystemConfig.inviteSettings.expiryDays` (default 7) via `utils/inviteExpiry.js`. Email copy says the verification code is valid for 15 minutes but the controller stores **10 minutes**.

### 8.3 WDT validation and idempotency

- Test accounts `BPER-000` and `BPER-999` are excluded from all operational reports.
- `maxMonthlyHours`: `hasCustomMaxHours ? user.maxMonthlyHours : getEffectiveStandardMonthlyHours()` (default 160, configurable 1–744), with admins bypassing the cap.
- Idempotency canonicalization sorts object keys recursively and drops `undefined`; the unique partial index requires `$type` gates on all four key fields.

### 8.4 Assumptions and what-if simulation (`services/assumptionsService.js`)

- 60-second in-memory `cachedAssumptions`; `getEffectiveAssumptions()` falls back to `getDefaults()` on error (never crashes reports); `getEffectiveStandardMonthlyHours()` falls back to 160.
- `resolveReportParameters(orgAssumptions, query, userRole)`: for global `admin|manager`, sandboxed query overrides — `efficiencyFactor` 0–1 and `costPerFteLakhs` 0–1000 always; `standardMonthlyHours`, `screeningThresholdHours`, `screeningKeywords` only with `allowAdvancedSimulation==='true'`. Returns `isWhatIfScenario`, `simulationOverrides`, `costPerFteCr = lakhs/100`. No DB mutation.
- `resolveActivityCategory` / `buildCategoryMappingMap` / `getEffectiveCategoryMap`: core/support determination from `processCategoryMappings`, falling back to row `activityCategory` then a keyword heuristic (meeting/training/additional activities/others → support).

### 8.5 Formula quick reference

| Concept | Formula |
|---|---|
| Baseline hours | `std = SystemConfig.screeningSettings.standardMonthlyHours` (default **160**) |
| Monthly hours | `volumesMonthly * timePerTransactionMinutes / 60` (inputs clamped to ≥0) |
| Frequency → monthly | Daily `vol*workingDays(22)`, Weekly `vol*52/12`, Fortnightly `vol*26/12`, Monthly `vol`, Quarterly `vol/3`, Annual `vol/12` |
| FTE | `hours / std` |
| Utilization % | `min(100, fte*100)` in charts; raw variants named `staffedUtilizationPct`/`avgUtilizationPct` |
| Process share % | `rowHours / submissionTotalHours * 100`; rejected rows → 0 |
| 6x6 score | `H count(criteria[0..5]) + L count(criteria[6..11])`; consolidated = complete && no exception && ≥7 |
| Consolidation savings | `savedFte = candidateFte * efficiencyFactor`; `estimatedSavingsCr = savedFte * costPerFteLakhs/100` |
| Pareto | cumulative FTE % per major; `isTop80` while cumulative ≤80% (includes crossing item) |
| Lift & Shift vs KT | `dedicationRatio = consolidatable hours for major / employee's total hours`; `>= 0.70` → Lift & Shift |
| Capacity gap | `netGapFte = (requiredHours - availableHours)/std`; `Capacity Deficit` if required > available |
| Fitment | `weightedScore = round(Σ(score/5)*weight,1)`; ≥80 FIT, ≥65 TRAIN TO FIT, else UNFIT |
| NLP mapping | prefilter `0.40*subSim + 0.15*processSim + 0.30*wordOverlap + 0.15*tagScore`; dev confidence `0.70*cosine + 0.30*pre`; prod `0.80*cosine + 0.20*pre` after top-50 prefilter; `<35 → noMatch`, `>50 → audit log` |

### 8.6 Grade standardization (`utils/gradeStandardizer.js`)

Six approved bands: `VP & AVP`, `GM`, `E1–E4`, `O3–O5`, `O2 and Below + Intern`, `Outsourced / Contractual`; `'Unmapped'` is a **data-quality status**, not a band. Legacy aliases (`SP→VP`, `AP/GM→GM`, `E1/E2→E1–E4`, `E3/E4→E1–E4`) resolve via getters. Precedence: intern type → band 5; `NA` + contract/outsourced → band 6; `NA` alone → Unmapped; then explicit grade switch; default contract → band 6, else Unmapped.

### 8.7 NLP mapping details

`taxonomyController.mapActivity` uses a 10-minute `candidateCache` of all active taxonomy docs with `tags`. String similarity via `string-similarity`; word overlap for words >2 chars with prefix matching; tag score up to 0.8. Production calls one Hugging Face feature-extraction request (`sentence-transformers/all-MiniLM-L6-v2`) with `[userText, top50 candidates]`, 35s timeout, `wait_for_model:true`, optional `HF_TOKEN`; dev uses a memoized local `@xenova/transformers` extractor with batches of 64. Confidence <35 → `{mapped:true,noMatch:true,...}`; >50 → `AuditLog('NLP_MAPPING_MATCH')`. A separate legacy `nlpController.js` (cosine-only, threshold 0.35) is **not mounted** in `index.js`.

### 8.8 Caching and invalidation map

| Cache | Owner | Key / TTL | Coalescing | Invalidated by |
|---|---|---|---|---|
| `cachedAssumptions` | `assumptionsService.js` | single global, 60s | no | `invalidateAssumptionsCache()` (config update/rollback); fires registered hooks |
| `scopedSubmissionsCache` | `reportsController.js` | `JSON.stringify(buildScopeMatch(...))`, 60s | yes | `invalidateScopedReportsCache()` from WDT submit/resubmit/review; registered with assumptionsService |
| `fitmentSummaryCache` | `reportsController.js` | `${company}::${project}::${dept}`, 60s | yes + generation race guard | `invalidateFitmentSummaryCache()` from fitment upsert and 5 authController call sites; also via scoped-report invalidation |
| `sixBySixCache` | `analysisController.js` | `${company}::${project}::${dept}`, 60s | yes; key deleted on failure | `invalidateSixBySixCache()` from create/bulk-update, WDT submit/resubmit/review; registered with assumptionsService |
| `candidateCache` | `taxonomyController.js` | flat candidate array, 10 min | no | taxonomy create/update/delete/bulk-upload — **not** `/activities/custom` or activity-request approval |

`invalidateScopedReportsCache()` clears both report caches but **not** `sixBySixCache`; WDT calls both explicitly. Cache entries are process-local (not Redis) — multi-replica deployments can serve stale data for up to the TTL.

---

## 9. Utilities and integrations

### 9.1 `utils/auditLogger.js`

`logAction({req, action, targetType, targetId, description, prev, next})` → `Promise<{success:true,id}|{success:false,reason:'unidentifiable_actor'}|{success:false,error}>`.

Actor = `req.user.userId || req.user.id`, accepted when a valid ObjectId and `User.findById(...).select('name email').lean()` succeeds, with a fallback to token values in mock environments. No actor → warn, no write. Writes `AuditLog.create({actor:{userId,name,email}, action, targetType, targetId:String(targetId), description, metadata:{previousValue:prev, newValue:next, ip:req.ip, ...(companyId), ...(projectId)}})`. All errors caught and returned. Actions used across the codebase include `PROFILE_UPDATED`, `PASSWORD_CHANGED`, `USER_DEACTIVATED/ACTIVATED/ROLE_CHANGED`, `USERS_BULK_UPLOADED`, `PROJECT_CREATED`, `PROJECT_ADMIN_*`, `INVITATION_CREATED/ACCEPTED/RESENT/REVOKED`, `BULK_INVITATIONS_CREATED`, `ONBOARDING_SUPER_MANAGER_REPLACED`, `PROCESS_SELECTION_*`, `UPDATE_ORGANIZATION_ASSUMPTIONS`, `TAXONOMY_*`, `BULK_UPLOAD_TAXONOMY`, `NLP_MAPPING_MATCH`, `SUBMISSION_REVIEWED`, `WDT Edit Access Requested`, `WDT Edit Request Approved/Rejected`, `SUPER_ADMIN_BOOTSTRAP`.

### 9.2 `utils/emailService.js`

Config: `SMTP_HOST` default `smtp.gmail.com`, `SMTP_PORT` default `587` (`secure = port===465`), `SMTP_USER`, `SMTP_PASS` (all whitespace stripped), `SMTP_FROM` default `"OptiNXT Platform" <user>` or `<no-reply@bper.local>`, `FRONTEND_URL` captured at module load (default `http://localhost:3001`). The transporter is cached by signature `host|port|secure|user|pass.length`. `isEmailConfigured()` is true only when both `SMTP_USER` and `SMTP_PASS` exist. `sendEmail` silently skips when unconfigured and **rethrows** on failure, so callers wrap it.

HTML templates use the OptiNXT logo (`${FRONTEND_URL}/optinext-logo.png`, asset in `client/public/`), a `#102846→#165BAA` gradient header, a 600px white card, and a standard footer. Status colors: Approved green, Changes Requested amber, default blue.

| Function | When sent | Subject / CTA |
|---|---|---|
| `sendSubmissionConfirmationEmail(employee, ref)` | `wdtController.submitWDT` after create | `[OptiNXT] Submission Confirmed — <ref>`; CTA `${FRONTEND_URL}/employee/status` |
| `sendReviewNotificationEmail(employee, ref, status, comment, managerName)` | WDT review status change | `[OptiNXT] <label> — <ref>`; CTA update/view submission |
| `sendResubmissionEmail(employee, ref)` | employee resubmits Changes Requested | `[OptiNXT] Resubmission Received — <ref>` |
| `sendInviteEmail(invite)` | invite create/resend/bulk, PA activation | `[OptiNXT] Activate Your Project Admin Account — <company>` for project_admin, else `You are invited to join OptiNXT Platform`; role labels and copyable link; returns `{sent:false,reason}` on failure |
| `sendVerificationCodeEmail({email,name,code})` | `inviteController.requestVerification` | `[OptiNXT] Verification Code: <code>`; from rewritten as `"OptiNXT Security" <user>`; copy says 15 minutes (controller uses 10) |
| `sendOnboardingReviewEmail({to,recipientName,projectName,action,actorName,note})` | process-selection submit/send-back/SM approve/final approve | 5 actions: `review_requested`, `changes_requested`, `changes_made`, `sm_approved`, `approved`; CTA `${FRONTEND_URL}/admin/dashboard` |

### 9.3 `utils/inviteExpiry.js`

`DEFAULT_INVITE_EXPIRY_DAYS = 7` (from `SystemConfig.DEFAULT_INVITE_SETTINGS`), `normalizeExpiryDays(v)` (integer 1–365 else 7), `getInviteExpiryDays()` (reads `SystemConfig{key:'organization_assumptions'}`, fallback 7), `buildExpiryDate(days)`, async `getInviteExpiryDate()`, `formatExpiryLabel(days)` → `'<n>-day'`.

### 9.4 `utils/workloadCalculations.js`

Constants `DEFAULT_STANDARD_MONTHLY_HOURS=160`, `DEFAULT_WORKING_HOURS_PER_DAY=8`, `DEFAULT_WORKING_DAYS_PER_MONTH=22`. Functions: `toSafeNonNegative` (non-finite/≤0 → 0), `getWorkingDaysPerMonth`, `calculateVolumesMonthlyFromFrequency`, `calculateVolumesPerFrequency` (inverse), `calculateMonthlyHours(vol,mins) = clamp(vol)*clamp(mins)/60`, `calculateFte(hours,std=160)`. Backend/frontend parity is tested in `tests/workload_calculations.test.js`.

### 9.5 `utils/mockProcessData.js`

Reads JSON from the repo root: `6x6_data (1).json`, `fa_activities_real.json`, `hr_activities (1).json`. Builders `buildTaxonomyFromSixBySix`, `buildTaxonomyFromFAActivities`, `buildTaxonomyFromHRActivities`, `buildProcessAnalysisRecords`. Helper `resolveLabel(item)` prefers non-numeric names, filtering numeric tower/process labels (`10.7`, `11.3`, `1..12`). FA `ProcessAnalysis` criteria are **randomized** across H/M/L/'-' — never treat seed records as an authoritative score baseline.

---

## 10. Scripts, seeds and migrations

Treat every script below as destructive until verified. Most default to dry-run; look for `--execute` / `--confirm` before running.

### 10.1 Scripts (`server/scripts/`)

| Script | Purpose / safety |
|---|---|
| `migrate_optinext_production_tenant.js` | Links unassigned WDT (326) and PAM (1,885) records to `OPTINEXT` / `FIN_OPS`. Default dry-run; `--execute` required; remote host needs `--confirm-production`; `admin@optinext.test` needs `--confirm-admin-identity`. Strict allowlist; emits `proposedRepairs` for manual approval. Exports `migrateOptiNextTenant(connection,{dryRun:true})`. |
| `backfill_default_tenant.js` | Idempotent Milestone-1 backfill to `DEFAULT_CORP`/`CORE_OPS`; assigns admin company_admin+project_admin, manager manager, others employee. Exports `backfillDefaultTenant(connection,{dryRun:true})`. |
| `assess_legacy_migration.js` | Read-only planning report by default; `dryRun:false` assigns unassigned docs to `DEFAULT_CORP/CORE_OPS`. |
| `execute_optinext_tenant_linking.js` | **Atomic production** transaction. Requires `--execute`, `server/.env`, a durable snapshot at hardcoded `D:/bper_db_backups/optinext_pre_linking_snapshot_2211.json` (summary.totalRecords 2211, 326 WDT, 1,885 PAM), exact pre-counts, and writes one `AuditLog('HISTORICAL_TENANT_LINKING')`; aborts on any mismatch. |
| `execute_bper_recovery.js` | Run by `bper-recovery.yml`. Pre-write snapshot, provisions `superadmin@bper.test` / `Password123!` and seals bootstrap, aligns 4 demo accounts' passwords, ensures company/project/memberships, in-memory bcrypt verification, then live HTTPS probes against `https://bper-backend--0000043.bluemoss-2c311104.westus2.azurecontainerapps.io` (`/api/health`, `/api/auth/login`, `/api/projects/my`). All 4 accounts must pass or exit 1. Sanitizes secrets in logs. |
| `drop_legacy_email_unique_index.js` | One-time invite uniqueness migration; default dry-run. Order: preflight duplicate check → create `uniq_company_admin_invite` and `uniq_project_invite` → assert → drop legacy `email_1` and `inviteToken_1` unique indexes → verify. Idempotent; npm alias `db:drop-legacy-email-index`. |
| `test_invitation_workflow.js` | Isolated end-to-end invite verification on `127.0.0.1:27018`: raw SMTP daemon, email/verification code delivery, sha256 token, registration, anti-elevation, resend/revoke lifecycle. |
| `import_pfa_wdt.js` | Imports Oct-2026 PFA WDT from `WDT_Data_Oct_2026_Anonymised.xlsx`; default dry-run; gates: 21,058 rows / 326 employees / 0 mismatches / 79,913.91 hours / 499.46 FTE / 201 taxonomy pairs; snapshot at `scripts/taxonomy_snapshot_pfa.json`. |
| `rollback_pfa_wdt.js` | Companion rollback; preview by default, `--confirm` to execute; deletes `batchId:'PFA-DEMO-OCT-2026'` and restores Taxonomy from snapshot. |
| `restore_backup.js` | **Destructive**: preview by default, `--confirm` to execute; `deleteMany({})` then `insertMany` on wdtsubmissions/taxonomies/processanalyses/users from `server/backups/<coll>_backup.json`; no automatic backup of current state. |
| `import_payroll_6x6.js` | Reads a hardcoded Windows path; maps Payroll activities to Taxonomy/ProcessAnalysis with 12 `'-'` criteria; preserves existing manual scores. |
| `import_fa_excel.js` | **Deletes** all F&A Taxonomy and ProcessAnalysis records then reinserts from mock data; no dry-run/snapshot. |
| `replace_mock_process_data.js` | Seeds Taxonomy/ProcessAnalysis from all three mock sources; deletion lines commented out; ignores 11000. |
| `azure_mongo_diagnostics.js` | Read-only 7-step diagnosis (config redaction, DNS SRV, TCP, TLS, MongoClient ping, replica-set topology, error capture) classifying the exact failing layer LAYER_1…LAYER_7 or NONE. |

### 10.2 Root-level `server/*.js` helpers

- **Seeds**: `seed_bper.js` (master; exports `{seed,taxonomyData,users}`; refuses in production/staging or `mongodb.net` and when WDT submissions exist; deletes users/fitments/wdtsubmissions/taxonomies/processanalyses; 9 demo users including `superadmin@bper.test/Password123!`, `admin@BPER.com/Admin@123`, `employee@bper.com/Employee@123`; bootstrap sealed; no WDT mock submissions); `seed_6x6.js`, `seed_6x6_matrix.js`, `seed_test_conditions.js` (TC1–TC7 scoring cases), `create_manager.js`.
- **Read-only checks**: `check_data.js`, `check_db.js`, `check_numeric.js`, `check_portal.js`, `debug_audit.js`, `debug_upload.js`, `quick_check.js`, `status_check.js`, `test_api.js`, `test_cleanup.js`, `verify_6x6_cleanup.js`, `verify_final_state.js`, `verify_reports.js`, `verify_sop_not_recreated.js`.
- **Mutating cleanup/repair**: `cleanup_6x6_numerical.js`, `cleanup_numerical.js`, `final_taxonomy_cleanup.js`, `remove_10_7_11_3.js`, `remove_sop_6x6.js`, `preview_cleanup.js` (read-only counterpart), `cleanup_users.js`, `migrate_fields.js`, `delete_mark.js`. `server/scratch/` holds one-off unreferenced scripts.
- **Repo-root fix scripts**: `fix_hours.js` (sets `maxMonthlyHours:160`), `fix_submissions.js` (lowercases WDT emails), `repair_submissions.js` (lowercases emails and canonicalizes employeeId via User lookup).

---

## 11. Tests and verification

`server/tests/` contains 53 files. About 26 use `node:test`/`node:assert`; the rest are self-executing scripts with plain `assert`. Several are integration tests requiring a running server at `127.0.0.1:5000` and/or seeded DB at `mongodb://127.0.0.1:27018/bper_isolated_local_test`; a few read the live `MONGODB_URI`. Always inspect a test before running it.

| Category | Files (abbreviated) |
|---|---|
| Tenant foundation/governance | `milestone1_multi_tenant_foundation`, `milestone2_governance_and_bootstrap`, `milestone3_workforce_data_scoping`, `milestone4_frontend_integration`, `project_admin_access_control` (13 scenarios), `project_edit_code`, `project_restore_inactive_company` |
| Roles/permissions | `activities_custom_permissions`, `assumptions_write_permissions`, `users_effective_role`, `invite_company_admin_scope`, `super_manager_invite`, `operational_staff_classification`, `system_test_account_exclusion`, `api_error_handling` |
| WDT lifecycle/validation | `wdt_workflow_lifecycle`, `wdt_manager_queue_and_edit_requests`, `wdt_draft`, `wdt_export_tenant_isolation`, `test_point10_forms_lifecycle`, `test_blank_submission_regression` (Part B LIVE), `test_point8e_monthly_hours_validation`, `monthly_hours_consistency`, `dashboard_reconciliation_completeness` |
| 6x6 / PAM / workload | `six_by_six_scoring`, `seed_6x6_authoritative` (missing deps), `test_isolated_failure_recovery` (missing deps), `workload_calculations` (frontend parity), `pam_application_integration` |
| OptiNext / tenant compatibility | `optinext_grade_toggle`, `optinext_integration`, `optinext_wdt_submission_hooks` (LIVE), `optinext_workforce_capacity_api` (LIVE), `test_optinext_tenant_compatibility` (LIVE + mutating), `test_point8c_classification_suite` (LIVE config flip/restore) |
| Assumptions/config/cache | `system_config_stage1`, `assumptions_stage2_integration`, `assumptions_stage2_5_hardening`, `assumptions_stage2_5_correction`, `comprehensive_lifecycle_invalidation`, `dashboard_memoization_isolation`, `report_cache_performance`, `query_cache_concurrency` (frontend cache) |
| Invites | `invite_expiry_and_governance_bulk`, `test_point9_invites_lifecycle`, `taxonomy_bulk_upload`, `user_upload_matching` |
| Onboarding state machines | `project_onboarding_state`, `project_onboarding_super_manager`, `project_onboarding_team_invites`, `project_onboarding_process_workflow` |
| Data reconciliation | `workforce_roster_reconciliation`, `data_consistency_reconciliation` |
| Utils | `utils/gradeStandardizer.test.js` |

`npm run verify:reports` logs in manager and employee, calls `/api/reports/dashboard` and `/utilization`, asserts employee 403 and that dashboard totals match `WDTSubmission.countDocuments()`.

---

## 12. Known quirks and gotchas

Read this before changing behavior — several apparent bugs are load-bearing and encoded in tests.

1. **Two error shapes**: structured envelope (`verifyToken`, `apiErrorHandler`) vs flat `{message}` (most guards/controllers). `ApiError` is exported but unused.
2. **`autoIndex:false`** — schema indexes are not created at runtime; migrations/Atlas must create them.
3. **Two `PASSWORD_CHANGE_REQUIRED` gates**: `verifyToken` uses the JWT claim with a 6-path allowlist; `tenantContext` uses the DB field with a different payload shape.
4. **Super Admin exclusions**: no WDT employee submission/review, no activity requests, no employee PII bulk ops; `requireSuperAdmin` rejects the `superadmin` alias that controllers accept.
5. **`requireRolesOrProjectRole` bypasses unconditionally** when `req.isCompanyAdmin` is true, regardless of both allow-lists; isolation then depends entirely on tenant scope.
6. **Project-admin revocation logic duplicated** in `tenantContext` and `requireProjectAdmin`: a deactivated company-level `project_admin` membership with no active company membership → specific 403.
7. **`resolveTenantScope` auto-resolves a single project only for non-admin global roles**; admins must send `x-project-id`.
8. **`requireSuperAdmin` is async without try/catch** — DB failure can become an unhandled rejection under Express 4.
9. **`requireRoles` does not lowercase the caller's array**; `wdt.js` imports it but never uses it.
10. **Rate limiter is fixed-window** despite its sliding-window comment; 429 shape is flat; cleanup timer keeps the process alive.
11. **In-memory fallback** requires both non-production and `ALLOW_INMEMORY_FALLBACK==='true'`; impossible in Docker (dev dep omitted); the only startup seeding path.
12. **Port retry** 5000→5010; no graceful shutdown, no cron jobs.
13. **Default report period is Oct 2026** when month/year are omitted.
14. **WDT review returns the pre-update document**; `PATCH /submissions/:ref` has an unreachable `'Grant Edit'` branch; `decide-edit` does not invalidate caches.
15. **WDT submission window is forced open** (`/window-status`) and the submit-side window/access checks are commented out.
16. **`EmployeeInvite` legacy `status`** is derived in a pre-save hook; use `registrationStatus` and `deliveryStatus` for new logic.
17. **Invite verification email says 15 minutes but the code stores 10 minutes.**
18. **`consolidated: null` vs `undefined`** in `ProcessAnalysis` are semantically different.
19. **6x6 documentation is incomplete** — the proximity and sensitivity+criticality exception gates exist only in code.
20. **Grade test uses legacy band names** but passes via backward-compatible getters.
21. **Cache gaps**: custom activities and activity-request approvals do not invalidate the NLP candidate cache; fitment upsert invalidates only fitment summary; report cache and 6x6 cache are separate.
22. **Missing scripts**: `scripts/rollback_selective.js`, `scripts/rollback_6x6.js`, `scripts/seed_6x6_curated_authoritative.js` are referenced by `seed_6x6_authoritative.test.js` and `test_isolated_failure_recovery.js` but do not exist — those tests fail at import.
23. **LIVE tests** must not be run blindly: `test_optinext_tenant_compatibility` mutates month-12 submissions; `test_point8c_classification_suite` flips config; `test_blank_submission_regression` Part B expects exactly 326/78/248 records.
24. **`INVITE-FLOW.md` / `SMTP.md` describe a different codebase (ElevIQ)** — design guidance only; the actual BPER invite logic is `inviteController.js` + `emailService.js` + `inviteExpiry.js`.
25. **Docs drift**: `PHASE_UPDATES.md`/`TASK_LIST.md` describe Phase 4/5/8/9 completions; `TASK_AUDIT_REPORT.md` is a 2026-04-17 snapshot. Source code wins.

---

## 13. Client → backend contract (for cross-stack changes)

`client/src/lib/api.ts` defines the contract the backend must preserve:

- Base URL `import.meta.env.VITE_API_URL || 'http://localhost:5000'`, endpoints under `/api`.
- Sends `Authorization: Bearer <localStorage['bper.auth.token']>`, `x-company-id`, `x-project-id` from `loadTenantContext()` (falling back to the auth user's companyId/projectId).
- `401` with a token present → debounced `clearAuthUser()` (3s guard) and throws `Unauthorized`; network errors never clear auth.
- `403` with `errData.code === 'PASSWORD_CHANGE_REQUIRED'` dispatches `bper:password-change-required`; messages containing `'membership in this project'`, `'project admin access in this company has been revoked'`, or `'project is archived'` dispatch `bper:project-access-revoked`. **Keep these exact message substrings stable.**
- Client-side `queryCache` scopes by tenant/user/role, uses 60s default stale time (5 min for reference data), generation-based invalidation on `bper:data-updated` / `bper:assumptions-updated` / `bper:auth-cleared` / `bper:tenant-changed`.
- Excel downloads use `downloadExcel()` with a 45s abort timeout and expect XLSX content plus `{message}` errors on non-2xx.
- Key client types that mirror backend payloads: `ActivityRequestItem`, `OrganizationAssumptions`, `UpdateAssumptionsPayload`, `WdtFormDraftData`, `TaxonomyItem`, `Tower`, `Process`, `Activity`, `SearchActivity`.

---

## 14. Appendix — quick lookup tables

### 14.1 Status enums

| Entity | Values |
|---|---|
| `Project.status` | `active`, `archived`, `draft` |
| `WDTSubmission.status` | `Under Review`, `Approved`, `Changes Requested` |
| `WDTSubmission.editRequest.status` | `none`, `pending`, `approved`, `rejected` |
| `ActivityRequest.status` | `Pending`, `Approved`, `Rejected` |
| `EmployeeInvite.registrationStatus` | `not_registered`, `registered`, `expired`, `revoked`, `registration_failed` |
| `EmployeeInvite.deliveryStatus` | `pending`, `email_sent`, `link_copied`, `manually_shared`, `delivery_failed`, `unknown` |
| `ProjectProcessSelection.status` | `draft`, `in_review`, `changes_requested`, `changes_made`, `sm_approved`, `approved` |
| `ProjectOnboarding.status` | `in_progress`, `completed` |
| `ProcessAnalysis.criteria[]` | `H`, `M`, `L`, `-` |
| `Fitment.fitmentLabel` | `FIT`, `TRAIN TO FIT`, `UNFIT` |

### 14.2 Error codes

`AUTH_TOKEN_MISSING`, `AUTH_TOKEN_INVALID`, `AUTH_TOKEN_EXPIRED`, `PASSWORD_CHANGE_REQUIRED`, `VALIDATION_ERROR`, `RESOURCE_NOT_FOUND`, `DUPLICATE_ENTRY`, `INTERNAL_SERVER_ERROR`, `ROUTE_NOT_FOUND`, `IDEMPOTENCY_CONFLICT`, `IDEMPOTENCY_PAYLOAD_MISMATCH`, `PROJECTS_FETCH_FAILED`.

### 14.3 Collection names

`users`, `companies`, `projects`, `companymemberships`, `userprojectmemberships`, `employee_invites`, `wdtsubmissions`, `wdtformdrafts`, `fitments`, `processanalyses`, `activityrequests`, `taxonomies`, `system_configs`, `admin_whitelist`, `project_onboarding`, `project_process_selections`, `auditlogs`.

### 14.4 "Where is X implemented?"

| Concern | File(s) |
|---|---|
| Startup, mounts, DB fallback, port retry | `server/index.js` |
| JWT, temp-password gate | `middleware/verifyToken.js` |
| Tenant scope resolution | `middleware/tenantContext.js` |
| RBAC guards | `middleware/tenantAuth.js`, `middleware/roleAccess.js` |
| Standardized errors / request IDs | `middleware/apiErrorHandler.js` |
| Rate limits | `middleware/rateLimiter.js`, `routes/invite.js` |
| Login/signup/user admin | `controllers/authController.js` |
| Invite lifecycle | `controllers/inviteController.js`, `utils/emailService.js`, `utils/inviteExpiry.js` |
| Company/project governance | `controllers/companyController.js`, `controllers/projectController.js` |
| Onboarding / process selection | `controllers/onboardingController.js`, `controllers/processSelectionController.js`, `services/onboardingService.js` |
| Assumptions / what-if | `controllers/configController.js`, `services/assumptionsService.js`, `models/SystemConfig.js` |
| WDT submit/review/drafts/edit requests | `controllers/wdtController.js`, `models/WDTSubmission.js`, `models/WDTFormDraft.js` |
| Reports/dashboards | `controllers/reportsController.js` |
| 6x6 assessment | `controllers/analysisController.js`, `models/ProcessAnalysis.js` |
| NLP mapping | `controllers/taxonomyController.js` (mounted), `controllers/nlpController.js` (legacy/unwired) |
| Taxonomy/activities/activity requests | `controllers/taxonomyController.js`, `routes/activities.js`, `controllers/activityRequestController.js` |
| Excel exports | `controllers/exportController.js` |
| Fitment | `controllers/fitmentController.js`, `models/Fitment.js` |
| Audit trail | `utils/auditLogger.js`, `models/AuditLog.js` |
| Grade bands / workload math | `utils/gradeStandardizer.js`, `utils/workloadCalculations.js` |
| Data repair / migration | `server/scripts/`, `server/seed_*.js`, root-level `fix_*.js`, `repair_submissions.js` |

