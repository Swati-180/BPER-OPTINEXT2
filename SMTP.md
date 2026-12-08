# ElevIQ SMTP Client — Code Implementation Reference

> This document explains the **code-side SMTP implementation**: configuration, transporter construction, session behaviour, message submission, and error handling. It intentionally spends little space on where each email is used; call sites are summarized in Appendix A.

---

## 0. First correction: ElevIQ does not run an SMTP server

There is no SMTP server, listening mail socket, mailbox store, queue, or delivery worker in this repository.

ElevIQ contains an **SMTP client**:

- It uses **Nodemailer** (`nodemailer: ^9.0.3` in `backend/package.json`) to compose and submit email.
- Nodemailer connects to an **external SMTP host** configured through environment variables.
- That external host/provider performs the server-side SMTP handling and final delivery.
- The application never starts an SMTP listener and never receives inbound mail through this code.

The core implementation is concentrated in one file:

```text
backend/src/core/utils/email.utils.ts
```

That file contains:

1. One private transporter factory: `getTransporter()`.
2. Three exported helpers:
   - `sendInviteEmail(...)`
   - `sendPasswordResetOtpEmail(...)`
   - `sendSupportTicketEmail(...)`
3. A large amount of inline HTML template-literal markup.

The actual transport construction is small. Most of the file is message HTML.

---

## 1. Architecture at a glance

```text
Environment variables
  SMTP_HOST / SMTP_PORT / SMTP_USER / SMTP_PASS / SMTP_FROM
        │
        ▼
backend/src/config/env.ts
  Zod-parsed `env` object
        │
        ▼
getTransporter()
  in backend/src/core/utils/email.utils.ts
        │
        ├── empty SMTP_HOST → null
        │
        └── nodemailer.createTransport({
              host,
              port,
              secure: port === 465,
              auth: user && pass ? { user, pass } : undefined
            })
        │
        ▼
Nodemailer Transporter object, cached at module scope
        │
        ▼
transport.sendMail({ from, to, subject, html })
        │
        ▼
External SMTP server / provider
        │
        ▼
Recipient mailbox
```

There is no intermediate queue:

```text
application function → sendMail() → external SMTP server
```

---

## 2. Core source map

| File | SMTP responsibility |
|---|---|
| `backend/src/core/utils/email.utils.ts` | Transporter factory, three send helpers, inline HTML templates, send-error handling |
| `backend/src/config/env.ts` | Parses and supplies `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, and `SMTP_FROM` |
| `backend/package.json` | Declares `nodemailer` and `@types/nodemailer` |
| `backend/scripts/create-admin.ts` | Contains a separate, one-off Nodemailer transporter construction |
| `.github/workflows/deploy.yml` | Passes SMTP values from production secrets to the container |
| `.github/workflows/deploy-test.yml` | Passes SMTP values from test secrets to the container |

Everything else is a caller of those helpers.

---

## 3. Configuration resolution

SMTP variables are validated/normalized in `backend/src/config/env.ts:38-42`:

```ts
SMTP_HOST: z.string().default(''),
SMTP_PORT: z.coerce.number().default(587),
SMTP_USER: z.string().default(''),
SMTP_PASS: z.string().default(''),
SMTP_FROM: z.string().default('noreply@eleviq.app'),
```

### Behaviour

| Variable | Default | Code meaning |
|---|---:|---|
| `SMTP_HOST` | `""` | Remote SMTP hostname. Empty means the main helpers have no transporter. |
| `SMTP_PORT` | `587` | Remote SMTP port. Any numeric value coerced by Zod is passed through. |
| `SMTP_USER` | `""` | SMTP authentication username. |
| `SMTP_PASS` | `""` | SMTP authentication password. |
| `SMTP_FROM` | `noreply@eleviq.app` | Value supplied as `from` to every `sendMail()` call. |

Important consequences:

- None of the SMTP variables is required at startup.
- Invalid/missing SMTP configuration does **not** stop the backend from starting.
- `SMTP_PORT` is coerced to a number by the environment schema.
- The code does not validate that `SMTP_PORT` is one of the standard mail ports.
- `secure` is derived solely from numeric equality with `465`.

Example shape only:

```dotenv
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_USER=mail-user
SMTP_PASS=mail-password
SMTP_FROM=noreply@example.com
```

---

## 4. Transporter construction, line by line

The factory is `backend/src/core/utils/email.utils.ts:5-24`:

```ts
import nodemailer from 'nodemailer';
import { env } from '@config/env.js';
import { AppError } from '@core/errors/app-error.js';

