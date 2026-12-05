import {
  collection,
  deleteDoc,
  doc,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { db } from '../firebase';
import { recordAuditLog } from './auditService';
import type {
  Beneficiary,
  BeneficiaryLimitConfig,
  BeneficiaryMonthlyUsage,
  CancellationReasonCategory,
  DistributionRecord,
  DistributionSchedule,
  Product,
  ProductLimitOverride,
  ScheduleStockReservation,
  StockLog,
  StockMovementType,
  UserRole,
} from '../types';

const LOCAL_STOCK_LOGS_EXT_KEY = 'tcb_stock_logs_ext_v1';
const LOCAL_PRODUCT_META_KEY = 'tcb_product_meta_v1';
const LOCAL_SCHEDULE_META_KEY = 'tcb_schedule_meta_v1';
const LOCAL_BENEFICIARY_LIMITS_KEY = 'tcb_beneficiary_limits_v1';
const LOCAL_BENEFICIARY_USAGE_KEY = 'tcb_beneficiary_usage_v1';
const MAX_LOCAL_STOCK_LOGS = 400;

export const CANCELLATION_REASON_LABELS: Record<CancellationReasonCategory, string> = {
  weather: 'প্রাকৃতিক দুর্যোগ / বৈরী আবহাওয়া',
  supply_delay: 'পণ্য সরবরাহে বিলম্ব / স্টক সংকট',
  administrative: 'প্রশাসনিক নির্দেশনা',
  venue_issue: 'বিতরণ কেন্দ্রের সমস্যা',
  public_holiday: 'সরকারি ছুটি / বিশেষ দিবস',
  security: 'নিরাপত্তাজনিত কারণ',
  other: 'অন্যান্য কারণ',
};

export interface ProductStockMetrics {
  received: number;
  distributed: number;
  adjustments: number;
  available: number;
  reserved: number;
  freeAvailable: number;
  minAlert: number;
  isLowStock: boolean;
  isOutOfStock: boolean;
}

export interface ProductEligibilityRow {
  productId: string;
  productName: string;
  unit: string;
  baseMonthlyLimit: number;
  overrideMonthlyLimit?: number;
  specialQuota: number;
  allowedMonthly: number;
  perDistributionLimit: number;
  alreadyReceived: number;
  requestedQty: number;
  remainingBefore: number;
  remainingAfter: number;
  exceedsMonthly: boolean;
  exceedsPerDist: boolean;
  hasCustomOverride: boolean;
  eligible: boolean;
  reason?: string;
}

export interface LocalProductMeta {
  adjustmentQuantity?: number;
  reservedQuantity?: number;
  minStockAlert?: number;
  monthlyLimit?: number;
  unitPerBeneficiary?: number;
  wardStock?: Record<string, number>;
  updatedAtIso?: string;
}

export interface LocalScheduleMeta {
  status?: DistributionSchedule['status'];
  cancellationCategory?: CancellationReasonCategory;
  cancellationReason?: string;
  cancellationDetails?: string;
  cancelledBy?: string;
  cancelledAtIso?: string;
  rescheduledDate?: string;
  rescheduledTimeRange?: string;
  rescheduledLocation?: string;
  rescheduledScheduleId?: string;
  rescheduledFromId?: string;
  expectedBeneficiaries?: number;
  reservedStock?: ScheduleStockReservation[];
  reservationReleased?: boolean;
}

function readJsonMap<T>(key: string): Record<string, T> {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, T>)
      : {};
  } catch {
    return {};
  }
}

function writeJsonMap<T>(key: string, data: Record<string, T>): void {
  try {
    localStorage.setItem(key, JSON.stringify(data));
  } catch {
    // ignore storage quota errors
  }
}

function readJsonList<T>(key: string): T[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function writeJsonList<T>(key: string, items: T[], maxItems: number): void {
  try {
    localStorage.setItem(key, JSON.stringify(items.slice(0, maxItems)));
  } catch {
    // ignore storage quota errors
  }
}

function roundQty(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.round(val * 100) / 100;
}

export function generateStockRefId(
  prefix: 'IN' | 'PUR' | 'DST' | 'ADJ' | 'RSV' | 'REL'
): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const bytes = new Uint8Array(3);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
  return `STK-${prefix}-${y}${m}${d}-${hex}`;
}

