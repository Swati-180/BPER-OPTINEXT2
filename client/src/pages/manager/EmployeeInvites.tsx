import React, { useEffect, useState, useRef } from 'react';
import {
  Upload, Send, Copy, RefreshCw, CheckCircle, Clock, AlertCircle, XCircle,
  Users, Mail, Filter, Download, MailX
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { UniversalDownloadButton } from '../../components/common/UniversalDownloadButton';

interface Invite {
  _id: string;
  name: string;
  email: string;
  status: 'pending' | 'sent' | 'registered' | 'failed';
  deliveryStatus?: 'pending' | 'email_sent' | 'link_copied' | 'manually_shared' | 'delivery_failed' | 'unknown';
  registrationStatus?: 'not_registered' | 'registered' | 'expired' | 'registration_failed';
  inviteLink: string;
  sentAt?: string;
  expiresAt?: string;
  linkCopiedAt?: string;
  manuallySharedAt?: string;
  registeredAt?: string;
  registrationFailedAt?: string;
  registrationFailureReason?: string;
  createdAt?: string;
  errorMessage?: string;
}

type ParsedRow = { name: string; email: string; rowNum: number; error?: string };

type BulkResult = {
  created: number;
  failed: number;
  results: Array<{ _id: string; name: string; email: string; deliveryStatus: string; errorMessage?: string; inviteLink?: string }>;
  invalidRows: Array<{ rowNum: number; email?: string; error: string }>;
};

const DELIVERY_CONFIG: Record<string, { label: string; color: string; icon: any }> = {
  pending: { label: 'Pending Dispatch', color: 'bg-slate-100 text-slate-700', icon: Clock },
  email_sent: { label: 'Email Sent', color: 'bg-blue-100 text-blue-700', icon: Mail },
  link_copied: { label: 'Link Copied', color: 'bg-indigo-100 text-indigo-700', icon: Copy },
  manually_shared: { label: 'Manually Shared', color: 'bg-purple-100 text-purple-700', icon: CheckCircle },
  delivery_failed: { label: 'Delivery Failed', color: 'bg-red-100 text-red-700', icon: XCircle },
  unknown: { label: 'Direct / Legacy', color: 'bg-slate-100 text-slate-600', icon: Users },
};

const REGISTRATION_CONFIG: Record<string, { label: string; color: string; icon: any }> = {
  not_registered: { label: 'Awaiting Signup', color: 'bg-amber-100 text-amber-800', icon: Clock },
  registered: { label: 'Registered', color: 'bg-emerald-100 text-emerald-800', icon: CheckCircle },
  expired: { label: 'Expired', color: 'bg-rose-100 text-rose-800', icon: AlertCircle },
  registration_failed: { label: 'Reg. Failed', color: 'bg-red-100 text-red-800', icon: XCircle },
};

function DualStatusPills({ invite }: { invite: Invite }) {
  // Normalize delivery status
  const dKey = invite.deliveryStatus || (invite.sentAt ? 'email_sent' : (invite.status === 'failed' ? 'delivery_failed' : (invite.status === 'sent' ? 'email_sent' : (invite.status === 'registered' ? 'unknown' : 'pending'))));
  const dConf = DELIVERY_CONFIG[dKey] || DELIVERY_CONFIG.pending;
  const DIcon = dConf.icon;

  // Normalize registration status
  const isReg = invite.registrationStatus === 'registered' || invite.status === 'registered';
  const isFailed = invite.registrationStatus === 'registration_failed';
  const isExpired = !isReg && !isFailed && (invite.registrationStatus === 'expired' || (invite.expiresAt ? new Date(invite.expiresAt) < new Date() : false));
  const rKey = isReg ? 'registered' : (isFailed ? 'registration_failed' : (isExpired ? 'expired' : 'not_registered'));
  const rConf = REGISTRATION_CONFIG[rKey] || REGISTRATION_CONFIG.not_registered;
  const RIcon = rConf.icon;

  return (
    <div className="flex flex-col gap-1 items-start">
      <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${dConf.color}`}>
        <DIcon size={10} />
        {dConf.label}
      </span>
      <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${rConf.color}`}>
        <RIcon size={10} />
        {rConf.label}
      </span>
    </div>
  );
}