let transporter: nodemailer.Transporter | null = null;

function getTransporter(): nodemailer.Transporter | null {
  if (transporter) return transporter;

  if (!env.SMTP_HOST) {
    return null;
  }

  transporter = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_PORT === 465,
    auth: env.SMTP_USER && env.SMTP_PASS
      ? { user: env.SMTP_USER, pass: env.SMTP_PASS }
      : undefined,
  });

  return transporter;
}
```

### 4.1 Module-level cache

```ts
let transporter: nodemailer.Transporter | null = null;
```

- This is module state, not a database/configuration object.
- It starts as `null` when the backend process loads the module.
- After the first successful `createTransport(...)`, the resulting Nodemailer `Transporter` object is stored here.
- Subsequent calls in the same process return that same object immediately:

```ts
if (transporter) return transporter;
```

- There is no exported reset, replacement, or injection function.
- Multiple containers/processes each have their own cached object.
- The cache does **not** update if environment variables somehow change after process startup; in normal operation they are read once during configuration parsing.

### 4.2 Disabled-SMTP branch

```ts
if (!env.SMTP_HOST) {
  return null;
}
```

- An empty or missing host returns `null`.
- The variable remains `null`; the function checks the host again on the next email attempt.
- Each helper interprets `null` differently:
  - Invite: silently return.
  - Password-reset OTP: log the OTP and return `'logged'`.
  - Support ticket: silently return.

### 4.3 Transport creation

```ts
transporter = nodemailer.createTransport({
  host: env.SMTP_HOST,
  port: env.SMTP_PORT,
  secure: env.SMTP_PORT === 465,
  auth: env.SMTP_USER && env.SMTP_PASS
    ? { user: env.SMTP_USER, pass: env.SMTP_PASS }
    : undefined,
});
```

Only four option groups are supplied:

1. `host`
2. `port`
3. `secure`
4. `auth`

Everything else uses Nodemailer defaults.

### 4.4 `secure` logic

```ts
secure: env.SMTP_PORT === 465
```

Meaning:

| Port | `secure` value | Transport behaviour |
|---:|---:|---|
| `465` | `true` | Implicit TLS from the start of the connection |
| `587` | `false` | Plain connection initially, with STARTTLS attempted if the server supports it |
| Any other port | `false` | Same non-implicit-TLS mode; actual upgrade depends on server/Nodemailer behaviour |

Code-side details:

- The comparison is numeric; the environment schema coerces `SMTP_PORT` to a number.
- Setting `secure: false` on port `587` does not necessarily mean the whole SMTP session remains unencrypted.
- Nodemailer can upgrade the connection with STARTTLS if the server advertises/supports it.
- The application does not set `requireTLS: true`, so on non-465 ports TLS upgrade is not forced by ElevIQ’s own options.
- Port `465` is therefore the only configuration where ElevIQ explicitly selects implicit TLS.

### 4.5 Authentication logic

```ts
auth: env.SMTP_USER && env.SMTP_PASS
  ? { user: env.SMTP_USER, pass: env.SMTP_PASS }
  : undefined
