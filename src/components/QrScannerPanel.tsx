import React, { useEffect, useRef, useState } from 'react';
import {
  AlertOctagon,
  Camera,
  CameraOff,
  CheckCircle2,
  CloudUpload,
  Lock,
  RefreshCw,
  ScanLine,
  Search,
  ShieldAlert,
  Unlock,
  UserCheck,
  UserRound,
  WifiOff,
} from 'lucide-react';
import { Html5Qrcode } from 'html5-qrcode';
import {
  collection,
  doc,
  getDoc,
  runTransaction,
  serverTimestamp,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type {
  Beneficiary,
  DistributionRecord,
  DistributionSchedule,
  Product,
} from '../types';
import {
  formatCurrency,
  formatTimestamp,
  parseScannedQrInput,
} from '../utils/helpers';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import {
  readOfflineVerificationData,
  useOfflineScanQueue,
} from '../hooks/useOfflineScanQueue';
import { sendSmsAndLog } from '../services/gateway';
import { recordAuditLog } from '../services/auditService';

interface QrScannerPanelProps {
  schedules: DistributionSchedule[];
  beneficiaries: Beneficiary[];
  distributions: DistributionRecord[];
  products?: Product[];
  smsGatewayEnabled?: boolean;
  smsProviderName?: string;
  staffEmail: string;
  staffUid: string;
  actorRole?: 'admin' | 'sub_admin';
  restrictedWard?: string;
  theme?: 'light' | 'dark';
}

type ScanOutcome =
  | {
      kind: 'ready';
      beneficiary: Beneficiary;
      schedule: DistributionSchedule;
    }
  | {
      kind: 'confirmed';
      beneficiary: Beneficiary;
      schedule: DistributionSchedule;
      message: string;
      offlineQueued?: boolean;
    }
  | {
      kind: 'duplicate_blocked';
      beneficiary: Beneficiary;
      schedule: DistributionSchedule;
      existingRecord: DistributionRecord;
    }
  | {
      kind: 'error';
      title: string;
      message: string;
    };

export const QrScannerPanel: React.FC<QrScannerPanelProps> = ({
  schedules,
  beneficiaries,
  distributions,
  products = [],
  smsGatewayEnabled = false,
  smsProviderName = 'স্থানীয় SMS গেটওয়ে',
  staffEmail,
  staffUid,
  actorRole = 'admin',
  restrictedWard,
  theme = 'dark',
}) => {
  const isDark = theme === 'dark';
  const isOnline = useOnlineStatus();
  const [syncNotice, setSyncNotice] = useState<string | null>(null);

  const { queuedScans, syncing, enqueueOfflineScan, syncQueuedScans } =
    useOfflineScanQueue({
      isOnline,
      products,
      smsGatewayEnabled,
      smsProviderName,
      staffEmail,
      onSyncSummary: (msg) => {
        setSyncNotice(msg);
        setTimeout(() => setSyncNotice(null), 5000);
      },
    });

  const unlockedSchedules = schedules.filter((s) => !s.isLocked);
  const [selectedScheduleId, setSelectedScheduleId] = useState<string>(
    unlockedSchedules[0]?.id || schedules[0]?.id || ''
  );
  const [manualInput, setManualInput] = useState('');
  const [isScanning, setIsScanning] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [scanOutcome, setScanOutcome] = useState<ScanOutcome | null>(null);
  const [collectorMode, setCollectorMode] = useState<'beneficiary' | 'nominee'>('beneficiary');
  const [attendanceChecked, setAttendanceChecked] = useState(true);

  const scannerRef = useRef<Html5Qrcode | null>(null);
  const scannerContainerId = 'qr-reader-viewport';

  useEffect(() => {
    if (!selectedScheduleId && schedules.length > 0) {
      setSelectedScheduleId(unlockedSchedules[0]?.id || schedules[0].id);
    }
  }, [schedules, unlockedSchedules, selectedScheduleId]);

  useEffect(() => {
    return () => {
      if (scannerRef.current) {
        scannerRef.current
          .stop()
          .then(() => scannerRef.current?.clear())
          .catch(() => {});
      }
    };
  }, []);

  const selectedSchedule = schedules.find((s) => s.id === selectedScheduleId) || null;

  const stopCamera = async () => {
    if (scannerRef.current) {
      try {
        await scannerRef.current.stop();
        scannerRef.current.clear();
      } catch {
        // ignore stop errors when already stopped
      }
      scannerRef.current = null;
    }
    setIsScanning(false);
  };

  const evaluateScannedValue = async (rawText: string) => {
    setCollectorMode('beneficiary');
    const parsed = parseScannedQrInput(rawText);
    if (!parsed) {
      setScanOutcome({
        kind: 'error',
        title: 'অবৈধ QR কোড বা NID নম্বর',
        message: 'সঠিক স্মার্ট কার্ড QR কোড অথবা ১০–১৭ ডিজিটের NID নম্বর ব্যবহার করুন।',
      });
      return;
    }

    if (!selectedSchedule) {
      setScanOutcome({
        kind: 'error',
        title: 'কোনো বিতরণ সময়সূচি নির্বাচন করা হয়নি',
        message: 'উপস্থিতি যাচাই করার জন্য প্রথমে একটি বিতরণ দিবস নির্বাচন করুন।',
      });
      return;
    }

    if (selectedSchedule.status === 'cancelled') {
      setScanOutcome({
        kind: 'error',
        title: 'বিতরণ সময়সূচিটি বাতিল করা হয়েছে',
        message: selectedSchedule.cancellationReason
          ? `কারণ: ${selectedSchedule.cancellationReason}`
          : 'এই বিতরণ দিবসটি অ্যাডমিন কর্তৃক বাতিল করা হয়েছে। এখানে পণ্য বিতরণ করা যাবে না।',
      });
      return;
    }

    if (selectedSchedule.isLocked) {
      setScanOutcome({
        kind: 'error',
        title: 'নির্বাচিত বিতরণ দিবসটি লক করা আছে',
        message:
          'সুরক্ষার স্বার্থে লক করা দিবসে উপস্থিতি কনফার্ম করা যায় না। নির্ধারিত সময়সূচি আনলক করে পুনরায় চেষ্টা করুন।',
      });
      return;
    }

    let beneficiary = beneficiaries.find((b) => b.nidNumber === parsed.nid) || null;
    if (!beneficiary && isOnline) {
      try {
        const snap = await getDoc(doc(db, 'beneficiaries', parsed.nid));
        if (snap.exists()) {
          beneficiary = { id: snap.id, ...(snap.data() as Omit<Beneficiary, 'id'>) };
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.GET, `beneficiaries/${parsed.nid}`);
      }
    }
    if (!beneficiary) {
      const cached = readOfflineVerificationData();
      beneficiary = cached.beneficiaries.find((b) => b.nidNumber === parsed.nid) || null;
    }

    if (!beneficiary) {
      setScanOutcome({
        kind: 'error',
        title: 'গ্রাহক পাওয়া যায়নি',
        message: `NID নম্বর (${parsed.nid}) সিস্টেমে নিবন্ধিত নয়।`,
      });
      return;
    }

    if (parsed.tok && parsed.tok !== beneficiary.qrToken) {
      setScanOutcome({
        kind: 'error',
        title: 'ভুয়া বা অকার্যকর QR কোড',
        message: 'এই QR কোডের সিকিউরিটি টোকেন মূল কার্ডের সাথে মেলেনি।',
      });
      return;
    }

    if (beneficiary.status !== 'approved') {
      setScanOutcome({
        kind: 'error',
        title:
          beneficiary.status === 'pending'
            ? 'গ্রাহক এখনো অপেক্ষমান তালিকায় আছেন'
            : 'গ্রাহকের আবেদন বাতিল করা হয়েছে',
        message: `${beneficiary.name} (NID: ${beneficiary.nidNumber}) এখনো অনুমোদিত নন। অনুমোদন ছাড়া পণ্য বিতরণ করা যাবে না।`,
      });
      return;
    }

    if (beneficiary.isSuspended) {
      setScanOutcome({
        kind: 'error',
        title: 'গ্রাহকের অ্যাকাউন্ট স্থগিত (Suspended) করা আছে',
        message: `${beneficiary.name} (NID: ${beneficiary.nidNumber})-এর অ্যাকাউন্ট স্থগিত রয়েছে${beneficiary.suspensionReason ? ` — কারণ: ${beneficiary.suspensionReason}` : ''}। পুনরায় সক্রিয় না করা পর্যন্ত পণ্য বিতরণ করা যাবে না।`,
      });
      return;
    }

    if (
      restrictedWard &&
      beneficiary.ward &&
      beneficiary.ward.trim() !== '' &&
      beneficiary.ward.trim() !== restrictedWard.trim()
    ) {
      setScanOutcome({
        kind: 'error',
        title: 'অন্য এলাকার গ্রাহক',
        message: `এই গ্রাহক "${beneficiary.ward}" এলাকার নিবন্ধিত। আপনার নির্ধারিত এলাকা "${restrictedWard}"।`,
      });
      return;
    }

    setAttendanceChecked(true);

    const recordId = `${selectedSchedule.id}_${beneficiary.nidNumber}`;

    // Check offline queue first to block duplicate scans offline
    const existingQueued = queuedScans.find((q) => q.recordId === recordId);
    if (existingQueued) {
      setScanOutcome({
        kind: 'duplicate_blocked',
        beneficiary,
        schedule: selectedSchedule,
        existingRecord: {
          id: existingQueued.recordId,
          scheduleId: existingQueued.scheduleId,
          scheduleTitle: existingQueued.scheduleTitle,
          distributionDate: existingQueued.distributionDate,
          nidNumber: existingQueued.nidNumber,
          beneficiaryName: existingQueued.beneficiaryName,
          cardNumber: existingQueued.cardNumber,
          totalPrice: existingQueued.scheduleTotalPrice,
          collectedBy: existingQueued.collectedBy,
          collectorName: existingQueued.collectorName,
          collectorNid: existingQueued.collectorNid,
          ownerUid: existingQueued.ownerUid,
          ownerEmail: existingQueued.ownerEmail,
          confirmedByUid: existingQueued.confirmedByUid,
          confirmedByEmail: existingQueued.confirmedByEmail,
        },
      });
      return;
    }

    const existingLocal = distributions.find((d) => d.id === recordId);
    if (existingLocal) {
      setScanOutcome({
        kind: 'duplicate_blocked',
        beneficiary,
        schedule: selectedSchedule,
        existingRecord: existingLocal,
      });
      return;
    }

    if (isOnline) {
      try {
        const distSnap = await getDoc(doc(db, 'distributions', recordId));
        if (distSnap.exists()) {
          const existingRecord = {
            id: distSnap.id,
            ...(distSnap.data() as Omit<DistributionRecord, 'id'>),
          };
          setScanOutcome({
            kind: 'duplicate_blocked',
            beneficiary,
            schedule: selectedSchedule,
            existingRecord,
          });
          return;
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.GET, `distributions/${recordId}`);
      }
    }

    setScanOutcome({
      kind: 'ready',
      beneficiary,
      schedule: selectedSchedule,
    });
  };

  const startCamera = async () => {
    setCameraError(null);
    setScanOutcome(null);
    try {
      const html5QrCode = new Html5Qrcode(scannerContainerId);
      scannerRef.current = html5QrCode;
      setIsScanning(true);

      await html5QrCode.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 220, height: 220 } },
        async (decodedText) => {
          await stopCamera();
          await evaluateScannedValue(decodedText);
        },
        () => {}
      );
    } catch {
      setIsScanning(false);
      setCameraError(
        'ক্যামেরা চালু করা যায়নি। ক্যামেরার অনুমতি দিন অথবা নিচের বক্সে সরাসরি NID নম্বর লিখে যাচাই করুন।'
      );
    }
  };

  const handleManualLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualInput.trim()) return;
    setIsProcessing(true);
    try {
      await evaluateScannedValue(manualInput);
    } finally {
      setIsProcessing(false);
    }
  };

  const confirmDelivery = async (
    beneficiary: Beneficiary,
    schedule: DistributionSchedule
  ) => {
    setIsProcessing(true);
    const recordId = `${schedule.id}_${beneficiary.nidNumber}`;
    const hasNominee = Boolean(beneficiary.nomineeName || beneficiary.nomineeNid);
    const chosenMode: 'beneficiary' | 'nominee' =
      collectorMode === 'nominee' && hasNominee ? 'nominee' : 'beneficiary';
    const collectorName =
      chosenMode === 'nominee' ? beneficiary.nomineeName || 'মনোনীত প্রতিনিধি' : beneficiary.name;
    const collectorNid =
      chosenMode === 'nominee' ? beneficiary.nomineeNid || '' : beneficiary.nidNumber;

    // Offline Path: enqueue locally for automatic sync once connection resumes
    if (!isOnline) {
      const queued = enqueueOfflineScan({
        recordId,
        scheduleId: schedule.id,
        scheduleTitle: schedule.title,
        distributionDate: schedule.distributionDate,
        scheduleDayName: schedule.dayName,
        scheduleLocation: schedule.location,
        scheduleTotalPrice: schedule.totalPrice,
        scheduleItems: schedule.items,
        nidNumber: beneficiary.nidNumber,
        beneficiaryName: beneficiary.name,
        cardNumber: beneficiary.cardNumber,
        phone: beneficiary.phone,
        collectedBy: chosenMode,
        collectorName,
        collectorNid,
        ownerUid: beneficiary.ownerUid,
        ownerEmail: beneficiary.ownerEmail,
        confirmedByUid: staffUid,
        confirmedByEmail: staffEmail,
        queuedAtIso: new Date().toISOString(),
      });

      setScanOutcome({
        kind: 'confirmed',
        beneficiary,
        schedule,
        offlineQueued: true,
        message: queued
          ? 'অফলাইন মোডে সংরক্ষিত হয়েছে — ইন্টারনেট সংযোগ চালু হলেই স্বয়ংক্রিয়ভাবে সার্ভারে সিঙ্ক ও স্টক সমন্বয় হবে।'
          : 'এই কার্ডটি ইতিমধ্যেই অফলাইন কিউতে সংরক্ষিত রয়েছে।',
      });
      setManualInput('');
      setIsProcessing(false);
      return;
    }

    const distRef = doc(db, 'distributions', recordId);
    const stockDeductions: Array<{ productId: string; productName: string; qty: number }> = [];

    try {
      let alreadyCollectedRecord: DistributionRecord | null = null;

      await runTransaction(db, async (tx) => {
        const existingSnap = await tx.get(distRef);
        if (existingSnap.exists()) {
          alreadyCollectedRecord = {
            id: existingSnap.id,
            ...(existingSnap.data() as Omit<DistributionRecord, 'id'>),
          };
          return;
        }

        // Read all scheduled products before performing any transaction writes
        const prodUpdates: Array<{
          id: string;
          name: string;
          nextStock: number;
          nextDist: number;
          deduct: number;
        }> = [];

        for (const schItem of schedule.items) {
          const pRef = doc(db, 'products', schItem.productId);
          const pSnap = await tx.get(pRef);
          if (pSnap.exists()) {
            const pData = pSnap.data() as Partial<Product>;
            if (typeof pData.stockQuantity === 'number') {
              const deduct =
                typeof pData.unitPerBeneficiary === 'number' && pData.unitPerBeneficiary > 0
                  ? pData.unitPerBeneficiary
                  : 1;
              if (
                typeof pData.allocatedQuantity === 'number' &&
                pData.allocatedQuantity > 0 &&
                pData.stockQuantity < deduct
              ) {
                throw new Error(`OUT_OF_STOCK:${pData.name || schItem.name}`);
              }
              const nextStock = Math.max(0, pData.stockQuantity - deduct);
              const nextDist =
                (typeof pData.distributedQuantity === 'number' ? pData.distributedQuantity : 0) +
                deduct;
              prodUpdates.push({
                id: schItem.productId,
                name: pData.name || schItem.name,
                nextStock,
                nextDist,
                deduct,
              });
            }
          }
        }

        const distPayload: Record<string, unknown> = {
          scheduleId: schedule.id,
          scheduleTitle: schedule.title,
          distributionDate: schedule.distributionDate,
          nidNumber: beneficiary.nidNumber,
          beneficiaryName: beneficiary.name,
          cardNumber: beneficiary.cardNumber,
          totalPrice: schedule.totalPrice,
          collectedBy: chosenMode,
          collectorName,
          ownerUid: beneficiary.ownerUid,
          ownerEmail: beneficiary.ownerEmail,
          confirmedByUid: staffUid,
          confirmedByEmail: staffEmail,
          confirmedAt: serverTimestamp(),
        };
        if (collectorNid) {
          distPayload.collectorNid = collectorNid;
        }

        tx.set(distRef, distPayload);

        for (const pu of prodUpdates) {
          tx.update(doc(db, 'products', pu.id), {
            stockQuantity: pu.nextStock,
            distributedQuantity: pu.nextDist,
            updatedAt: serverTimestamp(),
          });
          stockDeductions.push({
            productId: pu.id,
            productName: pu.name,
            qty: -pu.deduct,
          });
        }
      });

      if (alreadyCollectedRecord) {
        setScanOutcome({
          kind: 'duplicate_blocked',
          beneficiary,
          schedule,
          existingRecord: alreadyCollectedRecord,
        });
        return;
      }

      // Record stock deduction ledger entries
      if (stockDeductions.length > 0) {
        const logBatch = writeBatch(db);
        stockDeductions.forEach((sd) => {
          const lRef = doc(collection(db, 'stockLogs'));
          logBatch.set(lRef, {
            type: 'distribution_deduct',
            productId: sd.productId,
            productName: sd.productName,
            quantity: sd.qty,
            note: `বিতরণ: ${beneficiary.name} (${beneficiary.nidNumber})`,
            createdBy: staffEmail,
            createdAt: serverTimestamp(),
          });
        });
        await logBatch.commit().catch(() => {});
      }

      void recordAuditLog({
        category: 'distribution',
        action: 'উপস্থিতি ও পণ্য বিতরণ কনফার্ম',
        details: `${beneficiary.name} (NID: ${beneficiary.nidNumber}) · ${schedule.title} (${schedule.distributionDate}) · ${formatCurrency(schedule.totalPrice)}${chosenMode === 'nominee' ? ` · প্রতিনিধি: ${collectorName}` : ''}`,
        actorEmail: staffEmail,
        actorRole,
        targetId: beneficiary.nidNumber,
      });

      const collectorNote =
        chosenMode === 'nominee'
          ? ` (গ্রহীতা: প্রতিনিধি — ${collectorName})`
          : '';

      const notifRef = doc(collection(db, 'notifications'));
      await setDoc(notifRef, {
        type: 'delivery_confirmed',
        title: `পণ্য গ্রহণ কনফার্ম হয়েছে — ${schedule.title}`,
        message: `${beneficiary.name} (কার্ড: ${beneficiary.cardNumber}), ${schedule.distributionDate} (${schedule.dayName}) তারিখে ${schedule.location} থেকে আপনার ন্যায্য মূল্যের পণ্য (মোট ${formatCurrency(schedule.totalPrice)}) সফলভাবে বিতরণ সম্পন্ন হয়েছে${collectorNote}।`,
        targetScope: 'user',
        targetEmail: beneficiary.ownerEmail || 'unlinked@citizen.local',
        targetNid: beneficiary.nidNumber,
        scheduleId: schedule.id,
        createdBy: staffEmail,
        createdAt: serverTimestamp(),
      });

      if (smsGatewayEnabled && beneficiary.phone) {
        await sendSmsAndLog({
          recipients: [{ phone: beneficiary.phone, name: beneficiary.name }],
          message: `${beneficiary.name}, ${schedule.distributionDate} তারিখে ${schedule.title}-এর পণ্য (মোট ${formatCurrency(schedule.totalPrice)}) গ্রহণ কনফার্ম হয়েছে${collectorNote}।`,
          purpose: 'delivery_confirmed',
          staffEmail,
          providerName: smsProviderName,
        });
      }

      setScanOutcome({
        kind: 'confirmed',
        beneficiary,
        schedule,
        message:
          stockDeductions.length > 0
            ? 'উপস্থিতি কনফার্ম, স্টক স্বয়ংক্রিয়ভাবে বিয়োগ এবং গ্রাহকের কাছে নোটিফিকেশন/SMS পাঠানো হয়েছে।'
            : 'উপস্থিতি কনফার্ম হয়েছে এবং গ্রাহকের কাছে নোটিফিকেশন পাঠানো হয়েছে।',
      });
      setManualInput('');
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('OUT_OF_STOCK:')) {
        const pName = err.message.replace('OUT_OF_STOCK:', '');
        setScanOutcome({
          kind: 'error',
          title: 'গুদামে পণ্যের স্টক শেষ!',
          message: `"${pName}" পণ্যের পর্যাপ্ত মজুত নেই। অ্যাডমিন প্যানেল থেকে নতুন স্টক যোগ করে পুনরায় চেষ্টা করুন।`,
        });
        setIsProcessing(false);
        return;
      }
      handleFirestoreError(err, OperationType.WRITE, `distributions/${recordId}`);
    } finally {
      setIsProcessing(false);
    }
  };

  const cardSurface = isDark
    ? 'glass-card-3d rounded-2xl p-5 text-slate-100'
    : 'rounded-2xl border border-slate-200 bg-white p-5 text-slate-900';

  const inputSurface = isDark
    ? 'w-full min-h-[44px] rounded-xl border border-sky-400/25 bg-[#071128]/90 px-3.5 py-2 text-sm text-white placeholder:text-slate-400 focus:border-sky-400 focus:outline-none'
    : 'w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-emerald-700 focus:outline-none';

  return (
    <div className="space-y-4">
      {(!isOnline || queuedScans.length > 0 || syncNotice) && (
        <div
          className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-2.5 text-xs ${
            !isOnline
              ? 'border-amber-400/45 bg-amber-500/15 text-amber-100'
              : queuedScans.length > 0
                ? 'border-cyan-400/45 bg-cyan-500/15 text-cyan-100'
                : 'border-emerald-400/45 bg-emerald-500/15 text-emerald-100'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {!isOnline ? (
              <WifiOff className="h-4 w-4 text-amber-300 shrink-0" />
            ) : (
              <CloudUpload className="h-4 w-4 text-cyan-300 shrink-0" />
            )}
            <span>
              {syncNotice
                ? syncNotice
                : !isOnline
                  ? `অফলাইন মোড চালু — সংরক্ষিত তথ্যের ভিত্তিতে QR যাচাই চলছে${
                      queuedScans.length > 0
                        ? ` (${queuedScans.length}টি বিতরণ অফলাইন কিউতে জমা আছে)`
                        : ''
                    }`
                  : `${queuedScans.length}টি অফলাইন QR বিতরণ সিঙ্কের জন্য অপেক্ষমাণ`}
            </span>
          </div>

          {isOnline && queuedScans.length > 0 && (
            <button
              type="button"
              disabled={syncing}
              onClick={() => void syncQueuedScans()}
              className="btn-3d-emerald inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-bold text-white cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
              <span>{syncing ? 'সিঙ্ক হচ্ছে...' : 'এখনই সিঙ্ক করুন'}</span>
            </button>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-5 lg:col-span-7">
          <div className={cardSurface}>
            <div>
              <h2 className={`text-lg font-semibold ${isDark ? 'text-white' : 'text-slate-900'}`}>
                QR কোড স্ক্যান ও উপস্থিতি যাচাইকরণ
              </h2>
              <p className={`text-sm ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                কেবলমাত্র আনলক করা বিতরণ দিবসে গ্রাহক বা মনোনীত প্রতিনিধির উপস্থিতি কনফার্ম করা যাবে
              </p>
            </div>

            <div className="mt-4">
              <label
                htmlFor="active-schedule-select"
                className={`block text-xs font-medium ${isDark ? 'text-slate-300' : 'text-slate-700'}`}
              >
                বিতরণ দিবস নির্বাচন করুন
              </label>
              <select
                id="active-schedule-select"
                value={selectedScheduleId}
                onChange={(e) => {
                  setSelectedScheduleId(e.target.value);
                  setScanOutcome(null);
                }}
                className={`mt-1.5 ${inputSurface}`}
              >
                {schedules.length === 0 && (
                  <option value="">কোনো বিতরণ সময়সূচি তৈরি করা হয়নি</option>
                )}
                {schedules.map((sch) => (
                  <option key={sch.id} value={sch.id}>
                    {sch.isLocked ? '🔒 [লক] ' : '🔓 [আনলক] '}
                    {sch.title} · {sch.distributionDate} ({sch.dayName})
                  </option>
                ))}
              </select>
            </div>

            {selectedSchedule && (
              <div
                className={`mt-4 flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${
                  selectedSchedule.isLocked
                    ? isDark
                      ? 'border-amber-500/35 bg-amber-500/10 text-amber-200'
                      : 'border-amber-200 bg-amber-50 text-amber-900'
                    : isDark
                      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                      : 'border-emerald-200 bg-emerald-50 text-emerald-900'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  {selectedSchedule.isLocked ? (
                    <Lock className="h-4 w-4 shrink-0 text-amber-400" />
                  ) : (
                    <Unlock className="h-4 w-4 shrink-0 text-emerald-400" />
                  )}
                  <div className="min-w-0">
                    <p className="font-semibold truncate">
                      {selectedSchedule.isLocked
                        ? 'এই দিনটি লক করা আছে (স্ক্যান সুরক্ষিত)'
                        : 'এই দিনটি আনলক আছে (স্ক্যান চালু)'}
                    </p>
                    <p className="text-xs opacity-85 truncate">
                      {selectedSchedule.location} · মোট {formatCurrency(selectedSchedule.totalPrice)}
                    </p>
                  </div>
                </div>
              </div>
            )}

            <div className="mt-5">
              <div className="relative overflow-hidden rounded-2xl border border-slate-700/60 bg-[#050B18]">
                <div id={scannerContainerId} className="min-h-[240px] w-full" />
                {!isScanning && (
                  <div className="flex flex-col items-center justify-center px-6 py-12 text-center text-white">
                    <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-500/15 border border-blue-400/30">
                      <ScanLine className="h-7 w-7 text-emerald-400" />
                    </div>
                    <p className="mt-3 text-sm font-medium text-slate-200">
                      গ্রাহকের আইডি কার্ডের QR কোড স্ক্যান করতে ক্যামেরা চালু করুন
                    </p>
                    <button
                      type="button"
                      disabled={!selectedSchedule || selectedSchedule.isLocked}
                      onClick={startCamera}
                      className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500 disabled:cursor-not-allowed disabled:bg-slate-700 cursor-pointer"
                    >
                      <Camera className="h-4 w-4" />
                      <span>ক্যামেরা স্ক্যানার চালু করুন</span>
                    </button>
                  </div>
                )}
              </div>

              {isScanning && (
                <div className="mt-3 flex justify-end">
                  <button
                    type="button"
                    onClick={stopCamera}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-600 bg-slate-800 px-4 py-2 text-sm font-medium text-slate-200 hover:bg-slate-700 cursor-pointer"
                  >
                    <CameraOff className="h-4 w-4" />
                    <span>ক্যামেরা বন্ধ করুন</span>
                  </button>
                </div>
              )}

              {cameraError && (
                <p className="mt-2 text-xs font-medium text-amber-400">{cameraError}</p>
              )}
            </div>

            <form
              onSubmit={handleManualLookup}
              className={`mt-5 border-t pt-4 ${isDark ? 'border-slate-700/60' : 'border-slate-100'}`}
            >
              <label
                htmlFor="manual-nid-lookup"
                className={`block text-xs font-medium ${isDark ? 'text-slate-300' : 'text-slate-700'}`}
              >
                অথবা NID নম্বর দিয়ে সরাসরি যাচাই করুন
              </label>
              <div className="mt-1.5 flex gap-2">
                <input
                  id="manual-nid-lookup"
                  type="text"
                  value={manualInput}
                  onChange={(e) => setManualInput(e.target.value)}
                  placeholder="উদাহরণ: 1995261045123"
                  className={`${inputSurface} flex-1 font-mono`}
                />
                <button
                  type="submit"
                  disabled={isProcessing || !selectedSchedule || selectedSchedule.isLocked}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-500 disabled:cursor-not-allowed disabled:bg-slate-700 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Search className="h-4 w-4" />
                  <span>যাচাই</span>
                </button>
              </div>
            </form>
          </div>
        </div>

        <div className="lg:col-span-5">
          <div className={cardSurface}>
            <h3 className={`text-base font-semibold ${isDark ? 'text-white' : 'text-slate-900'}`}>
              যাচাইকরণ ফলাফল ও ছবি ম্যাচিং
            </h3>

            {!scanOutcome && (
              <div
                className={`mt-6 rounded-xl border border-dashed px-5 py-10 text-center ${
                  isDark
                    ? 'border-slate-700 bg-[#081228]/80'
                    : 'border-slate-200 bg-slate-50'
                }`}
              >
                <ScanLine className="mx-auto h-8 w-8 text-slate-400" />
                <p className={`mt-3 text-sm font-medium ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                  স্ক্যান ফলাফল এখানে প্রদর্শিত হবে
                </p>
                <p className="mt-1 text-xs text-slate-400">
                  গ্রাহকের ছবি ও প্রতিনিধি মিলিয়ে নিরাপদে পণ্য হস্তান্তর করুন। একই তারিখে দ্বিতীয়বার স্ক্যান ব্লক হবে।
                </p>
              </div>
            )}

            {scanOutcome?.kind === 'error' && (
              <div className="mt-4 rounded-xl border border-red-500/40 bg-red-500/10 p-4">
                <div className="flex items-start gap-3">
                  <ShieldAlert className="h-5 w-5 text-red-400 shrink-0 mt-0.5" />
                  <div>
                    <h4 className="text-sm font-bold text-red-200">{scanOutcome.title}</h4>
                    <p className="mt-1 text-sm text-red-200/90">{scanOutcome.message}</p>
                  </div>
                </div>
              </div>
            )}

            {scanOutcome?.kind === 'duplicate_blocked' && (
              <div className="mt-4 space-y-4 rounded-xl border border-red-500/50 bg-red-500/15 p-4">
                <div className="flex items-start gap-3">
                  <AlertOctagon className="h-6 w-6 text-red-400 shrink-0 mt-0.5" />
                  <div>
                    <h4 className="text-sm font-bold text-red-100">
                      ডুপ্লিকেট বিতরণ প্রতিরোধ! (ইতিমধ্যেই গৃহীত)
                    </h4>
                    <p className="mt-1 text-xs text-red-200">
                      এই গ্রাহক নির্ধারিত তারিখে ({scanOutcome.schedule.distributionDate}) ইতিমধ্যেই পণ্য গ্রহণ করেছেন। একই তারিখে দ্বিতীয়বার পণ্য প্রদান সম্পূর্ণ নিষিদ্ধ।
                    </p>
                  </div>
                </div>

                <div className="rounded-lg border border-red-400/20 bg-[#081228] p-3 text-xs space-y-1.5 text-slate-200">
                  <div className="flex justify-between">
                    <span className="text-slate-400">গ্রাহক</span>
                    <span className="font-semibold text-white">{scanOutcome.beneficiary.name}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">NID</span>
                    <span className="font-mono text-white tabular-nums">
                      {scanOutcome.beneficiary.nidNumber}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">পূর্বের কনফার্ম সময়</span>
                    <span className="font-mono text-red-300 tabular-nums">
                      {formatTimestamp(scanOutcome.existingRecord.confirmedAt)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">বিতরণ কর্মকর্তা</span>
                    <span>{scanOutcome.existingRecord.confirmedByEmail}</span>
                  </div>
                </div>
              </div>
            )}

            {scanOutcome?.kind === 'ready' && (
              <div className="mt-4 space-y-3.5">
                {/* Photo Verification + Identity Card */}
                <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4 space-y-3">
                  <div className="flex items-center gap-3.5">
                    {scanOutcome.beneficiary.photoUrl ? (
                      <img
                        src={scanOutcome.beneficiary.photoUrl}
                        alt={scanOutcome.beneficiary.name}
                        className="h-16 w-16 rounded-full object-cover border-2 border-emerald-300 shadow-md shrink-0"
                      />
                    ) : (
                      <div className="flex h-16 w-16 items-center justify-center rounded-full border-2 border-emerald-400/40 bg-[#081228] text-emerald-300 shrink-0">
                        <UserRound className="h-8 w-8" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="text-[11px] font-semibold text-emerald-300">
                        বৈধ স্মার্ট কার্ড শনাক্ত হয়েছে — মুখমণ্ডল ও ছবি মিলিয়ে নিন
                      </p>
                      <p className="mt-0.5 text-base font-bold text-white truncate">
                        {scanOutcome.beneficiary.name}
                      </p>
                      <p className="text-xs text-slate-300 truncate">
                        পিতা: {scanOutcome.beneficiary.fatherName} · মাতা: {scanOutcome.beneficiary.motherName}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="rounded-lg bg-[#081228] p-2 border border-emerald-500/20">
                      <span className="text-slate-400 block">NID নম্বর</span>
                      <span className="font-mono font-semibold text-white tabular-nums">
                        {scanOutcome.beneficiary.nidNumber}
                      </span>
                    </div>
                    <div className="rounded-lg bg-[#081228] p-2 border border-emerald-500/20">
                      <span className="text-slate-400 block">কার্ড ও মোবাইল</span>
                      <span className="font-mono font-semibold text-emerald-300 tabular-nums block truncate">
                        {scanOutcome.beneficiary.cardNumber}
                      </span>
                      <span className="font-mono text-[11px] text-slate-300 tabular-nums">
                        {scanOutcome.beneficiary.phone}
                        {scanOutcome.beneficiary.phoneVerified ? ' ✓ OTP' : ''}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Nominee / Collector Verification Toggle */}
                {(scanOutcome.beneficiary.nomineeName || scanOutcome.beneficiary.nomineeNid) && (
                  <div className="rounded-xl border border-indigo-400/40 bg-indigo-500/10 p-3 space-y-2 text-xs">
                    <p className="flex items-center gap-1.5 font-bold text-indigo-200">
                      <UserCheck className="h-4 w-4 text-indigo-300" />
                      <span>পণ্য গ্রহীতা নির্বাচন করুন (মূল গ্রাহক বা প্রতিনিধি)</span>
                    </p>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <button
                        type="button"
                        onClick={() => setCollectorMode('beneficiary')}
                        className={`rounded-lg border px-3 py-2 text-left transition-colors cursor-pointer ${
                          collectorMode === 'beneficiary'
                            ? 'border-emerald-400 bg-emerald-500/25 text-white font-semibold'
                            : 'border-slate-700 bg-[#081228] text-slate-300'
                        }`}
                      >
                        <span className="block text-[10px] opacity-80">মূল গ্রাহক</span>
                        <span className="block truncate">{scanOutcome.beneficiary.name}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setCollectorMode('nominee')}
                        className={`rounded-lg border px-3 py-2 text-left transition-colors cursor-pointer ${
                          collectorMode === 'nominee'
                            ? 'border-indigo-400 bg-indigo-500/25 text-white font-semibold'
                            : 'border-slate-700 bg-[#081228] text-slate-300'
                        }`}
                      >
                        <span className="block text-[10px] opacity-80">
                          প্রতিনিধি ({scanOutcome.beneficiary.nomineeRelation || 'নমিনি'})
                        </span>
                        <span className="block truncate">
                          {scanOutcome.beneficiary.nomineeName || 'নমিনি'} ·{' '}
                          {scanOutcome.beneficiary.nomineeNid || ''}
                        </span>
                      </button>
                    </div>
                  </div>
                )}

                <div className="rounded-xl border border-slate-700/60 bg-[#081228] p-3.5 text-xs space-y-1 text-slate-300">
                  <p className="font-semibold text-white">
                    প্রদেয় পণ্য প্যাকেজ ({scanOutcome.schedule.title})
                  </p>
                  {scanOutcome.schedule.items.map((item) => {
                    const tracked = products.find((p) => p.id === item.productId);
                    return (
                      <div key={item.productId} className="flex justify-between gap-2">
                        <span className="truncate">
                          {item.name} ({item.unit})
                          {typeof tracked?.stockQuantity === 'number' && (
                            <span className="ml-1.5 font-mono text-[10px] text-cyan-300">
                              [মজুত: {tracked.stockQuantity}]
                            </span>
                          )}
                        </span>
                        <span className="font-mono tabular-nums shrink-0">
                          {formatCurrency(item.price)}
                        </span>
                      </div>
                    );
                  })}
                  <div className="flex justify-between border-t border-slate-700 pt-1.5 font-bold text-white">
                    <span>সর্বমোট মূল্য</span>
                    <span className="font-mono text-emerald-400 tabular-nums">
                      {formatCurrency(scanOutcome.schedule.totalPrice)}
                    </span>
                  </div>
                </div>

                {/* Previous Distribution Records Preview */}
                {(() => {
                  const prevRecords = distributions.filter(
                    (d) => d.nidNumber === scanOutcome.beneficiary.nidNumber
                  );
                  return (
                    <div className="rounded-xl border border-cyan-400/25 bg-[#081228] p-3 text-xs space-y-1">
                      <p className="font-semibold text-cyan-200">
                        পূর্ববর্তী বিতরণ ইতিহাস: {prevRecords.length} বার
                      </p>
                      {prevRecords.length === 0 ? (
                        <p className="text-[11px] text-slate-400">
                          এই গ্রাহক প্রথমবারের মতো পণ্য গ্রহণ করছেন।
                        </p>
                      ) : (
                        <div className="space-y-0.5 max-h-20 overflow-y-auto text-[11px] text-slate-300">
                          {prevRecords.slice(0, 3).map((pr) => (
                            <div key={pr.id} className="flex justify-between gap-2 font-mono">
                              <span className="truncate">{pr.distributionDate} · {pr.scheduleTitle}</span>
                              <span className="text-emerald-300 shrink-0">{formatCurrency(pr.totalPrice)}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* Explicit Attendance Confirmation Checkbox */}
                <label className="flex items-center gap-2 rounded-xl border border-emerald-400/35 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-100 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={attendanceChecked}
                    onChange={(e) => setAttendanceChecked(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-600 bg-slate-800 text-emerald-500"
                  />
                  <span>গ্রাহক / প্রতিনিধির সরাসরি উপস্থিতি ও ছবি যাচাই সম্পন্ন হয়েছে</span>
                </label>

                <button
                  type="button"
                  disabled={isProcessing || !attendanceChecked}
                  onClick={() =>
                    confirmDelivery(scanOutcome.beneficiary, scanOutcome.schedule)
                  }
                  className="w-full min-h-[48px] rounded-xl bg-emerald-600 px-4 py-3 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-60 transition-colors cursor-pointer"
                >
                  {isProcessing
                    ? 'কনফার্ম করা হচ্ছে...'
                    : !isOnline
                      ? 'অফলাইনে কনফার্ম সংরক্ষণ করুন'
                      : 'উপস্থিতি কনফার্ম ও পণ্য বিতরণ সম্পন্ন করুন'}
                </button>
              </div>
            )}

            {scanOutcome?.kind === 'confirmed' && (
              <div className="mt-4 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4 space-y-3">
                <div className="flex items-start gap-3">
                  <CheckCircle2 className="h-6 w-6 text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <h4 className="text-sm font-bold text-emerald-200">
                      {scanOutcome.offlineQueued
                        ? 'অফলাইন বিতরণ রেকর্ড সংরক্ষিত!'
                        : 'উপস্থিতি কনফার্ম সম্পন্ন!'}
                    </h4>
                    <p className="mt-1 text-xs text-emerald-100">{scanOutcome.message}</p>
                  </div>
                </div>
                <div className="rounded-lg bg-[#081228] p-3 text-xs border border-emerald-500/20 space-y-1 text-slate-200">
                  <div className="flex justify-between">
                    <span className="text-slate-400">গ্রাহক</span>
                    <span className="font-semibold text-white">{scanOutcome.beneficiary.name}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">NID</span>
                    <span className="font-mono text-white tabular-nums">
                      {scanOutcome.beneficiary.nidNumber}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">তারিখ</span>
                    <span className="font-mono text-white tabular-nums">
                      {scanOutcome.schedule.distributionDate}
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
