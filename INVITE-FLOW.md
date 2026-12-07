# ElevIQ Invite Flow — End-to-End Reference

> Canonical, source-verified reference for every invite flow in ElevIQ (organisational / owner, console, participant, and the separate cohort-placement step). Written as a reusable design reference for other projects. Verified against backend, shared, and frontend source — not just the agent summaries.

---

## 0. Mental model (read this first)

There is **one** invite system, not two. What the docs call the "organisational invite flow" and the "participant/cohort invite flow" are the same mechanism:

- **Organisation-level invite** = an `Invite` document + an `OrganizationMembership` created on acceptance.
- **"Participant invite"** = the same `Invite` document with `role: 'participant'`, `type: 'open'`, and a `category`. The console UI generates a shareable link instead of sending an email.
- **"Cohort invite"** does not exist as an endpoint. The cohorts module has **no** invite/token/email flow. Cohort placement is a *separate, later* operation: once a participant has an org membership, an owner adds them to a cohort by `participantIds`.

Two role axes matter:

| Axis | Values | Where |
|---|---|---|
| App role (`User.role`) | `console` \| `participant` \| `admin` | controls portal access |
| Org role (`OrganizationMembership.role`) | `owner` \| `console` \| `participant` | controls org-scoped permissions |

Key mapping on acceptance: invite `role: 'owner'` → **membership role `owner`**, but **app role `console`**. Invite `console` → app `console`; invite `participant` → app `participant`.

---

## 1. Source map (file paths)

| Concern | File |
|---|---|
| Invite schema (Mongoose) | `backend/src/modules/organizations/invite.model.ts` |
| Invite business logic | `backend/src/modules/organizations/organization.service.ts` (`createOrganization`, `inviteUser`, `getInviteByToken`, `acceptInvite`, `revokeInvite`, `rejectInvite`, `expireStaleInvites`, `dropLegacyInviteTtlIndex`, `resolveOwnerStatusByOrg`, `getOwnerInviteEmails`) |
| HTTP handlers | `backend/src/modules/organizations/organization.controller.ts` |
| Routes + middleware chain | `backend/src/modules/organizations/organization.router.ts` |
| Membership model | `backend/src/modules/organizations/organization-membership.model.ts` |
| Invite-aware signup/login/OAuth | `backend/src/modules/users/user.service.ts` |
| Auth routes | `backend/src/modules/users/user.router.ts` |
| Auth handlers + OAuth redirects | `backend/src/modules/users/user.controller.ts` |
| Invite email template | `backend/src/core/utils/email.utils.ts` (`sendInviteEmail`) |
| Session + OAuth flow cookies | `backend/src/core/utils/session.utils.ts` |
| Expiry sweeper | `backend/src/index.ts` |
| Shared validation | `shared/src/organizations/organization.schema.ts`, `shared/src/users/user.schema.ts`, `shared/src/cohort/cohort.schema.ts` |
| Shared types | `shared/src/organizations/organization.types.ts` |
| Frontend API hooks | `frontend/src/features/organizations/api/organizations.api.ts` |
| Invite UI | `frontend/src/components/ui/invite-participant-model.tsx` |
| Auth UI | `frontend/src/features/auth/components/{signup-form,login-form,reject-invite-view,oauth-success-view,oauth-error-view}.tsx`, `features/auth/api/auth.api.ts` |
| Admin org creation UI | `frontend/src/features/admin/components/admin-organisations.tsx`, `admin-jobcorp.tsx` |
| Cohort participant linking | `backend/src/modules/cohorts/cohort.service.ts`, `cohort.router.ts` |
| Ops scripts | `backend/scripts/{revive-org-invite,extend-pending-invites,create-admin,seed-sandbox}.ts` |

---

## 2. Data contracts

### 2.1 `Invite` document (`invite.model.ts`)