```

Behaviour:

| `SMTP_USER` | `SMTP_PASS` | Result |
|---|---|---|
| Set | Set | `{ user, pass }` is passed to Nodemailer |
| Empty/missing | Set | `auth: undefined` |
| Set | Empty/missing | `auth: undefined` |
| Empty/missing | Empty/missing | `auth: undefined` |

Important consequences:

- Authentication is all-or-nothing at the application-option level.
- Partial credentials do not produce a partially configured `auth` object.
- The code does not select an authentication mechanism such as PLAIN, LOGIN, or CRAM-MD5; Nodemailer and the server negotiate supported mechanisms.
- If the server requires authentication but the application passes `auth: undefined`, the server can reject the submission during `sendMail()`. That rejection is handled by each helper’s send-error branch.

### 4.6 Options ElevIQ does not set

The following are absent from `createTransport(...)`:

| Omitted option/area | Consequence |
|---|---|
| `pool` | No pooled SMTP transport is requested |
| `maxConnections`, `maxMessages`, rate limits | No application-level pool/rate configuration |
| `requireTLS` | STARTTLS is not forced for non-465 ports |
| `tls.rejectUnauthorized` | No custom certificate-verification policy |
| `tls.minVersion` | No custom minimum TLS version |
| `tls.servername` | No custom SNI override, including for IP-address hosts |
| `connectionTimeout` | No explicit application timeout |
| `greetingTimeout` | No explicit application timeout |
| `socketTimeout` | No explicit application timeout |
| `name` | No explicit SMTP client/EHLO hostname |
| `debug` / `logger` | No explicit Nodemailer debug logging |
| `service` | Provider shorthand is not used; the host is explicit |
| DKIM options | The app does not configure DKIM signing |
| `host` alternatives such as a socket path | Only TCP host/port configuration is used |

These omissions are part of the implementation: behavior for them is inherited from Nodemailer defaults and the remote server.

---

## 5. Cached transporter object vs. SMTP network connection

These are different layers:

| Layer | What ElevIQ caches/configures |
|---|---|
| JavaScript object | One `nodemailer.Transporter` instance at module scope in `email.utils.ts` |
| SMTP transport implementation | Nodemailer’s normal SMTP transport, because no `pool` option is supplied |
| Network session | Created for the sending operation and conducted with the external server |
| Message acceptance | Determined by the external SMTP server’s response during submission |

The important distinction:

> Caching the `Transporter` object does not mean ElevIQ maintains a permanently open, pooled SMTP socket.

Nodemailer distinguishes its regular SMTP transport from pooled SMTP transport. ElevIQ’s options select the regular path: a `Transporter` object is reused, but each `sendMail()` is submitted through Nodemailer’s SMTP machinery rather than through an application-managed pool of pre-established connections.

The code also never calls:

```ts
transporter.verify();
```

Therefore:

- Backend startup does not check SMTP reachability.
- Backend startup does not check SMTP credentials.
- Backend startup does not check whether the configured sender is accepted.
- The first real connectivity/authentication check is the first actual `sendMail()` attempt.

---

## 6. Abstract SMTP session during `sendMail()`

Nodemailer hides the protocol dialogue behind `sendMail()`. At the SMTP level, the operation corresponds approximately to:

```text
1. Open TCP connection to SMTP_HOST:SMTP_PORT
2. Read server greeting
3. Send EHLO/HELO and discover server extensions
4. If port is 465:
      use implicit TLS
   Else:
      attempt STARTTLS when supported by the server
