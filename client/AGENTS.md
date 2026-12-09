# Frontend Agent Rules

These rules apply to all work under `client/` (and to any change that alters the client→backend contract). They complement normal engineering judgment: when a rule and an existing test disagree, the test usually encodes a load-bearing behavior — investigate before changing it.

## 0. First action: read the reference

Before touching frontend code:

1. Read `client/skill.md`. It is the source of truth for routes, roles, tenant context, storage, the event bus, API helpers, pages, analytics, exports, tests, and known quirks. Section numbers below refer to it.
2. If the change touches the client→backend contract (endpoints, payloads, response shapes, status codes, auth headers, error messages), also read `server/skill.md` and the relevant `server/routes/*` / `server/controllers/*` file. The backend is authoritative for data and authorization.
3. Do not duplicate the reference here. Link to sections. If your change makes either `client/skill.md` or `server/skill.md` stale, update it in the same task (see §7).

## 1. YAGNI — build only what is needed

- Implement the smallest correct change that satisfies the request and existing tests. No speculative props, unused variants, hidden buttons kept "just in case", unreachable routes, or configuration nobody sets.
- Do not introduce a new dependency. Existing ones cover UI primitives, icons, animation, charts, Excel, PDF, Word, testing, and type checking.
- Do not add a global state store, context, or event for a single component. Use local state first; escalate only when two genuinely separate subtrees need the same state.
- Do not add new `localStorage`/`sessionStorage` keys or `bper:*` events unless a cross-component contract requires them. If you must, document them in `client/skill.md` §3.3/§3.4.
- Delete dead code when you are already changing that file (see `client/skill.md` §11). Do not start a repo-wide cleanup as part of a feature task.
- Do not "fix" orphan pages (`client/skill.md` §7.10) or dead super-admin tabs unless the task explicitly covers wiring them.
- Prefer fixing an existing helper over adding a parallel "v2" copy. Keep client-side formula duplicates in sync with the backend instead of adding a third implementation.

## 2. Design system and theme tokens

All visual styling goes through Tailwind 4 CSS-first tokens declared in `client/src/index.css`. **Use semantic token classes for new and touched code** (`bg-primary`, `text-muted-foreground`, `border-border`, `bg-card`, `ring-ring/50`, `app-card-surface`). Do not introduce new arbitrary hex values without checking the tables below; leave existing hardcoded hex alone unless you are already editing that code, in which case migrate it to the nearest token if low risk (no mandated repo-wide migration). Always preserve dark-mode behavior.

### 2.1 Semantic tokens (`:root` light / `.dark`)

| Token | Light | Dark | Typical use |
|---|---|---|---|
| `--background` | `oklch(0.98 0.01 240)` | `oklch(0.145 0 0)` | page background (`bg-background`) |
| `--foreground` | `oklch(0.15 0.02 240)` | `oklch(0.985 0 0)` | body text |
| `--card` / `--card-foreground` | white / `oklch(0.15 0.02 240)` | `oklch(0.205 0 0)` / near-white | cards |
| `--popover` / `--popover-foreground` | white / dark | `oklch(0.205 0 0)` / near-white | portaled menus/popovers |
| `--primary` / `--primary-foreground` | **`#165BAA`** (Professional Blue) / near-white | `oklch(0.922 0 0)` / dark | primary buttons, accents, focus |
| `--secondary` / `--secondary-foreground` | `oklch(0.96 0.01 240)` / `oklch(0.2 0.02 240)` | `oklch(0.269 0 0)` / near-white | secondary actions |
| `--muted` / `--muted-foreground` | `oklch(0.96 0.01 240)` / `oklch(0.5 0.02 240)` | `oklch(0.269 0 0)` / `oklch(0.708 0 0)` | secondary text |
| `--accent` / `--accent-foreground` | `oklch(0.96 0.01 240)` / `oklch(0.2 0.02 240)` | `oklch(0.269 0 0)` / near-white | hover/selected states |
| `--destructive` | `oklch(0.55 0.2 25)` | `oklch(0.704 0.191 22.216)` | errors, destructive actions |
| `--border` / `--input` | `oklch(0.9 0.01 240)` | white/10% , white/15% | borders, inputs |
| `--ring` | **`#165BAA`** | `oklch(0.556 0 0)` | focus rings |
| `--radius` | `0.5rem` | — | base radius; `sm/md/lg/xl/2xl/3xl/4xl` derived |
| `--chart-1..5` | (shadcn defaults) | `oklch(.87/.556/.439/.371/.269 0 0)` | Recharts/chart series |
| `--sidebar*` | (shadcn defaults) | dark values in `.dark` | sidebar chrome |