export function getCurrentMonthKey(dateStr?: string): string {
  if (dateStr && /^[0-9]{4}-[0-9]{2}/.test(dateStr)) {
    return dateStr.slice(0, 7);
  }
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

export function computeProductStockMetrics(product: Product): ProductStockMetrics {
  const distributed = Math.max(0, roundQty(Number(product.distributedQuantity ?? 0)));
  const adjustments = roundQty(Number(product.adjustmentQuantity ?? 0));
  const hasExplicitStock =
    typeof product.stockQuantity === 'number' && Number.isFinite(product.stockQuantity);
  const hasExplicitAlloc =
    typeof product.allocatedQuantity === 'number' && Number.isFinite(product.allocatedQuantity);

  let received = hasExplicitAlloc ? Math.max(0, roundQty(Number(product.allocatedQuantity))) : 0;
  let available = hasExplicitStock
    ? Math.max(0, roundQty(Number(product.stockQuantity)))
    : Math.max(0, roundQty(received - distributed + adjustments));

  // Keep formula Available = Received - Distributed + Adjustments consistent for legacy products
  if (!hasExplicitAlloc && hasExplicitStock) {
    received = Math.max(0, roundQty(available + distributed - adjustments));
  } else if (hasExplicitAlloc && !hasExplicitStock) {
    available = Math.max(0, roundQty(received - distributed + adjustments));
  }

  const reserved = Math.max(0, roundQty(Number(product.reservedQuantity ?? 0)));
  const freeAvailable = Math.max(0, roundQty(available - reserved));
  const minAlert = Math.max(
    0,
    roundQty(
      typeof product.minStockAlert === 'number' && Number.isFinite(product.minStockAlert)
        ? product.minStockAlert
        : 20
    )
  );

  return {
    received,
    distributed,
    adjustments,
    available,
    reserved,
    freeAvailable,
    minAlert,
    isOutOfStock: available <= 0,
    isLowStock: available > 0 && available <= minAlert,
  };
}

// ---------------------------------------------------------------------------
// Local mirrors & merge helpers (resilience if external Firestore rules lag)
// ---------------------------------------------------------------------------
export function readLocalStockLogsExt(): StockLog[] {
  return readJsonList<StockLog>(LOCAL_STOCK_LOGS_EXT_KEY);
}

export function saveLocalStockLogExt(entry: StockLog): void {
  const prev = readLocalStockLogsExt().filter((l) => l.id !== entry.id);
  writeJsonList(LOCAL_STOCK_LOGS_EXT_KEY, [entry, ...prev], MAX_LOCAL_STOCK_LOGS);
}

export function mergeStockLogs(remote: StockLog[], local: StockLog[]): StockLog[] {
  const map = new Map<string, StockLog>();
  local.forEach((l) => map.set(l.id, l));
  remote.forEach((r) => {
    const existing = map.get(r.id);
    if (existing) {
      map.set(r.id, {
        ...existing,
        ...r,
        // Preserve rich extended fields if remote only stored legacy core fields
        referenceId: r.referenceId || existing.referenceId,
        balanceAfter: r.balanceAfter ?? existing.balanceAfter,
        scheduleId: r.scheduleId || existing.scheduleId,
        scheduleTitle: r.scheduleTitle || existing.scheduleTitle,
        distributionRecordId: r.distributionRecordId || existing.distributionRecordId,
        supplierOrSource: r.supplierOrSource || existing.supplierOrSource,
        type:
          existing.type !== 'stock_in' && r.type === 'stock_in' && existing.referenceId
            ? existing.type
            : r.type,
        createdAtIso: r.createdAtIso || existing.createdAtIso,
      });
    } else {
      map.set(r.id, r);
    }
  });
  return Array.from(map.values()).sort((a, b) => {
    const ta = a.createdAt?.toMillis?.() || Date.parse(a.createdAtIso || '') || 0;
    const tb = b.createdAt?.toMillis?.() || Date.parse(b.createdAtIso || '') || 0;
    return tb - ta;
  });
}

export function readLocalProductMeta(): Record<string, LocalProductMeta> {
  return readJsonMap<LocalProductMeta>(LOCAL_PRODUCT_META_KEY);
}

export function saveLocalProductMeta(productId: string, patch: LocalProductMeta): void {
  const map = readLocalProductMeta();
  map[productId] = {
    ...(map[productId] || {}),
    ...patch,
    updatedAtIso: new Date().toISOString(),
  };
  writeJsonMap(LOCAL_PRODUCT_META_KEY, map);
}

export function applyLocalProductMeta(products: Product[]): Product[] {
  const map = readLocalProductMeta();
  return products.map((p) => {
    const meta = map[p.id];
    if (!meta) return p;
    return {
      ...p,
      adjustmentQuantity: p.adjustmentQuantity ?? meta.adjustmentQuantity,
      reservedQuantity: p.reservedQuantity ?? meta.reservedQuantity,
      minStockAlert: p.minStockAlert ?? meta.minStockAlert,
      monthlyLimit: p.monthlyLimit ?? meta.monthlyLimit,
      unitPerBeneficiary: p.unitPerBeneficiary ?? meta.unitPerBeneficiary,
      wardStock: p.wardStock ?? meta.wardStock,
    };
  });
}

export function readLocalScheduleMeta(): Record<string, LocalScheduleMeta> {
  return readJsonMap<LocalScheduleMeta>(LOCAL_SCHEDULE_META_KEY);
}

export function saveLocalScheduleMeta(scheduleId: string, patch: LocalScheduleMeta): void {
  const map = readLocalScheduleMeta();
  map[scheduleId] = {
    ...(map[scheduleId] || {}),
    ...patch,
  };
  writeJsonMap(LOCAL_SCHEDULE_META_KEY, map);
}

export function applyLocalScheduleMeta(
  schedules: DistributionSchedule[]
): DistributionSchedule[] {
  const map = readLocalScheduleMeta();
  return schedules.map((s) => {
    const meta = map[s.id];
    if (!meta) return s;
    return {
      ...s,
      cancellationCategory: s.cancellationCategory ?? meta.cancellationCategory,
      cancellationReason: s.cancellationReason ?? meta.cancellationReason,
      cancellationDetails: s.cancellationDetails ?? meta.cancellationDetails,
      cancelledBy: s.cancelledBy ?? meta.cancelledBy,
      cancelledAtIso: s.cancelledAtIso ?? meta.cancelledAtIso,
      rescheduledDate: s.rescheduledDate ?? meta.rescheduledDate,
      rescheduledTimeRange: s.rescheduledTimeRange ?? meta.rescheduledTimeRange,
      rescheduledLocation: s.rescheduledLocation ?? meta.rescheduledLocation,
      rescheduledScheduleId: s.rescheduledScheduleId ?? meta.rescheduledScheduleId,
      rescheduledFromId: s.rescheduledFromId ?? meta.rescheduledFromId,
      expectedBeneficiaries: s.expectedBeneficiaries ?? meta.expectedBeneficiaries,
      reservedStock: s.reservedStock ?? meta.reservedStock,
      reservationReleased: s.reservationReleased ?? meta.reservationReleased,
    };
  });
}

export function readLocalBeneficiaryLimits(): BeneficiaryLimitConfig[] {
  return Object.values(readJsonMap<BeneficiaryLimitConfig>(LOCAL_BENEFICIARY_LIMITS_KEY));
}

export function mergeBeneficiaryLimits(
  remote: BeneficiaryLimitConfig[],
  local: BeneficiaryLimitConfig[]
): BeneficiaryLimitConfig[] {
  const map = new Map<string, BeneficiaryLimitConfig>();
  local.forEach((item) => map.set(item.nidNumber, item));
  remote.forEach((item) => map.set(item.nidNumber, item));
  return Array.from(map.values()).sort((a, b) => {
    const ta = a.updatedAt?.toMillis?.() || Date.parse(a.updatedAtIso || '') || 0;
    const tb = b.updatedAt?.toMillis?.() || Date.parse(b.updatedAtIso || '') || 0;
    return tb - ta;
  });
}

export function readLocalBeneficiaryUsage(): BeneficiaryMonthlyUsage[] {
  return Object.values(readJsonMap<BeneficiaryMonthlyUsage>(LOCAL_BENEFICIARY_USAGE_KEY));
}

export function recordLocalBeneficiaryUsageDelta(params: {
  nidNumber: string;
  monthKey: string;
  ownerUid?: string;
  ownerEmail?: string;
  deltas: Record<string, number>;
}): void {
  const key = `${params.nidNumber}_${params.monthKey}`;
  const map = readJsonMap<BeneficiaryMonthlyUsage>(LOCAL_BENEFICIARY_USAGE_KEY);
  const existing = map[key] || {
    id: key,
    nidNumber: params.nidNumber,
    monthKey: params.monthKey,
    ownerUid: params.ownerUid,
    ownerEmail: params.ownerEmail,
    receivedByProduct: {},
  };
  const nextMap = { ...existing.receivedByProduct };
  Object.entries(params.deltas).forEach(([pid, qty]) => {
    if (Number.isFinite(qty) && qty > 0) {
      nextMap[pid] = roundQty((nextMap[pid] || 0) + qty);
    }
  });
  map[key] = {
    ...existing,
    receivedByProduct: nextMap,
    updatedAtIso: new Date().toISOString(),
  };
  writeJsonMap(LOCAL_BENEFICIARY_USAGE_KEY, map);
}

export function mergeBeneficiaryUsage(
  remote: BeneficiaryMonthlyUsage[],
  local: BeneficiaryMonthlyUsage[]
): BeneficiaryMonthlyUsage[] {
  const map = new Map<string, BeneficiaryMonthlyUsage>();
  local.forEach((item) => map.set(item.id, item));
  remote.forEach((item) => {
    const prev = map.get(item.id);
    if (!prev) {
      map.set(item.id, item);
      return;
    }
    const mergedProducts: Record<string, number> = { ...prev.receivedByProduct };
    Object.entries(item.receivedByProduct || {}).forEach(([pid, val]) => {
      mergedProducts[pid] = Math.max(mergedProducts[pid] || 0, Number(val || 0));
    });
    map.set(item.id, {
      ...prev,
      ...item,
      receivedByProduct: mergedProducts,
    });
  });
  return Array.from(map.values());
}

// ---------------------------------------------------------------------------
// Low Stock Notification Dispatcher
// ---------------------------------------------------------------------------
export async function dispatchLowStockAlert(params: {
  productName: string;
  remainingQty: number;
  unit: string;
  minAlert: number;
  actorEmail: string;
  ward?: string;
}): Promise<void> {
  const isZero = params.remainingQty <= 0;
  const title = isZero
    ? `স্টক শেষ সতর্কতা: ${params.productName}`
    : `লো-স্টক সতর্কতা: ${params.productName}`;
  const message = isZero
    ? `${params.productName}-এর গুদাম স্টক সম্পূর্ণ শেষ (০ ${params.unit})। দ্রুত নতুন স্টক ক্রয়/এন্ট্রি করুন।`
    : `${params.productName}-এর অবশিষ্ট স্টক মাত্র ${params.remainingQty} ${params.unit} (ন্যূনতম সতর্কতা সীমা: ${params.minAlert} ${params.unit})।`;

  const basePayload = {
    title: title.slice(0, 120),
    message: message.slice(0, 600),
    targetScope: 'user' as const,
    targetEmail: params.actorEmail.trim().toLowerCase(),
    ...(params.ward ? { targetWard: params.ward.trim().slice(0, 80) } : {}),
    createdBy: params.actorEmail.trim().toLowerCase(),
    createdAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(collection(db, 'notifications')), {
      ...basePayload,
      type: 'low_stock_alert',
    });
  } catch {
    try {
      await setDoc(doc(collection(db, 'notifications')), {
        ...basePayload,
        type: 'distribution_announcement',
      });
    } catch {
      // non-fatal
    }
  }
}