5. Authenticate if auth credentials were configured
6. Issue MAIL FROM using the resolved sender/envelope
7. Issue RCPT TO for the recipient
8. Send message headers and body with DATA
9. Terminate DATA and wait for the server response
10. End/quit the SMTP session for that submission
```

This is the abstract lifecycle. Exact extension use, chunking, authentication mechanism, and reply handling are determined by Nodemailer and the remote server.

ElevIQ code does not manually construct SMTP commands. It never writes `EHLO`, `AUTH`, `MAIL FROM`, `RCPT TO`, or `DATA` itself; Nodemailer’s SMTP connection implementation does that.

---

## 7. Message submission shape

All three helpers in `email.utils.ts` submit the same four field groups:

```ts
await transport.sendMail({
  from: env.SMTP_FROM,
  to,
  subject,
  html,
});
```

| Field | Source in ElevIQ code |
|---|---|
| `from` | Always `env.SMTP_FROM`; defaults to `noreply@eleviq.app` |
| `to` | Function/helper argument |
| `subject` | Static string or template literal in the helper |
| `html` | Large inline HTML template literal built by the helper |

### What ElevIQ does not supply

The helpers do not explicitly supply:

- `text` — no application-built plain-text alternative
- `cc`
- `bcc`
- `replyTo`
- `sender`
- `envelope`
- `attachments`
- `headers`
- `messageId`
- `date`
- DKIM signing options
- priority/importance options

Nodemailer normalizes the supplied fields into a MIME message and uses its own defaults for unspecified parts.

### Envelope consequence

Because no custom `envelope` option is supplied, Nodemailer derives the submission envelope from the message addresses under its normal rules. ElevIQ’s code-level control point is the repeated `from: env.SMTP_FROM` value.

---

## 8. Helper implementations and error branches

The send helpers share the transporter, but their failure contracts differ.

### 8.1 Branch matrix

| Situation | `sendInviteEmail` | `sendPasswordResetOtpEmail` | `sendSupportTicketEmail` |
|---|---|---|---|
| `getTransporter()` returns `null` | Return silently | Log OTP; return `'logged'` | Return silently |
| `sendMail()` succeeds | Resolve normally | Return `'sent'` | Resolve normally |
| `sendMail()` throws/rejects | Log error; resolve normally | Log error; throw `AppError(502)` | Log error; resolve normally |
| Return type | `Promise<void>` | `Promise<'sent' \| 'logged'>` | `Promise<void>` |

### 8.2 `sendInviteEmail`

Relevant locations:

- Signature and URL construction: `email.utils.ts:26-45`
- HTML construction: approximately `email.utils.ts:47-279`
- Submission and catch: `email.utils.ts:281-290`

Core sending tail:

```ts
try {
  await transport.sendMail({
    from: env.SMTP_FROM,
    to,
    subject: `You're invited to join ${orgName}`,
    html,
  });
} catch (err) {
  console.error('Failed to send invite email:', err);
}
```

Code behaviour:

- If no transporter exists, it returns before building the message.
- If `sendMail()` fails, the error is logged and swallowed.
- Callers therefore do not receive an SMTP failure through this helper’s normal resolved path.
- Transporter creation and HTML construction happen before this `try`; errors there are not caught by this specific block.

### 8.3 `sendPasswordResetOtpEmail`

Relevant locations:

- Signature and no-transporter branch: `email.utils.ts:293-303`
- HTML construction: approximately `email.utils.ts:305-450`
- Submission and catch: `email.utils.ts:452-467`

Core sending tail:

```ts
try {
  await transport.sendMail({
    from: env.SMTP_FROM,
    to,
    subject: 'Your Eleviq password reset code',
    html,
  });

  return 'sent';
} catch (err) {
  console.error('Failed to send password reset email:', err);
  throw new AppError(
    "We couldn't send the reset code email. Please try again in a few minutes.",
    502
  );
}
```

No-transporter branch:

```ts
if (!transport) {
  console.log(`[PASSWORD_RESET_OTP] SMTP not configured — code for ${to}: ${otp}`);
  return 'logged';
}
```

Code behaviour:

- This is the only helper that translates an SMTP send failure into an operational HTTP-style error.
- Success is represented explicitly as `'sent'`.
- Unconfigured SMTP is represented as `'logged'`, with the raw OTP printed to the server console.
- The helper returns `'sent' | 'logged'`; a separate `'skipped'` outcome is produced by its caller when no matching user exists. That caller-side distinction is covered in Appendix A.

### 8.4 `sendSupportTicketEmail`

Relevant locations:

- Parameter interface begins at `email.utils.ts:470`
- HTML construction: approximately `email.utils.ts:489-716`
- Submission and catch: `email.utils.ts:718-727`

Core sending tail:

```ts
try {
  await transport.sendMail({
    from: env.SMTP_FROM,
    to,
    subject: `Support Ticket ${ticket.ticketNumber}: ${ticket.subject}`,
    html,
  });
} catch (err) {
  console.error('Failed to send support ticket email:', err);
}
```

Code behaviour:

- If no transporter exists, it returns silently.
- If `sendMail()` fails, it logs and resolves normally.
- The helper has no return value indicating delivery success or failure.

### 8.5 Where errors are **not** caught by the send `try` blocks

In all three helpers, the following happen before their respective `sendMail()` `try` blocks:

1. `getTransporter()` is called.
2. The null-transporter branch is evaluated.
3. URLs, dates, labels, and HTML strings are constructed.

Therefore:

- A synchronous throw while creating the transporter is outside the helper’s `sendMail()` catch.
- A synchronous throw while constructing the HTML or URL is outside that catch.
- The catch blocks specifically handle failures from the awaited `transport.sendMail(...)` operation.

That distinction matters when reasoning about whether a mail failure is swallowed, converted, or propagated.

---

## 9. HTML construction in code

### 9.1 Inline template literals

Each helper builds a complete HTML document as a template literal inside TypeScript.

There is:

- no `.html` template file;
- no Handlebars/EJS/Pug/MJML template;
- no shared email layout component;
- no plain-text template;
- no separate rendering module.

Consequences:

- Styling is embedded CSS in `<style>` plus inline styles on table elements.
- The three messages duplicate much of the same document/card/button CSS.
- Changing the email layout requires editing `email.utils.ts`.

### 9.2 Dynamic interpolation

Dynamic values are inserted directly into template literals. Examples of code-level patterns:

- organisation name in invite subject/body;
- expiry label in invite copy;
- recipient address in invite footer;
- OTP digits in the password-reset box;
- ticket number, subject, sender details, and problem text in support notifications.

Observations:

- Query-string email values in invite URLs use `encodeURIComponent(to)`.
- The helper does not define or use an HTML-escaping function for interpolated body values.
- Dates are formatted with `toLocaleDateString(...)`.
- The invite role label is produced by capitalizing the first character:
  ```ts
  role.charAt(0).toUpperCase() + role.slice(1)
  ```

### 9.3 Invite URL construction

The invite helper constructs frontend URLs before sending:

```ts
const base = (frontendBaseUrl ?? env.FRONTEND_APP_URL).replace(/\/$/, '');