| Field | Type | Notes |
|---|---|---|
| `email` | string? | lowercased, trimmed; `null`/absent for open links |
| `organizationId` | ObjectId ref | required, indexed |
| `invitedBy` | ObjectId ref User | required |
| `token` | string | **unique**, indexed; `randomBytes(32).toString('hex')` (64 hex chars) |
| `type` | `'email' \| 'open'` | email-restricted vs public link |
| `status` | `'pending' \| 'accepted' \| 'rejected' \| 'revoked' \| 'expired'` | default `pending`; **no TTL index** — expiry is persisted in place |
| `role` | `'owner' \| 'console' \| 'participant'` | membership role granted on acceptance |
| `category` | string | default `'Veteran / Military Transition'`; participant report category |
| `usageType` | `'single' \| 'multi'` | default `single` |
| `maxUses` | number? | 2–25; only meaningful for `multi` |
| `usedCount` | number | default 0; incremented on each successful acceptance |
| `revokedAt` | Date? | set on revoke |
| `expiresAt` | Date | required; **7 days** from creation (see §11) |
| `createdAt`/`updatedAt` | Date | timestamps |

`toJSON` maps `_id → id` and drops `__v`. There is **no invite deletion** anywhere in normal operation.

### 2.2 Request schema (`inviteUserSchema`, shared)

```ts
body: {
  type: z.enum(['open', 'email']),
  email?: z.string().email(),
  role: z.enum(['console', 'participant']),   // 'owner' NOT creatable publicly
  category?: z.enum(REPORT_CATEGORIES),
  usageType: z.enum(['single','multi']).default('single'),
  maxUses?: z.number().int().min(2).max(25),
}
// refinements:
//  - type==='email'  ⇒ email required
//  - type==='open' && role==='participant' ⇒ category required
//  - usageType==='multi' ⇒ type must be 'open'
//  - maxUses ⇒ usageType must be 'multi'
```

`REPORT_CATEGORIES` (7 values): `Youth Exploration - Ages 13-15`, `High School / CTE - Ages 16-18`, `Postsecondary / Emerging Career`, `Adult Learner / Workforce Entry`, `Experienced Worker / Career Transition`, `Veteran / Military Transition`, `Reentry / Career Rebuilding`.

`createUserSchema` / `loginSchema` accept optional `inviteToken`; the backend **requires** it on signup.

### 2.3 Resulting membership (`organization-membership.model.ts`)

`{ userId, organizationId, role, category, name, email, cohortsCount (default 0), joinedAt }`, unique index `{userId, organizationId}`. **Note:** the actual model has **no `status` field** (some docs claim `active|pending|disabled` — that is stale). Membership is created only when an invite is accepted.

### 2.4 Cohort link (`cohort-participant.model.ts`)

`{ cohortId, participantId, score, createdAt, updatedAt }`; unique index `{cohortId, participantId}`. There is no invite token or email here.

---

## 3. HTTP API surface

### Organisations (`/api/organizations`)

| Method | Path | Middleware (left→right) | Result |
|---|---|---|---|
| `POST` | `/` | `validate(createOrganizationSchema)` → `authenticate` → `requireRole('admin')` | `201 {success, data:{organization, invite}}` — owner invite |
| `POST` | `/:orgId/invites` | `validate(orgIdParamSchema)` → `validate(inviteUserSchema)` → `authenticate` → `requireOrgMembership` → `requireOrgRole('owner','console')` | `201 {data:{invite}}` |
| `GET` | `/:orgId/invites` | `authenticate` → `requireOrgMembership` → `requireOrgRole('owner','console')` | `200 {data:{invites}}`, sorted `createdAt` desc |
| `POST` | `/:orgId/invites/:inviteId/revoke` | `validate(orgIdParamSchema)` → `validate(inviteIdParamSchema)` → `authenticate` → `requireOrgMembership` → `requireOrgRole('owner','console')` | `200 {data:{invite}}` with `status:'revoked'`, `revokedAt` |
| `GET` | `/invites/:token` | `validate(inviteTokenParamSchema)` — **public** | `200 {data:{invite, organizationName}}` (service injects `organizationName` into the invite object) |
| `POST` | `/invites/:token/accept` | `validate(inviteTokenParamSchema)` → `authenticate` | `200 {data:{membership}}` |
| `POST` | `/invites/:token/reject` | `validate(inviteTokenParamSchema)` — **public** | `200 {success:true}` |
| `GET` | `/users/me/organizations` | `authenticate` | `200 {data:{organizations}}`, each with derived `ownerStatus` |