// ---------------------------------------------------------------------------
// Write StockLog with legacy fallback
// ---------------------------------------------------------------------------
export async function writeStockLogEntry(params: {
  referenceId: string;
  type: StockMovementType;
  productId: string;
  productName: string;
  quantity: number;
  balanceAfter?: number;
  scheduleId?: string;
  scheduleTitle?: string;
  distributionRecordId?: string;
  supplierOrSource?: string;
  ward?: string;
  note?: string;
  createdBy: string;
}): Promise<StockLog> {
  const logRef = doc(collection(db, 'stockLogs'));
  const nowIso = new Date().toISOString();
  const cleanWard = params.ward?.trim().slice(0, 80) || undefined;
  const cleanNote = params.note?.trim().slice(0, 300) || undefined;
  const cleanSupplier = params.supplierOrSource?.trim().slice(0, 120) || undefined;
  const cleanScheduleTitle = params.scheduleTitle?.trim().slice(0, 120) || undefined;
  const cleanBy = params.createdBy.trim().toLowerCase();

  const localEntry: StockLog = {
    id: logRef.id,
    referenceId: params.referenceId,
    type: params.type,
    productId: params.productId,
    productName: params.productName.slice(0, 100),
    quantity: roundQty(params.quantity),
    ...(typeof params.balanceAfter === 'number'
      ? { balanceAfter: roundQty(params.balanceAfter) }
      : {}),
    ...(params.scheduleId ? { scheduleId: params.scheduleId } : {}),
    ...(cleanScheduleTitle ? { scheduleTitle: cleanScheduleTitle } : {}),
    ...(params.distributionRecordId
      ? { distributionRecordId: params.distributionRecordId }
      : {}),
    ...(cleanSupplier ? { supplierOrSource: cleanSupplier } : {}),
    ...(cleanWard ? { ward: cleanWard } : {}),
    ...(cleanNote ? { note: cleanNote } : {}),
    createdBy: cleanBy,
    createdAtIso: nowIso,
  };

  saveLocalStockLogExt(localEntry);

  try {
    await setDoc(logRef, {
      ...localEntry,
      createdAt: serverTimestamp(),
    });
  } catch {
    // Legacy schema fallback (old rules only accepted stock_in | distribution_deduct | adjustment)
    const legacyType: 'stock_in' | 'distribution_deduct' | 'adjustment' =
      params.type === 'purchase'
        ? 'stock_in'
        : params.type === 'distribution_deduct'
          ? 'distribution_deduct'
          : 'adjustment';
    const packedNote = `[${params.referenceId}] ${cleanSupplier ? `উৎস: ${cleanSupplier} · ` : ''}${cleanNote || ''}`
      .trim()
      .slice(0, 240);
    try {
      await setDoc(logRef, {
        type: legacyType,
        productId: params.productId,
        productName: params.productName.slice(0, 100),
        quantity: roundQty(params.quantity),
        ...(cleanWard ? { ward: cleanWard } : {}),
        ...(packedNote ? { note: packedNote } : {}),
        createdBy: cleanBy,
        createdAt: serverTimestamp(),
      });
    } catch {
      // remains mirrored in localStorage
    }
  }

  return localEntry;
}

