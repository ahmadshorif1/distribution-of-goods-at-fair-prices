import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Ban,
  BarChart3,
  Bell,
  BellRing,
  CalendarDays,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  CreditCard,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  Globe,
  Headphones,
  History,
  Home,
  Lock,
  LogOut,
  MapPin,
  Menu,
  MessageSquare,
  Package,
  Printer,
  QrCode,
  ScanLine,
  Search,
  Send,
  ShieldCheck,
  Trash2,
  Unlock,
  UserCheck,
  UserPlus,
  UserRound,
  Users,
  Warehouse,
  X,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  DEFAULT_SUB_ADMIN_PERMISSIONS,
  VALIDATION_RULES,
  type AppNotification,
  type AuditLogEntry,
  type Beneficiary,
  type DistributionRecord,
  type DistributionSchedule,
  type Product,
  type ProgramSettings,
  type SmsLog,
  type StockLog,
  type SubAdminPermissions,
  type SupportTicket,
} from '../types';
import {
  buildQrPayload,
  compressPortraitImage,
  formatCurrency,
  formatTimestamp,
  generateCardNumber,
  generateQrToken,
  normalizeEmail,
} from '../utils/helpers';
import { matchAndRankBeneficiaries } from '../utils/beneficiarySearch';
import { BrandMark } from './BrandMark';
import { DigitalIdCard } from './DigitalIdCard';
import { PWAInstallButton } from './PWAInstallButton';
import { QrScannerPanel } from './QrScannerPanel';
import { EditBeneficiaryModal } from './EditBeneficiaryModal';
import { StaffCitizenRequestsPanel } from './StaffCitizenRequestsPanel';
import { StockManagementPanel } from './StockManagementPanel';
import { BeneficiaryLimitManagerPanel } from './BeneficiaryLimitManagerPanel';
import { CancellationHistoryPanel } from './CancellationHistoryPanel';
import {
  Product3DPackIllustration,
  SubAdminAvatarIllustration,
  SupportOfficerIllustration,
  TruckDistributionBannerIllustration,
} from './SubAdmin3DIllustrations';
import { useNotificationReadState } from '../hooks/useNotificationReadState';
import { sendSmsAndLog } from '../services/gateway';
import { recordAuditLog } from '../services/auditService';
import { CANCELLATION_REASON_LABELS } from '../services/inventoryLimitService';
import { useLanguage } from '../i18n/LanguageContext';
import { ReportExportCenterPanel } from './ReportExportCenterPanel';
import { FraudDetectionPanel } from './FraudDetectionPanel';
import { FloatingVoiceAgent } from './FloatingVoiceAgent';
import { executeVoiceMutationAction } from '../services/voiceAgentExecutor';
import type { BeneficiaryLimitConfig, BeneficiaryMonthlyUsage, FraudAlert } from '../types';

export type SubAdminTab =
  | 'overview'
  | 'requests'
  | 'beneficiaries'
  | 'scanner'
  | 'schedules'
  | 'idcard'
  | 'products'
  | 'history'
  | 'notifications'
  | 'support';

interface SubAdminDashboardProps {
  staffUid: string;
  staffEmail: string;
  officerName?: string;
  assignedWard?: string;
  dealerName?: string;
  beneficiaryQuota?: number;
  stockQuotaNote?: string;
  permissions?: SubAdminPermissions;
  auditLogs?: AuditLogEntry[];
  isAdminPreview?: boolean;
  onExitPreview?: () => void;
  settings: ProgramSettings;
  products: Product[];
  schedules: DistributionSchedule[];
  beneficiaries: Beneficiary[];
  distributions: DistributionRecord[];
  notifications: AppNotification[];
  stockLogs?: StockLog[];
  smsLogs?: SmsLog[];
  supportTickets?: SupportTicket[];
  fraudAlerts?: FraudAlert[];
  onRefreshSecurityData?: () => void;
  beneficiaryLimits?: BeneficiaryLimitConfig[];
  beneficiaryUsage?: BeneficiaryMonthlyUsage[];
  onRefreshWorkflow?: () => void;
  onRefreshInventory?: () => void;
  onLogout: () => void;
}