let inviteUrl = `${base}/signup?inviteToken=${inviteToken}&email=${encodeURIComponent(to)}`;
if (existingUser) {
  inviteUrl = `${base}/login?inviteToken=${inviteToken}&email=${encodeURIComponent(to)}`;
}

const rejectUrl =
  `${base}/reject-invite?inviteToken=${inviteToken}&email=${encodeURIComponent(to)}`;
```

Code behaviour:

- `frontendBaseUrl` overrides `env.FRONTEND_APP_URL` when supplied.
- Exactly one trailing slash is removed by `/\/$/` if present at the end.
- Existing users receive a `/login` URL; others receive `/signup`.
- The decline URL always uses `/reject-invite`.
- A specific test banner is added when the resulting base string contains `cas-demo` case-insensitively.

### 9.4 HTML-only submission

The application supplies only `html` to `sendMail()`:

```ts
await transport.sendMail({
  from: env.SMTP_FROM,
  to,
  subject,
  html,
});
```

There is no application-built `text` field. Any text alternative or additional MIME structure is entirely a consequence of Nodemailer’s message composition defaults, not explicit ElevIQ code.

---

## 10. Separate transporter in `create-admin.ts`

The admin-creation script does not reuse `email.utils.ts`. It duplicates the transport construction inside `sendCredentialsEmail`.

Relevant locations:

- No-host early return: `backend/scripts/create-admin.ts:207-211`
- Transporter creation and send: `backend/scripts/create-admin.ts:394-414`

Code pattern:

```ts
const nodemailer = await import('nodemailer');
const transporter = nodemailer.default.createTransport({
  host: env.SMTP_HOST,
  port: env.SMTP_PORT,
  secure: env.SMTP_PORT === 465,
  auth: env.SMTP_USER && env.SMTP_PASS
    ? { user: env.SMTP_USER, pass: env.SMTP_PASS }
    : undefined,
});

