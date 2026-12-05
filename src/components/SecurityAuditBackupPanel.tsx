import React, { useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Download,
  History,
  KeyRound,
  LogOut,
  MonitorSmartphone,
  RotateCcw,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { recordAuditLog } from '../services/auditService';
import type {
  AuditActionCategory,
  AuditLogEntry,
  Beneficiary,
  DistributionRecord,
  DistributionSchedule,
  Expense,
  Product,
  ProgramSettings,
  SubAdminUser,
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
  onLogout: () => void;
  onNotice: (msg: string) => void;
}

interface ParsedBackupSummary {
  exportedAt: string;
  exportedBy: string;
  products: Array<Record<string, unknown>>;
  schedules: Array<Record<string, unknown>>;
  beneficiaries: Array<Record<string, unknown>>;
  expenses: Array<Record<string, unknown>>;
  subAdmins: Array<Record<string, unknown>>;
}

const CATEGORY_LABELS: Record<AuditActionCategory | 'all', string> = {
  all: 'সকল কার্যক্রম',
  login: 'লগইন ইতিহাস',
  logout: 'লগআউট',
  user_management: 'গ্রাহক ব্যবস্থাপনা',
  sub_admin: 'সাব-অ্যাডমিন',
  product: 'পণ্য ও মূল্য',
  schedule: 'বিতরণ সময়সূচি',
  distribution: 'QR বিতরণ',
  notification: 'নোটিফিকেশন',
  settings: 'সেটিংস',
  backup: 'ব্যাকআপ ও রিকভারি',
  profile: 'প্রোফাইল এডিট',
};

const MAX_RESTORE_PER_COLLECTION = 1000;

function stripTimestamps<T extends Record<string, unknown>>(item: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(item)) {
    if (v && typeof v === 'object' && 'toDate' in (v as Record<string, unknown>)) {
      try {
        out[k] = ((v as { toDate: () => Date }).toDate()).toISOString();
      } catch {
        // skip
      }
    } else if (v !== undefined) {
      out[k] = v;
    }
  }
  return out;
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
  onLogout,
  onNotice,
}) => {
  const [logCategory, setLogCategory] = useState<AuditActionCategory | 'all'>('all');
  const [subView, setSubView] = useState<'audit' | 'logins' | 'rbac'>('audit');
  const [backupPreview, setBackupPreview] = useState<ParsedBackupSummary | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loginLogs = useMemo(
    () => auditLogs.filter((l) => l.category === 'login' || l.category === 'logout'),
    [auditLogs]
  );

  const filteredLogs = useMemo(() => {
    const base = subView === 'logins' ? loginLogs : auditLogs;
    if (subView === 'logins' || logCategory === 'all') return base.slice(0, 60);
    return base.filter((l) => l.category === logCategory).slice(0, 60);
  }, [auditLogs, loginLogs, subView, logCategory]);

  const handleExportJsonBackup = async () => {
    const payload = {
      schemaVersion: 1,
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
      },
      beneficiaries: beneficiaries.map((b) =>
        stripTimestamps(b as unknown as Record<string, unknown>)
      ),
      products: products.map((p) => stripTimestamps(p as unknown as Record<string, unknown>)),
      schedules: schedules.map((s) => stripTimestamps(s as unknown as Record<string, unknown>)),
      distributions: distributions.map((d) =>
        stripTimestamps(d as unknown as Record<string, unknown>)
      ),
      expenses: expenses.map((e) => stripTimestamps(e as unknown as Record<string, unknown>)),
      subAdmins: subAdmins.map((sa) =>
        stripTimestamps(sa as unknown as Record<string, unknown>)
      ),
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    a.href = url;
    a.download = `tcb-backup-${stamp}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    await recordAuditLog({
      category: 'backup',
      action: 'ডাটাবেজ ব্যাকআপ ডাউনলোড',
      details: `গ্রাহক ${beneficiaries.length}, পণ্য ${products.length}, সময়সূচি ${schedules.length}, বিতরণ ${distributions.length}, খরচ ${expenses.length}`,
      actorEmail: staffEmail,
      actorRole: 'admin',
    });
    onNotice('সম্পূর্ণ ডাটাবেজ ব্যাকআপ (.json) ডাউনলোড সম্পন্ন হয়েছে।');
  };

  const handleSelectBackupFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    setRestoreError(null);
    setBackupPreview(null);
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) {
      setRestoreError('ব্যাকআপ ফাইলের সাইজ ১৫ মেগাবাইটের বেশি হওয়া যাবে না।');
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || '')) as Record<string, unknown>;
        if (!parsed || typeof parsed !== 'object') {
          setRestoreError('অবৈধ JSON ব্যাকআপ ফাইল।');
          return;
        }
        const safeArr = (key: string): Array<Record<string, unknown>> => {
          const val = parsed[key];
          if (!Array.isArray(val)) return [];
          return val
            .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
            .slice(0, MAX_RESTORE_PER_COLLECTION);
        };
        const summary: ParsedBackupSummary = {
          exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : 'অজানা',
          exportedBy: typeof parsed.exportedBy === 'string' ? parsed.exportedBy : 'অজানা',
          products: safeArr('products'),
          schedules: safeArr('schedules'),
          beneficiaries: safeArr('beneficiaries'),
          expenses: safeArr('expenses'),
          subAdmins: safeArr('subAdmins'),
        };
        const total =
          summary.products.length +
          summary.schedules.length +
          summary.beneficiaries.length +
          summary.expenses.length +
          summary.subAdmins.length;
        if (total === 0) {
          setRestoreError('ফাইলে পুনরুদ্ধারযোগ্য কোনো রেকর্ড পাওয়া যায়নি।');
          return;
        }
        setBackupPreview(summary);
      } catch {
        setRestoreError('JSON ফাইল পড়া যায়নি। অনুগ্রহ করে সঠিক ব্যাকআপ ফাইল নির্বাচন করুন।');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleConfirmRestore = async () => {
    if (!backupPreview || restoring) return;
    setRestoring(true);
    setRestoreError(null);
    let restoredCount = 0;
    let skippedCount = 0;

    try {
      // Restore products (merge safely only for missing IDs so live records aren't corrupted)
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

      // Restore missing beneficiaries by NID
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

      // Restore missing schedules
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

      await recordAuditLog({
        category: 'backup',
        action: 'ডাটা রিকভারি (JSON রিস্টোর)',
        details: `পুনরুদ্ধার: ${restoredCount} টি রেকর্ড, স্কিপড (ইতোমধ্যে বিদ্যমান/অবৈধ): ${skippedCount} টি`,
        actorEmail: staffEmail,
        actorRole: 'admin',
      });

      onNotice(
        `ডাটা রিকভারি সম্পন্ন: ${restoredCount} টি নতুন রেকর্ড পুনরুদ্ধার হয়েছে (${skippedCount} টি বিদ্যমান রেকর্ড অক্ষত রাখা হয়েছে)।`
      );
      setBackupPreview(null);
    } catch (err) {
      setRestoreError(err instanceof Error ? err.message : 'রিকভারি সম্পন্ন করা যায়নি।');
    } finally {
      setRestoring(false);
    }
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

  const formatEntryTime = (entry: AuditLogEntry) => {
    if (entry.createdAt) return formatTimestamp(entry.createdAt);
    if (entry.createdAtIso) {
      try {
        return new Date(entry.createdAtIso).toLocaleString('bn-BD', {
          dateStyle: 'short',
          timeStyle: 'short',
        });
      } catch {
        return entry.createdAtIso.slice(0, 16);
      }
    }
    return 'সদ্য';
  };

  return (
    <div className="space-y-6">
      {/* Database JSON Backup & Data Recovery */}
      <div className="glass-card-3d rounded-2xl p-5 border border-emerald-400/25 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="orb-3d-emerald flex h-9 w-9 items-center justify-center rounded-xl text-white shrink-0">
              <RotateCcw className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white">ডাটাবেজ ব্যাকআপ ও ডাটা রিকভারি</h3>
              <p className="text-xs text-slate-300">
                এক ক্লিকে সম্পূর্ণ JSON ব্যাকআপ ডাউনলোড ও হারানো রেকর্ড নিরাপদভাবে পুনরুদ্ধার করুন
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-center text-[11px]">
          <div className="rounded-xl border border-slate-700/70 bg-[#061435]/90 py-2 px-2">
            <p className="text-slate-400">গ্রাহক</p>
            <p className="font-mono font-bold text-white">{beneficiaries.length}</p>
          </div>
          <div className="rounded-xl border border-slate-700/70 bg-[#061435]/90 py-2 px-2">
            <p className="text-slate-400">পণ্য / সময়সূচি</p>
            <p className="font-mono font-bold text-cyan-300">
              {products.length} / {schedules.length}
            </p>
          </div>
          <div className="col-span-2 sm:col-span-1 rounded-xl border border-slate-700/70 bg-[#061435]/90 py-2 px-2">
            <p className="text-slate-400">বিতরণ রেকর্ড</p>
            <p className="font-mono font-bold text-emerald-300">{distributions.length}</p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            onClick={handleExportJsonBackup}
            className="btn-3d-emerald inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            <span>JSON ব্যাকআপ ডাউনলোড</span>
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-400/45 bg-cyan-950/50 px-4 py-2 text-xs font-semibold text-cyan-200 hover:bg-cyan-900/50 cursor-pointer"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>ব্যাকআপ ফাইল থেকে রিকভার</span>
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
          <div className="rounded-xl border border-amber-400/40 bg-amber-950/35 p-3.5 space-y-2.5 text-xs">
            <p className="font-bold text-amber-200">
              রিকভারি প্রিভিউ (শুধুমাত্র অনুপস্থিত রেকর্ড যুক্ত হবে, বর্তমান ডাটা মুছবে না):
            </p>
            <p className="text-slate-300 font-mono text-[11px]">
              ব্যাকআপ সময়: {backupPreview.exportedAt.slice(0, 19).replace('T', ' ')} · দ্বারা:{' '}
              {backupPreview.exportedBy}
            </p>
            <p className="text-slate-200">
              গ্রাহক: <strong>{backupPreview.beneficiaries.length}</strong> · পণ্য:{' '}
              <strong>{backupPreview.products.length}</strong> · সময়সূচি:{' '}
              <strong>{backupPreview.schedules.length}</strong>
            </p>
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                disabled={restoring}
                onClick={handleConfirmRestore}
                className="btn-3d-blue rounded-lg px-3.5 py-1.5 text-xs font-semibold text-white cursor-pointer disabled:opacity-60"
              >
                {restoring ? 'পুনরুদ্ধার হচ্ছে...' : 'নিশ্চিত করে রিকভার করুন'}
              </button>
              <button
                type="button"
                disabled={restoring}
                onClick={() => setBackupPreview(null)}
                className="rounded-lg border border-slate-600 px-3 py-1.5 text-xs text-slate-300 hover:bg-white/5 cursor-pointer"
              >
                বাতিল
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Active Session Management + Audit Log + Login History + RBAC */}
      <div className="glass-card-3d rounded-2xl p-5 border border-violet-400/25 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="orb-3d-violet flex h-9 w-9 items-center justify-center rounded-xl text-white shrink-0">
              <ShieldCheck className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white">
                নিরাপত্তা, সেশন, লগইন ইতিহাস ও অডিট লগ
              </h3>
              <p className="text-xs text-slate-300">
                RBAC ভূমিকা নিয়ন্ত্রণ, সক্রিয় সেশন এবং সকল গুরুত্বপূর্ণ কার্যক্রমের অপরিবর্তনীয় রেকর্ড
              </p>
            </div>
          </div>
        </div>

        {/* Current Active Session Card */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-400/30 bg-emerald-950/25 px-3.5 py-2.5 text-xs">
          <div className="flex items-center gap-2.5 min-w-0">
            <MonitorSmartphone className="h-4 w-4 text-emerald-300 shrink-0" />
            <div className="min-w-0">
              <p className="font-semibold text-white truncate">
                সক্রিয় সেশন: {staffEmail} (সুপার অ্যাডমিন)
              </p>
              <p className="text-[11px] text-emerald-200/80">
                ব্রাউজার: {sessionBrowser} · Google Verified Auth সক্রিয়
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center gap-1 rounded-lg border border-rose-400/40 bg-rose-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-rose-200 hover:bg-rose-500/25 cursor-pointer shrink-0"
          >
            <LogOut className="h-3 w-3" />
            <span>সেশন শেষ করুন</span>
          </button>
        </div>

        {/* Sub-view Switch */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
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
              <span>অডিট লগ ({auditLogs.length})</span>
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
              <span>লগইন ইতিহাস ({loginLogs.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setSubView('rbac')}
              className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                subView === 'rbac'
                  ? 'bg-emerald-500/30 text-white border border-emerald-400/50'
                  : 'bg-slate-900/60 text-slate-300 border border-slate-700/70'
              }`}
            >
              <KeyRound className="h-3.5 w-3.5" />
              <span>RBAC নীতিমালা</span>
            </button>
          </div>

          {subView === 'audit' && (
            <select
              value={logCategory}
              onChange={(e) => setLogCategory(e.target.value as AuditActionCategory | 'all')}
              className="rounded-lg border border-slate-700 bg-[#08163A] px-2.5 py-1.5 text-[11px] text-white"
            >
              {Object.entries(CATEGORY_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          )}
        </div>

        {subView === 'rbac' ? (
          <div className="grid grid-cols-1 gap-2 text-xs">
            <div className="rounded-xl border border-emerald-400/25 bg-[#061435]/90 p-3 space-y-1">
              <p className="font-bold text-emerald-300 flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5" /> সুপার অ্যাডমিন (সর্বোচ্চ ক্ষমতা)
              </p>
              <p className="text-slate-300">
                পূর্ণ সিস্টেম নিয়ন্ত্রণ: গ্রাহক অনুমোদন/স্থগিত, সাব-অ্যাডমিন তৈরি/অনুমতি নির্ধারণ/স্থগিত, পণ্যের মূল্য ও ছবি, গ্লোবাল সময়সূচি তৈরি/এডিট/বাতিল/লক, আর্থিক হিসাব, ব্যাকআপ/রিকভারি ও অডিট লগ।
              </p>
            </div>
            <div className="rounded-xl border border-cyan-400/25 bg-[#061435]/90 p-3 space-y-1">
              <p className="font-bold text-cyan-300">সাব-অ্যাডমিন (নির্ধারিত এলাকা ও অনুমতিভিত্তিক)</p>
              <p className="text-slate-300">
                শুধুমাত্র নির্ধারিত ওয়ার্ড ও অ্যাডমিন প্রদত্ত অনুমতির মধ্যে কাজ করবেন। অ্যাডমিনের অনুমতি ছাড়া পণ্যের মূল্য, গ্লোবাল সময়সূচি বা দিন লক/আনলক পরিবর্তন করতে পারবেন না।
              </p>
            </div>
            <div className="rounded-xl border border-sky-400/25 bg-[#061435]/90 p-3 space-y-1">
              <p className="font-bold text-sky-300">সাধারণ গ্রাহক (নিজস্ব তথ্য সীমাবদ্ধ)</p>
              <p className="text-slate-300">
                শুধুমাত্র নিজস্ব আবেদন, ডিজিটাল স্মার্ট কার্ড/QR, বিতরণ ইতিহাস, তথ্য সংশোধন ও নোটিফিকেশন দেখতে পারবেন।
              </p>
            </div>
          </div>
        ) : filteredLogs.length === 0 ? (
          <p className="py-5 text-center text-xs text-slate-400">
            নির্বাচিত বিভাগে এখনো কোনো লগ রেকর্ড তৈরি হয়নি।
          </p>
        ) : (
          <div className="max-h-72 overflow-y-auto divide-y divide-slate-800/80 rounded-xl border border-slate-800 bg-[#050f29]/80">
            {filteredLogs.map((entry) => (
              <div key={entry.id} className="px-3.5 py-2.5 text-xs flex items-start justify-between gap-3">
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold text-cyan-200 border border-slate-700">
                      {CATEGORY_LABELS[entry.category] || entry.category}
                    </span>
                    <span className="font-semibold text-white">{entry.action}</span>
                  </div>
                  {entry.details && <p className="text-[11px] text-slate-300">{entry.details}</p>}
                  <p className="font-mono text-[10px] text-slate-400 truncate">
                    {entry.actorEmail} ({entry.actorRole === 'admin' ? 'অ্যাডমিন' : 'সাব-অ্যাডমিন'})
                  </p>
                </div>
                <span className="font-mono text-[10px] text-slate-400 shrink-0 tabular-nums">
                  {formatEntryTime(entry)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
