import { useCallback, useEffect, useRef, useState } from 'react';
import {
  collection,
  doc,
  runTransaction,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { db } from '../firebase';
import type {
  Beneficiary,
  BeneficiaryLimitConfig,
  BeneficiaryMonthlyUsage,
  DistributionRecord,
  DistributionSchedule,
  OfflineQueuedScan,
  OfflineSyncOutcome,
  OfflineSyncRecord,
  Product,
} from '../types';
import { formatCurrency } from '../utils/helpers';
import { sendSmsAndLog, verifyDistributionEligibilityOnServer } from '../services/gateway';
import {
  computeBeneficiaryMonthlyReceived,
  generateStockRefId,
  getCurrentMonthKey,
  recordBeneficiaryUsageIncrement,
  writeStockLogEntry,
} from '../services/inventoryLimitService';
import { maskNid, recordAuditLog } from '../services/auditService';

export const OFFLINE_SCAN_QUEUE_KEY = 'fp_offline_scan_queue';
export const OFFLINE_SYNC_HISTORY_KEY = 'fp_offline_sync_history_v1';
export const OFFLINE_DATA_CACHE_KEY = 'fp_offline_verification_cache_v1';
export const OFFLINE_QUEUE_EVENT = 'fp-offline-queue-updated';
const MAX_LOCAL_SYNC_HISTORY = 200;

export function generateIdempotencyKey(recordId: string): string {
  const safeBase = recordId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24);
  const stamp = Date.now().toString(36).toUpperCase();
  let rand = '';
  try {
    const arr = new Uint8Array(4);
    crypto.getRandomValues(arr);
    rand = Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  } catch {
    rand = Math.random().toString(16).slice(2, 10).toUpperCase();
  }
  return `IDEMP-${stamp}-${rand}-${safeBase}`.slice(0, 72);
}