export const SubAdminDashboard: React.FC<SubAdminDashboardProps> = ({
  staffUid,
  staffEmail,
  officerName,
  assignedWard,
  dealerName,
  beneficiaryQuota,
  stockQuotaNote,
  permissions,
  auditLogs = [],
  isAdminPreview = false,
  onExitPreview,
  settings,
  products,
  schedules,
  beneficiaries,
  distributions,
  notifications,
  stockLogs = [],
  smsLogs = [],
  supportTickets = [],
  fraudAlerts = [],
  onRefreshSecurityData,
  beneficiaryLimits = [],
  beneficiaryUsage = [],
  onRefreshWorkflow,
  onRefreshInventory,
  onLogout,
}) => {
  const effectivePerms: SubAdminPermissions = useMemo(
    () => ({
      ...DEFAULT_SUB_ADMIN_PERMISSIONS,
      ...(permissions || {}),
    }),
    [permissions]
  );
  const scopedWard = !isAdminPreview && assignedWard ? assignedWard.trim() : '';
  const canApproveNow =
    isAdminPreview || (effectivePerms.canApproveUsers && !settings.adminOnlyFinalApproval);
  const canRejectNow = isAdminPreview || effectivePerms.canRejectUsers;
  const canRequestCorrectionNow = isAdminPreview || effectivePerms.canRequestCorrection;
  const canEditBeneficiaryNow = isAdminPreview || effectivePerms.canEditBeneficiary;
  const canScanQrNow = isAdminPreview || effectivePerms.canScanQr;
  const canSendNotifNow = isAdminPreview || effectivePerms.canSendNotifications;
  const canLockScheduleNow = isAdminPreview || effectivePerms.canManageScheduleLock === true;

  const [activeTab, setActiveTab] = useState<SubAdminTab>('overview');
  const [benSubView, setBenSubView] = useState<'list' | 'limits'>('list');
  const [prodSubView, setProdSubView] = useState<'cards' | 'stock'>('cards');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const { lang, toggleLang } = useLanguage();
  const [notifMenuOpen, setNotifMenuOpen] = useState(false);
  const [feedbackBanner, setFeedbackBanner] = useState<string | null>(null);
  const [globalSearch, setGlobalSearch] = useState('');
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false);

  const [statusFilter, setStatusFilter] = useState<
    'all' | 'pending' | 'approved' | 'rejected' | 'correction' | 'suspended'
  >('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [benSearchCommitted, setBenSearchCommitted] = useState(false);
  const [benSearchDropdownOpen, setBenSearchDropdownOpen] = useState(false);
  const [showAddBeneficiary, setShowAddBeneficiary] = useState(false);
  const [previewCardUser, setPreviewCardUser] = useState<Beneficiary | null>(null);
  const [profileDetailUser, setProfileDetailUser] = useState<Beneficiary | null>(null);
  const [rejectTarget, setRejectTarget] = useState<Beneficiary | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [correctionTarget, setCorrectionTarget] = useState<Beneficiary | null>(null);
  const [correctionNote, setCorrectionNote] = useState('');
  const [correctionSaving, setCorrectionSaving] = useState(false);
  const [selectedPreviewNid, setSelectedPreviewNid] = useState<string>('');
  const [broadcastingScheduleId, setBroadcastingScheduleId] = useState<string | null>(null);

  // Add Beneficiary 5-field NID form + optional photo & nominee
  const [bName, setBName] = useState('');
  const [bFather, setBFather] = useState('');
  const [bMother, setBMother] = useState('');
  const [bNid, setBNid] = useState('');
  const [bPhone, setBPhone] = useState('');
  const [bEmail, setBEmail] = useState('');
  const [bWard, setBWard] = useState(() => (!isAdminPreview && assignedWard ? assignedWard : ''));
  const [bCenter, setBCenter] = useState('');
  const [bNomineeName, setBNomineeName] = useState('');
  const [bNomineeRelation, setBNomineeRelation] = useState('');
  const [bNomineeNid, setBNomineeNid] = useState('');
  const [bNomineePhone, setBNomineePhone] = useState('');
  const [bPhotoUrl, setBPhotoUrl] = useState('');
  const [bAutoApprove, setBAutoApprove] = useState(false);
  const [bError, setBError] = useState<string | null>(null);
  const [bSaving, setBSaving] = useState(false);
  const [photoUploadingNid, setPhotoUploadingNid] = useState<string | null>(null);

  const [selectedWardFilter, setSelectedWardFilter] = useState<string>('');
  const [selectedCenterFilter, setSelectedCenterFilter] = useState<string>('');
  const [editLocationTarget, setEditLocationTarget] = useState<Beneficiary | null>(null);
  const [editWard, setEditWard] = useState('');
  const [editCenter, setEditCenter] = useState('');
  const [editLocationSaving, setEditLocationSaving] = useState(false);
  const [editIdTarget, setEditIdTarget] = useState<Beneficiary | null>(null);

  // Custom Broadcast Notification form
  const [customNotifTitle, setCustomNotifTitle] = useState('');
  const [customNotifMsg, setCustomNotifMsg] = useState('');
  const [sendSmsOnNotif, setSendSmsOnNotif] = useState(true);
  const [customNotifSaving, setCustomNotifSaving] = useState(false);
  const [deletingNotifId, setDeletingNotifId] = useState<string | null>(null);
  const [clearingAllNotifs, setClearingAllNotifs] = useState(false);
  const [confirmClearNotifs, setConfirmClearNotifs] = useState(false);

  // History / Daily & Monthly Report Filters
  const [reportMonth, setReportMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [reportDate, setReportDate] = useState('');
  const [reportWard, setReportWard] = useState('');

  const t = (bn: string, en: string) => (lang === 'bn' ? bn : en);

  // Area-scoped lists for real Sub-Admins (2.1 / 2.2 / 2.3)
  const areaBeneficiaries = useMemo(() => {
    if (!scopedWard) return beneficiaries;
    return beneficiaries.filter((b) => {
      const w = (b.ward || '').trim();
      return !w || w === scopedWard;
    });
  }, [beneficiaries, scopedWard]);

  const areaSchedules = useMemo(() => {
    if (!scopedWard) return schedules;
    return schedules.filter((s) => {
      const w = (s.ward || '').trim();
      return !w || w === scopedWard;
    });
  }, [schedules, scopedWard]);

  const areaDistributions = useMemo(() => {
    if (!scopedWard) return distributions;
    const areaNids = new Set(areaBeneficiaries.map((b) => b.nidNumber));
    return distributions.filter(
      (d) =>
        areaNids.has(d.nidNumber) ||
        normalizeEmail(d.confirmedByEmail) === normalizeEmail(staffEmail)
    );
  }, [distributions, scopedWard, areaBeneficiaries, staffEmail]);

  const todayIso = new Date().toISOString().slice(0, 10);
  const todayDistributionsCount = useMemo(
    () => areaDistributions.filter((d) => d.distributionDate === todayIso).length,
    [areaDistributions, todayIso]
  );
  const completedSchedulesCount = useMemo(
    () => areaSchedules.filter((s) => s.status === 'completed').length,
    [areaSchedules]
  );
  const upcomingSchedulesCount = useMemo(
    () =>
      areaSchedules.filter(
        (s) => s.status !== 'cancelled' && s.status !== 'completed' && s.distributionDate >= todayIso
      ).length,
    [areaSchedules, todayIso]
  );

  const approvedUsers = useMemo(
    () => areaBeneficiaries.filter((b) => b.status === 'approved'),
    [areaBeneficiaries]
  );
  const pendingUsers = useMemo(
    () => areaBeneficiaries.filter((b) => b.status === 'pending'),
    [areaBeneficiaries]
  );
  const correctionUsersCount = useMemo(
    () => areaBeneficiaries.filter((b) => b.correctionRequested === true).length,
    [areaBeneficiaries]
  );
  const suspendedUsersCount = useMemo(
    () => areaBeneficiaries.filter((b) => b.isSuspended === true).length,
    [areaBeneficiaries]
  );

  const activePreviewBeneficiary =
    approvedUsers.find((b) => b.nidNumber === selectedPreviewNid) ||
    approvedUsers[0] ||
    areaBeneficiaries[0] ||
    null;

  const nextSchedule =
    areaSchedules.find((s) => !s.isLocked && s.status !== 'cancelled') ||
    areaSchedules.find((s) => s.status !== 'cancelled') ||
    areaSchedules[0] ||
    null;

  const activeProducts = useMemo(
    () => products.filter((p) => p.isActive),
    [products]
  );

  const reportChartPoints = useMemo(() => {
    if (schedules.length === 0) {
      return [
        { label: 'দফা ১', count: Math.max(0, distributions.length) },
        { label: 'দফা ২', count: Math.max(0, Math.round(approvedUsers.length * 0.6)) },
        { label: 'দফা ৩', count: Math.max(0, approvedUsers.length) },
        { label: 'দফা ৪', count: Math.max(0, distributions.length + approvedUsers.length) },
      ];
    }
    return [...schedules]
      .slice(0, 6)
      .reverse()
      .map((s) => ({
        label: s.distributionDate.slice(5),
        count: distributions.filter((d) => d.scheduleId === s.id).length,
      }));
  }, [schedules, distributions, approvedUsers.length]);

  const maxReportVal = Math.max(1, ...reportChartPoints.map((p) => p.count));

  const {
    unreadCount,
    isUnread,
    markAllAsRead,
    markOneAsRead,
    clearIds,
  } = useNotificationReadState(staffEmail, notifications);

  useEffect(() => {
    if (activeTab === 'notifications') {
      markAllAsRead();
    }
  }, [activeTab, markAllAsRead]);

  const showSuccess = (msg: string) => {
    setFeedbackBanner(msg);
    setTimeout(() => setFeedbackBanner(null), 4500);
  };

  const navigateTo = (
    tab: SubAdminTab,
    filter?: 'all' | 'pending' | 'approved' | 'rejected' | 'correction' | 'suspended',
    openAddForm = false
  ) => {
    if (filter) setStatusFilter(filter);
    if (openAddForm) setShowAddBeneficiary(true);
    setActiveTab(tab);
    setSidebarOpen(false);
  };

  const globalSearchMatches = useMemo(
    () =>
      globalSearch.trim()
        ? matchAndRankBeneficiaries(areaBeneficiaries, globalSearch).slice(0, 8)
        : [],
    [areaBeneficiaries, globalSearch]
  );

  const handleGlobalSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = globalSearch.trim();
    if (!trimmed) return;
    setSearchQuery(trimmed);
    setBenSearchCommitted(true);
    setBenSearchDropdownOpen(false);
    setGlobalSearchOpen(false);
    setStatusFilter('all');
    setBenSubView('list');
    setActiveTab('beneficiaries');
  };

  const wardStats = useMemo(() => {
    const map = new Map<string, number>();
    beneficiaries.forEach((b) => {
      const w = (b.ward || '').trim();
      if (w) map.set(w, (map.get(w) || 0) + 1);
    });
    schedules.forEach((s) => {
      const w = (s.ward || '').trim();
      if (w && !map.has(w)) map.set(w, 0);
    });
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0], 'bn'));
  }, [beneficiaries, schedules]);

  const centerStats = useMemo(() => {
    const map = new Map<string, number>();
    beneficiaries.forEach((b) => {
      const c = (b.center || '').trim();
      if (c) map.set(c, (map.get(c) || 0) + 1);
    });
    schedules.forEach((s) => {
      const c = (s.center || '').trim();
      if (c && !map.has(c)) map.set(c, 0);
    });
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0], 'bn'));
  }, [beneficiaries, schedules]);

  const effectiveFilter = activeTab === 'requests' ? 'pending' : statusFilter;
  const filteredBeneficiaries = useMemo(() => {
    const base = areaBeneficiaries.filter((b) => {
      const matchesStatus =
        effectiveFilter === 'all' ||
        (effectiveFilter === 'correction'
          ? b.correctionRequested === true
          : effectiveFilter === 'suspended'
            ? b.isSuspended === true
            : b.status === effectiveFilter);
      const matchesWard =
        !selectedWardFilter || (b.ward || '').trim() === selectedWardFilter;
      const matchesCenter =
        !selectedCenterFilter || (b.center || '').trim() === selectedCenterFilter;
      return matchesStatus && matchesWard && matchesCenter;
    });
    return searchQuery.trim() ? matchAndRankBeneficiaries(base, searchQuery) : base;
  }, [areaBeneficiaries, effectiveFilter, selectedWardFilter, selectedCenterFilter, searchQuery]);

  // -------------------------------------------------------
  // Photo Compression Handlers
  // -------------------------------------------------------
  const handleAddFormPhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBError(null);
    try {
      const dataUrl = await compressPortraitImage(file);
      setBPhotoUrl(dataUrl);
    } catch (err) {
      setBError(err instanceof Error ? err.message : 'ছবি প্রসেস করা যায়নি।');
    }
  };

  const handleUpdateBeneficiaryPhoto = async (
    b: Beneficiary,
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setPhotoUploadingNid(b.nidNumber);
    try {
      const dataUrl = await compressPortraitImage(file);
      await updateDoc(doc(db, 'beneficiaries', b.nidNumber), {
        photoUrl: dataUrl,
        updatedAt: serverTimestamp(),
      });
      showSuccess(`${b.name}-এর ছবি সফলভাবে আপডেট করা হয়েছে।`);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `beneficiaries/${b.nidNumber}`);
    } finally {
      setPhotoUploadingNid(null);
    }
  };

  // -------------------------------------------------------
  // Sub-Admin Handlers (Synced with firestore.rules)
  // -------------------------------------------------------
  const handleStaffCreateBeneficiary = async (e: React.FormEvent) => {
    e.preventDefault();
    setBError(null);

    if (bName.trim().length < 2 || bFather.trim().length < 2 || bMother.trim().length < 2) {
      setBError('নাম, পিতার নাম এবং মাতার নাম সঠিকভাবে পূরণ করুন।');
      return;
    }
    if (!VALIDATION_RULES.NID_REGEX.test(bNid.trim())) {
      setBError('NID নম্বর ১০ থেকে ১৭ ডিজিটের হতে হবে।');
      return;
    }
    if (!VALIDATION_RULES.PHONE_REGEX.test(bPhone.trim())) {
      setBError('মোবাইল নম্বর 01 দিয়ে শুরু করে ১১ ডিজিটের হতে হবে।');
      return;
    }

    const cleanNomNid = bNomineeNid.trim();
    const cleanNomPhone = bNomineePhone.trim();
    if (cleanNomNid && !VALIDATION_RULES.NID_REGEX.test(cleanNomNid)) {
      setBError('প্রতিনিধির NID নম্বর ১০ থেকে ১৭ ডিজিটের হতে হবে।');
      return;
    }
    if (cleanNomPhone && !VALIDATION_RULES.PHONE_REGEX.test(cleanNomPhone)) {
      setBError('প্রতিনিধির মোবাইল নম্বর 01 দিয়ে শুরু করে ১১ ডিজিটের হতে হবে।');
      return;
    }

    const cleanNid = bNid.trim();
    const cleanEmail = bEmail.trim() ? normalizeEmail(bEmail) : '';
    setBSaving(true);

    try {
      const ref = doc(db, 'beneficiaries', cleanNid);
      const snap = await getDoc(ref);
      if (snap.exists()) {
        setBError('এই NID নম্বরটি ইতিমধ্যেই নিবন্ধিত আছে।');
        setBSaving(false);
        return;
      }

      const shouldApprove = bAutoApprove && canApproveNow;
      const effectiveWard = bWard.trim() || scopedWard;
      const payload: Record<string, unknown> = {
        cardNumber: generateCardNumber(cleanNid),
        qrToken: generateQrToken(cleanNid),
        name: bName.trim(),
        fatherName: bFather.trim(),
        motherName: bMother.trim(),
        nidNumber: cleanNid,
        phone: bPhone.trim(),
        ownerUid: '',
        ownerEmail: cleanEmail,
        status: shouldApprove ? 'approved' : 'pending',
        registeredBy: isAdminPreview ? 'admin' : 'sub_admin',
        approvedBy: shouldApprove ? staffEmail : '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (effectiveWard) {
        payload.ward = effectiveWard.slice(0, VALIDATION_RULES.WARD_MAX);
      }
      if (bCenter.trim()) {
        payload.center = bCenter.trim().slice(0, VALIDATION_RULES.CENTER_MAX);
      }
      if (bNomineeName.trim()) {
        payload.nomineeName = bNomineeName.trim().slice(0, VALIDATION_RULES.NAME_MAX);
      }
      if (bNomineeRelation.trim()) {
        payload.nomineeRelation = bNomineeRelation.trim().slice(0, VALIDATION_RULES.RELATION_MAX);
      }
      if (cleanNomNid) {
        payload.nomineeNid = cleanNomNid;
      }
      if (cleanNomPhone) {
        payload.nomineePhone = cleanNomPhone;
      }
      if (bPhotoUrl) {
        payload.photoUrl = bPhotoUrl;
      }

      await setDoc(ref, payload);

      setBName('');
      setBFather('');
      setBMother('');
      setBNid('');
      setBPhone('');
      setBEmail('');
      setBWard('');
      setBCenter('');
      setBNomineeName('');
      setBNomineeRelation('');
      setBNomineeNid('');
      setBNomineePhone('');
      setBPhotoUrl('');
      setShowAddBeneficiary(false);
      showSuccess('নতুন গ্রাহকের NID তথ্য সফলভাবে সংরক্ষণ করা হয়েছে।');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `beneficiaries/${cleanNid}`);
    } finally {
      setBSaving(false);
    }
  };

  const handleSaveBeneficiaryLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editLocationTarget) return;
    setEditLocationSaving(true);
    try {
      await updateDoc(doc(db, 'beneficiaries', editLocationTarget.nidNumber), {
        ward: editWard.trim(),
        center: editCenter.trim(),
        updatedAt: serverTimestamp(),
      });
      showSuccess(`${editLocationTarget.name}-এর ওয়ার্ড ও কেন্দ্র আপডেট করা হয়েছে।`);
      setEditLocationTarget(null);
      setEditWard('');
      setEditCenter('');
    } catch (err) {
      handleFirestoreError(
        err,
        OperationType.UPDATE,
        `beneficiaries/${editLocationTarget.nidNumber}`
      );
    } finally {
      setEditLocationSaving(false);
    }
  };

  const isPermDenied = (err: unknown): boolean =>
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    String((err as { code?: unknown }).code || '') === 'permission-denied';

  const handleApproveBeneficiary = async (b: Beneficiary) => {
    if (!canApproveNow) {
      showSuccess('চূড়ান্ত অনুমোদনের অনুমতি অ্যাডমিন কর্তৃক সীমাবদ্ধ করা আছে।');
      return;
    }
    try {
      try {
        await updateDoc(doc(db, 'beneficiaries', b.nidNumber), {
          status: 'approved',
          rejectionReason: '',
          correctionRequested: false,
          correctionNote: '',
          approvedBy: staffEmail,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        if (!isPermDenied(err)) throw err;
        await updateDoc(doc(db, 'beneficiaries', b.nidNumber), {
          status: 'approved',
          rejectionReason: '',
          approvedBy: staffEmail,
          updatedAt: serverTimestamp(),
        });
      }

      if (b.ownerEmail) {
        await setDoc(doc(collection(db, 'notifications')), {
          type: 'account_approved',
          title: 'আপনার স্মার্ট কার্ড অনুমোদিত হয়েছে',
          message: `${b.name} (NID: ${b.nidNumber}), আপনার নিবন্ধন অনুমোদন করা হয়েছে। এখন আপনি অ্যাপ থেকে আপনার QR কোডসহ ডিজিটাল স্মার্ট কার্ড দেখতে ও প্রিন্ট করতে পারবেন।`,
          targetScope: 'user',
          targetEmail: b.ownerEmail,
          targetNid: b.nidNumber,
          createdBy: staffEmail,
          createdAt: serverTimestamp(),
        });
      }

      void recordAuditLog({
        category: 'user_management',
        action: 'আবেদন অনুমোদন',
        details: `${b.name} (NID: ${b.nidNumber})`,
        actorEmail: staffEmail,
        actorRole: isAdminPreview ? 'admin' : 'sub_admin',
        targetId: b.nidNumber,
      });
      showSuccess(`${b.name}-এর আবেদন অনুমোদিত হয়েছে।`);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `beneficiaries/${b.nidNumber}`);
    }
  };

  const handleRejectBeneficiary = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectTarget) return;
    if (!canRejectNow) {
      showSuccess('আবেদন বাতিলের অনুমতি আপনার অ্যাকাউন্টে সক্রিয় নেই।');
      return;
    }
    const reason = rejectReason.trim() || 'NID তথ্যে অসঙ্গতি রয়েছে।';

    try {
      await updateDoc(doc(db, 'beneficiaries', rejectTarget.nidNumber), {
        status: 'rejected',
        rejectionReason: reason,
        approvedBy: staffEmail,
        updatedAt: serverTimestamp(),
      });

      if (rejectTarget.ownerEmail) {
        await setDoc(doc(collection(db, 'notifications')), {
          type: 'account_rejected',
          title: 'নিবন্ধন আবেদন বাতিল করা হয়েছে',
          message: `${rejectTarget.name}, আপনার আবেদনটি বাতিল হয়েছে। কারণ: ${reason}। আপনি তথ্য সংশোধন করে পুনরায় জমা দিতে পারবেন।`,
          targetScope: 'user',
          targetEmail: rejectTarget.ownerEmail,
          targetNid: rejectTarget.nidNumber,
          createdBy: staffEmail,
          createdAt: serverTimestamp(),
        });
      }

      void recordAuditLog({
        category: 'user_management',
        action: 'আবেদন বাতিল',
        details: `${rejectTarget.name} (NID: ${rejectTarget.nidNumber}) · কারণ: ${reason}`,
        actorEmail: staffEmail,
        actorRole: isAdminPreview ? 'admin' : 'sub_admin',
        targetId: rejectTarget.nidNumber,
      });
      showSuccess(`${rejectTarget.name}-এর আবেদন বাতিল করা হয়েছে।`);
      setRejectTarget(null);
      setRejectReason('');
    } catch (err) {
      handleFirestoreError(
        err,
        OperationType.UPDATE,
        `beneficiaries/${rejectTarget.nidNumber}`
      );
    }
  };

  const handleRequestCorrectionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!correctionTarget || !canRequestCorrectionNow) return;
    const note = correctionNote.trim();
    if (note.length < 3) return;
    setCorrectionSaving(true);
    try {
      let badgeSkipped = false;
      try {
        await updateDoc(doc(db, 'beneficiaries', correctionTarget.nidNumber), {
          correctionRequested: true,
          correctionNote: note.slice(0, 300),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        if (isPermDenied(err)) {
          badgeSkipped = true;
        } else {
          throw err;
        }
      }
      if (correctionTarget.ownerEmail) {
        try {
          await setDoc(doc(collection(db, 'notifications')), {
            type: 'correction_requested',
            title: 'তথ্য সংশোধনের অনুরোধ',
            message: `${correctionTarget.name} (NID: ${correctionTarget.nidNumber}), অনুগ্রহ করে আপনার তথ্য সংশোধন করুন। নির্দেশনা: ${note}`,
            targetScope: 'user',
            targetEmail: correctionTarget.ownerEmail,
            targetNid: correctionTarget.nidNumber,
            createdBy: staffEmail,
            createdAt: serverTimestamp(),
          });
        } catch (err) {
          if (isPermDenied(err)) {
            await setDoc(doc(collection(db, 'notifications')), {
              type: 'distribution_announcement',
              title: 'তথ্য সংশোধনের অনুরোধ',
              message: `${correctionTarget.name} (NID: ${correctionTarget.nidNumber}), নির্দেশনা: ${note}`,
              targetScope: 'user',
              targetEmail: correctionTarget.ownerEmail,
              targetNid: correctionTarget.nidNumber,
              createdBy: staffEmail,
              createdAt: serverTimestamp(),
            });
          } else {
            throw err;
          }
        }
      }
      void recordAuditLog({
        category: 'user_management',
        action: 'তথ্য সংশোধন অনুরোধ',
        details: `${correctionTarget.name} (NID: ${correctionTarget.nidNumber}) · ${note}`,
        actorEmail: staffEmail,
        actorRole: isAdminPreview ? 'admin' : 'sub_admin',
        targetId: correctionTarget.nidNumber,
      });
      showSuccess(
        badgeSkipped
          ? 'সংশোধন নোটিফিকেশন পাঠানো হয়েছে (ব্যাজ সংরক্ষণে অ্যাডমিন firestore.rules পাবলিশ করবেন)।'
          : `${correctionTarget.name}-এর কাছে তথ্য সংশোধনের অনুরোধ পাঠানো হয়েছে।`
      );
      setCorrectionTarget(null);
      setCorrectionNote('');
    } catch (err) {
      handleFirestoreError(
        err,
        OperationType.UPDATE,
        `beneficiaries/${correctionTarget.nidNumber}`
      );
    } finally {
      setCorrectionSaving(false);
    }
  };

  const handleToggleScheduleLock = async (schedule: DistributionSchedule) => {
    if (!canLockScheduleNow) {
      showSuccess('সময়সূচি লক/আনলক করার অনুমতি শুধুমাত্র অ্যাডমিনের কাছে সংরক্ষিত।');
      return;
    }
    if (schedule.status === 'cancelled') {
      showSuccess('বাতিলকৃত সময়সূচি পরিবর্তন করা যাবে না।');
      return;
    }
    try {
      await updateDoc(doc(db, 'schedules', schedule.id), {
        isLocked: !schedule.isLocked,
        updatedAt: serverTimestamp(),
      });
      void recordAuditLog({
        category: 'schedule',
        action: !schedule.isLocked ? 'সময়সূচি লক' : 'সময়সূচি আনলক',
        details: `${schedule.title} (${schedule.distributionDate})`,
        actorEmail: staffEmail,
        actorRole: isAdminPreview ? 'admin' : 'sub_admin',
        targetId: schedule.id,
      });
      showSuccess(
        !schedule.isLocked
          ? `"${schedule.title}" দিবসটি লক করা হয়েছে।`
          : `"${schedule.title}" দিবসটি আনলক করা হয়েছে — এখন QR স্ক্যান করা যাবে।`
      );
    } catch (err) {
      if (isPermDenied(err)) {
        showSuccess('সময়সূচি লক/আনলক করার অনুমতি অ্যাডমিন কর্তৃক সীমাবদ্ধ।');
      } else {
        handleFirestoreError(err, OperationType.UPDATE, `schedules/${schedule.id}`);
      }
    }
  };

  const handleMarkScheduleCompleted = async (schedule: DistributionSchedule) => {
    if (schedule.status === 'cancelled') return;
    try {
      await updateDoc(doc(db, 'schedules', schedule.id), {
        status: 'completed',
        updatedAt: serverTimestamp(),
      });
      void recordAuditLog({
        category: 'schedule',
        action: 'বিতরণ সম্পন্ন নিশ্চিত',
        details: `${schedule.title} (${schedule.distributionDate})`,
        actorEmail: staffEmail,
        actorRole: isAdminPreview ? 'admin' : 'sub_admin',
        targetId: schedule.id,
      });
      showSuccess(`"${schedule.title}" বিতরণ সম্পন্ন হিসেবে নিশ্চিত করা হয়েছে।`);
    } catch (err) {
      if (isPermDenied(err)) {
        showSuccess(
          'বিতরণ সম্পন্ন স্ট্যাটাস সংরক্ষণে অ্যাডমিনের আপডেটেড firestore.rules পাবলিশ করা প্রয়োজন।'
        );
      } else {
        handleFirestoreError(err, OperationType.UPDATE, `schedules/${schedule.id}`);
      }
    }
  };

  const handleBroadcastScheduleNotification = async (schedule: DistributionSchedule) => {
    if (broadcastingScheduleId) return;
    setBroadcastingScheduleId(schedule.id);

    const itemsLines =
      schedule.items.length > 0
        ? schedule.items
            .map((i) => `• ${i.name} (${i.unit}): ${formatCurrency(i.price)}`)
            .join('\n')
        : '• নির্ধারিত পণ্য প্যাকেজ';

    const message = `বার: ${schedule.dayName}\nতারিখ: ${schedule.distributionDate} (${schedule.timeRange})\nস্থান: ${schedule.location}\n\nবিতরণযোগ্য পণ্য ও মূল্য:\n${itemsLines}\n\nসর্বমোট প্যাকেজ মূল্য: ${formatCurrency(schedule.totalPrice)}`;

    try {
      await setDoc(doc(collection(db, 'notifications')), {
        type: 'distribution_announcement',
        title: `পণ্য বিতরণ বিজ্ঞপ্তি: ${schedule.title}`,
        message,
        targetScope: 'all',
        targetEmail: '',
        scheduleId: schedule.id,
        createdBy: staffEmail,
        createdAt: serverTimestamp(),
      });

      await updateDoc(doc(db, 'schedules', schedule.id), {
        notificationSent: true,
        updatedAt: serverTimestamp(),
      });

      let smsNote = '';
      if (settings.smsGatewayEnabled && approvedUsers.length > 0) {
        const recipients = approvedUsers
          .filter((u) => !schedule.ward || !u.ward || u.ward.trim() === schedule.ward.trim())
          .map((u) => ({ phone: u.phone, name: u.name }));
        if (recipients.length > 0) {
          const smsRes = await sendSmsAndLog({
            recipients,
            message: `${settings.brandName}: ${schedule.title} (${schedule.distributionDate}, ${schedule.timeRange}) স্থান: ${schedule.location}। মোট: ${schedule.totalPrice} টাকা।`,
            purpose: 'schedule_alert',
            staffEmail,
            providerName: settings.smsProviderName,
          });
          if (smsRes.ok) {
            smsNote = ` এবং ${smsRes.count} জনকে SMS প্রেরিত/লগ হয়েছে।`;
          }
        }
      }

      showSuccess(`সব গ্রাহকের কাছে বিস্তারিত পণ্য ও মূল্যের নোটিফিকেশন পাঠানো হয়েছে${smsNote}`);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'notifications');
    } finally {
      setBroadcastingScheduleId(null);
    }
  };

  const handleSendCustomNotification = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customNotifTitle.trim() || !customNotifMsg.trim()) return;
    setCustomNotifSaving(true);
    try {
      const titleText = customNotifTitle.trim();
      const msgText = customNotifMsg.trim();
      await setDoc(doc(collection(db, 'notifications')), {
        type: 'distribution_announcement',
        title: titleText,
        message: msgText,
        targetScope: 'all',
        targetEmail: '',
        createdBy: staffEmail,
        createdAt: serverTimestamp(),
      });

      let smsNote = '';
      if (settings.smsGatewayEnabled && sendSmsOnNotif && approvedUsers.length > 0) {
        const smsRes = await sendSmsAndLog({
          recipients: approvedUsers.map((u) => ({ phone: u.phone, name: u.name })),
          message: `${titleText}: ${msgText}`,
          purpose: 'manual',
          staffEmail,
          providerName: settings.smsProviderName,
        });
        if (smsRes.ok) {
          smsNote = ` (${smsRes.count} নম্বরে SMS প্রেরিত/লগ হয়েছে)`;
        }
      }

      setCustomNotifTitle('');
      setCustomNotifMsg('');
      showSuccess(`সকল গ্রাহকের কাছে ঘোষণা পাঠানো হয়েছে${smsNote}।`);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'notifications');
    } finally {
      setCustomNotifSaving(false);
    }
  };

  const handleDeleteNotification = async (notifId: string) => {
    if (!notifId || deletingNotifId) return;
    setDeletingNotifId(notifId);
    try {
      await deleteDoc(doc(db, 'notifications', notifId));
      clearIds([notifId]);
      showSuccess('নোটিফিকেশনটি স্থায়ীভাবে মুছে ফেলা হয়েছে।');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `notifications/${notifId}`);
    } finally {
      setDeletingNotifId(null);
    }
  };

  const handleClearAllNotifications = async () => {
    if (notifications.length === 0 || clearingAllNotifs) return;
    setClearingAllNotifs(true);
    try {
      const ids = notifications.map((n) => n.id);
      for (let i = 0; i < ids.length; i += 400) {
        const chunk = ids.slice(i, i + 400);
        const batch = writeBatch(db);
        chunk.forEach((id) => {
          batch.delete(doc(db, 'notifications', id));
        });
        await batch.commit();
      }
      clearIds(ids);
      setConfirmClearNotifs(false);
      setNotifMenuOpen(false);
      showSuccess('সকল নোটিফিকেশন মুছে ফেলা হয়েছে।');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, 'notifications');
    } finally {
      setClearingAllNotifs(false);
    }
  };

  const beneficiaryByNid = useMemo(() => {
    const map = new Map<string, Beneficiary>();
    beneficiaries.forEach((b) => map.set(b.nidNumber, b));
    return map;
  }, [beneficiaries]);

  const availableReportMonths = useMemo(() => {
    const set = new Set<string>();
    set.add(new Date().toISOString().slice(0, 7));
    distributions.forEach((d) => {
      if (d.distributionDate?.length >= 7) {
        set.add(d.distributionDate.slice(0, 7));
      }
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [distributions]);

  const filteredReportDistributions = useMemo(() => {
    return areaDistributions.filter((d) => {
      if (reportDate && d.distributionDate !== reportDate) return false;
      const monthOk =
        reportMonth === 'all' || d.distributionDate.slice(0, 7) === reportMonth;
      if (!monthOk) return false;
      if (!reportWard) return true;
      const ben = beneficiaryByNid.get(d.nidNumber);
      return (ben?.ward || '').trim() === reportWard;
    });
  }, [areaDistributions, reportDate, reportMonth, reportWard, beneficiaryByNid]);

  const personalActivityLogs = useMemo(
    () =>
      auditLogs.filter(
        (l) => normalizeEmail(l.actorEmail) === normalizeEmail(staffEmail)
      ),
    [auditLogs, staffEmail]
  );

  const handleDownloadCsvReport = () => {
    const header = [
      'Schedule',
      'Date',
      'Ward',
      'Beneficiary',
      'NID',
      'CardNumber',
      'CollectorType',
      'CollectorName',
      'TotalPrice',
      'ConfirmedBy',
    ];
    const rows = filteredReportDistributions.map((d) => {
      const ben = beneficiaryByNid.get(d.nidNumber);
      return [
        `"${d.scheduleTitle}"`,
        d.distributionDate,
        `"${ben?.ward || ''}"`,
        `"${d.beneficiaryName}"`,
        d.nidNumber,
        d.cardNumber,
        d.collectedBy === 'nominee' ? 'Nominee' : 'Beneficiary',
        `"${d.collectorName || d.beneficiaryName}"`,
        String(d.totalPrice),
        d.confirmedByEmail,
      ];
    });
    const csvContent = `\uFEFF${[header.join(','), ...rows.map((r) => r.join(','))].join('\n')}`;
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const monthTag = reportMonth === 'all' ? 'all' : reportMonth;
    link.download = `subadmin-audit-${monthTag}${reportWard ? `-${reportWard}` : ''}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handlePrintMonthlyReport = () => {
    document.body.classList.add('printing-report');
    const cleanup = () => {
      document.body.classList.remove('printing-report');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    window.print();
    setTimeout(cleanup, 1200);
  };

  const darkInput =
    'w-full min-h-[42px] rounded-xl border border-cyan-400/30 bg-[#06122E]/95 px-3.5 py-2 text-sm text-white placeholder:text-slate-400 focus:border-cyan-300 focus:outline-none';

  const scheduleDateParts = useMemo(() => {
    if (!nextSchedule) return { day: '—', monthYear: 'নির্ধারিত নয়' };
    const [y, m, d] = nextSchedule.distributionDate.split('-');
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const mName = months[Math.max(0, Number(m) - 1)] || m;
    return { day: d || nextSchedule.distributionDate, monthYear: `${mName} ${y}` };
  }, [nextSchedule]);

  const displayOfficerName =
    officerName || (isAdminPreview ? 'অ্যাডমিন (সাব-অ্যাডমিন প্রিভিউ)' : 'সাব-অ্যাডমিন কর্মকর্তা');
  const displayWard = assignedWard || 'কেন্দ্রীয় বিতরণ ওয়ার্ড';

  return (
    <div className="admin-canvas-bg min-h-screen md:h-screen md:overflow-hidden text-slate-100 flex flex-col md:flex-row pb-16 md:pb-0">
      {/* Mobile Sidebar Backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/70 backdrop-blur-sm md:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Left Sidebar (Static on Tablet md+ & Desktop, Zero Scrollbar) */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-56 lg:w-60 flex-col justify-between border-r border-cyan-400/25 bg-gradient-to-b from-[#081942] via-[#06112E] to-[#040B1F] transition-transform duration-200 md:static md:h-screen md:translate-x-0 shrink-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex-1 flex flex-col min-h-0 overflow-y-auto">
          {/* Brand Header */}
          <div className="flex items-center justify-between gap-2 border-b border-cyan-400/20 px-3 py-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <div className="flex h-9 w-12 items-center justify-center rounded-xl bg-white p-1 border border-cyan-300/60 shadow-[0_0_16px_rgba(34,211,238,0.4)] shrink-0">
                <BrandMark className="h-full w-full" variant="cart" />
              </div>
              <div className="min-w-0">
                <p className="truncate text-xs font-bold tracking-tight text-white">
                  {settings.brandName}
                </p>
                <p className="truncate text-[9px] font-medium text-emerald-400">
                  {settings.brandSubtitle || 'সবার জন্য সাশ্রয়ী পণ্য'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 md:hidden cursor-pointer"
              aria-label="মেনু বন্ধ করুন"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Officer Profile Box */}
          <div className="mx-2 mt-1.5 rounded-xl border border-emerald-400/25 bg-gradient-to-br from-emerald-500/15 via-cyan-500/10 to-blue-600/15 px-2 py-1.5 text-center shrink-0">
            <SubAdminAvatarIllustration className="mx-auto h-9 w-9" />
            <p className="mt-0.5 truncate text-[11px] font-bold text-white leading-tight">{displayOfficerName}</p>
            <p className="truncate text-[9.5px] font-semibold text-emerald-300 leading-tight">
              সাব-অ্যাডমিন · {displayWard}
            </p>
          </div>

          {/* Navigation Links */}
          <nav className="space-y-0.5 px-2 py-1.5 text-[11px]">
            {[
              { id: 'overview' as const, label: t('হোম ড্যাশবোর্ড', 'Dashboard'), icon: Home },
              {
                id: 'requests' as const,
                label: t('নিবন্ধন অনুরোধ', 'Pending Requests'),
                icon: Clock,
                badge: pendingUsers.length,
                badgeTone: 'bg-gradient-to-r from-amber-500 to-rose-500',
              },
              { id: 'beneficiaries' as const, label: t('গ্রাহক ব্যবস্থাপনা', 'User Management'), icon: Users },
              { id: 'schedules' as const, label: t('বিতরণ নিয়ন্ত্রণ', 'Distribution Control'), icon: CalendarDays },
              { id: 'scanner' as const, label: t('QR স্ক্যান ও যাচাই', 'QR Scan & Verify'), icon: QrCode },
              { id: 'idcard' as const, label: t('আইডি কার্ড জেনারেটর', 'ID Card Generator'), icon: CreditCard },
              {
                id: 'notifications' as const,
                label: t('নোটিফিকেশন', 'Notifications'),
                icon: Bell,
                badge: unreadCount,
                badgeTone: 'bg-gradient-to-r from-rose-500 to-pink-600',
              },
              { id: 'products' as const, label: t('পণ্য ও মূল্য', 'Products & Price'), icon: Package },
              { id: 'history' as const, label: t('রিপোর্ট ও ইতিহাস', 'Reports & History'), icon: BarChart3 },
              { id: 'support' as const, label: t('সহায়তা ও গাইডলাইন', 'Help & Support'), icon: Headphones },
            ].map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-agent-tab={item.id}
                  onClick={() =>
                    navigateTo(
                      item.id,
                      item.id === 'requests' ? 'pending' : item.id === 'beneficiaries' ? 'all' : undefined
                    )
                  }
                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1 font-medium transition-all cursor-pointer ${
                    isActive
                      ? 'btn-3d-blue font-semibold text-white'
                      : 'text-slate-300 hover:bg-white/5 hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <Icon className={`h-3.5 w-3.5 shrink-0 ${isActive ? 'text-white' : 'text-cyan-300'}`} />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.badge !== undefined && item.badge > 0 && (
                    <span
                      className={`rounded-full px-1.5 py-0.5 font-mono text-[9px] font-bold text-white shadow-sm tabular-nums shrink-0 ${item.badgeTone}`}
                    >
                      {item.badge > 99 ? '99+' : item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Bottom PWA + Logout + Status */}
        <div className="border-t border-cyan-400/20 p-2 space-y-1.5 shrink-0">
          <PWAInstallButton variant="glow" />
          <button
            type="button"
            onClick={onLogout}
            className="flex w-full min-h-[30px] items-center justify-center gap-1.5 rounded-xl border border-rose-400/35 bg-[#121636] px-2.5 py-1 text-[11px] font-semibold text-rose-100 hover:bg-rose-950/50 transition-colors cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5 text-rose-400" />
            <span>{t('লগআউট', 'Logout')}</span>
          </button>
          <div className="rounded-lg border border-emerald-400/25 bg-emerald-500/10 px-2.5 py-1 flex items-center gap-1.5 text-[10px] text-emerald-200">
            <span className="h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_8px_#34D399]" />
            <span className="truncate">সিস্টেম সক্রিয় · {staffEmail}</span>
          </div>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex flex-1 flex-col min-w-0 md:h-screen md:overflow-hidden">
        {/* Top Utility Header */}
        <header className="sticky top-0 z-30 border-b border-cyan-400/25 bg-[#06122F]/90 backdrop-blur-xl shrink-0">
          <div className="flex h-11 items-center justify-between gap-2.5 px-3 md:px-4">
            <div className="flex items-center gap-2 flex-1 min-w-0">
              <button
                type="button"
                data-agent-menu="true"
                onClick={() => setSidebarOpen(true)}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-cyan-400/30 bg-[#0D1E45] text-slate-200 hover:bg-sky-900/50 md:hidden shrink-0 cursor-pointer"
                aria-label="মেনু খুলুন"
              >
                <Menu className="h-4 w-4" />
              </button>

              <form onSubmit={handleGlobalSearchSubmit} className="relative flex-1 max-w-md">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-cyan-300" />
                <input
                  type="text"
                  value={globalSearch}
                  onFocus={() => setGlobalSearchOpen(true)}
                  onBlur={() => setTimeout(() => setGlobalSearchOpen(false), 160)}
                  onChange={(e) => {
                    setGlobalSearch(e.target.value);
                    setGlobalSearchOpen(true);
                  }}
                  placeholder={t('গ্রাহক, কার্ড, NID বা ফোন খুঁজুন...', 'Search user, card, NID or phone...')}
                  className="w-full h-8 rounded-full border border-cyan-400/35 bg-[#0A1A42]/95 pl-8 pr-[76px] py-1 text-xs text-white placeholder:text-slate-400 focus:border-cyan-300 focus:outline-none"
                />
                {globalSearch && (
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setGlobalSearch('');
                      setGlobalSearchOpen(false);
                    }}
                    aria-label="সার্চ মুছুন"
                    className="absolute right-[54px] top-1/2 -translate-y-1/2 flex h-5 w-5 items-center justify-center rounded-full text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
                <button
                  type="submit"
                  className="absolute right-1 top-1/2 -translate-y-1/2 inline-flex h-6 items-center gap-1 rounded-full bg-cyan-500/90 hover:bg-cyan-400 px-2.5 text-[11px] font-bold text-[#041029] transition cursor-pointer"
                >
                  <span>{t('সার্চ', 'Go')}</span>
                </button>

                {globalSearchOpen && globalSearch.trim().length > 0 && (
                  <div className="absolute left-0 right-0 top-full mt-1.5 z-50 overflow-hidden rounded-2xl border border-cyan-400/40 bg-[#071538]/98 shadow-[0_18px_45px_rgba(2,8,28,0.85)] backdrop-blur-xl">
                    <div className="flex items-center justify-between border-b border-cyan-400/20 px-3 py-1.5 text-[11px] text-cyan-200">
                      <span>
                        তাৎক্ষণিক ফলাফল: <strong>{globalSearchMatches.length}</strong> জন
                        {matchAndRankBeneficiaries(areaBeneficiaries, globalSearch).length > 8
                          ? ` (মোট ${matchAndRankBeneficiaries(areaBeneficiaries, globalSearch).length})`
                          : ''}
                      </span>
                      <span className="text-[10px] text-slate-400">Enter / সার্চ চাপুন</span>
                    </div>
                    {globalSearchMatches.length === 0 ? (
                      <div className="px-3 py-3 text-center text-xs text-slate-400">
                        “{globalSearch.trim()}” দিয়ে আপনার এলাকায় কোনো গ্রাহক পাওয়া যায়নি
                      </div>
                    ) : (
                      <div className="max-h-72 overflow-y-auto divide-y divide-cyan-400/10">
                        {globalSearchMatches.slice(0, 6).map((b) => {
                          const statusBadge = b.isSuspended
                            ? { label: 'স্থগিত', cls: 'bg-rose-500/20 text-rose-200 border-rose-400/35' }
                            : b.status === 'approved'
                              ? { label: 'অনুমোদিত', cls: 'bg-emerald-500/20 text-emerald-200 border-emerald-400/35' }
                              : b.status === 'rejected'
                                ? { label: 'বাতিল', cls: 'bg-rose-500/20 text-rose-200 border-rose-400/35' }
                                : { label: 'অপেক্ষমাণ', cls: 'bg-amber-500/20 text-amber-200 border-amber-400/35' };
                          return (
                            <button
                              key={b.nidNumber}
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => {
                                setSearchQuery(b.nidNumber);
                                setGlobalSearch(b.cardNumber || b.nidNumber);
                                setBenSearchCommitted(true);
                                setBenSearchDropdownOpen(false);
                                setGlobalSearchOpen(false);
                                setStatusFilter('all');
                                setBenSubView('list');
                                setActiveTab('beneficiaries');
                              }}
                              className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-cyan-500/15 transition cursor-pointer"
                            >
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-xs font-semibold text-white">
                                  {b.name}
                                </p>
                                <p className="truncate text-[10px] text-slate-300">
                                  কার্ড: {b.cardNumber || '—'} • NID: {b.nidNumber} • {b.phone}
                                  {b.ward ? ` • ওয়ার্ড ${b.ward}` : ''}
                                </p>
                              </div>
                              <span
                                className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${statusBadge.cls}`}
                              >
                                {statusBadge.label}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                    <button
                      type="submit"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        setSearchQuery(globalSearch.trim());
                        setBenSearchCommitted(true);
                        setBenSearchDropdownOpen(false);
                        setGlobalSearchOpen(false);
                        setStatusFilter('all');
                        setBenSubView('list');
                        setActiveTab('beneficiaries');
                      }}
                      className="flex w-full items-center justify-center gap-1.5 border-t border-cyan-400/25 bg-cyan-500/15 px-3 py-2 text-[11px] font-semibold text-cyan-200 hover:bg-cyan-500/25 cursor-pointer"
                    >
                      <Search className="h-3 w-3" />
                      <span>সকল ফলাফল দেখুন (সার্চ করুন)</span>
                    </button>
                  </div>
                )}
              </form>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {isAdminPreview && onExitPreview && (
                <button
                  type="button"
                  onClick={onExitPreview}
                  className="inline-flex h-8 items-center gap-1 rounded-xl border border-amber-400/55 bg-amber-500/25 px-2.5 py-1 text-[11px] font-semibold text-amber-100 hover:bg-amber-500/35 whitespace-nowrap cursor-pointer"
                >
                  <ArrowLeft className="h-3 w-3" />
                  <span>অ্যাডমিন প্যানেলে ফিরুন</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => navigateTo('scanner')}
                className="btn-3d-emerald hidden sm:inline-flex h-7 items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold text-white whitespace-nowrap cursor-pointer"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>{t('সাব-অ্যাডমিন প্যানেল', 'Sub Admin Panel')}</span>
              </button>

              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    const next = !notifMenuOpen;
                    setNotifMenuOpen(next);
                    if (next) markAllAsRead();
                  }}
                  className="relative flex h-8 w-8 items-center justify-center rounded-lg border border-cyan-400/35 bg-[#0D1D48] text-slate-200 hover:bg-sky-900/50 cursor-pointer"
                  aria-label="নোটিফিকেশন"
                >
                  <Bell className="h-4 w-4 text-cyan-300" />
                  {unreadCount > 0 && (
                    <span className="absolute -right-1 -top-1 flex h-4 min-w-[15px] items-center justify-center rounded-full bg-gradient-to-r from-rose-500 to-red-600 px-1 font-mono text-[9px] font-bold text-white">
                      {unreadCount > 9 ? '9+' : unreadCount}
                    </span>
                  )}
                </button>

                {notifMenuOpen && (
                  <div className="glass-card-3d absolute right-0 mt-2 w-80 rounded-2xl p-3.5 shadow-2xl z-50">
                    <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-700/60">
                      <span className="text-xs font-bold text-white">সাম্প্রতিক নোটিফিকেশন</span>
                      <div className="flex items-center gap-2">
                        {notifications.length > 0 && (
                          <button
                            type="button"
                            disabled={clearingAllNotifs}
                            onClick={handleClearAllNotifications}
                            className="text-[11px] font-semibold text-rose-300 hover:text-rose-200 hover:underline cursor-pointer"
                          >
                            {clearingAllNotifs ? 'মুছছে...' : 'সব মুছুন'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            markAllAsRead();
                            setNotifMenuOpen(false);
                            navigateTo('notifications');
                          }}
                          className="text-xs text-cyan-300 hover:underline cursor-pointer"
                        >
                          সব দেখুন
                        </button>
                      </div>
                    </div>
                    <div className="mt-2 max-h-60 overflow-y-auto divide-y divide-slate-800">
                      {notifications.length === 0 ? (
                        <p className="py-4 text-center text-xs text-slate-400">
                          কোনো নোটিফিকেশন নেই
                        </p>
                      ) : (
                        notifications.slice(0, 5).map((n) => (
                          <div
                            key={n.id}
                            className="flex items-start gap-1.5 py-2 hover:bg-white/5 rounded-lg px-1"
                          >
                            <button
                              type="button"
                              onClick={() => {
                                markOneAsRead(n.id);
                                setNotifMenuOpen(false);
                                navigateTo('notifications');
                              }}
                              className="flex-1 min-w-0 text-left text-xs cursor-pointer"
                            >
                              <div className="flex items-center justify-between gap-1.5">
                                <p className="font-semibold text-white truncate">{n.title}</p>
                                {isUnread(n.id) && (
                                  <span className="h-2 w-2 rounded-full bg-rose-400 shrink-0" />
                                )}
                              </div>
                              <p className="mt-0.5 line-clamp-2 text-slate-300">{n.message}</p>
                            </button>
                            <button
                              type="button"
                              disabled={deletingNotifId === n.id}
                              onClick={() => handleDeleteNotification(n.id)}
                              title="নোটিফিকেশন মুছুন"
                              aria-label="নোটিফিকেশন মুছুন"
                              className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-rose-400/25 bg-rose-500/10 text-rose-300 hover:bg-rose-500/25 disabled:opacity-50 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={toggleLang}
                className="hidden sm:inline-flex h-8 items-center gap-1 rounded-lg border border-cyan-400/35 bg-[#0D1D48] px-2.5 py-1 text-xs font-medium text-slate-100 hover:bg-sky-900/40 cursor-pointer"
              >
                <Globe className="h-3.5 w-3.5 text-cyan-400" />
                <span>{lang === 'bn' ? 'বাংলা' : 'EN'}</span>
                <ChevronDown className="h-3 w-3 text-slate-400" />
              </button>
            </div>
          </div>
        </header>

        {/* Main Workspace: Single-Screen Fit on Tablet & Desktop for Overview, Scrollable on Mobile or Sub-pages */}
        <main
          className={`flex-1 min-h-0 px-3 py-2 md:px-3.5 md:py-2 flex flex-col gap-2 ${
            activeTab === 'overview' ? 'md:overflow-hidden' : 'overflow-y-auto'
          }`}
        >
          {feedbackBanner && (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-400/50 bg-gradient-to-r from-emerald-500/30 to-cyan-500/25 px-3 py-1.5 text-xs font-medium text-emerald-100 shadow-lg shrink-0">
              <span>{feedbackBanner}</span>
              <button
                type="button"
                onClick={() => setFeedbackBanner(null)}
                className="text-emerald-200 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          {/* ========================================================== */}
          {/* OVERVIEW HOME (Matches Neon Sub-Admin Reference Image)     */}
          {/* ========================================================== */}
          {activeTab === 'overview' && (
            <div className="flex flex-col gap-2.5 md:flex-1 md:min-h-0 md:grid md:grid-rows-[auto_auto_minmax(0,1.02fr)_minmax(0,0.98fr)] md:gap-2">
              {/* Row 1: Luminous Emerald-Cyan-Blue Hero Banner */}
              <div className="hero-emerald-aurora relative overflow-hidden rounded-2xl px-4 py-2 md:px-5 md:py-1.5">
                <div className="relative z-10 flex flex-col justify-between gap-2 md:flex-row md:items-center">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="orb-3d-cyan hidden sm:flex h-10 w-10 items-center justify-center rounded-2xl text-white shrink-0">
                      <Users className="h-5 w-5" />
                    </div>
                    <div className="min-w-0">
                      <h1 className="truncate text-base font-bold tracking-tight text-white md:text-lg drop-shadow">
                        {t('স্বাগতম,', 'Welcome Back,')} {displayOfficerName}!
                      </h1>
                      <p className="truncate text-[11px] text-cyan-100/90">
                        {t(
                          'গ্রাহক যাচাই, QR উপস্থিতি কনফার্ম ও ন্যায্য মূল্যের পণ্য বিতরণ নিয়ন্ত্রণ',
                          'Manage Users, Verify Attendance & Distribute Fair Products'
                        )}
                      </p>
                    </div>
                  </div>

                  {/* Desktop Dedicated AI Bot Dock Slot */}
                  <div
                    data-voice-agent-slot="true"
                    data-voice-slot-variant="desktop"
                    className="hidden lg:flex items-center justify-center shrink-0 mx-1 xl:mx-2"
                  />

                  <div className="flex items-center justify-between gap-2 md:justify-end shrink-0">
                    <div className="hidden md:block">
                      <TruckDistributionBannerIllustration className="h-[66px] w-32 xl:h-[74px] xl:w-48" />
                    </div>
                    <div className="flex flex-col items-start md:items-end gap-1 min-w-0">
                      <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-emerald-300/60 bg-emerald-500/25 px-3 py-1 text-[11px] font-semibold text-emerald-100 truncate shadow-[0_0_16px_rgba(16,185,129,0.35)]">
                        <MapPin className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
                        <span className="truncate">এলাকা: {displayWard}{dealerName ? ` (${dealerName})` : ''}</span>
                      </span>
                      {typeof beneficiaryQuota === 'number' && beneficiaryQuota > 0 && (
                        <span
                          title={stockQuotaNote || 'ওয়ার্ড গ্রাহক কোটা'}
                          className="inline-flex items-center gap-1.5 rounded-full border border-cyan-300/50 bg-cyan-500/20 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-cyan-100 whitespace-nowrap"
                        >
                          কোটা:{' '}
                          {beneficiaries.filter(
                            (b) => !assignedWard || (b.ward || '').trim() === assignedWard.trim()
                          ).length}{' '}
                          / {beneficiaryQuota}
                        </span>
                      )}
                    </div>
                    {/* Mobile Dedicated AI Bot Dock Slot */}
                    <div
                      data-voice-agent-slot="true"
                      data-voice-slot-variant="mobile"
                      className="hidden min-[340px]:flex sm:hidden items-center justify-end shrink-0"
                    />
                  </div>
                </div>
              </div>

              {/* Row 2: 4 Vibrant 3D Colored KPI Cards (Crisp Non-Truncating Labels) */}
              <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
                <button
                  type="button"
                  onClick={() => navigateTo('beneficiaries', 'all')}
                  className="kpi-3d-blue text-left rounded-2xl px-3 py-1.5 transition-transform hover:-translate-y-0.5 cursor-pointer overflow-hidden"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="orb-3d-blue flex h-8 w-8 items-center justify-center rounded-full text-white shrink-0">
                        <Users className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-[10.5px] font-medium text-sky-100">
                          {t('এলাকার গ্রাহক', 'Area Users')}
                        </p>
                        <p className="font-mono text-lg font-bold text-white tabular-nums leading-tight">
                          {areaBeneficiaries.length}
                        </p>
                        <p className="truncate text-[9px] text-sky-100/80">
                          অনুমোদিত: {approvedUsers.length} · সংশোধন: {correctionUsersCount}
                        </p>
                      </div>
                    </div>
                    <svg viewBox="0 0 80 30" className="hidden xl:block h-7 w-14 shrink-0" aria-hidden="true">
                      <path d="M2 26 Q 16 14, 30 20 T 58 10 T 78 4" fill="none" stroke="#BAE6FD" strokeWidth="2.5" strokeLinecap="round" />
                    </svg>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => navigateTo('history')}
                  className="kpi-3d-emerald text-left rounded-2xl px-3 py-1.5 transition-transform hover:-translate-y-0.5 cursor-pointer overflow-hidden"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="orb-3d-emerald flex h-8 w-8 items-center justify-center rounded-full text-white shrink-0">
                        <CheckCircle2 className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-[10.5px] font-medium text-emerald-100">
                          {t('আজকের বিতরণ / উপস্থিতি', "Today's Attendance")}
                        </p>
                        <p className="font-mono text-lg font-bold text-white tabular-nums leading-tight">
                          {todayDistributionsCount}
                        </p>
                        <p className="truncate text-[9px] text-emerald-100/80">
                          মোট সম্পন্ন: {areaDistributions.length} জন
                        </p>
                      </div>
                    </div>
                    <svg viewBox="0 0 80 30" className="hidden xl:block h-7 w-14 shrink-0" aria-hidden="true">
                      <path d="M2 24 Q 20 18, 34 19 T 60 8 T 78 4" fill="none" stroke="#A7F3D0" strokeWidth="2.5" strokeLinecap="round" />
                    </svg>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => navigateTo('requests', 'pending')}
                  className="kpi-3d-amber text-left rounded-2xl px-3 py-1.5 transition-transform hover:-translate-y-0.5 cursor-pointer overflow-hidden"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="orb-3d-amber flex h-8 w-8 items-center justify-center rounded-full text-white shrink-0">
                        <Clock className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-[10.5px] font-medium text-amber-100">
                          {t('ওয়েটিং লিস্ট', 'Pending')}
                        </p>
                        <p className="font-mono text-lg font-bold text-white tabular-nums leading-tight">
                          {pendingUsers.length}
                        </p>
                        <p className="truncate text-[9px] text-amber-100/80">
                          {settings.adminOnlyFinalApproval ? 'চূড়ান্ত: অ্যাডমিন' : 'যাচাইযোগ্য'}
                        </p>
                      </div>
                    </div>
                    <svg viewBox="0 0 80 30" className="hidden xl:block h-7 w-14 shrink-0" aria-hidden="true">
                      <path d="M2 22 Q 18 11, 32 18 T 58 11 T 78 5" fill="none" stroke="#FEF08A" strokeWidth="2.5" strokeLinecap="round" />
                    </svg>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => navigateTo('schedules')}
                  className="kpi-3d-violet text-left rounded-2xl px-3 py-1.5 transition-transform hover:-translate-y-0.5 cursor-pointer overflow-hidden"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="orb-3d-violet flex h-8 w-8 items-center justify-center rounded-full text-white shrink-0">
                        <Package className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-[10.5px] font-medium text-violet-100">
                          {t('সম্পন্ন / আসন্ন দফা', 'Completed / Upcoming')}
                        </p>
                        <p className="font-mono text-lg font-bold text-white tabular-nums leading-tight">
                          {completedSchedulesCount} / {upcomingSchedulesCount}
                        </p>
                        <p className="truncate text-[9px] text-violet-100/80">
                          মোট সময়সূচি: {areaSchedules.length}
                        </p>
                      </div>
                    </div>
                    <svg viewBox="0 0 80 30" className="hidden xl:block h-7 w-14 shrink-0" aria-hidden="true">
                      <path d="M2 25 Q 20 19, 36 13 T 60 10 T 78 4" fill="none" stroke="#E9D5FF" strokeWidth="2.5" strokeLinecap="round" />
                    </svg>
                  </div>
                </button>
              </div>

              {/* Row 3 (5 : 3 : 4): Pending Requests Sub-Table | QR Scanner Target | Distribution Schedule & Lock Toggle */}
              <div className="grid grid-cols-1 gap-2 lg:grid-cols-[5fr_3fr_4fr] md:min-h-0">
                {/* Col 1 (5): Pending Registration Requests Table with inline Approve / Reject */}
                <div className="glass-card-3d rounded-2xl p-2.5 grid grid-rows-[auto_minmax(0,1fr)] gap-1 min-h-0 overflow-hidden">
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <h2 className="flex items-center gap-1.5 text-xs font-bold text-white truncate">
                      <Users className="h-3.5 w-3.5 text-cyan-300 shrink-0" />
                      <span className="truncate">
                        {t('নিবন্ধন অনুরোধ (Waiting List)', 'Pending Registration Requests')}
                      </span>
                    </h2>
                    <button
                      type="button"
                      onClick={() => navigateTo('requests', 'pending')}
                      className="text-[10px] font-semibold text-cyan-300 hover:underline cursor-pointer whitespace-nowrap shrink-0"
                    >
                      সব দেখুন →
                    </button>
                  </div>

                  <div className="min-h-0 overflow-hidden flex flex-col justify-between">
                    <table className="w-full text-left text-[10px] table-fixed">
                      <thead>
                        <tr className="border-b border-cyan-400/20 text-cyan-200/80">
                          <th className="w-6 py-1 pr-1 font-semibold">#</th>
                          <th className="py-1 pr-1.5 font-semibold">নাম</th>
                          <th className="py-1 pr-1.5 font-semibold hidden lg:table-cell">NID নম্বর</th>
                          <th className="py-1 pr-1.5 font-semibold">ফোন</th>
                          <th className="w-24 py-1 text-right font-semibold">অ্যাকশন</th>
                        </tr>
                      </thead>
                      {pendingUsers.length > 0 && (
                        <tbody className="divide-y divide-slate-800/70">
                          {pendingUsers.slice(0, 4).map((u, idx) => (
                            <tr key={u.nidNumber} className="hover:bg-white/[0.03]">
                              <td className="py-1 pr-1 font-mono text-slate-400">{idx + 1}</td>
                              <td className="py-1 pr-1.5 font-semibold text-white truncate">{u.name}</td>
                              <td className="py-1 pr-1.5 font-mono text-slate-300 tabular-nums truncate hidden lg:table-cell">
                                {u.nidNumber}
                              </td>
                              <td className="py-1 pr-1.5 font-mono text-slate-300 tabular-nums truncate">
                                {u.phone}
                              </td>
                              <td className="py-1 text-right whitespace-nowrap space-x-1">
                                {canApproveNow ? (
                                  <button
                                    type="button"
                                    onClick={() => handleApproveBeneficiary(u)}
                                    className="btn-3d-emerald rounded px-1.5 py-0.5 text-[9px] font-semibold text-white cursor-pointer"
                                  >
                                    এপ্রুভ
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setProfileDetailUser(u)}
                                    className="rounded border border-cyan-400/40 bg-cyan-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-cyan-200 cursor-pointer"
                                  >
                                    যাচাই
                                  </button>
                                )}
                                {canRejectNow && (
                                  <button
                                    type="button"
                                    onClick={() => setRejectTarget(u)}
                                    className="rounded bg-rose-600/85 px-1.5 py-0.5 text-[9px] font-semibold text-white hover:bg-rose-500 cursor-pointer"
                                  >
                                    বাতিল
                                  </button>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      )}
                    </table>

                    {pendingUsers.length === 0 && (
                      <div className="my-auto flex flex-col items-center justify-center py-2 text-center space-y-1.5">
                        <p className="text-[10.5px] text-slate-300">
                          বর্তমানে কোনো অপেক্ষমান (Waiting List) আবেদন নেই।
                        </p>
                        <button
                          type="button"
                          onClick={() => navigateTo('beneficiaries', 'all', true)}
                          className="btn-3d-emerald inline-flex items-center gap-1 rounded-lg px-3 py-1 text-[10.5px] font-semibold text-white cursor-pointer"
                        >
                          <UserPlus className="h-3 w-3" />
                          <span>নতুন গ্রাহক যোগ করুন</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {/* Col 2 (3): QR Scanner - Verify Attendance Target Card */}
                <div className="glass-card-cyan rounded-2xl p-2.5 grid grid-rows-[auto_minmax(0,1fr)_auto] gap-1 items-center text-center min-h-0 overflow-hidden">
                  <div className="flex w-full items-center justify-center gap-1.5 min-w-0">
                    <QrCode className="h-3.5 w-3.5 text-cyan-300 shrink-0" />
                    <h2 className="text-xs font-bold text-white truncate">
                      {t('QR স্ক্যান ও উপস্থিতি', 'QR Scanner - Verify')}
                    </h2>
                  </div>

                  <div className="flex flex-col items-center justify-center min-h-0">
                    <div className="relative flex h-20 w-20 xl:h-24 xl:w-24 items-center justify-center rounded-2xl border border-cyan-300/70 bg-[#051232]/90 p-2 shadow-[0_0_22px_rgba(34,211,238,0.45)]">
                      {/* Neon Cyan L-Corner Scanner Brackets */}
                      <span className="pointer-events-none absolute -left-0.5 -top-0.5 h-3.5 w-3.5 rounded-tl-lg border-l-[2.5px] border-t-[2.5px] border-cyan-300" />
                      <span className="pointer-events-none absolute -right-0.5 -top-0.5 h-3.5 w-3.5 rounded-tr-lg border-r-[2.5px] border-t-[2.5px] border-cyan-300" />
                      <span className="pointer-events-none absolute -bottom-0.5 -left-0.5 h-3.5 w-3.5 rounded-bl-lg border-b-[2.5px] border-l-[2.5px] border-cyan-300" />
                      <span className="pointer-events-none absolute -bottom-0.5 -right-0.5 h-3.5 w-3.5 rounded-br-lg border-b-[2.5px] border-r-[2.5px] border-cyan-300" />

                      <div className="rounded-lg bg-white p-1 shadow-inner">
                        <QRCodeSVG
                          value={
                            activePreviewBeneficiary
                              ? buildQrPayload(activePreviewBeneficiary.qrToken)
                              : 'FAIRPRICE-VERIFY-SCANNER-READY'
                          }
                          size={64}
                          level="H"
                          bgColor="#FFFFFF"
                          fgColor="#0F172A"
                          className="h-14 w-14 xl:h-[68px] xl:w-[68px]"
                        />
                      </div>

                      {/* Glowing Emerald Laser Scan Beam */}
                      <span className="pointer-events-none absolute left-1.5 right-1.5 top-1/2 h-[2.5px] -translate-y-1/2 rounded-full bg-gradient-to-r from-transparent via-emerald-400 to-transparent shadow-[0_0_12px_#10B981]" />
                    </div>
                    <p className="mt-1 text-[9.5px] text-cyan-100/90 leading-tight line-clamp-2">
                      উপস্থিতি কনফার্ম করতে QR কোড স্ক্যান করুন
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => navigateTo('scanner')}
                    className="btn-3d-emerald inline-flex w-full min-h-[28px] items-center justify-center gap-1.5 rounded-xl px-3 py-1 text-[11px] font-semibold text-white cursor-pointer shrink-0 whitespace-nowrap"
                  >
                    <ScanLine className="h-3.5 w-3.5 shrink-0" />
                    <span>{t('এখনই স্ক্যান করুন', 'Scan Now')}</span>
                  </button>
                </div>

                {/* Col 3 (4): Distribution Schedule + Lock/Unlock Switch */}
                <div className="glass-card-3d rounded-2xl p-2.5 grid grid-rows-[auto_minmax(0,1fr)] gap-1 min-h-0 overflow-hidden">
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <h2 className="flex items-center gap-1.5 text-xs font-bold text-white truncate">
                      <CalendarDays className="h-3.5 w-3.5 text-cyan-300 shrink-0" />
                      <span className="truncate">{t('বিতরণ সময়সূচি', 'Distribution Schedule')}</span>
                    </h2>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {nextSchedule && (
                        <span
                          className={`rounded-full px-2 py-0.5 text-[9px] font-semibold whitespace-nowrap ${
                            nextSchedule.isLocked
                              ? 'bg-amber-500/25 text-amber-200 border border-amber-400/40'
                              : 'btn-3d-emerald text-white'
                          }`}
                        >
                          {nextSchedule.isLocked ? 'লক করা' : 'আজ সক্রিয়'}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => navigateTo('schedules')}
                        className="text-[10px] font-semibold text-cyan-300 hover:underline cursor-pointer whitespace-nowrap"
                      >
                        সব →
                      </button>
                    </div>
                  </div>

                  {nextSchedule ? (
                    <div className="flex flex-col justify-between gap-1.5 min-h-0">
                      <div className="flex items-center gap-2 min-w-0 my-auto">
                        <div className="btn-3d-blue flex h-12 w-12 xl:h-14 xl:w-13 flex-col items-center justify-center rounded-xl border border-cyan-300/45 px-1 text-center shrink-0">
                          <span className="font-mono text-base xl:text-lg font-extrabold text-white leading-none tabular-nums">
                            {scheduleDateParts.day}
                          </span>
                          <span className="mt-0.5 text-[8.5px] font-semibold text-cyan-100 leading-none">
                            {scheduleDateParts.monthYear}
                          </span>
                        </div>
                        <div className="min-w-0 flex-1 space-y-0.5 text-[10px]">
                          <p className="font-bold text-white truncate leading-tight">{nextSchedule.title}</p>
                          <p className="text-slate-200 truncate leading-tight">সময়: {nextSchedule.timeRange}</p>
                          <p className="flex items-center gap-1 text-slate-300 truncate leading-tight">
                            <MapPin className="h-3 w-3 text-cyan-300 shrink-0" />
                            <span className="truncate">{nextSchedule.location}</span>
                          </p>
                          <p className="font-mono font-bold text-emerald-300 tabular-nums truncate leading-tight">
                            মোট প্যাকেজ: {formatCurrency(nextSchedule.totalPrice)}
                          </p>
                        </div>
                      </div>

                      {/* Lock/Unlock Strip (Restricted by default per 2.5 unless Admin grants canManageScheduleLock) */}
                      <div className="flex items-center justify-between gap-1.5 rounded-xl border border-emerald-400/35 bg-[#07193B] px-2 py-1 shrink-0">
                        {canLockScheduleNow ? (
                          <button
                            type="button"
                            onClick={() => handleToggleScheduleLock(nextSchedule)}
                            className="flex flex-1 items-center justify-between gap-1.5 text-left cursor-pointer min-w-0"
                          >
                            <span className="flex items-center gap-1 text-[10px] font-semibold truncate">
                              {nextSchedule.isLocked ? (
                                <>
                                  <Lock className="h-3 w-3 text-amber-300 shrink-0" />
                                  <span className="text-amber-200 truncate">দিন লক করা</span>
                                </>
                              ) : (
                                <>
                                  <Unlock className="h-3 w-3 text-emerald-300 shrink-0" />
                                  <span className="text-emerald-200 truncate">দিন আনলক</span>
                                </>
                              )}
                            </span>
                            <span
                              className={`inline-flex h-4 w-7 items-center rounded-full p-0.5 transition-colors shrink-0 ${
                                nextSchedule.isLocked ? 'bg-slate-600 justify-start' : 'bg-emerald-500 justify-end'
                              }`}
                            >
                              <span className="h-3 w-3 rounded-full bg-white shadow" />
                            </span>
                          </button>
                        ) : (
                          <span className="flex flex-1 items-center gap-1 text-[9.5px] font-semibold text-amber-200 truncate">
                            {nextSchedule.isLocked ? (
                              <Lock className="h-3 w-3 text-amber-300 shrink-0" />
                            ) : (
                              <Unlock className="h-3 w-3 text-emerald-300 shrink-0" />
                            )}
                            <span className="truncate">
                              {nextSchedule.isLocked ? 'লক (অ্যাডমিন নিয়ন্ত্রিত)' : 'আনলক (স্ক্যান চালু)'}
                            </span>
                          </span>
                        )}
                        {canSendNotifNow && (
                          <button
                            type="button"
                            disabled={broadcastingScheduleId === nextSchedule.id}
                            onClick={() => handleBroadcastScheduleNotification(nextSchedule)}
                            className="btn-3d-blue rounded-lg px-2 py-1 text-[10px] font-semibold text-white shrink-0 whitespace-nowrap cursor-pointer"
                          >
                            {broadcastingScheduleId === nextSchedule.id ? '...' : 'নোটিস'}
                          </button>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="my-auto py-3 text-center text-[10.5px] text-slate-300">
                      কোনো বিতরণ সময়সূচি এখনো তৈরি হয়নি।
                    </div>
                  )}
                </div>
              </div>

              {/* Row 4 (4 : 5 : 3): Products & Price Mini-Table | Distribution Reports Chart | Quick Tools */}
              <div className="grid grid-cols-1 gap-2 lg:grid-cols-[4fr_5fr_3fr] md:min-h-0">
                {/* Col 1 (4): Products & Price Mini-Table */}
                <div className="glass-card-emerald rounded-2xl p-2.5 grid grid-rows-[auto_minmax(0,1fr)] gap-1 min-h-0 overflow-hidden">
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <h2 className="flex items-center gap-1.5 text-xs font-bold text-white truncate">
                      <Package className="h-3.5 w-3.5 text-amber-300 shrink-0" />
                      <span className="truncate">{t('পণ্য ও ন্যায্য দর', 'Products & Price')}</span>
                    </h2>
                    <button
                      type="button"
                      onClick={() => navigateTo('products')}
                      className="text-[10px] font-semibold text-cyan-300 hover:underline cursor-pointer whitespace-nowrap shrink-0"
                    >
                      সব দেখুন →
                    </button>
                  </div>

                  <div className="min-h-0 overflow-hidden flex flex-col justify-between">
                    <table className="w-full text-left text-[10px] table-fixed">
                      <thead>
                        <tr className="border-b border-emerald-400/20 text-emerald-200/80">
                          <th className="py-1 pr-1.5 font-semibold">পণ্য</th>
                          <th className="w-16 py-1 pr-1.5 font-semibold">দর (৳)</th>
                          <th className="w-14 py-1 pr-1 font-semibold">অবস্থা</th>
                          <th className="w-9 py-1 text-right font-semibold">দেখুন</th>
                        </tr>
                      </thead>
                      {activeProducts.length > 0 && (
                        <tbody className="divide-y divide-slate-800/70">
                          {activeProducts.slice(0, 3).map((p, idx) => (
                            <tr key={p.id} className="hover:bg-white/[0.03]">
                              <td className="py-1 pr-1.5">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <Product3DPackIllustration name={p.name} index={idx} className="h-5 w-5 shrink-0" />
                                  <span className="font-semibold text-white truncate">{p.name}</span>
                                </div>
                              </td>
                              <td className="py-1 pr-1.5 font-mono font-bold text-emerald-300 tabular-nums whitespace-nowrap">
                                {formatCurrency(p.fairPrice)}
                              </td>
                              <td className="py-1 pr-1">
                                <span className="rounded bg-emerald-500/25 px-1.5 py-0.5 text-[8.5px] font-semibold text-emerald-200 whitespace-nowrap">
                                  সক্রিয়
                                </span>
                              </td>
                              <td className="py-1 text-right">
                                <button
                                  type="button"
                                  onClick={() => navigateTo('products')}
                                  className="rounded bg-blue-500/30 p-1 text-cyan-200 hover:bg-blue-500/50 cursor-pointer"
                                  aria-label="পণ্য দেখুন"
                                >
                                  <Eye className="h-3 w-3" />
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      )}
                    </table>

                    {activeProducts.length === 0 && (
                      <p className="my-auto py-3 text-center text-[10.5px] text-slate-300">
                        অ্যাডমিন প্যানেল থেকে পণ্য যুক্ত হলে এখানে দেখাবে।
                      </p>
                    )}
                  </div>
                </div>

                {/* Col 2 (5): Distribution Reports Chart */}
                <div className="glass-card-cyan rounded-2xl p-2.5 grid grid-rows-[auto_minmax(0,1fr)] gap-1 min-h-0 overflow-hidden">
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <h2 className="flex items-center gap-1.5 text-xs font-bold text-white truncate">
                      <BarChart3 className="h-3.5 w-3.5 text-cyan-300 shrink-0" />
                      <span className="truncate">{t('বিতরণ রিপোর্ট', 'Distribution Reports')}</span>
                    </h2>
                    <button
                      type="button"
                      onClick={() => navigateTo('history')}
                      className="rounded-lg border border-cyan-400/35 bg-[#08163A] px-2 py-0.5 text-[10px] font-semibold text-cyan-200 hover:bg-cyan-500/20 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      এই মাস ({distributions.length}) →
                    </button>
                  </div>

                  <div className="min-h-0 flex items-center">
                    <svg viewBox="0 0 360 114" className="w-full h-24 md:h-full max-h-[114px]" role="img" aria-label="Distribution reports chart">
                      <defs>
                        <linearGradient id="subChartFill" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#22D3EE" stopOpacity="0.55" />
                          <stop offset="100%" stopColor="#22D3EE" stopOpacity="0.02" />
                        </linearGradient>
                      </defs>
                      {[
                        { y: 20, label: maxReportVal },
                        { y: 55, label: Math.max(1, Math.round(maxReportVal / 2)) },
                        { y: 90, label: 0 },
                      ].map((tick) => (
                        <g key={tick.y}>
                          <line x1="28" y1={tick.y} x2="345" y2={tick.y} stroke="#1E3A8A" strokeDasharray="3 3" strokeOpacity="0.5" />
                          <text x="22" y={tick.y + 3} textAnchor="end" fill="#7DD3FC" fontSize="8.5" fontFamily="monospace">
                            {tick.label}
                          </text>
                        </g>
                      ))}
                      {(() => {
                        const stepX = reportChartPoints.length > 1 ? 275 / (reportChartPoints.length - 1) : 138;
                        const coords = reportChartPoints.map((pt, idx) => ({
                          x: 45 + idx * stepX,
                          y: 90 - (pt.count / maxReportVal) * 66,
                          label: pt.label,
                          count: pt.count,
                        }));
                        const line = coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x} ${c.y}`).join(' ');
                        const area = `${line} L ${coords[coords.length - 1].x} 90 L ${coords[0].x} 90 Z`;
                        const latest = coords[coords.length - 1];
                        return (
                          <>
                            <path d={area} fill="url(#subChartFill)" />
                            <path d={line} fill="none" stroke="#38BDF8" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
                            {coords.map((c, idx) => (
                              <g key={c.label + idx}>
                                <circle cx={c.x} cy={c.y} r="3.6" fill="#FFFFFF" stroke="#22D3EE" strokeWidth="2" />
                                <text x={c.x} y="106" textAnchor="middle" fill="#A5F3FC" fontSize="9">
                                  {c.label}
                                </text>
                              </g>
                            ))}
                            {latest && (
                              <g transform={`translate(${Math.min(280, Math.max(60, latest.x - 24))}, ${Math.max(4, latest.y - 22)})`}>
                                <rect width="48" height="16" rx="5" fill="#0B1F4D" stroke="#22D3EE" strokeWidth="1" />
                                <text x="24" y="11" textAnchor="middle" fill="#FFFFFF" fontSize="8.5" fontWeight="bold" fontFamily="monospace">
                                  {latest.count} টি
                                </text>
                              </g>
                            )}
                          </>
                        );
                      })()}
                    </svg>
                  </div>
                </div>

                {/* Col 3 (3): Quick Tools */}
                <div className="glass-card-violet rounded-2xl p-2.5 grid grid-rows-[auto_minmax(0,1fr)_auto] gap-1.5 min-h-0 overflow-hidden">
                  <h2 className="flex items-center gap-1.5 text-xs font-bold text-white truncate">
                    <ShieldCheck className="h-3.5 w-3.5 text-cyan-300 shrink-0" />
                    <span className="truncate">{t('দ্রুত টুলস', 'Quick Tools')}</span>
                  </h2>

                  <div className="grid grid-cols-3 gap-1.5 items-center content-center min-h-0">
                    <button
                      type="button"
                      onClick={() => navigateTo('beneficiaries', 'all', true)}
                      className="flex flex-col items-center justify-center gap-1 rounded-xl border border-emerald-400/35 bg-[#08193D] p-1.5 text-center hover:border-emerald-300 transition-colors cursor-pointer"
                    >
                      <span className="orb-3d-emerald flex h-6 w-6 xl:h-7 xl:w-7 items-center justify-center rounded-lg text-white shrink-0">
                        <UserPlus className="h-3.5 w-3.5" />
                      </span>
                      <span className="text-[9px] font-semibold text-white truncate max-w-full">গ্রাহক যোগ</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => navigateTo('scanner')}
                      className="flex flex-col items-center justify-center gap-1 rounded-xl border border-violet-400/35 bg-[#08193D] p-1.5 text-center hover:border-violet-300 transition-colors cursor-pointer"
                    >
                      <span className="orb-3d-violet flex h-6 w-6 xl:h-7 xl:w-7 items-center justify-center rounded-lg text-white shrink-0">
                        <QrCode className="h-3.5 w-3.5" />
                      </span>
                      <span className="text-[9px] font-semibold text-white truncate max-w-full">QR স্ক্যান</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => navigateTo('idcard')}
                      className="flex flex-col items-center justify-center gap-1 rounded-xl border border-amber-400/35 bg-[#08193D] p-1.5 text-center hover:border-amber-300 transition-colors cursor-pointer"
                    >
                      <span className="orb-3d-amber flex h-6 w-6 xl:h-7 xl:w-7 items-center justify-center rounded-lg text-white shrink-0">
                        <CreditCard className="h-3.5 w-3.5" />
                      </span>
                      <span className="text-[9px] font-semibold text-white truncate max-w-full">আইডি কার্ড</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => navigateTo('notifications')}
                    className="btn-3d-blue inline-flex w-full min-h-[28px] items-center justify-center gap-1.5 rounded-xl px-3 py-1 text-[10.5px] font-semibold text-white cursor-pointer shrink-0 whitespace-nowrap"
                  >
                    <BellRing className="h-3.5 w-3.5 shrink-0" />
                    <span>{t('সবাইকে নোটিস পাঠান', 'Send Notice')}</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ========================================================== */}
          {/* DEDICATED ID CARD GENERATOR TAB (With Photo Upload)        */}
          {/* ========================================================== */}
          {activeTab === 'idcard' && (
            <div className="glass-card-violet rounded-2xl p-5 max-w-2xl mx-auto w-full space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold text-white">গ্রাহকের স্মার্ট আইডি কার্ড জেনারেটর</h2>
                  <p className="text-xs text-slate-300">
                    যেকোনো অনুমোদিত গ্রাহক নির্বাচন করে ছবি আপলোড বা স্মার্ট কার্ড প্রিন্ট করুন
                  </p>
                </div>
                {beneficiaries.length > 0 && (
                  <select
                    value={activePreviewBeneficiary?.nidNumber || ''}
                    onChange={(e) => setSelectedPreviewNid(e.target.value)}
                    className="rounded-xl border border-cyan-400/40 bg-[#071538] px-3 py-2 text-xs text-white"
                  >
                    {beneficiaries.map((u) => (
                      <option key={u.nidNumber} value={u.nidNumber}>
                        {u.name} ({u.nidNumber})
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {activePreviewBeneficiary ? (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-center gap-2.5">
                    <label className="btn-3d-amber inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white cursor-pointer">
                      <Camera className="h-4 w-4" />
                      <span>
                        {photoUploadingNid === activePreviewBeneficiary.nidNumber
                          ? 'ছবি আপলোড হচ্ছে...'
                          : activePreviewBeneficiary.photoUrl
                            ? 'গ্রাহকের ছবি পরিবর্তন করুন'
                            : 'গ্রাহকের ছবি আপলোড করুন'}
                      </span>
                      <input
                        type="file"
                        accept="image/*"
                        className="sr-only"
                        onChange={(e) => handleUpdateBeneficiaryPhoto(activePreviewBeneficiary, e)}
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => setEditIdTarget(activePreviewBeneficiary)}
                      className="btn-3d-blue inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                    >
                      <Edit3 className="h-4 w-4" />
                      <span>আইডি তথ্য এডিট করুন</span>
                    </button>
                  </div>
                  <DigitalIdCard beneficiary={activePreviewBeneficiary} settings={settings} />
                </div>
              ) : (
                <p className="py-8 text-center text-sm text-slate-300">
                  কোনো নিবন্ধিত গ্রাহক পাওয়া যায়নি।
                </p>
              )}
            </div>
          )}

          {/* ========================================================== */}
          {/* QR SCANNER TAB                                             */}
          {/* ========================================================== */}
          {activeTab === 'scanner' &&
            (canScanQrNow ? (
              <QrScannerPanel
                schedules={areaSchedules}
                beneficiaries={beneficiaries}
                distributions={distributions}
                products={products}
                beneficiaryLimits={beneficiaryLimits}
                beneficiaryUsage={beneficiaryUsage}
                monthlyFrequency={settings.monthlyFrequency}
                onRefreshInventory={onRefreshInventory}
                smsGatewayEnabled={settings.smsGatewayEnabled}
                smsProviderName={settings.smsProviderName}
                staffEmail={staffEmail}
                staffUid={staffUid}
                actorRole={isAdminPreview ? 'admin' : 'sub_admin'}
                restrictedWard={scopedWard || undefined}
                theme="dark"
              />
            ) : (
              <div className="glass-card-3d rounded-2xl p-8 text-center space-y-2">
                <Lock className="mx-auto h-8 w-8 text-amber-300" />
                <h3 className="text-base font-bold text-white">QR স্ক্যানের অনুমতি সীমাবদ্ধ</h3>
                <p className="text-xs text-slate-300">
                  অ্যাডমিন আপনার অ্যাকাউন্টের জন্য QR স্ক্যান ও বিতরণ কনফার্ম পারমিশন সাময়িকভাবে বন্ধ রেখেছেন।
                </p>
              </div>
            ))}

          {/* ========================================================== */}
          {/* WAITING LIST & BENEFICIARIES TAB                           */}
          {/* ========================================================== */}
          {(activeTab === 'requests' || activeTab === 'beneficiaries') && (
            <div className="space-y-4">
              {activeTab === 'beneficiaries' && (
                <div className="glass-card-3d inline-flex flex-wrap items-center gap-1 rounded-xl p-1">
                  <button
                    type="button"
                    onClick={() => setBenSubView('list')}
                    className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                      benSubView === 'list'
                        ? 'btn-3d-blue text-white'
                        : 'text-slate-300 hover:bg-white/5'
                    }`}
                  >
                    গ্রাহক তালিকা ({areaBeneficiaries.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setBenSubView('limits')}
                    className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                      benSubView === 'limits'
                        ? 'btn-3d-emerald text-white'
                        : 'text-slate-300 hover:bg-white/5'
                    }`}
                  >
                    গ্রাহকের লিমিট ও যোগ্যতা
                  </button>
                </div>
              )}

              {activeTab === 'beneficiaries' && benSubView === 'limits' ? (
                <BeneficiaryLimitManagerPanel
                  actorRole="sub_admin"
                  actorEmail={staffEmail}
                  beneficiaries={beneficiaries}
                  products={products}
                  schedules={areaSchedules}
                  distributions={distributions}
                  beneficiaryLimits={beneficiaryLimits}
                  beneficiaryUsage={beneficiaryUsage}
                  monthlyFrequency={settings.monthlyFrequency}
                  restrictedWard={scopedWard || undefined}
                  onRefreshInventory={onRefreshInventory}
                  onNotify={(_type, text) => {
                    setFeedbackBanner(text);
                    setTimeout(() => setFeedbackBanner(null), 4500);
                  }}
                />
              ) : (
                <>
              {settings.adminOnlyFinalApproval && !isAdminPreview && (
                <div className="flex items-center gap-2 rounded-xl border border-amber-400/40 bg-amber-500/15 px-3.5 py-2 text-xs text-amber-100">
                  <AlertCircle className="h-4 w-4 text-amber-300 shrink-0" />
                  <span>
                    <strong>চূড়ান্ত অনুমোদন অ্যাডমিনের কাছে সংরক্ষিত:</strong> আপনি তথ্য যাচাই ও সংশোধন অনুরোধ পাঠাতে পারবেন; চূড়ান্ত অনুমোদন অ্যাডমিন দেবেন।
                  </span>
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="glass-card-3d flex flex-wrap items-center gap-1 rounded-xl p-1">
                  {[
                    { id: 'all' as const, label: `সব (${areaBeneficiaries.length})` },
                    { id: 'pending' as const, label: `ওয়েটিং লিস্ট (${pendingUsers.length})` },
                    { id: 'approved' as const, label: `অনুমোদিত (${approvedUsers.length})` },
                    {
                      id: 'rejected' as const,
                      label: `বাতিল (${areaBeneficiaries.filter((b) => b.status === 'rejected').length})`,
                    },
                    { id: 'correction' as const, label: `সংশোধন (${correctionUsersCount})` },
                    { id: 'suspended' as const, label: `স্থগিত (${suspendedUsersCount})` },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => {
                        setStatusFilter(f.id);
                        if (activeTab === 'requests' && f.id !== 'pending') {
                          setActiveTab('beneficiaries');
                        }
                      }}
                      className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        effectiveFilter === f.id
                          ? 'btn-3d-blue text-white'
                          : 'text-slate-300 hover:bg-white/5'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => setShowAddBeneficiary((v) => !v)}
                  className="btn-3d-emerald inline-flex min-h-[42px] items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <UserPlus className="h-4 w-4" />
                  <span>নতুন গ্রাহক নিবন্ধন</span>
                </button>
              </div>

              {showAddBeneficiary && (
                <form
                  onSubmit={handleStaffCreateBeneficiary}
                  className="glass-card-3d rounded-2xl p-5 space-y-4"
                >
                  <div className="flex items-center justify-between">
                    <h3 className="text-base font-bold text-white">
                      সাব-অ্যাডমিন প্যানেল থেকে গ্রাহক NID নিবন্ধন
                    </h3>
                    <button
                      type="button"
                      onClick={() => setShowAddBeneficiary(false)}
                      className="text-slate-400 hover:text-white cursor-pointer"
                    >
                      <X className="h-5 w-5" />
                    </button>
                  </div>

                  {bError && (
                    <div className="rounded-xl border border-red-500/40 bg-red-500/15 px-4 py-2.5 text-sm text-red-200">
                      {bError}
                    </div>
                  )}

                  {/* Optional Portrait Upload */}
                  <div className="flex items-center gap-4 rounded-xl border border-cyan-400/25 bg-[#071538] p-3">
                    {bPhotoUrl ? (
                      <img
                        src={bPhotoUrl}
                        alt="গ্রাহকের ছবি"
                        className="h-14 w-14 rounded-full object-cover border-2 border-cyan-300 shrink-0"
                      />
                    ) : (
                      <div className="flex h-14 w-14 items-center justify-center rounded-full border border-dashed border-cyan-400/50 bg-[#0A1E4D] text-cyan-300 shrink-0">
                        <UserRound className="h-7 w-7" />
                      </div>
                    )}
                    <div className="space-y-1">
                      <p className="text-xs font-bold text-white">
                        গ্রাহকের ছবি (ঐচ্ছিক — না দিলেও রেজিস্টার হবে)
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="btn-3d-blue inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-[11px] font-semibold text-white cursor-pointer">
                          <Camera className="h-3.5 w-3.5" />
                          <span>{bPhotoUrl ? 'ছবি পরিবর্তন' : 'ছবি যুক্ত করুন'}</span>
                          <input
                            type="file"
                            accept="image/*"
                            className="sr-only"
                            onChange={handleAddFormPhotoSelect}
                          />
                        </label>
                        {bPhotoUrl && (
                          <button
                            type="button"
                            onClick={() => setBPhotoUrl('')}
                            className="text-[11px] text-rose-300 hover:underline cursor-pointer"
                          >
                            মুছুন
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-300">১. নাম</label>
                      <input
                        type="text"
                        required
                        value={bName}
                        onChange={(e) => setBName(e.target.value)}
                        placeholder="পূর্ণ নাম"
                        className={`mt-1 ${darkInput}`}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-300">২. পিতার নাম</label>
                      <input
                        type="text"
                        required
                        value={bFather}
                        onChange={(e) => setBFather(e.target.value)}
                        placeholder="পিতার নাম"
                        className={`mt-1 ${darkInput}`}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-300">৩. মাতার নাম</label>
                      <input
                        type="text"
                        required
                        value={bMother}
                        onChange={(e) => setBMother(e.target.value)}
                        placeholder="মাতার নাম"
                        className={`mt-1 ${darkInput}`}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-300">৪. NID নম্বর</label>
                      <input
                        type="text"
                        required
                        inputMode="numeric"
                        value={bNid}
                        onChange={(e) => setBNid(e.target.value.replace(/\D/g, ''))}
                        placeholder="১০-১৭ ডিজিট"
                        className={`mt-1 font-mono ${darkInput}`}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-300">৫. ফোন নম্বর</label>
                      <input
                        type="tel"
                        required
                        inputMode="numeric"
                        maxLength={11}
                        value={bPhone}
                        onChange={(e) => setBPhone(e.target.value.replace(/\D/g, ''))}
                        placeholder="01XXXXXXXXX"
                        className={`mt-1 font-mono ${darkInput}`}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-300">
                        গ্রাহকের Gmail (ঐচ্ছিক)
                      </label>
                      <input
                        type="email"
                        value={bEmail}
                        onChange={(e) => setBEmail(e.target.value)}
                        placeholder="citizen@gmail.com"
                        className={`mt-1 ${darkInput}`}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-300">
                        ওয়ার্ড (ঐচ্ছিক)
                      </label>
                      <input
                        type="text"
                        value={bWard}
                        onChange={(e) => setBWard(e.target.value)}
                        placeholder="যেমন: ওয়ার্ড ০৪"
                        className={`mt-1 ${darkInput}`}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-300">
                        বিতরণ কেন্দ্র (ঐচ্ছিক)
                      </label>
                      <input
                        type="text"
                        value={bCenter}
                        onChange={(e) => setBCenter(e.target.value)}
                        placeholder="যেমন: কমিউনিটি সেন্টার"
                        className={`mt-1 ${darkInput}`}
                      />
                    </div>
                  </div>

                  {/* Optional Nominee (প্রতিনিধি) Fieldset */}
                  <div className="rounded-xl border border-emerald-400/25 bg-[#061435] p-3.5 space-y-2.5">
                    <p className="text-xs font-bold text-emerald-200">
                      প্রতিনিধির তথ্য (Nominee — ঐচ্ছিক)
                    </p>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                      <input
                        type="text"
                        maxLength={VALIDATION_RULES.NAME_MAX}
                        value={bNomineeName}
                        onChange={(e) => setBNomineeName(e.target.value)}
                        placeholder="প্রতিনিধির নাম"
                        className={darkInput}
                      />
                      <input
                        type="text"
                        maxLength={VALIDATION_RULES.RELATION_MAX}
                        value={bNomineeRelation}
                        onChange={(e) => setBNomineeRelation(e.target.value)}
                        placeholder="সম্পর্ক (যেমন: ছেলে / স্ত্রী)"
                        className={darkInput}
                      />
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={17}
                        value={bNomineeNid}
                        onChange={(e) => setBNomineeNid(e.target.value.replace(/\D/g, ''))}
                        placeholder="প্রতিনিধির NID"
                        className={`font-mono ${darkInput}`}
                      />
                      <input
                        type="tel"
                        inputMode="numeric"
                        maxLength={11}
                        value={bNomineePhone}
                        onChange={(e) => setBNomineePhone(e.target.value.replace(/\D/g, ''))}
                        placeholder="প্রতিনিধির ফোন (01...)"
                        className={`font-mono ${darkInput}`}
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
                    {canApproveNow ? (
                      <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={bAutoApprove}
                          onChange={(e) => setBAutoApprove(e.target.checked)}
                          className="h-4 w-4 rounded border-slate-600 bg-slate-800 text-emerald-500"
                        />
                        <span>সরাসরি অনুমোদিত (Approved) হিসেবে নিবন্ধন করুন</span>
                      </label>
                    ) : (
                      <span className="text-[11px] text-amber-200">
                        নতুন নিবন্ধন অ্যাডমিনের চূড়ান্ত অনুমোদনের জন্য ওয়েটিং লিস্টে যাবে।
                      </span>
                    )}

                    <button
                      type="submit"
                      disabled={bSaving}
                      className="btn-3d-emerald min-h-[42px] rounded-xl px-5 py-2 text-xs font-semibold text-white cursor-pointer"
                    >
                      {bSaving ? 'সংরক্ষণ হচ্ছে...' : 'গ্রাহক সংরক্ষণ করুন'}
                    </button>
                  </div>
                </form>
              )}

              <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 items-start">
                {/* Left Column: Search + Ward/Center Filter Chip + Left-Action Beneficiary Cards */}
                <div className="lg:col-span-7 space-y-3">
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      setBenSearchCommitted(true);
                      setBenSearchDropdownOpen(false);
                    }}
                    className="relative"
                  >
                    <div className="flex flex-col sm:flex-row gap-2">
                      <div className="relative flex-1">
                        <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-cyan-300" />
                        <input
                          type="text"
                          value={searchQuery}
                          onFocus={() => {
                            if (searchQuery.trim() && !benSearchCommitted) {
                              setBenSearchDropdownOpen(true);
                            }
                          }}
                          onBlur={() => setTimeout(() => setBenSearchDropdownOpen(false), 160)}
                          onChange={(e) => {
                            const val = e.target.value;
                            setSearchQuery(val);
                            setBenSearchCommitted(false);
                            setBenSearchDropdownOpen(val.trim().length > 0);
                          }}
                          placeholder="কার্ড/আইডি, নাম, NID, ফোন, ওয়ার্ড বা কেন্দ্র লিখুন (বাংলা/ইংরেজি)..."
                          className={`${darkInput} pl-10 pr-9`}
                        />
                        {searchQuery && (
                          <button
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => {
                              setSearchQuery('');
                              setBenSearchCommitted(false);
                              setBenSearchDropdownOpen(false);
                            }}
                            aria-label="সার্চ মুছুন"
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 flex h-6 w-6 items-center justify-center rounded-lg text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                      <button
                        type="submit"
                        className="btn-3d-blue inline-flex min-h-[42px] shrink-0 items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold text-white cursor-pointer"
                      >
                        <Search className="h-3.5 w-3.5" />
                        <span>সার্চ করুন</span>
                      </button>
                    </div>

                    {benSearchDropdownOpen && !benSearchCommitted && searchQuery.trim().length > 0 && filteredBeneficiaries.length > 0 && (
                      <div className="absolute left-0 right-0 top-full mt-1.5 z-30 overflow-hidden rounded-xl border border-cyan-400/40 bg-[#07163B]/98 shadow-[0_14px_36px_rgba(2,8,28,0.85)] backdrop-blur-xl">
                        <div className="flex items-center justify-between border-b border-cyan-400/20 px-3 py-1.5 text-[11px] text-cyan-200">
                          <span>সম্ভাব্য মিল ({filteredBeneficiaries.length} জন) — নির্বাচন করুন বা ‘সার্চ করুন’ চাপুন</span>
                        </div>
                        <div className="max-h-56 overflow-y-auto divide-y divide-cyan-400/10">
                          {filteredBeneficiaries.slice(0, 6).map((b) => (
                            <button
                              key={b.nidNumber}
                              type="button"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => {
                                setSearchQuery(b.cardNumber || b.nidNumber);
                                setBenSearchCommitted(true);
                                setBenSearchDropdownOpen(false);
                              }}
                              className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-cyan-500/15 transition cursor-pointer"
                            >
                              <div className="min-w-0">
                                <p className="truncate text-xs font-semibold text-white">{b.name}</p>
                                <p className="truncate text-[11px] text-slate-300">
                                  কার্ড: {b.cardNumber || '—'} • NID: {b.nidNumber} • ফোন: {b.phone}
                                </p>
                              </div>
                              <span className="shrink-0 rounded-md border border-cyan-400/35 bg-cyan-500/15 px-2 py-0.5 text-[10px] font-semibold text-cyan-200">
                                দেখুন
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </form>

                  {searchQuery.trim().length > 0 && (
                    <div
                      className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
                        benSearchCommitted
                          ? 'border-cyan-400/55 bg-cyan-500/15 text-cyan-100'
                          : 'border-sky-400/30 bg-[#0A1C47]/80 text-sky-100'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {benSearchCommitted ? (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-cyan-300" />
                        ) : (
                          <Search className="h-3.5 w-3.5 shrink-0 text-sky-300" />
                        )}
                        <span className="truncate">
                          {benSearchCommitted ? (
                            <>
                              চূড়ান্ত ফলাফল: <strong>{filteredBeneficiaries.length}</strong> জন গ্রাহক পাওয়া গেছে (“{searchQuery.trim()}”)
                            </>
                          ) : (
                            <>
                              তাৎক্ষণিক সার্চ: <strong>{filteredBeneficiaries.length}</strong> জন মিলছে — চূড়ান্ত করতে <strong>‘সার্চ করুন’</strong> চাপুন
                            </>
                          )}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setSearchQuery('');
                          setBenSearchCommitted(false);
                          setBenSearchDropdownOpen(false);
                        }}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-white/20 bg-white/10 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-white/20 cursor-pointer"
                      >
                        <X className="h-3 w-3" />
                        <span>{benSearchCommitted ? 'সব দেখুন / রিসেট' : 'রিসেট'}</span>
                      </button>
                    </div>
                  )}

                  {(selectedWardFilter || selectedCenterFilter) && (
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      {selectedWardFilter && (
                        <button
                          type="button"
                          onClick={() => setSelectedWardFilter('')}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/45 bg-cyan-500/20 px-2.5 py-1 text-cyan-100 hover:bg-cyan-500/30 cursor-pointer"
                        >
                          <span>ওয়ার্ড: {selectedWardFilter}</span>
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                      {selectedCenterFilter && (
                        <button
                          type="button"
                          onClick={() => setSelectedCenterFilter('')}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-400/45 bg-emerald-500/20 px-2.5 py-1 text-emerald-100 hover:bg-emerald-500/30 cursor-pointer"
                        >
                          <span>কেন্দ্র: {selectedCenterFilter}</span>
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  )}

                  <div className="glass-card-3d overflow-hidden rounded-2xl divide-y divide-slate-800/80">
                    {filteredBeneficiaries.length === 0 ? (
                      <div className="p-8 text-center text-sm text-slate-400">
                        এই তালিকায় কোনো গ্রাহক পাওয়া যায়নি।
                      </div>
                    ) : (
                      filteredBeneficiaries.map((b) => (
                        <div
                          key={b.nidNumber}
                          className="flex flex-col gap-3 p-4 hover:bg-white/[0.03]"
                        >
                          <div className="flex items-start gap-3 min-w-0">
                            {b.photoUrl ? (
                              <img
                                src={b.photoUrl}
                                alt={b.name}
                                className="h-12 w-12 rounded-full object-cover border-2 border-cyan-300/60 shrink-0"
                              />
                            ) : (
                              <div className="flex h-12 w-12 items-center justify-center rounded-full border border-cyan-400/35 bg-[#081942] text-cyan-300 shrink-0">
                                <UserRound className="h-6 w-6" />
                              </div>
                            )}
                            <div className="space-y-1 min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <h4 className="text-sm font-bold text-white">{b.name}</h4>
                                <span aria-hidden="true" className="text-slate-600">·</span>
                                <span
                                  className={`text-xs font-semibold ${
                                    b.status === 'approved'
                                      ? 'text-emerald-400'
                                      : b.status === 'pending'
                                        ? 'text-amber-400'
                                        : 'text-red-400'
                                  }`}
                                >
                                  {b.status === 'approved'
                                    ? 'অনুমোদিত'
                                    : b.status === 'pending'
                                      ? 'ওয়েটিং লিস্ট'
                                      : 'বাতিল'}
                                </span>
                                {b.phoneVerified && (
                                  <span className="inline-flex items-center gap-1 rounded-md border border-emerald-400/40 bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                                    <ShieldCheck className="h-3 w-3" />
                                    OTP ভেরিফাইড
                                  </span>
                                )}
                                {b.isSuspended && (
                                  <span className="inline-flex items-center gap-1 rounded-md border border-rose-400/50 bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-rose-200">
                                    <Ban className="h-3 w-3" />
                                    স্থগিত
                                  </span>
                                )}
                                {b.correctionRequested && (
                                  <span className="inline-flex items-center gap-1 rounded-md border border-amber-400/50 bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200">
                                    <AlertCircle className="h-3 w-3" />
                                    সংশোধন অনুরোধ
                                  </span>
                                )}
                              </div>
                              <p className="text-xs text-slate-300">
                                পিতা: {b.fatherName} · মাতা: {b.motherName}
                              </p>
                              <p className="font-mono text-xs text-cyan-200/80 tabular-nums">
                                NID: {b.nidNumber} · ফোন: {b.phone} · কার্ড: {b.cardNumber}
                              </p>
                              {(b.ward || b.center) && (
                                <p className="flex items-center gap-1.5 text-xs text-cyan-200">
                                  <MapPin className="h-3.5 w-3.5 text-cyan-300 shrink-0" />
                                  <span>
                                    {[b.ward ? `ওয়ার্ড: ${b.ward}` : '', b.center ? `কেন্দ্র: ${b.center}` : '']
                                      .filter(Boolean)
                                      .join(' · ')}
                                  </span>
                                </p>
                              )}
                              {(b.nomineeName || b.nomineeNid) && (
                                <p className="text-[11px] text-emerald-200/90">
                                  প্রতিনিধি: <span className="font-semibold text-white">{b.nomineeName || '—'}</span>
                                  {b.nomineeRelation ? ` (${b.nomineeRelation})` : ''}
                                  {b.nomineeNid ? ` · NID: ${b.nomineeNid}` : ''}
                                </p>
                              )}
                              {b.status === 'rejected' && b.rejectionReason && (
                                <p className="text-xs text-red-400">কারণ: {b.rejectionReason}</p>
                              )}
                              {b.correctionRequested && b.correctionNote && (
                                <p className="text-xs text-amber-300">
                                  সংশোধন নির্দেশনা: {b.correctionNote}
                                </p>
                              )}
                              {b.isSuspended && b.suspensionReason && (
                                <p className="text-xs text-rose-300">
                                  স্থগিতের কারণ: {b.suspensionReason}
                                </p>
                              )}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 pl-0 sm:pl-15">
                            <button
                              type="button"
                              onClick={() => setProfileDetailUser(b)}
                              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-violet-400/40 bg-violet-500/15 px-3 py-1.5 text-xs font-semibold text-violet-100 hover:bg-violet-500/25 cursor-pointer"
                            >
                              <Eye className="h-3.5 w-3.5 text-violet-300" />
                              <span>প্রোফাইল ও ইতিহাস</span>
                            </button>

                            {canEditBeneficiaryNow && (
                              <>
                                <label className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-cyan-400/40 bg-[#0A1D4A] px-3 py-1.5 text-xs font-semibold text-cyan-100 hover:bg-cyan-500/20 cursor-pointer">
                                  <Camera className="h-3.5 w-3.5 text-cyan-300" />
                                  <span>
                                    {photoUploadingNid === b.nidNumber
                                      ? 'আপলোড...'
                                      : b.photoUrl
                                        ? 'ছবি বদলান'
                                        : 'ছবি দিন'}
                                  </span>
                                  <input
                                    type="file"
                                    accept="image/*"
                                    className="sr-only"
                                    onChange={(e) => handleUpdateBeneficiaryPhoto(b, e)}
                                  />
                                </label>

                                <button
                                  type="button"
                                  onClick={() => setEditIdTarget(b)}
                                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-amber-400/45 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-100 hover:bg-amber-500/25 cursor-pointer"
                                >
                                  <Edit3 className="h-3.5 w-3.5 text-amber-300" />
                                  <span>আইডি এডিট</span>
                                </button>

                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditLocationTarget(b);
                                    setEditWard(b.ward || '');
                                    setEditCenter(b.center || '');
                                  }}
                                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-sky-400/40 bg-[#081A42] px-3 py-1.5 text-xs font-semibold text-sky-100 hover:bg-sky-500/20 cursor-pointer"
                                >
                                  <MapPin className="h-3.5 w-3.5 text-sky-300" />
                                  <span>ওয়ার্ড/কেন্দ্র</span>
                                </button>
                              </>
                            )}

                            {b.status === 'pending' && (
                              <>
                                {canApproveNow && (
                                  <button
                                    type="button"
                                    onClick={() => handleApproveBeneficiary(b)}
                                    className="btn-3d-emerald inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold text-white cursor-pointer"
                                  >
                                    <Check className="h-3.5 w-3.5" />
                                    <span>এপ্রুভ</span>
                                  </button>
                                )}
                                {canRejectNow && (
                                  <button
                                    type="button"
                                    onClick={() => setRejectTarget(b)}
                                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-red-500/40 bg-red-500/15 px-3.5 py-1.5 text-xs font-semibold text-red-300 hover:bg-red-500/25 cursor-pointer"
                                  >
                                    <X className="h-3.5 w-3.5" />
                                    <span>রিজেক্ট</span>
                                  </button>
                                )}
                              </>
                            )}
                            {b.status === 'rejected' && canApproveNow && (
                              <button
                                type="button"
                                onClick={() => handleApproveBeneficiary(b)}
                                className="btn-3d-emerald inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold text-white cursor-pointer"
                              >
                                <UserCheck className="h-3.5 w-3.5" />
                                <span>পুনরায় অনুমোদন</span>
                              </button>
                            )}
                            {canRequestCorrectionNow && (
                              <button
                                type="button"
                                onClick={() => {
                                  setCorrectionTarget(b);
                                  setCorrectionNote(b.correctionNote || '');
                                }}
                                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-amber-400/45 bg-amber-500/10 px-3 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-500/25 cursor-pointer"
                              >
                                <AlertCircle className="h-3.5 w-3.5" />
                                <span>সংশোধন অনুরোধ</span>
                              </button>
                            )}
                            {b.status === 'approved' && (
                              <button
                                type="button"
                                onClick={() => setPreviewCardUser(b)}
                                className="btn-3d-blue inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold text-white cursor-pointer"
                              >
                                <CreditCard className="h-3.5 w-3.5" />
                                <span>আইডি কার্ড ও QR</span>
                              </button>
                            )}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {/* Right Column: Ward & Center 2-Column Serial Directory */}
                <div className="lg:col-span-5 glass-card-cyan rounded-2xl p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2 border-b border-cyan-400/20 pb-2.5">
                    <h3 className="flex items-center gap-1.5 text-sm font-bold text-white">
                      <MapPin className="h-4 w-4 text-cyan-300" />
                      <span>ওয়ার্ড ও কেন্দ্র সিরিয়াল ডিরেক্টরি</span>
                    </h3>
                    {(selectedWardFilter || selectedCenterFilter) && (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedWardFilter('');
                          setSelectedCenterFilter('');
                        }}
                        className="text-xs font-semibold text-cyan-300 hover:underline cursor-pointer"
                      >
                        সব দেখুন
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <p className="text-xs font-bold text-cyan-200 border-b border-cyan-400/20 pb-1">
                        ওয়ার্ড সিরিয়াল ({wardStats.length})
                      </p>
                      {wardStats.length === 0 ? (
                        <p className="text-[11px] text-slate-400 py-2">
                          এখনো কোনো ওয়ার্ড যুক্ত হয়নি
                        </p>
                      ) : (
                        <div className="space-y-1 max-h-72 overflow-y-auto pr-0.5">
                          {wardStats.map(([ward, count], idx) => {
                            const active = selectedWardFilter === ward;
                            return (
                              <button
                                key={ward}
                                type="button"
                                onClick={() =>
                                  setSelectedWardFilter((prev) => (prev === ward ? '' : ward))
                                }
                                className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors cursor-pointer ${
                                  active
                                    ? 'btn-3d-blue text-white font-semibold'
                                    : 'border border-white/10 bg-[#08163A]/80 text-slate-200 hover:border-cyan-400/40'
                                }`}
                              >
                                <span className="truncate">
                                  {idx + 1}. {ward}
                                </span>
                                <span className="font-mono text-[11px] text-cyan-200 tabular-nums shrink-0">
                                  {count}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <p className="text-xs font-bold text-emerald-200 border-b border-emerald-400/20 pb-1">
                        কেন্দ্র সিরিয়াল ({centerStats.length})
                      </p>
                      {centerStats.length === 0 ? (
                        <p className="text-[11px] text-slate-400 py-2">
                          এখনো কোনো কেন্দ্র যুক্ত হয়নি
                        </p>
                      ) : (
                        <div className="space-y-1 max-h-72 overflow-y-auto pr-0.5">
                          {centerStats.map(([center, count], idx) => {
                            const active = selectedCenterFilter === center;
                            return (
                              <button
                                key={center}
                                type="button"
                                onClick={() =>
                                  setSelectedCenterFilter((prev) => (prev === center ? '' : center))
                                }
                                className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors cursor-pointer ${
                                  active
                                    ? 'btn-3d-emerald text-white font-semibold'
                                    : 'border border-white/10 bg-[#08163A]/80 text-slate-200 hover:border-emerald-400/40'
                                }`}
                              >
                                <span className="truncate">
                                  {idx + 1}. {center}
                                </span>
                                <span className="font-mono text-[11px] text-emerald-200 tabular-nums shrink-0">
                                  {count}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
                </>
              )}
            </div>
          )}

          {/* ========================================================== */}
          {/* SCHEDULES TAB (View + Lock/Unlock + Broadcast)             */}
          {/* ========================================================== */}
          {activeTab === 'schedules' && (
            <div className="space-y-4">
              <div className="glass-card-3d rounded-2xl p-4 text-xs text-slate-200">
                <strong className="text-white">বিতরণ সময়সূচি ও সুরক্ষা নীতি (২.৫):</strong> সময়সূচি তৈরি, বাতিল ও পণ্যের মূল্য পরিবর্তন শুধুমাত্র অ্যাডমিন করতে পারবেন।{' '}
                {canLockScheduleNow
                  ? 'আপনাকে দিন লক/আনলকের বিশেষ অনুমতি দেওয়া হয়েছে।'
                  : 'দিন লক/আনলক নিয়ন্ত্রণ ডিফল্টভাবে অ্যাডমিনের কাছে সংরক্ষিত রয়েছে।'}
              </div>

              {areaSchedules.length === 0 ? (
                <div className="glass-card-3d rounded-2xl p-8 text-center text-sm text-slate-400">
                  আপনার নির্ধারিত এলাকার জন্য অ্যাডমিন সময়সূচি তৈরি করলে এখানে দেখাবে।
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  {areaSchedules.map((sch) => {
                    const deliveredCount = distributions.filter(
                      (d) => d.scheduleId === sch.id
                    ).length;

                    return (
                      <div key={sch.id} className="glass-card-3d rounded-2xl p-5 space-y-3">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <h4 className="text-base font-bold text-white">{sch.title}</h4>
                              {sch.status === 'cancelled' && (
                                <span className="rounded-md border border-rose-400/50 bg-rose-500/20 px-2 py-0.5 text-[10px] font-bold text-rose-200">
                                  বাতিলকৃত
                                </span>
                              )}
                              {sch.status === 'completed' && (
                                <span className="rounded-md border border-emerald-400/50 bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-200">
                                  বিতরণ সম্পন্ন
                                </span>
                              )}
                              {sch.rescheduledFromId && (
                                <span className="rounded-md border border-cyan-400/45 bg-cyan-500/20 px-2 py-0.5 text-[10px] font-bold text-cyan-200">
                                  পুনঃনির্ধারিত
                                </span>
                              )}
                            </div>
                            <p className="mt-0.5 text-xs text-cyan-200/80">
                              {sch.distributionDate} · {sch.dayName} · {sch.timeRange}
                            </p>
                            <p className="mt-1 flex items-center gap-1.5 text-xs text-slate-300">
                              <MapPin className="h-3.5 w-3.5 text-cyan-300 shrink-0" />
                              <span>
                                {sch.ward || sch.center
                                  ? [sch.ward ? `ওয়ার্ড: ${sch.ward}` : '', sch.center ? `কেন্দ্র: ${sch.center}` : '']
                                      .filter(Boolean)
                                      .join(' · ')
                                  : sch.location}
                              </span>
                            </p>
                            {sch.status === 'cancelled' && (sch.cancellationReason || sch.cancellationCategory || sch.cancellationDetails) && (
                              <div className="mt-1.5 rounded-lg border border-rose-400/35 bg-rose-500/10 px-2.5 py-1.5 text-xs text-rose-200 space-y-0.5">
                                {sch.cancellationCategory && (
                                  <span className="inline-block rounded bg-rose-500/25 px-1.5 py-0.5 text-[10px] font-bold text-rose-100">
                                    {CANCELLATION_REASON_LABELS[sch.cancellationCategory]}
                                  </span>
                                )}
                                {sch.cancellationReason && <p>কারণ: {sch.cancellationReason}</p>}
                                {sch.cancellationDetails && (
                                  <p className="text-[11px] text-rose-200/80">{sch.cancellationDetails}</p>
                                )}
                              </div>
                            )}
                            {sch.status === 'cancelled' && sch.rescheduledDate && (
                              <div className="mt-1.5 rounded-lg border border-cyan-400/40 bg-cyan-500/15 px-2.5 py-1.5 text-[11px] text-cyan-100">
                                <strong>নতুন নির্ধারিত তারিখ:</strong> {sch.rescheduledDate}
                                {sch.rescheduledTimeRange ? ` · ${sch.rescheduledTimeRange}` : ''}
                                {sch.rescheduledLocation ? ` · ${sch.rescheduledLocation}` : ''}
                              </div>
                            )}
                          </div>
                          <div className="text-right">
                            <p className="font-mono text-base font-bold text-emerald-400 tabular-nums">
                              {formatCurrency(sch.totalPrice)}
                            </p>
                            <p className="font-mono text-xs text-slate-300 tabular-nums">
                              বিতরণ: {deliveredCount} জন
                            </p>
                          </div>
                        </div>

                        {sch.items.length > 0 && (
                          <div className="rounded-xl border border-slate-800 bg-[#061028] p-3 text-xs text-slate-300 space-y-1">
                            {sch.items.map((i) => (
                              <div key={i.productId} className="flex justify-between">
                                <span>
                                  {i.name} ({i.unit}
                                  {i.quantity && i.quantity !== 1 ? ` × ${i.quantity}` : ''})
                                </span>
                                <span className="font-mono tabular-nums">{formatCurrency(i.price)}</span>
                              </div>
                            ))}
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-3">
                          {canLockScheduleNow ? (
                            <button
                              type="button"
                              disabled={sch.status === 'cancelled'}
                              onClick={() => handleToggleScheduleLock(sch)}
                              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold cursor-pointer disabled:opacity-50 ${
                                sch.isLocked
                                  ? 'border border-amber-400/45 bg-amber-500/20 text-amber-200'
                                  : 'border border-emerald-400/45 bg-emerald-500/20 text-emerald-200'
                              }`}
                            >
                              {sch.isLocked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
                              <span>{sch.isLocked ? 'লক করা (আনলক করুন)' : 'আনলক (লক করুন)'}</span>
                            </button>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-[#081538] px-3 py-2 text-[11px] font-semibold text-amber-200">
                              {sch.isLocked ? (
                                <Lock className="h-3.5 w-3.5 text-amber-300" />
                              ) : (
                                <Unlock className="h-3.5 w-3.5 text-emerald-300" />
                              )}
                              <span>
                                {sch.isLocked
                                  ? 'লক নিয়ন্ত্রণ অ্যাডমিন-সীমাবদ্ধ'
                                  : 'আনলক (QR স্ক্যান চালু)'}
                              </span>
                            </span>
                          )}

                          <div className="flex flex-wrap items-center gap-2">
                            {sch.status !== 'cancelled' && sch.status !== 'completed' && (
                              <button
                                type="button"
                                onClick={() => handleMarkScheduleCompleted(sch)}
                                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-emerald-400/45 bg-emerald-500/15 px-3 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 cursor-pointer"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                <span>বিতরণ সম্পন্ন</span>
                              </button>
                            )}
                            {canSendNotifNow && sch.status !== 'cancelled' && (
                              <button
                                type="button"
                                disabled={broadcastingScheduleId === sch.id}
                                onClick={() => handleBroadcastScheduleNotification(sch)}
                                className="btn-3d-blue inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold text-white cursor-pointer"
                              >
                                <BellRing className="h-3.5 w-3.5" />
                                <span>
                                  {broadcastingScheduleId === sch.id
                                    ? 'পাঠানো হচ্ছে...'
                                    : sch.notificationSent
                                      ? 'পুনরায় নোটিস পাঠান'
                                      : 'নোটিফিকেশন পাঠান'}
                                </span>
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <CancellationHistoryPanel
                schedules={areaSchedules}
                distributions={distributions}
                actorRole="sub_admin"
              />
            </div>
          )}

          {/* ========================================================== */}
          {/* PRODUCTS TAB                                               */}
          {/* ========================================================== */}
          {activeTab === 'products' && (
            <div className="space-y-5">
              <div className="glass-card-3d inline-flex flex-wrap items-center gap-1 rounded-xl p-1">
                <button
                  type="button"
                  onClick={() => setProdSubView('cards')}
                  className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                    prodSubView === 'cards'
                      ? 'btn-3d-blue text-white'
                      : 'text-slate-300 hover:bg-white/5'
                  }`}
                >
                  পণ্য তালিকা ({products.length})
                </button>
                <button
                  type="button"
                  onClick={() => setProdSubView('stock')}
                  className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                    prodSubView === 'stock'
                      ? 'btn-3d-emerald text-white'
                      : 'text-slate-300 hover:bg-white/5'
                  }`}
                >
                  এলাকার স্টক ও ইতিহাস
                </button>
              </div>

              {prodSubView === 'stock' ? (
                <StockManagementPanel
                  actorRole="sub_admin"
                  actorEmail={staffEmail}
                  products={products}
                  stockLogs={stockLogs}
                  schedules={areaSchedules}
                  distributions={distributions}
                  restrictedWard={scopedWard || undefined}
                  onRefreshInventory={onRefreshInventory}
                  onOpenScanner={() => setActiveTab('scanner')}
                  onNotify={(_type, text) => {
                    setFeedbackBanner(text);
                    setTimeout(() => setFeedbackBanner(null), 4500);
                  }}
                />
              ) : (
                <>
              <div className="glass-card-emerald rounded-2xl p-5 space-y-4">
                <div>
                  <h2 className="text-lg font-bold text-white">নির্ধারিত ন্যায্য মূল্যের পণ্য ও স্টক অবস্থা</h2>
                  <p className="text-xs text-slate-300">
                    অ্যাডমিন কর্তৃক নির্ধারিত পণ্যের মূল্য, বাজার মূল্যের তুলনা ও গুদাম মজুতের লাইভ হিসাব
                  </p>
                </div>
                {products.length === 0 ? (
                  <p className="py-6 text-center text-sm text-slate-400">কোনো পণ্য যুক্ত করা হয়নি।</p>
                ) : (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {products.map((p, idx) => (
                      <div
                        key={p.id}
                        className="flex flex-col gap-2 rounded-xl border border-cyan-400/25 bg-[#081538]/90 p-3.5"
                      >
                        <div className="flex items-center gap-3">
                          {p.imageUrl ? (
                            <img
                              src={p.imageUrl}
                              alt={p.name}
                              className="h-12 w-12 rounded-xl object-cover border border-cyan-400/40 shrink-0"
                            />
                          ) : (
                            <Product3DPackIllustration name={p.name} index={idx} />
                          )}
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-bold text-white">{p.name}</p>
                            <p className="text-xs text-slate-300">পরিমাণ: {p.unit}</p>
                            <p className="mt-1 font-mono text-xs font-bold text-emerald-300 tabular-nums">
                              ন্যায্য মূল্য: {formatCurrency(p.fairPrice)}
                              {p.marketPrice ? ` (বাজার: ${formatCurrency(p.marketPrice)})` : ''}
                            </p>
                          </div>
                          <span
                            className={`text-[10px] font-semibold ${
                              p.isActive ? 'text-emerald-400' : 'text-slate-400'
                            }`}
                          >
                            {p.isActive ? 'সক্রিয়' : 'বন্ধ'}
                          </span>
                        </div>
                        {typeof p.stockQuantity === 'number' && (
                          <div className="border-t border-cyan-400/15 pt-2 font-mono text-[11px] text-cyan-200 flex justify-between">
                            <span>মজুত: <strong className="text-white">{p.stockQuantity}</strong></span>
                            <span>বরাদ্দ: {p.allocatedQuantity || 0} · বিতরণ: {p.distributedQuantity || 0}</span>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {stockLogs.length > 0 && (
                <div className="glass-card-3d rounded-2xl overflow-hidden">
                  <div className="border-b border-slate-800 px-5 py-3 flex items-center justify-between">
                    <h3 className="flex items-center gap-2 text-sm font-bold text-white">
                      <Warehouse className="h-4 w-4 text-cyan-300" />
                      <span>সাম্প্রতিক গুদাম স্টক লেজার</span>
                    </h3>
                    <span className="font-mono text-xs text-slate-400">{stockLogs.length} এন্ট্রি</span>
                  </div>
                  <div className="divide-y divide-slate-800/80 max-h-60 overflow-y-auto">
                    {stockLogs.slice(0, 12).map((log) => (
                      <div key={log.id} className="flex items-center justify-between gap-2 px-5 py-2.5 text-xs">
                        <div>
                          <p className="font-semibold text-white">{log.productName}</p>
                          <p className="text-[11px] text-slate-400">{log.note || log.type}</p>
                        </div>
                        <span className={`font-mono font-bold ${log.quantity >= 0 ? 'text-emerald-400' : 'text-amber-300'}`}>
                          {log.quantity >= 0 ? `+${log.quantity}` : log.quantity}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
                </>
              )}
            </div>
          )}

          {/* ========================================================== */}
          {/* DISTRIBUTION HISTORY & MONTHLY EXCEL/PDF EXPORT TAB        */}
          {/* ========================================================== */}
          {activeTab === 'history' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold text-white">পণ্য বিতরণ ও মাসিক অডিট ইতিহাস</h2>
                  <p className="text-xs text-slate-300">
                    QR কোড স্ক্যানের মাধ্যমে কনফার্মকৃত সকল বিতরণ (Excel/CSV ও PDF প্রিন্ট)
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="date"
                    value={reportDate}
                    onChange={(e) => setReportDate(e.target.value)}
                    aria-label="দৈনিক তারিখ ফিল্টার"
                    className="h-10 rounded-xl border border-cyan-400/30 bg-[#08163A] px-3 font-mono text-xs text-white"
                  />
                  {reportDate && (
                    <button
                      type="button"
                      onClick={() => setReportDate('')}
                      className="h-10 rounded-xl border border-slate-600 px-2.5 text-xs text-slate-300 hover:bg-white/5 cursor-pointer"
                    >
                      তারিখ মুছুন
                    </button>
                  )}
                  <select
                    value={reportMonth}
                    onChange={(e) => setReportMonth(e.target.value)}
                    className="h-10 rounded-xl border border-cyan-400/30 bg-[#08163A] px-3 text-xs text-white"
                    aria-label="মাস নির্বাচন"
                  >
                    <option value="all">সকল মাস</option>
                    {availableReportMonths.map((m) => (
                      <option key={m} value={m}>
                        মাস: {m}
                      </option>
                    ))}
                  </select>
                  <select
                    value={reportWard}
                    onChange={(e) => setReportWard(e.target.value)}
                    className="h-10 rounded-xl border border-cyan-400/30 bg-[#08163A] px-3 text-xs text-white"
                    aria-label="ওয়ার্ড নির্বাচন"
                  >
                    <option value="">সকল ওয়ার্ড</option>
                    {wardStats.map(([w]) => (
                      <option key={w} value={w}>
                        {w}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={handleDownloadCsvReport}
                    className="btn-3d-blue inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold text-white cursor-pointer"
                  >
                    <FileSpreadsheet className="h-4 w-4" />
                    <span>এক্সেল / CSV</span>
                  </button>
                  <button
                    type="button"
                    onClick={handlePrintMonthlyReport}
                    className="btn-3d-emerald inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold text-white cursor-pointer"
                  >
                    <Printer className="h-4 w-4" />
                    <span>PDF / প্রিন্ট রিপোর্ট</span>
                  </button>
                </div>
              </div>

              <div id="printable-monthly-report" className="space-y-4">
                <div className="hidden print:block border-b border-slate-300 pb-3 text-slate-900">
                  <h1 className="text-xl font-bold">{settings.brandName}</h1>
                  <p className="text-sm">
                    সাব-অ্যাডমিন মাসিক বিতরণ রিপোর্ট · {displayOfficerName} ({displayWard})
                  </p>
                  <p className="text-xs mt-1">
                    মাস: {reportMonth === 'all' ? 'সকল' : reportMonth}
                    {reportWard ? ` · ওয়ার্ড: ${reportWard}` : ''} · মোট বিতরণ:{' '}
                    {filteredReportDistributions.length} জন
                  </p>
                </div>

                {/* Attendance & Verification Summary Cards (2.6) */}
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="glass-card-cyan rounded-2xl p-3">
                    <p className="text-[11px] text-cyan-200">ফিল্টারকৃত উপস্থিতি</p>
                    <p className="mt-1 font-mono text-lg font-bold text-white tabular-nums">
                      {filteredReportDistributions.length}
                    </p>
                  </div>
                  <div className="glass-card-emerald rounded-2xl p-3">
                    <p className="text-[11px] text-emerald-200">সরাসরি গ্রাহক সংগ্রহ</p>
                    <p className="mt-1 font-mono text-lg font-bold text-white tabular-nums">
                      {filteredReportDistributions.filter((d) => d.collectedBy !== 'nominee').length}
                    </p>
                  </div>
                  <div className="glass-card-3d rounded-2xl p-3">
                    <p className="text-[11px] text-amber-200">প্রতিনিধি (Nominee)</p>
                    <p className="mt-1 font-mono text-lg font-bold text-white tabular-nums">
                      {filteredReportDistributions.filter((d) => d.collectedBy === 'nominee').length}
                    </p>
                  </div>
                  <div className="glass-card-violet rounded-2xl p-3">
                    <p className="text-[11px] text-violet-200">মোট বিক্রয় মূল্য</p>
                    <p className="mt-1 font-mono text-lg font-bold text-emerald-300 tabular-nums">
                      {formatCurrency(
                        filteredReportDistributions.reduce((s, d) => s + (d.totalPrice || 0), 0)
                      )}
                    </p>
                  </div>
                </div>

                <div className="glass-card-3d overflow-hidden rounded-2xl divide-y divide-slate-800/80 print:border print:border-slate-300 print:bg-white print:text-slate-900 print:divide-slate-200">
                  {filteredReportDistributions.length === 0 ? (
                    <div className="p-8 text-center text-sm text-slate-400">
                      নির্বাচিত ফিল্টারে কোনো বিতরণ সম্পন্ন হয়নি।
                    </div>
                  ) : (
                    filteredReportDistributions.map((rec) => (
                      <div
                        key={rec.id}
                        className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-xs"
                      >
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-sm font-bold text-white print:text-slate-900">
                              {rec.beneficiaryName}
                            </p>
                            {rec.collectedBy === 'nominee' && (
                              <span className="rounded-md border border-amber-400/40 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200 print:text-amber-800">
                                প্রতিনিধি সংগ্রহ: {rec.collectorName || 'নমিনি'}
                              </span>
                            )}
                          </div>
                          <p className="text-slate-300 print:text-slate-700">
                            {rec.scheduleTitle} · {rec.distributionDate} · কার্ড: {rec.cardNumber}
                          </p>
                          <p className="font-mono text-cyan-200/75 tabular-nums print:text-slate-600">
                            NID: {rec.nidNumber} · কনফার্ম: {rec.confirmedByEmail}
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="font-mono text-sm font-bold text-emerald-400 tabular-nums print:text-slate-900">
                            {formatCurrency(rec.totalPrice)}
                          </p>
                          <p className="font-mono text-[11px] text-slate-400 tabular-nums print:text-slate-600">
                            {formatTimestamp(rec.confirmedAt)}
                          </p>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Personal Activity History (2.6) */}
              <div className="glass-card-3d rounded-2xl overflow-hidden">
                <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3">
                  <h3 className="flex items-center gap-2 text-sm font-bold text-white">
                    <History className="h-4 w-4 text-cyan-300" />
                    <span>আমার ব্যক্তিগত কার্যক্রম ইতিহাস</span>
                  </h3>
                  <span className="font-mono text-xs text-slate-400">
                    {personalActivityLogs.length} এন্ট্রি
                  </span>
                </div>
                {personalActivityLogs.length === 0 ? (
                  <p className="p-5 text-center text-xs text-slate-400">
                    এখনো কোনো ব্যক্তিগত কার্যক্রম লগ তৈরি হয়নি।
                  </p>
                ) : (
                  <div className="divide-y divide-slate-800/80 max-h-64 overflow-y-auto">
                    {personalActivityLogs.slice(0, 30).map((log) => (
                      <div key={log.id} className="flex items-start justify-between gap-3 px-5 py-2.5 text-xs">
                        <div className="min-w-0">
                          <p className="font-semibold text-white">{log.action}</p>
                          <p className="text-[11px] text-slate-300 break-words">{log.details}</p>
                        </div>
                        <span className="font-mono text-[10px] text-slate-400 shrink-0 tabular-nums">
                          {log.createdAt
                            ? formatTimestamp(log.createdAt)
                            : log.createdAtIso
                              ? log.createdAtIso.slice(0, 16).replace('T', ' ')
                              : ''}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Feature 06: Area-Scoped PDF & Excel (.xlsx) Report Export Center */}
              <ReportExportCenterPanel
                actorRole="sub_admin"
                actorEmail={staffEmail}
                settings={settings}
                beneficiaries={beneficiaries}
                products={products}
                schedules={schedules}
                distributions={distributions}
                stockLogs={stockLogs}
                beneficiaryLimits={beneficiaryLimits}
                beneficiaryUsage={beneficiaryUsage}
                supportTickets={supportTickets}
                subAdmins={[]}
                auditLogs={auditLogs}
                restrictedWard={scopedWard || undefined}
                canExportReports={isAdminPreview || effectivePerms.canExportReports !== false}
                onNotify={(msg) => {
                  setFeedbackBanner(msg);
                  setTimeout(() => setFeedbackBanner(null), 4500);
                }}
              />
            </div>
          )}

          {/* ========================================================== */}
          {/* NOTIFICATIONS TAB                                          */}
          {/* ========================================================== */}
          {activeTab === 'notifications' && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <div className="lg:col-span-5 space-y-4">
                {canSendNotifNow ? (
                  <form
                    onSubmit={handleSendCustomNotification}
                    className="glass-card-3d rounded-2xl p-5 space-y-4"
                  >
                    <h3 className="text-base font-bold text-white">
                      সকল গ্রাহককে নোটিফিকেশন পাঠান
                    </h3>
                    <div>
                      <label className="block text-xs font-medium text-slate-300">শিরোনাম</label>
                      <input
                        type="text"
                        required
                        value={customNotifTitle}
                        onChange={(e) => setCustomNotifTitle(e.target.value)}
                        placeholder="যেমন: আজকের পণ্য বিতরণ শুরু"
                        className={`mt-1 ${darkInput}`}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-300">বিস্তারিত বার্তা</label>
                      <textarea
                        required
                        rows={4}
                        value={customNotifMsg}
                        onChange={(e) => setCustomNotifMsg(e.target.value)}
                        placeholder="দিন, তারিখ, স্থান, পণ্য ও মূল্যের বিস্তারিত লিখুন..."
                        className="mt-1 w-full rounded-xl border border-cyan-400/30 bg-[#06122E]/95 p-3 text-sm text-white placeholder:text-slate-400 focus:border-cyan-300 focus:outline-none"
                      />
                    </div>
                    {settings.smsGatewayEnabled && (
                      <label className="flex items-center gap-2 rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-100 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={sendSmsOnNotif}
                          onChange={(e) => setSendSmsOnNotif(e.target.checked)}
                          className="h-4 w-4 rounded border-slate-600 bg-slate-800 text-emerald-500"
                        />
                        <span>অনুমোদিত গ্রাহকদের মোবাইলে SMS গেটওয়ে দিয়েও পাঠান</span>
                      </label>
                    )}
                    <button
                      type="submit"
                      disabled={customNotifSaving}
                      className="btn-3d-emerald inline-flex w-full min-h-[42px] items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold text-white cursor-pointer"
                    >
                      <Send className="h-4 w-4" />
                      <span>{customNotifSaving ? 'পাঠানো হচ্ছে...' : 'নোটিফিকেশন পাঠান'}</span>
                    </button>
                  </form>
                ) : (
                  <div className="glass-card-3d rounded-2xl p-5 text-xs text-amber-200 flex items-center gap-2.5">
                    <Lock className="h-4 w-4 shrink-0" />
                    <span>নোটিফিকেশন পাঠানোর অনুমতি অ্যাডমিন কর্তৃক সীমাবদ্ধ করা আছে।</span>
                  </div>
                )}

                <div className="glass-card-3d rounded-2xl p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <h4 className="flex items-center gap-1.5 text-sm font-bold text-white">
                      <MessageSquare className="h-4 w-4 text-cyan-300" />
                      <span>সাম্প্রতিক SMS গেটওয়ে লগ</span>
                    </h4>
                    <span className="font-mono text-xs text-slate-400">{smsLogs.length}</span>
                  </div>
                  {smsLogs.length === 0 ? (
                    <p className="text-xs text-slate-400 py-2">এখনো কোনো SMS লগ তৈরি হয়নি।</p>
                  ) : (
                    <div className="divide-y divide-slate-800 max-h-52 overflow-y-auto">
                      {smsLogs.slice(0, 8).map((s) => (
                        <div key={s.id} className="py-2 text-[11px]">
                          <div className="flex justify-between text-cyan-200 font-mono">
                            <span>{s.recipientName ? `${s.recipientName} (${s.recipientPhone})` : s.recipientPhone}</span>
                            <span className={s.status === 'sent' ? 'text-emerald-400' : 'text-amber-300'}>
                              {s.status === 'sent' ? 'প্রেরিত' : 'প্রিভিউ/কিউ'}
                            </span>
                          </div>
                          <p className="text-slate-300 truncate">{s.message}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="lg:col-span-7 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-bold text-white">নোটিফিকেশন ইতিহাস</h3>
                    <span className="rounded-lg border border-cyan-400/25 bg-[#0A183D] px-2 py-0.5 font-mono text-[11px] text-cyan-300">
                      {notifications.length}
                    </span>
                  </div>
                  {notifications.length > 0 && (
                    confirmClearNotifs ? (
                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] text-rose-200">সব মুছবেন?</span>
                        <button
                          type="button"
                          disabled={clearingAllNotifs}
                          onClick={handleClearAllNotifications}
                          className="rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-rose-700 cursor-pointer"
                        >
                          {clearingAllNotifs ? 'মুছছে...' : 'হ্যাঁ, মুছুন'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmClearNotifs(false)}
                          className="rounded-lg border border-slate-600 px-2.5 py-1 text-[11px] text-slate-300 hover:bg-white/5 cursor-pointer"
                        >
                          বাতিল
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmClearNotifs(true)}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-rose-400/35 bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-500/25 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>সব মুছুন</span>
                      </button>
                    )
                  )}
                </div>
                {notifications.length === 0 ? (
                  <div className="glass-card-3d rounded-2xl p-8 text-center text-sm text-slate-400">
                    এখনো কোনো নোটিফিকেশন পাঠানো হয়নি।
                  </div>
                ) : (
                  notifications.map((n) => (
                    <div key={n.id} className="glass-card-3d rounded-2xl p-4 space-y-1.5">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-[11px] font-semibold text-emerald-400">
                            {n.targetScope === 'all' ? 'সকল গ্রাহক' : `ব্যক্তিগত (${n.targetEmail})`}
                          </p>
                          <h4 className="text-sm font-bold text-white">{n.title}</h4>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                            {formatTimestamp(n.createdAt)}
                          </span>
                          <button
                            type="button"
                            disabled={deletingNotifId === n.id}
                            onClick={() => handleDeleteNotification(n.id)}
                            title="নোটিফিকেশন মুছুন"
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-400/30 bg-rose-500/10 px-2 py-1 text-[11px] font-semibold text-rose-200 hover:bg-rose-500/25 disabled:opacity-50 cursor-pointer"
                          >
                            <Trash2 className="h-3 w-3" />
                            <span>{deletingNotifId === n.id ? 'মুছছে...' : 'মুছুন'}</span>
                          </button>
                        </div>
                      </div>
                      <p className="whitespace-pre-line text-xs leading-relaxed text-slate-200">
                        {n.message}
                      </p>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* ========================================================== */}
          {/* HELP & SECURITY GUIDELINES TAB                             */}
          {/* ========================================================== */}
          {activeTab === 'support' && (
            <div className="space-y-4 max-w-4xl">
              <StaffCitizenRequestsPanel
                actorRole="sub_admin"
                staffEmail={staffEmail}
                supportTickets={supportTickets}
                restrictedWard={scopedWard || undefined}
                canManageComplaints={isAdminPreview || effectivePerms.canManageComplaints !== false}
                onChanged={(msg) => {
                  onRefreshWorkflow?.();
                  setFeedbackBanner(msg);
                  setTimeout(() => setFeedbackBanner(null), 4500);
                }}
              />

              {/* Feature 10: Area-Scoped Security & Fraud Alerts + Manual Report */}
              <FraudDetectionPanel
                actorRole="sub_admin"
                actorEmail={staffEmail}
                settings={settings}
                beneficiaries={beneficiaries}
                distributions={distributions}
                stockLogs={stockLogs}
                beneficiaryLimits={beneficiaryLimits}
                products={products}
                auditLogs={auditLogs}
                fraudAlerts={fraudAlerts}
                restrictedWard={scopedWard || undefined}
                canViewSecurityAlerts={isAdminPreview || effectivePerms.canViewSecurityAlerts !== false}
                onRefreshAlerts={onRefreshSecurityData}
                onNotify={(msg) => {
                  setFeedbackBanner(msg);
                  setTimeout(() => setFeedbackBanner(null), 4500);
                }}
              />

              <div className="glass-card-cyan rounded-2xl p-6 space-y-4">
                <div className="flex items-center gap-3">
                  <SupportOfficerIllustration className="h-16 w-16" />
                  <div>
                    <h2 className="text-lg font-bold text-white">
                      সাব-অ্যাডমিন কার্যপদ্ধতি ও নিরাপত্তা নির্দেশিকা
                    </h2>
                    <p className="text-xs text-cyan-200">
                      মাঠ পর্যায়ে স্বচ্ছ ও ডুপ্লিকেটমুক্ত পণ্য বিতরণ নিশ্চিত করার ধাপসমূহ
                    </p>
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs text-slate-200">
                  <div className="rounded-xl border border-cyan-400/25 bg-[#081538]/90 p-4 space-y-1">
                    <p className="font-bold text-white">১. ওয়েটিং লিস্ট যাচাই</p>
                    <p>গ্রাহকের মূল NID কার্ড দেখে নাম, পিতা, মাতা ও নম্বর মিলিয়ে আবেদন অনুমোদন (Approve) বা কারণ উল্লেখ করে বাতিল (Reject) করুন।</p>
                  </div>
                  <div className="rounded-xl border border-emerald-400/25 bg-[#081538]/90 p-4 space-y-1">
                    <p className="font-bold text-white">২. দিন লক / আনলক নিয়ন্ত্রণ</p>
                    <p>শুধু চলমান বিতরণ দিবসটি আনলক রাখুন এবং দিন শেষে পুনরায় লক করে দিন যাতে কোনোভাবেই ভুল তারিখে স্ক্যান না হয়।</p>
                  </div>
                  <div className="rounded-xl border border-amber-400/25 bg-[#081538]/90 p-4 space-y-1">
                    <p className="font-bold text-white">৩. QR স্ক্যান ও ডুপ্লিকেট সুরক্ষা</p>
                    <p>একই তারিখে একজন গ্রাহক একবারের বেশি পণ্য নিতে চাইলে সিস্টেম স্বয়ংক্রিয়ভাবে ব্লক করবে এবং প্রথমবার কনফার্ম হলে গ্রাহকের অ্যাপে নোটিফিকেশন পাঠাবে।</p>
                  </div>
                  <div className="rounded-xl border border-violet-400/25 bg-[#081538]/90 p-4 space-y-1">
                    <p className="font-bold text-white">৪. প্রিন্টযোগ্য স্মার্ট কার্ড ও ছবি</p>
                    <p>অনুমোদিত সকল গ্রাহকের ছবি, ব্র্যান্ড লোগো ও QR কোডযুক্ত কার্ড সরাসরি প্রিন্ট বা ডাউনলোড করে দেওয়া যাবে।</p>
                  </div>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar */}
      <nav
        aria-label="মোবাইল সাব-অ্যাডমিন নেভিগেশন"
        className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-cyan-400/30 bg-[#050E26]/95 backdrop-blur-xl px-1 py-1 md:hidden"
      >
        {[
          { id: 'overview' as const, label: 'হোম', icon: Home },
          { id: 'requests' as const, label: 'অনুরোধ', icon: Clock },
          { id: 'scanner' as const, label: 'স্ক্যান', icon: QrCode },
          { id: 'schedules' as const, label: 'সময়সূচি', icon: CalendarDays },
          { id: 'beneficiaries' as const, label: 'গ্রাহক', icon: Users },
        ].map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              data-agent-tab={item.id}
              onClick={() => navigateTo(item.id)}
              className={`flex flex-col items-center justify-center gap-0.5 rounded-lg py-1 text-[10px] font-medium cursor-pointer ${
                active ? 'text-cyan-300 bg-cyan-500/15 font-semibold' : 'text-slate-300'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Reject Reason Modal */}
      {rejectTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleRejectBeneficiary}
            className="glass-card-3d w-full max-w-md rounded-2xl p-6 space-y-4 shadow-2xl"
          >
            <h3 className="text-base font-bold text-white">
              আবেদন বাতিলের কারণ উল্লেখ করুন
            </h3>
            <p className="text-xs text-slate-300">
              গ্রাহক: {rejectTarget.name} (NID: {rejectTarget.nidNumber})
            </p>
            <textarea
              required
              rows={3}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="উদাহরণ: NID নম্বর ও নামের বানানে অসঙ্গতি পাওয়া গেছে।"
              className="w-full rounded-xl border border-cyan-400/30 bg-[#06122E] p-3 text-sm text-white focus:border-cyan-300 focus:outline-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setRejectTarget(null);
                  setRejectReason('');
                }}
                className="min-h-[40px] rounded-xl border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 cursor-pointer"
              >
                বাতিল
              </button>
              <button
                type="submit"
                className="min-h-[40px] rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-500 cursor-pointer"
              >
                নিশ্চিত বাতিল করুন
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Beneficiary Ward & Center Modal */}
      {editLocationTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSaveBeneficiaryLocation}
            className="glass-card-3d w-full max-w-md rounded-2xl p-6 space-y-4 shadow-2xl"
          >
            <h3 className="text-base font-bold text-white">
              গ্রাহকের ওয়ার্ড ও কেন্দ্র নির্ধারণ করুন
            </h3>
            <p className="text-xs text-slate-300">
              গ্রাহক: {editLocationTarget.name} (NID: {editLocationTarget.nidNumber})
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-slate-300">ওয়ার্ড</label>
                <input
                  type="text"
                  value={editWard}
                  onChange={(e) => setEditWard(e.target.value)}
                  placeholder="যেমন: ওয়ার্ড ০৪"
                  className={`mt-1 ${darkInput}`}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300">বিতরণ কেন্দ্র</label>
                <input
                  type="text"
                  value={editCenter}
                  onChange={(e) => setEditCenter(e.target.value)}
                  placeholder="যেমন: কমিউনিটি সেন্টার"
                  className={`mt-1 ${darkInput}`}
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setEditLocationTarget(null);
                  setEditWard('');
                  setEditCenter('');
                }}
                className="min-h-[40px] rounded-xl border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 cursor-pointer"
              >
                বাতিল
              </button>
              <button
                type="submit"
                disabled={editLocationSaving}
                className="btn-3d-emerald min-h-[40px] rounded-xl px-4 py-2 text-xs font-semibold text-white cursor-pointer"
              >
                {editLocationSaving ? 'সংরক্ষণ হচ্ছে...' : 'সংরক্ষণ করুন'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Print / View ID Card Modal */}
      {previewCardUser && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <div className="glass-card-3d w-full max-w-lg rounded-2xl p-5 shadow-2xl">
            <div className="mb-4 flex items-center justify-between gap-2">
              <h3 className="text-base font-bold text-white">
                ডিজিটাল স্মার্ট আইডি কার্ড প্রিভিউ
              </h3>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditIdTarget(previewCardUser);
                    setPreviewCardUser(null);
                  }}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-amber-400/45 bg-amber-500/15 px-3 text-xs font-semibold text-amber-100 hover:bg-amber-500/25 cursor-pointer"
                >
                  <Edit3 className="h-3.5 w-3.5 text-amber-300" />
                  <span>আইডি এডিট</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewCardUser(null)}
                  className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-800 text-slate-300 hover:bg-slate-700 cursor-pointer"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>
            <DigitalIdCard beneficiary={previewCardUser} settings={settings} />
          </div>
        </div>
      )}

      {/* Request Information Correction Modal (2.2) */}
      {correctionTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleRequestCorrectionSubmit}
            className="glass-card-3d w-full max-w-md rounded-2xl p-6 space-y-4 shadow-2xl"
          >
            <h3 className="text-base font-bold text-white">তথ্য সংশোধনের অনুরোধ পাঠান</h3>
            <p className="text-xs text-slate-300">
              গ্রাহক: {correctionTarget.name} (NID: {correctionTarget.nidNumber})
            </p>
            <textarea
              required
              minLength={3}
              maxLength={300}
              rows={3}
              value={correctionNote}
              onChange={(e) => setCorrectionNote(e.target.value)}
              placeholder="কোন তথ্যটি সংশোধন করতে হবে তা স্পষ্টভাবে লিখুন..."
              className="w-full rounded-xl border border-amber-400/35 bg-[#06122E] p-3 text-sm text-white focus:border-amber-300 focus:outline-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setCorrectionTarget(null);
                  setCorrectionNote('');
                }}
                className="min-h-[40px] rounded-xl border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 cursor-pointer"
              >
                বাতিল
              </button>
              <button
                type="submit"
                disabled={correctionSaving}
                className="min-h-[40px] rounded-xl bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-500 cursor-pointer disabled:opacity-60"
              >
                {correctionSaving ? 'পাঠানো হচ্ছে...' : 'অনুরোধ পাঠান'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* User Profile & Distribution History Modal (2.3) */}
      {profileDetailUser && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <div className="glass-card-3d w-full max-w-lg rounded-2xl p-5 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-slate-800 pb-3">
              <div className="flex items-center gap-3 min-w-0">
                {profileDetailUser.photoUrl ? (
                  <img
                    src={profileDetailUser.photoUrl}
                    alt={profileDetailUser.name}
                    className="h-14 w-14 rounded-full object-cover border-2 border-cyan-300 shrink-0"
                  />
                ) : (
                  <div className="flex h-14 w-14 items-center justify-center rounded-full border border-cyan-400/40 bg-[#081942] text-cyan-300 shrink-0">
                    <UserRound className="h-7 w-7" />
                  </div>
                )}
                <div className="min-w-0">
                  <h3 className="truncate text-base font-bold text-white">
                    {profileDetailUser.name}
                  </h3>
                  <p className="font-mono text-xs text-cyan-200">
                    কার্ড: {profileDetailUser.cardNumber}
                  </p>
                  <div className="mt-1 flex flex-wrap gap-1.5 text-[10px]">
                    <span
                      className={`rounded-md px-1.5 py-0.5 font-semibold border ${
                        profileDetailUser.status === 'approved'
                          ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300'
                          : profileDetailUser.status === 'pending'
                            ? 'border-amber-400/40 bg-amber-500/15 text-amber-300'
                            : 'border-rose-400/40 bg-rose-500/15 text-rose-300'
                      }`}
                    >
                      {profileDetailUser.status === 'approved'
                        ? 'অনুমোদিত'
                        : profileDetailUser.status === 'pending'
                          ? 'অপেক্ষমাণ'
                          : 'বাতিল'}
                    </span>
                    {profileDetailUser.isSuspended && (
                      <span className="rounded-md border border-rose-400/50 bg-rose-500/20 px-1.5 py-0.5 font-semibold text-rose-200">
                        স্থগিত
                      </span>
                    )}
                    {profileDetailUser.correctionRequested && (
                      <span className="rounded-md border border-amber-400/50 bg-amber-500/20 px-1.5 py-0.5 font-semibold text-amber-200">
                        সংশোধন অনুরোধ
                      </span>
                    )}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setProfileDetailUser(null)}
                className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-800 text-slate-300 hover:bg-slate-700 cursor-pointer shrink-0"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 rounded-xl border border-cyan-400/20 bg-[#06122E] p-3.5 text-xs text-slate-200">
              <p>পিতা: <strong className="text-white">{profileDetailUser.fatherName}</strong></p>
              <p>মাতা: <strong className="text-white">{profileDetailUser.motherName}</strong></p>
              <p className="font-mono">NID: <strong className="text-white">{profileDetailUser.nidNumber}</strong></p>
              <p className="font-mono">ফোন: <strong className="text-white">{profileDetailUser.phone}</strong></p>
              <p>ওয়ার্ড: <strong className="text-cyan-200">{profileDetailUser.ward || 'নির্ধারিত নয়'}</strong></p>
              <p>কেন্দ্র: <strong className="text-cyan-200">{profileDetailUser.center || 'নির্ধারিত নয়'}</strong></p>
              {profileDetailUser.ownerEmail && (
                <p className="sm:col-span-2 truncate">ইমেইল: <span className="font-mono text-slate-300">{profileDetailUser.ownerEmail}</span></p>
              )}
              {profileDetailUser.nomineeName && (
                <p className="sm:col-span-2 text-emerald-200">
                  প্রতিনিধি: {profileDetailUser.nomineeName}
                  {profileDetailUser.nomineeRelation ? ` (${profileDetailUser.nomineeRelation})` : ''}
                  {profileDetailUser.nomineeNid ? ` · NID: ${profileDetailUser.nomineeNid}` : ''}
                </p>
              )}
            </div>

            <div className="space-y-2">
              {(() => {
                const userDists = distributions.filter(
                  (d) => d.nidNumber === profileDetailUser.nidNumber
                );
                return (
                  <>
                    <div className="flex items-center justify-between text-xs">
                      <h4 className="font-bold text-white flex items-center gap-1.5">
                        <History className="h-3.5 w-3.5 text-emerald-300" />
                        <span>পণ্য গ্রহণের ইতিহাস</span>
                      </h4>
                      <span className="font-mono text-emerald-300">মোট {userDists.length} বার</span>
                    </div>
                    {userDists.length === 0 ? (
                      <p className="rounded-xl border border-slate-800 bg-[#061028] p-4 text-center text-xs text-slate-400">
                        এখনো কোনো পণ্য গ্রহণ করেননি।
                      </p>
                    ) : (
                      <div className="max-h-52 overflow-y-auto divide-y divide-slate-800 rounded-xl border border-slate-800 bg-[#061028]">
                        {userDists.map((rec) => (
                          <div key={rec.id} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                            <div className="min-w-0">
                              <p className="font-semibold text-white truncate">{rec.scheduleTitle}</p>
                              <p className="text-[10.5px] text-slate-400">
                                {rec.distributionDate} · {rec.collectedBy === 'nominee' ? `প্রতিনিধি (${rec.collectorName || 'নমিনি'})` : 'সরাসরি গ্রাহক'}
                              </p>
                            </div>
                            <span className="font-mono font-bold text-emerald-300 shrink-0">
                              {formatCurrency(rec.totalPrice)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* Full Edit Beneficiary ID & Info Modal */}
      {editIdTarget && (
        <EditBeneficiaryModal
          beneficiary={editIdTarget}
          distributions={distributions}
          staffEmail={staffEmail}
          onClose={() => setEditIdTarget(null)}
          onSaved={(msg) => {
            setEditIdTarget(null);
            showSuccess(msg);
          }}
        />
      )}
      {/* Free Floating Voice Assistant — Phase 2 (strictly area-scoped, confirmation-gated, On/Off toggleable) */}
      <FloatingVoiceAgent
        context={{
          role: 'sub_admin',
          userName: officerName,
          brandName: settings.brandName,
          assignedWard: scopedWard || assignedWard,
          activeTab,
          beneficiaries: areaBeneficiaries,
          products,
          schedules: areaSchedules,
          distributions: areaDistributions,
          supportTickets,
          unreadNotifications: unreadCount,
          adminOnlyFinalApproval: Boolean(settings.adminOnlyFinalApproval),
          capabilities: {
            canApprove: canApproveNow,
            canReject: canRejectNow,
            canSendNotice: canSendNotifNow,
            canUpdateStock: false,
            canExportReports: isAdminPreview || effectivePerms.canExportReports !== false,
            canFillForms: true,
          },
        }}
        onExecuteAction={async (action) => {
          const subCapabilities = {
            canApprove: canApproveNow,
            canReject: canRejectNow,
            canSendNotice: canSendNotifNow,
            canUpdateStock: false,
            canExportReports: isAdminPreview || effectivePerms.canExportReports !== false,
            canFillForms: true,
          };

          if (action.type === 'navigate' && action.tabId) {
            const tab = action.tabId as SubAdminTab;
            if (tab === 'requests') {
              navigateTo('requests', 'pending');
            } else if (tab === 'beneficiaries') {
              setBenSubView('list');
              navigateTo('beneficiaries', 'all');
            } else if (tab === 'products') {
              setProdSubView('cards');
              navigateTo('products');
            } else {
              navigateTo(tab);
            }
          } else if (action.type === 'open_subview') {
            if (action.tabId === 'products') {
              setProdSubView(action.subView === 'stock' ? 'stock' : 'cards');
              navigateTo('products');
            } else if (action.tabId === 'beneficiaries') {
              setBenSubView(action.subView === 'limits' ? 'limits' : 'list');
              navigateTo('beneficiaries');
            }
          } else if (action.type === 'filter_status' && action.statusFilter) {
            setBenSubView('list');
            setSearchQuery('');
            setBenSearchCommitted(false);
            setBenSearchDropdownOpen(false);
            navigateTo(
              action.statusFilter === 'pending' && action.tabId === 'requests'
                ? 'requests'
                : 'beneficiaries',
              action.statusFilter
            );
          } else if (action.type === 'filter_ward' && action.ward) {
            setBenSubView('list');
            setSearchQuery('');
            setSelectedCenterFilter('');
            setSelectedWardFilter(scopedWard || action.ward);
            setBenSearchCommitted(false);
            setBenSearchDropdownOpen(false);
            navigateTo('beneficiaries', 'all');
          } else if (action.type === 'search_beneficiary' && action.query) {
            setBenSubView('list');
            setSelectedWardFilter('');
            setSelectedCenterFilter('');
            setStatusFilter('all');
            setSearchQuery(action.query);
            setGlobalSearch(action.query);
            setBenSearchCommitted(true);
            setBenSearchDropdownOpen(false);
            setGlobalSearchOpen(false);
            navigateTo('beneficiaries', 'all');
          } else if (action.type === 'reset_filters') {
            setBenSubView('list');
            setSearchQuery('');
            setGlobalSearch('');
            setSelectedWardFilter('');
            setSelectedCenterFilter('');
            setBenSearchCommitted(false);
            setBenSearchDropdownOpen(false);
            navigateTo('beneficiaries', 'all');
          } else if (action.type === 'fill_beneficiary_form') {
            const d = action.draftFields || {};
            if (d.name) setBName(d.name);
            if (d.fatherName) setBFather(d.fatherName);
            if (d.motherName) setBMother(d.motherName);
            if (d.nidNumber) setBNid(d.nidNumber.replace(/\D/g, ''));
            if (d.phone) setBPhone(d.phone.replace(/\D/g, ''));
            if (scopedWard) {
              setBWard(scopedWard);
            } else if (d.ward) {
              setBWard(d.ward);
            }
            if (d.center) setBCenter(d.center);
            setBenSubView('list');
            setShowAddBeneficiary(true);
            navigateTo('beneficiaries', 'all');
            showSuccess('ভয়েস সহায়ক নতুন গ্রাহক ফর্ম পূরণ করেছে। যাচাই করে সংরক্ষণ করুন।');
          } else if (action.type === 'fill_notice_form') {
            if (action.noticeTitle) setCustomNotifTitle(action.noticeTitle);
            if (action.noticeMessage) setCustomNotifMsg(action.noticeMessage);
            navigateTo('notifications');
            showSuccess('নোটিশ ফর্ম খুলে খসড়া পূরণ করা হয়েছে। যাচাই করে পাঠান।');
          } else if (
            action.type === 'send_notice' ||
            action.type === 'update_stock' ||
            action.type === 'approve_beneficiary' ||
            action.type === 'reject_beneficiary' ||
            action.type === 'export_report'
          ) {
            if (action.tabId) {
              navigateTo(action.tabId as SubAdminTab);
            }
            return executeVoiceMutationAction(action, {
              role: 'sub_admin',
              staffEmail,
              brandName: settings.brandName,
              brandSubtitle: settings.brandSubtitle,
              lang,
              assignedWard: scopedWard || assignedWard,
              beneficiaries: areaBeneficiaries,
              products,
              schedules: areaSchedules,
              distributions: areaDistributions,
              supportTickets,
              capabilities: subCapabilities,
              onNotifySuccess: showSuccess,
              onRefreshInventory,
            });
          }
        }}
      />
    </div>
  );
};
