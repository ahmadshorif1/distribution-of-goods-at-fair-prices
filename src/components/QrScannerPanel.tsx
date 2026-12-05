import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertOctagon,
  Camera,
  CameraOff,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  CloudUpload,
  History,
  ImageUp,
  Lock,
  RefreshCw,
  ScanLine,
  Search,
  ShieldAlert,
  SwitchCamera,
  Trash2,
  Unlock,
  UserCheck,
  UserRound,
  WifiOff,
  X,
} from 'lucide-react';
import { Html5Qrcode, type CameraDevice } from 'html5-qrcode';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type {
  Beneficiary,
  BeneficiaryLimitConfig,
  BeneficiaryMonthlyUsage,
  DeliveredItemEntry,
  DistributionRecord,
  DistributionSchedule,
  Product,
} from '../types';
import {
  formatCurrency,
  formatTimestamp,
  normalizeDigits,
  parseScannedQrInput,
} from '../utils/helpers';
import { matchAndRankBeneficiaries } from '../utils/beneficiarySearch';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import {
  generateIdempotencyKey,
  readOfflineVerificationData,
  useOfflineScanQueue,
} from '../hooks/useOfflineScanQueue';
import {
  sendSmsAndLog,
  verifyDistributionEligibilityOnServer,
} from '../services/gateway';
import { maskNid, recordAuditLog } from '../services/auditService';
import {
  createFraudAlert,
  trackFailedQrVerificationBurst,
} from '../services/fraudDetectionService';
import { useLanguage } from '../i18n/LanguageContext';
import {
  CANCELLATION_REASON_LABELS,
  computeBeneficiaryMonthlyReceived,
  dispatchLowStockAlert,
  evaluateBeneficiaryEligibility,
  generateStockRefId,
  getCurrentMonthKey,
  recordBeneficiaryUsageIncrement,
  writeStockLogEntry,
} from '../services/inventoryLimitService';

