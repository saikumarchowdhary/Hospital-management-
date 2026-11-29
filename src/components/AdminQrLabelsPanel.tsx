import React, { useEffect, useMemo, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  BedDouble,
  Building2,
  Printer,
  Search,
  CheckSquare,
  Square,
  QrCode,
  X,
  Download,
  Eye,
  Layers,
  Sparkles,
  Plus,
  Trash2,
  FileDown,
  History,
} from 'lucide-react';
import { downloadQrLabelsBatchPdf } from '../lib/pdfGenerators';

export interface BedLabelRecord {
  id: number;
  code: string;
  ward: string;
  room: string;
  type: string;
  status: string;
  patient: string | null;
  patient_code?: string | null;
  admission_ref?: string | null;
  department_name?: string | null;
}

export interface DepartmentLabelRecord {
  id: number;
  code: string;
  name: string;
  category?: string;
  branch_name?: string;
  head_name?: string | null;
  head_user_code?: string | null;
  employee_count?: number;
  doctor_count?: number;
  is_active?: number | boolean;
}

export interface CustomQrLabelRecord {
  id: string;
  prefix: 'DEPT' | 'BED' | 'EQUIP' | 'ASSET';
  code: string;
  title: string;
  subtitle: string;
  badge: string;
  created_at: string;
}

interface Props {
  beds: BedLabelRecord[];
  departments: DepartmentLabelRecord[];
  compact?: boolean;
  onOpenFullPage?: () => void;
  onNotify?: (msg: string, tone?: 'success' | 'error') => void;
}

type LabelMode = 'beds' | 'departments' | 'custom';
type PrefixType = 'DEPT' | 'BED' | 'EQUIP' | 'ASSET';

interface PrintableLabelItem {
  key: string;
  kind: 'BED ASSIGNMENT' | 'DEPARTMENT LABEL' | 'CUSTOM QR LABEL';
  title: string;
  subtitle: string;
  metaLines: string[];
  badge: string;
  qrValue: string;
  downloadName: string;
}

export interface QrPrintHistoryEntry {
  batchId: string;
  count: number;
  printedAt: string;
  method: 'Print Sheet' | 'PDF Export';
  summary: string;
  items: PrintableLabelItem[];
}

const CUSTOM_LABELS_STORAGE_KEY = 'careline_admin_custom_qr_labels';
const PRINT_HISTORY_STORAGE_KEY = 'careline_admin_qr_print_history';

