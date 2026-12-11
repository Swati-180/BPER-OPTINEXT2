/**
 * BPER Email Service — Gmail SMTP via Nodemailer
 *
 * How it works:
 *   Your server opens an encrypted connection to Gmail's mail server,
 *   authenticates with an App Password, and sends the email as HTML.
 *   Gmail then delivers it to the recipient's inbox from your Gmail address.
 *
 * One-time Gmail setup (3 min):
 *   1. Go to myaccount.google.com → Security → 2-Step Verification → turn ON
 *   2. Go to myaccount.google.com/apppasswords
 *   3. Create a new App Password → Name it "BPER Server" → copy the 16-char key
 *   4. In server/.env set:
 *        SMTP_HOST=smtp.gmail.com
 *        SMTP_USER=your_gmail@gmail.com
 *        SMTP_PASS=xxxx xxxx xxxx xxxx   (the 16-char key, spaces OK)
 */

const nodemailer = require('nodemailer');
const { normalizeExpiryDays } = require('./inviteExpiry');

const FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:3001';

// ─── Transporter (created once, reused or refreshed if config changes) ─────────

let _transporter = null;
let _transporterSignature = null;

function stripWrappingQuotes(value) {
  const s = String(value || '').trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1).trim();
  }
  return s;
}

function getEmailCredentials() {
  const host = stripWrappingQuotes(process.env.SMTP_HOST) || 'smtp.gmail.com';
  const port = parseInt(stripWrappingQuotes(process.env.SMTP_PORT) || '587', 10);
  const secure = port === 465;
  const user = stripWrappingQuotes(process.env.SMTP_USER);
  const pass = stripWrappingQuotes(process.env.SMTP_PASS || '').replace(/\s/g, '');
  const rawFrom = stripWrappingQuotes(process.env.SMTP_FROM);
  const from = rawFrom || (user ? `"OptiNXT Platform" <${user}>` : '"OptiNXT Platform" <no-reply@bper.local>');

  return { host, port, secure, user, pass, from };
}

function getTransporter() {
  const { host, port, secure, user, pass } = getEmailCredentials();

  if (!user || !pass) {
    console.warn('[Email] SMTP user or password not set — email delivery will be skipped.');
    return null;
  }

  const signature = `${host}|${port}|${secure}|${user}|${pass.length}`;
  if (!_transporter || _transporterSignature !== signature) {
    _transporter = nodemailer.createTransport({
      host,
      port,
      secure,
      auth: { user, pass },
    });
    _transporterSignature = signature;
  }
  return _transporter;
}

function isEmailConfigured() {
  const { user, pass } = getEmailCredentials();
  return Boolean(user && pass);
}

// ─── Core send ────────────────────────────────────────────────────────────────

async function sendEmail({ to, subject, html }) {
  const transporter = getTransporter();
  if (!transporter) return;

  const { from } = getEmailCredentials();

  try {
    const info = await transporter.sendMail({
      from,
      to,
      subject,
      html,
    });
    console.log(`[Email] Sent: "${subject}" → ${to} (id: ${info.messageId})`);
  } catch (err) {
    // Log but don't crash the server — email is best-effort
    console.error(`[Email] Failed to send "${subject}" to ${to}:`, err.message);
    throw err;
  }
}

// ─── Shared template helpers ──────────────────────────────────────────────────

function statusColors(status) {
  if (status === 'Approved')          return { text: '#16a34a', bg: '#f0fdf4', border: '#bbf7d0' };
  if (status === 'Changes Requested') return { text: '#d97706', bg: '#fffbeb', border: '#fde68a' };
  return                                     { text: '#2563eb', bg: '#eff6ff', border: '#bfdbfe' };
}

function baseTemplate(content) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#EAF2FB;font-family:'Inter',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#EAF2FB;padding:36px 16px;">
<tr><td align="center">
  <img src="${FRONTEND_URL}/optinext-logo.png" alt="OptiNXT" height="56" style="display:block;height:56px;width:auto;margin:0 auto 10px auto;">
  <p style="margin:0 auto 16px;text-align:center;color:#102846;font-size:13px;font-weight:700;">AI-Driven Workforce Intelligence and Optimization</p>
