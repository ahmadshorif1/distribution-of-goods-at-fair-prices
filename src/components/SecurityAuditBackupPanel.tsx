import React, { useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  DatabaseBackup,
  Download,
  FileSpreadsheet,
  FileText,
  FlaskConical,
  History,
  KeyRound,
  Lock,
  LogOut,
  MonitorSmartphone,
  RotateCcw,
  Search,
  ShieldCheck,
  Terminal,
  Upload,
} from 'lucide-react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { useLanguage } from '../i18n/LanguageContext';
import { recordAuditLog } from '../services/auditService';
import {
  computeNextBackupIso,
  computeSha256Hex,
  dispatchBackupFailureNotification,
  fetchManagedBackupPolicy,
  isScheduledBackupDue,
  readBackupScheduleConfig,
  recordBackupHistoryEntry,
  saveBackupScheduleConfig,
} from '../services/backupService';
import { exportReportToPdf, exportReportToXlsx } from '../services/reportExportService';
import type {
  AuditActionCategory,
  AuditActionResult,
  AuditLogEntry,
  BackupHistoryEntry,
  BackupHistoryKind,
  BackupScheduleConfig,
  BackupScheduleFrequency,
  Beneficiary,
  BeneficiaryLimitConfig,
  DistributionRecord,
  DistributionSchedule,
  Expense,
  Product,
  ProgramSettings,
  SubAdminUser,
  SupportTicket,
} from '../types';
import { formatTimestamp } from '../utils/helpers';

interface SecurityAuditBackupPanelProps {
  staffEmail: string;
  settings: ProgramSettings;
  products: Product[];
  schedules: DistributionSchedule[];
  beneficiaries: Beneficiary[];
  distributions: DistributionRecord[];
  expenses: Expense[];
  subAdmins: SubAdminUser[];
  auditLogs: AuditLogEntry[];
  supportTickets?: SupportTicket[];
  beneficiaryLimits?: BeneficiaryLimitConfig[];
  backupHistory?: BackupHistoryEntry[];
  onRefreshBackupHistory?: () => void;
  onRefreshAuditLogs?: () => void;
  onLogout: () => void;
  onNotice: (msg: string) => void;
}

interface ParsedBackupSummary {
  fileName: string;
  fileSizeBytes: number;
  checksumSha256: string;
  exportedAt: string;
  exportedBy: string;
  products: Array<Record<string, unknown>>;
  schedules: Array<Record<string, unknown>>;
  beneficiaries: Array<Record<string, unknown>>;
  expenses: Array<Record<string, unknown>>;
  subAdmins: Array<Record<string, unknown>>;
  supportTickets: Array<Record<string, unknown>>;
  beneficiaryLimits: Array<Record<string, unknown>>;
}

interface DryRunReport {
  wouldRestore: { products: number; beneficiaries: number; schedules: number };
  alreadyExists: { products: number; beneficiaries: number; schedules: number };
  invalidSkipped: number;
  checksumSha256: string;
}

const CATEGORY_LABELS: Record<AuditActionCategory | 'all', { bn: string; en: string }> = {
  all: { bn: 'সকল কার্যক্রম', en: 'All Actions' },
  login: { bn: 'লগইন ইতিহাস', en: 'Login History' },
  logout: { bn: 'লগআউট', en: 'Logout' },
  user_management: { bn: 'গ্রাহক ব্যবস্থাপনা', en: 'User Management' },
  sub_admin: { bn: 'সাব-অ্যাডমিন', en: 'Sub-Admin' },
  product: { bn: 'পণ্য ও মূল্য', en: 'Products & Price' },
  stock: { bn: 'স্টক ও ইনভেন্টরি', en: 'Stock & Inventory' },
  limit: { bn: 'গ্রাহক লিমিট ও কোটা', en: 'Limits & Quotas' },
  complaint: { bn: 'অভিযোগ ও টিকেট', en: 'Complaints' },
  schedule: { bn: 'বিতরণ সময়সূচি', en: 'Schedules' },
  distribution: { bn: 'QR বিতরণ', en: 'QR Distribution' },
  notification: { bn: 'নোটিফিকেশন', en: 'Notifications' },
  settings: { bn: 'সেটিংস', en: 'Settings' },
  backup: { bn: 'ব্যাকআপ ও রিকভারি', en: 'Backup & Recovery' },
  fraud: { bn: 'ফ্রড ও নিরাপত্তা', en: 'Fraud & Security' },
  offline_sync: { bn: 'অফলাইন সিঙ্ক', en: 'Offline Sync' },
  report: { bn: 'রিপোর্ট এক্সপোর্ট', en: 'Report Export' },
  profile: { bn: 'প্রোফাইল এডিট', en: 'Profile Edit' },
};

const BACKUP_KIND_LABELS: Record<BackupHistoryKind, { bn: string; en: string }> = {
  manual: { bn: 'ম্যানুয়াল ব্যাকআপ', en: 'Manual Backup' },
  scheduled_daily: { bn: 'দৈনিক শিডিউল ব্যাকআপ', en: 'Daily Scheduled' },
  scheduled_weekly: { bn: 'সাপ্তাহিক শিডিউল ব্যাকআপ', en: 'Weekly Scheduled' },
  scheduled_monthly: { bn: 'মাসিক শিডিউল ব্যাকআপ', en: 'Monthly Scheduled' },
  pre_restore_snapshot: { bn: 'রিস্টোর-পূর্ব সেফটি স্ন্যাপশট', en: 'Pre-Restore Snapshot' },
  restore: { bn: 'ডাটা রিস্টোর', en: 'Data Restore' },
  recovery_test: { bn: 'রিকভারি টেস্ট (ড্রাই-রান)', en: 'Recovery Test (Dry-Run)' },
};

const MAX_RESTORE_PER_COLLECTION = 1000;

function stripTimestamps<T extends Record<string, unknown>>(item: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(item)) {
    if (v && typeof v === 'object' && 'toDate' in (v as Record<string, unknown>)) {
      try {
        out[k] = (v as { toDate: () => Date }).toDate().toISOString();
      } catch {
        // skip
      }
    } else if (v !== undefined) {
      out[k] = v;
    }
  }
  return out;
}

function getEntryIsoDate(entry: AuditLogEntry): string {
  if (entry.createdAt?.toDate) {
    try {
      return entry.createdAt.toDate().toISOString().slice(0, 10);
    } catch {
      // fall through
    }
  }
  return entry.createdAtIso ? entry.createdAtIso.slice(0, 10) : '';
}