// ---------------------------------------------------------------------------
// Atomic Stock Movement (Feature 01)
// ---------------------------------------------------------------------------
export async function recordStockMovement(params: {
  product: Product;
  type: 'stock_in' | 'purchase' | 'adjustment' | 'distribution_deduct';
  /** Positive for stock_in / purchase / distribution_deduct; signed (+/-) for adjustment */
  quantity: number;
  note?: string;
  supplierOrSource?: string;
  ward?: string;
  scheduleId?: string;
  scheduleTitle?: string;
  actorEmail: string;
  actorRole: UserRole;
}): Promise<{
  referenceId: string;
  balanceAfter: number;
  lowStockTriggered: boolean;
  log: StockLog;
}> {
  const qty = roundQty(Number(params.quantity));
  if (!Number.isFinite(qty) || qty === 0) {
    throw new Error('স্টকের পরিমাণ ০-এর বেশি (বা সমন্বয়ের জন্য +/-) হতে হবে।');
  }
  if (
    (params.type === 'stock_in' ||
      params.type === 'purchase' ||
      params.type === 'distribution_deduct') &&
    qty <= 0
  ) {
    throw new Error('সঠিক ধনাত্মক পরিমাণ লিখুন।');
  }
  if (params.type === 'adjustment' && !(params.note || '').trim()) {
    throw new Error('স্টক সমন্বয়ের (Adjustment) জন্য কারণ উল্লেখ করা বাধ্যতামূলক।');
  }

  const refPrefix =
    params.type === 'purchase'
      ? 'PUR'
      : params.type === 'stock_in'
        ? 'IN'
        : params.type === 'distribution_deduct'
          ? 'DST'
          : 'ADJ';
  const referenceId = generateStockRefId(refPrefix);
  const prodRef = doc(db, 'products', params.product.id);
  const cleanWard = params.ward?.trim().slice(0, 80) || '';
  const localMeta = readLocalProductMeta()[params.product.id] || {};

  let computedNextStock = 0;
  let computedNextAlloc = 0;
  let computedNextDist = 0;
  let computedNextAdj = 0;
  let computedMinAlert = params.product.minStockAlert ?? localMeta.minStockAlert ?? 20;
  let computedWardStock: Record<string, number> | undefined;

  const computeNext = (cur: Partial<Product>) => {
    const baseMetrics = computeProductStockMetrics({
      ...params.product,
      ...cur,
      adjustmentQuantity: cur.adjustmentQuantity ?? localMeta.adjustmentQuantity,
      reservedQuantity: cur.reservedQuantity ?? localMeta.reservedQuantity,
      minStockAlert: cur.minStockAlert ?? localMeta.minStockAlert,
    });

    let delta = 0;
    let nextAlloc = baseMetrics.received;
    let nextDist = baseMetrics.distributed;
    let nextAdj = baseMetrics.adjustments;

    if (params.type === 'stock_in' || params.type === 'purchase') {
      delta = qty;
      nextAlloc = roundQty(baseMetrics.received + qty);
    } else if (params.type === 'distribution_deduct') {
      delta = -qty;
      nextDist = roundQty(baseMetrics.distributed + qty);
    } else {
      delta = qty;
      nextAdj = roundQty(baseMetrics.adjustments + qty);
    }

    const nextStock = roundQty(baseMetrics.available + delta);
    if (nextStock < 0) {
      throw new Error(
        `স্টক ঋণাত্মক (Negative) হতে পারবে না! বর্তমানে ${params.product.name}-এর উপলব্ধ স্টক ${baseMetrics.available} ${params.product.unit}।`
      );
    }

    const curWardMap = { ...(cur.wardStock || localMeta.wardStock || {}) };
    if (cleanWard) {
      const nextWardQty = roundQty((Number(curWardMap[cleanWard]) || 0) + delta);
      curWardMap[cleanWard] = Math.max(0, nextWardQty);
    }

    return {
      delta,
      nextStock,
      nextAlloc,
      nextDist,
      nextAdj,
      minAlert: baseMetrics.minAlert,
      wardStock: cleanWard ? curWardMap : cur.wardStock || localMeta.wardStock,
    };
  };

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(prodRef);
      if (!snap.exists()) {
        throw new Error('পণ্যটি ডাটাবেসে পাওয়া যায়নি।');
      }
      const data = snap.data() as Partial<Product>;
      const calc = computeNext(data);
      computedNextStock = calc.nextStock;
      computedNextAlloc = calc.nextAlloc;
      computedNextDist = calc.nextDist;
      computedNextAdj = calc.nextAdj;
      computedMinAlert = calc.minAlert;
      computedWardStock = calc.wardStock;

      const fullUpdate: Record<string, unknown> = {
        stockQuantity: calc.nextStock,
        allocatedQuantity: calc.nextAlloc,
        distributedQuantity: calc.nextDist,
        adjustmentQuantity: calc.nextAdj,
        updatedAt: serverTimestamp(),
      };
      if (calc.wardStock && Object.keys(calc.wardStock).length > 0) {
        fullUpdate.wardStock = calc.wardStock;
      }
      tx.update(prodRef, fullUpdate);
    });
  } catch (err) {
    const code = (err as { code?: string })?.code || '';
    if (code === 'permission-denied') {
      // Retry with legacy core fields allowed by older rules
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(prodRef);
        if (!snap.exists()) throw new Error('পণ্যটি ডাটাবেসে পাওয়া যায়নি।');
        const data = snap.data() as Partial<Product>;
        const calc = computeNext(data);
        computedNextStock = calc.nextStock;
        computedNextAlloc = calc.nextAlloc;
        computedNextDist = calc.nextDist;
        computedNextAdj = calc.nextAdj;
        computedMinAlert = calc.minAlert;
        computedWardStock = calc.wardStock;
        tx.update(prodRef, {
          stockQuantity: calc.nextStock,
          allocatedQuantity: calc.nextAlloc,
          distributedQuantity: calc.nextDist,
          updatedAt: serverTimestamp(),
        });
      });
    } else {
      throw err;
    }
  }

  saveLocalProductMeta(params.product.id, {
    adjustmentQuantity: computedNextAdj,
    ...(computedWardStock ? { wardStock: computedWardStock } : {}),
  });

  const signedLogQty = params.type === 'distribution_deduct' ? -qty : qty;
  const log = await writeStockLogEntry({
    referenceId,
    type: params.type,
    productId: params.product.id,
    productName: params.product.name,
    quantity: signedLogQty,
    balanceAfter: computedNextStock,
    scheduleId: params.scheduleId,
    scheduleTitle: params.scheduleTitle,
    supplierOrSource: params.supplierOrSource,
    ward: cleanWard || undefined,
    note: params.note,
    createdBy: params.actorEmail,
  });

  const actionBn =
    params.type === 'purchase'
      ? 'স্টক ক্রয় / এন্ট্রি'
      : params.type === 'stock_in'
        ? 'স্টক সংযোজন'
        : params.type === 'distribution_deduct'
          ? 'স্টক বিতরণ রেকর্ড'
          : 'স্টক সমন্বয় (Adjustment)';

  await recordAuditLog({
    category: 'stock',
    action: `${actionBn}: ${params.product.name}`,
    details: `রেফারেন্স: ${referenceId} · পরিমাণ: ${signedLogQty > 0 ? `+${signedLogQty}` : signedLogQty} ${params.product.unit} · অবশিষ্ট: ${computedNextStock} (মোট প্রাপ্ত: ${computedNextAlloc}, বিতরণ: ${computedNextDist})${params.note ? ` · ${params.note}` : ''}`,
    actorEmail: params.actorEmail,
    actorRole: params.actorRole,
    targetId: params.product.id,
  });

  const lowStockTriggered = computedNextStock <= computedMinAlert;
  if (lowStockTriggered && (params.type === 'distribution_deduct' || signedLogQty < 0)) {
    await dispatchLowStockAlert({
      productName: params.product.name,
      remainingQty: computedNextStock,
      unit: params.product.unit,
      minAlert: computedMinAlert,
      actorEmail: params.actorEmail,
      ward: cleanWard || undefined,
    });
  }

  return {
    referenceId,
    balanceAfter: computedNextStock,
    lowStockTriggered,
    log,
  };
}