### Users (`/api/users`) — invite consumers

| Method | Path | Result |
|---|---|---|
| `POST` | `/auth/signup` | `validate(createUserSchema)` → `201 {data:{user}}`, sets session cookie; `inviteToken` required by service |
| `POST` | `/auth/login` | `validate(loginSchema)` → `200 {data:{user}}`; optional `inviteToken` accepted |
| `GET` | `/auth/google?inviteToken=…` | 302 → Google; stores flow cookie containing `{t: flowToken, i: inviteToken}` |
| `GET` | `/auth/google/callback` | 302 → `/auth/success?exchangeToken=…` on success, `/auth/error?reason=…&inviteToken=…` on failure |
| `POST` | `/auth/oauth/session` | `{exchangeToken}` → `200 {data:{user}}`, sets session cookie |

Error envelopes: Zod failures → `{status:'fail', message:'Validation failed', errors:[{field,message}]}`; `AppError` → `{status:'fail'|'error', message}`.

---

## 4. Core algorithms (verbatim behaviour)

### 4.1 Token & expiry generation
```ts
const INVITE_TOKEN_BYTES = 32;
const INVITE_TTL_DAYS = 7;
token = randomBytes(INVITE_TOKEN_BYTES).toString('hex');
expiresAt = new Date(Date.now() + 7 days);
```

### 4.2 `createOrganization` (admin creates an org)
1. Reject duplicate org name (`400`).
2. Create `Organization { name, email: normalized consoleUserEmail, organizationType }`.
3. Create owner `Invite { email, organizationId, invitedBy: adminUserId, token, type:'email', status:'pending', role:'owner', category:'Veteran / Military Transition', expiresAt }`.
4. Send invite email (existing user ⇒ login link, otherwise signup link; label "7 days"). Failure is logged, not propagated.
5. Enrol **all admin users** as `owner` memberships of the new org (`insertMany`, `ordered:false`) — admins are automatically owners of every org.
6. Return `{ organization, invite }`.

### 4.3 `inviteUser` (generic console/participant invite)
1. Org must exist (`404`); email-type invite must include email (`400`).
2. Create `Invite` with `role`, `category`, `usageType`, and `maxUses` only when `usageType==='multi'`.
3. For `type==='email'` only: call `sendInviteEmail(...)` (fire-and-forget; errors swallowed inside the util).
4. Return `invite.toJSON()`.

### 4.4 `getInviteByToken` (public pre-flight check)
- `404` if no invite.
- `410` if revoked, expired (`expiresAt < now`), multi-use exhausted (`usedCount >= maxUses`), or org missing/disabled.
- Returns the invite plus `organizationName`. This is what the signup/reject pages call before showing details.

### 4.5 `acceptInvite` (the heart of the flow)
Checks in order:
1. Invite exists (`404`) and `status === 'pending'` (`400 "Invite is no longer valid"`).
2. Not expired (`410`), not exhausted (`410`).
3. If `type==='email'`, the authenticated user's email must equal `invite.email` (`403`).
4. No existing `{userId, organizationId}` membership (`400 "You are already a member"`).
5. Org exists and is active (`410`).
6. Create `OrganizationMembership { role: invite.role, category: invite.category, name, email from User }`.
7. `usedCount++`; set `status='accepted'` if `usageType==='single'` **or** `usedCount >= maxUses`. Multi-use invites below the limit **stay `pending`** with an incremented count.
8. If the invite save fails, delete the just-created membership (compensating rollback) and throw `500`.

Returns the membership. **Important:** multi-use invites that reach the limit flip to `accepted`, so subsequent attempts fail the `status !== 'pending'` check with `400`, while `getInviteByToken` would report `410 usage limit`.

