import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import * as XLSX from 'xlsx';
import { CheckCircle2, FileSpreadsheet, Loader2, Trash2, Upload, X, AlertCircle } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { queryCache } from '../../lib/queryCache';

interface ParsedRow {
  rowNum: number;
  department: string;
  majorProcess: string;
  process: string;
  subProcess: string;
  tags: string;
  status: 'Valid' | 'Duplicate' | 'Error';
  reason?: string;
}

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

function normalizeCell(v: unknown): string {
  return String(v ?? '').trim().replace(/\s+/g, ' ');
}

function recalculateRowStatuses(
  rawRows: Array<Omit<ParsedRow, 'status' | 'reason'>>
): ParsedRow[] {
  const seen = new Set<string>();
  return rawRows.map((r) => {
    if (!r.majorProcess || !r.process || !r.subProcess) {
      return {
        ...r,
        status: 'Error',
        reason: 'Major Process, Process, and Sub Process are required.',
      };
    }
    const key = `${r.majorProcess.toLowerCase()}:::${r.process.toLowerCase()}:::${r.subProcess.toLowerCase()}`;
    if (seen.has(key)) {
      return {
        ...r,
        status: 'Duplicate',
        reason: 'Duplicate row in file.',
      };
    }
    seen.add(key);
    return {
      ...r,
      status: 'Valid',
    };
  });
}

function pickField(row: Record<string, unknown>, candidates: string[]): string {
  for (const key of Object.keys(row)) {
    const norm = key.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    if (candidates.includes(norm)) {
      return normalizeCell(row[key]);
    }
  }
  return '';
}