// ---------------------------------------------------------------------------
// Update Product Thresholds & Default Limits
// ---------------------------------------------------------------------------
export async function updateProductAlertAndLimit(params: {
  product: Product;
  minStockAlert?: number;
  monthlyLimit?: number;
  unitPerBeneficiary?: number;
  actorEmail: string;
}): Promise<{ syncedToCloud: boolean }> {
  const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
  const metaPatch: LocalProductMeta = {};

  if (typeof params.minStockAlert === 'number' && Number.isFinite(params.minStockAlert)) {
    const val = Math.max(0, roundQty(params.minStockAlert));
    payload.minStockAlert = val;
    metaPatch.minStockAlert = val;
  }
  if (typeof params.monthlyLimit === 'number' && Number.isFinite(params.monthlyLimit)) {
    const val = Math.max(0, roundQty(params.monthlyLimit));
    payload.monthlyLimit = val;
    metaPatch.monthlyLimit = val;
  }
  if (
    typeof params.unitPerBeneficiary === 'number' &&
    Number.isFinite(params.unitPerBeneficiary)
  ) {
    const val = Math.max(0.1, roundQty(params.unitPerBeneficiary));
    payload.unitPerBeneficiary = val;
    metaPatch.unitPerBeneficiary = val;
  }

  saveLocalProductMeta(params.product.id, metaPatch);

  let syncedToCloud = false;
  try {
    await updateDoc(doc(db, 'products', params.product.id), payload);
    syncedToCloud = true;
  } catch {
    if (typeof metaPatch.unitPerBeneficiary === 'number') {
      try {
        await updateDoc(doc(db, 'products', params.product.id), {
          unitPerBeneficiary: metaPatch.unitPerBeneficiary,
          updatedAt: serverTimestamp(),
        });
      } catch {
        // non-fatal
      }
    }
  }

  await recordAuditLog({
    category: 'limit',
    action: `পণ্যের সীমা/সতর্কতা আপডেট: ${params.product.name}`,
    details: `লো-স্টক অ্যালার্ট: ${metaPatch.minStockAlert ?? params.product.minStockAlert ?? 20}, মাসিক লিমিট: ${metaPatch.monthlyLimit ?? params.product.monthlyLimit ?? 0}, প্রতি বিতরণ: ${metaPatch.unitPerBeneficiary ?? params.product.unitPerBeneficiary ?? 1} ${params.product.unit}`,
    actorEmail: params.actorEmail,
    actorRole: 'admin',
    targetId: params.product.id,
  });

  return { syncedToCloud };
}

// ---------------------------------------------------------------------------
// Schedule Stock Reservation & Release (Features 01 & 04)
// ---------------------------------------------------------------------------
export async function reserveScheduleStock(params: {
  schedule: DistributionSchedule;
  expectedBeneficiaries: number;
  products: Product[];
  actorEmail: string;
}): Promise<{ reservations: ScheduleStockReservation[]; syncedToCloud: boolean }> {
  const count = Math.floor(Number(params.expectedBeneficiaries));
  if (!Number.isFinite(count) || count < 1 || count > 50000) {
    throw new Error('সম্ভাব্য গ্রাহকের সংখ্যা কমপক্ষে ১ হতে হবে।');
  }
  if (params.schedule.status === 'cancelled') {
    throw new Error('বাতিল হওয়া সময়সূচির জন্য স্টক রিজার্ভ করা যাবে না।');
  }
  if (params.schedule.reservedStock?.length && !params.schedule.reservationReleased) {
    throw new Error('এই সময়সূচির জন্য ইতিমধ্যে স্টক রিজার্ভ করা আছে।');
  }

  const productMap = new Map(params.products.map((p) => [p.id, p]));
  const reservations: ScheduleStockReservation[] = [];

  for (const item of params.schedule.items || []) {
    const prod = productMap.get(item.productId);
    const perUser = item.quantity ?? prod?.unitPerBeneficiary ?? 1;
    const needed = roundQty(perUser * count);
    if (needed <= 0) continue;
    if (prod) {
      const metrics = computeProductStockMetrics(prod);
      if (metrics.freeAvailable < needed) {
        throw new Error(
          `${item.name}-এর পর্যাপ্ত ফ্রি স্টক নেই! প্রয়োজন: ${needed} ${item.unit}, ফ্রি স্টক: ${metrics.freeAvailable} ${item.unit}।`
        );
      }
    }
    reservations.push({
      productId: item.productId,
      productName: item.name,
      reservedQty: needed,
    });
  }

  if (reservations.length === 0) {
    throw new Error('রিজার্ভ করার মতো কোনো পণ্য পাওয়া যায়নি।');
  }

  let syncedToCloud = false;
  try {
    await runTransaction(db, async (tx) => {
      const schRef = doc(db, 'schedules', params.schedule.id);
      const schSnap = await tx.get(schRef);
      if (!schSnap.exists()) throw new Error('সময়সূচি পাওয়া যায়নি।');
      const schData = schSnap.data() as Partial<DistributionSchedule>;
      if (schData.status === 'cancelled') {
        throw new Error('বাতিল সময়সূচির জন্য স্টক রিজার্ভ করা যাবে না।');
      }
      if (schData.reservedStock?.length && !schData.reservationReleased) {
        throw new Error('এই সময়সূচির জন্য ইতিমধ্যে স্টক রিজার্ভ করা আছে।');
      }

      const prodSnaps = await Promise.all(
        reservations.map((r) => tx.get(doc(db, 'products', r.productId)))
      );

      prodSnaps.forEach((snap, idx) => {
        if (!snap.exists()) return;
        const r = reservations[idx];
        const pData = snap.data() as Partial<Product>;
        const curStock = Math.max(0, Number(pData.stockQuantity ?? 0));
        const curReserved = Math.max(0, Number(pData.reservedQuantity ?? 0));
        if (typeof pData.stockQuantity === 'number' && curStock - curReserved < r.reservedQty) {
          throw new Error(
            `${r.productName}-এর ফ্রি স্টক অপর্যাপ্ত (প্রয়োজন: ${r.reservedQty}, উপলব্ধ: ${Math.max(0, curStock - curReserved)})।`
          );
        }
        tx.update(doc(db, 'products', r.productId), {
          reservedQuantity: roundQty(curReserved + r.reservedQty),
          updatedAt: serverTimestamp(),
        });
      });

      tx.update(schRef, {
        expectedBeneficiaries: count,
        reservedStock: reservations,
        reservationReleased: false,
        updatedAt: serverTimestamp(),
      });
    });
    syncedToCloud = true;
  } catch (err) {
    const code = (err as { code?: string })?.code || '';
    if (code !== 'permission-denied') {
      throw err;
    }
    // Mirror locally when external Firestore rules haven't published new reservation fields
  }

  reservations.forEach((r) => {
    const prod = productMap.get(r.productId);
    const curReserved = Math.max(0, Number(prod?.reservedQuantity ?? 0));
    saveLocalProductMeta(r.productId, {
      reservedQuantity: roundQty(curReserved + r.reservedQty),
    });
  });

  saveLocalScheduleMeta(params.schedule.id, {
    expectedBeneficiaries: count,
    reservedStock: reservations,
    reservationReleased: false,
  });

  for (const r of reservations) {
    const prod = productMap.get(r.productId);
    await writeStockLogEntry({
      referenceId: generateStockRefId('RSV'),
      type: 'reservation',
      productId: r.productId,
      productName: r.productName,
      quantity: r.reservedQty,
      balanceAfter: prod ? computeProductStockMetrics(prod).available : undefined,
      scheduleId: params.schedule.id,
      scheduleTitle: params.schedule.title,
      ward: params.schedule.ward,
      note: `${count} জন গ্রাহকের জন্য স্টক রিজার্ভ`,
      createdBy: params.actorEmail,
    });
  }

  await recordAuditLog({
    category: 'stock',
    action: `বিতরণ স্টক রিজার্ভ: ${params.schedule.title}`,
    details: `${count} জন গ্রাহকের জন্য ${reservations.map((r) => `${r.productName}: ${r.reservedQty}`).join(', ')} রিজার্ভ করা হয়েছে।`,
    actorEmail: params.actorEmail,
    actorRole: 'admin',
    targetId: params.schedule.id,
  });

  return { reservations, syncedToCloud };
}

