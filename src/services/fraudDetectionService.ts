import { collection, doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { db } from '../firebase';
import {
  DEFAULT_FRAUD_THRESHOLDS,
  type AuditLogEntry,
  type Beneficiary,
  type BeneficiaryLimitConfig,
  type DistributionRecord,
  type FraudAlert,
  type FraudAlertSeverity,
  type FraudAlertStatus,
  type FraudAlertType,
  type FraudInvestigationNote,
  type FraudThresholdConfig,
  type Product,
  type ProgramSettings,
  type StockLog,
  type UserRole,
} from '../types';
import { maskNid, recordAuditLog } from './auditService';

const LOCAL_FRAUD_ALERTS_KEY = 'tcb_fraud_alerts_v1';
const LOCAL_FRAUD_THRESHOLDS_KEY = 'tcb_fraud_thresholds_v1';
const MAX_LOCAL_ALERTS = 250;

export const FRAUD_TYPE_LABELS: Record<FraudAlertType, { bn: string; en: string }> = {
  duplicate_qr_scan: { bn: 'ডুপ্লিকেট QR স্ক্যান', en: 'Duplicate QR Scan' },
  repeated_distribution_attempt: {
    bn: 'পুনরায় পণ্য গ্রহণের চেষ্টা',
    en: 'Repeated Distribution Attempt',
  },
  invalid_qr_code: { bn: 'অবৈধ QR কোড', en: 'Invalid QR Code' },
  suspended_user_access: { bn: 'স্থগিত গ্রাহকের চেষ্টা', en: 'Suspended User Access' },
  multiple_registration_attempts: {
    bn: 'একাধিক নিবন্ধনের চেষ্টা',
    en: 'Multiple Registration Attempts',
  },
  unusual_login_attempts: { bn: 'অস্বাভাবিক লগইন চেষ্টা', en: 'Unusual Login Attempts' },
  abnormal_distribution_frequency: {
    bn: 'অস্বাভাবিক বিতরণ ফ্রিকোয়েন্সি',
    en: 'Abnormal Distribution Frequency',
  },
  unauthorized_area_access: {
    bn: 'অননুমোদিত এলাকায় স্ক্যান',
    en: 'Unauthorized Area Access',
  },
  suspicious_stock_adjustment: {
    bn: 'সন্দেহজনক স্টক সমন্বয়',
    en: 'Suspicious Stock Adjustment',
  },
  unusual_limit_change: {
    bn: 'অস্বাভাবিক লিমিট পরিবর্তন',
    en: 'Unusual Beneficiary Limit Change',
  },
  repeated_failed_verification: {
    bn: 'বারবার ব্যর্থ যাচাই চেষ্টা',
    en: 'Repeated Failed Verification',
  },
  shared_account_info: {
    bn: 'একাধিক অ্যাকাউন্টে অভিন্ন তথ্য',
    en: 'Multiple Accounts Sharing Info',
  },
};

export const FRAUD_SEVERITY_META: Record<
  FraudAlertSeverity,
  { bn: string; en: string; cls: string }
> = {
  low: {
    bn: 'নিম্ন',
    en: 'Low',
    cls: 'border-sky-400/40 bg-sky-500/15 text-sky-200',
  },
  medium: {
    bn: 'মাঝারি',
    en: 'Medium',
    cls: 'border-amber-400/45 bg-amber-500/15 text-amber-200',
  },
  high: {
    bn: 'উচ্চ',
    en: 'High',
    cls: 'border-orange-400/50 bg-orange-500/20 text-orange-200',
  },
  critical: {
    bn: 'জরুরি',
    en: 'Critical',
    cls: 'border-rose-400/60 bg-rose-500/25 text-rose-100',
  },
};

export const FRAUD_STATUS_META: Record<
  FraudAlertStatus,
  { bn: string; en: string; cls: string }
> = {
  open: {
    bn: 'নতুন অ্যালার্ট',
    en: 'Open Alert',
    cls: 'border-rose-400/45 bg-rose-500/20 text-rose-200',
  },
  under_review: {
    bn: 'পর্যালোচনাধীন',
    en: 'Under Review',
    cls: 'border-amber-400/45 bg-amber-500/20 text-amber-200',
  },
  escalated: {
    bn: 'এস্কেলেটকৃত',
    en: 'Escalated',
    cls: 'border-violet-400/50 bg-violet-500/20 text-violet-200',
  },
  resolved: {
    bn: 'সমাধানকৃত',
    en: 'Resolved',
    cls: 'border-emerald-400/45 bg-emerald-500/20 text-emerald-200',
  },
  false_positive: {
    bn: 'স্বাভাবিক / ভুল সতর্কতা',
    en: 'False Positive',
    cls: 'border-slate-400/40 bg-slate-500/20 text-slate-200',
  },
};

export function generateFraudAlertCode(): string {
  const d = new Date();
  const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}`;
  let rand = '';
  try {
    const arr = new Uint8Array(2);
    crypto.getRandomValues(arr);
    rand = Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  } catch {
    rand = Math.random().toString(16).slice(2, 6).toUpperCase();
  }
  return `FRD-${stamp}-${rand}`;
}

export function readLocalFraudAlerts(): FraudAlert[] {
  try {
    const raw = localStorage.getItem(LOCAL_FRAUD_ALERTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as FraudAlert[]).slice(0, MAX_LOCAL_ALERTS) : [];
  } catch {
    return [];
  }
}

function saveLocalFraudAlerts(list: FraudAlert[]): void {
  try {
    localStorage.setItem(LOCAL_FRAUD_ALERTS_KEY, JSON.stringify(list.slice(0, MAX_LOCAL_ALERTS)));
  } catch {
    // ignore quota errors
  }
}

export function mergeFraudAlerts(remote: FraudAlert[], local: FraudAlert[]): FraudAlert[] {
  const map = new Map<string, FraudAlert>();
  local.forEach((a) => map.set(a.id, a));
  remote.forEach((a) => map.set(a.id, a));
  return Array.from(map.values()).sort((a, b) => {
    const ta = a.createdAt?.toMillis?.() || Date.parse(a.createdAtIso || '') || 0;
    const tb = b.createdAt?.toMillis?.() || Date.parse(b.createdAtIso || '') || 0;
    return tb - ta;
  });
}

export function readFraudThresholds(settings?: ProgramSettings): FraudThresholdConfig {
  try {
    const raw = localStorage.getItem(LOCAL_FRAUD_THRESHOLDS_KEY);
    const local = raw ? (JSON.parse(raw) as Partial<FraudThresholdConfig>) : {};
    return {
      ...DEFAULT_FRAUD_THRESHOLDS,
      ...(settings?.fraudThresholds || {}),
      ...local,
    };
  } catch {
    return {
      ...DEFAULT_FRAUD_THRESHOLDS,
      ...(settings?.fraudThresholds || {}),
    };
  }
}

export async function saveFraudThresholds(
  next: FraudThresholdConfig,
  actorEmail: string
): Promise<{ syncedToCloud: boolean }> {
  const clean: FraudThresholdConfig = {
    maxDistributionsPerMonth: Math.max(1, Math.min(31, Math.floor(next.maxDistributionsPerMonth || 3))),
    suspiciousStockAdjustmentQty: Math.max(1, Math.min(100000, Math.floor(next.suspiciousStockAdjustmentQty || 100))),
    sharedPhoneThreshold: Math.max(2, Math.min(20, Math.floor(next.sharedPhoneThreshold || 2))),
    sharedNomineeNidThreshold: Math.max(2, Math.min(20, Math.floor(next.sharedNomineeNidThreshold || 2))),
    failedVerificationBurstCount: Math.max(2, Math.min(20, Math.floor(next.failedVerificationBurstCount || 3))),
    largeLimitOverrideMultiplier: Math.max(1.2, Math.min(10, Number(next.largeLimitOverrideMultiplier || 2))),
  };
  try {
    localStorage.setItem(LOCAL_FRAUD_THRESHOLDS_KEY, JSON.stringify(clean));
  } catch {
    // ignore
  }

  let syncedToCloud = false;
  try {
    await updateDoc(doc(db, 'settings', 'program'), {
      fraudThresholds: clean,
      updatedBy: actorEmail.toLowerCase(),
      updatedAt: serverTimestamp(),
    });
    syncedToCloud = true;
  } catch {
    // non-fatal before rules publish
  }

  await recordAuditLog({
    category: 'fraud',
    action: 'ফ্রড ডিটেকশন থ্রেশহোল্ড আপডেট',
    details: `মাসিক সীমা: ${clean.maxDistributionsPerMonth}, স্টক সমন্বয়: ${clean.suspiciousStockAdjustmentQty}, অভিন্ন ফোন: ${clean.sharedPhoneThreshold}, অভিন্ন নমিনি: ${clean.sharedNomineeNidThreshold}, ব্যর্থ যাচাই: ${clean.failedVerificationBurstCount}`,
    actorEmail,
    actorRole: 'admin',
    targetId: 'settings/program',
  });

  return { syncedToCloud };
}

/**
 * Creates a human-reviewed fraud alert (NEVER auto-suspends or condemns a beneficiary).
 * Deduplicates by `fingerprint` against existing non-closed alerts.
 */
export async function createFraudAlert(params: {
  type: FraudAlertType;
  severity: FraudAlertSeverity;
  title: string;
  description: string;
  targetNid?: string;
  targetCardNumber?: string;
  targetName?: string;
  targetOwnerEmail?: string;
  scheduleId?: string;
  ward?: string;
  source: FraudAlert['source'];
  reportedByEmail: string;
  reportedByRole: 'admin' | 'sub_admin';
  fingerprint?: string;
  existingAlerts?: FraudAlert[];
}): Promise<FraudAlert | null> {
  const local = readLocalFraudAlerts();
  const pool = [...local, ...(params.existingAlerts || [])];
  if (params.fingerprint) {
    const dup = pool.find(
      (a) =>
        a.fingerprint === params.fingerprint &&
        a.status !== 'resolved' &&
        a.status !== 'false_positive'
    );
    if (dup) return null;
  }

  const ref = doc(collection(db, 'fraudAlerts'));
  const alertCode = generateFraudAlertCode();
  const nowIso = new Date().toISOString();
  const cleanNid = params.targetNid ? params.targetNid.replace(/\D/g, '').slice(0, 17) : '';
  const masked = cleanNid ? maskNid(cleanNid) : undefined;

  const alert: FraudAlert = {
    id: ref.id,
    alertCode,
    type: params.type,
    severity: params.severity,
    status: 'open',
    title: params.title.trim().slice(0, 140),
    description: params.description.trim().slice(0, 600),
    ...(masked ? { maskedNid: masked } : {}),
    ...(cleanNid && cleanNid.length >= 10 ? { targetNid: cleanNid } : {}),
    ...(params.targetCardNumber
      ? { targetCardNumber: params.targetCardNumber.trim().slice(0, 32) }
      : {}),
    ...(params.targetName ? { targetName: params.targetName.trim().slice(0, 100) } : {}),
    ...(params.targetOwnerEmail
      ? { targetOwnerEmail: params.targetOwnerEmail.trim().toLowerCase().slice(0, 160) }
      : {}),
    ...(params.scheduleId ? { scheduleId: params.scheduleId.trim().slice(0, 128) } : {}),
    ...(params.ward ? { ward: params.ward.trim().slice(0, 80) } : {}),
    source: params.source,
    reportedByEmail: params.reportedByEmail.trim().toLowerCase().slice(0, 160),
    reportedByRole: params.reportedByRole,
    customerNotified: false,
    accountSuspendedAction: false,
    notes: [],
    ...(params.fingerprint ? { fingerprint: params.fingerprint.slice(0, 120) } : {}),
    createdAtIso: nowIso,
    updatedAtIso: nowIso,
  };

  saveLocalFraudAlerts([alert, ...local.filter((a) => a.id !== alert.id)]);

  try {
    await setDoc(ref, {
      ...alert,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal before external Firestore rules publish; kept locally
  }

  await recordAuditLog({
    category: 'fraud',
    action: `নতুন নিরাপত্তা অ্যালার্ট (${alertCode})`,
    details: `${alert.title} · ধরন: ${FRAUD_TYPE_LABELS[alert.type].bn} · তীব্রতা: ${alert.severity}`,
    actorEmail: params.reportedByEmail,
    actorRole: params.reportedByRole,
    targetId: alertCode,
    area: alert.ward,
    result: 'blocked',
  });

  return alert;
}

export async function updateFraudAlertInvestigation(params: {
  alert: FraudAlert;
  actorEmail: string;
  actorRole: 'admin' | 'sub_admin';
  nextStatus: FraudAlertStatus;
  nextSeverity?: FraudAlertSeverity;
  noteText?: string;
  customerNotified?: boolean;
  accountSuspendedAction?: boolean;
}): Promise<FraudAlert> {
  const nowIso = new Date().toISOString();
  const prevNotes = Array.isArray(params.alert.notes) ? params.alert.notes : [];
  const trimmedNote = (params.noteText || '').trim().slice(0, 350);
  const nextNotes: FraudInvestigationNote[] = trimmedNote
    ? [
        ...prevNotes,
        {
          note: trimmedNote,
          actorEmail: params.actorEmail.toLowerCase(),
          actorRole: params.actorRole as UserRole,
          timestampIso: nowIso,
          statusAfter: params.nextStatus,
        },
      ].slice(-25)
    : prevNotes.slice(-25);

  const isAdmin = params.actorRole === 'admin';
  const safeStatus: FraudAlertStatus = isAdmin
    ? params.nextStatus
    : params.nextStatus === 'escalated' || params.nextStatus === 'under_review'
      ? params.nextStatus
      : 'under_review';

  const updated: FraudAlert = {
    ...params.alert,
    status: safeStatus,
    severity: isAdmin && params.nextSeverity ? params.nextSeverity : params.alert.severity,
    reviewedByEmail: isAdmin ? params.actorEmail.toLowerCase() : params.alert.reviewedByEmail,
    customerNotified:
      isAdmin && typeof params.customerNotified === 'boolean'
        ? params.customerNotified
        : params.alert.customerNotified,
    accountSuspendedAction:
      isAdmin && typeof params.accountSuspendedAction === 'boolean'
        ? params.accountSuspendedAction
        : params.alert.accountSuspendedAction,
    notes: nextNotes,
    updatedAtIso: nowIso,
  };

  const local = readLocalFraudAlerts();
  saveLocalFraudAlerts([updated, ...local.filter((a) => a.id !== updated.id)]);

  try {
    const patch: Record<string, unknown> = {
      status: updated.status,
      notes: nextNotes,
      updatedAtIso: nowIso,
      updatedAt: serverTimestamp(),
    };
    if (isAdmin) {
      patch.severity = updated.severity;
      patch.reviewedByEmail = params.actorEmail.toLowerCase();
      if (typeof updated.customerNotified === 'boolean') {
        patch.customerNotified = updated.customerNotified;
      }
      if (typeof updated.accountSuspendedAction === 'boolean') {
        patch.accountSuspendedAction = updated.accountSuspendedAction;
      }
    }
    await updateDoc(doc(db, 'fraudAlerts', params.alert.id), patch);
  } catch {
    // remains mirrored locally
  }

  await recordAuditLog({
    category: 'fraud',
    action: `ফ্রড অ্যালার্ট তদন্ত আপডেট (${params.alert.alertCode})`,
    details: `${params.alert.title}${trimmedNote ? ` · নোট: ${trimmedNote}` : ''}`,
    actorEmail: params.actorEmail,
    actorRole: params.actorRole,
    targetId: params.alert.alertCode,
    previousValue: params.alert.status,
    newValue: updated.status,
    area: params.alert.ward,
  });

  return updated;
}

export async function notifyCustomerOfSuspiciousActivity(params: {
  alert: FraudAlert;
  actorEmail: string;
}): Promise<boolean> {
  const email = (params.alert.targetOwnerEmail || '').trim().toLowerCase();
  if (!email) return false;
  const title = 'নিরাপত্তা সতর্কতা: আপনার স্মার্ট কার্ড যাচাইয়ে অসঙ্গতি';
  const message = `সম্মানিত ${params.alert.targetName || 'গ্রাহক'}, আপনার কার্ড (${params.alert.targetCardNumber || 'TCB'})${
    params.alert.maskedNid ? `, NID: ${params.alert.maskedNid}` : ''
  }-এর বিপরীতে একটি অস্বাভাবিক কার্যক্রম (${FRAUD_TYPE_LABELS[params.alert.type].bn}) লক্ষ্য করা হয়েছে এবং নিরাপত্তার স্বার্থে পর্যালোচনা করা হচ্ছে। আপনি না করে থাকলে অনুগ্রহ করে নিকটস্থ বিতরণ কেন্দ্র বা হেল্প ও সাপোর্ট বিভাগে যোগাযোগ করুন। (রেফারেন্স: ${params.alert.alertCode})`;

  try {
    await setDoc(doc(collection(db, 'notifications')), {
      type: 'security_alert',
      title,
      message,
      targetScope: 'user',
      targetEmail: email,
      ...(params.alert.targetNid ? { targetNid: params.alert.targetNid } : {}),
      createdBy: params.actorEmail.toLowerCase(),
      createdAt: serverTimestamp(),
    });
    return true;
  } catch {
    try {
      await setDoc(doc(collection(db, 'notifications')), {
        type: 'account_status',
        title,
        message,
        targetScope: 'user',
        targetEmail: email,
        ...(params.alert.targetNid ? { targetNid: params.alert.targetNid } : {}),
        createdBy: params.actorEmail.toLowerCase(),
        createdAt: serverTimestamp(),
      });
      return true;
    } catch {
      return false;
    }
  }
}

// In-memory burst tracker for repeated failed QR lookups
const failedLookupTimestamps: number[] = [];

export function trackFailedQrVerificationBurst(params: {
  staffEmail: string;
  actorRole: 'admin' | 'sub_admin';
  ward?: string;
  threshold?: number;
  existingAlerts?: FraudAlert[];
}): void {
  const now = Date.now();
  const windowMs = 5 * 60_000;
  while (failedLookupTimestamps.length > 0 && now - failedLookupTimestamps[0] > windowMs) {
    failedLookupTimestamps.shift();
  }
  failedLookupTimestamps.push(now);
  const limit = Math.max(2, params.threshold ?? DEFAULT_FRAUD_THRESHOLDS.failedVerificationBurstCount);
  if (failedLookupTimestamps.length === limit) {
    const bucket = Math.floor(now / windowMs);
    void createFraudAlert({
      type: 'repeated_failed_verification',
      severity: 'medium',
      title: `৫ মিনিটে ${limit} বার ব্যর্থ QR/NID যাচাই`,
      description: `${params.staffEmail} অ্যাকাউন্ট থেকে গত ৫ মিনিটে পরপর ${limit}টি অবৈধ বা অমিল QR/NID যাচাইয়ের চেষ্টা হয়েছে। অনুগ্রহ করে মানবিক পর্যালোচনা করুন।`,
      ward: params.ward,
      source: 'auto_qr',
      reportedByEmail: params.staffEmail,
      reportedByRole: params.actorRole,
      fingerprint: `burst_fail_${params.staffEmail}_${bucket}`,
      existingAlerts: params.existingAlerts,
    });
  }
}

/**
 * Deterministic real-data anomaly scanner over live Firestore collections.
 * Never fabricates alerts; strictly emits human-review alerts based on Admin's configured thresholds.
 */
export async function runLiveAnomalyScan(params: {
  beneficiaries: Beneficiary[];
  distributions: DistributionRecord[];
  stockLogs: StockLog[];
  beneficiaryLimits: BeneficiaryLimitConfig[];
  products: Product[];
  auditLogs: AuditLogEntry[];
  existingAlerts: FraudAlert[];
  thresholds: FraudThresholdConfig;
  actorEmail: string;
  actorRole: 'admin' | 'sub_admin';
  restrictedWard?: string;
}): Promise<{ created: number; scannedChecks: number }> {
  const {
    beneficiaries,
    distributions,
    stockLogs,
    beneficiaryLimits,
    products,
    auditLogs,
    existingAlerts,
    thresholds,
    actorEmail,
    actorRole,
    restrictedWard,
  } = params;

  const wardFilter = (restrictedWard || '').trim().toLowerCase();
  const scopedBens = wardFilter
    ? beneficiaries.filter((b) => (b.ward || '').trim().toLowerCase().includes(wardFilter))
    : beneficiaries;

  let created = 0;
  let scannedChecks = 0;
  const allAlerts = [...existingAlerts];

  const emit = async (p: Omit<Parameters<typeof createFraudAlert>[0], 'existingAlerts' | 'reportedByEmail' | 'reportedByRole' | 'source'>) => {
    const res = await createFraudAlert({
      ...p,
      source: 'auto_scan',
      reportedByEmail: actorEmail,
      reportedByRole: actorRole,
      existingAlerts: allAlerts,
    });
    if (res) {
      created += 1;
      allAlerts.unshift(res);
    }
  };

  // 1. Multiple accounts sharing same phone number
  scannedChecks++;
  const byPhone = new Map<string, Beneficiary[]>();
  scopedBens.forEach((b) => {
    const ph = (b.phone || '').replace(/\D/g, '');
    if (ph.length === 11) {
      const list = byPhone.get(ph) || [];
      list.push(b);
      byPhone.set(ph, list);
    }
  });
  for (const [phone, group] of byPhone.entries()) {
    if (group.length >= thresholds.sharedPhoneThreshold) {
      const maskedPhone = `${phone.slice(0, 3)}*****${phone.slice(-3)}`;
      const sample = group[0];
      await emit({
        type: 'shared_account_info',
        severity: group.length >= 4 ? 'high' : 'medium',
        title: `একই মোবাইল নম্বরে ${group.length}টি গ্রাহক অ্যাকাউন্ট`,
        description: `${maskedPhone} নম্বরটি ${group.length}টি ভিন্ন কার্ডে (${group
          .slice(0, 4)
          .map((g) => `${g.name} [${g.cardNumber}]`)
          .join(', ')}) ব্যবহৃত হয়েছে। পারিবারিক শেয়ারিং নাকি ডুপ্লিকেট নিবন্ধন তা যাচাই করুন।`,
        targetNid: sample.nidNumber,
        targetCardNumber: sample.cardNumber,
        targetName: sample.name,
        targetOwnerEmail: sample.ownerEmail,
        ward: sample.ward,
        fingerprint: `shared_phone_${phone}_${group.length}`,
      });
    }
  }

  // 2. Multiple accounts sharing same nominee NID
  scannedChecks++;
  const byNominee = new Map<string, Beneficiary[]>();
  scopedBens.forEach((b) => {
    const nn = (b.nomineeNid || '').replace(/\D/g, '');
    if (nn.length >= 10) {
      const list = byNominee.get(nn) || [];
      list.push(b);
      byNominee.set(nn, list);
    }
  });
  for (const [nomNid, group] of byNominee.entries()) {
    if (group.length >= thresholds.sharedNomineeNidThreshold) {
      const sample = group[0];
      await emit({
        type: 'multiple_registration_attempts',
        severity: group.length >= 3 ? 'high' : 'medium',
        title: `একই নমিনি NID ${group.length}টি কার্ডে যুক্ত`,
        description: `নমিনি NID (${maskNid(nomNid)}) মোট ${group.length}টি কার্ডে (${group
          .slice(0, 3)
          .map((g) => g.cardNumber)
          .join(', ')}) নিবন্ধিত। যাচাই করে নিশ্চিত করুন।`,
        targetNid: sample.nidNumber,
        targetCardNumber: sample.cardNumber,
        targetName: sample.name,
        ward: sample.ward,
        fingerprint: `shared_nominee_${nomNid}_${group.length}`,
      });
    }
  }

  // 3. Abnormal monthly distribution frequency per beneficiary
  scannedChecks++;
  const benMap = new Map(scopedBens.map((b) => [b.nidNumber, b]));
  const distByNidMonth = new Map<string, DistributionRecord[]>();
  distributions.forEach((d) => {
    if (wardFilter && !benMap.has(d.nidNumber)) return;
    const mk = (d.distributionDate || '').slice(0, 7);
    if (!mk) return;
    const key = `${d.nidNumber}_${mk}`;
    const list = distByNidMonth.get(key) || [];
    list.push(d);
    distByNidMonth.set(key, list);
  });
  for (const [key, list] of distByNidMonth.entries()) {
    if (list.length > thresholds.maxDistributionsPerMonth) {
      const sample = list[0];
      const ben = benMap.get(sample.nidNumber);
      const mk = key.split('_')[1];
      await emit({
        type: 'abnormal_distribution_frequency',
        severity: list.length >= thresholds.maxDistributionsPerMonth + 2 ? 'high' : 'medium',
        title: `${mk} মাসে ${list.length} বার পণ্য গ্রহণ (থ্রেশহোল্ড: ${thresholds.maxDistributionsPerMonth})`,
        description: `${sample.beneficiaryName} (${sample.cardNumber}) ${mk} মাসে মোট ${list.length}টি বিতরণে পণ্য গ্রহণ করেছেন। বিশেষ কোটা না থাকলে পর্যালোচনা করুন।`,
        targetNid: sample.nidNumber,
        targetCardNumber: sample.cardNumber,
        targetName: sample.beneficiaryName,
        targetOwnerEmail: ben?.ownerEmail || sample.ownerEmail,
        ward: ben?.ward,
        fingerprint: `freq_${key}_${list.length}`,
      });
    }
  }

  // 4. Suspicious large manual stock adjustments (Admin global or ward-matched)
  scannedChecks++;
  for (const log of stockLogs) {
    if (log.type !== 'adjustment') continue;
    if (wardFilter && log.ward && !log.ward.toLowerCase().includes(wardFilter)) continue;
    if (Math.abs(log.quantity) >= thresholds.suspiciousStockAdjustmentQty) {
      await emit({
        type: 'suspicious_stock_adjustment',
        severity: log.quantity < 0 ? 'high' : 'medium',
        title: `বড় পরিমাণ স্টক সমন্বয়: ${log.productName} (${log.quantity > 0 ? `+${log.quantity}` : log.quantity})`,
        description: `${log.createdBy} কর্তৃক ${log.productName}-এ ${log.quantity} একক সমন্বয় করা হয়েছে (থ্রেশহোল্ড: ${thresholds.suspiciousStockAdjustmentQty})। নোট: ${log.note || 'উল্লেখ নেই'}।`,
        ward: log.ward,
        fingerprint: `stock_adj_${log.id}`,
      });
    }
  }

  // 5. Unusual large beneficiary limit overrides
  scannedChecks++;
  const prodMap = new Map(products.map((p) => [p.id, p]));
  for (const cfg of beneficiaryLimits) {
    if (wardFilter && cfg.ward && !cfg.ward.toLowerCase().includes(wardFilter)) continue;
    for (const [pid, ov] of Object.entries(cfg.productLimits || {})) {
      const prod = prodMap.get(pid);
      const base =
        prod?.monthlyLimit && prod.monthlyLimit > 0
          ? prod.monthlyLimit
          : (prod?.unitPerBeneficiary || 1) * 2;
      const totalAllowed = (Number(ov.monthlyLimit) || 0) + (Number(ov.specialQuota) || 0);
      if (base > 0 && totalAllowed >= base * thresholds.largeLimitOverrideMultiplier) {
        await emit({
          type: 'unusual_limit_change',
          severity: 'medium',
          title: `স্বাভাবিকের তুলনায় বড় মাসিক কোটা: ${cfg.beneficiaryName}`,
          description: `${prod?.name || pid}-এর ডিফল্ট সীমা ${base}, কিন্তু ${cfg.beneficiaryName}-এর জন্য মোট ${totalAllowed} নির্ধারিত হয়েছে (আপডেট: ${cfg.updatedBy})।`,
          targetNid: cfg.nidNumber,
          targetCardNumber: cfg.cardNumber,
          targetName: cfg.beneficiaryName,
          targetOwnerEmail: cfg.ownerEmail,
          ward: cfg.ward,
          fingerprint: `limit_ov_${cfg.nidNumber}_${pid}_${totalAllowed}`,
        });
      }
    }
  }

  // 6. Unusual failed login/auth bursts in auditLogs
  scannedChecks++;
  const recentCutoff = Date.now() - 24 * 3600_000;
  const failedByActor = new Map<string, number>();
  auditLogs.forEach((l) => {
    if (l.category === 'login' && (l.result === 'failure' || l.result === 'blocked')) {
      const ts = l.createdAt?.toMillis?.() || Date.parse(l.createdAtIso || '') || 0;
      if (ts >= recentCutoff) {
        failedByActor.set(l.actorEmail, (failedByActor.get(l.actorEmail) || 0) + 1);
      }
    }
  });
  for (const [actor, cnt] of failedByActor.entries()) {
    if (cnt >= thresholds.failedVerificationBurstCount) {
      await emit({
        type: 'unusual_login_attempts',
        severity: cnt >= 6 ? 'high' : 'medium',
        title: `২৪ ঘণ্টায় ${cnt}টি ব্যর্থ লগইন চেষ্টা`,
        description: `${actor} অ্যাকাউন্ট থেকে গত ২৪ ঘণ্টায় ${cnt} বার ব্যর্থ লগইন চেষ্টা শনাক্ত হয়েছে।`,
        fingerprint: `login_fail_${actor}_${new Date().toISOString().slice(0, 10)}`,
      });
    }
  }

  return { created, scannedChecks };
}