export function TaxonomyBulkUploadModal({ isOpen, onClose, onSuccess }: Props) {
  const [selectedFileName, setSelectedFileName] = useState<string>('');
  const [parsedRows, setParsedRows] = useState<ParsedRow[]>([]);
  const [missingHeaders, setMissingHeaders] = useState<string[]>([]);
  const [detectedHeaders, setDetectedHeaders] = useState<string[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [importStats, setImportStats] = useState<{
    createdProcesses: number;
    updatedProcesses: number;
    addedSubProcesses: number;
    skippedDuplicates: number;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  function resetModalState() {
    setSelectedFileName('');
    setParsedRows([]);
    setMissingHeaders([]);
    setDetectedHeaders([]);
    setImportStats(null);
    setSubmitError(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  }

  useEffect(() => {
    resetModalState();
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        resetModalState();
        onClose();
      }
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const stats = useMemo(() => {
    const total = parsedRows.length;
    const valid = parsedRows.filter((r) => r.status === 'Valid').length;
    const duplicates = parsedRows.filter((r) => r.status === 'Duplicate').length;
    const errors = parsedRows.filter((r) => r.status === 'Error').length;
    return { total, valid, duplicates, errors };
  }, [parsedRows]);

  if (!isOpen) return null;

  function handleClose() {
    resetModalState();
    onClose();
  }

  function handleDownloadTemplate() {
    const sample = [
      {
        'Major Process': 'Record to Report',
        Process: 'Book Closing & Audit',
        'Sub Process': 'GL Account Reconciliation',
        'Department / Tower': 'Finance & Accounts',
        'Systems / Tags': 'SAP, Excel',
      },
      {
        'Major Process': 'Record to Report',
        Process: 'Book Closing & Audit',
        'Sub Process': 'Monthly Accruals & Provisions',
        'Department / Tower': 'Finance & Accounts',
        'Systems / Tags': 'SAP',
      },
      {
        'Major Process': 'Procure to Pay',
        Process: 'Invoice Processing',
        'Sub Process': '3-Way PO Matching',
        'Department / Tower': 'Finance & Accounts',
        'Systems / Tags': 'SAP, Ariba',
      },
      {
        'Major Process': 'Hire to Retire',
        Process: 'Payroll & Benefits',
        'Sub Process': 'Monthly Payroll Verification',
        'Department / Tower': 'HR',
        'Systems / Tags': 'Workday, Excel',
      },
    ];
    const ws = XLSX.utils.json_to_sheet(sample);
    ws['!cols'] = [{ wch: 32 }, { wch: 28 }, { wch: 42 }, { wch: 24 }, { wch: 26 }];

    const guide = [
      {
        'Column Name': 'Major Process',
        Required: 'Yes',
        'Accepted Values / Format': 'Text (parent major process)',
        Example: 'Record to Report',
      },
      {
        'Column Name': 'Process',
        Required: 'Yes',
        'Accepted Values / Format': 'Text (process under Major Process)',
        Example: 'Book Closing & Audit',
      },
      {
        'Column Name': 'Sub Process',
        Required: 'Yes',
        'Accepted Values / Format': 'Text (one sub-process per row)',
        Example: 'GL Account Reconciliation',
      },
      {
        'Column Name': 'Department / Tower',
        Required: 'No',
        'Accepted Values / Format': 'Finance & Accounts, HR (defaults to active tower if blank)',
        Example: 'Finance & Accounts',
      },
      {
        'Column Name': 'Systems / Tags',
        Required: 'No',
        'Accepted Values / Format': 'Comma-separated systems or tags',
        Example: 'SAP, Excel',
      },
      {
        'Column Name': 'Deduplication Rule',
        Required: 'Info',
        'Accepted Values / Format': 'Re-uploading existing (Major Process, Process) pairs merges new sub-processes without creating duplicates.',
        Example: '—',
      },
    ];
    const guideWs = XLSX.utils.json_to_sheet(guide);
    guideWs['!cols'] = [{ wch: 22 }, { wch: 12 }, { wch: 56 }, { wch: 28 }];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Taxonomy Upload Data');
    XLSX.utils.book_append_sheet(wb, guideWs, 'Column Guide & Rules');
    XLSX.writeFile(wb, 'BPER_Taxonomy_Upload_Template.xlsx');
  }

  async function handleFile(file: File) {
    setSubmitError(null);
    setImportStats(null);
    setMissingHeaders([]);
    setDetectedHeaders([]);
    setSelectedFileName(file.name);
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const firstSheet = wb.SheetNames[0];
      if (!firstSheet) {
        setSubmitError('The uploaded workbook contains no sheets.');
        setParsedRows([]);
        return;
      }
      const rawJson = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[firstSheet], { defval: '' });
      if (rawJson.length > 0) {
        const rawHeaders = Object.keys(rawJson[0]);
        const normHeaders = rawHeaders.map((k) => k.trim().toLowerCase().replace(/[^a-z0-9]/g, ''));
        const missing: string[] = [];
        if (!normHeaders.some((h) => ['majorprocess', 'major'].includes(h))) missing.push('Major Process');
        if (!normHeaders.some((h) => ['process', 'processname'].includes(h))) missing.push('Process');
        if (!normHeaders.some((h) => ['subprocess', 'activity', 'subprocessactivity'].includes(h))) missing.push('Sub Process');
        if (missing.length > 0) {
          setMissingHeaders(missing);
          setDetectedHeaders(rawHeaders);
          setParsedRows([]);
          return;
        }
      }
      const mapped = recalculateRowStatuses(
        rawJson.map((r, idx) => ({
          rowNum: idx + 1,
          department: pickField(r, ['department', 'tower', 'departmenttower']),
          majorProcess: pickField(r, ['majorprocess', 'major']),
          process: pickField(r, ['process', 'processname']),
          subProcess: pickField(r, ['subprocess', 'activity', 'subprocessactivity']),
          tags: pickField(r, ['tags', 'systems', 'systemstags', 'applications']),
        }))
      );
      setParsedRows(mapped);
    } catch (err: any) {
      setSubmitError(err?.message || 'Failed to parse Excel file.');
      setParsedRows([]);
    }
  }

  async function handleImport() {
    const validRows = parsedRows.filter((r) => r.status === 'Valid');
    if (validRows.length === 0 || isUploading) return;
    setIsUploading(true);
    setSubmitError(null);
    setImportStats(null);
    try {
      const res = await apiFetch('/taxonomy/bulk-upload', {
        method: 'POST',
        body: JSON.stringify({
          fileName: selectedFileName || 'upload.xlsx',
          rows: validRows.map((r) => ({
            majorProcess: r.majorProcess,
            process: r.process,
            subProcess: r.subProcess,
            department: r.department,
            tags: r.tags,
          })),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        throw new Error(data?.message || `Import failed (HTTP ${res.status})`);
      }
      const s = data?.summary || {};
      setImportStats({
        createdProcesses: Number(s.createdProcesses ?? 0),
        updatedProcesses: Number(s.updatedProcesses ?? 0),
        addedSubProcesses: Number(s.addedSubProcesses ?? 0),
        skippedDuplicates: Number(s.skippedDuplicates ?? 0),
      });
      try {
        queryCache.invalidateMatching(/.*(\/taxonomy\/|\/activities\/).*/);
      } catch {
        // Cache invalidation is best-effort.
      }
      onSuccess();
    } catch (err: any) {
      setSubmitError(err?.message || 'Failed to import taxonomy rows.');
    } finally {
      setIsUploading(false);
    }
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto bg-slate-900/50 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
    >
      <div className="flex max-h-[90vh] w-[92vw] max-w-[1400px] flex-col overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-2xl">
        <div className="flex shrink-0 items-center justify-between border-b border-[#E2E8F0] px-8 py-6">
          <div>
            <h2 className="text-[26px] sm:text-[28px] font-bold leading-tight text-slate-900">Upload Process Taxonomy (Excel)</h2>
            <p className="mt-1 text-[17px] leading-relaxed text-slate-600">Bulk import Major Processes, Processes, and Sub-Processes.</p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close modal"
            className="rounded-xl p-2.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#165BAA]"
          >
            <X className="h-6 w-6" />
          </button>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto p-8 text-[17px] leading-relaxed">
          {importStats ? (
            <div className="space-y-4 rounded-xl border border-emerald-200 bg-emerald-50/70 p-5">
              <div className="flex items-center gap-2.5">
                <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                <h3 className="text-base font-bold text-emerald-900">Taxonomy Import Complete</h3>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-lg border border-emerald-200 bg-white p-3">
                  <p className="text-[11px] font-medium text-slate-500">Processes Created</p>
                  <p className="mt-1 text-xl font-bold tabular-nums text-emerald-700">{importStats.createdProcesses}</p>
                </div>
                <div className="rounded-lg border border-emerald-200 bg-white p-3">
                  <p className="text-[11px] font-medium text-slate-500">Processes Updated</p>
                  <p className="mt-1 text-xl font-bold tabular-nums text-blue-700">{importStats.updatedProcesses}</p>
                </div>
                <div className="rounded-lg border border-emerald-200 bg-white p-3">
                  <p className="text-[11px] font-medium text-slate-500">Sub-Processes Added</p>
                  <p className="mt-1 text-xl font-bold tabular-nums text-emerald-700">{importStats.addedSubProcesses}</p>
                </div>
                <div className="rounded-lg border border-emerald-200 bg-white p-3">
                  <p className="text-[11px] font-medium text-slate-500">Already Existed (Skipped)</p>
                  <p className="mt-1 text-xl font-bold tabular-nums text-slate-700">{importStats.skippedDuplicates}</p>
                </div>
              </div>
              <p className="text-xs text-emerald-800">
                All imported processes are now live in <strong>Process Management</strong>, <strong>Taxonomy</strong>, <strong>Employee WDT dropdowns</strong>, and the <strong>Audit Trail</strong>.
              </p>
            </div>
          ) : (
            <>
          <div className="space-y-4 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <p className="text-lg font-bold text-slate-900">Step 1 · Prepare Excel Sheet</p>
              <button
                type="button"
                onClick={handleDownloadTemplate}
                className="inline-flex items-center gap-2 rounded-xl border-2 border-[#CBD5E1] bg-white px-5 py-3 text-base font-semibold text-slate-800 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-[#165BAA]"
              >
                <FileSpreadsheet className="h-5 w-5 text-[#107C41]" />
                Download Sample Template (.xlsx)
              </button>
            </div>
            <div className="flex flex-wrap gap-3">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-4 py-1.5 text-base font-semibold text-blue-800">
                Major Process <span className="text-blue-600">(Required)</span>
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-4 py-1.5 text-base font-semibold text-blue-800">
                Process <span className="text-blue-600">(Required)</span>
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-4 py-1.5 text-base font-semibold text-blue-800">
                Sub Process <span className="text-blue-600">(Required)</span>
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-4 py-1.5 text-base font-medium text-slate-700">
                Department / Tower <span className="text-slate-500">(Optional)</span>
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-4 py-1.5 text-base font-medium text-slate-700">
                Systems / Tags <span className="text-slate-500">(Optional)</span>
              </span>
            </div>
            <p className="text-base leading-relaxed text-slate-600">
              Duplicate (Major Process, Process) pairs are merged automatically. Updates Process Management, Taxonomy, WDT dropdowns, and Audit Trail.
            </p>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleFile(f);
            }}
          />

          {!selectedFileName ? (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex min-h-[180px] w-full cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[#CBD5E1] bg-slate-50/60 px-8 py-10 text-center transition-colors hover:border-[#185FA5] hover:bg-blue-50/20 focus:outline-none focus:ring-2 focus:ring-[#165BAA]"
            >
              <Upload className="h-10 w-10 text-[#185FA5]" />
              <p className="mt-3 text-lg font-semibold text-slate-800">Step 2 · Upload .xlsx, .xls, or .csv</p>
              <p className="mt-1 text-base text-slate-500">Click to browse or select a spreadsheet (.xlsx, .xls, .csv)</p>
            </button>
          ) : (
            <div className="flex items-center justify-between rounded-xl border border-[#E2E8F0] bg-slate-50 px-5 py-4">
              <div className="flex items-center gap-3 text-base">
                <FileSpreadsheet className="h-5 w-5 text-[#107C41]" />
                <span className="font-semibold text-slate-800">{selectedFileName}</span>
                {missingHeaders.length === 0 && (
                  <span className="text-slate-500">· {stats.total} rows parsed</span>
                )}
              </div>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="rounded-xl border border-[#CBD5E1] bg-white px-4 py-2 text-base font-semibold text-slate-700 hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-[#165BAA]"
              >
                Change File
              </button>
            </div>
          )}

          {missingHeaders.length > 0 && (
            <div className="space-y-2 rounded-xl border border-rose-200 bg-rose-50/70 p-4 text-xs text-rose-800">
              <p className="font-bold text-rose-900">Unrecognized File Columns</p>
              <p>
                <span className="font-semibold">Missing required columns:</span> {missingHeaders.join(', ')}
              </p>
              <p>
                <span className="font-semibold">Columns found in your file:</span>{' '}
                {detectedHeaders.length > 0 ? detectedHeaders.join(', ') : 'None'}
              </p>
              <div className="pt-1 flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700"
                >
                  Select Different File
                </button>
                <span className="text-[11px] text-rose-700">Or download and use the sample template above.</span>
              </div>
            </div>
          )}

          {missingHeaders.length === 0 && parsedRows.length > 0 && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold">
                <div className="flex flex-wrap gap-2">
                  <span className="rounded-full bg-slate-100 px-3 py-1 text-slate-700">Total Rows: {stats.total}</span>
                  <span className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-emerald-700">Ready to Import: {stats.valid}</span>
                  <span className="rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-amber-700">In-File Duplicates: {stats.duplicates}</span>
                  <span className="rounded-full border border-rose-200 bg-rose-50 px-3 py-1 text-rose-700">Invalid Rows: {stats.errors}</span>
                </div>
                <div className="flex items-center gap-2">
                  {stats.duplicates > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        const remaining = parsedRows.filter((r) => r.status !== 'Duplicate');
                        if (remaining.length === 0) resetModalState();
                        else setParsedRows(recalculateRowStatuses(remaining));
                      }}
                      className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-700 hover:bg-amber-100"
                    >
                      Remove Duplicates
                    </button>
                  )}
                  {stats.errors > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        const remaining = parsedRows.filter((r) => r.status !== 'Error');
                        if (remaining.length === 0) resetModalState();
                        else setParsedRows(recalculateRowStatuses(remaining));
                      }}
                      className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-100"
                    >
                      Remove Invalid
                    </button>
                  )}
                </div>
              </div>

              <div className="max-h-[42vh] overflow-y-auto rounded-xl border border-[#E2E8F0]">
                <table className="w-full border-collapse text-left text-base">
                  <thead className="sticky top-0 border-b border-[#E2E8F0] bg-[#F8FAFC] text-sm font-bold uppercase text-slate-600">
                    <tr>
                      <th className="px-4 py-3">Row</th>
                      <th className="px-4 py-3">Major Process</th>
                      <th className="px-3 py-2">Process</th>
                      <th className="px-3 py-2">Sub-Process</th>
                      <th className="px-3 py-2">Tower</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {parsedRows.map((r) => (
                      <tr key={r.rowNum}>
                        <td className="px-3 py-2 tabular-nums text-slate-500">{r.rowNum}</td>
                        <td className="px-3 py-2 font-medium text-slate-800">{r.majorProcess || '—'}</td>
                        <td className="px-3 py-2 text-slate-700">{r.process || '—'}</td>
                        <td className="px-3 py-2 text-slate-700">{r.subProcess || '—'}</td>
                        <td className="px-3 py-2 text-slate-600">{r.department || '—'}</td>
                        <td className="px-3 py-2">
                          <span
                            title={r.reason}
                            className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                              r.status === 'Valid'
                                ? 'bg-emerald-50 text-emerald-700'
                                : r.status === 'Duplicate'
                                  ? 'bg-amber-50 text-amber-700'
                                  : 'bg-rose-50 text-rose-700'
                            }`}
                          >
                            {r.status}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right">
                          <button
                            type="button"
                            title="Remove row"
                            onClick={() => {
                              const remaining = parsedRows.filter((item) => item.rowNum !== r.rowNum);
                              if (remaining.length === 0) resetModalState();
                              else setParsedRows(recalculateRowStatuses(remaining));
                            }}
                            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {submitError && (
            <div className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{submitError}</span>
            </div>
          )}
            </>
          )}
        </div>

        <div className="flex shrink-0 justify-end gap-2 border-t border-[#E2E8F0] bg-[#F8FAFC] px-6 py-3.5">
          {importStats ? (
            <>
              <button
                type="button"
                onClick={resetModalState}
                className="rounded-lg border border-[#CBD5E1] bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Upload Another File
              </button>
              <button
                type="button"
                onClick={handleClose}
                className="rounded-lg bg-[#185FA5] px-4 py-2 text-xs font-semibold text-white hover:bg-[#134A91]"
              >
                Done
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={handleClose}
                className="rounded-lg border border-[#CBD5E1] bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={stats.valid === 0 || isUploading}
                onClick={handleImport}
                className="inline-flex items-center gap-2 rounded-lg bg-[#185FA5] px-4 py-2 text-xs font-semibold text-white hover:bg-[#134A91] disabled:opacity-50"
              >
                {isUploading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>Import {stats.valid} Valid Rows</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