### 2.2 App consistency tokens (light theme)

| Token | Value | Use |
|---|---|---|
| `--ui-surface` | `#ffffff` | card/panel surface (via `.app-card-surface`) |
| `--ui-surface-muted` | `#f7faff` | subtle background |
| `--ui-border-soft` | `#d9e4f2` | soft borders |
| `--ui-shadow-card` | `0 6px 16px rgba(16,42,80,0.06)` | card shadow |

### 2.3 Motion tokens and app utilities

| Token | Value |
|---|---|
| `--motion-duration-enter` | `220ms` |
| `--motion-duration-interactive` | `220ms` |
| `--motion-duration-loading` | `1100ms` |
| `--motion-ease-standard` | `cubic-bezier(0.2, 0.8, 0.2, 1)` |

Utility classes: `app-page` (enter reveal), `app-page-stagger` (children 1–12 delayed 40–645 ms), `app-reveal-down`, `app-no-reveal`, `app-card-surface`, `app-loading-line`, `app-skeleton-line`, `app-loading-dot`, `auth-spinner`, `custom-scrollbar`, `app-stable-panel`. `animate-spin` is deliberately overridden with a vertical bob; only `.auth-spinner` rotates. `prefers-reduced-motion: reduce` disables reveals/skeletons — never add an animation that bypasses this. WDT fullscreen uses `.wdt-workspace-fullscreen` (`z-index: 99999 !important`) and `.wdt-workspace-content`.

### 2.4 Typography and brand/chart colors in use

- Fonts: `'Inter'` (sans) and `'Libre Baskerville'` (serif), loaded from Google Fonts in `index.css`. Use `font-sans`/`font-serif`/`font-heading` tokens; do not add a new font.
- Brand blues in existing code: primary `#165BAA`, hover `#124a8a`/`#124B8D`, deep navy `#0A192F`/`#102846`/`#071322`, gradient ends `#1E40AF`/`#3B82F6`/`#1E73D1`. Prefer `bg-primary` + `hover:bg-primary/90` or the existing tokenized hover pattern over new hex.
- Neutral/soft surfaces in existing code: `#EAF2FB`, `#F8FAFC`, `#F6FAFF`, `#F5F8FC`, `#D9E4F2`, `#DCE6F3`, `#E2E8F0`, `#BFD3EA`, `#D7E6F7`, `#6E97CB`, `#2B4467`, `#4E6787`, `#607A9A`, `#5E7EA6`, `#90A4BC`. Map to `--ui-*` / muted tokens when touching.
- Status colors: Approved green (`#16a34a` / `#169F54`), Changes Requested amber (`#d97706` / `#F59E0B`), default blue (`#2563eb` / `#1E5EAB`), destructive `#DC2626`. Keep semantic meaning consistent across pages.
- FTE band colors (`charts/FTECharts.tsx`): `#86efac`, `#4ade80`, `#3b82f6`, `#f59e0b`, `#ef4444` for `<0.25 / <0.5 / <0.75 / <1.0 / ≥1.0`. Do not change thresholds without updating `CalculationCenter.tsx` and backend parity.
- Dashboard donut colors `#1E65AF / #3F82E5 / #C8D3E1`; waterfall stage colors `#1E5EAB / #F59E0B / #2563EB / #8B5CF6 / #0F2649`.

## 3. Component reuse policy

1. **Reuse first.** Before writing UI, check `client/components/ui/*` (`Button`, `Card`, `Alert`, `Input`, `Label`, `Select`) and the shared components in `client/skill.md` §8: `UniversalDownloadButton`, `PaginationBar`, `FTECharts`, `StandardDashboardSections`, `ProcessSelectionTimeline`, `ProcessListToggle`, `PortalSkeletons`, `AppErrorBoundary`, `RequestActivityModal`, `TaxonomyBulkUploadModal`, `AdminOnboardingGate`.
2. **Extract when real, not hypothetical.** Create a shared component only when (a) the same markup/interaction exists in 3+ places, or (b) it encodes a cross-page contract (status chips, download menus, timeline rendering, KPI cards). Two occurrences with different behavior should stay local.
3. **Keep page-specific logic in the page.** Filters, request payload shaping, and page-local caching belong in the page until a second consumer actually needs them.
4. **New shared components must be**: typed props (no implicit `any`), token-based styling (§2), accessible (labels, `aria-*`, keyboard handling where applicable), SSR-safe when using `window`/`document`, and registered in `client/skill.md` §8/§12.
5. **Portals and overlays** use `createPortal(..., document.body)` with Escape handling, outside-click cleanup, and body-overflow restoration — follow `UniversalDownloadButton`, `RequestActivityModal`, or `EmployeeLayout.LeaveWarningModal` as patterns.
6. **Do not copy a near-duplicate component** (`client/skill.md` §11 lists orphan pages with duplicated logic). If you need that behavior, wire or refactor the existing one instead.
7. `cn()` comes from `@/lib/utils` (client root). Remember `@` resolves to `client/`, **not** `client/src/`.

