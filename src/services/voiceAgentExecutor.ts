import {
  collection,
  doc,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { db } from '../firebase';
import type {
  AppLanguage,
  Beneficiary,
  DistributionRecord,
  DistributionSchedule,
  Product,
  SupportTicket,
} from '../types';
import { recordAuditLog } from './auditService';
import {
  exportReportToPdf,
  exportReportToXlsx,
  type ExportReportPayload,
} from './reportExportService';
import { formatCurrency } from '../utils/helpers';
import { toBnDigits, type AgentAction, type AgentCapabilities } from './voiceAgentBrain';

export interface VoiceActionExecutionContext {
  role: 'admin' | 'sub_admin';
  staffEmail: string;
  brandName: string;
  brandSubtitle?: string;
  lang: AppLanguage;
  assignedWard?: string;
  beneficiaries: Beneficiary[];
  products: Product[];
  schedules: DistributionSchedule[];
  distributions: DistributionRecord[];
  supportTickets: SupportTicket[];
  capabilities: Required<AgentCapabilities>;
  onNotifySuccess?: (msg: string) => void;
  onRefreshInventory?: () => void;
}

export interface VoiceActionExecutionResult {
  ok: boolean;
  message: string;
}

function maskNidForExport(nid: string): string {
  const clean = (nid || '').trim();
  if (clean.length <= 6) return clean;
  return `${clean.slice(0, 3)}****${clean.slice(-4)}`;
}

function maskPhoneForExport(phone: string): string {
  const clean = (phone || '').trim();
  if (clean.length !== 11) return clean;
  return `${clean.slice(0, 3)}****${clean.slice(-4)}`;
}

function isPermissionDeniedError(err: unknown): boolean {
  const code = (err as { code?: string })?.code || '';
  const msg = err instanceof Error ? err.message : String(err);
  return code === 'permission-denied' || msg.includes('PERMISSION_DENIED') || msg.includes('Missing or insufficient permissions');
}

async function createFirestoreNotification(payload: {
  type: 'distribution_announcement' | 'account_approved' | 'account_rejected';
  title: string;
  message: string;
  targetScope: 'all' | 'user';
  targetEmail: string;
  targetWard?: string;
  targetNid?: string;
  createdBy: string;
}): Promise<void> {
  const ref = doc(collection(db, 'notifications'));
  const docData: Record<string, unknown> = {
    type: payload.type,
    title: payload.title.trim().slice(0, 140),
    message: payload.message.trim().slice(0, 1200),
    targetScope: payload.targetScope,
    targetEmail: payload.targetEmail.trim().slice(0, 160),
    createdBy: payload.createdBy.trim().slice(0, 160),
    createdAt: serverTimestamp(),
  };
  if (payload.targetWard) {
    docData.targetWard = payload.targetWard.trim().slice(0, 80);
  }
  if (payload.targetNid && /^[0-9]{10,17}$/.test(payload.targetNid)) {
    docData.targetNid = payload.targetNid;
  }
  await setDoc(ref, docData);
}

function buildReportPayload(
  action: AgentAction,
  ctx: VoiceActionExecutionContext
): ExportReportPayload {
  const todayIso = new Date().toISOString().slice(0, 10);
  const monthKey = todayIso.slice(0, 7);
  const scopeText =
    ctx.role === 'sub_admin' && ctx.assignedWard
      ? `এলাকা: ${ctx.assignedWard}`
      : 'সকল এলাকা';

  const kind = action.reportKind || 'beneficiaries';
  const base = {
    brandName: ctx.brandName,
    brandSubtitle: ctx.brandSubtitle,
    lang: ctx.lang,
    generatedBy: ctx.staffEmail,
    generatedByRole: ctx.role,
    dateRangeLabel: `তারিখ: ${todayIso}`,
    filterSummary: `${scopeText} · ভয়েস সহায়ক এক্সপোর্ট`,
    privacyNote: 'নিরাপত্তার স্বার্থে NID ও ফোন নম্বর আংশিক মাস্ক করা হয়েছে।',
  };

  if (kind === 'beneficiaries' || kind === 'pending' || kind === 'approved') {
    const list =
      kind === 'pending'
        ? ctx.beneficiaries.filter((b) => b.status === 'pending')
        : kind === 'approved'
          ? ctx.beneficiaries.filter((b) => b.status === 'approved' && !b.isSuspended)
          : ctx.beneficiaries;
    const title =
      kind === 'pending'
        ? 'পেন্ডিং আবেদন তালিকা'
        : kind === 'approved'
          ? 'অনুমোদিত গ্রাহক তালিকা'
          : 'সকল গ্রাহক তালিকা';
    return {
      ...base,
      fileBaseName: `jonosheba_${kind}_${todayIso}`,
      sheetName: 'Beneficiaries',
      reportTitle: title,
      reportCode: kind === 'pending' ? 'RPT-BEN-PEND' : kind === 'approved' ? 'RPT-BEN-APPR' : 'RPT-BEN-ALL',
      totalCountLabel: `মোট রেকর্ড: ${list.length}`,
      summaryMetrics: [
        { label: 'মোট তালিকাভুক্ত', value: String(list.length) },
        { label: 'অনুমোদিত', value: String(list.filter((b) => b.status === 'approved').length) },
        { label: 'পেন্ডিং', value: String(list.filter((b) => b.status === 'pending').length) },
        { label: 'স্থগিত', value: String(list.filter((b) => b.isSuspended).length) },
      ],
      headers: ['ক্রম', 'কার্ড নম্বর', 'নাম', 'পিতার নাম', 'NID (মাস্কড)', 'ফোন (মাস্কড)', 'ওয়ার্ড', 'কেন্দ্র', 'অবস্থা'],
      rows: list.map((b, i) => [
        i + 1,
        b.cardNumber || '—',
        b.name,
        b.fatherName || '—',
        maskNidForExport(b.nidNumber),
        maskPhoneForExport(b.phone),
        b.ward || '—',
        b.center || '—',
        b.isSuspended ? 'স্থগিত' : b.status === 'approved' ? 'অনুমোদিত' : b.status === 'rejected' ? 'বাতিল' : 'পেন্ডিং',
      ]),
    };
  }

  if (kind === 'distributions' || kind === 'monthly_distributions') {
    const list =
      kind === 'monthly_distributions'
        ? ctx.distributions.filter((d) => d.distributionDate.startsWith(monthKey))
        : ctx.distributions;
    const totalAmount = list.reduce((s, d) => s + (Number(d.totalPrice) || 0), 0);
    return {
      ...base,
      fileBaseName: `jonosheba_${kind}_${todayIso}`,
      sheetName: 'Distributions',
      reportTitle: kind === 'monthly_distributions' ? `মাসিক বিতরণ রিপোর্ট (${monthKey})` : 'সম্পূর্ণ বিতরণ রিপোর্ট',
      reportCode: kind === 'monthly_distributions' ? 'RPT-DIST-MON' : 'RPT-DIST-ALL',
      totalCountLabel: `মোট বিতরণ: ${list.length}`,
      summaryMetrics: [
        { label: 'মোট বিতরণ', value: String(list.length) },
        { label: 'মোট বিক্রয় মূল্য', value: formatCurrency(totalAmount) },
      ],
      headers: ['ক্রম', 'তারিখ', 'সময়সূচি', 'কার্ড নম্বর', 'গ্রাহকের নাম', 'NID (মাস্কড)', 'ওয়ার্ড', 'গ্রহণকারী', 'মূল্য (টাকা)'],
      rows: list.map((d, i) => [
        i + 1,
        d.distributionDate,
        d.scheduleTitle,
        d.cardNumber || '—',
        d.beneficiaryName,
        maskNidForExport(d.nidNumber),
        d.ward || '—',
        d.collectedBy === 'nominee' ? `নমিনি (${d.collectorName || '—'})` : 'সরাসরি গ্রাহক',
        Number(d.totalPrice) || 0,
      ]),
    };
  }

  if (kind === 'stock' || kind === 'low_stock') {
    const list =
      kind === 'low_stock'
        ? ctx.products.filter((p) => p.isActive && Number(p.stockQuantity ?? 0) <= Number(p.minStockAlert ?? 10))
        : ctx.products;
    return {
      ...base,
      fileBaseName: `jonosheba_${kind}_${todayIso}`,
      sheetName: 'Stock',
      reportTitle: kind === 'low_stock' ? 'কম স্টক সতর্কতা রিপোর্ট' : 'পণ্য ও স্টক রিপোর্ট',
      reportCode: kind === 'low_stock' ? 'RPT-STK-LOW' : 'RPT-STK-ALL',
      totalCountLabel: `মোট পণ্য: ${list.length}`,
      summaryMetrics: [
        { label: 'মোট পণ্য', value: String(list.length) },
        { label: 'সক্রিয়', value: String(list.filter((p) => p.isActive).length) },
      ],
      headers: ['ক্রম', 'পণ্যের নাম', 'একক', 'ন্যায্য মূল্য', 'মজুদ', 'বিতরণকৃত', 'সতর্কতা সীমা', 'অবস্থা'],
      rows: list.map((p, i) => [
        i + 1,
        p.name,
        p.unit,
        Number(p.fairPrice) || 0,
        Number(p.stockQuantity ?? 0),
        Number(p.distributedQuantity ?? 0),
        Number(p.minStockAlert ?? 10),
        p.isActive ? 'সক্রিয়' : 'নিষ্ক্রিয়',
      ]),
    };
  }

  if (kind === 'complaints') {
    const list = ctx.supportTickets;
    return {
      ...base,
      fileBaseName: `jonosheba_complaints_${todayIso}`,
      sheetName: 'Complaints',
      reportTitle: 'অভিযোগ ও সাপোর্ট রিপোর্ট',
      reportCode: 'RPT-CMP-ALL',
      totalCountLabel: `মোট অভিযোগ: ${list.length}`,
      summaryMetrics: [
        { label: 'মোট অভিযোগ', value: String(list.length) },
        { label: 'সমাধানকৃত', value: String(list.filter((t) => t.status === 'resolved' || t.status === 'closed').length) },
      ],
      headers: ['ক্রম', 'টিকেট কোড', 'নাগরিক', 'বিষয়', 'ক্যাটাগরি', 'ওয়ার্ড', 'অবস্থা'],
      rows: list.map((t, i) => [
        i + 1,
        t.ticketCode || t.id.slice(0, 8),
        t.citizenName,
        t.subject,
        t.category,
        t.ward || '—',
        t.status,
      ]),
    };
  }

  // schedules
  return {
    ...base,
    fileBaseName: `jonosheba_schedules_${todayIso}`,
    sheetName: 'Schedules',
    reportTitle: 'বিতরণ সময়সূচি রিপোর্ট',
    reportCode: 'RPT-SCH-ALL',
    totalCountLabel: `মোট সময়সূচি: ${ctx.schedules.length}`,
    summaryMetrics: [
      { label: 'মোট সময়সূচি', value: String(ctx.schedules.length) },
      { label: 'বাতিলকৃত', value: String(ctx.schedules.filter((s) => s.status === 'cancelled').length) },
    ],
    headers: ['ক্রম', 'শিরোনাম', 'তারিখ', 'বার', 'সময়', 'স্থান', 'ওয়ার্ড', 'প্যাকেজ মূল্য', 'অবস্থা'],
    rows: ctx.schedules.map((s, i) => [
      i + 1,
      s.title,
      s.distributionDate,
      s.dayName,
      s.timeRange,
      s.location,
      s.ward || 'সকল',
      Number(s.totalPrice) || 0,
      s.status === 'cancelled' ? 'বাতিল' : s.isLocked ? 'লকড' : 'আনলকড',
    ]),
  };
}

/**
 * Executes confirmed Phase 2 voice actions directly against Firestore / local export helpers.
 * Zero external AI API calls, zero billing — enforces strict RBAC and records immutable audit logs.
 */
export async function executeVoiceMutationAction(
  action: AgentAction,
  ctx: VoiceActionExecutionContext
): Promise<VoiceActionExecutionResult> {
  try {
    // 1. Send Notice / Broadcast
    if (action.type === 'send_notice') {
      if (!ctx.capabilities.canSendNotice) {
        return { ok: false, message: 'আপনার নোটিফিকেশন পাঠানোর অনুমতি নেই।' };
      }
      const title = (action.noticeTitle || 'জরুরি ঘোষণা').trim().slice(0, 140);
      const message = (action.noticeMessage || '').trim().slice(0, 1200);
      if (title.length < 2 || message.length < 2) {
        return { ok: false, message: 'নোটিশের শিরোনাম ও বার্তা কমপক্ষে ২ অক্ষরের হতে হবে।' };
      }

      let sentSummary = 'সকল গ্রাহকের কাছে';
      if (action.noticeAudience === 'ward' && action.ward) {
        const cleanWard = action.ward.trim();
        const wardUsers = ctx.beneficiaries.filter(
          (b) => (b.ward || '').trim().toLowerCase() === cleanWard.toLowerCase() && b.ownerEmail
        );
        if (wardUsers.length > 0 && wardUsers.length <= 40) {
          for (const u of wardUsers) {
            await createFirestoreNotification({
              type: 'distribution_announcement',
              title: `[${cleanWard}] ${title}`,
              message,
              targetScope: 'user',
              targetEmail: u.ownerEmail,
              targetWard: cleanWard,
              targetNid: u.nidNumber,
              createdBy: ctx.staffEmail,
            });
          }
          sentSummary = `${cleanWard}-এর ${toBnDigits(wardUsers.length)} জন গ্রাহকের কাছে`;
        } else {
          await createFirestoreNotification({
            type: 'distribution_announcement',
            title: `[${cleanWard}] ${title}`,
            message,
            targetScope: 'all',
            targetEmail: '',
            targetWard: cleanWard,
            createdBy: ctx.staffEmail,
          });
          sentSummary = `${cleanWard} এলাকাভিত্তিক ঘোষণা হিসেবে`;
        }
      } else {
        await createFirestoreNotification({
          type: 'distribution_announcement',
          title,
          message,
          targetScope: 'all',
          targetEmail: '',
          createdBy: ctx.staffEmail,
        });
      }

      void recordAuditLog({
        category: 'notification',
        action: 'ভয়েস সহায়ক: নোটিশ প্রেরণ',
        details: `${sentSummary} — ${title}`.slice(0, 360),
        actorEmail: ctx.staffEmail,
        actorRole: ctx.role,
        area: action.ward || ctx.assignedWard,
        result: 'success',
      });

      const okMsg = `সফল হয়েছে! ${sentSummary} নোটিশ পাঠানো হয়েছে।`;
      ctx.onNotifySuccess?.(okMsg);
      return { ok: true, message: okMsg };
    }

    // 2. Atomic Stock Update (Admin ONLY)
    if (action.type === 'update_stock') {
      if (ctx.role !== 'admin' || !ctx.capabilities.canUpdateStock) {
        return { ok: false, message: 'স্টক আপডেট শুধুমাত্র অ্যাডমিন করতে পারবেন।' };
      }
      if (!action.productId || typeof action.stockQty !== 'number' || action.stockQty <= 0) {
        return { ok: false, message: 'সঠিক পণ্য বা পরিমাণ পাওয়া যায়নি।' };
      }

      const mode = action.stockMode || 'add';
      const prodRef = doc(db, 'products', action.productId);
      let finalBalance = 0;
      let finalName = action.productName || 'পণ্য';
      let finalUnit = action.productUnit || 'একক';

      await runTransaction(db, async (tx) => {
        const snap = await tx.get(prodRef);
        if (!snap.exists()) {
          throw new Error('PRODUCT_NOT_FOUND');
        }
        const data = snap.data() as Product;
        finalName = data.name;
        finalUnit = data.unit;
        const curStock = typeof data.stockQuantity === 'number' ? data.stockQuantity : 0;
        const curAlloc = typeof data.allocatedQuantity === 'number' ? data.allocatedQuantity : curStock;
        const curAdj = typeof data.adjustmentQuantity === 'number' ? data.adjustmentQuantity : 0;

        let nextStock = curStock;
        let delta = action.stockQty!;
        let logType: 'stock_in' | 'adjustment' = 'stock_in';

        if (mode === 'add') {
          nextStock = Math.round((curStock + action.stockQty!) * 100) / 100;
          delta = action.stockQty!;
          logType = 'stock_in';
        } else if (mode === 'deduct') {
          if (action.stockQty! > curStock) {
            throw new Error('INSUFFICIENT_STOCK');
          }
          nextStock = Math.round((curStock - action.stockQty!) * 100) / 100;
          delta = -action.stockQty!;
          logType = 'adjustment';
        } else {
          nextStock = Math.round(action.stockQty! * 100) / 100;
          delta = Math.round((nextStock - curStock) * 100) / 100;
          logType = 'adjustment';
        }

        finalBalance = nextStock;

        const updateData: Record<string, unknown> = {
          stockQuantity: nextStock,
          updatedAt: serverTimestamp(),
        };
        if (mode === 'add') {
          updateData.allocatedQuantity = Math.round((curAlloc + action.stockQty!) * 100) / 100;
        } else {
          updateData.adjustmentQuantity = Math.round((curAdj + delta) * 100) / 100;
        }
        tx.update(prodRef, updateData);

        const logRef = doc(collection(db, 'stockLogs'));
        tx.set(logRef, {
          type: logType,
          productId: action.productId,
          productName: data.name.slice(0, 100),
          quantity: delta,
          balanceAfter: nextStock,
          note: (action.stockNote || 'ভয়েস সহায়ক মাধ্যমে স্টক আপডেট').slice(0, 240),
          createdBy: ctx.staffEmail,
          createdAt: serverTimestamp(),
        });
      });

      void recordAuditLog({
        category: 'stock',
        action: 'ভয়েস সহায়ক: স্টক আপডেট',
        details: `${finalName} নতুন মজুদ: ${finalBalance} ${finalUnit}`.slice(0, 360),
        actorEmail: ctx.staffEmail,
        actorRole: ctx.role,
        targetId: action.productId,
        previousValue: String(action.stockCurrent ?? ''),
        newValue: String(finalBalance),
        result: 'success',
      });

      ctx.onRefreshInventory?.();
      const okMsg = `সফল হয়েছে! ${finalName}-এর নতুন মজুদ এখন ${toBnDigits(finalBalance)} ${finalUnit}।`;
      ctx.onNotifySuccess?.(okMsg);
      return { ok: true, message: okMsg };
    }

    // 3. Approve Beneficiary Application
    if (action.type === 'approve_beneficiary' && action.beneficiary) {
      if (!ctx.capabilities.canApprove) {
        return { ok: false, message: 'আপনার আবেদন অনুমোদনের অনুমতি নেই।' };
      }
      const b = action.beneficiary;
      // Verify still inside caller's authorized scope
      if (!ctx.beneficiaries.some((item) => item.nidNumber === b.nidNumber)) {
        return { ok: false, message: 'এই গ্রাহক আপনার অনুমোদিত এলাকার বাইরে।' };
      }

      try {
        await updateDoc(doc(db, 'beneficiaries', b.nidNumber), {
          status: 'approved',
          rejectionReason: '',
          correctionRequested: false,
          correctionNote: '',
          approvedBy: ctx.staffEmail,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        if (!isPermissionDeniedError(err)) throw err;
        await updateDoc(doc(db, 'beneficiaries', b.nidNumber), {
          status: 'approved',
          rejectionReason: '',
          approvedBy: ctx.staffEmail,
          updatedAt: serverTimestamp(),
        });
      }

      if (b.ownerEmail) {
        try {
          await createFirestoreNotification({
            type: 'account_approved',
            title: 'আপনার স্মার্ট কার্ড অনুমোদিত হয়েছে',
            message: `${b.name} (NID: ${b.nidNumber}), আপনার নিবন্ধন অনুমোদন করা হয়েছে। এখন আপনি অ্যাপ থেকে আপনার QR কোডসহ ডিজিটাল স্মার্ট কার্ড দেখতে পারবেন।`,
            targetScope: 'user',
            targetEmail: b.ownerEmail,
            targetNid: b.nidNumber,
            createdBy: ctx.staffEmail,
          });
        } catch {
          // non-fatal notification failure
        }
      }

      void recordAuditLog({
        category: 'user_management',
        action: 'ভয়েস সহায়ক: আবেদন অনুমোদন',
        details: `${b.name} (NID: ${b.nidNumber}) অনুমোদিত`,
        actorEmail: ctx.staffEmail,
        actorRole: ctx.role,
        targetId: b.nidNumber,
        area: b.ward || ctx.assignedWard,
        result: 'success',
      });

      const okMsg = `সফল হয়েছে! ${b.name}-এর আবেদন অনুমোদন করা হয়েছে।`;
      ctx.onNotifySuccess?.(okMsg);
      return { ok: true, message: okMsg };
    }

    // 4. Reject Beneficiary Application
    if (action.type === 'reject_beneficiary' && action.beneficiary) {
      if (!ctx.capabilities.canReject) {
        return { ok: false, message: 'আপনার আবেদন বাতিলের অনুমতি নেই।' };
      }
      const b = action.beneficiary;
      if (!ctx.beneficiaries.some((item) => item.nidNumber === b.nidNumber)) {
        return { ok: false, message: 'এই গ্রাহক আপনার অনুমোদিত এলাকার বাইরে।' };
      }
      const reason = (action.rejectionReason || 'NID তথ্যে অসঙ্গতি রয়েছে।').trim().slice(0, 240);

      await updateDoc(doc(db, 'beneficiaries', b.nidNumber), {
        status: 'rejected',
        rejectionReason: reason,
        approvedBy: ctx.staffEmail,
        updatedAt: serverTimestamp(),
      });

      if (b.ownerEmail) {
        try {
          await createFirestoreNotification({
            type: 'account_rejected',
            title: 'নিবন্ধন আবেদন বাতিল করা হয়েছে',
            message: `${b.name}, আপনার আবেদনটি বাতিল হয়েছে। কারণ: ${reason}। আপনি তথ্য সংশোধন করে পুনরায় জমা দিতে পারবেন।`,
            targetScope: 'user',
            targetEmail: b.ownerEmail,
            targetNid: b.nidNumber,
            createdBy: ctx.staffEmail,
          });
        } catch {
          // non-fatal notification failure
        }
      }

      void recordAuditLog({
        category: 'user_management',
        action: 'ভয়েস সহায়ক: আবেদন বাতিল',
        details: `${b.name} (NID: ${b.nidNumber}) · কারণ: ${reason}`.slice(0, 360),
        actorEmail: ctx.staffEmail,
        actorRole: ctx.role,
        targetId: b.nidNumber,
        area: b.ward || ctx.assignedWard,
        result: 'success',
      });

      const okMsg = `সফল হয়েছে! ${b.name}-এর আবেদন বাতিল করা হয়েছে (কারণ: ${reason})।`;
      ctx.onNotifySuccess?.(okMsg);
      return { ok: true, message: okMsg };
    }

    // 5. Export Report (Excel .xlsx / Vector PDF — 100% Free Local Generation)
    if (action.type === 'export_report') {
      if (!ctx.capabilities.canExportReports) {
        return { ok: false, message: 'আপনার রিপোর্ট ডাউনলোডের অনুমতি নেই।' };
      }
      const payload = buildReportPayload(action, ctx);
      const format = action.reportFormat === 'pdf' ? 'pdf' : 'xlsx';
      if (format === 'pdf') {
        exportReportToPdf(payload);
      } else {
        exportReportToXlsx(payload);
      }

      void recordAuditLog({
        category: 'report',
        action: 'ভয়েস সহায়ক: রিপোর্ট এক্সপোর্ট',
        details: `${payload.reportTitle} (${format.toUpperCase()}) · ${payload.totalCountLabel}`.slice(0, 360),
        actorEmail: ctx.staffEmail,
        actorRole: ctx.role,
        area: ctx.assignedWard,
        result: 'success',
      });

      const okMsg =
        format === 'pdf'
          ? `“${payload.reportTitle}” PDF প্রিন্ট/সেভ ডায়ালগ চালু করা হয়েছে।`
          : `“${payload.reportTitle}” Excel (.xlsx) ফাইল ডাউনলোড শুরু হয়েছে।`;
      ctx.onNotifySuccess?.(okMsg);
      return { ok: true, message: okMsg };
    }

    return { ok: false, message: 'অজানা অ্যাকশন অনুরোধ।' };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg === 'INSUFFICIENT_STOCK') {
      return { ok: false, message: 'পর্যাপ্ত স্টক না থাকায় কমানো যায়নি।' };
    }
    if (msg === 'PRODUCT_NOT_FOUND') {
      return { ok: false, message: 'পণ্যটি ডেটাবেজে পাওয়া যায়নি।' };
    }
    if (isPermissionDeniedError(err)) {
      return { ok: false, message: 'Firebase অনুমতিজনিত কারণে কাজটি সম্পন্ন হয়নি। রুলস ও লগইন অবস্থা যাচাই করুন।' };
    }
    return { ok: false, message: 'কাজটি সম্পন্ন করতে সমস্যা হয়েছে। ইন্টারনেট সংযোগ দেখে আবার চেষ্টা করুন।' };
  }
}