function loadStoredCustomLabels(): CustomQrLabelRecord[] {
  try {
    const raw = localStorage.getItem(CUSTOM_LABELS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function loadStoredPrintHistory(): QrPrintHistoryEntry[] {
  try {
    const raw = localStorage.getItem(PRINT_HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function generateSequentialId(baseCode: string, offset: number): string {
  const trimmed = baseCode.trim().toUpperCase();
  const match = /^(.*?)(\d+)$/.exec(trimmed);
  if (match) {
    const prefixPart = match[1];
    const numStr = match[2];
    const nextNum = Number(numStr) + offset;
    return `${prefixPart}${String(nextNum).padStart(numStr.length, '0')}`;
  }
  return `${trimmed}-${String(offset + 1).padStart(3, '0')}`;
}

export const AdminQrLabelsPanel: React.FC<Props> = ({
  beds,
  departments,
  compact = false,
  onOpenFullPage,
  onNotify,
}) => {
  const [mode, setMode] = useState<LabelMode>('beds');
  const [search, setSearch] = useState('');
  const [bedStatusFilter, setBedStatusFilter] = useState<'All' | 'Occupied' | 'Available'>('All');
  const [selectedBedIds, setSelectedBedIds] = useState<number[]>([]);
  const [selectedDeptIds, setSelectedDeptIds] = useState<number[]>([]);
  const [selectedCustomIds, setSelectedCustomIds] = useState<string[]>([]);
  const [printPreviewItems, setPrintPreviewItems] = useState<PrintableLabelItem[] | null>(null);
  const [highResPreviewItem, setHighResPreviewItem] = useState<PrintableLabelItem | null>(null);

  // QR Label Generator state
  const [generatorOpen, setGeneratorOpen] = useState<boolean>(!compact);
  const [generatorMode, setGeneratorMode] = useState<'single' | 'bulk'>('single');
  const [customLabels, setCustomLabels] = useState<CustomQrLabelRecord[]>(() => loadStoredCustomLabels());
  const [customPrefix, setCustomPrefix] = useState<PrefixType>('DEPT');
  const [customCode, setCustomCode] = useState('');
  const [customTitle, setCustomTitle] = useState('');
  const [customSubtitle, setCustomSubtitle] = useState('');
  const [customBadge, setCustomBadge] = useState('Active');

  // Bulk generator fields
  const [bulkStartId, setBulkStartId] = useState('');
  const [bulkQuantity, setBulkQuantity] = useState('5');
  const [bulkTitlePrefix, setBulkTitlePrefix] = useState('');
  const [bulkSubtitle, setBulkSubtitle] = useState('');
  const [bulkBadge, setBulkBadge] = useState('Active');

  // Print history & PDF export state
  const [printHistory, setPrintHistory] = useState<QrPrintHistoryEntry[]>(() => loadStoredPrintHistory());
  const [exportingPdf, setExportingPdf] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem(CUSTOM_LABELS_STORAGE_KEY, JSON.stringify(customLabels));
    } catch {
      // ignore storage quota errors
    }
  }, [customLabels]);

  useEffect(() => {
    try {
      localStorage.setItem(PRINT_HISTORY_STORAGE_KEY, JSON.stringify(printHistory));
    } catch {
      // ignore storage quota errors
    }
  }, [printHistory]);

  const filteredBeds = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (beds || []).filter((b) => {
      const matchesStatus = bedStatusFilter === 'All' || b.status === bedStatusFilter;
      const matchesSearch =
        !q ||
        String(b.code || '').toLowerCase().includes(q) ||
        String(b.ward || '').toLowerCase().includes(q) ||
        String(b.room || '').toLowerCase().includes(q) ||
        String(b.patient || '').toLowerCase().includes(q) ||
        String(b.patient_code || '').toLowerCase().includes(q) ||
        String(b.admission_ref || '').toLowerCase().includes(q);
      return matchesStatus && matchesSearch;
    });
  }, [beds, search, bedStatusFilter]);

  const filteredDepartments = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (departments || []).filter((d) => {
      return (
        !q ||
        String(d.code || '').toLowerCase().includes(q) ||
        String(d.name || '').toLowerCase().includes(q) ||
        String(d.category || '').toLowerCase().includes(q) ||
        String(d.branch_name || '').toLowerCase().includes(q)
      );
    });
  }, [departments, search]);

  const filteredCustomLabels = useMemo(() => {
    const q = search.trim().toLowerCase();
    return customLabels.filter((c) => {
      return (
        !q ||
        c.code.toLowerCase().includes(q) ||
        c.title.toLowerCase().includes(q) ||
        c.subtitle.toLowerCase().includes(q) ||
        c.prefix.toLowerCase().includes(q)
      );
    });
  }, [customLabels, search]);

  const displayedBeds = compact ? filteredBeds.slice(0, 6) : filteredBeds;
  const displayedDepartments = compact ? filteredDepartments.slice(0, 6) : filteredDepartments;
  const displayedCustomLabels = compact ? filteredCustomLabels.slice(0, 6) : filteredCustomLabels;

  const toBedLabelItem = (b: BedLabelRecord): PrintableLabelItem => {
    const payload = JSON.stringify({
      type: 'HMS_BED_ASSIGNMENT',
      bed: b.code,
      ward: b.ward,
      room: b.room,
      status: b.status,
      patient: b.patient || 'Unassigned',
      patient_code: b.patient_code || null,
      admission_ref: b.admission_ref || null,
      department: b.department_name || null,
    });
    return {
      key: `bed-${b.id}`,
      kind: 'BED ASSIGNMENT',
      title: `${b.code} · Room ${b.room}`,
      subtitle: `${b.ward} (${b.type})`,
      metaLines: [
        b.patient ? `Patient: ${b.patient}${b.patient_code ? ` (${b.patient_code})` : ''}` : 'Patient: Unassigned',
        b.admission_ref ? `Admission: ${b.admission_ref}${b.department_name ? ` · ${b.department_name}` : ''}` : `Status: ${b.status}`,
      ],
      badge: b.status,
      qrValue: payload,
      downloadName: `Bed_${b.code}_QR`,
    };
  };

  const toDeptLabelItem = (d: DepartmentLabelRecord): PrintableLabelItem => {
    const payload = JSON.stringify({
      type: 'HMS_DEPARTMENT_LABEL',
      code: d.code,
      name: d.name,
      category: d.category || 'clinical',
      branch: d.branch_name || 'Main Campus',
      head: d.head_name || 'Unassigned',
    });
    return {
      key: `dept-${d.id}`,
      kind: 'DEPARTMENT LABEL',
      title: `${d.code} — ${d.name}`,
      subtitle: `${(d.category || 'clinical').toUpperCase()} · ${d.branch_name || 'Main Campus'}`,
      metaLines: [
        `Head: ${d.head_name || 'Unassigned'}`,
        `Staff: ${d.employee_count ?? 0} · Doctors: ${d.doctor_count ?? 0}`,
      ],
      badge: d.is_active === 0 || d.is_active === false ? 'Inactive' : 'Active',
      qrValue: payload,
      downloadName: `Dept_${d.code}_QR`,
    };
  };

  const toCustomLabelItem = (c: CustomQrLabelRecord): PrintableLabelItem => {
    const payload = JSON.stringify({
      type: 'HMS_CUSTOM_LABEL',
      prefix: c.prefix,
      code: c.code,
      title: c.title,
      location: c.subtitle || 'Main Campus',
      status: c.badge,
      created_at: c.created_at,
    });
    return {
      key: `custom-${c.id}`,
      kind: 'CUSTOM QR LABEL',
      title: `${c.code} — ${c.title}`,
      subtitle: c.subtitle || `${c.prefix} Standard Label`,
      metaLines: [
        `Label Code: ${c.code}`,
        `Category: ${c.prefix} · Generated ${c.created_at.slice(0, 10)}`,
      ],
      badge: c.badge,
      qrValue: payload,
      downloadName: `Label_${c.code}_QR`,
    };
  };

  const toggleBedSelection = (id: number) => {
    setSelectedBedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleDeptSelection = (id: number) => {
    setSelectedDeptIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleCustomSelection = (id: string) => {
    setSelectedCustomIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const suggestNextFormattedId = (prefix: PrefixType) => {
    const year = new Date().getFullYear();
    const existingCodes = new Set<string>([
      ...beds.map((b) => String(b.code || '').trim().toUpperCase()),
      ...departments.map((d) => String(d.code || '').trim().toUpperCase()),
      ...customLabels.map((c) => c.code.trim().toUpperCase()),
    ]);
    let seq = 1;
    let candidate = `${prefix}-${year}-${String(seq).padStart(3, '0')}`;
    while (existingCodes.has(candidate)) {
      seq += 1;
      candidate = `${prefix}-${year}-${String(seq).padStart(3, '0')}`;
    }
    return candidate;
  };

  const handleAutoGenerateId = () => {
    const candidate = suggestNextFormattedId(customPrefix);
    if (generatorMode === 'bulk') {
      setBulkStartId(candidate);
    } else {
      setCustomCode(candidate);
    }
    onNotify?.(`Suggested standard label code: ${candidate}`, 'success');
  };

  const handleCreateCustomLabel = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedCode = customCode.trim().toUpperCase();
    const trimmedTitle = customTitle.trim();
    if (!trimmedCode || !trimmedTitle) {
      onNotify?.('Please enter both a label code and label title.', 'error');
      return;
    }
    if (customLabels.some((c) => c.code.toUpperCase() === trimmedCode)) {
      onNotify?.(`Label code ${trimmedCode} already exists. Click Auto-generate ID for a unique code.`, 'error');
      return;
    }
    const created: CustomQrLabelRecord = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      prefix: customPrefix,
      code: trimmedCode,
      title: trimmedTitle,
      subtitle: customSubtitle.trim() || `${customPrefix} Standard Tag · CareLine HMS`,
      badge: customBadge,
      created_at: new Date().toISOString(),
    };
    setCustomLabels((prev) => [created, ...prev]);
    setSelectedCustomIds((prev) => [...prev, created.id]);
    setCustomCode('');
    setCustomTitle('');
    setCustomSubtitle('');
    setMode('custom');
    onNotify?.(`Generated QR label ${created.code} and added it to table.`, 'success');
  };

  const handleBulkGenerateLabels = (e: React.FormEvent) => {
    e.preventDefault();
    const startRaw = bulkStartId.trim().toUpperCase();
    const qty = Number(bulkQuantity);
    if (!startRaw) {
      onNotify?.('Enter a Starting ID (or click Auto-generate ID).', 'error');
      return;
    }
    if (!Number.isInteger(qty) || qty < 1 || qty > 100) {
      onNotify?.('Quantity must be a whole number between 1 and 100.', 'error');
      return;
    }

    const existingSet = new Set(customLabels.map((c) => c.code.toUpperCase()));
    const createdRows: CustomQrLabelRecord[] = [];
    const nowIso = new Date().toISOString();
    let offset = 0;
    let attempts = 0;

    while (createdRows.length < qty && attempts < qty + 500) {
      const nextCode = generateSequentialId(startRaw, offset);
      offset += 1;
      attempts += 1;
      if (existingSet.has(nextCode)) continue;
      existingSet.add(nextCode);

      const titleBase = bulkTitlePrefix.trim() || `${customPrefix} Tag`;
      createdRows.push({
        id: `${Date.now()}-${createdRows.length}-${Math.random().toString(36).slice(2, 6)}`,
        prefix: customPrefix,
        code: nextCode,
        title: `${titleBase} #${createdRows.length + 1}`,
        subtitle: bulkSubtitle.trim() || `${customPrefix} Bulk Generated · CareLine HMS`,
        badge: bulkBadge,
        created_at: nowIso,
      });
    }

    if (createdRows.length === 0) {
      onNotify?.('Could not generate unique codes from that Starting ID.', 'error');
      return;
    }

    setCustomLabels((prev) => [...createdRows, ...prev]);
    setSelectedCustomIds((prev) => [...prev, ...createdRows.map((r) => r.id)]);
    setBulkStartId('');
    setMode('custom');
    onNotify?.(`Bulk generated ${createdRows.length} QR label rows (${createdRows[0].code} – ${createdRows[createdRows.length - 1].code}).`, 'success');
  };

  const handleDeleteCustomLabel = (id: string) => {
    setCustomLabels((prev) => prev.filter((c) => c.id !== id));
    setSelectedCustomIds((prev) => prev.filter((x) => x !== id));
  };

  const totalSelectedCount = selectedBedIds.length + selectedDeptIds.length + selectedCustomIds.length;

  const resolveBatchTargetItems = (): PrintableLabelItem[] | null => {
    const selectedItems: PrintableLabelItem[] = [
      ...beds.filter((b) => selectedBedIds.includes(b.id)).map(toBedLabelItem),
      ...departments.filter((d) => selectedDeptIds.includes(d.id)).map(toDeptLabelItem),
      ...customLabels.filter((c) => selectedCustomIds.includes(c.id)).map(toCustomLabelItem),
    ];

    if (selectedItems.length > 0) return selectedItems;

    if (mode === 'beds') {
      if (displayedBeds.length === 0) {
        onNotify?.('No beds available to process.', 'error');
        return null;
      }
      return displayedBeds.map(toBedLabelItem);
    }
    if (mode === 'departments') {
      if (displayedDepartments.length === 0) {
        onNotify?.('No departments available to process.', 'error');
        return null;
      }
      return displayedDepartments.map(toDeptLabelItem);
    }
    if (displayedCustomLabels.length === 0) {
      onNotify?.('Generate or select at least one QR label first.', 'error');
      return null;
    }
    return displayedCustomLabels.map(toCustomLabelItem);
  };

  const recordPrintHistory = (items: PrintableLabelItem[], method: 'Print Sheet' | 'PDF Export', explicitBatchId?: string) => {
    const now = new Date();
    const datePart = now.toISOString().slice(0, 10).replace(/-/g, '');
    const randPart = Math.floor(1000 + Math.random() * 9000);
    const batchId = explicitBatchId || `QRB-${datePart}-${randPart}`;
    const previewTitles = items.slice(0, 2).map((i) => i.title).join(', ');
    const summary = items.length > 2 ? `${previewTitles} (+${items.length - 2} more)` : previewTitles;
    const entry: QrPrintHistoryEntry = {
      batchId,
      count: items.length,
      printedAt: now.toISOString(),
      method,
      summary,
      items,
    };
    setPrintHistory((prev) => [entry, ...prev].slice(0, 50));
    return batchId;
  };

  const handleBatchPrint = () => {
    const targets = resolveBatchTargetItems();
    if (!targets) return;
    setPrintPreviewItems(targets);
  };

  const handleDownloadBatchPdf = async (overrideItems?: PrintableLabelItem[]) => {
    const targets = overrideItems || resolveBatchTargetItems();
    if (!targets || targets.length === 0) return;
    setExportingPdf(true);
    try {
      const now = new Date();
      const batchId = `QRB-${now.toISOString().slice(0, 10).replace(/-/g, '')}-${Math.floor(1000 + Math.random() * 9000)}`;
      await downloadQrLabelsBatchPdf(targets, {
        batchId,
        hospitalName: 'CareLine HMS',
        hospitalAddress: '100 Medical Center Pkwy, Metro City',
        hospitalPhone: '+1-555-0100',
      });
      recordPrintHistory(targets, 'PDF Export', batchId);
      onNotify?.(`Exported ${targets.length} QR ${targets.length === 1 ? 'label' : 'labels'} as PDF (${batchId}).`, 'success');
    } catch (err: any) {
      onNotify?.(err?.message || 'Failed to generate QR PDF export.', 'error');
    } finally {
      setExportingPdf(false);
    }
  };

  const triggerBrowserPrint = (itemsToPrint?: PrintableLabelItem[] | null) => {
    if (itemsToPrint && itemsToPrint.length > 0) {
      recordPrintHistory(itemsToPrint, 'Print Sheet');
    }
    document.body.classList.add('qr-print-mode');
    const cleanup = () => {
      document.body.classList.remove('qr-print-mode');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    try {
      window.print();
    } finally {
      setTimeout(cleanup, 600);
    }
  };

  const handleDownloadSingleSvg = (elementId: string, filename: string) => {
    const el = document.getElementById(elementId);
    if (!el) return;
    const svgXml = new XMLSerializer().serializeToString(el);
    const blob = new Blob([svgXml], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${filename}.svg`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    onNotify?.(`Downloaded ${filename}.svg`, 'success');
  };

  const renderLabelRowActions = (item: PrintableLabelItem, svgId: string, extra?: React.ReactNode) => (
    <div className="pt-1.5 flex flex-wrap items-center gap-1.5">
      <button
        type="button"
        onClick={() => setHighResPreviewItem(item)}
        className="px-2.5 py-1 bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 dark:hover:bg-blue-900/60 border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1"
      >
        <Eye className="w-3 h-3" /> Preview
      </button>
      <button
        type="button"
        onClick={() => setPrintPreviewItems([item])}
        className="px-2.5 py-1 bg-slate-900 hover:bg-slate-800 dark:bg-slate-700 dark:hover:bg-slate-600 text-white rounded-lg text-[11px] font-semibold inline-flex items-center gap-1"
      >
        <Printer className="w-3 h-3" /> Print Label
      </button>
      <button
        type="button"
        onClick={() => handleDownloadSingleSvg(svgId, item.downloadName)}
        className="px-2.5 py-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1"
      >
        <Download className="w-3 h-3" /> SVG
      </button>
      {extra}
    </div>
  );

  return (
    <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-6 shadow-xs space-y-5">
      <div className="print-hide-when-isolated space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 rounded-xl">
              <QrCode className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-slate-900 dark:text-slate-100 text-lg">
                Printable QR Labels — Bed Assignments &amp; Departments
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Generate scannable QR codes, preview in high resolution, and batch print single-sheet labels
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="bg-slate-100 dark:bg-slate-800 p-1 rounded-xl flex items-center gap-1 text-xs">
              <button
                type="button"
                onClick={() => {
                  setMode('beds');
                  setSearch('');
                }}
                className={`px-3 py-1.5 rounded-lg font-semibold inline-flex items-center gap-1.5 ${
                  mode === 'beds' ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-400 shadow-xs' : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <BedDouble className="w-3.5 h-3.5" />
                <span>Bed Assignments ({beds.length})</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('departments');
                  setSearch('');
                }}
                className={`px-3 py-1.5 rounded-lg font-semibold inline-flex items-center gap-1.5 ${
                  mode === 'departments' ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-400 shadow-xs' : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <Building2 className="w-3.5 h-3.5" />
                <span>Department Labels ({departments.length})</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('custom');
                  setSearch('');
                  setGeneratorOpen(true);
                }}
                className={`px-3 py-1.5 rounded-lg font-semibold inline-flex items-center gap-1.5 ${
                  mode === 'custom' ? 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-400 shadow-xs' : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <QrCode className="w-3.5 h-3.5" />
                <span>Custom Labels ({customLabels.length})</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => setGeneratorOpen((v) => !v)}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 border ${
                generatorOpen
                  ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                  : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>QR Label Generator</span>
            </button>

            <button
              type="button"
              onClick={handleBatchPrint}
              className="px-4 py-2 bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-700 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 shadow-xs"
            >
              <Layers className="w-3.5 h-3.5" />
              <span>
                {totalSelectedCount > 0 ? `Batch Print (${totalSelectedCount})` : 'Batch Print'}
              </span>
            </button>

            <button
              type="button"
              disabled={exportingPdf}
              onClick={() => handleDownloadBatchPdf()}
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 shadow-xs"
            >
              <FileDown className="w-3.5 h-3.5" />
              <span>{exportingPdf ? 'Exporting PDF...' : 'Download as PDF'}</span>
            </button>

            {compact && onOpenFullPage && (
              <button
                type="button"
                onClick={onOpenFullPage}
                className="px-3.5 py-2 bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 dark:hover:bg-blue-900/60 text-blue-700 dark:text-blue-300 rounded-xl text-xs font-semibold"
              >
                Open Full Studio
              </button>
            )}
          </div>
        </div>

        {/* QR Label Generator (Single + Bulk Generate) */}
        {generatorOpen && (
          <div className="p-4 sm:p-5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-3 flex-wrap">
                <div className="flex items-center gap-2">
                  <QrCode className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  <h4 className="font-bold text-sm text-slate-900 dark:text-slate-100">QR Label Generator</h4>
                </div>
                <div className="bg-slate-200/80 dark:bg-slate-900 p-0.5 rounded-lg inline-flex items-center gap-1 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setGeneratorMode('single')}
                    className={`px-2.5 py-1 rounded-md font-semibold ${
                      generatorMode === 'single'
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Single Label
                  </button>
                  <button
                    type="button"
                    onClick={() => setGeneratorMode('bulk')}
                    className={`px-2.5 py-1 rounded-md font-semibold ${
                      generatorMode === 'bulk'
                        ? 'bg-white dark:bg-slate-800 text-emerald-700 dark:text-emerald-400 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Bulk Generate
                  </button>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setGeneratorOpen(false)}
                className="text-xs text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                Hide
              </button>
            </div>

            {generatorMode === 'single' ? (
              <form onSubmit={handleCreateCustomLabel} className="space-y-3">
                <div className="grid grid-cols-1 md:grid-cols-12 gap-3 text-xs">
                  <div className="md:col-span-2">
                    <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Prefix</label>
                    <select
                      value={customPrefix}
                      onChange={(e) => setCustomPrefix(e.target.value as PrefixType)}
                      className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl font-semibold text-slate-800 dark:text-slate-100"
                    >
                      <option value="DEPT">DEPT</option>
                      <option value="BED">BED</option>
                      <option value="EQUIP">EQUIP</option>
                      <option value="ASSET">ASSET</option>
                    </select>
                  </div>

                  <div className="md:col-span-4">
                    <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Label Code *</label>
                    <div className="flex items-center gap-1.5">
                      <input
                        required
                        value={customCode}
                        onChange={(e) => setCustomCode(e.target.value)}
                        placeholder={`e.g., ${customPrefix}-${new Date().getFullYear()}-001`}
                        className="flex-1 min-w-0 px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl font-mono text-slate-900 dark:text-slate-100 dark:placeholder-slate-500"
                      />
                      <button
                        type="button"
                        onClick={handleAutoGenerateId}
                        className="px-3 py-2 bg-indigo-50 dark:bg-indigo-950/70 hover:bg-indigo-100 dark:hover:bg-indigo-900/70 border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 rounded-xl font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                        title={`Suggest standard ${customPrefix}-YYYY-001 code`}
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>Auto-generate ID</span>
                      </button>
                    </div>
                  </div>

                  <div className="md:col-span-3">
                    <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Label Title *</label>
                    <input
                      required
                      value={customTitle}
                      onChange={(e) => setCustomTitle(e.target.value)}
                      placeholder="e.g., Cardiology OPD Wing"
                      className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 dark:placeholder-slate-500"
                    />
                  </div>

                  <div className="md:col-span-3">
                    <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Location / Subtitle</label>
                    <div className="flex items-center gap-1.5">
                      <input
                        value={customSubtitle}
                        onChange={(e) => setCustomSubtitle(e.target.value)}
                        placeholder="e.g., Floor 3 · Main Campus"
                        className="flex-1 min-w-0 px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 dark:placeholder-slate-500"
                      />
                      <select
                        value={customBadge}
                        onChange={(e) => setCustomBadge(e.target.value)}
                        aria-label="Label Status"
                        className="px-2.5 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl font-semibold text-slate-700 dark:text-slate-200"
                      >
                        <option value="Active">Active</option>
                        <option value="Verified">Verified</option>
                        <option value="Restricted">Restricted</option>
                      </select>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="submit"
                    className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Generate QR Label</span>
                  </button>
                </div>
              </form>
            ) : (
              <form onSubmit={handleBulkGenerateLabels} className="space-y-3">
                <div className="grid grid-cols-1 md:grid-cols-12 gap-3 text-xs">
                  <div className="md:col-span-2">
                    <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Prefix</label>
                    <select
                      value={customPrefix}
                      onChange={(e) => setCustomPrefix(e.target.value as PrefixType)}
                      className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl font-semibold text-slate-800 dark:text-slate-100"
                    >
                      <option value="DEPT">DEPT</option>
                      <option value="BED">BED</option>
                      <option value="EQUIP">EQUIP</option>
                      <option value="ASSET">ASSET</option>
                    </select>
                  </div>

                  <div className="md:col-span-4">
                    <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Starting ID *</label>
                    <div className="flex items-center gap-1.5">
                      <input
                        required
                        value={bulkStartId}
                        onChange={(e) => setBulkStartId(e.target.value)}
                        placeholder={`e.g., ${customPrefix}-${new Date().getFullYear()}-001`}
                        className="flex-1 min-w-0 px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl font-mono text-slate-900 dark:text-slate-100 dark:placeholder-slate-500"
                      />
                      <button
                        type="button"
                        onClick={handleAutoGenerateId}
                        className="px-3 py-2 bg-indigo-50 dark:bg-indigo-950/70 hover:bg-indigo-100 dark:hover:bg-indigo-900/70 border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 rounded-xl font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                        title={`Suggest starting ${customPrefix}-YYYY-001 code`}
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>Auto-generate ID</span>
                      </button>
                    </div>
                  </div>

                  <div className="md:col-span-2">
                    <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Quantity *</label>
                    <input
                      required
                      type="number"
                      min={1}
                      max={100}
                      value={bulkQuantity}
                      onChange={(e) => setBulkQuantity(e.target.value)}
                      className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl font-mono text-slate-900 dark:text-slate-100"
                    />
                  </div>

                  <div className="md:col-span-2">
                    <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Title Prefix</label>
                    <input
                      value={bulkTitlePrefix}
                      onChange={(e) => setBulkTitlePrefix(e.target.value)}
                      placeholder={`e.g., ${customPrefix} Station`}
                      className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 dark:placeholder-slate-500"
                    />
                  </div>

                  <div className="md:col-span-2">
                    <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Subtitle</label>
                    <input
                      value={bulkSubtitle}
                      onChange={(e) => setBulkSubtitle(e.target.value)}
                      placeholder={`e.g., Location or Ward Note`}
                      className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 dark:placeholder-slate-500"
                    />
                  </div>

                  <div className="md:col-span-2">
                    <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Status</label>
                    <select
                      value={bulkBadge}
                      onChange={(e) => setBulkBadge(e.target.value)}
                      className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl font-semibold text-slate-700 dark:text-slate-200"
                    >
                      <option value="Active">Active</option>
                      <option value="Verified">Verified</option>
                      <option value="Restricted">Restricted</option>
                    </select>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                  <span className="text-slate-500 dark:text-slate-400">
                    Automatically generates sequential IDs and populates the Custom Labels table below.
                  </span>
                  <button
                    type="submit"
                    className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-semibold inline-flex items-center gap-1.5"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>Bulk Generate QR Codes</span>
                  </button>
                </div>
              </form>
            )}
          </div>
        )}

        {/* Filter & Bulk Selection Controls */}
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[220px]">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={
                  mode === 'beds'
                    ? 'Search bed code, ward, patient name, or admission ref...'
                    : mode === 'departments'
                      ? 'Search department code, name, category, or branch...'
                      : 'Search custom label code, title, prefix, or location...'
                }
                className="w-full pl-9 pr-3 py-2 bg-slate-100 dark:bg-slate-800 dark:text-slate-100 dark:placeholder-slate-400 rounded-xl"
              />
            </div>
            {mode === 'beds' && (
              <select
                value={bedStatusFilter}
                onChange={(e) => setBedStatusFilter(e.target.value as any)}
                className="px-3 py-2 bg-slate-100 dark:bg-slate-800 rounded-xl font-semibold text-slate-700 dark:text-slate-200"
              >
                <option value="All">All Bed Statuses</option>
                <option value="Occupied">Occupied (Assigned)</option>
                <option value="Available">Available</option>
              </select>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {mode === 'beds' ? (
              <>
                <button
                  type="button"
                  onClick={() => setSelectedBedIds(filteredBeds.filter((b) => b.status === 'Occupied').map((b) => b.id))}
                  className="px-3 py-1.5 bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 dark:hover:bg-blue-900/60 text-blue-700 dark:text-blue-300 rounded-lg font-semibold"
                >
                  Select Occupied
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedBedIds(filteredBeds.map((b) => b.id))}
                  className="px-3 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-lg font-semibold"
                >
                  Select All
                </button>
              </>
            ) : mode === 'departments' ? (
              <button
                type="button"
                onClick={() => setSelectedDeptIds(filteredDepartments.map((d) => d.id))}
                className="px-3 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-lg font-semibold"
              >
                Select All
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setSelectedCustomIds(filteredCustomLabels.map((c) => c.id))}
                className="px-3 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-lg font-semibold"
              >
                Select All
              </button>
            )}
            {totalSelectedCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  setSelectedBedIds([]);
                  setSelectedDeptIds([]);
                  setSelectedCustomIds([]);
                }}
                className="px-2.5 py-1.5 text-rose-600 dark:text-rose-400 font-semibold"
              >
                Clear Selected ({totalSelectedCount})
              </button>
            )}
          </div>
        </div>

        {/* QR Cards Grid */}
        {mode === 'beds' ? (
          displayedBeds.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-400 dark:text-slate-500 border border-dashed border-slate-200 dark:border-slate-700 rounded-xl">
              No hospital beds match the current filter.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {displayedBeds.map((b) => {
                const item = toBedLabelItem(b);
                const isSelected = selectedBedIds.includes(b.id);
                const svgId = `qr-svg-bed-${b.id}`;
                return (
                  <div
                    key={b.id}
                    className={`p-4 rounded-2xl border transition-all flex items-start gap-4 ${
                      isSelected
                        ? 'border-blue-500 bg-blue-50/40 dark:bg-blue-950/30 shadow-xs'
                        : 'border-slate-200/80 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/60 hover:bg-white dark:hover:bg-slate-800'
                    }`}
                  >
                    <div className="bg-white p-2 rounded-xl border border-slate-200 shrink-0">
                      <QRCodeSVG id={svgId} value={item.qrValue} size={92} level="M" includeMargin={false} />
                    </div>
                    <div className="flex-1 min-w-0 space-y-1.5 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-blue-700 dark:text-blue-400">
                            {item.kind}
                          </span>
                          <h4 className="font-bold text-sm text-slate-900 dark:text-slate-100 truncate">{item.title}</h4>
                        </div>
                        <button
                          type="button"
                          onClick={() => toggleBedSelection(b.id)}
                          className="text-slate-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 p-0.5 shrink-0"
                          aria-label={`Select ${b.code}`}
                        >
                          {isSelected ? <CheckSquare className="w-4 h-4 text-blue-600 dark:text-blue-400" /> : <Square className="w-4 h-4" />}
                        </button>
                      </div>
                      <p className="text-slate-600 dark:text-slate-400 truncate">{item.subtitle}</p>
                      <div className="space-y-0.5 text-[11px] text-slate-700 dark:text-slate-300">
                        {item.metaLines.map((line, i) => (
                          <div key={i} className="truncate font-medium">{line}</div>
                        ))}
                      </div>
                      {renderLabelRowActions(item, svgId)}
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : mode === 'departments' ? (
          displayedDepartments.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-400 dark:text-slate-500 border border-dashed border-slate-200 dark:border-slate-700 rounded-xl">
              No departments match the current search.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {displayedDepartments.map((d) => {
                const item = toDeptLabelItem(d);
                const isSelected = selectedDeptIds.includes(d.id);
                const svgId = `qr-svg-dept-${d.id}`;
                return (
                  <div
                    key={d.id}
                    className={`p-4 rounded-2xl border transition-all flex items-start gap-4 ${
                      isSelected
                        ? 'border-indigo-500 bg-indigo-50/40 dark:bg-indigo-950/30 shadow-xs'
                        : 'border-slate-200/80 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/60 hover:bg-white dark:hover:bg-slate-800'
                    }`}
                  >
                    <div className="bg-white p-2 rounded-xl border border-slate-200 shrink-0">
                      <QRCodeSVG id={svgId} value={item.qrValue} size={92} level="M" includeMargin={false} />
                    </div>
                    <div className="flex-1 min-w-0 space-y-1.5 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-400">
                            {item.kind}
                          </span>
                          <h4 className="font-bold text-sm text-slate-900 dark:text-slate-100 truncate">{item.title}</h4>
                        </div>
                        <button
                          type="button"
                          onClick={() => toggleDeptSelection(d.id)}
                          className="text-slate-500 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 p-0.5 shrink-0"
                          aria-label={`Select ${d.name}`}
                        >
                          {isSelected ? <CheckSquare className="w-4 h-4 text-indigo-600 dark:text-indigo-400" /> : <Square className="w-4 h-4" />}
                        </button>
                      </div>
                      <p className="text-slate-600 dark:text-slate-400 truncate">{item.subtitle}</p>
                      <div className="space-y-0.5 text-[11px] text-slate-700 dark:text-slate-300">
                        {item.metaLines.map((line, i) => (
                          <div key={i} className="truncate font-medium">{line}</div>
                        ))}
                      </div>
                      {renderLabelRowActions(item, svgId)}
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : displayedCustomLabels.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-400 dark:text-slate-500 border border-dashed border-slate-200 dark:border-slate-700 rounded-xl">
            No custom QR labels yet. Use the QR Label Generator above (Single or Bulk Generate) to populate this table.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 uppercase font-semibold">
                  <th className="p-3 w-10">
                    <button
                      type="button"
                      onClick={() => {
                        const allSelected = displayedCustomLabels.every((c) => selectedCustomIds.includes(c.id));
                        if (allSelected) {
                          setSelectedCustomIds((prev) => prev.filter((id) => !displayedCustomLabels.some((c) => c.id === id)));
                        } else {
                          setSelectedCustomIds((prev) => Array.from(new Set([...prev, ...displayedCustomLabels.map((c) => c.id)])));
                        }
                      }}
                      className="text-slate-500 dark:text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400"
                      aria-label="Toggle select all custom labels"
                    >
                      {displayedCustomLabels.every((c) => selectedCustomIds.includes(c.id)) ? (
                        <CheckSquare className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                      ) : (
                        <Square className="w-4 h-4" />
                      )}
                    </button>
                  </th>
                  <th className="p-3">QR</th>
                  <th className="p-3">Label Code</th>
                  <th className="p-3">Title &amp; Location</th>
                  <th className="p-3">Status</th>
                  <th className="p-3">Generated</th>
                  <th className="p-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {displayedCustomLabels.map((c) => {
                  const item = toCustomLabelItem(c);
                  const isSelected = selectedCustomIds.includes(c.id);
                  const svgId = `qr-svg-custom-${c.id}`;
                  return (
                    <tr
                      key={c.id}
                      className={
                        isSelected
                          ? 'bg-emerald-50/40 dark:bg-emerald-950/20'
                          : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/40'
                      }
                    >
                      <td className="p-3">
                        <button
                          type="button"
                          onClick={() => toggleCustomSelection(c.id)}
                          className="text-slate-500 dark:text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400"
                          aria-label={`Select ${c.code}`}
                        >
                          {isSelected ? <CheckSquare className="w-4 h-4 text-emerald-600 dark:text-emerald-400" /> : <Square className="w-4 h-4" />}
                        </button>
                      </td>
                      <td className="p-3">
                        <div className="bg-white p-1.5 rounded-lg border border-slate-200 inline-block">
                          <QRCodeSVG id={svgId} value={item.qrValue} size={52} level="M" includeMargin={false} />
                        </div>
                      </td>
                      <td className="p-3">
                        <div className="font-mono font-bold text-slate-900 dark:text-slate-100">{c.code}</div>
                        <span className="text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-400">{c.prefix}</span>
                      </td>
                      <td className="p-3">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">{c.title}</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">{c.subtitle}</div>
                      </td>
                      <td className="p-3">
                        <span className="px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold">
                          {c.badge}
                        </span>
                      </td>
                      <td className="p-3 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {c.created_at.slice(0, 10)}
                      </td>
                      <td className="p-3 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setHighResPreviewItem(item)}
                            className="px-2.5 py-1 bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 dark:hover:bg-blue-900/60 border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1"
                          >
                            <Eye className="w-3 h-3" /> Preview
                          </button>
                          <button
                            type="button"
                            onClick={() => setPrintPreviewItems([item])}
                            className="px-2.5 py-1 bg-slate-900 hover:bg-slate-800 dark:bg-slate-700 dark:hover:bg-slate-600 text-white rounded-lg text-[11px] font-semibold inline-flex items-center gap-1"
                          >
                            <Printer className="w-3 h-3" /> Print Label
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDownloadSingleSvg(svgId, item.downloadName)}
                            className="px-2.5 py-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1"
                          >
                            <Download className="w-3 h-3" /> SVG
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteCustomLabel(c.id)}
                            className="p-1 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 rounded-lg"
                            title="Remove custom label"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Print History Section */}
        <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <History className="w-4 h-4 text-slate-600 dark:text-slate-300" />
              <h4 className="font-bold text-sm text-slate-900 dark:text-slate-100">
                Print History ({printHistory.length})
              </h4>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 hidden sm:inline">
                Tracks previously printed batches and PDF exports
              </span>
            </div>
            {printHistory.length > 0 && (
              <button
                type="button"
                onClick={() => setPrintHistory([])}
                className="text-xs font-semibold text-rose-600 dark:text-rose-400 hover:underline"
              >
                Clear History
              </button>
            )}
          </div>

          {printHistory.length === 0 ? (
            <div className="p-4 text-center text-xs text-slate-400 dark:text-slate-500 bg-slate-50/70 dark:bg-slate-800/40 border border-dashed border-slate-200 dark:border-slate-700 rounded-xl">
              No print or PDF export batches recorded yet. Use Batch Print or Download as PDF to record a batch.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 uppercase font-semibold">
                    <th className="p-3">Batch ID</th>
                    <th className="p-3">Count</th>
                    <th className="p-3">Method</th>
                    <th className="p-3">Labels Summary</th>
                    <th className="p-3">Print Date</th>
                    <th className="p-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {(compact ? printHistory.slice(0, 5) : printHistory).map((entry) => (
                    <tr key={entry.batchId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="p-3 font-mono font-bold text-blue-700 dark:text-blue-400">{entry.batchId}</td>
                      <td className="p-3 font-semibold text-slate-900 dark:text-slate-100">
                        {entry.count} {entry.count === 1 ? 'label' : 'labels'}
                      </td>
                      <td className="p-3">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                            entry.method === 'PDF Export'
                              ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                              : 'bg-blue-100 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300'
                          }`}
                        >
                          {entry.method}
                        </span>
                      </td>
                      <td className="p-3 text-slate-700 dark:text-slate-300 max-w-xs truncate">{entry.summary}</td>
                      <td className="p-3 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {new Date(entry.printedAt).toLocaleString()}
                      </td>
                      <td className="p-3 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setPrintPreviewItems(entry.items)}
                            className="px-2.5 py-1 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1"
                          >
                            <Printer className="w-3 h-3" /> Reprint
                          </button>
                          <button
                            type="button"
                            disabled={exportingPdf}
                            onClick={() => handleDownloadBatchPdf(entry.items)}
                            className="px-2.5 py-1 bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1"
                          >
                            <FileDown className="w-3 h-3" /> PDF
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* High-Resolution Single QR Code Preview Modal */}
      {highResPreviewItem && (
        <div className="no-print fixed inset-0 bg-slate-900/60 dark:bg-slate-950/80 z-50 flex items-center justify-center p-4 backdrop-blur-xs">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-2xl max-h-[92vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                  High-Resolution QR Preview · {highResPreviewItem.kind}
                </span>
                <h3 className="font-bold text-lg text-slate-900 dark:text-slate-100 leading-tight mt-0.5">
                  {highResPreviewItem.title}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">{highResPreviewItem.subtitle}</p>
              </div>
              <button
                type="button"
                onClick={() => setHighResPreviewItem(null)}
                className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-lg"
                aria-label="Close Preview"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex flex-col items-center justify-center bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-2xl p-6 space-y-3">
              <div className="bg-white p-4 rounded-2xl border-2 border-slate-200 shadow-xs">
                <QRCodeSVG
                  id="qr-highres-preview-svg"
                  value={highResPreviewItem.qrValue}
                  size={272}
                  level="H"
                  includeMargin={true}
                />
              </div>
              <div className="flex items-center gap-2 text-xs">
                <span className="px-2.5 py-0.5 rounded-full bg-blue-100 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300 font-bold">
                  Error Correction: High (Level H)
                </span>
                <span className="px-2.5 py-0.5 rounded-full bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-200 font-semibold">
                  {highResPreviewItem.badge}
                </span>
              </div>
            </div>

            <div className="space-y-1.5 text-xs bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl p-3">
              {highResPreviewItem.metaLines.map((line, idx) => (
                <div key={idx} className="font-medium text-slate-700 dark:text-slate-200">{line}</div>
              ))}
              <div className="pt-2 mt-2 border-t border-slate-200 dark:border-slate-700">
                <span className="block text-[10px] font-bold uppercase text-slate-400 dark:text-slate-500 mb-1">
                  Encoded QR Payload
                </span>
                <pre className="text-[11px] font-mono text-slate-600 dark:text-slate-300 whitespace-pre-wrap break-all">
                  {highResPreviewItem.qrValue}
                </pre>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => handleDownloadSingleSvg('qr-highres-preview-svg', `${highResPreviewItem.downloadName}_HiRes`)}
                className="px-3.5 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download Hi-Res SVG</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = highResPreviewItem;
                  setHighResPreviewItem(null);
                  setPrintPreviewItems([target]);
                }}
                className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Open in Print Sheet</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Printable Label Sheet / Batch Print Modal */}
      {printPreviewItems && (
        <div className="print-modal-backdrop fixed inset-0 bg-slate-900/60 dark:bg-slate-950/80 z-50 flex items-center justify-center p-4 backdrop-blur-xs">
          <div className="print-modal-panel bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="no-print p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-800/70">
              <div>
                <h3 className="font-bold text-base text-slate-900 dark:text-slate-100">
                  Batch QR Label Sheet ({printPreviewItems.length} {printPreviewItems.length === 1 ? 'label' : 'labels'})
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Formatted simultaneously on a single printable sheet for thermal badge printers or A4/Letter label sheets
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={exportingPdf}
                  onClick={() => handleDownloadBatchPdf(printPreviewItems)}
                  className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <FileDown className="w-4 h-4" />
                  <span>{exportingPdf ? 'Exporting...' : 'Download as PDF'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => triggerBrowserPrint(printPreviewItems)}
                  className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Printer className="w-4 h-4" />
                  <span>Print Now</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPrintPreviewItems(null)}
                  className="p-2 text-slate-500 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-xl"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="overflow-y-auto p-6 bg-slate-100 dark:bg-slate-950/70 print-modal-panel">
              <div id="qr-print-sheet" className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-slate-900">
                {printPreviewItems.map((item) => (
                  <div
                    key={item.key}
                    className="bg-white border-2 border-slate-800 rounded-xl p-4 flex items-center gap-4 break-inside-avoid"
                  >
                    <div className="p-1.5 border border-slate-200 rounded-lg bg-white shrink-0">
                      <QRCodeSVG value={item.qrValue} size={116} level="M" includeMargin={false} />
                    </div>
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-blue-700">
                          CareLine HMS · {item.kind}
                        </span>
                        <span className="text-[10px] font-bold px-1.5 py-0.5 border border-slate-300 rounded text-slate-700">
                          {item.badge}
                        </span>
                      </div>
                      <h4 className="font-bold text-base text-slate-900 leading-tight">{item.title}</h4>
                      <p className="text-xs font-semibold text-slate-600">{item.subtitle}</p>
                      <div className="pt-1 border-t border-slate-200 space-y-0.5 text-xs text-slate-800">
                        {item.metaLines.map((line, idx) => (
                          <div key={idx} className="truncate">{line}</div>
                        ))}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