## 4. Change-impact matrix

Walk the relevant row(s) before declaring done. "Update docs" means `client/skill.md` (and `server/skill.md` where marked).

### 4.1 Route, navigation, or role change

Check `client/src/App.tsx` route table, `ProtectedRoute` allow-lists, `EmployeeLayout`/`ManagerLayout` nav items and `basePath`, `ManagerHomeRedirect`, `ProjectSelectionHub` role mapping, and the tenant-role override behavior. Update `client/skill.md` §2/§3. Verify both direct URL entry and the landing flow. Adding an admin analytics page requires a `ManagerLayout` nav entry and a route in `/admin/*`; remember super-admin is blocked from several admin subroutes.

### 4.2 Auth, tenant, event, or cache change

Check `lib/authStorage.ts` keys, `lib/api.ts` header/401/403 logic, `lib/queryCache.ts` listeners/invalidation regexes, `PortalSelection`/`ProjectSelectionHub`/`ManagerLayout` tenant writes, and every consumer of the affected event. Keep the exact 403 message substrings and `PASSWORD_CHANGE_REQUIRED` handling working. Update `client/skill.md` §3/§4. Any change to the auth/response contract also requires checking `server/skill.md` §3/§4 and the backend source.

### 4.3 WDT form / draft / submission change

Check `employee/BPERForm.tsx`, `Step1/2/3.tsx`, `bperSubmissionStorage.ts`, `formTypes.ts`, `lib/api.ts` draft/edit helpers, `EmployeeLayout` draft guard, and `FormStatus.tsx`. Reconcile all four hour-validation layers (`client/skill.md` §5.11) and the idempotency key/storage-scope quirk. Update `client/skill.md` §5 and, if validation or status codes changed, `server/skill.md` §7.3. Run the visibility/blank-form/idempotency-related tests.

### 4.4 API helper, payload, or response-shape change

Check every caller (use `client/skill.md` §12.1 endpoint→caller map), all mirrored TS interfaces in `lib/api.ts` and `employee/formTypes.ts`, and any hardcoded fallback in analytics pages. Verify both backend error shapes still surface a top-level `message`. Update `client/skill.md` §4 and `server/skill.md` §6/§7.

### 4.5 Analytics / formula / report change

Check the consuming page plus `DeepAnalysis.tsx` tab cache/request guards, `utils/workloadCalculations.ts`, `components/charts/FTECharts.tsx`, `CalculationCenter.tsx` documentation, and export helpers. Any formula duplicated from the backend (`server/skill.md` §8.5) must be updated in both repos. Update `client/skill.md` §7/§9. Run the workload/DeepAnalysis simulation tests.

### 4.6 Styling / theme change

Check `client/src/index.css` tokens/utilities, `client/components/ui/*` variants, `layouts/sidebarConfig.ts`/`topbarConfig.ts`, and any component with the affected hardcoded color. Add the light **and** dark values together. Update `client/skill.md` §1.5 and this file §2 if tokens change. Verify reduced-motion behavior.

### 4.7 Shared component change

Grep every importer; check `client/skill.md` §8 for the documented contract; ensure prop changes are additive or all call sites updated. Check `UniversalDownloadButton`'s `getData` requirement (Excel/CSV options appear only with it) and the export filename/filter behavior.

### 4.8 Test change

Run the affected `.mjs` test with the documented runner (`client/skill.md` §10); `FormsSummary.test.mjs` and the Playwright isolation specs need a running backend/seed/auth state. Never point these at production. Keep simulation tests independent of source imports where they currently are.

## 5. Non-negotiable invariants

