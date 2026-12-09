# BPER-OPTINEXT2 — Repository Rules

**Product:** QG Tools — BPER Platform (Business Process and Efforts Review), by Quintes-Global.
**Shape:** two npm workspaces — `client/` (React 19 + Vite + TypeScript frontend) and `server/` (Node.js + Express + MongoDB/Mongoose backend), sharing one API (`/api/*`, port 5000; frontend dev server on port 3001).

This file is the **thin top-level index**. It holds repo-wide policy only. Detailed rules live beside each side and must be obeyed when working there:

| Task touches… | Rules (obey) | Reference (read first) |
|---|---|---|
| `server/**` | `server/AGENTS.md` | `server/skill.md` |
| `client/**` | `client/AGENTS.md` | `client/skill.md` |
| Both / a client→server contract | **both** AGENTS files | **both** skill files |
| Whole repo / docs / CI / deployment | this file + any side file above | relevant skill sections |

Never duplicate the skill files into this file. Link to sections. When a change makes any skill file stale, fix the skill file in the same task — stale documentation is worse than none.

---

## 1. Repo map

```
repo root
├── package.json          npm workspaces ["client", "server"]; `npm run dev` runs both, `npm run build` builds client
├── AGENTS.md             (this file) repo-wide policy
├── server/               backend — see server/AGENTS.md and server/skill.md
│   ├── index.js              Express entry point, route mounts, DB connection, health check
│   ├── routes/ controllers/  14 route groups, 17 controllers (see server/skill.md §6–§7)
│   ├── models/               17 Mongoose schemas (server/skill.md §5)
│   ├── middleware/ services/ utils/ scripts/ tests/ (53 test files)
│   ├── AGENTS.md             backend rules (YAGNI, change-impact matrix, invariants)
│   ├── skill.md              backend reference (start here)
│   └── Dockerfile .env.example package.json
├── client/               frontend — see client/AGENTS.md and client/skill.md
│   ├── src/                  App.tsx router, layouts/, lib/, components/, pages/ (employee/manager/admin/superadmin)
│   ├── components/ui/        shadcn primitives · lib/utils.ts (cn) — note `@` resolves to client/, not client/src/
│   ├── tests/ e2e/ scripts/  .mjs suites, Playwright specs, auth-state capture
│   ├── AGENTS.md             frontend rules (design tokens, reuse policy, invariants)
│   ├── skill.md              frontend reference (start here)
│   └── vite.config.ts tsconfig.json playwright.config.ts vercel.json public/staticwebapp.config.json
└── .github/workflows/    deploy-azure, deploy-staging, bper-recovery, bper-traffic-rollout, azure-diag-job
```

**Commands:** root `npm run dev`, `npm run build`. Backend: `npm start`, `npm run dev`, `npm run seed`, `npm run verify:reports`, `npm run db:drop-legacy-email-index` in `server/` — **no `npm test`**; run `node server/tests/<file>` individually. Frontend: `npm run dev` (port 3001), `npm run lint` (= `tsc --noEmit`), `npm run test:e2e*` in `client/` — **no `npm test`** for the `.mjs` suites.

**Env (never commit `.env`):** backend needs `MONGODB_URI`, `JWT_SECRET` (hard boot requirement), `NODE_ENV`, `CORS_ORIGIN`, `FRONTEND_URL`, `SMTP_*`; frontend builds need `VITE_API_URL` at **build time** (not runtime). Full lists: `server/skill.md` §2.3, `client/skill.md` §1.4.

**Deployment:** frontend to Vercel or Azure Static Web Apps; backend as a Docker container (Azure Container Apps / Render) from `server/Dockerfile`; data scripts that touch production live behind `.github/workflows/bper-recovery.yml` and related guards — never run them ad hoc against production.

---

## 2. YAGNI — repo-wide

- Implement the **smallest correct change** that satisfies the request and the existing tests. Applies to features, refactors, docs, and scripts.
- No speculative APIs, payload fields, config flags, env vars, or UI variants nobody calls yet. If an existing endpoint/field/component already satisfies the need, say so and reuse it.
- No premature shared packages, monorepo layers, or new dependencies. The two workspaces share code only by deliberate, documented mirroring (see §3) — not by extracting a package speculatively.
- Do not add a wrapper, context, event, storage key, or helper for a single call site. Three similar lines beat one abstraction used once.
- Delete dead code encountered in files you are already changing; do not start repo-wide cleanups as part of feature work. Known dead code is catalogued in `server/skill.md` §12 and `client/skill.md` §11 — fix it only when the task genuinely covers it.
- Keep diffs reviewable: no unrelated formatting, renaming, or behavior changes bundled into a feature change.

## 3. Reusability — reuse before writing

**Backend:** reuse `server/middleware/*` guards, `server/services/*` (onboarding, assumptions), `server/utils/*` (auditLogger, emailService, workloadCalculations, gradeStandardizer, inviteExpiry), and existing controllers before writing new ones. **Frontend:** reuse `client/components/ui/*` primitives and the shared components (`UniversalDownloadButton`, `PaginationBar`, `FTECharts`, `StandardDashboardSections`, `ProcessSelectionTimeline`, `ProcessListToggle`, `PortalSkeletons`, `AppErrorBoundary`, `RequestActivityModal`, `TaxonomyBulkUploadModal`, `AdminOnboardingGate`).