### 4.6 Revoke / Reject
- `revokeInvite(orgId, inviteId)`: must be found **within that org**, must be `pending`; sets `status='revoked'`, `revokedAt=new Date()`. Used for link invalidation from the console UI.
- `rejectInvite(token)`: public; must be `pending`; sets `status='rejected'` (no change to `usedCount`). The recipient's "Decline" email link calls this.

### 4.7 Expiry sweeper (`backend/src/index.ts`)
At startup and every **5 minutes**:
1. `dropLegacyInviteTtlIndex()` — drops the old `expiresAt_1` TTL index if present (self-migration).
2. `expireStaleInvites()` — `updateMany({status:'pending', expiresAt:{$lt:now}}, {$set:{status:'expired'}})`.
3. Errors are logged and retried next run; never crashes the server.

Links stop working **immediately** at `expiresAt` because `getInviteByToken`/`acceptInvite` compare the date directly; the sweeper only makes the status visible/persistent for admin lists.

---

## 5. Flow A — New organisation, owner invitation (admin flow)

```
Admin UI (/admin/organisations or /admin/jobcorp)
  → useCreateOrganization({ name, consoleUserEmail, organizationType })
  → POST /api/organizations
  → createOrganization(): org + pending owner Invite + admin owner memberships
  → sendInviteEmail(to consoleUserEmail, …, 'owner', …)
        existing user?  → {FRONTEND}/login?inviteToken=T&email=…
        new user?       → {FRONTEND}/signup?inviteToken=T&email=…
        decline link    → {FRONTEND}/reject-invite?inviteToken=T&email=…
  → recipient opens link → auth form reads ?inviteToken (and ?email) from URL
  → POST /api/users/auth/signup { name, email, password, inviteToken }
        invite required → role from invite ('owner' → app role 'console')
        user created → OrganizationService.acceptInvite(T, userId)
              → membership role 'owner' (NOT console), category from invite
        if accept fails → user document deleted (rollback)
        session created → HttpOnly cookie set
  → 201 { user } → frontend navigates via getHomeRouteForRole(user.role) → /console/dashboard
```

Notes:
- The org owner of record is determined by `getOwnerInviteEmails()` — emails of invites with `role:'owner', status:'accepted'`. Those members get `isOrgOwner:true` in member lists and cannot be demoted.
- Admins are owner memberships too, but are filtered out of member lists and are not the "organisation owner" for demotion rules.
- If the invitee already has an account, the login link leads to `POST /auth/login` with the token; `acceptInvite` runs there and the app role is updated (`owner` → `console`).

---

## 6. Flow B — Console/owner invites (generic invite API)

### 6.1 UI path (console UI — always open links)
`InviteParticipantModal` steps: `type → generate → link`, plus a `manage` tab.

Payload built in `buildPayload()`:
```ts
// Participant
{ type: 'open', role: 'participant', category: selectedCategory,
  usageType: 'single' | 'multi', maxUses?: 2..25 }
// Console
{ type: 'open', role: 'console', usageType, maxUses? }
```
- Category picker shown only for participants; defaults to `'Veteran / Military Transition'`.
- Usage options: **single-use** (first acceptor consumes it), **multi-use bounded** (2–25 accepts), **multi-use unbounded** (`maxUses` omitted → open until expiry).
- Generated link: `${window.location.origin}/signup?inviteToken=${token}` (no `email` param; always `/signup`).
- "Manage existing invite links" lists all invites with role/status/usage chips, created/expiry/used counts, Copy and Revoke with inline animated confirmation.
- Client-side status derivation: a `pending` invite past `expiresAt` is displayed as **Expired** before the sweeper persists it.

The modal is mounted in `console/participants/components/participants-view.tsx` ("Invite People") and `console/dashboard/components/dashboard-view.tsx`. It is the **only** invite creation UI in the frontend. The schema supports `type:'email'`, but no UI constructs one.

