# Backend Agent Rules

These rules apply to all work under `server/` (and to any change that affects the backend API). They are additive to normal engineering judgment: when a rule and a test disagree, the test usually encodes a load-bearing behavior — investigate before changing it.

## 0. First action: read the reference

Before touching backend code:

1. Read `server/skill.md`. It is the source of truth for architecture, middleware, models, endpoints, workflows, formulas, caches, scripts, tests, and known quirks. Section numbers below refer to it.
2. If the change touches the client→server contract (routes, payloads, response shapes, status codes, auth headers, error messages, env/deployment URLs), also read `client/skill.md` and identify every frontend caller before editing.
3. Do not duplicate the reference into this file. Link to sections instead. If your change makes the reference stale, update it as part of the same task (see §5).

## 1. YAGNI — build only what is needed

- Implement the smallest correct change that satisfies the request and the existing tests. No speculative features, "future-proof" layers, unused config flags, extra response fields, or endpoints nobody calls.
- Do not introduce new abstractions (helper modules, factories, base classes, generic mappers) for one or two call sites. Three similar lines are preferable to a premature abstraction.
- Do not add new environment variables unless the behavior genuinely needs configuration in more than one deployment. If you must add one, add it to `server/.env.example`, guard it with a safe default, and document it in `server/skill.md` §2.3.
- Do not add new dependencies. Existing ones already cover HTTP, validation, auth, email, Excel, NLP, and testing.
- Delete dead code when you encounter it in code you are already changing (see `server/skill.md` §12). Do not undertake a repo-wide cleanup as part of a feature task.
- Prefer fixing the existing function in place over adding a parallel "v2" path. If a legacy alias must stay for compatibility, mark it clearly and keep both implementations consistent.
- Do not "improve" unrelated behavior, formatting, comments, or types in files you touch unless it is required for correctness. Keep diffs reviewable.
- If a requested feature can be satisfied by an existing endpoint or field, say so instead of adding a new one.

## 2. Change-impact matrix

For every change, walk the relevant row(s) below completely before declaring done. "Update docs" means `server/skill.md` (and `client/skill.md` where marked).

### 2.1 New or modified endpoint

Touch/check:

- `server/routes/<group>.js` — method, path, middleware order, role allow-list, rate limiter if public.
- `server/controllers/<group>Controller.js` — step-by-step behavior, status codes, response shape, error convention matching the surrounding file (structured envelope vs flat `{message}` — `server/skill.md` §3.7).
- `server/index.js` only if adding a **new route group** (mount table in §1.6/§2.1 of the reference).
- `server/middleware/*` if new authorization semantics are needed — prefer composing existing guards over new ones.
- `server/skill.md` §6/§7 endpoint tables and §14.4 "Where is X implemented?".
- Frontend via `client/skill.md` §4.1: `client/src/lib/api.ts` wrapper, every page calling it, and any types in `client/src/pages/employee/formTypes.ts` / `client/src/lib/api.ts` that mirror the payload.
- Tests: locate the matching `server/tests/*.test.js` (or add a focused one); check `client/src/pages/manager/FormsSummary.test.mjs` if the WDT submission contract changed.

Never change an endpoint path, status code, `message` string, or response field name without checking the client for dependencies — including the three exact 403 substrings in `client/src/lib/api.ts` (`membership in this project`, `project admin access in this company has been revoked`, `project is archived`) and `PASSWORD_CHANGE_REQUIRED`.

### 2.2 Mongoose model / field / index / hook change

Touch/check:

- `server/models/<Model>.js` — field type/enum/default, validators, nested subdocuments, pre/post hooks, statics.
- Every controller that creates, queries, updates, or aggregates that model (grep the model name across `server/controllers`, `server/services`, `server/scripts`).
- Index implications: the app connects with `autoIndex: false`. A new/changed index requires an explicit migration/script or Atlas change; see `server/skill.md` §2.2 and `server/scripts/drop_legacy_email_unique_index.js` as the safe-ordering example.
- Hooks with side effects: `WDTSubmission` pre-save recomputes hours/FTE/processShare/grade; `ProcessAnalysis` recomputes score/consolidated; `Fitment` recomputes weightedScore/label; `EmployeeInvite` derives legacy `status`; `User` hashes passwords and infers department. Any change here alters stored data — check reporting and tests.
- `server/seed_bper.js` and any `server/scripts/import_*.js` that write the model; seeds must remain runnable and guarded.
- `server/skill.md` §5 (schema reference) and §14.3 (collection names).
- Frontend types/parsers via `client/skill.md` §4/§5.
- Tests: model tests (`milestone1_multi_tenant_foundation`, `seed_6x6_authoritative`, grade/workload tests) plus any test that asserts the computed value.