<table width="600" cellpadding="0" cellspacing="0" style="background:#fff;border:1px solid #D9E4F2;border-radius:14px;overflow:hidden;box-shadow:0 4px 24px rgba(16,42,80,0.08);">
  <tr><td style="background:linear-gradient(135deg,#102846 0%,#165BAA 100%);padding:28px 36px;">
    <p style="margin:0;color:#93c5fd;font-size:11px;font-weight:700;letter-spacing:0.18em;text-transform:uppercase;">OptiNXT</p>
    <p style="margin:8px 0 0;color:#fff;font-size:22px;font-weight:800;">OptiNXT Platform</p>
  </td></tr>
  <tr><td style="padding:36px;">${content}</td></tr>
  <tr><td style="background:#f8fafc;border-top:1px solid #e2e8f0;padding:18px 36px;text-align:center;">
    <p style="margin:0;font-size:11px;color:#94a3b8;">Automated notification — please do not reply &middot; &copy; ${new Date().getFullYear()} OptiNXT</p>
  </td></tr>
</table></td></tr></table></body></html>`;
}

function refBox(id, bg = '#eff6ff', color = '#1e3a8a') {
  return `<div style="background:${bg};border-radius:8px;padding:14px 18px;margin:20px 0;">
    <p style="margin:0 0 3px;font-size:10px;font-weight:700;color:${color};text-transform:uppercase;letter-spacing:0.12em;">Reference ID</p>
    <p style="margin:0;font-size:19px;font-weight:800;color:${color};font-family:monospace;">${id}</p>
  </div>`;
}

function cta(href, label) {
  return `<a href="${href}" style="display:inline-block;background:#165BAA;color:#fff;text-decoration:none;font-size:14px;font-weight:700;padding:13px 30px;border-radius:9px;margin-top:8px;">${label} →</a>`;
}

// ─── Email templates ──────────────────────────────────────────────────────────

/**
 * Sent to employee right after they submit a WDT form.
 */
async function sendSubmissionConfirmationEmail(employee, referenceId) {
  if (!employee?.email) return;
  await sendEmail({
    to: employee.email,
    subject: `[OptiNXT] Submission Confirmed — ${referenceId}`,
    html: baseTemplate(`
      <p style="margin:0 0 4px;font-size:11px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:0.12em;">Form Submitted</p>
      <h2 style="margin:0 0 16px;font-size:24px;font-weight:800;color:#102846;">Submission Confirmed ✓</h2>
      <p style="font-size:15px;color:#374151;line-height:1.65;">Hi <strong>${employee.name || 'there'}</strong>,<br><br>
        Your OptiNXT Work Detail Template has been submitted successfully and is now <strong>pending manager review</strong>.</p>
      ${refBox(referenceId)}
      <p style="font-size:14px;color:#4b5563;line-height:1.65;margin-bottom:24px;">You will receive another email once your manager reviews your submission.</p>
      ${cta(`${FRONTEND_URL}/employee/status`, 'View Form Status')}
    `),
  });
}

/**
 * Sent to employee when manager approves or requests changes.
 */
async function sendReviewNotificationEmail(employee, referenceId, status, comment, managerName) {
  if (!employee?.email) return;
  const { text: col, bg, border } = statusColors(status);
  const isChanges = status === 'Changes Requested';
  const label = status === 'Approved' ? 'Approved ✓' : isChanges ? 'Changes Requested ✎' : status;

  await sendEmail({
    to: employee.email,
    subject: `[OptiNXT] ${label} — ${referenceId}`,
    html: baseTemplate(`
      <p style="margin:0 0 4px;font-size:11px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:0.12em;">Manager Review</p>
      <h2 style="margin:0 0 16px;font-size:24px;font-weight:800;color:#102846;">Your Form Has Been Reviewed</h2>
      <p style="font-size:15px;color:#374151;line-height:1.65;">Hi <strong>${employee.name || 'there'}</strong>,<br><br>
        ${isChanges
          ? `<strong>${managerName || 'Your manager'}</strong> has reviewed your form and requested some changes.`
          : `Your form has been <strong>approved</strong> by ${managerName || 'your manager'}.`
        }</p>
      <div style="background:${bg};border:1px solid ${border};border-radius:9px;padding:16px 20px;margin:18px 0;">
        <p style="margin:0 0 2px;font-size:10px;font-weight:700;color:${col};text-transform:uppercase;letter-spacing:0.12em;">Status</p>
        <p style="margin:0;font-size:17px;font-weight:800;color:${col};">${label}</p>
        <p style="margin:6px 0 0;font-size:12px;color:#64748b;font-family:monospace;">Ref: ${referenceId}</p>
      </div>
      ${comment ? `
      <div style="background:#f8fafc;border-left:3px solid ${col};border-radius:4px;padding:14px 18px;margin:0 0 18px;">
        <p style="margin:0 0 4px;font-size:10px;font-weight:700;color:#64748b;text-transform:uppercase;">Comment — ${managerName || 'Manager'}</p>
        <p style="margin:0;font-size:14px;color:#374151;line-height:1.6;">${comment.replace(/\n/g, '<br>')}</p>
      </div>` : ''}
      <p style="font-size:14px;color:#4b5563;margin-bottom:24px;">
        ${isChanges ? 'Please log in, make the changes, and resubmit your form.' : 'Your submission is complete. No further action is needed.'}
      </p>
      ${cta(`${FRONTEND_URL}/employee/status`, isChanges ? 'Update My Submission' : 'View Submission')}
    `),
  });
}

/**
 * Sent when employee resubmits after changes were requested.
 */
async function sendResubmissionEmail(employee, referenceId) {
  if (!employee?.email) return;
  await sendEmail({
    to: employee.email,
    subject: `[OptiNXT] Resubmission Received — ${referenceId}`,
    html: baseTemplate(`
      <p style="margin:0 0 4px;font-size:11px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:0.12em;">Resubmission</p>
      <h2 style="margin:0 0 16px;font-size:24px;font-weight:800;color:#102846;">Form Resubmitted</h2>
      <p style="font-size:15px;color:#374151;line-height:1.65;">Hi <strong>${employee.name || 'there'}</strong>,<br><br>
        Your updated OptiNXT submission has been sent back for manager review.</p>
      ${refBox(referenceId, '#f0fdf4', '#166534')}
      <p style="font-size:14px;color:#4b5563;margin-bottom:24px;">You will be notified once your manager completes the review.</p>
      ${cta(`${FRONTEND_URL}/employee/status`, 'View Form Status')}
    `),
  });
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Sent when an administrator invites or creates an onboarding/activation link for a user.
 * Never includes any plain-text password — only a secure, expiring, single-use activation link.
 */
async function sendInviteEmail(invite) {
  if (!invite?.email) return { sent: false, reason: 'Invite email is missing' };
  if (!isEmailConfigured()) return { sent: false, reason: 'Email service not configured' };

  try {
    const transporter = getTransporter();
    if (!transporter) return { sent: false, reason: 'SMTP Transporter unavailable' };

    const { from } = getEmailCredentials();
    const expiryDays = normalizeExpiryDays(invite.expiryDays);
    const isProjectAdminInvite = String(invite.role || '').toLowerCase() === 'project_admin';
    const isCompanyAdminInvite = String(invite.role || '').toLowerCase() === 'company_admin';
    const roleLabel = isProjectAdminInvite
      ? 'Project Administrator'
      : isCompanyAdminInvite
        ? 'Company Administrator'
        : String(invite.role || '').toLowerCase() === 'super_manager'
          ? 'Super Manager'
          : String(invite.role || '').toLowerCase() === 'manager'
            ? 'Operations Manager'
          : 'Employee';

    const companyName = invite.companyName ? escapeHtml(invite.companyName) : '';
    const projectNames = Array.isArray(invite.projectNames)
      ? invite.projectNames.map(n => escapeHtml(n)).filter(Boolean)
      : [];

    const scopeHtml = (companyName || projectNames.length > 0)
      ? `<div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:14px 18px;margin:18px 0;">
          <p style="margin:0 0 6px;font-size:11px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:0.1em;">Assigned Access Scope</p>
          ${companyName ? `<p style="margin:0 0 4px;font-size:13px;color:#1e293b;"><strong>Company:</strong> ${companyName}</p>` : ''}
          <p style="margin:0 0 4px;font-size:13px;color:#1e293b;"><strong>Role:</strong> ${roleLabel}</p>
          ${projectNames.length > 0 ? `<p style="margin:4px 0 0;font-size:13px;color:#1e293b;"><strong>Assigned Project(s):</strong> ${projectNames.join(', ')}</p>` : ''}
        </div>`
      : '';

    const subject = isProjectAdminInvite
      ? `[OptiNXT] Activate Your Project Admin Account${invite.companyName ? ` — ${invite.companyName}` : ''}`
      : 'You are invited to join OptiNXT Platform';

    const eybrowText = isProjectAdminInvite
      ? 'Project Admin Account Activation'
      : 'User Onboarding';

    const headlineText = isProjectAdminInvite
      ? 'Activate Your OptiNXT Account'
      : 'Welcome to OptiNXT Platform';

    const ctaLabel = isProjectAdminInvite ? 'Set Password & Activate Account' : 'Complete Registration';

    const info = await transporter.sendMail({
      from,
      to: invite.email,
      subject,
      html: baseTemplate(`
        <p style="margin:0 0 4px;font-size:11px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:0.12em;">${eybrowText}</p>
        <h2 style="margin:0 0 16px;font-size:24px;font-weight:800;color:#102846;">${headlineText}</h2>
        <p style="font-size:15px;color:#374151;line-height:1.65;">Hi <strong>${escapeHtml(invite.name || 'there')}</strong>,<br><br>
          ${isProjectAdminInvite
            ? 'Your OptiNXT Project Administrator account has been provisioned by the Platform Super Admin.'
            : "You've been invited to register on the OptiNXT Platform by your administrator."}</p>
        ${scopeHtml}
        <p style="font-size:14px;color:#4b5563;line-height:1.65;margin-bottom:24px;">
          Click the button below to set your own password and activate your account. This link is <strong>single-use</strong> and expires in <strong>${expiryDays} day${expiryDays === 1 ? '' : 's'}</strong>.
        </p>
        ${cta(invite.inviteLink, ctaLabel)}
        <p style="font-size:12px;color:#94a3b8;margin-top:24px;">Or copy this link: <a href="${invite.inviteLink}" style="color:#165BAA;">${invite.inviteLink}</a></p>
        <p style="font-size:12px;color:#94a3b8;margin-top:12px;">For security, no password is ever sent in this email. If you did not expect this invitation, please disregard it.</p>
      `),
    });

    // Check messageId from SMTP provider to confirm message was accepted
    if (info && (info.messageId || info.accepted?.length > 0)) {
      return { sent: true, messageId: info.messageId, response: info.response };
    } else {
      return { sent: false, reason: 'SMTP server did not accept message delivery' };
    }
  } catch (err) {
    return { sent: false, reason: err.message };
  }
}

/**
 * Sent when a new user requests an email ownership verification code
 */
async function sendVerificationCodeEmail({ email, name, code }) {
  if (!email) return { sent: false, reason: 'Email is required' };
  if (!isEmailConfigured()) return { sent: false, reason: 'Email service not configured' };

  try {
    const transporter = getTransporter();
    if (!transporter) return { sent: false, reason: 'SMTP Transporter unavailable' };

    const { from } = getEmailCredentials();
    const info = await transporter.sendMail({
      from: from.includes('<') ? from.replace(/<.*>/, `<${getEmailCredentials().user}>`) : `"OptiNXT Security" <${getEmailCredentials().user}>`,
      to: email,
      subject: `[OptiNXT] Verification Code: ${code}`,
      html: baseTemplate(`
        <p style="margin:0 0 4px;font-size:11px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:0.12em;">Security Verification</p>
        <h2 style="margin:0 0 16px;font-size:24px;font-weight:800;color:#102846;">Verify Your Email Address</h2>
        <p style="font-size:15px;color:#374151;line-height:1.65;">Hi <strong>${name || 'there'}</strong>,<br><br>
          Please enter the following 6-digit verification code to confirm ownership of your email address and complete your OptiNXT account activation:</p>
        <div style="background:#eff6ff;border:2px dashed #93c5fd;border-radius:12px;padding:18px;text-align:center;margin:24px 0;">
          <p style="margin:0;font-size:32px;font-weight:900;letter-spacing:0.25em;color:#1e40af;font-family:monospace;">${code}</p>
        </div>
        <p style="font-size:13px;color:#64748b;line-height:1.6;">This code is valid for <strong>15 minutes</strong>. If you did not initiate this activation, please contact your company administrator immediately.</p>
      `),
    });

    return { sent: true, messageId: info.messageId };
  } catch (err) {
    return { sent: false, reason: err.message };
  }
}

/**
 * Onboarding process-list review notification. Used for the admin -> Super
 * Manager submission, the Super Manager's send-back, and final approval.
 * Email is best-effort: failures never block the workflow action.
 */
async function sendOnboardingReviewEmail({
  to,
  recipientName = '',
  projectName = '',
  action,
  actorName = '',
  note = ''
}) {
  if (!to) return { sent: false, reason: 'no_recipient' };
  if (!isEmailConfigured()) return { sent: false, reason: 'smtp_not_configured' };

  const templates = {
    review_requested: {
      label: 'Process list ready for review',
      intro: 'has selected the project processes and requests your review.',
      cta: 'Review the process list'
    },
    changes_requested: {
      label: 'Changes requested on the process list',
      intro: 'reviewed your process list and requested changes.',
      cta: 'Update the process list'
    },
    changes_made: {
      label: 'Changes made to the process list',
      intro: 'reviewed your process list and made changes to it.',
      cta: 'Review the changes'
    },
    sm_approved: {
      label: 'Process list approved by Super Manager',
      intro: 'approved the process list for this project. It is ready for your final approval.',
      cta: 'Review and approve'
    },
    approved: {
      label: 'Process list approved',
      intro: 'approved the process list for this project.',
      cta: 'View the project'
    }
  };
  const template = templates[action] || templates.review_requested;
  const colors = statusColors((action === 'approved' || action === 'sm_approved') ? 'Approved' : ((action === 'changes_requested' || action === 'changes_made') ? 'Changes Requested' : 'Pending'));
  const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:3001';
  const noteHtml = note
    ? `<div style="background:#f8fafc;border-left:3px solid #165BAA;padding:12px 16px;margin:18px 0;">
         <p style="margin:0 0 4px;font-size:10px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:0.12em;">Note</p>
         <p style="margin:0;font-size:14px;color:#374151;line-height:1.6;">${escapeHtml(note)}</p>
       </div>`
    : '';

  try {
    await sendEmail({
      to,
      subject: `${template.label} — ${projectName || 'Project'} | OptiNXT Platform`,
      html: baseTemplate(`
        <p style="margin:0 0 8px;font-size:11px;font-weight:700;color:${colors.text};text-transform:uppercase;letter-spacing:0.14em;">${template.label}</p>
        <p style="margin:0;font-size:15px;color:#374151;line-height:1.65;">
          Hi <strong>${escapeHtml(recipientName || 'there')}</strong>,<br><br>
          <strong>${escapeHtml(actorName || 'A project admin')}</strong> ${template.intro}
        </p>
        <div style="background:#eff6ff;border-radius:8px;padding:14px 18px;margin:20px 0;">
          <p style="margin:0 0 3px;font-size:10px;font-weight:700;color:#1e3a8a;text-transform:uppercase;letter-spacing:0.12em;">Project</p>
          <p style="margin:0;font-size:18px;font-weight:800;color:#1e3a8a;">${escapeHtml(projectName || '—')}</p>
        </div>
        ${noteHtml}
        <p style="margin:18px 0 0;font-size:14px;">${cta(`${frontendUrl}/admin/dashboard`, template.cta)}</p>
      `),
    });
    return { sent: true };
  } catch (err) {
    return { sent: false, reason: err.message };
  }
}

module.exports = {
  isEmailConfigured,
  sendSubmissionConfirmationEmail,
  sendReviewNotificationEmail,
  sendResubmissionEmail,
  sendOnboardingReviewEmail,
  sendInviteEmail,
  sendVerificationCodeEmail,
};