### 6.2 API path (supports email invites)
`POST /api/organizations/:orgId/invites` with e.g.:
```json
{ "type": "email", "email": "user@example.com", "role": "participant",
  "category": "Adult Learner / Workforce Entry",
  "usageType": "single" }
```
Creates an email-restricted invite and sends the templated email. Email invites must be single-use (multi requires open). Access enforced by `requireOrgRole('owner','console')`; admins pass through because they are enrolled as owners.

### 6.3 Acceptance routes (all three lead to `acceptInvite`)
1. **Signup** (new user): `POST /api/users/auth/signup` — invite token required; auto-accept; user rollback on failure.
2. **Login** (existing user): `POST /api/users/auth/login` with `inviteToken` — after password verification, accept invite, then update app role when `inviteRole !== user.role && user.role !== 'admin'`. Because this is unconditional, an invite can also change a console user's app role to `participant` — replicate deliberately or tighten for your project.
3. **Google OAuth**: `GET /users/auth/google?inviteToken=T` → `startOAuthLogin` stores `inviteToken` in the `OAuthFlow` document and in the flow cookie as `JSON.stringify({t: flowToken, i: inviteToken})` (`parseOAuthFlowCookie` tolerates legacy plain tokens). The callback resolves/creates the user, accepts the invite, applies the same role mapping, creates an exchange token, and redirects to `/auth/success?exchangeToken=…`. On any failure the error redirect preserves the invite token: `/auth/error?reason=<reason>&inviteToken=T`, so "Retry with Google" keeps context.

After any path, the session cookie is set (`httpOnly`, `secure` in prod, `sameSite:'none'` in prod / `'lax'` in dev, maxAge = absolute session timeout) and the auth cache is seeded client-side; navigation uses `getHomeRouteForRole`.

---

## 7. Flow C — Participant invite + cohort placement (the "cohort invite" story)

```
1. Owner/console opens InviteParticipantModal → selects "Participant User"
2. Picks one of 7 REPORT_CATEGORIES + single/multi-use
   → POST /api/organizations/:orgId/invites
        { type:'open', role:'participant', category:'…', usageType, maxUses? }
3. Share the generated /signup?inviteToken=T link (no email is sent for open links)
4. Invitee signs up (or logs in with the token, if already registered)
   → User.role = 'participant'
   → OrganizationMembership { role:'participant', category:<chosen>, name, email }
   → invite.usedCount++ (single-use → status 'accepted')
5. Separately, an owner places the now-existing participant into a cohort:
   POST /api/cohorts/:orgId/:cohortId/participants
        body: { participantIds: [userId] }
   guards: validate → authenticate → requireOrgMembership → requireJobcorpAdmin
   (cohort.service.addParticipants: owner-only; 409 if all already present;
    creates CohortParticipant { cohortId, participantId, score:0 },
    recalculates cohort.participantCount, increments each membership.cohortsCount)
```

Alternative placement at creation time: `POST /api/cohorts` accepts `participantIds` and creates links in the same request (`cohort.service.ts:251-264`).

**Takeaway for your project:** treat "invite to organisation" and "assign to cohort/programme" as two independent operations. The invite carries the report `category`; the cohort link carries `score` and counts.

---

## 8. Flow D — Decline (reject) and revoke

**Recipient decline** (public, no session required):
```
Email "Decline this invitation" → /reject-invite?inviteToken=T&email=…
  → useInviteByToken(T) → GET /organizations/invites/T
       (shows org name, human role label "organization owner/advisor/participant", respond-by date)
  → useRejectInviteByToken → POST /organizations/invites/T/reject
       → status='rejected'; success screen ("cannot be undone")
  → "Keep my invitation — go to sign in" preserves both query params into /login
```
`410` from the detail lookup renders "Invitation No Longer Available" with the server message ("expired, been revoked, or already been used").

**Staff revoke** (owner/console only): manage-tab row → inline confirmation → `POST /:orgId/invites/:inviteId/revoke`. Only `pending` invites can be revoked; used/expired/rejected invites return `400`. Revoked links immediately fail `getInviteByToken` with `410`.

---

## 9. Lifecycle / state machine