1. **All API calls go through `apiFetch`/`apiGetJson`** unless explicitly documented: `App.tsx` login/change-password, `InviteRegistration`, `bperSubmissionStorage`, `APIDebug`, `downloadExcel`. Do not add new direct `fetch` calls.
2. **Send tenant headers.** `apiFetch` supplies `x-company-id`/`x-project-id`; `downloadExcel` intentionally does not — do not "fix" that without understanding the backend's tenant resolution.
3. **Exact strings are contracts**: `PASSWORD_CHANGE_REQUIRED`, idempotency codes, the three 403 message substrings, `Cannot submit a blank form…`, hourly-limit text, and the exact PDF/Word/Excel filenames.
4. **Tenant context is written only via `saveTenantContext` / `clearTenantContext`** so `bper:tenant-changed` fires and the query cache clears. Never write `bper.auth.tenant` directly.
5. **Cache/event discipline** — dispatch `bper:data-updated` after submit/review and `bper:assumptions-updated` after assumptions save; do not invent new invalidation paths that clear unrelated data.
6. **Role scoping** — never remove a `ProtectedRoute` allow-list or the Super Manager gate in `ProcessReview` to "make a page reachable"; fix the role/tenant data instead.
7. **No hardcoded backend values where an API exists** — baseline hours, efficiency factor, thresholds, and grade bands should come from reports/assumptions; existing hardcoded fallbacks are documented bugs, not patterns to copy.
8. **No direct `localStorage` writes for auth keys** outside the documented login/storage helpers (except intentional cleanup on 401/404 in `BPERForm`).
9. **StrictMode-safe effects** — guard async work with `AbortController`/`cancelled` flags and monotonic request ids; listeners must be removed in cleanup.
10. **Accessibility** — visible labels for inputs, keyboard-operable controls, `aria-hidden` skeleton decoration, and `prefers-reduced-motion` support.

## 6. Verification before declaring done

- `npm run lint` in `client/` (`tsc --noEmit`). It is not strict, so also check your own prop types.
- Run the relevant tests per `client/skill.md` §10. Note: no `npm test`; `tsx` is needed for two suites; Playwright needs dev server on 3001 and backend on 5000 with captured auth states.
- Smoke the actual route in a browser: login as the affected role, select a tenant, exercise the changed flow, and check 401/403/429 behavior.
- For responsive/modal changes, check Escape, outside click, body-scroll restoration, and reduced-motion.
- Confirm backend still compiles/serves the response shape you consume (`npm start` in `server/` or `GET /api/health`) when the contract changed.

## 7. Documentation is part of the change

If your change alters behavior described in `client/skill.md`, update that file in the same task: routes, storage keys, events, endpoint map, page behavior, formulas, components, tests, quirks. If it alters the client→backend contract, update `server/skill.md` too. A rule set pointing at stale documentation is worse than none.

## 8. Anti-patterns / known traps (details in `client/skill.md` §11)

- Adding UI to the mis-routed `/admin/fitment-scorer` (points at `DeepAnalysis`) or to the unrouted orphan analytics pages without wiring them.
- Calling `POST /auth/users/bulk-update` or sending `status:'Recall'` — both are broken contracts; use `PATCH /auth/users/bulk` and the WDT edit-request flow.
- Reading `bper.tenant.context` instead of `bper.auth.tenant`, or discarding `bper_wdt_draft` instead of `bper.employee.formDraft`.
- Using `tableData` alone with `UniversalDownloadButton` and expecting Excel/CSV options (requires `getData`).
- Copying hardcoded constants like 248/78/18 towers or fitment thresholds 70/40 vs 80/65 into new code.
- Adding a new `fetch()` to localhost:5000 to "debug" something that `apiFetch` already handles (`APIDebug` is the sole legacy exception).
- Importing `cn` from `client/src/lib/` (it lives at `client/lib/utils.ts`).
- Reimplementing the 6×6 score, FTE math, or status chips locally instead of reusing the existing helpers/components.
- Assuming a guard fails closed — `ProtectedRoute` and `AdminOnboardingGate` intentionally fail open on API errors.

## 9. Relationship to the backend rules

When a task spans both sides, read `server/AGENTS.md` and treat the backend as authoritative for data, validation, authorization, and status codes. Prefer changing the backend contract deliberately and updating the client in the same task over accumulating frontend workarounds. If a client workaround exists because of a documented backend quirk, fix the backend quirk when the task genuinely covers it — otherwise leave it and note it in `client/skill.md` §11.
