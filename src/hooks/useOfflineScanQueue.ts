import { useCallback, useEffect, useRef, useState } from 'react';
import {
  collection,
  doc,
  runTransaction,
  serverTimestamp,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../firebase';
import type {
  Beneficiary,
  DistributionSchedule,
  OfflineQueuedScan,
  Product,
} from '../types';
import { formatCurrency } from '../utils/helpers';
import { sendSmsAndLog } from '../services/gateway';

export const OFFLINE_SCAN_QUEUE_KEY = 'fp_offline_scan_queue';
export const OFFLINE_DATA_CACHE_KEY = 'fp_offline_verification_cache_v1';
export const OFFLINE_QUEUE_EVENT = 'fp-offline-queue-updated';

export function readOfflineScanQueue(): OfflineQueuedScan[] {
  try {
    const raw = localStorage.getItem(OFFLINE_SCAN_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfflineQueuedScan[]) : [];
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
  smsGatewayEnabled?: boolean;
  smsProviderName?: string;
  staffEmail: string;
  onSyncSummary?: (msg: string) => void;
}) {
  const { isOnline, products, smsGatewayEnabled, smsProviderName, staffEmail, onSyncSummary } = params;
  const [queuedScans, setQueuedScans] = useState<OfflineQueuedScan[]>(() => readOfflineScanQueue());
  const [syncing, setSyncing] = useState(false);
  const syncingRef = useRef(false);

  useEffect(() => {
    const onUpdated = () => setQueuedScans(readOfflineScanQueue());
    window.addEventListener(OFFLINE_QUEUE_EVENT, onUpdated);
    window.addEventListener('storage', onUpdated);
    return () => {
      window.removeEventListener(OFFLINE_QUEUE_EVENT, onUpdated);
      window.removeEventListener('storage', onUpdated);
    };
  }, []);

  const enqueueOfflineScan = useCallback((scan: OfflineQueuedScan): boolean => {
    const current = readOfflineScanQueue();
    if (current.some((item) => item.recordId === scan.recordId)) {
      return false;
    }
    const next = [...current, scan];
    persistOfflineScanQueue(next);
    setQueuedScans(next);
    return true;
  }, []);

  const removeQueuedScan = useCallback((recordId: string) => {
    const next = readOfflineScanQueue().filter((item) => item.recordId !== recordId);
    persistOfflineScanQueue(next);
    setQueuedScans(next);
  }, []);

  const syncQueuedScans = useCallback(async () => {
    if (syncingRef.current || !navigator.onLine) return;
    const current = readOfflineScanQueue();
    if (current.length === 0) return;

    syncingRef.current = true;
    setSyncing(true);

    let syncedCount = 0;
    let duplicateCount = 0;
    const remaining: OfflineQueuedScan[] = [];

    for (const item of current) {
      const distRef = doc(db, 'distributions', item.recordId);
      const stockDeductions: Array<{ productId: string; productName: string; qty: number }> = [];

      try {
        let wasDuplicate = false;

        await runTransaction(db, async (tx) => {
          const existingSnap = await tx.get(distRef);
          if (existingSnap.exists()) {
            wasDuplicate = true;
            return;
          }

          // Check tracked product docs before writes (Firestore transaction rule: reads before writes)
          const prodSnapshots: Array<{
            id: string;
            name: string;
            stockQuantity: number;
            distributedQuantity: number;
            deduct: number;
          }> = [];

          for (const schItem of item.scheduleItems) {
            const pRef = doc(db, 'products', schItem.productId);
            const pSnap = await tx.get(pRef);
            if (pSnap.exists()) {
              const pData = pSnap.data() as Partial<Product>;
              if (typeof pData.stockQuantity === 'number') {
                const deduct =
                  typeof pData.unitPerBeneficiary === 'number' && pData.unitPerBeneficiary > 0
                    ? pData.unitPerBeneficiary
                    : 1;
                prodSnapshots.push({
                  id: schItem.productId,
                  name: pData.name || schItem.name,
                  stockQuantity: pData.stockQuantity,
                  distributedQuantity:
                    typeof pData.distributedQuantity === 'number' ? pData.distributedQuantity : 0,
                  deduct,
                });
              }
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
            const nextStock = Math.max(0, ps.stockQuantity - ps.deduct);
            const nextDist = ps.distributedQuantity + ps.deduct;
            tx.update(doc(db, 'products', ps.id), {
              stockQuantity: nextStock,
              distributedQuantity: nextDist,
              updatedAt: serverTimestamp(),
            });
            stockDeductions.push({
              productId: ps.id,
              productName: ps.name,
              qty: -ps.deduct,
            });
          }
        });

        if (wasDuplicate) {
          duplicateCount += 1;
          continue;
        }

        // Write stock logs & notification
        if (stockDeductions.length > 0) {
          const logBatch = writeBatch(db);
          stockDeductions.forEach((sd) => {
            const lRef = doc(collection(db, 'stockLogs'));
            logBatch.set(lRef, {
              type: 'distribution_deduct',
              productId: sd.productId,
              productName: sd.productName,
              quantity: sd.qty,
              note: `অফলাইন সিঙ্ক: ${item.beneficiaryName} (${item.nidNumber})`,
              createdBy: staffEmail,
              createdAt: serverTimestamp(),
            });
          });
          await logBatch.commit().catch(() => {});
        }

        await setDoc(doc(collection(db, 'notifications')), {
          type: 'delivery_confirmed',
          title: `পণ্য গ্রহণ কনফার্ম হয়েছে — ${item.scheduleTitle}`,
          message: `${item.beneficiaryName} (কার্ড: ${item.cardNumber}), ${item.distributionDate} (${item.scheduleDayName}) তারিখে ${item.scheduleLocation} থেকে আপনার ন্যায্য মূল্যের পণ্য (মোট ${formatCurrency(item.scheduleTotalPrice)}) সফলভাবে বিতরণ সম্পন্ন হয়েছে।`,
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

        syncedCount += 1;
      } catch {
        // Keep failed item in queue for next retry
        remaining.push(item);
      }
    }

    persistOfflineScanQueue(remaining);
    setQueuedScans(remaining);
    syncingRef.current = false;
    setSyncing(false);

    if (onSyncSummary && (syncedCount > 0 || duplicateCount > 0)) {
      onSyncSummary(
        `অফলাইন সিঙ্ক সম্পন্ন: ${syncedCount}টি কনফার্ম, ${duplicateCount}টি ডুপ্লিকেট বাদ।`
      );
    }
  }, [smsGatewayEnabled, smsProviderName, staffEmail, onSyncSummary, products]);

  useEffect(() => {
    if (isOnline && queuedScans.length > 0) {
      void syncQueuedScans();
    }
  }, [isOnline, queuedScans.length, syncQueuedScans]);

  return {
    queuedScans,
    syncing,
    enqueueOfflineScan,
    removeQueuedScan,
    syncQueuedScans,
  };
}