```
                     ┌──────────────────────────────────────────────┐
create ──► pending ──┤ accept (single / multi at limit) → accepted   │
                     │ accept (multi below limit) → still pending    │
                     │ reject (public)            → rejected         │
                     │ revoke (owner/console)     → revoked          │
                     │ sweeper at expiresAt       → expired          │
                     └──────────────────────────────────────────────┘
```
- `rejected` / `revoked` / `expired` / exhausted are terminal. `revokeInvite` and `rejectInvite` both require `pending`.
- `expired` is persisted (no TTL delete), so invite history is auditable. Admin org lists derive `ownerStatus`: `accepted` when a non-admin owner membership exists; otherwise the latest owner invite's status, with `expired` derived for lapsed pending invites or when no owner invite survives.
- "Dead org" = no non-admin owner member + no live pending owner invite; hidden from the org switcher and repairable via the revive script.

---

## 10. Email & link construction

`sendInviteEmail(to, inviteToken, orgName, role, inviterName?, existingUser?, expiresInLabel?, frontendBaseUrl?)`:

```ts
const base = (frontendBaseUrl ?? env.FRONTEND_APP_URL).replace(/\/$/, '');
const accept  = existingUser
  ? `${base}/login?inviteToken=${T}&email=${encodeURIComponent(to)}`
  : `${base}/signup?inviteToken=${T}&email=${encodeURIComponent(to)}`;
const decline = `${base}/reject-invite?inviteToken=${T}&email=${encodeURIComponent(to)}`;
```
- Subject: `You're invited to join ${orgName}`. HTML: Outfit-styled letter card, role badge, "Accept Invitation" button, "Decline this invitation" link, expiry line ("This invitation will expire in 7 days"), optional test-env banner when the base URL contains `cas-demo`.
- **No SMTP configured ⇒ silent no-op** (unlike the password-reset email, which logs the code and reports `delivery`). Send errors are caught and logged, never surfaced to the caller.
- Email invites only. **Open links produce no email** — the console UI copies the link manually.

---

## 11. Expiry specifics & ops scripts

| Topic | Detail |
|---|---|
| Lifetime | **7 days** for both owner invites (`createOrganization`) and generic invites (`inviteUser`). The old 72-hour default was migrated by `extend-pending-invites.ts`. |
| Migration script | `backend/scripts/extend-pending-invites.ts` — extends every pending invite to at least `createdAt + 7 days`; idempotent; dry-run default, `--apply` writes, `EXTEND` confirm on prod. |
| Dead-org repair | `backend/scripts/revive-org-invite.ts` — mints a fresh **owner** email invite (+2 years, rolling) for a dead org *directly via `InviteModel`*, because `inviteUserSchema` cannot mint `owner`. Picks env/dead org/inviter (admin), reuses a live pending invite if one exists, resolves frontend host per environment (`cas.eleviqfoundation.org` / `cas-demo…` / `FRONTEND_APP_URL`), optional `--send-email`, dry-run default, `REVIVE` confirm on prod. |
| Accepted owner invites | `create-admin.ts` and `seed-sandbox.ts` create `status:'accepted'` owner invites to backfill ownership for admin/owner users. |
| Admin ownership | New admins are enrolled as `owner` in all existing orgs; `create-admin`/`seed-sandbox` align invites accordingly. |
| AI read tool | `getInvites` in `ai.utils.ts` can filter invites but never returns tokens. |

---

## 12. Error reference

| Situation | Status | Message |
|---|---|---|
| Invite token not found | 404 | `Invite not found` |
| Invite revoked/expired/exhausted/org inactive (detail) | 410 | `Invite has been revoked` / `Invite has expired` / `Invite has reached its usage limit` / `Organization is no longer active` |
| `acceptInvite` on non-pending invite | 400 | `Invite is no longer valid` |
| Email-type invite accepted by wrong email | 403 | `This invite is not for your email address` |
| Already a member | 400 | `You are already a member of this organization` |
| Revoke/reject a non-pending invite | 400 | `Only pending invites can be revoked` / `Invite is not yet pending` |
| Missing invite on signup | 400 | `Invite token is required` |
| Schema violations | 400 | `Validation failed` + field list |
| Membership creation/save failure | 500 | `Failed to accept invite. Please try again.` (with rollback) |