export function readOfflineScanQueue(): OfflineQueuedScan[] {
  try {
    const raw = localStorage.getItem(OFFLINE_SCAN_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return (parsed as OfflineQueuedScan[]).map((item) => ({
      ...item,
      idempotencyKey: item.idempotencyKey || generateIdempotencyKey(item.recordId),
      queueStatus: item.queueStatus || 'pending',
      retryCount: typeof item.retryCount === 'number' ? item.retryCount : 0,
    }));
  } catch {
    return [];
  }
}

function persistOfflineScanQueue(items: OfflineQueuedScan[]) {
  try {
    localStorage.setItem(OFFLINE_SCAN_QUEUE_KEY, JSON.stringify(items));
    window.dispatchEvent(new Event(OFFLINE_QUEUE_EVENT));
  } catch {
    // ignore storage quota errors
  }
}

export function readOfflineSyncHistory(): OfflineSyncRecord[] {
  try {
    const raw = localStorage.getItem(OFFLINE_SYNC_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? (parsed as OfflineSyncRecord[]).slice(0, MAX_LOCAL_SYNC_HISTORY)
      : [];
  } catch {
    return [];
  }
}

function persistOfflineSyncHistory(items: OfflineSyncRecord[]) {
  try {
    localStorage.setItem(
      OFFLINE_SYNC_HISTORY_KEY,
      JSON.stringify(items.slice(0, MAX_LOCAL_SYNC_HISTORY))
    );
    window.dispatchEvent(new Event(OFFLINE_QUEUE_EVENT));
  } catch {
    // ignore storage quota errors
  }
}

async function appendSyncHistoryRecord(entry: OfflineSyncRecord): Promise<void> {
  const current = readOfflineSyncHistory();
  const deduped = [entry, ...current.filter((r) => r.id !== entry.id)].slice(
    0,
    MAX_LOCAL_SYNC_HISTORY
  );
  persistOfflineSyncHistory(deduped);

  const safeDocId = entry.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  try {
    await setDoc(doc(db, 'offlineSyncRecords', safeDocId), {
      idempotencyKey: entry.idempotencyKey,
      recordId: entry.recordId,
      scheduleId: entry.scheduleId,
      scheduleTitle: entry.scheduleTitle.slice(0, 120),
      distributionDate: entry.distributionDate.slice(0, 10),
      maskedNid: entry.maskedNid.slice(0, 32),
      cardNumber: entry.cardNumber.slice(0, 32),
      beneficiaryName: entry.beneficiaryName.slice(0, 100),
      ...(entry.ward ? { ward: entry.ward.slice(0, 80) } : {}),
      outcome: entry.outcome,
      ...(entry.reason ? { reason: entry.reason.slice(0, 300) } : {}),
      serverVerified: entry.serverVerified,
      actorEmail: entry.actorEmail.toLowerCase().slice(0, 160),
      queuedAtIso: entry.queuedAtIso.slice(0, 40),
      syncedAtIso: entry.syncedAtIso.slice(0, 40),
      createdAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal before external Firestore rules publish; kept locally
  }
}

export function cacheOfflineVerificationData(
  beneficiaries: Beneficiary[],
  schedules: DistributionSchedule[]
) {
  try {
    const slimBeneficiaries = beneficiaries.map((b) => ({
      id: b.id,
      cardNumber: b.cardNumber,
      qrToken: b.qrToken,
      name: b.name,
      fatherName: b.fatherName,
      motherName: b.motherName,
      nidNumber: b.nidNumber,
      phone: b.phone,
      phoneVerified: b.phoneVerified,
      ownerUid: b.ownerUid,
      ownerEmail: b.ownerEmail,
      ward: b.ward,
      center: b.center,
      nomineeName: b.nomineeName,
      nomineeRelation: b.nomineeRelation,
      nomineeNid: b.nomineeNid,
      nomineePhone: b.nomineePhone,
      status: b.status,
      isSuspended: b.isSuspended,
      registeredBy: b.registeredBy,
    }));
    localStorage.setItem(
      OFFLINE_DATA_CACHE_KEY,
      JSON.stringify({ beneficiaries: slimBeneficiaries, schedules })
    );
  } catch {
    // ignore quota issues when beneficiaries list is large
  }
}

export function readOfflineVerificationData(): {
  beneficiaries: Beneficiary[];
  schedules: DistributionSchedule[];
} {
  try {
    const raw = localStorage.getItem(OFFLINE_DATA_CACHE_KEY);
    if (!raw) return { beneficiaries: [], schedules: [] };
    const parsed = JSON.parse(raw) as {
      beneficiaries?: Beneficiary[];
      schedules?: DistributionSchedule[];
    };
    return {
      beneficiaries: Array.isArray(parsed.beneficiaries) ? parsed.beneficiaries : [],
      schedules: Array.isArray(parsed.schedules) ? parsed.schedules : [],
    };
  } catch {
    return { beneficiaries: [], schedules: [] };
  }
}

export function useOfflineScanQueue(params: {
  isOnline: boolean;
  products: Product[];
  schedules?: DistributionSchedule[];
  distributions?: DistributionRecord[];
  beneficiaryLimits?: BeneficiaryLimitConfig[];
  beneficiaryUsage?: BeneficiaryMonthlyUsage[];
  monthlyFrequency?: number;
  smsGatewayEnabled?: boolean;
  smsProviderName?: string;
  staffEmail: string;
  actorRole?: 'admin' | 'sub_admin';
  onSyncSummary?: (msg: string) => void;
  onRefreshInventory?: () => void;
}) {
  const {
    isOnline,
    products,
    schedules = [],
    distributions = [],
    beneficiaryLimits = [],
    beneficiaryUsage = [],
    monthlyFrequency = 2,
    smsGatewayEnabled,
    smsProviderName,
    staffEmail,
    actorRole = 'sub_admin',
    onSyncSummary,
    onRefreshInventory,
  } = params;

  const [queuedScans, setQueuedScans] = useState<OfflineQueuedScan[]>(() =>
    readOfflineScanQueue()
  );
  const [syncHistory, setSyncHistory] = useState<OfflineSyncRecord[]>(() =>
    readOfflineSyncHistory()
  );
  const [syncing, setSyncing] = useState(false);
  const syncingRef = useRef(false);
  const inFlightKeysRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const onUpdated = () => {
      setQueuedScans(readOfflineScanQueue());
      setSyncHistory(readOfflineSyncHistory());
    };
    window.addEventListener(OFFLINE_QUEUE_EVENT, onUpdated);
    window.addEventListener('storage', onUpdated);
    return () => {
      window.removeEventListener(OFFLINE_QUEUE_EVENT, onUpdated);
      window.removeEventListener('storage', onUpdated);
    };
  }, []);

  const enqueueOfflineScan = useCallback((scan: OfflineQueuedScan): boolean => {
    const current = readOfflineScanQueue();
    const history = readOfflineSyncHistory();
    const idempotencyKey = scan.idempotencyKey || generateIdempotencyKey(scan.recordId);

    // Block duplicate submission by recordId OR idempotencyKey
    if (
      current.some(
        (item) =>
          item.recordId === scan.recordId || item.idempotencyKey === idempotencyKey
      )
    ) {
      return false;
    }
    if (history.some((h) => h.idempotencyKey === idempotencyKey && h.outcome === 'synced')) {
      return false;
    }

    const enriched: OfflineQueuedScan = {
      ...scan,
      idempotencyKey,
      queueStatus: 'pending',
      retryCount: 0,
    };
    const next = [...current, enriched];
    persistOfflineScanQueue(next);
    setQueuedScans(next);
    return true;
  }, []);

  const removeQueuedScan = useCallback((recordId: string) => {
    const next = readOfflineScanQueue().filter((item) => item.recordId !== recordId);
    persistOfflineScanQueue(next);
    setQueuedScans(next);
  }, []);

  const clearSyncHistory = useCallback(() => {
    persistOfflineSyncHistory([]);
    setSyncHistory([]);
  }, []);

  const processItem = useCallback(
    async (
      item: OfflineQueuedScan
    ): Promise<{ keepInQueue: boolean; updatedItem?: OfflineQueuedScan; outcome: OfflineSyncOutcome }> => {
      const idempotencyKey = item.idempotencyKey || generateIdempotencyKey(item.recordId);
      const nowIso = new Date().toISOString();

      // Prevent concurrent double-sync of same idempotencyKey
      if (inFlightKeysRef.current.has(idempotencyKey)) {
        return { keepInQueue: true, updatedItem: item, outcome: 'failed' };
      }
      inFlightKeysRef.current.add(idempotencyKey);

      const logHistory = async (
        outcome: OfflineSyncOutcome,
        serverVerified: boolean,
        reason?: string
      ) => {
        const rec: OfflineSyncRecord = {
          id: `${idempotencyKey}_${Date.now().toString(36)}`,
          idempotencyKey,
          recordId: item.recordId,
          scheduleId: item.scheduleId,
          scheduleTitle: item.scheduleTitle,
          distributionDate: item.distributionDate,
          maskedNid: maskNid(item.nidNumber),
          cardNumber: item.cardNumber,
          beneficiaryName: item.beneficiaryName,
          ward: item.ward,
          outcome,
          reason,
          serverVerified,
          actorEmail: staffEmail,
          queuedAtIso: item.queuedAtIso,
          syncedAtIso: new Date().toISOString(),
        };
        await appendSyncHistoryRecord(rec);
        await recordAuditLog({
          category: 'offline_sync',
          action:
            outcome === 'synced'
              ? 'অফলাইন কিউ সিঙ্ক সফল (সার্ভার যাচাইকৃত)'
              : `অফলাইন কিউ সিঙ্ক: ${outcome}`,
          details: `${item.beneficiaryName} (${item.cardNumber}) · ${item.scheduleTitle}${reason ? ` · ${reason}` : ''}`,
          actorEmail: staffEmail,
          actorRole,
          targetId: item.recordId,
          area: item.ward,
          result: outcome === 'synced' ? 'success' : outcome === 'failed' ? 'failure' : 'blocked',
          requestId: idempotencyKey,
        });
      };

      try {
        // Check if this exact idempotencyKey was already finalized earlier
        const alreadySynced = readOfflineSyncHistory().some(
          (h) => h.idempotencyKey === idempotencyKey && h.outcome === 'synced'
        );
        if (alreadySynced) {
          return { keepInQueue: false, outcome: 'duplicate_blocked' };
        }

        // STEP 1: Mandatory Server-Side Eligibility, Lock, Cancellation & Duplicate Re-Verification
        const monthKey = getCurrentMonthKey(item.distributionDate);
        const clientReceived = computeBeneficiaryMonthlyReceived({
          nidNumber: item.nidNumber,
          monthKey,
          distributions,
          schedules,
          products,
          usageRecords: beneficiaryUsage,
        });
        const limitCfg = beneficiaryLimits.find((c) => c.nidNumber === item.nidNumber) || null;
        const activeOverride =
          limitCfg && (!limitCfg.monthKey || limitCfg.monthKey === monthKey)
            ? limitCfg.productLimits
            : undefined;

        const serverCheck = await verifyDistributionEligibilityOnServer({
          scheduleId: item.scheduleId,
          nidNumber: item.nidNumber,
          distributionDate: item.distributionDate,
          monthlyFrequency,
          clientLimitOverride: activeOverride,
          clientMonthlyReceived: clientReceived,
        });

        if (serverCheck.source === 'firestore_server' && !serverCheck.eligible) {
          const reason =
            serverCheck.blockingReasons.join(' | ') ||
            serverCheck.error ||
            'সার্ভার যোগ্যতা যাচাইয়ে বিতরণটি অনুমোদিত হয়নি।';
          const code = serverCheck.blockedCode;
          if (code === 'DUPLICATE_DISTRIBUTION') {
            await logHistory('duplicate_blocked', true, reason);
            return { keepInQueue: false, outcome: 'duplicate_blocked' };
          }
          if (code === 'SCHEDULE_CANCELLED' || code === 'SCHEDULE_NOT_FOUND') {
            await logHistory('cancelled_blocked', true, reason);
            return { keepInQueue: false, outcome: 'cancelled_blocked' };
          }
          if (code === 'SCHEDULE_LOCKED') {
            await logHistory('locked_blocked', true, reason);
            return {
              keepInQueue: true,
              updatedItem: {
                ...item,
                idempotencyKey,
                queueStatus: 'failed',
                retryCount: (item.retryCount || 0) + 1,
                lastError: 'সময়সূচি লক করা আছে — আনলক হলে পুনরায় সিঙ্ক করুন।',
                lastAttemptIso: nowIso,
              },
              outcome: 'locked_blocked',
            };
          }
          if (
            code === 'LIMIT_EXCEEDED' ||
            code === 'BENEFICIARY_SUSPENDED' ||
            code === 'BENEFICIARY_NOT_APPROVED' ||
            code === 'BENEFICIARY_NOT_FOUND'
          ) {
            await logHistory('limit_blocked', true, reason);
            return {
              keepInQueue: true,
              updatedItem: {
                ...item,
                idempotencyKey,
                queueStatus: 'failed',
                retryCount: (item.retryCount || 0) + 1,
                lastError: reason,
                lastAttemptIso: nowIso,
              },
              outcome: 'limit_blocked',
            };
          }
          if (code === 'OUT_OF_STOCK') {
            await logHistory('out_of_stock', true, reason);
            return {
              keepInQueue: true,
              updatedItem: {
                ...item,
                idempotencyKey,
                queueStatus: 'failed',
                retryCount: (item.retryCount || 0) + 1,
                lastError: reason,
                lastAttemptIso: nowIso,
              },
              outcome: 'out_of_stock',
            };
          }
          await logHistory('failed', true, reason);
          return {
            keepInQueue: true,
            updatedItem: {
              ...item,
              idempotencyKey,
              queueStatus: 'failed',
              retryCount: (item.retryCount || 0) + 1,
              lastError: reason,
              lastAttemptIso: nowIso,
            },
            outcome: 'failed',
          };
        }

        // STEP 2: Atomic Firestore Transaction (Re-verifies lock, cancellation, duplicate, user status & non-negative stock)
        const distRef = doc(db, 'distributions', item.recordId);
        const stockRefId = generateStockRefId('DST');
        const stockDeductions: Array<{
          productId: string;
          productName: string;
          qty: number;
          balanceAfter: number;
        }> = [];
        const usageDeltas: Record<string, number> = {};

        let txOutcome: OfflineSyncOutcome = 'synced';
        let txReason = '';

        await runTransaction(db, async (tx) => {
          const schRef = doc(db, 'schedules', item.scheduleId);
          const benRef = doc(db, 'beneficiaries', item.nidNumber);
          const [schSnap, benSnap, existingSnap] = await Promise.all([
            tx.get(schRef),
            tx.get(benRef),
            tx.get(distRef),
          ]);

          if (!schSnap.exists()) {
            txOutcome = 'cancelled_blocked';
            txReason = 'সময়সূচিটি সার্ভারে পাওয়া যায়নি।';
            return;
          }

          const schData = schSnap.data() as Partial<DistributionSchedule>;
          if (schData.status === 'cancelled') {
            txOutcome = 'cancelled_blocked';
            txReason = 'বিতরণ সময়সূচিটি বাতিল করা হয়েছে।';
            return;
          }
          if (schData.isLocked === true) {
            txOutcome = 'locked_blocked';
            txReason = 'সময়সূচিটি বর্তমানে লক করা আছে।';
            return;
          }
          if (existingSnap.exists()) {
            txOutcome = 'duplicate_blocked';
            txReason = 'এই সময়সূচিতে গ্রাহক ইতিমধ্যেই পণ্য গ্রহণ করেছেন।';
            return;
          }
          if (benSnap.exists()) {
            const bData = benSnap.data() as Partial<Beneficiary>;
            if (bData.status !== 'approved' || bData.isSuspended === true) {
              txOutcome = 'limit_blocked';
              txReason = 'গ্রাহকের অ্যাকাউন্ট অনুমোদিত নয় বা স্থগিত রয়েছে।';
              return;
            }
          }

          const prodSnapshots: Array<{
            id: string;
            name: string;
            stockQuantity: number;
            distributedQuantity: number;
            reservedQuantity?: number;
            deduct: number;
          }> = [];

          for (const schItem of item.scheduleItems) {
            const pRef = doc(db, 'products', schItem.productId);
            const pSnap = await tx.get(pRef);
            const pData = pSnap.exists() ? (pSnap.data() as Partial<Product>) : {};
            const deduct =
              Math.round(
                (typeof schItem.quantity === 'number' && schItem.quantity > 0
                  ? schItem.quantity
                  : typeof pData.unitPerBeneficiary === 'number' && pData.unitPerBeneficiary > 0
                    ? pData.unitPerBeneficiary
                    : 1) * 100
              ) / 100;
            usageDeltas[schItem.productId] =
              Math.round(((usageDeltas[schItem.productId] || 0) + deduct) * 100) / 100;

            if (pSnap.exists() && typeof pData.stockQuantity === 'number') {
              if (pData.stockQuantity < deduct) {
                throw new Error(`OUT_OF_STOCK:${pData.name || schItem.name}`);
              }
              prodSnapshots.push({
                id: schItem.productId,
                name: pData.name || schItem.name,
                stockQuantity: pData.stockQuantity,
                distributedQuantity:
                  typeof pData.distributedQuantity === 'number' ? pData.distributedQuantity : 0,
                reservedQuantity:
                  typeof pData.reservedQuantity === 'number' ? pData.reservedQuantity : undefined,
                deduct,
              });
            }
          }

          const distPayload: Record<string, unknown> = {
            scheduleId: item.scheduleId,
            scheduleTitle: item.scheduleTitle,
            distributionDate: item.distributionDate,
            nidNumber: item.nidNumber,
            beneficiaryName: item.beneficiaryName,
            cardNumber: item.cardNumber,
            totalPrice: item.scheduleTotalPrice,
            collectedBy: item.collectedBy,
            ownerUid: item.ownerUid,
            ownerEmail: item.ownerEmail,
            confirmedByUid: item.confirmedByUid,
            confirmedByEmail: item.confirmedByEmail,
            confirmedAt: serverTimestamp(),
          };
          if (item.collectorName) distPayload.collectorName = item.collectorName;
          if (item.collectorNid) distPayload.collectorNid = item.collectorNid;

          tx.set(distRef, distPayload);

          for (const ps of prodSnapshots) {
            const nextStock = Math.round((ps.stockQuantity - ps.deduct) * 100) / 100;
            const nextDist = Math.round((ps.distributedQuantity + ps.deduct) * 100) / 100;
            tx.update(doc(db, 'products', ps.id), {
              stockQuantity: nextStock,
              distributedQuantity: nextDist,
              updatedAt: serverTimestamp(),
            });
            stockDeductions.push({
              productId: ps.id,
              productName: ps.name,
              qty: -ps.deduct,
              balanceAfter: nextStock,
            });
          }
        });

        if (txOutcome !== 'synced') {
          await logHistory(txOutcome, true, txReason);
          const keep = txOutcome === 'locked_blocked' || txOutcome === 'limit_blocked';
          return {
            keepInQueue: keep,
            updatedItem: keep
              ? {
                  ...item,
                  idempotencyKey,
                  queueStatus: 'failed',
                  retryCount: (item.retryCount || 0) + 1,
                  lastError: txReason,
                  lastAttemptIso: nowIso,
                }
              : undefined,
            outcome: txOutcome,
          };
        }

        await recordBeneficiaryUsageIncrement({
          nidNumber: item.nidNumber,
          monthKey,
          ownerUid: item.ownerUid,
          ownerEmail: item.ownerEmail,
          deltas: usageDeltas,
        });

        for (const sd of stockDeductions) {
          await writeStockLogEntry({
            referenceId: stockRefId,
            type: 'distribution_deduct',
            productId: sd.productId,
            productName: sd.productName,
            quantity: sd.qty,
            balanceAfter: sd.balanceAfter,
            scheduleId: item.scheduleId,
            scheduleTitle: item.scheduleTitle,
            distributionRecordId: item.recordId,
            ward: item.ward,
            note: `অফলাইন সিঙ্ক (${idempotencyKey.slice(0, 18)}): ${item.beneficiaryName}`,
            createdBy: staffEmail,
          });
        }

        await setDoc(doc(collection(db, 'notifications')), {
          type: 'delivery_confirmed',
          title: `পণ্য গ্রহণ কনফার্ম হয়েছে — ${item.scheduleTitle}`,
          message: `${item.beneficiaryName} (কার্ড: ${item.cardNumber}), ${item.distributionDate} (${item.scheduleDayName}) তারিখে ${item.scheduleLocation} থেকে আপনার ন্যায্য মূল্যের পণ্য (মোট ${formatCurrency(item.scheduleTotalPrice)}) সার্ভার যাচাইয়ের পর সফলভাবে কনফার্ম হয়েছে।`,
          targetScope: 'user',
          targetEmail: item.ownerEmail || 'unlinked@citizen.local',
          targetNid: item.nidNumber,
          scheduleId: item.scheduleId,
          createdBy: staffEmail,
          createdAt: serverTimestamp(),
        }).catch(() => {});

        if (smsGatewayEnabled && item.phone) {
          await sendSmsAndLog({
            recipients: [{ phone: item.phone, name: item.beneficiaryName }],
            message: `${item.beneficiaryName}, ${item.distributionDate} তারিখে ${item.scheduleTitle}-এর পণ্য (${formatCurrency(item.scheduleTotalPrice)}) গ্রহণ কনফার্ম হয়েছে।`,
            purpose: 'delivery_confirmed',
            staffEmail,
            providerName: smsProviderName,
          }).catch(() => {});
        }

        await logHistory('synced', true, `স্টক রেফ: ${stockRefId}`);
        return { keepInQueue: false, outcome: 'synced' };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'সিঙ্ক ব্যর্থ হয়েছে';
        const isOutOfStock = msg.startsWith('OUT_OF_STOCK');
        const outcome: OfflineSyncOutcome = isOutOfStock ? 'out_of_stock' : 'failed';
        const friendly = isOutOfStock
          ? `অপর্যাপ্ত স্টক (${msg.split(':')[1] || 'পণ্য'}) — স্টক যোগ করে পুনরায় চেষ্টা করুন।`
          : msg.slice(0, 220);
        await logHistory(outcome, false, friendly);
        return {
          keepInQueue: true,
          updatedItem: {
            ...item,
            idempotencyKey,
            queueStatus: 'failed',
            retryCount: (item.retryCount || 0) + 1,
            lastError: friendly,
            lastAttemptIso: nowIso,
          },
          outcome,
        };
      } finally {
        inFlightKeysRef.current.delete(idempotencyKey);
      }
    },
    [
      actorRole,
      beneficiaryLimits,
      beneficiaryUsage,
      distributions,
      monthlyFrequency,
      products,
      schedules,
      smsGatewayEnabled,
      smsProviderName,
      staffEmail,
    ]
  );

  const syncQueuedScans = useCallback(
    async (options?: { onlyFailed?: boolean; targetRecordId?: string }) => {
      if (syncingRef.current || !navigator.onLine) return;
      const current = readOfflineScanQueue();
      if (current.length === 0) return;

      syncingRef.current = true;
      setSyncing(true);

      let syncedCount = 0;
      let duplicateCount = 0;
      let blockedCount = 0;
      let failedCount = 0;
      const remaining: OfflineQueuedScan[] = [];

      for (const item of current) {
        if (options?.targetRecordId && item.recordId !== options.targetRecordId) {
          remaining.push(item);
          continue;
        }
        if (options?.onlyFailed && item.queueStatus !== 'failed') {
          remaining.push(item);
          continue;
        }

        const res = await processItem(item);
        if (res.keepInQueue) {
          remaining.push(res.updatedItem || item);
        }
        if (res.outcome === 'synced') syncedCount += 1;
        else if (res.outcome === 'duplicate_blocked') duplicateCount += 1;
        else if (
          res.outcome === 'cancelled_blocked' ||
          res.outcome === 'locked_blocked' ||
          res.outcome === 'limit_blocked' ||
          res.outcome === 'out_of_stock'
        ) {
          blockedCount += 1;
        } else {
          failedCount += 1;
        }
      }

      persistOfflineScanQueue(remaining);
      setQueuedScans(remaining);
      setSyncHistory(readOfflineSyncHistory());
      syncingRef.current = false;
      setSyncing(false);

      if (syncedCount > 0) {
        onRefreshInventory?.();
      }

      if (
        onSyncSummary &&
        (syncedCount > 0 || duplicateCount > 0 || blockedCount > 0 || failedCount > 0)
      ) {
        const parts: string[] = [];
        if (syncedCount > 0) parts.push(`${syncedCount}টি সার্ভার-যাচাইকৃত কনফার্ম`);
        if (duplicateCount > 0) parts.push(`${duplicateCount}টি ডুপ্লিকেট বাদ`);
        if (blockedCount > 0) parts.push(`${blockedCount}টি নীতিগত কারণে স্থগিত/বাতিল`);
        if (failedCount > 0) parts.push(`${failedCount}টি ব্যর্থ (পুনরায় চেষ্টা করুন)`);
        onSyncSummary(`অফলাইন সিঙ্ক ফলাফল: ${parts.join(', ')}।`);
      }
    },
    [onRefreshInventory, onSyncSummary, processItem]
  );

  const retryFailedScans = useCallback(async () => {
    await syncQueuedScans({ onlyFailed: true });
  }, [syncQueuedScans]);

  const retrySingleScan = useCallback(
    async (recordId: string) => {
      await syncQueuedScans({ targetRecordId: recordId });
    },
    [syncQueuedScans]
  );

  // Automatic sync ONLY for fresh 'pending' items when coming online (failed items wait for explicit retry or next reconnect)
  const pendingFreshCount = queuedScans.filter((q) => q.queueStatus !== 'failed').length;
  useEffect(() => {
    if (isOnline && pendingFreshCount > 0 && !syncingRef.current) {
      void syncQueuedScans();
    }
  }, [isOnline, pendingFreshCount, syncQueuedScans]);

  return {
    queuedScans,
    syncHistory,
    syncing,
    enqueueOfflineScan,
    removeQueuedScan,
    clearSyncHistory,
    syncQueuedScans,
    retryFailedScans,
    retrySingleScan,
  };
}