await transporter.sendMail({
  from: env.SMTP_FROM,
  to: credentials.email,
  subject: `Your Eleviq ${roleLabel} credentials`,
  html,
});
```

Differences from `email.utils.ts`:

| Aspect | `email.utils.ts` | `create-admin.ts` |
|---|---|---|
| Transporter scope | Module-level cached object | Local variable created for that send operation |
| Import style | Static top-level import | Dynamic `await import('nodemailer')` inside the function |
| No-host check | Inside `getTransporter()` | Explicit check at start of `sendCredentialsEmail()` |
| Creation location relative to `try` | Factory runs before helper’s send `try` | Dynamic import, creation, and send are inside `try` |
| Send failure | Depends on helper | Logged; script continues |
| Reuse | Same transporter object reused by backend process | Fresh transporter construction for the script send |

The script also prints an explicit console message when SMTP is not configured:

```text
⚠️  SMTP not configured - skipping email
```

---

## 11. What the SMTP code does not do

The following behaviours are absent from the application code:

| Absent behaviour | Evidence in code |
|---|---|
| SMTP server/listener | No SMTP server package or listening socket is implemented |
| Startup SMTP verification | No `transporter.verify()` call |
| Connection pooling configuration | No `pool: true` or pool limits |
| Explicit transporter shutdown | No application `transporter.close()` lifecycle |
| Retry/backoff | Helpers either log/swallow or throw once |
| Queue/outbox | `sendMail()` is called directly |
| Bounce handling | No DSN/bounce processing |
| Delivery-status tracking | Helpers do not persist a mail-delivery result |
| DKIM signing configuration | No DKIM options are passed |
| Custom TLS policy | No `tls` object is passed |
| Forced STARTTLS | No `requireTLS` option |
| Plain-text alternatives | No `text` field is supplied |
| Attachments | No `attachments` field is supplied |
| Mail transport injection | Helpers construct/use the concrete module-level transporter |
| Dedicated email tests | No backend test file exercises `email.utils.ts` or the SMTP helpers |

---

## 12. Troubleshooting from the code branches

| Symptom | Code-level cause to check |
|---|---|
| Backend starts but no email is attempted | `SMTP_HOST` is empty, so `getTransporter()` returns `null` |
| Invite API succeeds but recipient receives nothing | Invite send failures are logged and swallowed; check for `Failed to send invite email` |
| Support notification missing but ticket exists | Support send failures are logged and swallowed; check for `Failed to send support ticket email` |
| Password-reset returns `502` | The OTP helper’s `sendMail()` failed and was converted to `AppError(502)` |
| Password-reset response says the code was logged | SMTP host was empty and the OTP helper took its `'logged'` branch |
| Server rejects submission as unauthenticated | `SMTP_USER` or `SMTP_PASS` is empty, causing `auth: undefined` |
| TLS handshake fails on port `465` | `secure` becomes `true`; server may not be an implicit-TLS endpoint |
| TLS/security negotiation is weaker than expected on `587` | `secure` is `false` and `requireTLS` is not set; upgrade depends on server support |
| Configuration looks correct but first send fails | There is no startup `verify()`; connectivity/auth are first tested by `sendMail()` |
| Changing env appears to have no effect on transporter | The transporter is cached at module scope after first creation in that process |
| Admin script sends no credentials email | It explicitly returns when `SMTP_HOST` is empty |
| Sender rejected by provider | Check `SMTP_FROM` authorisation with the provider/DNS; app code passes exactly this value as `from` |

Useful log strings:

```text
Failed to send invite email:
Failed to send password reset email:
Failed to send support ticket email:
[PASSWORD_RESET_OTP] SMTP not configured — code for ...:
⚠️  SMTP not configured - skipping email
```

---

## 13. Minimal reusable code pattern

The current ElevIQ pattern, reduced to its transport core, is:

```ts
import nodemailer from 'nodemailer';

