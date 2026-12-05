import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  ChevronDown,
  ChevronUp,
  Lock,
  PlusCircle,
  Radar,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  UserX,
  X,
} from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext';
import {
  FRAUD_SEVERITY_META,
  FRAUD_STATUS_META,
  FRAUD_TYPE_LABELS,
  createFraudAlert,
  notifyCustomerOfSuspiciousActivity,
  readFraudThresholds,
  runLiveAnomalyScan,
  saveFraudThresholds,
  updateFraudAlertInvestigation,
} from '../services/fraudDetectionService';
import type {
  AuditLogEntry,
  Beneficiary,
  BeneficiaryLimitConfig,
  DistributionRecord,
  FraudAlert,
  FraudAlertSeverity,
  FraudAlertStatus,
  FraudAlertType,
  FraudThresholdConfig,
  Product,
  ProgramSettings,
  StockLog,
} from '../types';

interface FraudDetectionPanelProps {
  actorRole: 'admin' | 'sub_admin';
  actorEmail: string;
  settings: ProgramSettings;
  beneficiaries: Beneficiary[];
  distributions: DistributionRecord[];
  stockLogs: StockLog[];
  beneficiaryLimits: BeneficiaryLimitConfig[];
  products: Product[];
  auditLogs: AuditLogEntry[];
  fraudAlerts: FraudAlert[];
  restrictedWard?: string;
  canViewSecurityAlerts?: boolean;
  onRefreshAlerts?: () => void;
  onSuspendBeneficiary?: (nid: string, reason: string) => Promise<void>;
  onNotify?: (msg: string) => void;
}

const ALL_ALERT_TYPES = Object.keys(FRAUD_TYPE_LABELS) as FraudAlertType[];