### 2.3 Auth, RBAC, or tenant scoping change

Touch/check:

- `server/middleware/verifyToken.js`, `tenantContext.js`, `tenantAuth.js`, `roleAccess.js`, `apiErrorHandler.js` as applicable.
- Every route whose middleware chain relies on the changed guard (grep the guard name across `server/routes`). Remember `requireRolesOrProjectRole` unconditionally bypasses for `req.isCompanyAdmin`.
- Super-admin exclusions: WDT submission/review and all activity requests deny global `super_admin`; do not accidentally grant access.
- The two `PASSWORD_CHANGE_REQUIRED` gates (JWT claim in `verifyToken`, DB flag in `tenantContext`) have different response shapes — keep both working.
- `x-company-id` / `x-project-id` header contract and the exact 403 message substrings consumed by `client/src/lib/api.ts`.
- `server/skill.md` §3/§4 and `client/skill.md` §2/§3/§4.1.
- Tests: `milestone1..4_*`, `project_admin_access_control`, `users_effective_role`, `api_error_handling`, `invite_company_admin_scope`, `super_manager_invite`.

### 2.4 Workflow / state-machine change (WDT, invite, onboarding, process selection)

Touch/check:

- All three layers: model enum (`server/models/*`), service state machine (`server/services/onboardingService.js`, `assumptionsService.js`), controller transitions (`wdtController`, `inviteController`, `processSelectionController`, `onboardingController`).
- Status enums and transitions must stay consistent across model, controller, tests, and the UI's status chips/timeline (`client/skill.md` §5/§6/§7).
- Side effects for every transition: `AuditLog` action name, email via `utils/emailService.js`, `onboardingService.markStep`/`resetStep`, and cache invalidation (`invalidateScopedReportsCache`, `invalidateSixBySixCache`, `invalidateFitmentSummaryCache`). A missing invalidation causes stale analytics for up to the TTL.
- Invite-specific: raw token returned once, only sha256 stored, lifecycle archiving on resend/revoke, one active Super Manager per project, 10-minute email verification with 5-attempt cap, 30 s stale-lock recovery.
- WDT-specific: idempotency hash canonicalization and the `v1:<sha256>` format, blank-form and max-hours validation, rejected-row handling, atomic review transition with 409 on race.
- `server/skill.md` §8 and §9; `client/skill.md` §5/§6 for the corresponding UI flow.
- Tests: the lifecycle suites (`wdt_workflow_lifecycle`, `wdt_manager_queue_and_edit_requests`, `wdt_draft`, `test_point9_invites_lifecycle`, `project_onboarding_*`, `test_point10_forms_lifecycle`) plus `scripts/test_invitation_workflow.js` where invite behavior changed.

### 2.5 Report / analytics / formula change

Touch/check:

- `server/controllers/reportsController.js` and/or `analysisController.js`, `services/assumptionsService.js`, `utils/gradeStandardizer.js`, `utils/workloadCalculations.js`, and the mirrored computation in `models/ProcessAnalysis.js` / `models/WDTSubmission.js`.
- 6×6 scoring exists in **three** places (`analysisController.evaluateSixBySixAssessment`, `ProcessAnalysis.applyComputedFields`, `SixBySixAnalysis.tsx`) plus docs — all must agree, including the proximity and sensitivity+criticality exception gates.
- `SYSTEM_TEST_ACCOUNT_IDS` exclusion and the default October 2026 reporting period.
- Cache keys/TTLs and invalidator registration; see `server/skill.md` §8.8.
- Client parity: `client/src/utils/workloadCalculations.ts`, DeepAnalysis/Dashboard/6x6 pages, hardcoded fallback constants, and `CalculationCenter.tsx` docs via `client/skill.md` §7/§9.
- `server/skill.md` §7/§8.5 and `client/skill.md` §7.
- Tests: `six_by_six_scoring`, `pam_application_integration`, `workload_calculations` (both sides), `report_cache_performance`, `dashboard_reconciliation_completeness`, `assumptions_stage2_*`, `optinext_grade_toggle`.

### 2.6 Environment, startup, container, or CI change

Touch/check:

- `server/index.js` (env resolution, JWT boot gate, DB connection/fallback, port retry, health check, route mounts), `server/.env.example`, `server/Dockerfile`, `server/.dockerignore`.
- `.github/workflows/*` for deployment/recovery/diagnostics changes.
- `server/skill.md` §2.
- Never bypass the production guard on the in-memory DB fallback. Never log credentials; use the existing redaction helpers/patterns.

## 3. Non-negotiable invariants

1. **Tenant scoping is mandatory** for scoped data. Do not add a read/write path that skips `resolveTenantScope` or an equivalent membership check. Cross-tenant leakage is a critical bug, not a refactor opportunity.
2. **JWT_SECRET is a boot requirement.** Do not add a default secret or a silent fallback.
3. **`autoIndex: false`** — never rely on Mongoose creating indexes at runtime.
4. **Error shape consistency** — follow the convention of the file you edit; do not mix structured envelopes and flat `{message}` arbitrarily within one endpoint.
5. **Secret hygiene** — no passwords, tokens, or Mongo credentials in logs or responses. Raw invite tokens are returned once at creation only.
6. **Best-effort side effects** — email and audit-log failures must never break the primary flow; log and continue, matching existing call sites.
7. **Password-change gate** — never add a route that lets a `mustChangePassword` user access tenant or employee data before changing their password.
8. **Client-matched strings** — preserve exact messages/status codes destructured by the frontend (`PASSWORD_CHANGE_REQUIRED`, idempotency codes, tenant-denial substrings, `Cannot submit a blank form…`, hourly-limit text) unless you update the client in the same change.
9. **Idempotency** — WDT submission uniqueness is scoped by `(submittedByUserId, companyId, projectId, idempotencyKey)` with a payload hash; do not weaken or bypass it.
10. **No destructive script without a guard** — seeds/repairs/migrations must default to dry-run or be explicitly guarded, and must never target production by accident. Follow the patterns in `server/skill.md` §10.

## 4. Verification before declaring done

- Run the relevant tests individually (`node server/tests/<file>` or `node --test ...`). There is **no `npm test`** script; most tests are standalone.
- Check whether a test is LIVE (needs a running server / seeded `127.0.0.1:27018`) before running it; never point such a test at production data. Some tests in `server/tests/` reference scripts that do not exist — do not "fix" them by creating speculative files.
- For API changes, exercise the endpoint with a real request (login → Bearer token → `x-company-id`/`x-project-id`) and check both success and 401/403/400 paths.
- For schema changes, verify seed/migration scripts still run and that no controller relies on a field you removed.
- For workflow changes, trace the full state machine from the initiating endpoint through audit/email/cache side effects to the final status.
- Confirm the frontend still compiles/parses the response (`npm run lint` in `client/` is `tsc --noEmit`) when the contract changed.

## 5. Documentation is part of the change

If your change alters behavior described in `server/skill.md`, update that file in the same task: endpoint tables, schemas, enums, formulas, cache map, scripts, tests, and quirks. If it alters the client contract, update `client/skill.md` §4/§5/§7 accordingly. A rule set that points at stale documentation is worse than none.

## 6. Anti-patterns / known traps (details in `server/skill.md` §12)

- Adding a new endpoint to an existing group without mounting/checking `server/index.js` for new groups.
- Using `superadmin` alias in middleware (`requireSuperAdmin` rejects it) while controllers accept it.
- Treating `consolidated: null` and `undefined` identically in `ProcessAnalysis`.
- Righting the 6×6 score in only one of its three implementations.
- Assuming `WDTSubmission` pre-save excludes rejected rows from `totalHours` (it does not in the stored total; reports do).
- Forgetting that `decide-edit` does not invalidate report caches.
- Treating `EmployeeInvite.status` as canonical (use `registrationStatus`/`deliveryStatus`).
- Adding a `companyId` filter to `GET /api/fitment/:employeeId` behavior without checking the existing scope quirk.
- Running `restore_backup.js`, `import_fa_excel.js`, or `execute_*` scripts without confirming dry-run/backup state.
- Wiring UI work into the super-admin project-inspection or logs tabs (they have no data source).

## 7. Relationship to the frontend rules

When a task spans both sides, read `client/skill.md` and keep the backend authoritative for data and authorization rules. Prefer changing the backend contract deliberately and updating the client in the same task over accumulating client-side compensations (hardcoded fallbacks, status rewrites, extra filters). If a client workaround exists because of a backend quirk documented in `server/skill.md` §12, fix the backend quirk when the task genuinely covers it — otherwise leave it alone and note it.