export async function releaseScheduleStockReservation(params: {
  schedule: DistributionSchedule;
  products: Product[];
  actorEmail: string;
  reason?: string;
}): Promise<{ released: boolean; releasedItems: ScheduleStockReservation[] }> {
  const localSch = readLocalScheduleMeta()[params.schedule.id];
  const reservedList =
    params.schedule.reservedStock && params.schedule.reservedStock.length > 0
      ? params.schedule.reservedStock
      : localSch?.reservedStock || [];
  const alreadyReleased = Boolean(
    params.schedule.reservationReleased || localSch?.reservationReleased
  );

  if (reservedList.length === 0 || alreadyReleased) {
    return { released: false, releasedItems: [] };
  }

  const productMap = new Map(params.products.map((p) => [p.id, p]));

  try {
    await runTransaction(db, async (tx) => {
      const schRef = doc(db, 'schedules', params.schedule.id);
      const schSnap = await tx.get(schRef);
      if (schSnap.exists()) {
        const schData = schSnap.data() as Partial<DistributionSchedule>;
        if (schData.reservationReleased) {
          return;
        }
      }
      const prodSnaps = await Promise.all(
        reservedList.map((r) => tx.get(doc(db, 'products', r.productId)))
      );
      prodSnaps.forEach((snap, idx) => {
        if (!snap.exists()) return;
        const r = reservedList[idx];
        const pData = snap.data() as Partial<Product>;
        const curReserved = Math.max(0, Number(pData.reservedQuantity ?? 0));
        tx.update(doc(db, 'products', r.productId), {
          reservedQuantity: Math.max(0, roundQty(curReserved - r.reservedQty)),
          updatedAt: serverTimestamp(),
        });
      });
      if (schSnap.exists()) {
        tx.update(schRef, {
          reservationReleased: true,
          updatedAt: serverTimestamp(),
        });
      }
    });
  } catch {
    // Fallback to local mirror if external rules reject new fields
  }

  reservedList.forEach((r) => {
    const prod = productMap.get(r.productId);
    const curReserved = Math.max(
      0,
      Number(prod?.reservedQuantity ?? readLocalProductMeta()[r.productId]?.reservedQuantity ?? 0)
    );
    saveLocalProductMeta(r.productId, {
      reservedQuantity: Math.max(0, roundQty(curReserved - r.reservedQty)),
    });
  });

  saveLocalScheduleMeta(params.schedule.id, {
    reservedStock: reservedList,
    reservationReleased: true,
  });

  for (const r of reservedList) {
    const prod = productMap.get(r.productId);
    await writeStockLogEntry({
      referenceId: generateStockRefId('REL'),
      type: 'reservation_release',
      productId: r.productId,
      productName: r.productName,
      quantity: r.reservedQty,
      balanceAfter: prod ? computeProductStockMetrics(prod).available : undefined,
      scheduleId: params.schedule.id,
      scheduleTitle: params.schedule.title,
      ward: params.schedule.ward,
      note: params.reason || 'বিতরণ বাতিলের কারণে রিজার্ভ স্টক মুক্ত করা হয়েছে',
      createdBy: params.actorEmail,
    });
  }

  await recordAuditLog({
    category: 'stock',
    action: `রিজার্ভ স্টক রিলিজ: ${params.schedule.title}`,
    details: `${reservedList.map((r) => `${r.productName}: ${r.reservedQty}`).join(', ')} পুনরায় উপলব্ধ স্টকে যুক্ত হয়েছে।`,
    actorEmail: params.actorEmail,
    actorRole: 'admin',
    targetId: params.schedule.id,
  });

  return { released: true, releasedItems: reservedList };
}