interface QrScannerPanelProps {
  schedules: DistributionSchedule[];
  beneficiaries: Beneficiary[];
  distributions: DistributionRecord[];
  products?: Product[];
  beneficiaryLimits?: BeneficiaryLimitConfig[];
  beneficiaryUsage?: BeneficiaryMonthlyUsage[];
  monthlyFrequency?: number;
  smsGatewayEnabled?: boolean;
  smsProviderName?: string;
  staffEmail: string;
  staffUid: string;
  actorRole?: 'admin' | 'sub_admin';
  restrictedWard?: string;
  theme?: 'light' | 'dark';
  onRefreshInventory?: () => void;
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
      idempotencyKey?: string;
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
  beneficiaryLimits = [],
  beneficiaryUsage = [],
  monthlyFrequency = 2,
  smsGatewayEnabled = false,
  smsProviderName = 'স্থানীয় SMS গেটওয়ে',
  staffEmail,
  staffUid,
  actorRole = 'admin',
  restrictedWard,
  theme = 'dark',
  onRefreshInventory,
}) => {
  const isDark = theme === 'dark';
  const isOnline = useOnlineStatus();
  const { bi } = useLanguage();
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [queueDrawerOpen, setQueueDrawerOpen] = useState(false);
  const [queueTab, setQueueTab] = useState<'pending' | 'history'>('pending');

  const {
    queuedScans,
    syncHistory,
    syncing,
    enqueueOfflineScan,
    removeQueuedScan,
    clearSyncHistory,
    syncQueuedScans,
    retryFailedScans,
    retrySingleScan,
  } = useOfflineScanQueue({
    isOnline,
    products,
    schedules,
    distributions,
    beneficiaryLimits,
    beneficiaryUsage,
    monthlyFrequency,
    smsGatewayEnabled,
    smsProviderName,
    staffEmail,
    actorRole,
    onRefreshInventory,
    onSyncSummary: (msg) => {
      setSyncNotice(msg);
      onRefreshInventory?.();
      setTimeout(() => setSyncNotice(null), 6000);
    },
  });

  const failedQueueCount = queuedScans.filter((q) => q.queueStatus === 'failed').length;

  const CAMERA_AUTOSTART_KEY = 'tcb_qr_camera_autostart';
  const CAMERA_DEVICE_KEY = 'tcb_qr_preferred_camera_id';

  const unlockedSchedules = useMemo(
    () => schedules.filter((s) => !s.isLocked && s.status !== 'cancelled'),
    [schedules]
  );
  const [selectedScheduleId, setSelectedScheduleId] = useState<string>(
    unlockedSchedules[0]?.id || schedules[0]?.id || ''
  );
  const [manualInput, setManualInput] = useState('');
  const [searchCommitted, setSearchCommitted] = useState(false);
  const [quickConfirmingNid, setQuickConfirmingNid] = useState<string | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraPermState, setCameraPermState] = useState<
    'granted' | 'prompt' | 'denied' | 'unsupported' | 'unknown'
  >('unknown');
  const [autoStartCamera, setAutoStartCamera] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(CAMERA_AUTOSTART_KEY);
      return saved === null ? true : saved === '1';
    } catch {
      return true;
    }
  });
  const [availableCameras, setAvailableCameras] = useState<CameraDevice[]>([]);
  const [activeCameraId, setActiveCameraId] = useState<string>(() => {
    try {
      return localStorage.getItem(CAMERA_DEVICE_KEY) || '';
    } catch {
      return '';
    }
  });
  const [isProcessing, setIsProcessing] = useState(false);
  const [scanOutcome, setScanOutcome] = useState<ScanOutcome | null>(null);
  const [collectorMode, setCollectorMode] = useState<'beneficiary' | 'nominee'>('beneficiary');
  const [attendanceChecked, setAttendanceChecked] = useState(true);

  const scannerRef = useRef<Html5Qrcode | null>(null);
  const isStartingRef = useRef(false);
  const manuallyStoppedRef = useRef(false);
  const autoAttemptedScheduleRef = useRef<string>('');
  const qrFileInputRef = useRef<HTMLInputElement | null>(null);
  const searchResultsRef = useRef<HTMLDivElement | null>(null);
  const scannerContainerId = 'qr-reader-viewport';
  const fileScannerContainerId = 'qr-file-reader-hidden';

  useEffect(() => {
    if (!selectedScheduleId && schedules.length > 0) {
      setSelectedScheduleId(unlockedSchedules[0]?.id || schedules[0].id);
    }
  }, [schedules, unlockedSchedules, selectedScheduleId]);

  const stopCamera = useCallback(async (userInitiated = false) => {
    if (userInitiated) {
      manuallyStoppedRef.current = true;
    }
    const inst = scannerRef.current;
    scannerRef.current = null;
    if (inst) {
      try {
        if (inst.isScanning) {
          await inst.stop();
        }
      } catch {
        // ignore stop errors when already stopped
      }
      try {
        inst.clear();
      } catch {
        // ignore clear errors
      }
    }
    setIsScanning(false);
    setCameraStarting(false);
    isStartingRef.current = false;
  }, []);

  useEffect(() => {
    return () => {
      void stopCamera(false);
    };
  }, [stopCamera]);

  // Observe browser camera permission state so once allowed, camera connects seamlessly
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraPermState('unsupported');
      return;
    }
    let permStatus: PermissionStatus | null = null;
    let active = true;
    if (navigator.permissions && typeof navigator.permissions.query === 'function') {
      navigator.permissions
        .query({ name: 'camera' as PermissionName })
        .then((status) => {
          if (!active) return;
          permStatus = status;
          setCameraPermState(status.state);
          status.onchange = () => {
            if (!active) return;
            setCameraPermState(status.state);
            if (status.state === 'granted') {
              setCameraError(null);
            }
          };
        })
        .catch(() => {
          if (active) setCameraPermState('unknown');
        });
    }
    return () => {
      active = false;
      if (permStatus) permStatus.onchange = null;
    };
  }, []);

  const toggleAutoStartCamera = () => {
    setAutoStartCamera((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(CAMERA_AUTOSTART_KEY, next ? '1' : '0');
      } catch {
        // ignore storage quota
      }
      if (next) {
        manuallyStoppedRef.current = false;
        autoAttemptedScheduleRef.current = '';
      }
      return next;
    });
  };

  const selectedSchedule = schedules.find((s) => s.id === selectedScheduleId) || null;
  const scheduleReadyForScan = Boolean(
    selectedSchedule && !selectedSchedule.isLocked && selectedSchedule.status !== 'cancelled'
  );

  // Merge live beneficiaries with offline cache fallback for seamless instant search
  const searchableBeneficiaries = useMemo(() => {
    const map = new Map<string, Beneficiary>();
    if (!isOnline) {
      const cached = readOfflineVerificationData();
      cached.beneficiaries.forEach((b) => map.set(b.nidNumber, b));
    }
    beneficiaries.forEach((b) => map.set(b.nidNumber, b));
    const list = Array.from(map.values());
    if (restrictedWard && restrictedWard.trim()) {
      const wl = restrictedWard.trim();
      return list.sort((a, b) => {
        const am = (a.ward || '').trim() === wl ? 0 : 1;
        const bm = (b.ward || '').trim() === wl ? 0 : 1;
        return am - bm;
      });
    }
    return list;
  }, [beneficiaries, isOnline, restrictedWard]);

  const liveSearchMatches = useMemo(() => {
    const trimmed = manualInput.trim();
    if (!trimmed) return [];
    // If raw input looks like an opaque QR payload, try matching qrToken directly first
    const parsedQr = parseScannedQrInput(trimmed);
    if (parsedQr?.tok) {
      const tokMatch = searchableBeneficiaries.filter((b) => b.qrToken === parsedQr.tok);
      if (tokMatch.length > 0) return tokMatch;
    }
    return matchAndRankBeneficiaries(searchableBeneficiaries, trimmed);
  }, [searchableBeneficiaries, manualInput]);

  const collectedNidSet = useMemo(() => {
    if (!selectedSchedule) return new Set<string>();
    const s = new Set<string>();
    distributions.forEach((d) => {
      if (d.scheduleId === selectedSchedule.id) s.add(d.nidNumber);
    });
    return s;
  }, [distributions, selectedSchedule]);

  const queuedNidSet = useMemo(() => {
    if (!selectedSchedule) return new Set<string>();
    const s = new Set<string>();
    queuedScans.forEach((q) => {
      if (q.scheduleId === selectedSchedule.id) s.add(q.nidNumber);
    });
    return s;
  }, [queuedScans, selectedSchedule]);

  const evaluateScannedValue = async (rawText: string) => {
    setCollectorMode('beneficiary');
    const parsed = parseScannedQrInput(rawText);
    if (!parsed) {
      trackFailedQrVerificationBurst({
        staffEmail,
        actorRole,
        ward: restrictedWard,
      });
      if (rawText.trim().length >= 12 && !/^\d+$/.test(rawText.trim())) {
        void createFraudAlert({
          type: 'invalid_qr_code',
          severity: 'low',
          title: 'অবৈধ ফরম্যাটের QR কোড স্ক্যান চেষ্টা',
          description: `${staffEmail} কর্তৃক একটি অপরিচিত/বিকৃত QR ইনপুট স্ক্যান করা হয়েছে। মানবিক পর্যালোচনা করুন।`,
          ward: restrictedWard,
          source: 'auto_qr',
          reportedByEmail: staffEmail,
          reportedByRole: actorRole,
          fingerprint: `inv_qr_${staffEmail}_${new Date().toISOString().slice(0, 13)}`,
        });
      }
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

    let beneficiary: Beneficiary | null = null;
    if (parsed.tok && !parsed.nid) {
      // v2 opaque revocable token-only QR lookup (no NID inside QR code)
      beneficiary = beneficiaries.find((b) => b.qrToken === parsed.tok) || null;
      if (!beneficiary && isOnline) {
        try {
          const snap = await getDocs(
            query(collection(db, 'beneficiaries'), where('qrToken', '==', parsed.tok), limit(1))
          );
          if (!snap.empty) {
            const d = snap.docs[0];
            beneficiary = { id: d.id, ...(d.data() as Omit<Beneficiary, 'id'>) };
          }
        } catch (err) {
          handleFirestoreError(err, OperationType.LIST, 'beneficiaries');
        }
      }
      if (!beneficiary) {
        const cached = readOfflineVerificationData();
        beneficiary = cached.beneficiaries.find((b) => b.qrToken === parsed.tok) || null;
      }
      if (!beneficiary) {
        trackFailedQrVerificationBurst({ staffEmail, actorRole, ward: restrictedWard });
        void createFraudAlert({
          type: 'invalid_qr_code',
          severity: 'medium',
          title: 'বাতিলকৃত (Revoked) বা অকার্যকর QR টোকেন স্ক্যান',
          description: `${staffEmail} কর্তৃক একটি বাতিল/অকার্যকর QR টোকেন স্ক্যান করা হয়েছে (সময়সূচি: ${selectedSchedule.title})।`,
          scheduleId: selectedSchedule.id,
          ward: restrictedWard || selectedSchedule.ward,
          source: 'auto_qr',
          reportedByEmail: staffEmail,
          reportedByRole: actorRole,
          fingerprint: `rev_tok_${parsed.tok.slice(0, 16)}_${selectedSchedule.distributionDate}`,
        });
        setScanOutcome({
          kind: 'error',
          title: 'বাতিলকৃত (Revoked) বা অবৈধ QR টোকেন',
          message:
            'এই QR টোকেনটি কোনো সক্রিয় কার্ডের সাথে মেলেনি। কার্ডটি পুনরায় ইস্যু করা হয়ে থাকতে পারে — নতুন কার্ড স্ক্যান করুন।',
        });
        return;
      }
    } else if (parsed.nid) {
      beneficiary = beneficiaries.find((b) => b.nidNumber === parsed.nid) || null;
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
    }

    if (!beneficiary) {
      trackFailedQrVerificationBurst({ staffEmail, actorRole, ward: restrictedWard });
      setScanOutcome({
        kind: 'error',
        title: 'গ্রাহক পাওয়া যায়নি',
        message: parsed.nid
          ? `NID নম্বর (${parsed.nid}) সিস্টেমে নিবন্ধিত নয়।`
          : 'প্রদত্ত QR টোকেনটি সিস্টেমে পাওয়া যায়নি।',
      });
      return;
    }

    if (parsed.tok && parsed.tok !== beneficiary.qrToken) {
      trackFailedQrVerificationBurst({ staffEmail, actorRole, ward: restrictedWard || beneficiary.ward });
      void createFraudAlert({
        type: 'invalid_qr_code',
        severity: 'high',
        title: 'পুরাতন বা অমিল সিকিউরিটি টোকেনযুক্ত QR স্ক্যান',
        description: `${beneficiary.name} (${beneficiary.cardNumber})-এর নামে একটি অমিল/বাতিল QR টোকেন ব্যবহারের চেষ্টা করা হয়েছে।`,
        targetNid: beneficiary.nidNumber,
        targetCardNumber: beneficiary.cardNumber,
        targetName: beneficiary.name,
        targetOwnerEmail: beneficiary.ownerEmail,
        scheduleId: selectedSchedule.id,
        ward: beneficiary.ward || restrictedWard,
        source: 'auto_qr',
        reportedByEmail: staffEmail,
        reportedByRole: actorRole,
        fingerprint: `mismatch_qr_${beneficiary.nidNumber}_${selectedSchedule.distributionDate}`,
      });
      setScanOutcome({
        kind: 'error',
        title: 'ভুয়া বা বাতিলকৃত (Revoked) QR কোড',
        message: 'এই QR কোডের সিকিউরিটি টোকেন মূল কার্ডের সাথে মেলেনি বা বাতিল করা হয়েছে।',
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
      void createFraudAlert({
        type: 'suspended_user_access',
        severity: 'high',
        title: `স্থগিত কার্ড দিয়ে পণ্য গ্রহণের চেষ্টা (${beneficiary.cardNumber})`,
        description: `${beneficiary.name} (${maskNid(beneficiary.nidNumber)})-এর স্থগিতকৃত অ্যাকাউন্ট ${selectedSchedule.title} সময়সূচিতে স্ক্যান করা হয়েছে।`,
        targetNid: beneficiary.nidNumber,
        targetCardNumber: beneficiary.cardNumber,
        targetName: beneficiary.name,
        targetOwnerEmail: beneficiary.ownerEmail,
        scheduleId: selectedSchedule.id,
        ward: beneficiary.ward || restrictedWard,
        source: 'auto_qr',
        reportedByEmail: staffEmail,
        reportedByRole: actorRole,
        fingerprint: `susp_scan_${selectedSchedule.id}_${beneficiary.nidNumber}`,
      });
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
      void createFraudAlert({
        type: 'unauthorized_area_access',
        severity: 'medium',
        title: `ভিন্ন এলাকার কার্ড স্ক্যান (${beneficiary.ward} → ${restrictedWard})`,
        description: `${beneficiary.name} (${beneficiary.cardNumber}) "${beneficiary.ward}" এলাকার নিবন্ধিত হলেও "${restrictedWard}" এলাকা থেকে স্ক্যানের চেষ্টা হয়েছে।`,
        targetNid: beneficiary.nidNumber,
        targetCardNumber: beneficiary.cardNumber,
        targetName: beneficiary.name,
        targetOwnerEmail: beneficiary.ownerEmail,
        scheduleId: selectedSchedule.id,
        ward: restrictedWard,
        source: 'auto_qr',
        reportedByEmail: staffEmail,
        reportedByRole: actorRole,
        fingerprint: `xward_${selectedSchedule.id}_${beneficiary.nidNumber}_${restrictedWard}`,
      });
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
      void createFraudAlert({
        type: 'duplicate_qr_scan',
        severity: 'medium',
        title: `ডুপ্লিকেট QR স্ক্যান চেষ্টা (${beneficiary.cardNumber})`,
        description: `${beneficiary.name} ${selectedSchedule.distributionDate} তারিখে ইতিমধ্যেই পণ্য গ্রহণ করেছেন, তবুও পুনরায় স্ক্যান করা হয়েছে।`,
        targetNid: beneficiary.nidNumber,
        targetCardNumber: beneficiary.cardNumber,
        targetName: beneficiary.name,
        targetOwnerEmail: beneficiary.ownerEmail,
        scheduleId: selectedSchedule.id,
        ward: beneficiary.ward || restrictedWard,
        source: 'auto_qr',
        reportedByEmail: staffEmail,
        reportedByRole: actorRole,
        fingerprint: `dup_${selectedSchedule.id}_${beneficiary.nidNumber}_${selectedSchedule.distributionDate}`,
      });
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
          void createFraudAlert({
            type: 'duplicate_qr_scan',
            severity: 'medium',
            title: `ডুপ্লিকেট QR স্ক্যান চেষ্টা (${beneficiary.cardNumber})`,
            description: `${beneficiary.name} ${selectedSchedule.distributionDate} তারিখে ইতিমধ্যেই পণ্য গ্রহণ করেছেন (সার্ভার যাচাইয়ে ব্লকড)।`,
            targetNid: beneficiary.nidNumber,
            targetCardNumber: beneficiary.cardNumber,
            targetName: beneficiary.name,
            targetOwnerEmail: beneficiary.ownerEmail,
            scheduleId: selectedSchedule.id,
            ward: beneficiary.ward || restrictedWard,
            source: 'auto_qr',
            reportedByEmail: staffEmail,
            reportedByRole: actorRole,
            fingerprint: `dup_${selectedSchedule.id}_${beneficiary.nidNumber}_${selectedSchedule.distributionDate}`,
          });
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

  const formatCameraFailureMessage = (err: unknown): string => {
    const rawName =
      typeof err === 'object' && err !== null && 'name' in err
        ? String((err as { name?: unknown }).name || '')
        : '';
    const rawMsg = err instanceof Error ? err.message : String(err || '');
    const combined = `${rawName} ${rawMsg}`.toLowerCase();

    if (typeof window !== 'undefined' && !window.isSecureContext) {
      return 'নিরাপদ HTTPS সংযোগ ছাড়া লাইভ ক্যামেরা চালু হয় না। HTTPS দিয়ে খুলুন অথবা নিচের "ছবি থেকে QR" বা সার্চ অপশন ব্যবহার করুন।';
    }
    if (
      combined.includes('notallowederror') ||
      combined.includes('permission denied') ||
      combined.includes('permission dismissed')
    ) {
      return 'ক্যামেরার অনুমতি বন্ধ আছে। ব্রাউজারের অ্যাড্রেস বারের লক/ক্যামেরা আইকনে ক্লিক করে "Allow" (অনুমতি দিন) নির্বাচন করে একবার রিলোড বা "পুনরায় চালু" চাপুন — একবার অনুমতি দিলে পরে স্বয়ংক্রিয়ভাবে চালু হবে। বিকল্প হিসেবে নিচের "ছবি তুলে QR" বাটনে ক্লিক করতে পারেন।';
    }
    if (
      combined.includes('notfounderror') ||
      combined.includes('devicesnotfound') ||
      combined.includes('no camera') ||
      combined.includes('requested device not found')
    ) {
      return 'এই ডিভাইসে কোনো সক্রিয় ক্যামেরা পাওয়া যায়নি। নিচের "ছবি তুলে/আপলোড করে QR স্ক্যান" অথবা সরাসরি নাম/আইডি/NID সার্চ করে ✔ টিক দিয়ে উপস্থিতি কনফার্ম করুন।';
    }
    if (
      combined.includes('notreadableerror') ||
      combined.includes('trackstarterror') ||
      combined.includes('could not start video source')
    ) {
      return 'ক্যামেরাটি অন্য কোনো অ্যাপ বা ট্যাবে ব্যবহৃত হচ্ছে। অন্য অ্যাপ বন্ধ করে "পুনরায় চালু" চাপুন।';
    }
    if (combined.includes('securityerror') || combined.includes('permissions policy')) {
      return 'এই ফ্রেম/ব্রাউজার থেকে লাইভ ক্যামেরা সীমাবদ্ধ করা আছে। অ্যাপটি সরাসরি নতুন ট্যাবে/PWA হিসেবে খুলুন অথবা নিচের "ছবি তুলে QR স্ক্যান" ও সার্চ অপশন ব্যবহার করুন।';
    }
    return 'ক্যামেরা চালু করা যায়নি। "পুনরায় চালু" চাপুন অথবা নিচের "ছবি তুলে QR স্ক্যান" / সার্চ বক্স থেকে ✔ টিক দিয়ে উপস্থিতি সম্পন্ন করুন।';
  };

  const startCamera = useCallback(
    async (preferredDeviceId?: string, isAutoStart = false) => {
      if (isStartingRef.current) return;
      if (!isAutoStart) {
        manuallyStoppedRef.current = false;
      }
      setCameraError(null);
      if (!isAutoStart) {
        setScanOutcome(null);
      }

      if (typeof window !== 'undefined' && !window.isSecureContext) {
        setCameraError(formatCameraFailureMessage(new Error('insecure')));
        return;
      }
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setCameraPermState('unsupported');
        setCameraError(formatCameraFailureMessage(new Error('notfounderror')));
        return;
      }

      isStartingRef.current = true;
      setCameraStarting(true);

      // Ensure any previous instance is fully stopped before starting a new stream
      if (scannerRef.current) {
        try {
          if (scannerRef.current.isScanning) {
            await scannerRef.current.stop();
          }
          scannerRef.current.clear();
        } catch {
          // ignore
        }
        scannerRef.current = null;
      }

      // Wait one paint frame so #qr-reader-viewport is visible with real width/height
      await new Promise<void>((resolve) => {
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(() => resolve());
        } else {
          setTimeout(resolve, 40);
        }
      });

      const containerEl = document.getElementById(scannerContainerId);
      if (!containerEl) {
        isStartingRef.current = false;
        setCameraStarting(false);
        return;
      }
      containerEl.replaceChildren();

      // 1. Pre-warm camera permission once & enumerate all available cameras
      let devices: CameraDevice[] = [];
      let lastError: unknown = null;
      try {
        const probeStream = await navigator.mediaDevices.getUserMedia({
          video: preferredDeviceId
            ? { deviceId: { ideal: preferredDeviceId } }
            : { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        probeStream.getTracks().forEach((track) => track.stop());
        setCameraPermState('granted');
      } catch (probeErr) {
        lastError = probeErr;
        // Fallback probe with unrestricted video: true (handles desktop webcams / strict drivers)
        try {
          const anyStream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: false,
          });
          anyStream.getTracks().forEach((track) => track.stop());
          setCameraPermState('granted');
          lastError = null;
        } catch (anyErr) {
          lastError = anyErr;
          const errStr = String(
            (anyErr as { name?: string })?.name || (anyErr as Error)?.message || ''
          ).toLowerCase();
          if (errStr.includes('notallowed') || errStr.includes('permission')) {
            setCameraPermState('denied');
          }
          setIsScanning(false);
          setCameraStarting(false);
          isStartingRef.current = false;
          setCameraError(formatCameraFailureMessage(anyErr));
          return;
        }
      }

      try {
        devices = await Html5Qrcode.getCameras();
        if (devices.length > 0) {
          setAvailableCameras(devices);
        }
      } catch {
        // Continue with facingMode constraints if enumeration fails
      }

      // Pick rear/back/environment camera by default on phones
      const rearDevice = devices.find((d) =>
        /(back|rear|environment|বিশ্ব|পেছন|main|wide)/i.test(d.label || '')
      );
      const savedOrPreferred =
        preferredDeviceId && devices.some((d) => d.id === preferredDeviceId)
          ? preferredDeviceId
          : activeCameraId && devices.some((d) => d.id === activeCameraId)
            ? activeCameraId
            : '';

      const attempts: Array<string | MediaTrackConstraints> = [];
      const pushUniqueId = (id?: string) => {
        if (id && !attempts.includes(id)) attempts.push(id);
      };
      if (preferredDeviceId) {
        pushUniqueId(preferredDeviceId);
      } else {
        pushUniqueId(savedOrPreferred);
        pushUniqueId(rearDevice?.id);
      }
      attempts.push({ facingMode: { ideal: 'environment' } });
      attempts.push({ facingMode: 'environment' });
      attempts.push({ facingMode: 'user' });
      devices.forEach((d) => pushUniqueId(d.id));

      const qrConfig = {
        fps: 10,
        aspectRatio: 1.333,
        qrbox: (viewfinderWidth: number, viewfinderHeight: number) => {
          const edge = Math.min(viewfinderWidth, viewfinderHeight);
          const size = Math.max(150, Math.min(250, Math.floor(edge * 0.72)));
          return { width: size, height: size };
        },
      };

      const onDecoded = async (decodedText: string) => {
        await stopCamera(false);
        await evaluateScannedValue(decodedText);
      };

      let started = false;
      for (const target of attempts) {
        const html5QrCode = new Html5Qrcode(scannerContainerId, { verbose: false });
        scannerRef.current = html5QrCode;
        try {
          await html5QrCode.start(target, qrConfig, onDecoded, () => {});
          started = true;
          if (typeof target === 'string') {
            setActiveCameraId(target);
            try {
              localStorage.setItem(CAMERA_DEVICE_KEY, target);
            } catch {
              // ignore
            }
          }
          break;
        } catch (err) {
          lastError = err;
          try {
            if (html5QrCode.isScanning) await html5QrCode.stop();
          } catch {
            // ignore
          }
          try {
            html5QrCode.clear();
          } catch {
            // ignore
          }
          scannerRef.current = null;
        }
      }

      isStartingRef.current = false;
      setCameraStarting(false);
      if (started) {
        setIsScanning(true);
        setCameraError(null);
      } else {
        setIsScanning(false);
        setCameraError(formatCameraFailureMessage(lastError));
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeCameraId, stopCamera]
  );

  // Auto-request & auto-open camera seamlessly when opening scanner on an unlocked schedule
  useEffect(() => {
    if (!scheduleReadyForScan || !selectedSchedule) {
      if (isScanning) {
        void stopCamera(false);
      }
      return;
    }
    if (
      !autoStartCamera ||
      manuallyStoppedRef.current ||
      cameraPermState === 'denied' ||
      cameraPermState === 'unsupported' ||
      isScanning ||
      isStartingRef.current ||
      scanOutcome !== null
    ) {
      return;
    }
    if (autoAttemptedScheduleRef.current === selectedSchedule.id) {
      return;
    }
    autoAttemptedScheduleRef.current = selectedSchedule.id;
    const timer = setTimeout(() => {
      void startCamera(undefined, true);
    }, 180);
    return () => clearTimeout(timer);
  }, [
    scheduleReadyForScan,
    selectedSchedule,
    autoStartCamera,
    cameraPermState,
    isScanning,
    scanOutcome,
    startCamera,
    stopCamera,
  ]);

  const handleSwitchCamera = async () => {
    if (availableCameras.length < 2) return;
    const idx = availableCameras.findIndex((c) => c.id === activeCameraId);
    const nextCam = availableCameras[(idx + 1) % availableCameras.length];
    if (nextCam) {
      await stopCamera(false);
      await startCamera(nextCam.id, false);
    }
  };

  // Native photo / camera-capture fallback using Html5Qrcode.scanFile (works even if WebRTC stream is blocked)
  const handleQrImageFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!scheduleReadyForScan) {
      setCameraError('অনুগ্রহ করে প্রথমে একটি আনলক করা সক্রিয় বিতরণ দিবস নির্বাচন করুন।');
      return;
    }
    setCameraError(null);
    setIsProcessing(true);
    try {
      const fileScanner = new Html5Qrcode(fileScannerContainerId, { verbose: false });
      try {
        const decodedText = await fileScanner.scanFile(file, false);
        await stopCamera(false);
        await evaluateScannedValue(decodedText);
      } finally {
        try {
          fileScanner.clear();
        } catch {
          // ignore
        }
      }
    } catch {
      setCameraError(
        'ছবিতে স্পষ্ট QR কোড শনাক্ত করা যায়নি। QR কোডের কাছ থেকে পরিষ্কার ছবি তুলুন অথবা নিচের সার্চ বক্সে নাম/আইডি/NID লিখে উপস্থিতি দিন।'
      );
    } finally {
      setIsProcessing(false);
    }
  };

  const handleManualLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = manualInput.trim();
    if (!raw) return;
    setSearchCommitted(true);
    setIsProcessing(true);
    try {
      const parsed = parseScannedQrInput(raw);
      // Exact QR token or full 10-17 digit NID -> evaluate directly
      if (parsed?.tok || (parsed?.nid && liveSearchMatches.length <= 1)) {
        await evaluateScannedValue(raw);
        return;
      }
      if (liveSearchMatches.length === 1) {
        await evaluateScannedValue(liveSearchMatches[0].nidNumber);
        return;
      }
      if (liveSearchMatches.length > 1) {
        // Check exact match by card number, NID, or phone
        const norm = normalizeDigits(raw).toLowerCase();
        const digits = normalizeDigits(raw).replace(/\D/g, '');
        const exact = liveSearchMatches.find(
          (b) =>
            b.cardNumber.toLowerCase() === norm ||
            (digits && (b.nidNumber === digits || b.phone === digits))
        );
        if (exact) {
          await evaluateScannedValue(exact.nidNumber);
        }
        searchResultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        return;
      }
      // Fallback to remote Firestore lookup if user typed a full NID not in local cache
      await evaluateScannedValue(raw);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleSelectSearchBeneficiary = async (b: Beneficiary) => {
    setSearchCommitted(true);
    setIsProcessing(true);
    try {
      await evaluateScannedValue(b.nidNumber);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleQuickTickAttendance = async (b: Beneficiary) => {
    if (!selectedSchedule || quickConfirmingNid || isProcessing) return;
    if (selectedSchedule.status === 'cancelled' || selectedSchedule.isLocked) {
      await evaluateScannedValue(b.nidNumber);
      return;
    }
    // Check basic eligibility & cross-ward/suspension using the exact same rules
    if (
      b.status !== 'approved' ||
      b.isSuspended ||
      (restrictedWard &&
        b.ward &&
        b.ward.trim() !== '' &&
        b.ward.trim() !== restrictedWard.trim()) ||
      collectedNidSet.has(b.nidNumber) ||
      queuedNidSet.has(b.nidNumber)
    ) {
      await evaluateScannedValue(b.nidNumber);
      return;
    }
    setCollectorMode('beneficiary');
    setAttendanceChecked(true);
    setQuickConfirmingNid(b.nidNumber);
    try {
      await confirmDelivery(b, selectedSchedule);
    } finally {
      setQuickConfirmingNid(null);
    }
  };

  const confirmDelivery = async (
    beneficiary: Beneficiary,
    schedule: DistributionSchedule
  ) => {
    if (schedule.status === 'cancelled') {
      setScanOutcome({
        kind: 'error',
        title: 'বিতরণ সময়সূচি বাতিল!',
        message: schedule.cancellationReason
          ? `এই বিতরণটি বাতিল করা হয়েছে (কারণ: ${schedule.cancellationReason})। নতুন বিতরণ অনুমোদিত নয়।`
          : 'এই বিতরণ সময়সূচিটি বাতিল করা হয়েছে। এখানে কোনো পণ্য বিতরণ করা যাবে না।',
      });
      return;
    }

    if (schedule.isLocked) {
      setScanOutcome({
        kind: 'error',
        title: 'সময়সূচি লক করা আছে',
        message: 'লক করা সময়সূচিতে বিতরণ নিশ্চিত করা যাবে না।',
      });
      return;
    }

    setIsProcessing(true);
    const recordId = `${schedule.id}_${beneficiary.nidNumber}`;
    const monthKey = getCurrentMonthKey(schedule.distributionDate);
    const limitCfg = beneficiaryLimits.find((c) => c.nidNumber === beneficiary.nidNumber) || null;
    const localElig = evaluateBeneficiaryEligibility({
      nidNumber: beneficiary.nidNumber,
      products,
      schedules,
      distributions,
      limitConfig: limitCfg,
      usageRecords: beneficiaryUsage,
      targetSchedule: schedule,
      monthKey,
      monthlyFrequency,
    });

    if (!localElig.allEligible) {
      setScanOutcome({
        kind: 'error',
        title: 'মাসিক / বিতরণ সীমা অতিক্রম!',
        message: localElig.blockingReasons.join(' | '),
      });
      setIsProcessing(false);
      return;
    }

    const hasNominee = Boolean(beneficiary.nomineeName || beneficiary.nomineeNid);
    const chosenMode: 'beneficiary' | 'nominee' =
      collectorMode === 'nominee' && hasNominee ? 'nominee' : 'beneficiary';
    const collectorName =
      chosenMode === 'nominee' ? beneficiary.nomineeName || 'মনোনীত প্রতিনিধি' : beneficiary.name;
    const collectorNid =
      chosenMode === 'nominee' ? beneficiary.nomineeNid || '' : beneficiary.nidNumber;

    // Offline Path: enqueue locally with unique idempotencyKey — NEVER finalize distribution offline
    if (!isOnline) {
      const idempotencyKey = generateIdempotencyKey(recordId);
      const queued = enqueueOfflineScan({
        recordId,
        idempotencyKey,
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
        ward: beneficiary.ward || schedule.ward || restrictedWard,
        collectedBy: chosenMode,
        collectorName,
        collectorNid,
        ownerUid: beneficiary.ownerUid,
        ownerEmail: beneficiary.ownerEmail,
        confirmedByUid: staffUid,
        confirmedByEmail: staffEmail,
        queuedAtIso: new Date().toISOString(),
        queueStatus: 'pending',
        retryCount: 0,
      });

      setScanOutcome({
        kind: 'confirmed',
        beneficiary,
        schedule,
        offlineQueued: true,
        idempotencyKey,
        message: queued
          ? 'অফলাইন পেন্ডিং কিউতে সংরক্ষিত হয়েছে — এটি এখনো চূড়ান্ত বা Verified Distribution নয়। ইন্টারনেট চালু হলে সার্ভার পুনরায় যোগ্যতা, সময়সূচি লক/বাতিল, ডুপ্লিকেট ও স্টক যাচাই করে তবেই চূড়ান্ত করবে।'
          : 'এই কার্ডটি ইতিমধ্যেই অফলাইন পেন্ডিং কিউতে রয়েছে (ডুপ্লিকেট জমা প্রতিরোধকৃত)।',
      });
      setManualInput('');
      setIsProcessing(false);
      return;
    }

    // Online Path: Server-side eligibility verification (Feature 02 & 04)
    const clientReceived = computeBeneficiaryMonthlyReceived({
      nidNumber: beneficiary.nidNumber,
      monthKey,
      distributions,
      schedules,
      products,
      usageRecords: beneficiaryUsage,
    });
    const activeClientLimitOverride =
      limitCfg && (!limitCfg.monthKey || limitCfg.monthKey === monthKey)
        ? limitCfg.productLimits
        : undefined;

    const serverCheck = await verifyDistributionEligibilityOnServer({
      nidNumber: beneficiary.nidNumber,
      scheduleId: schedule.id,
      distributionDate: schedule.distributionDate,
      monthlyFrequency,
      clientLimitOverride: activeClientLimitOverride,
      clientMonthlyReceived: clientReceived,
    });

    if (serverCheck.source === 'firestore_server' && !serverCheck.eligible) {
      setScanOutcome({
        kind: 'error',
        title:
          serverCheck.blockedCode === 'SCHEDULE_CANCELLED'
            ? 'বাতিলকৃত সময়সূচি (সার্ভার ব্লক)'
            : serverCheck.blockedCode === 'OUT_OF_STOCK'
              ? 'অপর্যাপ্ত স্টক (সার্ভার ব্লক)'
              : serverCheck.blockedCode === 'DUPLICATE_DISTRIBUTION'
                ? 'ডুপ্লিকেট বিতরণ প্রতিরোধ!'
                : 'বিতরণ সীমা / যোগ্যতা ব্লক (সার্ভার যাচাই)',
        message:
          serverCheck.blockingReasons.join(' | ') ||
          'সার্ভার যাচাইয়ে এই বিতরণটি অনুমোদিত নয়।',
      });
      setIsProcessing(false);
      return;
    }

    const distRef = doc(db, 'distributions', recordId);
    const stockRefId = generateStockRefId('DST');
    const stockDeductions: Array<{
      productId: string;
      productName: string;
      unit: string;
      qty: number;
      balanceAfter: number;
      minAlert: number;
    }> = [];
    const deliveredItems: DeliveredItemEntry[] = [];
    const usageDeltas: Record<string, number> = {};

    const executeAtomicTx = async (legacyCoreOnly: boolean) => {
      stockDeductions.length = 0;
      deliveredItems.length = 0;
      Object.keys(usageDeltas).forEach((k) => delete usageDeltas[k]);
      let alreadyCollectedRecord: DistributionRecord | null = null;

      await runTransaction(db, async (tx) => {
        const schRef = doc(db, 'schedules', schedule.id);
        const [schSnap, existingSnap] = await Promise.all([
          tx.get(schRef),
          tx.get(distRef),
        ]);

        if (schSnap.exists()) {
          const liveSch = schSnap.data() as Partial<DistributionSchedule>;
          if (liveSch.status === 'cancelled') {
            throw new Error(`SCHEDULE_CANCELLED:${liveSch.cancellationReason || ''}`);
          }
          if (liveSch.isLocked === true) {
            throw new Error('SCHEDULE_LOCKED');
          }
        }

        if (existingSnap.exists()) {
          alreadyCollectedRecord = {
            id: existingSnap.id,
            ...(existingSnap.data() as Omit<DistributionRecord, 'id'>),
          };
          return;
        }

        const schHasActiveReservation =
          Boolean(schedule.reservedStock?.length) && !schedule.reservationReleased;

        // Read all scheduled products before performing any transaction writes
        const prodUpdates: Array<{
          id: string;
          name: string;
          unit: string;
          nextStock: number;
          nextDist: number;
          nextReserved?: number;
          deduct: number;
          minAlert: number;
        }> = [];

        for (const schItem of schedule.items) {
          const pRef = doc(db, 'products', schItem.productId);
          const pSnap = await tx.get(pRef);
          const pData = pSnap.exists() ? (pSnap.data() as Partial<Product>) : {};
          const rawDeduct =
            typeof schItem.quantity === 'number' && schItem.quantity > 0
              ? schItem.quantity
              : typeof pData.unitPerBeneficiary === 'number' && pData.unitPerBeneficiary > 0
                ? pData.unitPerBeneficiary
                : 1;
          const deduct = Math.round(rawDeduct * 100) / 100;

          deliveredItems.push({
            productId: schItem.productId,
            productName: pData.name || schItem.name,
            unit: pData.unit || schItem.unit,
            quantity: deduct,
            price: schItem.price,
          });
          usageDeltas[schItem.productId] =
            Math.round(((usageDeltas[schItem.productId] || 0) + deduct) * 100) / 100;

          if (pSnap.exists() && typeof pData.stockQuantity === 'number') {
            // Strict non-negative stock invariant: NEVER allow stock < deduct
            if (pData.stockQuantity < deduct) {
              throw new Error(
                `OUT_OF_STOCK:${pData.name || schItem.name}:${pData.stockQuantity}:${deduct}:${pData.unit || schItem.unit}`
              );
            }
            const nextStock = Math.round((pData.stockQuantity - deduct) * 100) / 100;
            const nextDist =
              Math.round(
                ((typeof pData.distributedQuantity === 'number' ? pData.distributedQuantity : 0) +
                  deduct) *
                  100
              ) / 100;
            const curReserved =
              typeof pData.reservedQuantity === 'number' ? pData.reservedQuantity : 0;
            const nextReserved =
              schHasActiveReservation && curReserved > 0
                ? Math.max(0, Math.round((curReserved - deduct) * 100) / 100)
                : undefined;
            prodUpdates.push({
              id: schItem.productId,
              name: pData.name || schItem.name,
              unit: pData.unit || schItem.unit,
              nextStock,
              nextDist,
              nextReserved,
              deduct,
              minAlert: typeof pData.minStockAlert === 'number' ? pData.minStockAlert : 20,
            });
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
        if (!legacyCoreOnly) {
          if (beneficiary.ward || schedule.ward) {
            distPayload.ward = beneficiary.ward || schedule.ward;
          }
          distPayload.deliveredItems = deliveredItems;
          distPayload.stockDeductedRef = stockRefId;
        }

        tx.set(distRef, distPayload);

        for (const pu of prodUpdates) {
          const pUpdate: Record<string, unknown> = {
            stockQuantity: pu.nextStock,
            distributedQuantity: pu.nextDist,
            updatedAt: serverTimestamp(),
          };
          if (!legacyCoreOnly && typeof pu.nextReserved === 'number') {
            pUpdate.reservedQuantity = pu.nextReserved;
          }
          tx.update(doc(db, 'products', pu.id), pUpdate);
          stockDeductions.push({
            productId: pu.id,
            productName: pu.name,
            unit: pu.unit,
            qty: -pu.deduct,
            balanceAfter: pu.nextStock,
            minAlert: pu.minAlert,
          });
        }
      });

      return alreadyCollectedRecord;
    };

    try {
      let alreadyCollectedRecord: DistributionRecord | null = null;
      try {
        alreadyCollectedRecord = await executeAtomicTx(false);
      } catch (txErr) {
        const code = (txErr as { code?: string })?.code || '';
        if (code === 'permission-denied') {
          // Retry with legacy core fields when external firestore.rules are not published yet
          alreadyCollectedRecord = await executeAtomicTx(true);
        } else {
          throw txErr;
        }
      }

      if (alreadyCollectedRecord) {
        setScanOutcome({
          kind: 'duplicate_blocked',
          beneficiary,
          schedule,
          existingRecord: alreadyCollectedRecord,
        });
        return;
      }

      // Record monthly usage ledger (Feature 02)
      await recordBeneficiaryUsageIncrement({
        nidNumber: beneficiary.nidNumber,
        monthKey,
        ownerUid: beneficiary.ownerUid,
        ownerEmail: beneficiary.ownerEmail,
        deltas: usageDeltas,
      });

      // Record stock deduction ledger entries with unique reference ID & low-stock alerts (Feature 01)
      for (const sd of stockDeductions) {
        await writeStockLogEntry({
          referenceId: stockRefId,
          type: 'distribution_deduct',
          productId: sd.productId,
          productName: sd.productName,
          quantity: sd.qty,
          balanceAfter: sd.balanceAfter,
          scheduleId: schedule.id,
          scheduleTitle: schedule.title,
          distributionRecordId: recordId,
          ward: beneficiary.ward || schedule.ward,
          note: `বিতরণ: ${beneficiary.name} (NID: ${beneficiary.nidNumber})`,
          createdBy: staffEmail,
        });
        if (sd.balanceAfter <= sd.minAlert) {
          void dispatchLowStockAlert({
            productName: sd.productName,
            remainingQty: sd.balanceAfter,
            unit: sd.unit,
            minAlert: sd.minAlert,
            actorEmail: staffEmail,
            ward: beneficiary.ward || schedule.ward,
          });
        }
      }

      onRefreshInventory?.();

      void recordAuditLog({
        category: 'distribution',
        action: 'উপস্থিতি ও পণ্য বিতরণ কনফার্ম',
        details: `রেফ: ${stockRefId} · ${beneficiary.name} (NID: ${beneficiary.nidNumber}) · ${schedule.title} (${schedule.distributionDate}) · ${formatCurrency(schedule.totalPrice)}${chosenMode === 'nominee' ? ` · প্রতিনিধি: ${collectorName}` : ''}`,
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
            ? `উপস্থিতি কনফার্ম, স্টক স্বয়ংক্রিয়ভাবে বিয়োগ (রেফ: ${stockRefId}), মাসিক কোটা আপডেট এবং গ্রাহকের কাছে নোটিফিকেশন পাঠানো হয়েছে।`
            : 'উপস্থিতি কনফার্ম, মাসিক কোটা আপডেট এবং গ্রাহকের কাছে নোটিফিকেশন পাঠানো হয়েছে।',
      });
      setManualInput('');
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('SCHEDULE_CANCELLED:')) {
        const reason = err.message.replace('SCHEDULE_CANCELLED:', '');
        setScanOutcome({
          kind: 'error',
          title: 'বিতরণ সময়সূচি বাতিল করা হয়েছে!',
          message: reason
            ? `কারণ: ${reason} — এই সময়সূচিতে আর বিতরণ করা যাবে না।`
            : 'এই বিতরণ সময়সূচি বাতিল করা হয়েছে।',
        });
        setIsProcessing(false);
        return;
      }
      if (err instanceof Error && err.message === 'SCHEDULE_LOCKED') {
        setScanOutcome({
          kind: 'error',
          title: 'সময়সূচি লক করা আছে',
          message: 'এই বিতরণ সময়সূচি লক করা হয়েছে।',
        });
        setIsProcessing(false);
        return;
      }
      if (err instanceof Error && err.message.startsWith('OUT_OF_STOCK:')) {
        const [, pName, avail, need, unit] = err.message.split(':');
        setScanOutcome({
          kind: 'error',
          title: 'গুদামে পণ্যের স্টক অপর্যাপ্ত!',
          message: `"${pName}" পণ্যের পর্যাপ্ত মজুত নেই (উপলব্ধ: ${avail || 0}, প্রয়োজন: ${need || 1} ${unit || ''})। স্টক কখনো ঋণাত্মক হতে পারে না — নতুন স্টক যোগ করে পুনরায় চেষ্টা করুন।`,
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
      {(!isOnline || queuedScans.length > 0 || syncHistory.length > 0 || syncNotice) && (
        <div className="space-y-2">
          <div
            className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-2.5 text-xs ${
              !isOnline
                ? 'border-amber-400/45 bg-amber-500/15 text-amber-100'
                : failedQueueCount > 0
                  ? 'border-rose-400/45 bg-rose-500/15 text-rose-100'
                  : queuedScans.length > 0
                    ? 'border-cyan-400/45 bg-cyan-500/15 text-cyan-100'
                    : 'border-emerald-400/35 bg-emerald-500/10 text-emerald-100'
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
                    ? bi(
                        `অফলাইন মোড চালু — সংরক্ষিত কিউতে ${queuedScans.length}টি অপেক্ষমাণ (সার্ভার যাচাই ছাড়া চূড়ান্ত নয়)`,
                        `Offline Mode — ${queuedScans.length} queued (NOT verified until online server sync)`
                      )
                    : failedQueueCount > 0
                      ? bi(
                          `${failedQueueCount}টি অফলাইন সিঙ্ক ব্যর্থ/স্থগিত (মোট অপেক্ষমাণ: ${queuedScans.length})`,
                          `${failedQueueCount} offline sync(s) failed/held (${queuedScans.length} total queued)`
                        )
                      : queuedScans.length > 0
                        ? bi(
                            `${queuedScans.length}টি অফলাইন স্ক্যান সার্ভার যাচাইয়ের অপেক্ষায়`,
                            `${queuedScans.length} offline scan(s) awaiting server verification`
                          )
                        : bi(
                            `অফলাইন সিঙ্ক ইতিহাস: ${syncHistory.length}টি রেকর্ড`,
                            `Offline Sync History: ${syncHistory.length} record(s)`
                          )}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {isOnline && failedQueueCount > 0 && (
                <button
                  type="button"
                  disabled={syncing}
                  onClick={() => void retryFailedScans()}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-400/50 bg-rose-500/25 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-rose-500/35 cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw className={`h-3 w-3 ${syncing ? 'animate-spin' : ''}`} />
                  <span>{bi('ব্যর্থগুলো পুনরায় সিঙ্ক', 'Retry Failed')}</span>
                </button>
              )}
              {isOnline && queuedScans.length > 0 && (
                <button
                  type="button"
                  disabled={syncing}
                  onClick={() => void syncQueuedScans()}
                  className="btn-3d-emerald inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-bold text-white cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
                  <span>{syncing ? bi('যাচাই হচ্ছে...', 'Verifying...') : bi('সার্ভারে সিঙ্ক করুন', 'Sync Now')}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setQueueDrawerOpen((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg border border-white/20 bg-black/25 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-black/40 cursor-pointer"
              >
                <History className="h-3.5 w-3.5" />
                <span>{bi('কিউ ও ইতিহাস', 'Queue & History')}</span>
                {queueDrawerOpen ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
              </button>
            </div>
          </div>

          {queueDrawerOpen && (
            <div className="glass-card-3d rounded-2xl border border-amber-400/30 p-4 space-y-3 text-xs">
              <div className="rounded-lg border border-amber-400/35 bg-amber-950/35 px-3 py-2 text-[11px] text-amber-100">
                {bi(
                  'সুরক্ষা নীতি: অফলাইন স্ক্যান কখনোই চূড়ান্ত বা Verified Distribution নয়। অনলাইনে এসে সার্ভার পুনরায় যোগ্যতা, সময়সূচি লক/বাতিল, ডুপ্লিকেট ও স্টক যাচাই করে তবেই বিতরণ সম্পন্ন করে।',
                  'Security Rule: Offline scans are NEVER verified distributions or finalized attendance. Online server verification (eligibility, schedule status/lock, duplicate check & stock) is mandatory.'
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setQueueTab('pending')}
                    className={`rounded-lg px-3 py-1.5 text-[11px] font-semibold cursor-pointer ${
                      queueTab === 'pending'
                        ? 'bg-amber-500/25 text-amber-100 border border-amber-400/50'
                        : 'bg-slate-900/70 text-slate-300 border border-slate-700'
                    }`}
                  >
                    {bi('অপেক্ষমাণ কিউ', 'Pending Queue')} ({queuedScans.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setQueueTab('history')}
                    className={`rounded-lg px-3 py-1.5 text-[11px] font-semibold cursor-pointer ${
                      queueTab === 'history'
                        ? 'bg-cyan-500/25 text-cyan-100 border border-cyan-400/50'
                        : 'bg-slate-900/70 text-slate-300 border border-slate-700'
                    }`}
                  >
                    {bi('সিঙ্ক ইতিহাস', 'Sync History')} ({syncHistory.length})
                  </button>
                </div>

                {queueTab === 'history' && syncHistory.length > 0 && (
                  <button
                    type="button"
                    onClick={() => clearSyncHistory()}
                    className="inline-flex items-center gap-1 text-[11px] text-slate-300 hover:text-rose-300 cursor-pointer"
                  >
                    <Trash2 className="h-3 w-3" />
                    <span>{bi('স্থানীয় ইতিহাস মুছুন', 'Clear Local History')}</span>
                  </button>
                )}
              </div>

              {queueTab === 'pending' ? (
                queuedScans.length === 0 ? (
                  <p className="py-4 text-center text-slate-400">
                    {bi('অপেক্ষমাণ কিউ খালি।', 'Pending offline queue is empty.')}
                  </p>
                ) : (
                  <div className="max-h-56 overflow-y-auto divide-y divide-slate-800 rounded-xl border border-slate-800 bg-[#050f29]/85">
                    {queuedScans.map((item) => (
                      <div key={item.recordId} className="px-3 py-2.5 flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border ${
                                item.queueStatus === 'failed'
                                  ? 'border-rose-400/50 bg-rose-500/20 text-rose-200'
                                  : 'border-amber-400/50 bg-amber-500/20 text-amber-200'
                              }`}
                            >
                              {item.queueStatus === 'failed'
                                ? bi(`ব্যর্থ (চেষ্টা: ${item.retryCount || 1})`, `Failed (retries: ${item.retryCount || 1})`)
                                : bi('অপেক্ষমাণ (যাচাই বাকি)', 'Pending (Unverified)')}
                            </span>
                            <span className="font-semibold text-white">
                              {item.beneficiaryName} ({item.cardNumber})
                            </span>
                          </div>
                          <p className="text-[10px] font-mono text-slate-400">
                            NID: {maskNid(item.nidNumber)} · {item.distributionDate} · key: {item.idempotencyKey || '—'}
                          </p>
                          {item.lastError && (
                            <p className="text-[10px] text-rose-300">{item.lastError}</p>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {isOnline && (
                            <button
                              type="button"
                              disabled={syncing}
                              onClick={() => void retrySingleScan(item.recordId)}
                              className="rounded-lg border border-emerald-400/45 bg-emerald-500/15 px-2 py-1 text-[10px] font-semibold text-emerald-200 hover:bg-emerald-500/25 cursor-pointer disabled:opacity-50"
                            >
                              {bi('পুনরায় সিঙ্ক', 'Retry')}
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={syncing}
                            onClick={() => removeQueuedScan(item.recordId)}
                            className="rounded-lg border border-rose-400/40 bg-rose-500/10 px-2 py-1 text-[10px] text-rose-200 hover:bg-rose-500/20 cursor-pointer"
                          >
                            {bi('মুছুন', 'Remove')}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )
              ) : syncHistory.length === 0 ? (
                <p className="py-4 text-center text-slate-400">
                  {bi('এখনো কোনো সিঙ্ক ইতিহাস নেই।', 'No synchronization history yet.')}
                </p>
              ) : (
                <div className="max-h-56 overflow-y-auto divide-y divide-slate-800 rounded-xl border border-slate-800 bg-[#050f29]/85">
                  {syncHistory.slice(0, 50).map((rec) => {
                    const isOk = rec.outcome === 'synced';
                    return (
                      <div key={rec.id} className="px-3 py-2 flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border ${
                                isOk
                                  ? 'border-emerald-400/45 bg-emerald-500/20 text-emerald-200'
                                  : 'border-amber-400/45 bg-amber-500/20 text-amber-200'
                              }`}
                            >
                              {rec.outcome}
                            </span>
                            {rec.serverVerified && (
                              <span className="text-[9px] font-bold text-cyan-200 bg-cyan-950/60 border border-cyan-500/35 px-1.5 py-0.5 rounded">
                                {bi('সার্ভার-যাচাইকৃত', 'Server Verified')}
                              </span>
                            )}
                            <span className="font-semibold text-white">
                              {rec.beneficiaryName} ({rec.cardNumber})
                            </span>
                          </div>
                          {rec.reason && <p className="text-[10px] text-slate-300">{rec.reason}</p>}
                          <p className="text-[10px] font-mono text-slate-400">
                            NID: {rec.maskedNid} · key: {rec.idempotencyKey}
                          </p>
                        </div>
                        <span className="text-[10px] font-mono text-slate-400 shrink-0">
                          {rec.syncedAtIso.slice(0, 16).replace('T', ' ')}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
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
                    {sch.status === 'cancelled'
                      ? '🚫 [বাতিল] '
                      : sch.isLocked
                        ? '🔒 [লক] '
                        : '🔓 [আনলক] '}
                    {sch.title} · {sch.distributionDate} ({sch.dayName})
                  </option>
                ))}
              </select>
            </div>

            {selectedSchedule && (
              <div
                className={`mt-4 flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${
                  selectedSchedule.status === 'cancelled'
                    ? 'border-rose-500/45 bg-rose-500/15 text-rose-200'
                    : selectedSchedule.isLocked
                      ? isDark
                        ? 'border-amber-500/35 bg-amber-500/10 text-amber-200'
                        : 'border-amber-200 bg-amber-50 text-amber-900'
                      : isDark
                        ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                        : 'border-emerald-200 bg-emerald-50 text-emerald-900'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  {selectedSchedule.status === 'cancelled' ? (
                    <AlertOctagon className="h-4 w-4 shrink-0 text-rose-400" />
                  ) : selectedSchedule.isLocked ? (
                    <Lock className="h-4 w-4 shrink-0 text-amber-400" />
                  ) : (
                    <Unlock className="h-4 w-4 shrink-0 text-emerald-400" />
                  )}
                  <div className="min-w-0">
                    <p className="font-semibold truncate">
                      {selectedSchedule.status === 'cancelled'
                        ? 'এই বিতরণটি বাতিল করা হয়েছে (QR স্ক্যান সম্পূর্ণ ব্লক)'
                        : selectedSchedule.isLocked
                          ? 'এই দিনটি লক করা আছে (স্ক্যান সুরক্ষিত)'
                          : 'এই দিনটি আনলক আছে (স্ক্যান চালু)'}
                    </p>
                    <p className="text-xs opacity-85 truncate">
                      {selectedSchedule.status === 'cancelled'
                        ? `${selectedSchedule.cancellationCategory ? `${CANCELLATION_REASON_LABELS[selectedSchedule.cancellationCategory]} · ` : ''}${selectedSchedule.cancellationReason || 'বাতিলকৃত সময়সূচি'}${selectedSchedule.rescheduledDate ? ` · নতুন তারিখ: ${selectedSchedule.rescheduledDate}` : ''}`
                        : `${selectedSchedule.location} · মোট ${formatCurrency(selectedSchedule.totalPrice)}`}
                    </p>
                  </div>
                </div>
              </div>
            )}

            <div className="mt-5">
              {/* Auto-Camera Status Bar */}
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="inline-flex items-center gap-1.5 text-slate-300">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      isScanning
                        ? 'bg-emerald-400 animate-pulse'
                        : cameraPermState === 'granted'
                          ? 'bg-cyan-400'
                          : cameraPermState === 'denied'
                            ? 'bg-rose-400'
                            : 'bg-amber-400'
                    }`}
                  />
                  {isScanning
                    ? bi('লাইভ ক্যামেরা চালু আছে — QR কোড সামনে ধরুন', 'Live camera active — aim at QR code')
                    : cameraStarting
                      ? bi('ক্যামেরা এক্সেস ও সংযোগ চালু হচ্ছে...', 'Connecting to camera...')
                      : cameraPermState === 'granted'
                        ? bi('ক্যামেরা অনুমতি সংরক্ষিত (স্বয়ংক্রিয় চালু)', 'Camera permission saved (auto-start ready)')
                        : cameraPermState === 'denied'
                          ? bi('ক্যামেরা অনুমতি বন্ধ — ব্রাউজার থেকে Allow করুন', 'Camera blocked — allow in browser settings')
                          : bi('একবার অনুমতি দিলেই প্রতিবার স্বয়ংক্রিয়ভাবে চালু হবে', 'Allow once for automatic start on future visits')}
                </span>

                <label className="inline-flex items-center gap-1.5 text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={autoStartCamera}
                    onChange={toggleAutoStartCamera}
                    className="h-3.5 w-3.5 rounded accent-emerald-500"
                  />
                  <span>{bi('অটো ক্যামেরা চালু', 'Auto-start camera')}</span>
                </label>
              </div>

              <div className="relative overflow-hidden rounded-2xl border border-slate-700/60 bg-[#050B18]">
                <div
                  id={scannerContainerId}
                  className={
                    isScanning || cameraStarting ? 'min-h-[250px] w-full' : 'hidden'
                  }
                />
                {/* Hidden element used solely for single-image QR file scanning */}
                <div id={fileScannerContainerId} className="hidden" aria-hidden="true" />

                {cameraStarting && !isScanning && (
                  <div className="flex flex-col items-center justify-center px-6 py-10 text-center text-white">
                    <RefreshCw className="h-8 w-8 text-emerald-400 animate-spin" />
                    <p className="mt-3 text-sm font-medium text-emerald-200">
                      {bi('ক্যামেরা চালু হচ্ছে, অনুগ্রহ করে অপেক্ষা করুন...', 'Starting camera, please wait...')}
                    </p>
                    <p className="mt-1 text-[11px] text-slate-400">
                      {bi(
                        'প্রথমবার অনুমতি চাইলে ব্রাউজার পপআপে "Allow" চাপুন',
                        'Click "Allow" if your browser asks for camera permission'
                      )}
                    </p>
                  </div>
                )}

                {!isScanning && !cameraStarting && (
                  <div className="flex flex-col items-center justify-center px-6 py-8 text-center text-white">
                    <div className="flex h-13 w-13 items-center justify-center rounded-2xl bg-blue-500/15 border border-blue-400/30">
                      <ScanLine className="h-6 w-6 text-emerald-400" />
                    </div>
                    <p className="mt-2.5 text-sm font-medium text-slate-200">
                      {bi(
                        'গ্রাহকের স্মার্ট কার্ডের QR কোড স্ক্যান করতে ক্যামেরা চালু করুন',
                        'Start camera to scan beneficiary smart card QR code'
                      )}
                    </p>
                    <div className="mt-3.5 flex flex-wrap items-center justify-center gap-2">
                      <button
                        type="button"
                        disabled={!scheduleReadyForScan}
                        onClick={() => void startCamera(undefined, false)}
                        className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-emerald-500 disabled:cursor-not-allowed disabled:bg-slate-700 cursor-pointer"
                      >
                        <Camera className="h-4 w-4" />
                        <span>
                          {cameraError
                            ? bi('ক্যামেরা পুনরায় চালু করুন', 'Retry Camera')
                            : bi('ক্যামেরা স্ক্যানার চালু করুন', 'Start Camera Scanner')}
                        </span>
                      </button>

                      <button
                        type="button"
                        disabled={!scheduleReadyForScan || isProcessing}
                        onClick={() => qrFileInputRef.current?.click()}
                        className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-cyan-400/45 bg-cyan-950/60 px-3.5 py-2 text-xs font-semibold text-cyan-100 hover:bg-cyan-900/60 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
                      >
                        <ImageUp className="h-4 w-4 text-cyan-300" />
                        <span>{bi('ছবি তুলে / গ্যালারি থেকে QR', 'Capture / Upload QR Photo')}</span>
                      </button>
                    </div>
                  </div>
                )}

                <input
                  ref={qrFileInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={(e) => void handleQrImageFileSelect(e)}
                  className="hidden"
                />
              </div>

              {isScanning && (
                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    {availableCameras.length >= 2 && (
                      <button
                        type="button"
                        onClick={() => void handleSwitchCamera()}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-cyan-400/40 bg-cyan-950/50 px-3 py-1.5 text-xs font-semibold text-cyan-100 hover:bg-cyan-900/50 cursor-pointer"
                      >
                        <SwitchCamera className="h-3.5 w-3.5" />
                        <span>{bi('ক্যামেরা পরিবর্তন', 'Switch Camera')}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={isProcessing}
                      onClick={() => qrFileInputRef.current?.click()}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-600 bg-slate-900/70 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 cursor-pointer"
                    >
                      <ImageUp className="h-3.5 w-3.5" />
                      <span>{bi('ছবি থেকে QR', 'Scan Photo')}</span>
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => void stopCamera(true)}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-600 bg-slate-800 px-3.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 cursor-pointer"
                  >
                    <CameraOff className="h-3.5 w-3.5" />
                    <span>{bi('ক্যামেরা বন্ধ করুন', 'Stop Camera')}</span>
                  </button>
                </div>
              )}

              {cameraError && (
                <div className="mt-2.5 flex items-start gap-2 rounded-xl border border-amber-400/40 bg-amber-950/40 px-3 py-2.5 text-xs text-amber-200">
                  <ShieldAlert className="h-4 w-4 text-amber-300 shrink-0 mt-0.5" />
                  <span className="leading-relaxed">{cameraError}</span>
                </div>
              )}
            </div>

            {/* Instant Search + Action Button + One-Click Checkmark (✔) Attendance */}
            <form
              onSubmit={(e) => void handleManualLookup(e)}
              className={`mt-5 border-t pt-4 ${isDark ? 'border-slate-700/60' : 'border-slate-100'}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="manual-nid-lookup"
                  className={`block text-xs font-semibold ${isDark ? 'text-cyan-200' : 'text-slate-700'}`}
                >
                  {bi(
                    'আইডি / কার্ড নম্বর, NID, নাম বা ফোন লিখে দ্রুত সার্চ ও ✔ টিক দিয়ে উপস্থিতি দিন',
                    'Quick Search by Card ID, NID, Name or Phone + One-Click ✔ Attendance'
                  )}
                </label>
                {manualInput.trim() && (
                  <span className="text-[11px] font-mono text-emerald-300">
                    {bi(`মিল: ${liveSearchMatches.length} জন`, `Matches: ${liveSearchMatches.length}`)}
                  </span>
                )}
              </div>

              <div className="mt-2 flex gap-2">
                <div className="relative flex-1 min-w-0">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-cyan-300" />
                  <input
                    id="manual-nid-lookup"
                    type="text"
                    value={manualInput}
                    onChange={(e) => {
                      setManualInput(e.target.value);
                      setSearchCommitted(false);
                    }}
                    placeholder={bi(
                      'কার্ড/আইডি নং, NID, নাম বা মোবাইল নম্বর লিখুন...',
                      'Type Card ID, NID, name, phone or QR token...'
                    )}
                    className={`${inputSurface} pl-9 pr-9`}
                  />
                  {manualInput && (
                    <button
                      type="button"
                      onClick={() => {
                        setManualInput('');
                        setSearchCommitted(false);
                      }}
                      aria-label={bi('সার্চ মুছুন', 'Clear search')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={isProcessing || !manualInput.trim()}
                  className="btn-3d-blue inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-4 py-2 text-xs sm:text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Search className="h-4 w-4" />
                  <span>{bi('সার্চ করুন', 'Search')}</span>
                </button>
              </div>

              {/* Live & Final Committed Search Results with Direct ✔ Tick Attendance */}
              {manualInput.trim().length > 0 && (
                <div
                  ref={searchResultsRef}
                  className={`mt-3 overflow-hidden rounded-xl border ${
                    searchCommitted
                      ? 'border-cyan-400/55 bg-[#061332]'
                      : 'border-slate-700/80 bg-[#050f29]/90'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 border-b border-slate-800 bg-[#0a1b44]/80 px-3 py-1.5 text-[11px]">
                    <span className="font-semibold text-cyan-200">
                      {searchCommitted
                        ? bi(
                            `চূড়ান্ত ফলাফল: ${liveSearchMatches.length} জন গ্রাহক`,
                            `Final Results: ${liveSearchMatches.length} beneficiary(ies)`
                          )
                        : bi(
                            `তাৎক্ষণিক ফলাফল: ${liveSearchMatches.length} জন (✔ টিক দিন অথবা "সার্চ করুন" চাপুন)`,
                            `Live Results: ${liveSearchMatches.length} (tap ✔ to confirm or press Search)`
                          )}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setManualInput('');
                        setSearchCommitted(false);
                      }}
                      className="text-[10px] text-slate-300 hover:text-white underline cursor-pointer"
                    >
                      {bi('রিসেট', 'Reset')}
                    </button>
                  </div>

                  {liveSearchMatches.length === 0 ? (
                    <div className="px-4 py-4 text-center text-xs text-slate-400">
                      {bi(
                        `"${manualInput.trim()}"-এর সাথে কোনো গ্রাহক মেলেনি। সম্পূর্ণ NID হলে "সার্চ করুন" বাটনে ক্লিক করে সার্ভারে খুঁজুন।`,
                        `No local matches for "${manualInput.trim()}". Click "Search" to verify a full NID on server.`
                      )}
                    </div>
                  ) : (
                    <div className="max-h-72 overflow-y-auto divide-y divide-slate-800/80">
                      {liveSearchMatches.slice(0, searchCommitted ? 30 : 10).map((b) => {
                        const alreadyCollected = collectedNidSet.has(b.nidNumber);
                        const isQueuedOffline = queuedNidSet.has(b.nidNumber);
                        const wrongWard = Boolean(
                          restrictedWard &&
                            b.ward &&
                            b.ward.trim() !== '' &&
                            b.ward.trim() !== restrictedWard.trim()
                        );
                        const canQuickTick =
                          scheduleReadyForScan &&
                          b.status === 'approved' &&
                          !b.isSuspended &&
                          !wrongWard &&
                          !alreadyCollected &&
                          !isQueuedOffline;
                        const isBusyRow = quickConfirmingNid === b.nidNumber;

                        return (
                          <div
                            key={b.nidNumber}
                            className="flex flex-wrap items-center justify-between gap-2.5 px-3 py-2.5 hover:bg-white/[0.04] transition-colors"
                          >
                            <button
                              type="button"
                              onClick={() => void handleSelectSearchBeneficiary(b)}
                              className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                            >
                              {b.photoUrl ? (
                                <img
                                  src={b.photoUrl}
                                  alt={b.name}
                                  className="h-9 w-9 rounded-full object-cover border border-cyan-400/40 shrink-0"
                                />
                              ) : (
                                <div className="flex h-9 w-9 items-center justify-center rounded-full border border-slate-700 bg-[#08163A] text-cyan-300 shrink-0">
                                  <UserRound className="h-4 w-4" />
                                </div>
                              )}
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-xs font-bold text-white truncate">
                                    {b.name}
                                  </span>
                                  <span className="rounded bg-cyan-950/70 border border-cyan-500/35 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-cyan-200">
                                    {b.cardNumber}
                                  </span>
                                </div>
                                <p className="text-[10px] font-mono text-slate-400 truncate mt-0.5">
                                  NID: {b.nidNumber} · {b.phone}
                                  {b.ward ? ` · ${b.ward}` : ''}
                                </p>
                              </div>
                            </button>

                            <div className="flex items-center gap-1.5 shrink-0">
                              {alreadyCollected ? (
                                <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/45 bg-emerald-500/20 px-2.5 py-1.5 text-[11px] font-bold text-emerald-200">
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                  <span>{bi('উপস্থিতি সম্পন্ন', 'Present')}</span>
                                </span>
                              ) : isQueuedOffline ? (
                                <span className="inline-flex items-center gap-1 rounded-lg border border-amber-400/45 bg-amber-500/20 px-2.5 py-1.5 text-[11px] font-bold text-amber-200">
                                  <Clock className="h-3.5 w-3.5" />
                                  <span>{bi('কিউতে জমা', 'Queued')}</span>
                                </span>
                              ) : b.isSuspended ? (
                                <span className="rounded-lg border border-rose-400/45 bg-rose-500/20 px-2 py-1 text-[10px] font-semibold text-rose-200">
                                  {bi('স্থগিত', 'Suspended')}
                                </span>
                              ) : b.status !== 'approved' ? (
                                <span className="rounded-lg border border-amber-400/40 bg-amber-500/15 px-2 py-1 text-[10px] font-semibold text-amber-200">
                                  {b.status === 'pending'
                                    ? bi('অপেক্ষমাণ', 'Pending')
                                    : bi('বাতিল', 'Rejected')}
                                </span>
                              ) : wrongWard ? (
                                <span className="rounded-lg border border-orange-400/40 bg-orange-500/15 px-2 py-1 text-[10px] font-semibold text-orange-200">
                                  {bi('অন্য ওয়ার্ড', 'Other Ward')}
                                </span>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    disabled={isProcessing}
                                    onClick={() => void handleSelectSearchBeneficiary(b)}
                                    className="rounded-lg border border-sky-400/40 bg-sky-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-sky-200 hover:bg-sky-500/25 cursor-pointer"
                                  >
                                    {bi('দেখুন', 'View')}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={!canQuickTick || isProcessing || isBusyRow}
                                    onClick={() => void handleQuickTickAttendance(b)}
                                    title={bi(
                                      'এক ক্লিকে উপস্থিতি ও বিতরণ সম্পন্ন করুন',
                                      'Confirm attendance with one click'
                                    )}
                                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11px] font-bold text-white shadow hover:bg-emerald-500 disabled:cursor-not-allowed disabled:bg-slate-700 cursor-pointer"
                                  >
                                    {isBusyRow ? (
                                      <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                                    ) : (
                                      <Check className="h-3.5 w-3.5 stroke-[3]" />
                                    )}
                                    <span>
                                      {isBusyRow
                                        ? bi('হচ্ছে...', 'Saving...')
                                        : !isOnline
                                          ? bi('কিউ ✔', 'Queue ✔')
                                          : bi('উপস্থিতি', 'Mark Present')}
                                    </span>
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        );
                      })}
                      {!searchCommitted && liveSearchMatches.length > 10 && (
                        <button
                          type="button"
                          onClick={() => setSearchCommitted(true)}
                          className="w-full py-2 text-center text-[11px] font-semibold text-cyan-300 hover:bg-cyan-500/10 cursor-pointer"
                        >
                          {bi(
                            `আরও ${liveSearchMatches.length - 10}টি ফলাফল দেখতে "সার্চ করুন" চাপুন`,
                            `Show all ${liveSearchMatches.length} matches`
                          )}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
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

                {/* Monthly Beneficiary Limit & Stock Eligibility Preview (Feature 01 & 02) */}
                {(() => {
                  const limitCfg =
                    beneficiaryLimits.find(
                      (c) => c.nidNumber === scanOutcome.beneficiary.nidNumber
                    ) || null;
                  const elig = evaluateBeneficiaryEligibility({
                    nidNumber: scanOutcome.beneficiary.nidNumber,
                    products,
                    schedules,
                    distributions,
                    limitConfig: limitCfg,
                    usageRecords: beneficiaryUsage,
                    targetSchedule: scanOutcome.schedule,
                    monthlyFrequency,
                  });
                  const outOfStockItems = scanOutcome.schedule.items.filter((it) => {
                    const tracked = products.find((p) => p.id === it.productId);
                    const need = it.quantity ?? tracked?.unitPerBeneficiary ?? 1;
                    return (
                      typeof tracked?.stockQuantity === 'number' &&
                      tracked.stockQuantity < need
                    );
                  });
                  const blocked = !elig.allEligible || outOfStockItems.length > 0;

                  return (
                    <>
                      <div
                        className={`rounded-xl border p-3 text-xs space-y-2 ${
                          blocked
                            ? 'border-rose-500/45 bg-rose-500/10'
                            : 'border-emerald-400/25 bg-[#081228]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`font-semibold ${
                              blocked ? 'text-rose-200' : 'text-emerald-300'
                            }`}
                          >
                            মাসিক লিমিট ও যোগ্যতা ({elig.monthKey})
                          </span>
                          {elig.hasSpecialQuota && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-200 border border-amber-400/35 text-[10px]">
                              স্পেশাল কোটা
                            </span>
                          )}
                        </div>
                        <div className="space-y-1 text-[11px]">
                          {elig.rows.map((r) => (
                            <div
                              key={r.productId}
                              className="flex items-center justify-between gap-2 text-slate-200"
                            >
                              <span className="truncate">{r.productName}</span>
                              <span
                                className={`font-mono shrink-0 ${
                                  r.eligible ? 'text-emerald-300' : 'text-rose-300 font-bold'
                                }`}
                              >
                                গৃহীত {r.alreadyReceived}/{r.allowedMonthly} · এবার {r.requestedQty} · বাকি {r.remainingAfter} {r.unit}
                              </span>
                            </div>
                          ))}
                        </div>
                        {blocked && (
                          <div className="rounded-lg bg-rose-950/60 border border-rose-400/35 p-2 text-[11px] text-rose-200 space-y-0.5">
                            {elig.blockingReasons.map((reason, idx) => (
                              <p key={idx}>• {reason}</p>
                            ))}
                            {outOfStockItems.map((it) => {
                              const tr = products.find((p) => p.id === it.productId);
                              return (
                                <p key={it.productId}>
                                  • {it.name}: স্টক অপর্যাপ্ত (আছে {tr?.stockQuantity ?? 0} {it.unit})
                                </p>
                              );
                            })}
                          </div>
                        )}
                      </div>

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
                        disabled={isProcessing || !attendanceChecked || blocked}
                        onClick={() =>
                          confirmDelivery(scanOutcome.beneficiary, scanOutcome.schedule)
                        }
                        className="w-full min-h-[48px] rounded-xl bg-emerald-600 px-4 py-3 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
                      >
                        {blocked
                          ? 'লিমিট বা স্টক সীমার কারণে বিতরণ ব্লক'
                          : isProcessing
                            ? 'সার্ভার যাচাই ও কনফার্ম হচ্ছে...'
                            : !isOnline
                              ? 'অফলাইন পেন্ডিং কিউতে জমা দিন (যাচাই বাকি)'
                              : 'উপস্থিতি কনফার্ম ও পণ্য বিতরণ সম্পন্ন করুন'}
                      </button>
                    </>
                  );
                })()}
              </div>
            )}

            {scanOutcome?.kind === 'confirmed' && (
              <div
                className={`mt-4 rounded-xl border p-4 space-y-3 ${
                  scanOutcome.offlineQueued
                    ? 'border-amber-400/55 bg-amber-500/15'
                    : 'border-emerald-500/40 bg-emerald-500/10'
                }`}
              >
                <div className="flex items-start gap-3">
                  {scanOutcome.offlineQueued ? (
                    <Clock className="h-6 w-6 text-amber-300 shrink-0 mt-0.5" />
                  ) : (
                    <CheckCircle2 className="h-6 w-6 text-emerald-400 shrink-0 mt-0.5" />
                  )}
                  <div>
                    <h4
                      className={`text-sm font-bold ${
                        scanOutcome.offlineQueued ? 'text-amber-200' : 'text-emerald-200'
                      }`}
                    >
                      {scanOutcome.offlineQueued
                        ? 'অপেক্ষমাণ (সার্ভার যাচাই বাকি — Verified Distribution নয়)'
                        : 'উপস্থিতি কনফার্ম সম্পন্ন!'}
                    </h4>
                    <p
                      className={`mt-1 text-xs ${
                        scanOutcome.offlineQueued ? 'text-amber-100' : 'text-emerald-100'
                      }`}
                    >
                      {scanOutcome.message}
                    </p>
                  </div>
                </div>
                <div
                  className={`rounded-lg bg-[#081228] p-3 text-xs border space-y-1 text-slate-200 ${
                    scanOutcome.offlineQueued ? 'border-amber-400/30' : 'border-emerald-500/20'
                  }`}
                >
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
                  {scanOutcome.offlineQueued && scanOutcome.idempotencyKey && (
                    <div className="flex justify-between gap-2 pt-1 border-t border-slate-800">
                      <span className="text-amber-300">Idempotency Key</span>
                      <span className="font-mono text-[10px] text-amber-200 truncate">
                        {scanOutcome.idempotencyKey}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
