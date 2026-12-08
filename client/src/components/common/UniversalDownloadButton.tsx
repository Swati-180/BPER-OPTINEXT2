import React, { useState, useRef, useEffect } from 'react';
import { Download, Image as ImageIcon, FileSpreadsheet, FileText, Loader2 } from 'lucide-react';
import { toPng } from 'html-to-image';
import { exportToCSV, exportToExcelClient } from '../../lib/api';

export interface UniversalDownloadButtonProps {
  /** Target HTML element or ref to capture as PNG for charts/visualizations */
  targetRef?: React.RefObject<HTMLElement | null> | null;
  /** Target element ID (alternative to ref) for querySelector capture */
  targetElementId?: string;
  /** Underlying dataset for Excel and CSV export */
  getData?: () => Record<string, any>[] | any[] | Promise<Record<string, any>[] | any[]>;
  /** Direct table data array (alternative to getData) */
  tableData?: Record<string, any>[] | any[];
  /** Default filename prefix without extension */
  filename: string;
  /** Friendly title for the asset being exported (e.g. 'FTE by Tower Chart') */
  title?: string;
  /** Whether this asset is a chart/graph/visualization (enables PNG export) */
  isChart?: boolean;
  /** Optional custom headers for table/data export */
  headers?: string[];
  /** Optional custom styling classes */
  className?: string;
  /** Align menu to right or left */
  align?: 'right' | 'left';
}

/**
 * UniversalDownloadButton
 * Consistent, compact download icon for top-right corner of all BPER charts, graphs and data tables.
 * Supports:
 * - PNG Image download for visual elements
 * - Excel (.xlsx) data export
 * - CSV (.csv) data export
 */
export const UniversalDownloadButton: React.FC<UniversalDownloadButtonProps> = ({
  targetRef,
  targetElementId,
  getData,
  tableData,
  filename,
  title,
  isChart = false,
  headers,
  className = '',
  align = 'right',
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [isCapturing, setIsCapturing] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  // Close dropdown on outside click
  useEffect(() => {
    const handleOutsideClick = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsOpen(false);
      }
    };
    if (isOpen) {
      document.addEventListener('mousedown', handleOutsideClick);
      document.addEventListener('keydown', handleKeyDown);
    }
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  const sanitizedFilename = (filename || 'export').replace(/[^a-zA-Z0-9_-]/g, '_');

  const handleDownloadPng = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const el = targetRef?.current || (targetElementId ? document.getElementById(targetElementId) : null);
    if (!el) return;
    try {
      setIsCapturing(true);
      setIsOpen(false); // Close dropdown immediately before snapshot
      
      // Allow DOM to settle so dropdown is unmounted
      await new Promise((resolve) => setTimeout(resolve, 50));

      const dataUrl = await toPng(el, {
        quality: 1,
        pixelRatio: 2,
        cacheBust: true,
        backgroundColor: '#ffffff',
        filter: (domNode) => {
          // Exclude any download controls, buttons, dropdowns, or actions
          if (domNode instanceof HTMLElement) {
            if (
              domNode.classList.contains('universal-download-ctrl') ||
              domNode.getAttribute('data-download-ignore') === 'true' ||
              domNode.getAttribute('aria-label') === 'Download options' ||
              domNode.tagName === 'BUTTON' && (
                domNode.title?.toLowerCase().includes('download') ||
                domNode.innerText?.toLowerCase().includes('export') ||
                domNode.classList.contains('download')
              )
            ) {
              return false;
            }
          }
          return true;
        },
      });
      const link = document.createElement('a');
      link.download = `${sanitizedFilename}-${new Date().toISOString().split('T')[0]}.png`;
      link.href = dataUrl;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch (err) {
      console.error('Failed to capture PNG image:', err);
    } finally {
      setIsCapturing(false);
      setIsOpen(false);
    }
  };

  const getResolvedData = async () => {
    if (tableData) return tableData;
    if (getData) return await Promise.resolve(getData());
    return [];
  };

  const handleDownloadExcel = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      const data = await getResolvedData();
      if (!data || data.length === 0) {
        console.warn('No data available for Excel export');
        setIsOpen(false);
        return;
      }
      exportToExcelClient(data, sanitizedFilename, headers);
    } catch (err) {
      console.error('Failed to export Excel:', err);
    } finally {
      setIsOpen(false);
    }
  };

  const handleDownloadCsv = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      const data = await getResolvedData();
      if (!data || data.length === 0) {
        console.warn('No data available for CSV export');
        setIsOpen(false);
        return;
      }
      exportToCSV(data, sanitizedFilename, headers);
    } catch (err) {
      console.error('Failed to export CSV:', err);
    } finally {
      setIsOpen(false);
    }
  };

  return (
    <div className={`relative inline-flex items-center text-left universal-download-ctrl ${className}`} data-download-ignore="true" ref={menuRef}>
      <button
        type="button"
        data-download-ignore="true"
        onClick={(e) => {
          e.stopPropagation();
          setIsOpen(!isOpen);
        }}
        disabled={isCapturing}
        title={title ? `Download ${title}` : 'Download options'}
        className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[#D0DCEB] bg-[#F8FAFC] text-[#5A738E] shadow-sm transition-all hover:border-[#3B82F6] hover:bg-[#EEF5FF] hover:text-[#1E5EAB] focus:outline-none focus:ring-2 focus:ring-[#3B82F6]/30 active:scale-95 disabled:opacity-50"
        aria-label="Download options"
      >
        {isCapturing ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin text-[#1E5EAB]" />
        ) : (
          <Download className="h-3.5 w-3.5" />
        )}
      </button>

      {isOpen && (
        <div
          data-download-ignore="true"
          role="menu"
          aria-label={title ? `Export ${title}` : 'Download options'}
          className={`absolute top-full mt-2 z-50 w-56 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg ring-1 ring-black/5 transition-all ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
          onClick={(e) => e.stopPropagation()}
        >
          {title && (
            <div className="px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400 border-b border-slate-100 mb-1 whitespace-normal break-words leading-snug">
              Export {title}
            </div>
          )}

          <div className="space-y-0.5">
            {isChart && targetRef && (
              <button
                type="button"
                role="menuitem"
                onClick={handleDownloadPng}
                disabled={isCapturing}
                className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium text-slate-700 hover:bg-blue-50 hover:text-blue-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#165BAA] transition-colors whitespace-nowrap"
              >
                <ImageIcon className="h-4 w-4 shrink-0 text-blue-600" />
                <span>Download PNG Image</span>
              </button>
            )}

            {getData && (
              <>
                <button
                  type="button"
                  role="menuitem"
                  onClick={handleDownloadExcel}
                  className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium text-slate-700 hover:bg-emerald-50 hover:text-emerald-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 transition-colors whitespace-nowrap"
                >
                  <FileSpreadsheet className="h-4 w-4 shrink-0 text-emerald-600" />
                  <span>Export as Excel (.xlsx)</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={handleDownloadCsv}
                  className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 hover:text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-500 transition-colors whitespace-nowrap"
                >
                  <FileText className="h-4 w-4 shrink-0 text-slate-500" />
                  <span>Export as CSV</span>
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default UniversalDownloadButton;