export default function EmployeeInvites() {
  const [invites, setInvites] = useState<Invite[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<string>('all');
  const [sendAllResult, setSendAllResult] = useState<string | null>(null);
  const [tab, setTab] = useState<'status' | 'upload'>('status');
  const [copied, setCopied] = useState<string | null>(null);
  const [resendingId, setResendingId] = useState<string | null>(null);

  // Upload state
  const [csvText, setCsvText] = useState('');
  const [parsedRows, setParsedRows] = useState<ParsedRow[]>([]);
  const [invalidRows, setInvalidRows] = useState<ParsedRow[]>([]);
  const [previewDone, setPreviewDone] = useState(false);
  const [sendingInvites, setSendingInvites] = useState(false);
  const [bulkResult, setBulkResult] = useState<BulkResult | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadInvites = async () => {
    setLoading(true);
    try {
      const res = await apiFetch('/invite/status');
      if (res.ok) {
        const data = await res.json();
        setInvites(data);
      }
    } catch (e) {
      console.error('Failed to load invites', e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadInvites();
  }, []);

  // Calculate reviewer-aligned hierarchical & operational metrics
  const now = new Date();
  const counts = {
    total: invites.length,
    pending: 0,
    // Dispatched Main Funnel (Mutually exclusive partition of Total Dispatched)
    totalDispatched: 0,
    registered: 0,
    awaitingRegistration: 0, // Active, unexpired awaiting signup
    expiredUnregistered: 0,  // Expired / Not registered
    registrationFailed: 0,   // Permanent registration failures
    // Diagnostic indicators (Non-additive operational alerts)
    totalExpired: 0,
    deliveryFailed: 0,
    linkCopied: 0,
  };

  invites.forEach(i => {
    const isReg = i.registrationStatus === 'registered' || i.status === 'registered';
    const isRegFailed = !isReg && (i.registrationStatus === 'registration_failed');
    const isExpired = !isReg && !isRegFailed && (i.registrationStatus === 'expired' || (i.expiresAt ? new Date(i.expiresAt) < now : false));

    // Diagnostic total expired links
    if (isExpired) {
      counts.totalExpired++;
    }

    // Main Dispatched Funnel Membership
    // An invite is part of "Total Dispatched" if:
    // 1) It successfully registered (receipt proven across all channels)
    // 2) Registration was attempted and failed permanently (link was received)
    // 3) Delivery was confirmed via SMTP (email_sent) or explicit manual share (manually_shared)
    const isDispatched = isReg || isRegFailed || i.deliveryStatus === 'email_sent' || i.deliveryStatus === 'manually_shared' || i.status === 'sent';
    if (isDispatched) {
      counts.totalDispatched++;
      // Mutually exclusive breakdown of Total Dispatched:
      if (isReg) {
        counts.registered++;
      } else if (isRegFailed) {
        counts.registrationFailed++;
      } else if (isExpired) {
        counts.expiredUnregistered++;
      } else {
        counts.awaitingRegistration++;
      }
    }

    // Pending to be Sent
    // Only invites that have not been dispatched and not registered
    if (!isDispatched && (i.deliveryStatus === 'pending' || i.status === 'pending') && !isReg && !isRegFailed) {
      counts.pending++;
    }

    // Operational Attention Counts (Diagnostic views - not additive with Total Dispatched)
    if (!isReg && (i.deliveryStatus === 'delivery_failed' || i.status === 'failed')) {
      counts.deliveryFailed++;
    }
    if (!isReg && !isRegFailed && i.deliveryStatus === 'link_copied') {
      counts.linkCopied++;
    }
  });

  const filteredInvites = invites.filter(i => {
    if (filter === 'all') return true;
    const isReg = i.registrationStatus === 'registered' || i.status === 'registered';
    const isRegFailed = !isReg && (i.registrationStatus === 'registration_failed');
    const isExpired = !isReg && !isRegFailed && (i.registrationStatus === 'expired' || (i.expiresAt && new Date(i.expiresAt) < now));
    const isDispatched = isReg || isRegFailed || i.deliveryStatus === 'email_sent' || i.deliveryStatus === 'manually_shared' || i.status === 'sent';

    if (filter === 'dispatched') return isDispatched;
    if (filter === 'registered') return isReg;
    if (filter === 'awaiting') return isDispatched && !isReg && !isRegFailed && !isExpired;
    if (filter === 'expired_unregistered') return isDispatched && isExpired;
    if (filter === 'registration_failed') return isRegFailed;
    if (filter === 'pending') return !isDispatched && (i.deliveryStatus === 'pending' || i.status === 'pending');
    if (filter === 'expired') return isExpired;
    if (filter === 'failed') return !isReg && (i.deliveryStatus === 'delivery_failed' || i.status === 'failed');
    if (filter === 'link_copied') return !isReg && !isRegFailed && i.deliveryStatus === 'link_copied';
    return true;
  });

  const bulkEmailedCount = bulkResult?.results.filter(r => r.deliveryStatus === 'email_sent').length || 0;
  const bulkFallbackLinks = bulkResult?.results.filter(r => r.inviteLink) || [];

  const copyLink = async (link: string, id: string) => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(id);
      setTimeout(() => setCopied(null), 2000);
      // Record copy event in backend
      await apiFetch(`/invite/${id}/mark-copied`, { method: 'POST' });
      await loadInvites();
    } catch (e) {
      console.error('Failed to copy link or record event', e);
    }
  };

  const handleConfirmShared = async (id: string) => {
    try {
      await apiFetch(`/invite/${id}/confirm-shared`, { method: 'POST' });
      await loadInvites();
    } catch (e) {
      alert('Failed to confirm manual share');
    }
  };

  const handleResend = async (id: string) => {
    setResendingId(id);
    try {
      const res = await apiFetch(`/invite/resend/${id}`, { method: 'POST' });
      const data = await res.json();
      if (res.ok) {
        setSendAllResult(data.message);
        await loadInvites();
      } else {
        alert(data.message || 'Resend failed');
      }
    } catch (e) {
      alert('Failed to resend invite');
    } finally {
      setResendingId(null);
    }
  };

  // ─── Upload flow ───────────────────────────────────────────────────────────
  const parseCSV = (text: string): ParsedRow[] => {
    const lines = text.trim().split(/\r?\n/).filter(Boolean);
    if (!lines.length) return [];
    // Check header
    const firstLine = lines[0].toLowerCase();
    const hasHeader = (firstLine.includes('name') && firstLine.includes('email')) || firstLine.includes('employee');
    const startIdx = hasHeader ? 1 : 0;

    // Detect header layout if present
    let nameIdx = 0;
    let emailIdx = 1;
    if (hasHeader) {
      const headers = firstLine.split(',').map(s => s.trim().replace(/^"|"$/g, ''));
      nameIdx = headers.findIndex(h => h.includes('name'));
      emailIdx = headers.findIndex(h => h.includes('email'));
      if (nameIdx === -1) nameIdx = 0;
      if (emailIdx === -1) emailIdx = 1;
    }

    return lines.slice(startIdx).map((line, i) => {
      const parts = line.split(',').map(s => s.trim().replace(/^"|"$/g, ''));
      const name = parts[nameIdx] || parts[0] || '';
      const email = parts[emailIdx] || parts[1] || '';
      return { name, email, rowNum: i + 1 };
    });
  };

  const handlePreview = async () => {
    const rows = parseCSV(csvText);
    try {
      const res = await apiFetch('/invite/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rows })
      });
      const data = await res.json();
      setParsedRows(data.valid || []);
      setInvalidRows(data.invalid || []);
      setBulkResult(null);
      setPreviewDone(true);
    } catch (e) {
      alert('Preview failed');
    }
  };

  const handleSendInvites = async () => {
    setSendingInvites(true);
    setSendAllResult(null);
    try {
      const res = await apiFetch('/invite/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rows: parsedRows.map(({ name, email }) => ({ name, email })) })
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
        setSendAllResult(data.message || 'Failed to send invitations.');
        return;
      }
      const result: BulkResult = {
        created: data.created || 0,
        failed: data.failed || 0,
        results: data.results || [],
        invalidRows: data.invalidRows || []
      };
      setBulkResult(result);
      const emailedCount = result.results.filter(r => r.deliveryStatus === 'email_sent').length;
      const fallbackCount = result.results.filter(r => r.inviteLink).length;
      await loadInvites();
      if (fallbackCount === 0 && !(data.failed > 0) && result.invalidRows.length === 0) {
        setSendAllResult(`${emailedCount} invitation email${emailedCount === 1 ? '' : 's'} sent successfully. Invitation links expire in ${data.expiresInDays || 7} days.`);
        setTab('status');
        setCsvText('');
        setParsedRows([]);
        setInvalidRows([]);
        setPreviewDone(false);
        setBulkResult(null);
      }
    } catch (e) {
      setSendAllResult('Failed to send invitations.');
    } finally {
      setSendingInvites(false);
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      setCsvText(ev.target?.result as string || '');
      setPreviewDone(false);
      setBulkResult(null);
    };
    reader.readAsText(file);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-start justify-between flex-wrap gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Employee Invites</h1>
          <p className="text-sm text-slate-500 mt-1">
            Upload employee lists, email invitations, and track registration status.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={loadInvites}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50 transition-colors"
          >
            <RefreshCw size={14} />
            Refresh
          </button>
        </div>
      </div>

      {sendAllResult && (
        <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm font-medium text-blue-800 flex items-center gap-2">
          <AlertCircle size={16} />
          {sendAllResult}
          <button onClick={() => setSendAllResult(null)} className="ml-auto text-blue-400 hover:text-blue-600">✕</button>
        </div>
      )}



      {/* Reviewer-Aligned Executive Onboarding Hierarchy */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
        {/* Main Pipeline Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* Card 1: Total Invitations */}
          <button
            type="button"
            onClick={() => setFilter('all')}
            className={`rounded-xl border p-4 text-left transition-all ${filter === 'all' ? 'border-blue-500 bg-blue-50/60 ring-2 ring-blue-500/20' : 'border-slate-200 bg-slate-50/50 hover:border-slate-300'}`}
          >
            <div className="text-3xl font-extrabold text-slate-900">{counts.total}</div>
            <div className="text-xs font-bold uppercase tracking-wider text-slate-500 mt-1">Total Invitations</div>
            <p className="text-[11px] text-slate-400 mt-1">Total employee upload/target roster pool</p>
          </button>

          {/* Card 2: Pending Dispatch */}
          <button
            type="button"
            onClick={() => setFilter('pending')}
            className={`rounded-xl border p-4 text-left transition-all ${filter === 'pending' ? 'border-blue-500 bg-blue-50/60 ring-2 ring-blue-500/20' : 'border-slate-200 bg-slate-50/50 hover:border-slate-300'}`}
          >
            <div className="text-3xl font-extrabold text-slate-700">{counts.pending}</div>
            <div className="text-xs font-bold uppercase tracking-wider text-slate-600 mt-1">Pending to be Sent</div>
            <p className="text-[11px] text-slate-400 mt-1">Queued for email dispatch</p>
          </button>

          {/* Card 3: Total Sent / Dispatched Funnel */}
          <div className={`rounded-xl border p-4 transition-all ${filter === 'dispatched' ? 'border-blue-500 bg-blue-50/40 ring-2 ring-blue-500/20' : 'border-slate-200 bg-slate-50/50'}`}>
            <div className="flex items-center justify-between">
              <div>
                <button
                  type="button"
                  onClick={() => setFilter('dispatched')}
                  className="text-3xl font-extrabold text-blue-700 hover:underline"
                >
                  {counts.totalDispatched}
                </button>
                <div className="text-xs font-bold uppercase tracking-wider text-blue-800 mt-0.5">Total Sent</div>
              </div>
              <span className="text-[10px] font-semibold text-blue-600 bg-blue-100/60 px-2 py-0.5 rounded">
                Dispatched Funnel
              </span>
            </div>

            {/* Sub-Funnel Breakdown: Mutually exclusive partition of Total Sent */}
            <div className="grid grid-cols-4 gap-1.5 mt-3 pt-3 border-t border-slate-200/80 text-left">
              <button
                type="button"
                onClick={() => setFilter('registered')}
                className={`p-2 rounded-lg border transition-all ${filter === 'registered' ? 'bg-emerald-100/80 border-emerald-400 text-emerald-900 ring-1 ring-emerald-400' : 'bg-white border-slate-200/80 hover:border-emerald-300'}`}
              >
                <div className="text-lg font-bold text-emerald-700 leading-tight">{counts.registered}</div>
                <div className="text-[10px] font-bold text-emerald-800 tracking-tight">Registered</div>
              </button>

              <button
                type="button"
                onClick={() => setFilter('awaiting')}
                className={`p-2 rounded-lg border transition-all ${filter === 'awaiting' ? 'bg-amber-100/80 border-amber-400 text-amber-900 ring-1 ring-amber-400' : 'bg-white border-slate-200/80 hover:border-amber-300'}`}
              >
                <div className="text-lg font-bold text-amber-700 leading-tight">{counts.awaitingRegistration}</div>
                <div className="text-[10px] font-bold text-amber-800 tracking-tight leading-tight">Awaiting Signup</div>
              </button>

              <button
                type="button"
                onClick={() => setFilter('expired_unregistered')}
                className={`p-2 rounded-lg border transition-all ${filter === 'expired_unregistered' ? 'bg-rose-100/80 border-rose-400 text-rose-900 ring-1 ring-rose-400' : 'bg-white border-slate-200/80 hover:border-rose-300'}`}
              >
                <div className="text-lg font-bold text-rose-700 leading-tight">{counts.expiredUnregistered}</div>
                <div className="text-[10px] font-bold text-rose-800 tracking-tight leading-tight">Expired / Not Reg.</div>
              </button>

              <button
                type="button"
                onClick={() => setFilter('registration_failed')}
                className={`p-2 rounded-lg border transition-all ${filter === 'registration_failed' ? 'bg-red-100/80 border-red-400 text-red-900 ring-1 ring-red-400' : 'bg-white border-slate-200/80 hover:border-red-300'}`}
              >
                <div className="text-lg font-bold text-red-700 leading-tight">{counts.registrationFailed}</div>
                <div className="text-[10px] font-bold text-red-800 tracking-tight leading-tight">Reg. Failed</div>
              </button>
            </div>
          </div>
        </div>

        {/* Operational Attention Indicators (Diagnostic views — non-additive) */}
        <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-400 text-[11px] uppercase tracking-wider font-semibold mr-1">
            Operational Attention (Diagnostic indicators — non-additive):
          </span>
          {counts.totalExpired > 0 && (
            <button
              type="button"
              onClick={() => setFilter('expired')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-semibold transition-colors ${filter === 'expired' ? 'bg-rose-100 border-rose-300 text-rose-800' : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'}`}
            >
              <AlertCircle size={12} className="text-rose-600" />
              <span>{counts.totalExpired} Expired Links (Renew)</span>
            </button>
          )}
          {counts.deliveryFailed > 0 && (
            <button
              type="button"
              onClick={() => setFilter('failed')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-semibold transition-colors ${filter === 'failed' ? 'bg-red-100 border-red-300 text-red-800' : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'}`}
            >
              <XCircle size={12} className="text-red-600" />
              <span>{counts.deliveryFailed} Delivery Failed (Retry)</span>
            </button>
          )}
          {counts.linkCopied > 0 && (
            <button
              type="button"
              onClick={() => setFilter('link_copied')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-semibold transition-colors ${filter === 'link_copied' ? 'bg-indigo-100 border-indigo-300 text-indigo-800' : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'}`}
            >
              <Copy size={12} className="text-indigo-600" />
              <span>{counts.linkCopied} Copied (Unconfirmed)</span>
            </button>
          )}
          {counts.totalExpired === 0 && counts.deliveryFailed === 0 && counts.linkCopied === 0 && (
            <span className="text-slate-400 font-medium">No expired links or delivery issues detected.</span>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div className="flex border-b border-slate-200">
        <button
          type="button"
          onClick={() => setTab('status')}
          className={`px-5 py-2.5 text-sm font-semibold border-b-2 transition-colors ${tab === 'status' ? 'border-blue-600 text-blue-600' : 'border-transparent text-slate-500 hover:text-slate-700'}`}
        >
          <span className="inline-flex items-center gap-1.5"><Users size={14} /> Invite List</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('upload')}
          className={`px-5 py-2.5 text-sm font-semibold border-b-2 transition-colors ${tab === 'upload' ? 'border-blue-600 text-blue-600' : 'border-transparent text-slate-500 hover:text-slate-700'}`}
        >
          <span className="inline-flex items-center gap-1.5"><Upload size={14} /> Upload New List</span>
        </button>
      </div>

      {/* Status tab */}
      {tab === 'status' && (
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden shadow-sm">
          <div className="p-3 bg-slate-50/50 border-b border-slate-200 flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">
              Showing {filteredInvites.length} of {invites.length} employee invites
            </span>
            <UniversalDownloadButton
              isChart={false}
              title="Employee Invitations Table"
              filename="employee-invitations-list"
              getData={() => filteredInvites.map(i => ({
                'Name': i.name,
                'Email': i.email,
                'Delivery Status': i.deliveryStatus || 'pending',
                'Registration Status': i.registrationStatus || 'not_registered',
                'Invite Link': i.inviteLink,
                'Date Created': i.createdAt ? new Date(i.createdAt).toISOString() : ''
              }))}
            />
          </div>
          {loading ? (
            <div className="py-12 text-center text-slate-500 text-sm">Loading invites…</div>
          ) : filteredInvites.length === 0 ? (
            <div className="py-12 text-center text-slate-500 text-sm">
              No invites {filter !== 'all' ? `with status "${filter}"` : ''} yet.
            </div>
          ) : (
            <div className="bper-table-container border border-slate-200 rounded-xl overflow-hidden shadow-2xs">
              <table className="w-full text-left border-collapse min-w-[760px]">
                <thead>
                  <tr className="bg-slate-50 text-[11px] font-bold text-slate-500 uppercase tracking-wider border-b border-slate-200">
                    <th className="py-3.5 px-4 whitespace-nowrap min-w-[160px]">Name</th>
                    <th className="py-3.5 px-4 whitespace-nowrap min-w-[200px]">Email</th>
                    <th className="py-3.5 px-4 whitespace-nowrap min-w-[120px]">Status</th>
                    <th className="py-3.5 px-4 whitespace-nowrap min-w-[160px]">Invite Link</th>
                    <th className="py-3.5 px-4 whitespace-nowrap min-w-[120px]">Date</th>
                    <th className="py-3.5 px-4 text-right whitespace-nowrap min-w-[100px] sticky right-0 bg-slate-50 shadow-[-6px_0_10px_rgba(0,0,0,0.02)]">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredInvites.map(invite => (
                    <tr key={invite._id} className="hover:bg-slate-50/50 transition-colors">
                      <td className="py-3 px-4 text-sm font-semibold text-slate-800">{invite.name}</td>
                      <td className="py-3 px-4 text-sm text-slate-600">{invite.email}</td>
                      <td className="py-3 px-4">
                        <DualStatusPills invite={invite} />
                        {invite.errorMessage && (
                          <div
                            className={`text-[10px] mt-1 max-w-[220px] truncate ${
                              (invite.registrationStatus === 'registered' || invite.status === 'registered')
                                ? 'text-slate-400 italic'
                                : 'text-red-500 font-medium'
                            }`}
                            title={invite.errorMessage}
                          >
                            {(invite.registrationStatus === 'registered' || invite.status === 'registered')
                              ? `Historical note: ${invite.errorMessage}`
                              : invite.errorMessage}
                          </div>
                        )}
                        {invite.registrationFailureReason && (
                          <div className="text-[10px] text-red-600 font-semibold mt-1 max-w-[200px] truncate" title={invite.registrationFailureReason}>
                            ⚠ {invite.registrationFailureReason}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        {invite.inviteLink ? (
                          <div className="flex flex-col gap-1 items-start">
                            <button
                              type="button"
                              onClick={() => copyLink(invite.inviteLink, invite._id)}
                              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-600 hover:border-blue-300 hover:text-blue-600 transition-colors"
                            >
                              {copied === invite._id ? (
                                <><CheckCircle size={12} className="text-emerald-500" /> Copied!</>
                              ) : (
                                <><Copy size={12} /> Copy Link</>
                              )}
                            </button>
                            {invite.deliveryStatus === 'link_copied' && invite.registrationStatus !== 'registered' && (
                              <button
                                type="button"
                                onClick={() => handleConfirmShared(invite._id)}
                                className="text-[10px] text-purple-600 hover:underline font-semibold"
                              >
                                Mark Shared ✓
                              </button>
                            )}
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-500">
                        {invite.registeredAt
                          ? `Registered ${new Date(invite.registeredAt).toLocaleDateString()}`
                          : invite.sentAt
                          ? `Sent ${new Date(invite.sentAt).toLocaleDateString()}`
                          : invite.createdAt
                          ? `Added ${new Date(invite.createdAt).toLocaleDateString()}`
                          : '—'
                        }
                      </td>
                      <td className="py-3 px-4">
                        {invite.status !== 'registered' && (
                          <button
                            type="button"
                            onClick={() => handleResend(invite._id)}
                            disabled={resendingId === invite._id}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-800 disabled:opacity-50 transition-colors"
                          >
                            <RefreshCw size={12} className={resendingId === invite._id ? 'animate-spin' : ''} />
                            Resend
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Upload tab */}
      {tab === 'upload' && (
        <div className="space-y-5">
          <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm space-y-4">
            <div>
              <h3 className="text-base font-bold text-slate-800 mb-1">Upload Employee List</h3>
              <p className="text-sm text-slate-500">
                Paste CSV data (or upload a file) with two columns:{' '}
                <code className="font-mono text-xs bg-slate-100 px-1 rounded">name, email</code>.
                One per row. Header row is optional.
              </p>
            </div>

            {/* File input */}
            <div className="flex items-center gap-3">
              <input
                type="file"
                ref={fileInputRef}
                accept=".csv,.txt"
                onChange={handleFileUpload}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-600 hover:border-blue-400 hover:text-blue-600 transition-colors"
              >
                <Upload size={14} />
                Choose CSV file
              </button>
              <span className="text-xs text-slate-400">or paste below</span>
            </div>

            <textarea
              value={csvText}
              onChange={e => { setCsvText(e.target.value); setPreviewDone(false); setBulkResult(null); }}
              placeholder="John Smith, john.smith@company.com&#10;Jane Doe, jane.doe@company.com"
              rows={8}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm font-mono text-slate-700 outline-none focus:border-blue-500 focus:bg-white focus:ring-2 focus:ring-blue-100"
            />

            <p className="text-[11px] text-slate-500 leading-relaxed">
              Please click <strong className="text-slate-700">Preview rows</strong> to verify the recipients’ names and emails before sending the invitations.
            </p>
            <div>
              <button
                type="button"
                onClick={handlePreview}
                disabled={!csvText.trim()}
                className="rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition-colors"
              >
                Preview rows
              </button>
            </div>
          </div>

          {/* Preview results */}
          {previewDone && (
            <div className="space-y-4">
              <div className="rounded-xl border border-slate-200 bg-white overflow-hidden shadow-sm">
                <div className="px-5 py-3 bg-slate-50 border-b border-slate-100">
                  <p className="text-sm font-bold text-slate-800">
                    {parsedRows.length} ready to send • {invalidRows.length} invalid
                  </p>
                </div>
                <div className="max-h-60 overflow-y-auto">
                  <table className="w-full text-left">
                    <thead>
                      <tr className="text-slate-400 text-[11px] uppercase tracking-wide">
                        <th className="py-2 px-5 font-semibold">Row</th>
                        <th className="py-2 px-3 font-semibold">Name</th>
                        <th className="py-2 px-3 font-semibold">Email</th>
                        <th className="py-2 px-3 font-semibold">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {parsedRows.map((r, i) => (
                        <tr key={`valid-${i}`}>
                          <td className="py-2 px-5 text-xs text-slate-500">{r.rowNum}</td>
                          <td className="py-2 px-3 text-sm font-semibold text-slate-800">{r.name}</td>
                          <td className="py-2 px-3 text-sm text-slate-500 font-mono">{r.email}</td>
                          <td className="py-2 px-3 text-xs font-bold text-emerald-700">Ready</td>
                        </tr>
                      ))}
                      {invalidRows.map((r, i) => (
                        <tr key={`invalid-${i}`}>
                          <td className="py-2 px-5 text-xs text-slate-500">{r.rowNum}</td>
                          <td className="py-2 px-3 text-sm font-semibold text-slate-800">{r.name || '—'}</td>
                          <td className="py-2 px-3 text-sm text-slate-500 font-mono">{r.email || '—'}</td>
                          <td className="py-2 px-3 text-xs font-semibold text-red-600">{r.error}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-slate-500 font-medium">
                  {parsedRows.length} ready to send
                </span>
                <button
                  type="button"
                  onClick={handleSendInvites}
                  disabled={sendingInvites || !previewDone || parsedRows.length === 0}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-5 py-2.5 text-sm font-bold text-white hover:bg-blue-800 disabled:opacity-50 transition-colors"
                >
                  <Send size={14} />
                  {sendingInvites ? 'Sending…' : 'Send invitations'}
                </button>
              </div>
            </div>
          )}

          {bulkResult && (
            <div className="space-y-2">
              {bulkEmailedCount > 0 && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-[11px] text-emerald-800 space-y-1">
                  <p className="font-bold">
                    {bulkEmailedCount} invitation email{bulkEmailedCount === 1 ? '' : 's'} sent successfully
                  </p>
                </div>
              )}

              {bulkFallbackLinks.length > 0 && (
                <details className="border border-amber-200 bg-amber-50/60 rounded-lg p-3" open>
                  <summary className="text-[11px] font-bold text-amber-900 cursor-pointer">Fallback links — copy and share manually</summary>
                  <div className="max-h-28 overflow-y-auto space-y-1 pt-2">
                    {bulkFallbackLinks.map(r => (
                      <div key={r._id} className="flex items-center gap-2 text-[11px]">
                        <span className="font-mono truncate flex-1">{r.email}: {r.inviteLink}</span>
                        <button
                          type="button"
                          onClick={() => copyLink(r.inviteLink!, r._id)}
                          className="h-6 px-2 text-[10px] rounded border border-slate-200 bg-white font-semibold hover:border-blue-300 hover:text-blue-600"
                        >
                          {copied === r._id ? 'Copied' : 'Copy'}
                        </button>
                      </div>
                    ))}
                  </div>
                </details>
              )}

              {bulkResult.invalidRows.length > 0 && (
                <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-[11px] text-red-700">
                  <p className="font-bold">Skipped rows</p>
                  <ul className="mt-1 space-y-0.5">
                    {bulkResult.invalidRows.map((row, i) => (
                      <li key={i}>Row {row.rowNum}{row.email ? ` (${row.email})` : ''}: {row.error}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