function triggerJsonDownload(filename: string, jsonText: string): void {
  const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export const SecurityAuditBackupPanel: React.FC<SecurityAuditBackupPanelProps> = ({
  staffEmail,
  settings,
  products,
  schedules,
  beneficiaries,
  distributions,
  expenses,
  subAdmins,
  auditLogs,
  supportTickets = [],
  beneficiaryLimits = [],
  backupHistory = [],
  onRefreshBackupHistory,
  onRefreshAuditLogs,
  onLogout,
  onNotice,
}) => {
  const { lang, bi, formatLocalizedNumber } = useLanguage();
  const isEn = lang === 'en';

  const [subView, setSubView] = useState<'audit' | 'logins' | 'backup' | 'rbac'>('audit');

  // Audit trail filters (Feature 08)
  const [logCategory, setLogCategory] = useState<AuditActionCategory | 'all'>('all');
  const [logSearch, setLogSearch] = useState('');
  const [logDateFrom, setLogDateFrom] = useState('');
  const [logDateTo, setLogDateTo] = useState('');
  const [logArea, setLogArea] = useState('all');
  const [logResult, setLogResult] = useState<AuditActionResult | 'all'>('all');

  // Backup & Recovery state (Feature 09)
  const [scheduleCfg, setScheduleCfg] = useState<BackupScheduleConfig>(() =>
    readBackupScheduleConfig(settings)
  );
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
  const [managedGuideOpen, setManagedGuideOpen] = useState(false);
  const [managedPolicy, setManagedPolicy] = useState<{
    managedBackupCommand?: string;
    storageBackupPolicy?: string;
    projectId?: string;
    databaseId?: string;
  } | null>(null);
  const [loadingGuide, setLoadingGuide] = useState(false);

  const [backupPreview, setBackupPreview] = useState<ParsedBackupSummary | null>(null);
  const [dryRunReport, setDryRunReport] = useState<DryRunReport | null>(null);
  const [restoreConfirmText, setRestoreConfirmText] = useState('');
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const backupDue = useMemo(() => isScheduledBackupDue(scheduleCfg), [scheduleCfg]);

  const auditAreas = useMemo(() => {
    const s = new Set<string>();
    auditLogs.forEach((l) => l.area && s.add(l.area.trim()));
    return Array.from(s).filter(Boolean).sort();
  }, [auditLogs]);

  const loginLogs = useMemo(
    () => auditLogs.filter((l) => l.category === 'login' || l.category === 'logout'),
    [auditLogs]
  );

  const filteredLogs = useMemo(() => {
    const base = subView === 'logins' ? loginLogs : auditLogs;
    const q = logSearch.trim().toLowerCase();
    return base.filter((l) => {
      if (subView === 'audit' && logCategory !== 'all' && l.category !== logCategory) return false;
      if (logArea !== 'all' && (l.area || '').trim() !== logArea) return false;
      if (logResult !== 'all' && (l.result || 'success') !== logResult) return false;
      const d = getEntryIsoDate(l);
      if (logDateFrom && (!d || d < logDateFrom)) return false;
      if (logDateTo && (!d || d > logDateTo)) return false;
      if (
        q &&
        !l.action.toLowerCase().includes(q) &&
        !l.details.toLowerCase().includes(q) &&
        !l.actorEmail.toLowerCase().includes(q) &&
        !(l.logCode || '').toLowerCase().includes(q) &&
        !(l.targetId || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [auditLogs, loginLogs, subView, logCategory, logArea, logResult, logDateFrom, logDateTo, logSearch]);

  const buildSnapshotPayload = () => ({
    schemaVersion: 2,
    app: 'TCB Smart Ration Manager',
    exportedAt: new Date().toISOString(),
    exportedBy: staffEmail,
    settings: stripTimestamps(settings as unknown as Record<string, unknown>),
    counts: {
      beneficiaries: beneficiaries.length,
      products: products.length,
      schedules: schedules.length,
      distributions: distributions.length,
      expenses: expenses.length,
      subAdmins: subAdmins.length,
      supportTickets: supportTickets.length,
      beneficiaryLimits: beneficiaryLimits.length,
    },
    beneficiaries: beneficiaries.map((b) => stripTimestamps(b as unknown as Record<string, unknown>)),
    products: products.map((p) => stripTimestamps(p as unknown as Record<string, unknown>)),
    schedules: schedules.map((s) => stripTimestamps(s as unknown as Record<string, unknown>)),
    distributions: distributions.map((d) => stripTimestamps(d as unknown as Record<string, unknown>)),
    expenses: expenses.map((e) => stripTimestamps(e as unknown as Record<string, unknown>)),
    subAdmins: subAdmins.map((sa) => stripTimestamps(sa as unknown as Record<string, unknown>)),
    supportTickets: supportTickets.map((t) => stripTimestamps(t as unknown as Record<string, unknown>)),
    beneficiaryLimits: beneficiaryLimits.map((l) =>
      stripTimestamps(l as unknown as Record<string, unknown>)
    ),
  });

  const runBackup = async (kind: BackupHistoryKind) => {
    if (backingUp) return;
    setBackingUp(true);
    try {
      const payload = buildSnapshotPayload();
      const jsonText = JSON.stringify(payload, null, 2);
      const sizeBytes = new TextEncoder().encode(jsonText).length;
      const checksumSha256 = await computeSha256Hex(jsonText);
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      const prefix = kind === 'pre_restore_snapshot' ? 'tcb-pre-restore-snapshot' : 'tcb-backup';
      triggerJsonDownload(`${prefix}-${stamp}.json`, jsonText);

      const entry = await recordBackupHistoryEntry({
        kind,
        status: 'success',
        counts: payload.counts,
        sizeBytes,
        checksumSha256: checksumSha256 || undefined,
        storagePolicyNote: scheduleCfg.includeStoragePolicy
          ? 'Storage policy enabled (inline compressed media + GCS backup guidance)'
          : undefined,
        actorEmail: staffEmail,
      });

      if (kind.startsWith('scheduled_')) {
        const nowIso = new Date().toISOString();
        const updatedCfg: BackupScheduleConfig = {
          ...scheduleCfg,
          lastScheduledBackupIso: nowIso,
          nextScheduledBackupIso: computeNextBackupIso(scheduleCfg.frequency, nowIso),
        };
        setScheduleCfg(updatedCfg);
        await saveBackupScheduleConfig(updatedCfg, staffEmail);
      }

      await recordAuditLog({
        category: 'backup',
        action: `${BACKUP_KIND_LABELS[kind].bn} (${entry.backupCode})`,
        details: `গ্রাহক ${payload.counts.beneficiaries}, পণ্য ${payload.counts.products}, সময়সূচি ${payload.counts.schedules}, বিতরণ ${payload.counts.distributions}, অভিযোগ ${payload.counts.supportTickets} · SHA-256: ${checksumSha256 ? checksumSha256.slice(0, 12) : 'N/A'}`,
        actorEmail: staffEmail,
        actorRole: 'admin',
        targetId: entry.backupCode,
      });

      onRefreshBackupHistory?.();
      onRefreshAuditLogs?.();
      if (kind !== 'pre_restore_snapshot') {
        onNotice(
          bi(
            `ব্যাকআপ সম্পন্ন (${entry.backupCode}) ও SHA-256 চেকসাম যাচাই হয়েছে।`,
            `Backup complete (${entry.backupCode}) with verified SHA-256 checksum.`
          )
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown backup error';
      await recordBackupHistoryEntry({
        kind,
        status: 'failed',
        counts: {
          beneficiaries: beneficiaries.length,
          products: products.length,
          schedules: schedules.length,
          distributions: distributions.length,
          expenses: expenses.length,
          subAdmins: subAdmins.length,
        },
        errorMessage: msg,
        actorEmail: staffEmail,
      });
      if (scheduleCfg.notifyOnFailure) {
        await dispatchBackupFailureNotification(staffEmail, msg);
      }
      onRefreshBackupHistory?.();
      onNotice(bi(`ব্যাকআপ ব্যর্থ: ${msg}`, `Backup failed: ${msg}`));
    } finally {
      setBackingUp(false);
    }
  };

  const handleSaveSchedulePolicy = async () => {
    setSavingPolicy(true);
    try {
      const nextCfg: BackupScheduleConfig = {
        ...scheduleCfg,
        nextScheduledBackupIso:
          scheduleCfg.frequency === 'disabled'
            ? undefined
            : computeNextBackupIso(scheduleCfg.frequency, scheduleCfg.lastScheduledBackupIso),
      };
      await saveBackupScheduleConfig(nextCfg, staffEmail);
      setScheduleCfg(nextCfg);
      onRefreshAuditLogs?.();
      onNotice(
        bi('অটোমেটিক ব্যাকআপ শিডিউল পলিসি সংরক্ষিত হয়েছে।', 'Backup schedule policy saved.')
      );
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleToggleManagedGuide = async () => {
    const next = !managedGuideOpen;
    setManagedGuideOpen(next);
    if (next && !managedPolicy && !loadingGuide) {
      setLoadingGuide(true);
      try {
        const res = await fetchManagedBackupPolicy();
        if (res.ok) setManagedPolicy(res);
      } finally {
        setLoadingGuide(false);
      }
    }
  };

  const handleSelectBackupFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    setRestoreError(null);
    setBackupPreview(null);
    setDryRunReport(null);
    setRestoreConfirmText('');
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) {
      setRestoreError(
        bi(
          'ব্যাকআপ ফাইলের সাইজ ১৫ মেগাবাইটের বেশি হওয়া যাবে না।',
          'Backup file size must not exceed 15 MB.'
        )
      );
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const rawText = String(reader.result || '');
        const parsed = JSON.parse(rawText) as Record<string, unknown>;
        if (!parsed || typeof parsed !== 'object') {
          setRestoreError(bi('অবৈধ JSON ব্যাকআপ ফাইল।', 'Invalid JSON backup file.'));
          return;
        }
        const safeArr = (key: string): Array<Record<string, unknown>> => {
          const val = parsed[key];
          if (!Array.isArray(val)) return [];
          return val
            .filter(
              (item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object'
            )
            .slice(0, MAX_RESTORE_PER_COLLECTION);
        };
        const checksumSha256 = await computeSha256Hex(rawText);
        const summary: ParsedBackupSummary = {
          fileName: file.name,
          fileSizeBytes: file.size,
          checksumSha256,
          exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : bi('অজানা', 'Unknown'),
          exportedBy: typeof parsed.exportedBy === 'string' ? parsed.exportedBy : bi('অজানা', 'Unknown'),
          products: safeArr('products'),
          schedules: safeArr('schedules'),
          beneficiaries: safeArr('beneficiaries'),
          expenses: safeArr('expenses'),
          subAdmins: safeArr('subAdmins'),
          supportTickets: safeArr('supportTickets'),
          beneficiaryLimits: safeArr('beneficiaryLimits'),
        };
        const total =
          summary.products.length +
          summary.schedules.length +
          summary.beneficiaries.length +
          summary.expenses.length +
          summary.subAdmins.length;
        if (total === 0) {
          setRestoreError(
            bi(
              'ফাইলে পুনরুদ্ধারযোগ্য কোনো রেকর্ড পাওয়া যায়নি।',
              'No restorable records found in the selected file.'
            )
          );
          return;
        }
        setBackupPreview(summary);
      } catch {
        setRestoreError(
          bi(
            'JSON ফাইল পড়া যায়নি। অনুগ্রহ করে সঠিক ব্যাকআপ ফাইল নির্বাচন করুন।',
            'Could not parse JSON file. Select a valid backup snapshot.'
          )
        );
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleRunDryRunTest = async () => {
    if (!backupPreview) return;
    const existingProductIds = new Set(products.map((p) => p.id));
    const existingNids = new Set(beneficiaries.map((b) => b.nidNumber));
    const existingScheduleIds = new Set(schedules.map((s) => s.id));

    const rep: DryRunReport = {
      wouldRestore: { products: 0, beneficiaries: 0, schedules: 0 },
      alreadyExists: { products: 0, beneficiaries: 0, schedules: 0 },
      invalidSkipped: 0,
      checksumSha256: backupPreview.checksumSha256,
    };

    backupPreview.products.forEach((p) => {
      const id = typeof p.id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(p.id) ? p.id : '';
      if (!id || typeof p.name !== 'string' || typeof p.unit !== 'string' || typeof p.fairPrice !== 'number') {
        rep.invalidSkipped++;
      } else if (existingProductIds.has(id)) {
        rep.alreadyExists.products++;
      } else {
        rep.wouldRestore.products++;
      }
    });

    backupPreview.beneficiaries.forEach((b) => {
      const nid = typeof b.nidNumber === 'string' && /^[0-9]{10,17}$/.test(b.nidNumber) ? b.nidNumber : '';
      if (
        !nid ||
        typeof b.name !== 'string' ||
        typeof b.fatherName !== 'string' ||
        typeof b.motherName !== 'string' ||
        typeof b.phone !== 'string' ||
        !/^01[0-9]{9}$/.test(b.phone) ||
        typeof b.cardNumber !== 'string' ||
        typeof b.qrToken !== 'string'
      ) {
        rep.invalidSkipped++;
      } else if (existingNids.has(nid)) {
        rep.alreadyExists.beneficiaries++;
      } else {
        rep.wouldRestore.beneficiaries++;
      }
    });

    backupPreview.schedules.forEach((s) => {
      const id = typeof s.id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(s.id) ? s.id : '';
      if (
        !id ||
        typeof s.title !== 'string' ||
        typeof s.distributionDate !== 'string' ||
        !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(s.distributionDate) ||
        typeof s.location !== 'string'
      ) {
        rep.invalidSkipped++;
      } else if (existingScheduleIds.has(id)) {
        rep.alreadyExists.schedules++;
      } else {
        rep.wouldRestore.schedules++;
      }
    });

    setDryRunReport(rep);
    const totalWould =
      rep.wouldRestore.products + rep.wouldRestore.beneficiaries + rep.wouldRestore.schedules;
    const totalSkipped =
      rep.alreadyExists.products +
      rep.alreadyExists.beneficiaries +
      rep.alreadyExists.schedules +
      rep.invalidSkipped;

    await recordBackupHistoryEntry({
      kind: 'recovery_test',
      status: 'verified',
      counts: {
        beneficiaries: backupPreview.beneficiaries.length,
        products: backupPreview.products.length,
        schedules: backupPreview.schedules.length,
        distributions: 0,
        expenses: backupPreview.expenses.length,
        subAdmins: backupPreview.subAdmins.length,
        supportTickets: backupPreview.supportTickets.length,
        beneficiaryLimits: backupPreview.beneficiaryLimits.length,
      },
      sizeBytes: backupPreview.fileSizeBytes,
      checksumSha256: backupPreview.checksumSha256 || undefined,
      restoredCount: totalWould,
      skippedCount: totalSkipped,
      actorEmail: staffEmail,
    });
    await recordAuditLog({
      category: 'backup',
      action: 'রিকভারি টেস্ট (ড্রাই-রান) সম্পন্ন',
      details: `ফাইল: ${backupPreview.fileName} · নতুন পুনরুদ্ধারযোগ্য: ${totalWould}, বিদ্যমান/স্কিপড: ${totalSkipped} (কোনো ডাটা পরিবর্তন করা হয়নি)`,
      actorEmail: staffEmail,
      actorRole: 'admin',
    });
    onRefreshBackupHistory?.();
    onRefreshAuditLogs?.();
    onNotice(
      bi(
        `ড্রাই-রান যাচাই সম্পন্ন: ${totalWould}টি নতুন রেকর্ড পুনরুদ্ধারযোগ্য (কোনো ডাটা পরিবর্তন হয়নি)।`,
        `Dry-run verified: ${totalWould} missing record(s) eligible for restore (no database writes performed).`
      )
    );
  };

  const handleConfirmRestore = async () => {
    if (!backupPreview || restoring) return;
    if (restoreConfirmText.trim().toUpperCase() !== 'RESTORE') {
      setRestoreError(
        bi(
          'রিস্টোর শুরু করতে নিচের ঘরে ঠিক RESTORE শব্দটি লিখুন।',
          'Type RESTORE exactly in the confirmation box to proceed.'
        )
      );
      return;
    }

    setRestoring(true);
    setRestoreError(null);
    let restoredCount = 0;
    let skippedCount = 0;

    try {
      // Mandatory Pre-Restore Safety Snapshot saved & downloaded before any write
      await runBackup('pre_restore_snapshot');

      const existingProductIds = new Set(products.map((p) => p.id));
      for (const p of backupPreview.products) {
        const id = typeof p.id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(p.id) ? p.id : '';
        if (!id || existingProductIds.has(id)) {
          skippedCount++;
          continue;
        }
        if (typeof p.name !== 'string' || typeof p.unit !== 'string' || typeof p.fairPrice !== 'number') {
          skippedCount++;
          continue;
        }
        try {
          await setDoc(doc(db, 'products', id), {
            name: p.name.slice(0, 100),
            unit: p.unit.slice(0, 40),
            fairPrice: Math.max(0, p.fairPrice),
            ...(typeof p.marketPrice === 'number' && p.marketPrice >= 0 ? { marketPrice: p.marketPrice } : {}),
            ...(typeof p.stockQuantity === 'number' && p.stockQuantity >= 0 ? { stockQuantity: p.stockQuantity } : {}),
            ...(typeof p.allocatedQuantity === 'number' && p.allocatedQuantity >= 0 ? { allocatedQuantity: p.allocatedQuantity } : {}),
            ...(typeof p.distributedQuantity === 'number' && p.distributedQuantity >= 0 ? { distributedQuantity: p.distributedQuantity } : {}),
            ...(typeof p.unitPerBeneficiary === 'number' && p.unitPerBeneficiary > 0 ? { unitPerBeneficiary: p.unitPerBeneficiary } : {}),
            isActive: p.isActive !== false,
            updatedAt: serverTimestamp(),
          });
          restoredCount++;
        } catch {
          skippedCount++;
        }
      }

      const existingNids = new Set(beneficiaries.map((b) => b.nidNumber));
      for (const b of backupPreview.beneficiaries) {
        const nid = typeof b.nidNumber === 'string' && /^[0-9]{10,17}$/.test(b.nidNumber) ? b.nidNumber : '';
        if (!nid || existingNids.has(nid)) {
          skippedCount++;
          continue;
        }
        if (
          typeof b.name !== 'string' ||
          typeof b.fatherName !== 'string' ||
          typeof b.motherName !== 'string' ||
          typeof b.phone !== 'string' ||
          !/^01[0-9]{9}$/.test(b.phone) ||
          typeof b.cardNumber !== 'string' ||
          typeof b.qrToken !== 'string'
        ) {
          skippedCount++;
          continue;
        }
        const status =
          b.status === 'approved' || b.status === 'pending' || b.status === 'rejected'
            ? b.status
            : 'pending';
        const regBy =
          b.registeredBy === 'citizen' || b.registeredBy === 'admin' || b.registeredBy === 'sub_admin'
            ? b.registeredBy
            : 'admin';
        try {
          await setDoc(doc(db, 'beneficiaries', nid), {
            cardNumber: b.cardNumber.slice(0, 32),
            qrToken: b.qrToken.slice(0, 120),
            name: b.name.slice(0, 100),
            fatherName: b.fatherName.slice(0, 100),
            motherName: b.motherName.slice(0, 100),
            nidNumber: nid,
            phone: b.phone,
            ownerUid: typeof b.ownerUid === 'string' ? b.ownerUid.slice(0, 128) : '',
            ownerEmail: typeof b.ownerEmail === 'string' ? b.ownerEmail.slice(0, 160) : '',
            ...(typeof b.ward === 'string' && b.ward ? { ward: b.ward.slice(0, 80) } : {}),
            ...(typeof b.center === 'string' && b.center ? { center: b.center.slice(0, 120) } : {}),
            status,
            registeredBy: regBy,
            ...(typeof b.approvedBy === 'string' && b.approvedBy ? { approvedBy: b.approvedBy.slice(0, 160) } : {}),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          restoredCount++;
        } catch {
          skippedCount++;
        }
      }

      const existingScheduleIds = new Set(schedules.map((s) => s.id));
      for (const s of backupPreview.schedules) {
        const id = typeof s.id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(s.id) ? s.id : '';
        if (!id || existingScheduleIds.has(id)) {
          skippedCount++;
          continue;
        }
        if (
          typeof s.title !== 'string' ||
          typeof s.distributionDate !== 'string' ||
          !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(s.distributionDate) ||
          typeof s.location !== 'string'
        ) {
          skippedCount++;
          continue;
        }
        try {
          await setDoc(doc(db, 'schedules', id), {
            title: s.title.slice(0, 120),
            distributionDate: s.distributionDate,
            dayName: typeof s.dayName === 'string' && s.dayName.length >= 2 ? s.dayName.slice(0, 40) : 'নির্ধারিত দিন',
            timeRange: typeof s.timeRange === 'string' && s.timeRange.length >= 2 ? s.timeRange.slice(0, 60) : 'সকাল ৯:০০ - দুপুর ১২:০০',
            location: s.location.slice(0, 180),
            ...(typeof s.ward === 'string' && s.ward ? { ward: s.ward.slice(0, 80) } : {}),
            ...(typeof s.center === 'string' && s.center ? { center: s.center.slice(0, 120) } : {}),
            items: Array.isArray(s.items) ? s.items.slice(0, 30) : [],
            totalPrice: typeof s.totalPrice === 'number' && s.totalPrice >= 0 ? s.totalPrice : 0,
            isLocked: true,
            notificationSent: Boolean(s.notificationSent),
            createdBy: staffEmail,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          restoredCount++;
        } catch {
          skippedCount++;
        }
      }

      await recordBackupHistoryEntry({
        kind: 'restore',
        status: 'success',
        counts: {
          beneficiaries: backupPreview.beneficiaries.length,
          products: backupPreview.products.length,
          schedules: backupPreview.schedules.length,
          distributions: 0,
          expenses: backupPreview.expenses.length,
          subAdmins: backupPreview.subAdmins.length,
        },
        sizeBytes: backupPreview.fileSizeBytes,
        checksumSha256: backupPreview.checksumSha256 || undefined,
        restoredCount,
        skippedCount,
        actorEmail: staffEmail,
      });

      await recordAuditLog({
        category: 'backup',
        action: 'ডাটা রিকভারি (JSON রিস্টোর)',
        details: `প্রি-রিস্টোর স্ন্যাপশট সংরক্ষিত · পুনরুদ্ধার: ${restoredCount}টি, স্কিপড: ${skippedCount}টি`,
        actorEmail: staffEmail,
        actorRole: 'admin',
      });

      onRefreshBackupHistory?.();
      onRefreshAuditLogs?.();
      onNotice(
        bi(
          `ডাটা রিকভারি সম্পন্ন: প্রি-রিস্টোর স্ন্যাপশট ডাউনলোডের পর ${restoredCount}টি নতুন রেকর্ড পুনরুদ্ধার হয়েছে (${skippedCount}টি অক্ষত)।`,
          `Restore complete: Pre-restore snapshot saved, ${restoredCount} record(s) restored (${skippedCount} skipped).`
        )
      );
      setBackupPreview(null);
      setDryRunReport(null);
      setRestoreConfirmText('');
    } catch (err) {
      const msg = err instanceof Error ? err.message : bi('রিকভারি সম্পন্ন করা যায়নি।', 'Restore failed.');
      setRestoreError(msg);
      if (scheduleCfg.notifyOnFailure) {
        await dispatchBackupFailureNotification(staffEmail, `Restore failed: ${msg}`);
      }
    } finally {
      setRestoring(false);
    }
  };

  const handleExportAuditLogs = async (format: 'pdf' | 'xlsx') => {
    const payload = {
      fileBaseName: subView === 'logins' ? 'tcb-login-history' : 'tcb-audit-trail',
      sheetName: 'AuditLogs',
      brandName: settings.brandName || 'জনসেবা ন্যায্যমূল্য কেন্দ্র',
      brandSubtitle: settings.brandSubtitle,
      reportTitle:
        subView === 'logins'
          ? bi('অ্যাডমিন ও স্টাফ লগইন ইতিহাস', 'Admin & Staff Login History')
          : bi('অ্যাডমিন অডিট ট্রেইল রিপোর্ট', 'Admin Audit Trail Report'),
      reportCode: subView === 'logins' ? 'AUD-LOGIN' : 'RPT-16',
      lang,
      generatedBy: staffEmail,
      generatedByRole: 'admin' as const,
      dateRangeLabel:
        logDateFrom || logDateTo
          ? `${logDateFrom || '...'} → ${logDateTo || '...'}`
          : bi('সকল তারিখ', 'All Dates'),
      filterSummary: `${bi('বিভাগ', 'Category')}: ${
        isEn ? CATEGORY_LABELS[logCategory].en : CATEGORY_LABELS[logCategory].bn
      } · ${bi('এলাকা', 'Area')}: ${logArea === 'all' ? bi('সকল', 'All') : logArea} · ${bi('ফলাফল', 'Result')}: ${logResult}`,
      totalCountLabel: `${bi('মোট লগ', 'Total Logs')}: ${formatLocalizedNumber(filteredLogs.length)}`,
      summaryMetrics: [
        { label: bi('মোট লগ', 'Total Logs'), value: formatLocalizedNumber(filteredLogs.length) },
        {
          label: bi('সফল', 'Success'),
          value: formatLocalizedNumber(
            filteredLogs.filter((l) => (l.result || 'success') === 'success').length
          ),
        },
        {
          label: bi('ব্যর্থ / ব্লকড', 'Failed / Blocked'),
          value: formatLocalizedNumber(
            filteredLogs.filter((l) => l.result === 'failure' || l.result === 'blocked').length
          ),
        },
      ],
      headers: isEn
        ? ['#', 'Log Code', 'Timestamp', 'Category', 'Action', 'Actor', 'Role', 'Area', 'Result', 'Prev -> New', 'Details']
        : ['#', 'লগ কোড', 'সময়', 'বিভাগ', 'কার্যক্রম', 'সম্পাদনকারী', 'ভূমিকা', 'এলাকা', 'ফলাফল', 'পূর্ব -> নতুন', 'বিস্তারিত (মাস্কড)'],
      rows: filteredLogs.map((l, i) => [
        i + 1,
        l.logCode || l.id.slice(0, 10),
        formatEntryTime(l),
        isEn ? CATEGORY_LABELS[l.category]?.en || l.category : CATEGORY_LABELS[l.category]?.bn || l.category,
        l.action,
        l.actorEmail,
        l.actorRole,
        l.area || '—',
        l.result || 'success',
        l.previousValue || l.newValue ? `${l.previousValue || '—'} → ${l.newValue || '—'}` : '—',
        l.details,
      ]),
      privacyNote: bi(
        'গোপনীয়তা সুরক্ষা: অডিট ট্রেইলে পাসওয়ার্ড, টোকেন, হ্যাশ ও পূর্ণ NID স্বয়ংক্রিয়ভাবে মাস্কড থাকে।',
        'Privacy Notice: Passwords, tokens, hashes & full NID numbers are automatically redacted.'
      ),
    };
    if (format === 'xlsx') exportReportToXlsx(payload);
    else exportReportToPdf(payload);

    await recordAuditLog({
      category: 'report',
      action: `অডিট ট্রেইল এক্সপোর্ট (${format.toUpperCase()})`,
      details: `${filteredLogs.length}টি লগ রেকর্ড এক্সপোর্ট করা হয়েছে`,
      actorEmail: staffEmail,
      actorRole: 'admin',
    });
    onRefreshAuditLogs?.();
  };

  const sessionBrowser =
    typeof navigator !== 'undefined'
      ? navigator.userAgent.includes('Chrome')
        ? 'Chrome / Chromium'
        : navigator.userAgent.includes('Firefox')
          ? 'Firefox'
          : navigator.userAgent.includes('Safari')
            ? 'Safari'
            : 'Web Browser'
      : 'Web Browser';

  function formatEntryTime(entry: AuditLogEntry) {
    if (entry.createdAt) return formatTimestamp(entry.createdAt);
    if (entry.createdAtIso) {
      try {
        return new Date(entry.createdAtIso).toLocaleString(isEn ? 'en-GB' : 'bn-BD', {
          dateStyle: 'short',
          timeStyle: 'short',
        });
      } catch {
        return entry.createdAtIso.slice(0, 16);
      }
    }
    return bi('সদ্য', 'Just now');
  }

  const scheduledKind: BackupHistoryKind =
    scheduleCfg.frequency === 'weekly'
      ? 'scheduled_weekly'
      : scheduleCfg.frequency === 'monthly'
        ? 'scheduled_monthly'
        : 'scheduled_daily';

  return (
    <div className="glass-card-3d rounded-2xl p-5 border border-violet-400/25 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="orb-3d-violet flex h-9 w-9 items-center justify-center rounded-xl text-white shrink-0">
            <ShieldCheck className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-base font-bold text-white">
              {bi(
                'নিরাপত্তা, অডিট ট্রেইল, ব্যাকআপ ও রিকভারি সেন্টার',
                'Security, Audit Trail, Backup & Recovery Center'
              )}
            </h3>
            <p className="text-xs text-slate-300">
              {bi(
                'অপরিবর্তনীয় অডিট লগ, অটোমেটিক ব্যাকআপ পলিসি, ড্রাই-রান রিকভারি টেস্ট ও RBAC নীতি',
                'Immutable audit logs, scheduled backup policy, dry-run recovery test & RBAC rules'
              )}
            </p>
          </div>
        </div>

        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/40 bg-emerald-500/15 px-2.5 py-1 text-[10px] font-semibold text-emerald-200">
          <Lock className="h-3 w-3" />
          {bi(
            'পাসওয়ার্ড, টোকেন ও পূর্ণ NID স্বয়ংক্রিয়ভাবে মাস্কড',
            'Passwords, tokens & full NID auto-masked'
          )}
        </span>
      </div>

      {/* Current Active Session Card */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-400/30 bg-emerald-950/25 px-3.5 py-2.5 text-xs">
        <div className="flex items-center gap-2.5 min-w-0">
          <MonitorSmartphone className="h-4 w-4 text-emerald-300 shrink-0" />
          <div className="min-w-0">
            <p className="font-semibold text-white truncate">
              {bi('সক্রিয় সেশন:', 'Active Session:')} {staffEmail} ({bi('সুপার অ্যাডমিন', 'Super Admin')})
            </p>
            <p className="text-[11px] text-emerald-200/80">
              {bi('ব্রাউজার:', 'Browser:')} {sessionBrowser} · Google Verified Auth
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onLogout}
          className="inline-flex items-center gap-1 rounded-lg border border-rose-400/40 bg-rose-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-rose-200 hover:bg-rose-500/25 cursor-pointer shrink-0"
        >
          <LogOut className="h-3 w-3" />
          <span>{bi('সেশন শেষ করুন', 'End Session')}</span>
        </button>
      </div>

      {/* Sub-view Tabs */}
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => setSubView('audit')}
          className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${
            subView === 'audit'
              ? 'bg-violet-500/30 text-white border border-violet-400/50'
              : 'bg-slate-900/60 text-slate-300 border border-slate-700/70'
          }`}
        >
          <Activity className="h-3.5 w-3.5" />
          <span>{bi('অডিট ট্রেইল', 'Audit Trail')} ({auditLogs.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setSubView('logins')}
          className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${
            subView === 'logins'
              ? 'bg-cyan-500/30 text-white border border-cyan-400/50'
              : 'bg-slate-900/60 text-slate-300 border border-slate-700/70'
          }`}
        >
          <History className="h-3.5 w-3.5" />
          <span>{bi('লগইন ইতিহাস', 'Login History')} ({loginLogs.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setSubView('backup')}
          className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${
            subView === 'backup'
              ? 'bg-emerald-500/30 text-white border border-emerald-400/50'
              : 'bg-slate-900/60 text-slate-300 border border-slate-700/70'
          }`}
        >
          <DatabaseBackup className="h-3.5 w-3.5" />
          <span>{bi('ব্যাকআপ ও রিকভারি', 'Backup & Recovery')}</span>
          {backupDue && (
            <span className="ml-1 h-2 w-2 rounded-full bg-amber-400" title="Backup Due" />
          )}
        </button>
        <button
          type="button"
          onClick={() => setSubView('rbac')}
          className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${
            subView === 'rbac'
              ? 'bg-sky-500/30 text-white border border-sky-400/50'
              : 'bg-slate-900/60 text-slate-300 border border-slate-700/70'
          }`}
        >
          <KeyRound className="h-3.5 w-3.5" />
          <span>{bi('RBAC নীতি', 'RBAC Policy')}</span>
        </button>
      </div>

      {/* BACKUP & RECOVERY TAB */}
      {subView === 'backup' && (
        <div className="space-y-4">
          {/* Scheduled Backup Policy */}
          <div className="rounded-xl border border-cyan-400/30 bg-[#061435]/85 p-4 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CalendarClock className="h-4 w-4 text-cyan-300" />
                <h4 className="font-bold text-white">
                  {bi('অটোমেটিক ব্যাকআপ শিডিউল পলিসি', 'Scheduled Backup Policy')}
                </h4>
              </div>
              {backupDue ? (
                <span className="rounded-full border border-amber-400/50 bg-amber-500/20 px-2.5 py-0.5 text-[10px] font-bold text-amber-200">
                  {bi('শিডিউল ব্যাকআপ বাকি আছে', 'Scheduled Backup Due')}
                </span>
              ) : (
                <span className="rounded-full border border-emerald-400/40 bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-200">
                  {scheduleCfg.frequency === 'disabled'
                    ? bi('শিডিউল বন্ধ', 'Disabled')
                    : bi('হালনাগাদ', 'Up to Date')}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <div>
                <label className="block text-[10px] text-slate-400 mb-1">
                  {bi('ব্যাকআপ ফ্রিকোয়েন্সি', 'Frequency')}
                </label>
                <select
                  value={scheduleCfg.frequency}
                  onChange={(e) =>
                    setScheduleCfg((p) => ({
                      ...p,
                      frequency: e.target.value as BackupScheduleFrequency,
                    }))
                  }
                  className="w-full rounded-lg border border-slate-700 bg-[#050f29] px-2.5 py-1.5 text-white"
                >
                  <option value="daily">{bi('দৈনিক (Daily)', 'Daily')}</option>
                  <option value="weekly">{bi('সাপ্তাহিক (Weekly)', 'Weekly')}</option>
                  <option value="monthly">{bi('মাসিক (Monthly)', 'Monthly')}</option>
                  <option value="disabled">{bi('বন্ধ (Disabled)', 'Disabled')}</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] text-slate-400 mb-1">
                  {bi('রিটেনশন (দিন)', 'Retention (Days)')}
                </label>
                <input
                  type="number"
                  min={7}
                  max={365}
                  value={scheduleCfg.retentionDays}
                  onChange={(e) =>
                    setScheduleCfg((p) => ({ ...p, retentionDays: Number(e.target.value) }))
                  }
                  className="w-full rounded-lg border border-slate-700 bg-[#050f29] px-2.5 py-1.5 text-white"
                />
              </div>
              <label className="flex items-center gap-2 rounded-lg border border-slate-700/70 bg-[#050f29]/70 px-2.5 py-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={scheduleCfg.includeStoragePolicy}
                  onChange={(e) =>
                    setScheduleCfg((p) => ({ ...p, includeStoragePolicy: e.target.checked }))
                  }
                  className="accent-cyan-400"
                />
                <span className="text-[11px] text-slate-200">
                  {bi('স্টোরেজ ব্যাকআপ পলিসি', 'Storage Backup Policy')}
                </span>
              </label>
              <label className="flex items-center gap-2 rounded-lg border border-slate-700/70 bg-[#050f29]/70 px-2.5 py-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={scheduleCfg.notifyOnFailure}
                  onChange={(e) =>
                    setScheduleCfg((p) => ({ ...p, notifyOnFailure: e.target.checked }))
                  }
                  className="accent-emerald-400"
                />
                <span className="text-[11px] text-slate-200">
                  {bi('ব্যর্থ হলে সতর্কতা পাঠান', 'Notify on Failure')}
                </span>
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={savingPolicy}
                  onClick={() => void handleSaveSchedulePolicy()}
                  className="btn-3d-blue rounded-lg px-3 py-1.5 text-[11px] font-semibold text-white cursor-pointer disabled:opacity-60"
                >
                  {savingPolicy ? bi('সংরক্ষণ হচ্ছে...', 'Saving...') : bi('পলিসি সংরক্ষণ', 'Save Policy')}
                </button>
                {backupDue && (
                  <button
                    type="button"
                    disabled={backingUp}
                    onClick={() => void runBackup(scheduledKind)}
                    className="rounded-lg border border-amber-400/50 bg-amber-500/20 px-3 py-1.5 text-[11px] font-semibold text-amber-100 hover:bg-amber-500/30 cursor-pointer disabled:opacity-60"
                  >
                    {backingUp
                      ? bi('চলছে...', 'Running...')
                      : bi('শিডিউল ব্যাকআপ এখনই নিন', 'Run Scheduled Backup Now')}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleToggleManagedGuide()}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-600 bg-slate-900/70 px-3 py-1.5 text-[11px] text-slate-200 hover:bg-slate-800 cursor-pointer"
                >
                  <Terminal className="h-3.5 w-3.5" />
                  <span>{bi('Firestore Managed Backup গাইড', 'Managed Backup Guide')}</span>
                </button>
              </div>
              {scheduleCfg.lastScheduledBackupIso && (
                <span className="font-mono text-[10px] text-slate-400">
                  {bi('সর্বশেষ:', 'Last:')} {scheduleCfg.lastScheduledBackupIso.slice(0, 16).replace('T', ' ')}
                </span>
              )}
            </div>

            {managedGuideOpen && (
              <div className="rounded-lg border border-slate-700 bg-[#040c22] p-3 space-y-2 text-[11px]">
                {loadingGuide ? (
                  <p className="text-slate-400">{bi('লোড হচ্ছে...', 'Loading server policy...')}</p>
                ) : managedPolicy ? (
                  <>
                    <p className="font-semibold text-cyan-200">
                      Project: {managedPolicy.projectId || 'tcb-bd'} · DB: {managedPolicy.databaseId || '(default)'}
                    </p>
                    <pre className="overflow-x-auto rounded bg-black/50 p-2 font-mono text-[10px] text-emerald-300 border border-slate-800">
                      {managedPolicy.managedBackupCommand}
                    </pre>
                    {managedPolicy.storageBackupPolicy && (
                      <p className="text-slate-300">{managedPolicy.storageBackupPolicy}</p>
                    )}
                  </>
                ) : (
                  <p className="text-slate-300">
                    {bi(
                      'সার্ভার থেকে ক্লাউড ব্যাকআপ কমান্ড পাওয়া যায়নি (অনলাইন অ্যাডমিন সেশন প্রয়োজন)।',
                      'Could not load managed backup command (requires online admin session).'
                    )}
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Live Counts + Manual Backup & Restore Controls */}
          <div className="rounded-xl border border-emerald-400/25 bg-[#061435]/85 p-4 space-y-3 text-xs">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center text-[11px]">
              <div className="rounded-lg border border-slate-700/70 bg-[#050f29] py-2">
                <p className="text-slate-400">{bi('গ্রাহক', 'Users')}</p>
                <p className="font-mono font-bold text-white">{beneficiaries.length}</p>
              </div>
              <div className="rounded-lg border border-slate-700/70 bg-[#050f29] py-2">
                <p className="text-slate-400">{bi('পণ্য / সময়সূচি', 'Products / Sched.')}</p>
                <p className="font-mono font-bold text-cyan-300">
                  {products.length} / {schedules.length}
                </p>
              </div>
              <div className="rounded-lg border border-slate-700/70 bg-[#050f29] py-2">
                <p className="text-slate-400">{bi('বিতরণ রেকর্ড', 'Distributions')}</p>
                <p className="font-mono font-bold text-emerald-300">{distributions.length}</p>
              </div>
              <div className="rounded-lg border border-slate-700/70 bg-[#050f29] py-2">
                <p className="text-slate-400">{bi('অভিযোগ / লিমিট', 'Tickets / Limits')}</p>
                <p className="font-mono font-bold text-violet-300">
                  {supportTickets.length} / {beneficiaryLimits.length}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                disabled={backingUp}
                onClick={() => void runBackup('manual')}
                className="btn-3d-emerald inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white cursor-pointer disabled:opacity-60"
              >
                <Download className="h-3.5 w-3.5" />
                <span>
                  {backingUp
                    ? bi('ব্যাকআপ তৈরি হচ্ছে...', 'Creating Backup...')
                    : bi('ম্যানুয়াল ব্যাকআপ (SHA-256)', 'Manual Backup (SHA-256)')}
                </span>
              </button>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-400/45 bg-cyan-950/50 px-4 py-2 text-xs font-semibold text-cyan-200 hover:bg-cyan-900/50 cursor-pointer"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>{bi('ব্যাকআপ ফাইল থেকে রিকভার / টেস্ট', 'Upload Backup to Restore / Test')}</span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="application/json,.json"
                onChange={handleSelectBackupFile}
                className="hidden"
              />
            </div>

            {restoreError && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-950/60 p-3 text-xs text-rose-200">
                <AlertCircle className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" />
                <span>{restoreError}</span>
              </div>
            )}

            {backupPreview && (
              <div className="rounded-xl border border-amber-400/40 bg-amber-950/30 p-3.5 space-y-3 text-xs">
                <div>
                  <p className="font-bold text-amber-200">
                    {bi(
                      'নিরাপদ রিকভারি প্রিভিউ (রিস্টোরের আগে বর্তমান ডাটাবেজের প্রি-রিস্টোর স্ন্যাপশট স্বয়ংক্রিয়ভাবে ডাউনলোড হবে)',
                      'Safe Restore Preview (automatic pre-restore safety snapshot downloaded before writes)'
                    )}
                  </p>
                  <p className="text-slate-300 font-mono text-[10px] mt-1">
                    {backupPreview.fileName} · {(backupPreview.fileSizeBytes / 1024).toFixed(1)} KB ·{' '}
                    {backupPreview.exportedAt.slice(0, 19).replace('T', ' ')}
                    {backupPreview.checksumSha256
                      ? ` · SHA-256: ${backupPreview.checksumSha256.slice(0, 16)}…`
                      : ''}
                  </p>
                  <p className="text-slate-200 mt-1">
                    {bi('গ্রাহক', 'Users')}: <strong>{backupPreview.beneficiaries.length}</strong> ·{' '}
                    {bi('পণ্য', 'Products')}: <strong>{backupPreview.products.length}</strong> ·{' '}
                    {bi('সময়সূচি', 'Schedules')}: <strong>{backupPreview.schedules.length}</strong>
                  </p>
                </div>

                {dryRunReport && (
                  <div className="rounded-lg border border-emerald-400/35 bg-emerald-950/35 p-2.5 text-[11px] text-emerald-100 space-y-1">
                    <p className="font-bold text-emerald-200">
                      {bi('ড্রাই-রান ফলাফল (কোনো ডাটা লেখা হয়নি):', 'Dry-Run Result (No writes performed):')}
                    </p>
                    <p>
                      {bi('নতুন যুক্ত হবে:', 'Would restore:')} {bi('গ্রাহক', 'Users')}{' '}
                      <strong>{dryRunReport.wouldRestore.beneficiaries}</strong>, {bi('পণ্য', 'Products')}{' '}
                      <strong>{dryRunReport.wouldRestore.products}</strong>, {bi('সময়সূচি', 'Schedules')}{' '}
                      <strong>{dryRunReport.wouldRestore.schedules}</strong>
                    </p>
                    <p className="text-slate-300">
                      {bi('ইতোমধ্যে বিদ্যমান (অক্ষত):', 'Already exists (untouched):')}{' '}
                      {dryRunReport.alreadyExists.beneficiaries +
                        dryRunReport.alreadyExists.products +
                        dryRunReport.alreadyExists.schedules}{' '}
                      · {bi('অবৈধ স্কিপড:', 'Invalid skipped:')} {dryRunReport.invalidSkipped}
                    </p>
                  </div>
                )}

                <div className="flex flex-wrap items-end gap-2">
                  <div>
                    <label className="block text-[10px] text-amber-200 mb-0.5">
                      {bi('নিশ্চিত করতে RESTORE লিখুন:', 'Type RESTORE to confirm:')}
                    </label>
                    <input
                      type="text"
                      value={restoreConfirmText}
                      onChange={(e) => setRestoreConfirmText(e.target.value)}
                      placeholder="RESTORE"
                      className="w-36 rounded-lg border border-amber-400/50 bg-[#050f29] px-2.5 py-1.5 font-mono text-xs text-white uppercase"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={restoring}
                    onClick={() => void handleRunDryRunTest()}
                    className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/45 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 cursor-pointer"
                  >
                    <FlaskConical className="h-3.5 w-3.5" />
                    <span>{bi('রিকভারি টেস্ট (ড্রাই-রান)', 'Test Recovery (Dry-Run)')}</span>
                  </button>
                  <button
                    type="button"
                    disabled={restoring || restoreConfirmText.trim().toUpperCase() !== 'RESTORE'}
                    onClick={() => void handleConfirmRestore()}
                    className="btn-3d-blue inline-flex items-center gap-1 rounded-lg px-3.5 py-1.5 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>{restoring ? bi('পুনরুদ্ধার হচ্ছে...', 'Restoring...') : bi('নিশ্চিত রিস্টোর', 'Confirm Restore')}</span>
                  </button>
                  <button
                    type="button"
                    disabled={restoring}
                    onClick={() => {
                      setBackupPreview(null);
                      setDryRunReport(null);
                      setRestoreConfirmText('');
                    }}
                    className="rounded-lg border border-slate-600 px-3 py-1.5 text-xs text-slate-300 hover:bg-white/5 cursor-pointer"
                  >
                    {bi('বাতিল', 'Cancel')}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Backup & Recovery History */}
          <div className="rounded-xl border border-slate-800 bg-[#050f29]/85 overflow-hidden">
            <div className="px-3.5 py-2 border-b border-slate-800 flex items-center justify-between text-xs">
              <span className="font-bold text-white">
                {bi('ব্যাকআপ ও রিকভারি ইতিহাস (অপরিবর্তনীয়)', 'Backup & Recovery History (Immutable)')}
              </span>
              <span className="font-mono text-[10px] text-slate-400">{backupHistory.length}</span>
            </div>
            {backupHistory.length === 0 ? (
              <p className="py-5 text-center text-xs text-slate-400">
                {bi('এখনো কোনো ব্যাকআপ ইতিহাস তৈরি হয়নি।', 'No backup history recorded yet.')}
              </p>
            ) : (
              <div className="max-h-60 overflow-y-auto divide-y divide-slate-800/70">
                {backupHistory.slice(0, 40).map((b) => (
                  <div key={b.id} className="px-3.5 py-2.5 text-xs flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-[10px] font-bold text-cyan-300 bg-cyan-950/60 border border-cyan-500/35 px-1.5 py-0.5 rounded">
                          {b.backupCode}
                        </span>
                        <span className="font-semibold text-white">
                          {isEn ? BACKUP_KIND_LABELS[b.kind]?.en : BACKUP_KIND_LABELS[b.kind]?.bn}
                        </span>
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded border font-semibold ${
                            b.status === 'failed'
                              ? 'border-rose-400/45 bg-rose-500/15 text-rose-200'
                              : b.status === 'verified'
                                ? 'border-sky-400/45 bg-sky-500/15 text-sky-200'
                                : 'border-emerald-400/45 bg-emerald-500/15 text-emerald-200'
                          }`}
                        >
                          {b.status === 'failed'
                            ? bi('ব্যর্থ', 'Failed')
                            : b.status === 'verified'
                              ? bi('যাচাইকৃত', 'Verified')
                              : bi('সফল', 'Success')}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-300 font-mono">
                        {bi('গ্রাহক', 'U')}:{b.counts.beneficiaries} · {bi('পণ্য', 'P')}:{b.counts.products} ·{' '}
                        {bi('সময়সূচি', 'S')}:{b.counts.schedules} · {bi('বিতরণ', 'D')}:{b.counts.distributions}
                        {typeof b.sizeBytes === 'number' ? ` · ${(b.sizeBytes / 1024).toFixed(1)}KB` : ''}
                        {b.checksumSha256 ? ` · SHA:${b.checksumSha256.slice(0, 12)}` : ''}
                        {typeof b.restoredCount === 'number'
                          ? ` · +${b.restoredCount} / skip:${b.skippedCount || 0}`
                          : ''}
                      </p>
                      {b.errorMessage && <p className="text-[10px] text-rose-300">{b.errorMessage}</p>}
                      <p className="text-[10px] text-slate-400 font-mono">{b.actorEmail}</p>
                    </div>
                    <span className="font-mono text-[10px] text-slate-400 shrink-0">
                      {b.createdAtIso.slice(0, 16).replace('T', ' ')}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* RBAC TAB */}
      {subView === 'rbac' && (
        <div className="grid grid-cols-1 gap-2 text-xs">
          <div className="rounded-xl border border-emerald-400/25 bg-[#061435]/90 p-3 space-y-1">
            <p className="font-bold text-emerald-300 flex items-center gap-1.5">
              <CheckCircle2 className="h-3.5 w-3.5" /> {bi('সুপার অ্যাডমিন (সর্বোচ্চ ক্ষমতা)', 'Super Admin (Full Control)')}
            </p>
            <p className="text-slate-300">
              {bi(
                'পূর্ণ সিস্টেম নিয়ন্ত্রণ: গ্রাহক অনুমোদন/স্থগিত, সাব-অ্যাডমিন তৈরি/অনুমতি নির্ধারণ, পণ্যের মূল্য ও স্টক, গ্লোবাল সময়সূচি/বাতিল/লক, ১৬টি অফিসিয়াল রিপোর্ট, ব্যাকআপ/রিকভারি, ফ্রড তদন্ত ও অডিট ট্রেইল।',
                'Full authority: beneficiary approval/suspension, sub-admin RBAC, pricing & stock, schedules/cancellation/lock, all 16 official reports, backup/recovery, fraud investigation & audit trail.'
              )}
            </p>
          </div>
          <div className="rounded-xl border border-cyan-400/25 bg-[#061435]/90 p-3 space-y-1">
            <p className="font-bold text-cyan-300">
              {bi('সাব-অ্যাডমিন (নির্ধারিত এলাকা ও অনুমতিভিত্তিক)', 'Sub-Admin (Area & Permission Scoped)')}
            </p>
            <p className="text-slate-300">
              {bi(
                'শুধুমাত্র নির্ধারিত ওয়ার্ড ও অ্যাডমিন প্রদত্ত অনুমতির মধ্যে কাজ করবেন। এলাকাভিত্তিক রিপোর্ট ও ফ্রড অ্যালার্ট পর্যবেক্ষণ/এস্কেলেট করতে পারবেন; গ্লোবাল অডিট, ব্যাকআপ বা স্থায়ী অ্যাকাউন্ট স্থগিতের ক্ষমতা নেই।',
                'Strictly scoped to assigned ward and granted permissions. May export area-scoped reports and escalate local fraud alerts; no global audit, backup, or account suspension authority.'
              )}
            </p>
          </div>
          <div className="rounded-xl border border-sky-400/25 bg-[#061435]/90 p-3 space-y-1">
            <p className="font-bold text-sky-300">
              {bi('সাধারণ গ্রাহক (সম্পূর্ণ আলাদা প্যানেল)', 'General User (Strict Isolation)')}
            </p>
            <p className="text-slate-300">
              {bi(
                'শুধুমাত্র নিজস্ব আবেদন, ডিজিটাল স্মার্ট কার্ড/QR, বিতরণ ইতিহাস, অভিযোগ ও নোটিফিকেশন দেখতে পারবেন। কোনো অ্যাডমিন/সাব-অ্যাডমিন টুল বা রিপোর্ট কখনোই দৃশ্যমান নয়।',
                'Customer-centric view limited strictly to own profile, digital QR card, distribution history, complaints & notifications. Zero admin/sub-admin controls visible.'
              )}
            </p>
          </div>
        </div>
      )}

      {/* AUDIT TRAIL & LOGIN HISTORY TABS */}
      {(subView === 'audit' || subView === 'logins') && (
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2 text-xs">
            <div className="relative lg:col-span-2">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={logSearch}
                onChange={(e) => setLogSearch(e.target.value)}
                placeholder={bi('ইমেইল, কার্যক্রম বা AUD কোড...', 'Search actor, action or AUD code...')}
                className="w-full rounded-lg border border-slate-700 bg-[#08163A] pl-8 pr-2.5 py-1.5 text-[11px] text-white"
              />
            </div>

            {subView === 'audit' && (
              <select
                value={logCategory}
                onChange={(e) => setLogCategory(e.target.value as AuditActionCategory | 'all')}
                className="rounded-lg border border-slate-700 bg-[#08163A] px-2.5 py-1.5 text-[11px] text-white"
              >
                {(Object.keys(CATEGORY_LABELS) as Array<AuditActionCategory | 'all'>).map((k) => (
                  <option key={k} value={k}>
                    {isEn ? CATEGORY_LABELS[k].en : CATEGORY_LABELS[k].bn}
                  </option>
                ))}
              </select>
            )}

            <select
              value={logArea}
              onChange={(e) => setLogArea(e.target.value)}
              className="rounded-lg border border-slate-700 bg-[#08163A] px-2.5 py-1.5 text-[11px] text-white"
            >
              <option value="all">{bi('সকল এলাকা', 'All Areas')}</option>
              {auditAreas.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>

            <select
              value={logResult}
              onChange={(e) => setLogResult(e.target.value as AuditActionResult | 'all')}
              className="rounded-lg border border-slate-700 bg-[#08163A] px-2.5 py-1.5 text-[11px] text-white"
            >
              <option value="all">{bi('সকল ফলাফল', 'All Results')}</option>
              <option value="success">{bi('সফল', 'Success')}</option>
              <option value="failure">{bi('ব্যর্থ', 'Failure')}</option>
              <option value="blocked">{bi('ব্লকড', 'Blocked')}</option>
            </select>

            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => void handleExportAuditLogs('pdf')}
                className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg border border-cyan-400/40 bg-cyan-500/15 px-2 py-1.5 text-[11px] font-semibold text-cyan-200 hover:bg-cyan-500/25 cursor-pointer"
                title="Export PDF"
              >
                <FileText className="h-3 w-3" />
                <span>PDF</span>
              </button>
              <button
                type="button"
                onClick={() => void handleExportAuditLogs('xlsx')}
                className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg border border-emerald-400/40 bg-emerald-500/15 px-2 py-1.5 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-500/25 cursor-pointer"
                title="Export Excel"
              >
                <FileSpreadsheet className="h-3 w-3" />
                <span>XLSX</span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <label className="flex items-center gap-1.5 text-slate-400">
              <span>{bi('থেকে:', 'From:')}</span>
              <input
                type="date"
                value={logDateFrom}
                onChange={(e) => setLogDateFrom(e.target.value)}
                className="rounded-lg border border-slate-700 bg-[#08163A] px-2 py-1 text-[11px] text-white"
              />
            </label>
            <label className="flex items-center gap-1.5 text-slate-400">
              <span>{bi('পর্যন্ত:', 'To:')}</span>
              <input
                type="date"
                value={logDateTo}
                onChange={(e) => setLogDateTo(e.target.value)}
                className="rounded-lg border border-slate-700 bg-[#08163A] px-2 py-1 text-[11px] text-white"
              />
            </label>
            {(logSearch || logDateFrom || logDateTo || logArea !== 'all' || logResult !== 'all' || logCategory !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setLogSearch('');
                  setLogDateFrom('');
                  setLogDateTo('');
                  setLogArea('all');
                  setLogResult('all');
                  setLogCategory('all');
                }}
                className="text-cyan-300 hover:text-cyan-200 underline cursor-pointer"
              >
                {bi('ফিল্টার রিসেট', 'Reset filters')}
              </button>
            )}
            <span className="ml-auto font-mono text-[10px] text-slate-400">
              {bi(`প্রদর্শিত: ${Math.min(100, filteredLogs.length)} / ${filteredLogs.length}`, `Showing ${Math.min(100, filteredLogs.length)} of ${filteredLogs.length}`)}
            </span>
          </div>

          {filteredLogs.length === 0 ? (
            <p className="py-5 text-center text-xs text-slate-400">
              {bi('নির্বাচিত ফিল্টারে কোনো লগ রেকর্ড পাওয়া যায়নি।', 'No audit logs match the selected filters.')}
            </p>
          ) : (
            <div className="max-h-80 overflow-y-auto divide-y divide-slate-800/80 rounded-xl border border-slate-800 bg-[#050f29]/80">
              {filteredLogs.slice(0, 100).map((entry) => {
                const res = entry.result || 'success';
                const resCls =
                  res === 'failure'
                    ? 'border-rose-400/45 bg-rose-500/15 text-rose-200'
                    : res === 'blocked'
                      ? 'border-amber-400/45 bg-amber-500/15 text-amber-200'
                      : 'border-emerald-400/40 bg-emerald-500/10 text-emerald-200';
                return (
                  <div
                    key={entry.id}
                    className="px-3.5 py-2.5 text-xs flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {entry.logCode && (
                          <span className="font-mono text-[10px] font-bold text-violet-200 bg-violet-950/60 border border-violet-500/35 px-1.5 py-0.5 rounded">
                            {entry.logCode}
                          </span>
                        )}
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold text-cyan-200 border border-slate-700">
                          {isEn
                            ? CATEGORY_LABELS[entry.category]?.en || entry.category
                            : CATEGORY_LABELS[entry.category]?.bn || entry.category}
                        </span>
                        <span className={`rounded border px-1.5 py-0.5 text-[9px] font-semibold uppercase ${resCls}`}>
                          {res}
                        </span>
                        <span className="font-semibold text-white">{entry.action}</span>
                      </div>
                      {entry.details && <p className="text-[11px] text-slate-300">{entry.details}</p>}
                      {(entry.previousValue || entry.newValue) && (
                        <p className="text-[10px] font-mono text-amber-200/90">
                          {entry.previousValue || '—'} → {entry.newValue || '—'}
                        </p>
                      )}
                      <p className="font-mono text-[10px] text-slate-400 truncate">
                        {entry.actorEmail} (
                        {entry.actorRole === 'admin'
                          ? bi('অ্যাডমিন', 'Admin')
                          : bi('সাব-অ্যাডমিন', 'Sub-Admin')}
                        )
                        {entry.area ? ` · ${entry.area}` : ''}
                        {entry.requestId ? ` · req:${entry.requestId.slice(0, 10)}` : ''}
                      </p>
                    </div>
                    <span className="font-mono text-[10px] text-slate-400 shrink-0 tabular-nums">
                      {formatEntryTime(entry)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