**Extract a function/component only when:**

1. the same logic/markup exists at **3+ real call sites**, or
2. it encodes a **cross-page / cross-controller contract** (status chips, downloads, timelines, KPI cards, audit logging, tenant resolution).

Otherwise keep it local to its page/controller. Two similar occurrences with different behavior stay separate.

**Parity rule (important):** several algorithms legitimately exist twice — backend ↔ frontend — and must be kept in sync by editing both (plus tests/docs on both sides), **not** by creating a new shared npm package:

- workload / frequency math: `server/utils/workloadCalculations.js` ↔ `client/src/utils/workloadCalculations.ts`
- grade bands: `server/utils/gradeStandardizer.js` ↔ report consumers + `CalculationCenter.tsx`
- 6×6 scoring: `server/controllers/analysisController.js` + `server/models/ProcessAnalysis.js` ↔ `client/.../SixBySixAnalysis.tsx`

Any new reusable code must be typed, token-based (frontend) or contract-clear (backend), and registered in the relevant `skill.md` ("Where is X implemented?" tables).

## 4. Cross-stack contract rules

- The **backend is authoritative** for data, validation, authorization, status codes, and error shapes. The frontend consumes them.
- Any change to an endpoint, payload, response field, status code, `message` string, auth header, or env/URL must update **backend, frontend callers, and both skill files in the same task**. Use the endpoint→caller maps (`server/skill.md` §7, `client/skill.md` §12.1).
- Preserve exact strings the frontend matches on: the three 403 message substrings (`membership in this project`, `project admin access in this company has been revoked`, `project is archived`), `PASSWORD_CHANGE_REQUIRED`, WDT idempotency codes/messages, and export filenames.
- Both backend error shapes must keep a top-level `message` (the client reads it that way).
- Tenant context: frontend writes only via `saveTenantContext`/`clearTenantContext`; backend enforces scope via `resolveTenantScope`. Never bypass either side.
- Prefer fixing a backend quirk deliberately (with both skills updated) over adding a frontend workaround (hardcoded fallbacks, status rewrites, extra filters).

## 5. Repo-level change-impact matrix

| Change kind | Must also check/update |
|---|---|
| Cross-stack feature | backend route+controller+model(+tests) **and** frontend api helper+pages(+types); both AGENTS files' definition-of-done; both skill files |
| Shared formula/algorithm | both implementations (§3 parity list), both test suites, CalculationCenter docs, skill §8.5/§9 |
| Dependency or config/env | both sides' usage, `package.json` scripts, `.env.example` files, Dockerfile/CI, skill env tables |
| CI / deployment | `.github/workflows/*`, `server/Dockerfile`, `client/vercel.json`, `client/public/staticwebapp.config.json`, `server/skill.md` §2.4 |
| Data migration / seed / repair script | dry-run default or explicit guard, never production by accident; `server/skill.md` §10; index implications (`autoIndex: false`) |
| Docs/rules only | links still resolve; no duplicated reference content; skill files stay the source of truth |

## 6. Non-negotiable invariants

1. **Secrets never committed** — no `.env`, credentials, tokens, or Mongo URIs in code, logs, or skill files. Redact in logs.
2. **Tenant isolation is mandatory** on both sides: backend `resolveTenantScope`, frontend `saveTenantContext` + headers. Cross-tenant leakage is a critical bug, not a refactor opportunity.
3. **`JWT_SECRET` is a boot requirement**; never add a default secret or silent fallback.
4. **`autoIndex: false`** — declared Mongoose indexes are not created at runtime; use an explicit migration.
5. **Super-admin exclusions stand**: no employee WDT submission/review and no activity requests for global `super_admin`.
6. **Destructive scripts default to dry-run** (`--execute`/`--confirm` to write) and must never target production casually.

## 7. Verification & definition of done

- Backend: run the relevant `node server/tests/<file>` (no `npm test`); respect LIVE-test warnings in `server/skill.md` §11 — never point them at production.
- Frontend: `npm run lint` in `client/` plus the relevant `.mjs`/Playwright tests in `client/skill.md` §10.
- Cross-stack: exercise the flow end-to-end (login → tenant select → endpoint → UI) and check 401/403/400 paths.
- Update **both** skill files when the contract changed; update the side AGENTS where a rule genuinely belongs (not this root file, unless it is repo-wide policy).

## 8. Anti-patterns

Deep catalogues live in `server/skill.md` §12 and `client/skill.md` §11. Repo-specific traps: wiring UI into the dead super-admin inspection/logs tabs, trusting user-provided colors/numbers over API values, duplicating a formula instead of extending the existing helper, treating `INVITE-FLOW.md`/`SMTP.md` (ElevIQ references) as this codebase's truth, and running any `execute_*`/`restore_backup` script without verifying its guard. When in doubt, the skill files win over memory.