export const FraudDetectionPanel: React.FC<FraudDetectionPanelProps> = ({
  actorRole,
  actorEmail,
  settings,
  beneficiaries,
  distributions,
  stockLogs,
  beneficiaryLimits,
  products,
  auditLogs,
  fraudAlerts,
  restrictedWard,
  canViewSecurityAlerts = true,
  onRefreshAlerts,
  onSuspendBeneficiary,
  onNotify,
}) => {
  const { lang, bi, formatLocalizedNumber } = useLanguage();
  const isAdmin = actorRole === 'admin';
  const isEn = lang === 'en';
  const lockedWard = !isAdmin && restrictedWard ? restrictedWard.trim() : '';

  const [scanning, setScanning] = useState(false);
  const [statusFilter, setStatusFilter] = useState<FraudAlertStatus | 'all'>('all');
  const [severityFilter, setSeverityFilter] = useState<FraudAlertSeverity | 'all'>('all');
  const [typeFilter, setTypeFilter] = useState<FraudAlertType | 'all'>('all');
  const [wardFilter, setWardFilter] = useState(lockedWard || 'all');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  // Per-alert investigation inputs
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [statusDrafts, setStatusDrafts] = useState<Record<string, FraudAlertStatus>>({});
  const [severityDrafts, setSeverityDrafts] = useState<Record<string, FraudAlertSeverity>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [confirmSuspendId, setConfirmSuspendId] = useState<string | null>(null);

  // Threshold settings drawer (Admin-only)
  const [showThresholds, setShowThresholds] = useState(false);
  const [thresholds, setThresholds] = useState<FraudThresholdConfig>(() =>
    readFraudThresholds(settings)
  );
  const [savingThresholds, setSavingThresholds] = useState(false);

  // Manual Suspicious Activity Report modal
  const [showReportModal, setShowReportModal] = useState(false);
  const [repType, setRepType] = useState<FraudAlertType>('repeated_distribution_attempt');
  const [repSeverity, setRepSeverity] = useState<FraudAlertSeverity>('medium');
  const [repTitle, setRepTitle] = useState('');
  const [repDesc, setRepDesc] = useState('');
  const [repNid, setRepNid] = useState('');
  const [repWard, setRepWard] = useState(lockedWard);
  const [submittingReport, setSubmittingReport] = useState(false);

  const benByNid = useMemo(
    () => new Map(beneficiaries.map((b) => [b.nidNumber, b])),
    [beneficiaries]
  );

  const scopedAlerts = useMemo(() => {
    if (!lockedWard) return fraudAlerts;
    const wl = lockedWard.toLowerCase();
    return fraudAlerts.filter(
      (a) =>
        !a.ward ||
        a.ward.toLowerCase().includes(wl) ||
        a.reportedByEmail.toLowerCase() === actorEmail.toLowerCase()
    );
  }, [fraudAlerts, lockedWard, actorEmail]);

  const wardOptions = useMemo(() => {
    const s = new Set<string>();
    scopedAlerts.forEach((a) => a.ward && s.add(a.ward.trim()));
    beneficiaries.forEach((b) => b.ward && s.add(b.ward.trim()));
    if (lockedWard) s.add(lockedWard);
    return Array.from(s).filter(Boolean).sort();
  }, [scopedAlerts, beneficiaries, lockedWard]);

  const filteredAlerts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const wl = (lockedWard || (wardFilter === 'all' ? '' : wardFilter)).toLowerCase();
    return scopedAlerts.filter((a) => {
      if (statusFilter !== 'all' && a.status !== statusFilter) return false;
      if (severityFilter !== 'all' && a.severity !== severityFilter) return false;
      if (typeFilter !== 'all' && a.type !== typeFilter) return false;
      if (wl && !(a.ward || '').toLowerCase().includes(wl)) return false;
      if (
        q &&
        !a.alertCode.toLowerCase().includes(q) &&
        !a.title.toLowerCase().includes(q) &&
        !a.description.toLowerCase().includes(q) &&
        !(a.targetName || '').toLowerCase().includes(q) &&
        !(a.targetCardNumber || '').toLowerCase().includes(q) &&
        !(a.maskedNid || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [scopedAlerts, statusFilter, severityFilter, typeFilter, wardFilter, lockedWard, searchQuery]);

  const kpis = useMemo(() => {
    const open = scopedAlerts.filter((a) => a.status === 'open').length;
    const review = scopedAlerts.filter((a) => a.status === 'under_review').length;
    const escalated = scopedAlerts.filter((a) => a.status === 'escalated').length;
    const closed = scopedAlerts.filter(
      (a) => a.status === 'resolved' || a.status === 'false_positive'
    ).length;
    return { total: scopedAlerts.length, open, review, escalated, closed };
  }, [scopedAlerts]);

  const handleRunScan = async () => {
    if (scanning) return;
    setScanning(true);
    try {
      const activeThresh = readFraudThresholds(settings);
      const res = await runLiveAnomalyScan({
        beneficiaries,
        distributions,
        stockLogs,
        beneficiaryLimits,
        products,
        auditLogs,
        existingAlerts: fraudAlerts,
        thresholds: activeThresh,
        actorEmail,
        actorRole,
        restrictedWard: lockedWard || undefined,
      });
      onRefreshAlerts?.();
      onNotify?.(
        res.created > 0
          ? bi(
              `স্ক্যান সম্পন্ন (${res.scannedChecks}টি যাচাই): ${res.created}টি নতুন পর্যালোচনাযোগ্য অ্যালার্ট পাওয়া গেছে।`,
              `Scan complete (${res.scannedChecks} checks): ${res.created} new alert(s) queued for human review.`
            )
          : bi(
              `স্ক্যান সম্পন্ন (${res.scannedChecks}টি যাচাই): কোনো নতুন অসঙ্গতি পাওয়া যায়নি।`,
              `Scan complete (${res.scannedChecks} checks): No new anomalies detected.`
            )
      );
    } finally {
      setScanning(false);
    }
  };

  const handleSaveThresholds = async () => {
    if (!isAdmin || savingThresholds) return;
    setSavingThresholds(true);
    try {
      await saveFraudThresholds(thresholds, actorEmail);
      setShowThresholds(false);
      onNotify?.(
        bi('ফ্রড ডিটেকশন থ্রেশহোল্ড সংরক্ষণ হয়েছে।', 'Fraud detection thresholds saved.')
      );
    } finally {
      setSavingThresholds(false);
    }
  };

  const handleSubmitManualReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!repTitle.trim() || !repDesc.trim() || submittingReport) return;
    setSubmittingReport(true);
    try {
      const cleanNid = repNid.replace(/\D/g, '');
      const matchedBen = cleanNid ? benByNid.get(cleanNid) : undefined;
      await createFraudAlert({
        type: repType,
        severity: repSeverity,
        title: repTitle.trim(),
        description: repDesc.trim(),
        targetNid: matchedBen?.nidNumber || (cleanNid.length >= 10 ? cleanNid : undefined),
        targetCardNumber: matchedBen?.cardNumber,
        targetName: matchedBen?.name,
        targetOwnerEmail: matchedBen?.ownerEmail,
        ward: lockedWard || repWard.trim() || matchedBen?.ward,
        source: isAdmin ? 'admin_manual' : 'sub_admin_report',
        reportedByEmail: actorEmail,
        reportedByRole: actorRole,
        existingAlerts: fraudAlerts,
      });
      setRepTitle('');
      setRepDesc('');
      setRepNid('');
      setShowReportModal(false);
      onRefreshAlerts?.();
      onNotify?.(
        bi(
          'সন্দেহজনক কার্যক্রম অ্যালার্ট হিসেবে নথিভুক্ত হয়েছে (মানবিক পর্যালোচনার জন্য)।',
          'Suspicious activity logged for human review.'
        )
      );
    } finally {
      setSubmittingReport(false);
    }
  };

  const handleSaveInvestigation = async (alert: FraudAlert) => {
    setSavingId(alert.id);
    try {
      const nextStatus =
        statusDrafts[alert.id] ||
        (alert.status === 'open' ? 'under_review' : alert.status);
      const nextSeverity = isAdmin
        ? severityDrafts[alert.id] || alert.severity
        : alert.severity;
      await updateFraudAlertInvestigation({
        alert,
        actorEmail,
        actorRole,
        nextStatus,
        nextSeverity,
        noteText: noteDrafts[alert.id] || '',
      });
      setNoteDrafts((prev) => ({ ...prev, [alert.id]: '' }));
      onRefreshAlerts?.();
      onNotify?.(
        bi(
          `অ্যালার্ট ${alert.alertCode} তদন্ত আপডেট সংরক্ষিত হয়েছে।`,
          `Alert ${alert.alertCode} investigation updated.`
        )
      );
    } finally {
      setSavingId(null);
    }
  };

  const handleNotifyCustomer = async (alert: FraudAlert) => {
    if (!isAdmin) return;
    setSavingId(alert.id);
    try {
      const ok = await notifyCustomerOfSuspiciousActivity({ alert, actorEmail });
      if (ok) {
        await updateFraudAlertInvestigation({
          alert,
          actorEmail,
          actorRole: 'admin',
          nextStatus: alert.status === 'open' ? 'under_review' : alert.status,
          noteText: bi(
            'গ্রাহককে নিরাপত্তা সতর্কতা নোটিফিকেশন পাঠানো হয়েছে।',
            'Security alert notification sent to beneficiary.'
          ),
          customerNotified: true,
        });
        onRefreshAlerts?.();
        onNotify?.(
          bi('গ্রাহককে নিরাপত্তা সতর্কতা পাঠানো হয়েছে।', 'Security alert sent to beneficiary.')
        );
      } else {
        onNotify?.(
          bi(
            'গ্রাহকের ইমেইল পাওয়া যায়নি বা নোটিফিকেশন পাঠানো যায়নি।',
            'Beneficiary email missing or notification failed.'
          )
        );
      }
    } finally {
      setSavingId(null);
    }
  };

  const handleConfirmSuspend = async (alert: FraudAlert) => {
    if (!isAdmin || !alert.targetNid || !onSuspendBeneficiary) return;
    setSavingId(alert.id);
    try {
      const reason = `নিরাপত্তা পর্যালোচনা (${alert.alertCode}): ${alert.title}`;
      await onSuspendBeneficiary(alert.targetNid, reason);
      await updateFraudAlertInvestigation({
        alert,
        actorEmail,
        actorRole: 'admin',
        nextStatus: 'resolved',
        noteText: bi(
          `মানবিক পর্যালোচনার পর গ্রাহকের অ্যাকাউন্ট স্থগিত করা হয়েছে (${alert.alertCode})।`,
          `Beneficiary account suspended after human review (${alert.alertCode}).`
        ),
        accountSuspendedAction: true,
      });
      setConfirmSuspendId(null);
      onRefreshAlerts?.();
      onNotify?.(
        bi('মানবিক যাচাই শেষে অ্যাকাউন্ট স্থগিত করা হয়েছে।', 'Account suspended after manual review.')
      );
    } finally {
      setSavingId(null);
    }
  };

  if (!canViewSecurityAlerts) {
    return (
      <div className="glass-card-3d rounded-2xl border border-amber-400/30 p-5 text-xs text-amber-200 flex items-center gap-3">
        <Lock className="h-5 w-5 text-amber-300 shrink-0" />
        <div>
          <p className="font-bold text-white">
            {bi('নিরাপত্তা অ্যালার্ট পর্যবেক্ষণ সীমাবদ্ধ', 'Security Alerts Access Restricted')}
          </p>
          <p className="text-slate-300 mt-0.5">
            {bi(
              'এই সাব-অ্যাডমিন অ্যাকাউন্টে নিরাপত্তা অ্যালার্ট দেখার অনুমতি চালু নেই।',
              'Security alert monitoring permission is disabled for this sub-admin account.'
            )}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="glass-card-3d rounded-2xl border border-rose-400/25 p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-rose-500 to-amber-500 text-white shadow-lg shrink-0">
            <ShieldAlert className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-base font-bold text-white">
              {bi(
                'ফ্রড ডিটেকশন ও সন্দেহজনক কার্যক্রম মনিটরিং',
                'Fraud Detection & Suspicious Activity Monitoring'
              )}
            </h3>
            <p className="text-xs text-slate-300">
              {bi(
                '১২ ধরনের অসঙ্গতি শনাক্তকরণ, তদন্ত নোট, এস্কেলেশন ও মানবিক যাচাই ড্যাশবোর্ড',
                '12 anomaly detectors, investigation notes, escalation & human-review dashboard'
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={scanning}
            onClick={() => void handleRunScan()}
            className="btn-3d-blue inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold text-white cursor-pointer disabled:opacity-60"
          >
            <Radar className={`h-3.5 w-3.5 ${scanning ? 'animate-spin' : ''}`} />
            <span>
              {scanning
                ? bi('স্ক্যান হচ্ছে...', 'Scanning...')
                : bi('লাইভ অসঙ্গতি স্ক্যান করুন', 'Run Anomaly Scan')}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setShowReportModal(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-amber-400/45 bg-amber-500/15 px-3 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-500/25 cursor-pointer"
          >
            <PlusCircle className="h-3.5 w-3.5" />
            <span>{bi('রিপোর্ট করুন', 'Report Activity')}</span>
          </button>

          {isAdmin && (
            <button
              type="button"
              onClick={() => {
                setThresholds(readFraudThresholds(settings));
                setShowThresholds((v) => !v);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-600 bg-slate-900/70 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800 cursor-pointer"
            >
              <Settings2 className="h-3.5 w-3.5" />
              <span>{bi('থ্রেশহোল্ড', 'Thresholds')}</span>
            </button>
          )}
        </div>
      </div>

      {/* Human-Review-First Protection Banner */}
      <div className="rounded-xl border border-emerald-400/30 bg-emerald-950/25 px-3.5 py-2.5 text-[11px] text-emerald-100 flex items-start gap-2.5">
        <ShieldCheck className="h-4 w-4 text-emerald-300 shrink-0 mt-0.5" />
        <span>
          {bi(
            'গ্রাহক সুরক্ষা নীতি (Human-Review First): সিস্টেম কখনোই কোনো গ্রাহককে স্বয়ংক্রিয়ভাবে অপরাধী চিহ্নিত বা অ্যাকাউন্ট স্থগিত করে না। প্রতিটি অসঙ্গতি প্রথমে অ্যালার্ট হিসেবে সংরক্ষিত হয় এবং দায়িত্বপ্রাপ্ত অ্যাডমিনের মানবিক যাচাইয়ের পরই সিদ্ধান্ত নেওয়া হয়।',
            'Customer Protection Policy (Human-Review First): No beneficiary is ever auto-flagged as guilty or auto-suspended. Every anomaly creates a review alert requiring explicit human confirmation.'
          )}
        </span>
      </div>

      {/* Admin Threshold Config Drawer */}
      {isAdmin && showThresholds && (
        <div className="rounded-xl border border-violet-400/35 bg-[#071538] p-4 space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <h4 className="font-bold text-violet-200">
              {bi('অসঙ্গতি শনাক্তকরণ থ্রেশহোল্ড সেটিংস', 'Anomaly Detection Thresholds')}
            </h4>
            <button
              type="button"
              onClick={() => setShowThresholds(false)}
              className="text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div>
              <label className="block text-[10px] text-slate-300 mb-1">
                {bi('মাসিক সর্বোচ্চ বিতরণ সংখ্যা', 'Max Distributions / Month')}
              </label>
              <input
                type="number"
                min={1}
                max={31}
                value={thresholds.maxDistributionsPerMonth}
                onChange={(e) =>
                  setThresholds((p) => ({ ...p, maxDistributionsPerMonth: Number(e.target.value) }))
                }
                className="w-full rounded-lg border border-slate-700 bg-[#050f29] px-2.5 py-1.5 text-white"
              />
            </div>
            <div>
              <label className="block text-[10px] text-slate-300 mb-1">
                {bi('বড় স্টক সমন্বয় সীমা (একক)', 'Suspicious Stock Adj. Qty')}
              </label>
              <input
                type="number"
                min={1}
                max={100000}
                value={thresholds.suspiciousStockAdjustmentQty}
                onChange={(e) =>
                  setThresholds((p) => ({
                    ...p,
                    suspiciousStockAdjustmentQty: Number(e.target.value),
                  }))
                }
                className="w-full rounded-lg border border-slate-700 bg-[#050f29] px-2.5 py-1.5 text-white"
              />
            </div>
            <div>
              <label className="block text-[10px] text-slate-300 mb-1">
                {bi('অভিন্ন ফোন নম্বর সীমা', 'Shared Phone Threshold')}
              </label>
              <input
                type="number"
                min={2}
                max={20}
                value={thresholds.sharedPhoneThreshold}
                onChange={(e) =>
                  setThresholds((p) => ({ ...p, sharedPhoneThreshold: Number(e.target.value) }))
                }
                className="w-full rounded-lg border border-slate-700 bg-[#050f29] px-2.5 py-1.5 text-white"
              />
            </div>
            <div>
              <label className="block text-[10px] text-slate-300 mb-1">
                {bi('অভিন্ন নমিনি NID সীমা', 'Shared Nominee NID Limit')}
              </label>
              <input
                type="number"
                min={2}
                max={20}
                value={thresholds.sharedNomineeNidThreshold}
                onChange={(e) =>
                  setThresholds((p) => ({
                    ...p,
                    sharedNomineeNidThreshold: Number(e.target.value),
                  }))
                }
                className="w-full rounded-lg border border-slate-700 bg-[#050f29] px-2.5 py-1.5 text-white"
              />
            </div>
            <div>
              <label className="block text-[10px] text-slate-300 mb-1">
                {bi('ব্যর্থ যাচাই বার্স্ট সংখ্যা', 'Failed Verification Burst')}
              </label>
              <input
                type="number"
                min={2}
                max={20}
                value={thresholds.failedVerificationBurstCount}
                onChange={(e) =>
                  setThresholds((p) => ({
                    ...p,
                    failedVerificationBurstCount: Number(e.target.value),
                  }))
                }
                className="w-full rounded-lg border border-slate-700 bg-[#050f29] px-2.5 py-1.5 text-white"
              />
            </div>
            <div>
              <label className="block text-[10px] text-slate-300 mb-1">
                {bi('লিমিট ওভাররাইড গুণিতক (x)', 'Limit Override Multiplier (x)')}
              </label>
              <input
                type="number"
                step="0.1"
                min={1.2}
                max={10}
                value={thresholds.largeLimitOverrideMultiplier}
                onChange={(e) =>
                  setThresholds((p) => ({
                    ...p,
                    largeLimitOverrideMultiplier: Number(e.target.value),
                  }))
                }
                className="w-full rounded-lg border border-slate-700 bg-[#050f29] px-2.5 py-1.5 text-white"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowThresholds(false)}
              className="rounded-lg border border-slate-600 px-3 py-1.5 text-slate-300 cursor-pointer"
            >
              {bi('বাতিল', 'Cancel')}
            </button>
            <button
              type="button"
              disabled={savingThresholds}
              onClick={() => void handleSaveThresholds()}
              className="btn-3d-emerald rounded-lg px-4 py-1.5 font-semibold text-white cursor-pointer disabled:opacity-60"
            >
              {savingThresholds ? bi('সংরক্ষণ হচ্ছে...', 'Saving...') : bi('সংরক্ষণ করুন', 'Save Thresholds')}
            </button>
          </div>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-center">
        <div className="rounded-xl border border-slate-700/70 bg-[#061435]/90 p-2.5">
          <p className="text-[10px] text-slate-400">{bi('মোট অ্যালার্ট', 'Total Alerts')}</p>
          <p className="text-base font-bold text-white tabular-nums">{formatLocalizedNumber(kpis.total)}</p>
        </div>
        <div className="rounded-xl border border-rose-500/35 bg-rose-950/25 p-2.5">
          <p className="text-[10px] text-rose-200">{bi('নতুন (Open)', 'Open')}</p>
          <p className="text-base font-bold text-rose-300 tabular-nums">{formatLocalizedNumber(kpis.open)}</p>
        </div>
        <div className="rounded-xl border border-amber-500/35 bg-amber-950/25 p-2.5">
          <p className="text-[10px] text-amber-200">{bi('পর্যালোচনাধীন', 'Under Review')}</p>
          <p className="text-base font-bold text-amber-300 tabular-nums">{formatLocalizedNumber(kpis.review)}</p>
        </div>
        <div className="rounded-xl border border-violet-500/35 bg-violet-950/25 p-2.5">
          <p className="text-[10px] text-violet-200">{bi('এস্কেলেটকৃত', 'Escalated')}</p>
          <p className="text-base font-bold text-violet-300 tabular-nums">{formatLocalizedNumber(kpis.escalated)}</p>
        </div>
        <div className="col-span-2 sm:col-span-1 rounded-xl border border-emerald-500/35 bg-emerald-950/25 p-2.5">
          <p className="text-[10px] text-emerald-200">{bi('সমাধান / স্বাভাবিক', 'Closed / False+')}</p>
          <p className="text-base font-bold text-emerald-300 tabular-nums">{formatLocalizedNumber(kpis.closed)}</p>
        </div>
      </div>

      {/* Filters */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2 text-xs">
        <div className="relative">
          <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={bi('কোড, নাম, কার্ড খুঁজুন...', 'Search code, name...')}
            className="w-full rounded-lg border border-slate-700 bg-[#071538] pl-8 pr-2.5 py-1.5 text-[11px] text-white"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as FraudAlertStatus | 'all')}
          className="rounded-lg border border-slate-700 bg-[#071538] px-2.5 py-1.5 text-[11px] text-white"
        >
          <option value="all">{bi('সকল অবস্থা', 'All Statuses')}</option>
          {(Object.keys(FRAUD_STATUS_META) as FraudAlertStatus[]).map((st) => (
            <option key={st} value={st}>
              {isEn ? FRAUD_STATUS_META[st].en : FRAUD_STATUS_META[st].bn}
            </option>
          ))}
        </select>
        <select
          value={severityFilter}
          onChange={(e) => setSeverityFilter(e.target.value as FraudAlertSeverity | 'all')}
          className="rounded-lg border border-slate-700 bg-[#071538] px-2.5 py-1.5 text-[11px] text-white"
        >
          <option value="all">{bi('সকল তীব্রতা', 'All Severities')}</option>
          {(Object.keys(FRAUD_SEVERITY_META) as FraudAlertSeverity[]).map((sv) => (
            <option key={sv} value={sv}>
              {isEn ? FRAUD_SEVERITY_META[sv].en : FRAUD_SEVERITY_META[sv].bn}
            </option>
          ))}
        </select>
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value as FraudAlertType | 'all')}
          className="rounded-lg border border-slate-700 bg-[#071538] px-2.5 py-1.5 text-[11px] text-white"
        >
          <option value="all">{bi('সকল ধরন (১২টি)', 'All Types (12)')}</option>
          {ALL_ALERT_TYPES.map((tp) => (
            <option key={tp} value={tp}>
              {isEn ? FRAUD_TYPE_LABELS[tp].en : FRAUD_TYPE_LABELS[tp].bn}
            </option>
          ))}
        </select>
        <select
          value={lockedWard || wardFilter}
          disabled={Boolean(lockedWard)}
          onChange={(e) => setWardFilter(e.target.value)}
          className="rounded-lg border border-slate-700 bg-[#071538] px-2.5 py-1.5 text-[11px] text-white disabled:opacity-70"
        >
          {!lockedWard && <option value="all">{bi('সকল এলাকা', 'All Areas')}</option>}
          {wardOptions.map((w) => (
            <option key={w} value={w}>
              {w}
            </option>
          ))}
        </select>
      </div>

      {/* Alert Cards */}
      {filteredAlerts.length === 0 ? (
        <div className="rounded-xl border border-slate-800 bg-[#050f29]/75 py-8 text-center text-xs text-slate-400">
          <AlertTriangle className="h-6 w-6 text-slate-500 mx-auto mb-1.5" />
          <p>
            {bi(
              'কোনো নিরাপত্তা অ্যালার্ট পাওয়া যায়নি। নতুন ডেটা যাচাই করতে "লাইভ অসঙ্গতি স্ক্যান করুন" বাটনে ক্লিক করুন।',
              'No alerts match the filters. Click "Run Anomaly Scan" to inspect live records.'
            )}
          </p>
        </div>
      ) : (
        <div className="space-y-2.5 max-h-[540px] overflow-y-auto pr-1">
          {filteredAlerts.map((alert) => {
            const isOpen = expandedId === alert.id;
            const sevMeta = FRAUD_SEVERITY_META[alert.severity];
            const stMeta = FRAUD_STATUS_META[alert.status];
            const typeMeta = FRAUD_TYPE_LABELS[alert.type];
            const matchedBen = alert.targetNid ? benByNid.get(alert.targetNid) : undefined;
            const alreadySuspended = Boolean(matchedBen?.isSuspended || alert.accountSuspendedAction);
            const curStatusDraft = statusDrafts[alert.id] || alert.status;
            const curSevDraft = severityDrafts[alert.id] || alert.severity;
            const notes = Array.isArray(alert.notes) ? alert.notes : [];

            return (
              <div
                key={alert.id}
                className="rounded-xl border border-slate-700/80 bg-[#061435]/90 p-3.5 space-y-2.5 text-xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-[10px] font-bold text-cyan-300 bg-cyan-950/60 border border-cyan-500/35 px-1.5 py-0.5 rounded">
                        {alert.alertCode}
                      </span>
                      <span className={`text-[10px] font-semibold px-2 py-0.5 rounded border ${sevMeta.cls}`}>
                        {isEn ? sevMeta.en : sevMeta.bn}
                      </span>
                      <span className={`text-[10px] font-semibold px-2 py-0.5 rounded border ${stMeta.cls}`}>
                        {isEn ? stMeta.en : stMeta.bn}
                      </span>
                      <span className="text-[10px] text-slate-300 bg-slate-800/90 px-2 py-0.5 rounded border border-slate-700">
                        {isEn ? typeMeta.en : typeMeta.bn}
                      </span>
                      {alert.customerNotified && (
                        <span className="text-[10px] text-sky-200 bg-sky-500/15 px-1.5 py-0.5 rounded border border-sky-400/35">
                          {bi('গ্রাহক অবহিত', 'Notified')}
                        </span>
                      )}
                    </div>
                    <p className="font-bold text-white">{alert.title}</p>
                    <p className="text-[11px] text-slate-300">{alert.description}</p>
                    <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-slate-400 font-mono">
                      {alert.targetName && <span>{bi('গ্রাহক', 'User')}: {alert.targetName}</span>}
                      {alert.targetCardNumber && <span>{bi('কার্ড', 'Card')}: {alert.targetCardNumber}</span>}
                      {alert.maskedNid && <span>NID: {alert.maskedNid}</span>}
                      {alert.ward && <span>{bi('ওয়ার্ড', 'Ward')}: {alert.ward}</span>}
                      <span>{alert.createdAtIso.slice(0, 16).replace('T', ' ')}</span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setExpandedId(isOpen ? null : alert.id)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-600 bg-slate-900/70 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 hover:bg-slate-800 cursor-pointer shrink-0"
                  >
                    <span>
                      {bi('তদন্ত', 'Review')} ({notes.length})
                    </span>
                    {isOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                  </button>
                </div>

                {isOpen && (
                  <div className="border-t border-slate-800 pt-3 space-y-3">
                    {/* Notes Timeline */}
                    {notes.length > 0 && (
                      <div className="space-y-1.5 rounded-lg border border-slate-800 bg-[#050f29]/80 p-2.5">
                        <p className="text-[10px] font-semibold text-cyan-200">
                          {bi('তদন্ত নোট ইতিহাস', 'Investigation Timeline')}
                        </p>
                        {notes.map((n, ni) => (
                          <div key={ni} className="text-[11px] border-l-2 border-cyan-500/50 pl-2 py-0.5">
                            <p className="text-slate-200">{n.note}</p>
                            <p className="text-[10px] text-slate-400 font-mono">
                              {n.actorEmail} ({n.actorRole}) · {n.timestampIso.slice(0, 16).replace('T', ' ')}
                              {n.statusAfter ? ` · → ${n.statusAfter}` : ''}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Update Form */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                      <div>
                        <label className="block text-[10px] text-slate-400 mb-0.5">
                          {bi('পরবর্তী অবস্থা', 'Next Status')}
                        </label>
                        <select
                          value={curStatusDraft}
                          onChange={(e) =>
                            setStatusDrafts((p) => ({
                              ...p,
                              [alert.id]: e.target.value as FraudAlertStatus,
                            }))
                          }
                          className="w-full rounded-lg border border-slate-700 bg-[#050f29] px-2.5 py-1.5 text-[11px] text-white"
                        >
                          <option value="under_review">{bi('পর্যালোচনাধীন', 'Under Review')}</option>
                          <option value="escalated">{bi('এস্কেলেট করুন', 'Escalate to Admin')}</option>
                          {isAdmin && (
                            <>
                              <option value="open">{bi('নতুন (Open)', 'Open')}</option>
                              <option value="resolved">{bi('সমাধানকৃত', 'Resolved')}</option>
                              <option value="false_positive">
                                {bi('স্বাভাবিক / ভুল সতর্কতা', 'False Positive')}
                              </option>
                            </>
                          )}
                        </select>
                      </div>

                      {isAdmin && (
                        <div>
                          <label className="block text-[10px] text-slate-400 mb-0.5">
                            {bi('তীব্রতা সমন্বয়', 'Severity')}
                          </label>
                          <select
                            value={curSevDraft}
                            onChange={(e) =>
                              setSeverityDrafts((p) => ({
                                ...p,
                                [alert.id]: e.target.value as FraudAlertSeverity,
                              }))
                            }
                            className="w-full rounded-lg border border-slate-700 bg-[#050f29] px-2.5 py-1.5 text-[11px] text-white"
                          >
                            {(Object.keys(FRAUD_SEVERITY_META) as FraudAlertSeverity[]).map((sv) => (
                              <option key={sv} value={sv}>
                                {isEn ? FRAUD_SEVERITY_META[sv].en : FRAUD_SEVERITY_META[sv].bn}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}

                      <div className={isAdmin ? '' : 'sm:col-span-1 lg:col-span-2'}>
                        <label className="block text-[10px] text-slate-400 mb-0.5">
                          {bi('তদন্ত নোট যোগ করুন', 'Add Investigation Note')}
                        </label>
                        <input
                          type="text"
                          value={noteDrafts[alert.id] || ''}
                          onChange={(e) =>
                            setNoteDrafts((p) => ({ ...p, [alert.id]: e.target.value }))
                          }
                          placeholder={bi('যাচাই ফলাফল বা মন্তব্য লিখুন...', 'Write verification note...')}
                          className="w-full rounded-lg border border-slate-700 bg-[#050f29] px-2.5 py-1.5 text-[11px] text-white"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={savingId === alert.id}
                        onClick={() => void handleSaveInvestigation(alert)}
                        className="btn-3d-emerald rounded-lg px-3 py-1.5 text-[11px] font-semibold text-white cursor-pointer disabled:opacity-60"
                      >
                        {savingId === alert.id
                          ? bi('সংরক্ষণ হচ্ছে...', 'Saving...')
                          : bi('তদন্ত আপডেট সংরক্ষণ', 'Save Investigation')}
                      </button>

                      {isAdmin && alert.targetOwnerEmail && (
                        <button
                          type="button"
                          disabled={savingId === alert.id}
                          onClick={() => void handleNotifyCustomer(alert)}
                          className="inline-flex items-center gap-1 rounded-lg border border-sky-400/40 bg-sky-500/15 px-3 py-1.5 text-[11px] font-semibold text-sky-200 hover:bg-sky-500/25 cursor-pointer disabled:opacity-60"
                        >
                          <Bell className="h-3 w-3" />
                          <span>{bi('গ্রাহককে সতর্কতা পাঠান', 'Notify Beneficiary')}</span>
                        </button>
                      )}

                      {isAdmin && alert.targetNid && onSuspendBeneficiary && !alreadySuspended && (
                        confirmSuspendId === alert.id ? (
                          <div className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/50 bg-rose-950/60 px-2.5 py-1">
                            <span className="text-[10px] text-rose-200">
                              {bi('স্থগিত নিশ্চিত করবেন?', 'Confirm suspend?')}
                            </span>
                            <button
                              type="button"
                              disabled={savingId === alert.id}
                              onClick={() => void handleConfirmSuspend(alert)}
                              className="rounded bg-rose-600 px-2 py-0.5 text-[10px] font-bold text-white cursor-pointer"
                            >
                              {bi('হ্যাঁ, স্থগিত', 'Yes')}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmSuspendId(null)}
                              className="rounded border border-slate-600 px-2 py-0.5 text-[10px] text-slate-200 cursor-pointer"
                            >
                              {bi('না', 'No')}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmSuspendId(alert.id)}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-400/45 bg-rose-500/15 px-3 py-1.5 text-[11px] font-semibold text-rose-200 hover:bg-rose-500/25 cursor-pointer"
                          >
                            <UserX className="h-3 w-3" />
                            <span>{bi('অ্যাকাউন্ট স্থগিত করুন', 'Suspend Account')}</span>
                          </button>
                        )
                      )}

                      {alreadySuspended && alert.targetNid && (
                        <span className="text-[10px] font-semibold text-rose-300 border border-rose-400/35 bg-rose-950/40 px-2 py-1 rounded">
                          {bi('গ্রাহক অ্যাকাউন্ট বর্তমানে স্থগিত', 'Account Currently Suspended')}
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Manual Report Modal */}
      {showReportModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <form
            onSubmit={(e) => void handleSubmitManualReport(e)}
            className="w-full max-w-md rounded-2xl border border-amber-400/35 bg-[#071538] p-5 space-y-3 text-xs shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-white">
                {bi('সন্দেহজনক কার্যক্রম রিপোর্ট করুন', 'Report Suspicious Activity')}
              </h4>
              <button
                type="button"
                onClick={() => setShowReportModal(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-[11px] text-slate-300">
              {bi(
                'রিপোর্টটি সরাসরি পর্যালোচনার জন্য অ্যালার্ট হিসেবে যুক্ত হবে। কোনো গ্রাহকের অ্যাকাউন্ট স্বয়ংক্রিয়ভাবে বন্ধ হবে না।',
                'This creates a review alert only. No beneficiary account is auto-suspended.'
              )}
            </p>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[10px] text-slate-300 mb-1">{bi('ধরন', 'Type')}</label>
                <select
                  value={repType}
                  onChange={(e) => setRepType(e.target.value as FraudAlertType)}
                  className="w-full rounded-lg border border-slate-700 bg-[#050f29] px-2.5 py-1.5 text-white"
                >
                  {ALL_ALERT_TYPES.map((tp) => (
                    <option key={tp} value={tp}>
                      {isEn ? FRAUD_TYPE_LABELS[tp].en : FRAUD_TYPE_LABELS[tp].bn}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[10px] text-slate-300 mb-1">{bi('তীব্রতা', 'Severity')}</label>
                <select
                  value={repSeverity}
                  onChange={(e) => setRepSeverity(e.target.value as FraudAlertSeverity)}
                  className="w-full rounded-lg border border-slate-700 bg-[#050f29] px-2.5 py-1.5 text-white"
                >
                  {(Object.keys(FRAUD_SEVERITY_META) as FraudAlertSeverity[]).map((sv) => (
                    <option key={sv} value={sv}>
                      {isEn ? FRAUD_SEVERITY_META[sv].en : FRAUD_SEVERITY_META[sv].bn}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label className="block text-[10px] text-slate-300 mb-1">{bi('সংক্ষিপ্ত শিরোনাম *', 'Title *')}</label>
              <input
                type="text"
                required
                maxLength={140}
                value={repTitle}
                onChange={(e) => setRepTitle(e.target.value)}
                placeholder={bi('যেমন: ভিন্ন ব্যক্তির কার্ড দিয়ে পণ্য নেওয়ার চেষ্টা', 'e.g. Attempted pickup with mismatched card')}
                className="w-full rounded-lg border border-slate-700 bg-[#050f29] px-3 py-1.5 text-white"
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[10px] text-slate-300 mb-1">{bi('গ্রাহকের NID (ঐচ্ছিক)', 'Target NID (optional)')}</label>
                <input
                  type="text"
                  value={repNid}
                  onChange={(e) => setRepNid(e.target.value.replace(/\D/g, '').slice(0, 17))}
                  placeholder="10-17 digits"
                  className="w-full rounded-lg border border-slate-700 bg-[#050f29] px-2.5 py-1.5 text-white font-mono"
                />
              </div>
              <div>
                <label className="block text-[10px] text-slate-300 mb-1">{bi('ওয়ার্ড / এলাকা', 'Ward / Area')}</label>
                <input
                  type="text"
                  disabled={Boolean(lockedWard)}
                  value={lockedWard || repWard}
                  onChange={(e) => setRepWard(e.target.value)}
                  placeholder={bi('ওয়ার্ড নং', 'Ward name')}
                  className="w-full rounded-lg border border-slate-700 bg-[#050f29] px-2.5 py-1.5 text-white disabled:opacity-70"
                />
              </div>
            </div>
            <div>
              <label className="block text-[10px] text-slate-300 mb-1">{bi('বিস্তারিত বিবরণ *', 'Details *')}</label>
              <textarea
                required
                rows={3}
                maxLength={600}
                value={repDesc}
                onChange={(e) => setRepDesc(e.target.value)}
                placeholder={bi('ঘটনার সময়, কেন্দ্র ও পর্যবেক্ষণ লিখুন...', 'Describe time, location and observation...')}
                className="w-full rounded-lg border border-slate-700 bg-[#050f29] px-3 py-1.5 text-white"
              />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowReportModal(false)}
                className="rounded-lg border border-slate-600 px-3 py-1.5 text-slate-300 cursor-pointer"
              >
                {bi('বাতিল', 'Cancel')}
              </button>
              <button
                type="submit"
                disabled={submittingReport}
                className="btn-3d-blue rounded-lg px-4 py-1.5 font-semibold text-white cursor-pointer disabled:opacity-60"
              >
                {submittingReport ? bi('পাঠানো হচ্ছে...', 'Submitting...') : bi('অ্যালার্ট জমা দিন', 'Submit Alert')}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