// ---------------------------------------------------------------------------
// Beneficiary Limit Management (Feature 02)
// ---------------------------------------------------------------------------
export async function saveBeneficiaryLimitConfig(params: {
  beneficiary: Beneficiary;
  monthKey?: string;
  hasSpecialQuota?: boolean;
  specialQuotaReason?: string;
  productLimits: Record<string, ProductLimitOverride>;
  actorEmail: string;
}): Promise<{ config: BeneficiaryLimitConfig; syncedToCloud: boolean }> {
  const nowIso = new Date().toISOString();
  const cleanMonth =
    params.monthKey && /^[0-9]{4}-[0-9]{2}$/.test(params.monthKey.trim())
      ? params.monthKey.trim()
      : undefined;
  const cleanReason = params.specialQuotaReason?.trim().slice(0, 300) || undefined;

  const cleanLimits: Record<string, ProductLimitOverride> = {};
  Object.entries(params.productLimits).forEach(([pid, ov]) => {
    if (!pid || !ov) return;
    const ml = Math.max(0, roundQty(Number(ov.monthlyLimit ?? 0)));
    const pdl =
      typeof ov.perDistributionLimit === 'number' && Number.isFinite(ov.perDistributionLimit)
        ? Math.max(0, roundQty(ov.perDistributionLimit))
        : undefined;
    const sq =
      typeof ov.specialQuota === 'number' && Number.isFinite(ov.specialQuota)
        ? Math.max(0, roundQty(ov.specialQuota))
        : 0;
    cleanLimits[pid] = {
      monthlyLimit: ml,
      ...(typeof pdl === 'number' ? { perDistributionLimit: pdl } : {}),
      ...(sq > 0 ? { specialQuota: sq } : {}),
      ...(ov.note?.trim() ? { note: ov.note.trim().slice(0, 160) } : {}),
    };
  });

  const config: BeneficiaryLimitConfig = {
    id: params.beneficiary.nidNumber,
    nidNumber: params.beneficiary.nidNumber,
    beneficiaryName: params.beneficiary.name.slice(0, 100),
    ...(params.beneficiary.cardNumber ? { cardNumber: params.beneficiary.cardNumber } : {}),
    ...(params.beneficiary.ownerUid ? { ownerUid: params.beneficiary.ownerUid } : {}),
    ...(params.beneficiary.ownerEmail
      ? { ownerEmail: params.beneficiary.ownerEmail.toLowerCase() }
      : {}),
    ...(params.beneficiary.ward ? { ward: params.beneficiary.ward } : {}),
    ...(cleanMonth ? { monthKey: cleanMonth } : {}),
    hasSpecialQuota: Boolean(params.hasSpecialQuota),
    ...(cleanReason ? { specialQuotaReason: cleanReason } : {}),
    productLimits: cleanLimits,
    updatedBy: params.actorEmail.trim().toLowerCase(),
    updatedAtIso: nowIso,
  };

  const map = readJsonMap<BeneficiaryLimitConfig>(LOCAL_BENEFICIARY_LIMITS_KEY);
  map[config.nidNumber] = config;
  writeJsonMap(LOCAL_BENEFICIARY_LIMITS_KEY, map);

  let syncedToCloud = false;
  try {
    await setDoc(doc(db, 'beneficiaryLimits', config.nidNumber), {
      ...config,
      updatedAt: serverTimestamp(),
    });
    syncedToCloud = true;
  } catch {
    // External rules not published yet; stays cached locally
  }

  await recordAuditLog({
    category: 'limit',
    action: `গ্রাহক লিমিট/কোটা নির্ধারণ: ${config.beneficiaryName}`,
    details: `NID: ${config.nidNumber}${cleanMonth ? ` · মাস: ${cleanMonth}` : ' · নিয়মিত'}${config.hasSpecialQuota ? ` · স্পেশাল কোটা (${cleanReason || 'অনুমোদিত'})` : ''}`,
    actorEmail: params.actorEmail,
    actorRole: 'admin',
    targetId: config.nidNumber,
  });

  return { config, syncedToCloud };
}

export async function deleteBeneficiaryLimitConfig(
  nidNumber: string,
  actorEmail: string
): Promise<void> {
  const map = readJsonMap<BeneficiaryLimitConfig>(LOCAL_BENEFICIARY_LIMITS_KEY);
  delete map[nidNumber];
  writeJsonMap(LOCAL_BENEFICIARY_LIMITS_KEY, map);

  try {
    await deleteDoc(doc(db, 'beneficiaryLimits', nidNumber));
  } catch {
    // non-fatal
  }

  await recordAuditLog({
    category: 'limit',
    action: `কাস্টম লিমিট রিসেট: ${nidNumber}`,
    details: 'গ্রাহকের ব্যক্তিগত লিমিট/কোটা মুছে ডিফল্ট সীমায় ফিরিয়ে আনা হয়েছে।',
    actorEmail,
    actorRole: 'admin',
    targetId: nidNumber,
  });
}

export async function recordBeneficiaryUsageIncrement(params: {
  nidNumber: string;
  monthKey: string;
  ownerUid?: string;
  ownerEmail?: string;
  deltas: Record<string, number>;
}): Promise<void> {
  if (!params.nidNumber || !/^[0-9]{4}-[0-9]{2}$/.test(params.monthKey)) return;
  recordLocalBeneficiaryUsageDelta(params);

  const usageId = `${params.nidNumber}_${params.monthKey}`;
  const usageRef = doc(db, 'beneficiaryUsage', usageId);
  const nowIso = new Date().toISOString();

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(usageRef);
      const prevMap: Record<string, number> = snap.exists()
        ? { ...((snap.data() as Partial<BeneficiaryMonthlyUsage>).receivedByProduct || {}) }
        : {};
      Object.entries(params.deltas).forEach(([pid, qty]) => {
        if (Number.isFinite(qty) && qty > 0) {
          prevMap[pid] = roundQty((Number(prevMap[pid]) || 0) + qty);
        }
      });
      tx.set(
        usageRef,
        {
          nidNumber: params.nidNumber,
          monthKey: params.monthKey,
          ...(params.ownerUid ? { ownerUid: params.ownerUid } : {}),
          ...(params.ownerEmail ? { ownerEmail: params.ownerEmail.toLowerCase() } : {}),
          receivedByProduct: prevMap,
          updatedAtIso: nowIso,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    });
  } catch {
    // Non-fatal before external Firestore rules publish; distributions + local mirror still enforce
  }
}

export function computeBeneficiaryMonthlyReceived(params: {
  nidNumber: string;
  monthKey: string;
  distributions: DistributionRecord[];
  schedules: DistributionSchedule[];
  products?: Product[];
  usageRecords?: BeneficiaryMonthlyUsage[];
}): Record<string, number> {
  const fromDistributions: Record<string, number> = {};
  const scheduleMap = new Map(params.schedules.map((s) => [s.id, s]));
  const productMap = new Map((params.products || []).map((p) => [p.id, p]));

  params.distributions.forEach((rec) => {
    if (rec.nidNumber !== params.nidNumber) return;
    if (!rec.distributionDate || !rec.distributionDate.startsWith(params.monthKey)) return;

    if (rec.deliveredItems && rec.deliveredItems.length > 0) {
      rec.deliveredItems.forEach((item) => {
        const qty = Number(item.quantity || 0);
        if (qty > 0) {
          fromDistributions[item.productId] = roundQty(
            (fromDistributions[item.productId] || 0) + qty
          );
        }
      });
      return;
    }

    const sch = scheduleMap.get(rec.scheduleId);
    if (sch && sch.items?.length) {
      sch.items.forEach((item) => {
        const prod = productMap.get(item.productId);
        const qty = Number(item.quantity ?? prod?.unitPerBeneficiary ?? 1);
        if (qty > 0) {
          fromDistributions[item.productId] = roundQty(
            (fromDistributions[item.productId] || 0) + qty
          );
        }
      });
    }
  });

  const usageId = `${params.nidNumber}_${params.monthKey}`;
  const usageDoc = (params.usageRecords || []).find(
    (u) => u.id === usageId || (u.nidNumber === params.nidNumber && u.monthKey === params.monthKey)
  );

  const merged: Record<string, number> = { ...fromDistributions };
  if (usageDoc?.receivedByProduct) {
    Object.entries(usageDoc.receivedByProduct).forEach(([pid, val]) => {
      const n = roundQty(Number(val || 0));
      if (n > 0) {
        merged[pid] = Math.max(merged[pid] || 0, n);
      }
    });
  }
  return merged;
}