let transporter: nodemailer.Transporter | null = null;

function getTransporter(): nodemailer.Transporter | null {
  if (transporter) return transporter;
  if (!env.SMTP_HOST) return null;

  transporter = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_PORT === 465,
    auth: env.SMTP_USER && env.SMTP_PASS
      ? { user: env.SMTP_USER, pass: env.SMTP_PASS }
      : undefined,
  });

  return transporter;
}

async function sendEmail(to: string, subject: string, html: string) {
  const transport = getTransporter();
  if (!transport) return;

  await transport.sendMail({
    from: env.SMTP_FROM,
    to,
    subject,
    html,
  });
}
```

If adapting this elsewhere, decide explicitly whether to add:

- startup `verify()`;
- `requireTLS` on submission ports;
- explicit TLS settings;
- connection pooling;
- timeouts;
- retries/queueing;
- a plain-text alternative;
- HTML escaping for interpolated values;
- return values/errors consistent across all email types;
- one shared transporter factory for scripts and application code;
- mockable transport injection and tests.

Those are hardening choices, not current ElevIQ behaviour.

---

## Appendix A. Brief usage map

This appendix is intentionally short because the implementation is documented above.

| Exported helper | Defined in | Immediate caller(s) | SMTP-unconfigured result |
|---|---|---|---|
| `sendInviteEmail` | `backend/src/core/utils/email.utils.ts` | `OrganizationService.createOrganization`, `OrganizationService.inviteUser`, `backend/scripts/revive-org-invite.ts` | Silent no-op |
| `sendPasswordResetOtpEmail` | `backend/src/core/utils/email.utils.ts` | `UserService.requestPasswordResetOtp` | Logs OTP; returns `'logged'` |
| `sendSupportTicketEmail` | `backend/src/core/utils/email.utils.ts` | `SupportTicketService.submitTicket`, once per admin user | Silent no-op |
| Local credentials send | `backend/scripts/create-admin.ts` | `create-admin.ts` main flow | Logs skip message and returns |

---

## Appendix B. Deployment configuration note

The SMTP values are not baked into source code. They are supplied through the environment.

Relevant deployment wiring:

- `backend/src/config/env.ts` defines defaults and parsing.
- `.github/workflows/deploy.yml` passes production SMTP secrets.
- `.github/workflows/deploy-test.yml` passes test SMTP secrets.

If SMTP is deployed incorrectly, the code-level failure mode depends on the helper:

- invite/support: usually silent from the API caller’s perspective, with a server log;
- password reset: explicit `502` or `'logged'` outcome;
- admin script: console skip/failure message only.

---

## Appendix C. Source index

| Topic | Source |
|---|---|
| Environment defaults | `backend/src/config/env.ts:38-42` |
| Transporter cache/factory | `backend/src/core/utils/email.utils.ts:5-24` |
| Invite helper | `backend/src/core/utils/email.utils.ts:26-291` |
| Password-reset helper | `backend/src/core/utils/email.utils.ts:293-468` |
| Support-ticket helper | `backend/src/core/utils/email.utils.ts:470-728` |
| Script transporter | `backend/scripts/create-admin.ts:207-211`, `394-414` |
| Nodemailer version | `backend/package.json:48` |