---

## 13. Gotchas / corrections to the supplied docs

1. **Invite TTL is 7 days in code**, not 72 hours. The `extend-pending-invites.ts` script migrated the old 72h invites; the email copy also says "7 days".
2. **No separate participant/cohort invite API** — cohorts only link existing participant IDs; there is no cohort invite token model or endpoint.
3. **`OrganizationMembership` has no `status` field** in the actual Mongoose model (only `role`, `category`, `name`, `email`, `cohortsCount`, `joinedAt`).
4. **`CohortParticipant` uses `participantId`**, not `userId`, and has no `joinedAt` (uses timestamps instead).
5. **`owner` invites cannot be created through `POST /:orgId/invites`** — the shared schema restricts `role` to `console|participant`. Owner invites come from org creation, `create-admin`, the seeder, or the revive script.
6. **Email-type participant invites are schema-valid but have no UI**; the console modal always generates open links, even for console invites.
7. **Invite email failures are swallowed** (`sendInviteEmail` catches internally); clients get `201` even if SMTP is down or unconfigured.
8. **Revoked/expired invites behave differently by endpoint**: detail endpoint returns `410`; `acceptInvite` returns `400` for non-pending status. Signup/login call `acceptInvite` directly, so they see `400` for revoked invites and `410` for expired ones.
9. **Signup does not pre-check invite email** before creating the user; `acceptInvite` enforces it afterwards and the user is rolled back on mismatch.
10. **Detail response shape**: `GET /organizations/invites/:token` returns `{ success, data: { invite: {…, organizationName} } }` — `organizationName` is nested in the invite object, not a sibling in `data` (the frontend models it as `InviteDetails extends Invite`).
11. Frontend-generated links omit `email` and always use `/signup`, so an existing user following a console-generated link lands on signup rather than login (email/password login still accepts the token if they navigate to `/login?inviteToken=…`).
12. Org-level authorisation for invite CRUD is `requireOrgRole('owner','console')`; admin users pass because they are seeded as owner members. Member removal is owner-only (plus jobcorp admin checks) and is **not** part of the invite flow.

---

## 14. Reusable blueprint for your new project

If you reimplement this elsewhere, the minimum coherent design is:

1. **One invite collection** with `token` (unique random), `type` (email/open), `role`, `category`, `status`, `usageType`, `maxUses`, `usedCount`, `revokedAt`, `expiresAt`, `invitedBy`, `organizationId`.
2. **One creation endpoint**, server-generated token, allowlist validation for role/type/usage, with one code path for owner invites created internally during org provisioning.
3. **Public pre-flight lookup by token** that blocks revoked/expired/exhausted/disabled-org links, plus a public **reject** endpoint and an authenticated **accept** endpoint that creates the membership and atomically increments usage.
4. **Pre-auth onboarding**: signup requires the token and derives initial role; login accepts it optionally and upgrades/sets role; OAuth carries the token through a short-lived signed/stateful flow cookie so retries preserve it.
5. **Persisted expiry** (no TTL delete), a startup + periodic sweeper, and derived display status for admin lists.
6. **Email transport decoupled** from invite creation; fail-open on email delivery, with explicit link-copy UI for open invites.
7. **Separate "group placement" endpoint** (cohort/programme) that operates on already-created memberships by user ID — never conflate it with the invite token flow.
8. **Role tokenization**: keep app-level role distinct from group/org-level role, and define the mapping (owner invite → group owner, app console) explicitly.
9. **UI states to support**: generate → copy link → manage list, single/multi/bounded usage, status chips (pending/accepted/rejected/revoked/expired/used-up), revoke confirmation, decline page with 410 handling.
10. **Ops tooling**: revive dead-org owner invites, extend expiry after policy changes, and backfill accepted invites for seeded/admin owners.