export function evaluateBeneficiaryEligibility(params: {
  nidNumber: string;
  products: Product[];
  schedules: DistributionSchedule[];
  distributions: DistributionRecord[];
  limitConfig?: BeneficiaryLimitConfig | null;
  usageRecords?: BeneficiaryMonthlyUsage[];
  targetSchedule?: DistributionSchedule | null;
  monthKey?: string;
  monthlyFrequency?: number;
}): {
  monthKey: string;
  rows: ProductEligibilityRow[];
  allEligible: boolean;
  blockingReasons: string[];
  hasSpecialQuota: boolean;
  specialQuotaReason?: string;
} {
  const monthKey = getCurrentMonthKey(
    params.monthKey || params.targetSchedule?.distributionDate
  );
  const receivedMap = computeBeneficiaryMonthlyReceived({
    nidNumber: params.nidNumber,
    monthKey,
    distributions: params.distributions,
    schedules: params.schedules,
    products: params.products,
    usageRecords: params.usageRecords,
  });

  const configActive =
    params.limitConfig &&
    (!params.limitConfig.monthKey || params.limitConfig.monthKey === monthKey)
      ? params.limitConfig
      : null;

  const productMap = new Map(params.products.map((p) => [p.id, p]));
  const freq = Math.max(1, Number(params.monthlyFrequency || 2));

  // If checking against a targetSchedule, evaluate the schedule's items; otherwise active products
  const itemsToCheck = params.targetSchedule
    ? params.targetSchedule.items.map((it) => ({
        productId: it.productId,
        name: it.name,
        unit: it.unit,
        requestedQty: roundQty(
          Number(it.quantity ?? productMap.get(it.productId)?.unitPerBeneficiary ?? 1)
        ),
      }))
    : params.products
        .filter((p) => p.isActive)
        .map((p) => ({
          productId: p.id,
          name: p.name,
          unit: p.unit,
          requestedQty: 0,
        }));

  const blockingReasons: string[] = [];
  const rows: ProductEligibilityRow[] = itemsToCheck.map((it) => {
    const prod = productMap.get(it.productId);
    const defaultPerDist = Math.max(
      0.1,
      roundQty(Number(prod?.unitPerBeneficiary ?? (it.requestedQty || 1)))
    );
    const baseMonthlyLimit =
      typeof prod?.monthlyLimit === 'number' && Number.isFinite(prod.monthlyLimit) && prod.monthlyLimit > 0
        ? roundQty(prod.monthlyLimit)
        : roundQty(defaultPerDist * freq);

    const ov = configActive?.productLimits?.[it.productId];
    const hasCustomOverride = Boolean(ov);
    const effectiveBase =
      ov && typeof ov.monthlyLimit === 'number' && Number.isFinite(ov.monthlyLimit)
        ? roundQty(ov.monthlyLimit)
        : baseMonthlyLimit;
    const specialQuota =
      ov && typeof ov.specialQuota === 'number' && Number.isFinite(ov.specialQuota)
        ? Math.max(0, roundQty(ov.specialQuota))
        : 0;
    const allowedMonthly = roundQty(effectiveBase + specialQuota);
    const perDistributionLimit =
      ov &&
      typeof ov.perDistributionLimit === 'number' &&
      Number.isFinite(ov.perDistributionLimit) &&
      ov.perDistributionLimit > 0
        ? roundQty(ov.perDistributionLimit)
        : defaultPerDist;

    const alreadyReceived = roundQty(Number(receivedMap[it.productId] || 0));
    const remainingBefore = Math.max(0, roundQty(allowedMonthly - alreadyReceived));
    const requestedQty = it.requestedQty;
    const remainingAfter = Math.max(0, roundQty(remainingBefore - requestedQty));

    const exceedsPerDist =
      Boolean(params.targetSchedule) && requestedQty > perDistributionLimit + 0.001;
    const exceedsMonthly =
      Boolean(params.targetSchedule) &&
      alreadyReceived + requestedQty > allowedMonthly + 0.001;

    let reason: string | undefined;
    if (exceedsMonthly) {
      reason = `${it.name}: মাসিক সীমা অতিক্রম (অনুমোদিত ${allowedMonthly}, গৃহীত ${alreadyReceived}, বাকি ${remainingBefore}, প্রয়োজন ${requestedQty} ${it.unit})`;
      blockingReasons.push(reason);
    } else if (exceedsPerDist) {
      reason = `${it.name}: প্রতি বিতরণ সীমা অতিক্রম (সর্বোচ্চ ${perDistributionLimit}, নির্ধারিত ${requestedQty} ${it.unit})`;
      blockingReasons.push(reason);
    }

    return {
      productId: it.productId,
      productName: it.name,
      unit: it.unit,
      baseMonthlyLimit,
      overrideMonthlyLimit: ov ? ov.monthlyLimit : undefined,
      specialQuota,
      allowedMonthly,
      perDistributionLimit,
      alreadyReceived,
      requestedQty,
      remainingBefore,
      remainingAfter,
      exceedsMonthly,
      exceedsPerDist,
      hasCustomOverride,
      eligible: !exceedsMonthly && !exceedsPerDist,
      reason,
    };
  });

  return {
    monthKey,
    rows,
    allEligible: blockingReasons.length === 0,
    blockingReasons,
    hasSpecialQuota: Boolean(configActive?.hasSpecialQuota),
    specialQuotaReason: configActive?.specialQuotaReason,
  };
}

// ---------------------------------------------------------------------------
// Safe CSV Export helper (neutralizes spreadsheet formula injection)
// ---------------------------------------------------------------------------
function escapeCsvCell(raw: string | number): string {
  const str = String(raw ?? '');
  const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

export function exportRowsToCsv(
  filename: string,
  headers: string[],
  rows: Array<Array<string | number>>
): void {
  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) => row.map(escapeCsvCell).join(',')),
  ];
  const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], {
    type: 'text/csv;charset=utf-8;',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename.endsWith('.csv') ? filename : `${filename}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
