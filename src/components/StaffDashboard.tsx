import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Ban,
  BarChart3,
  Bell,
  BellRing,
  BookOpenCheck,
  CalendarDays,
  CalendarPlus,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Copy,
  CreditCard,
  Database,
  Download,
  Edit3,
  ExternalLink,
  FileSpreadsheet,
  Globe,
  LayoutDashboard,
  Lock,
  LogOut,
  MapPin,
  Menu,
  MessageSquare,
  Package,
  PackagePlus,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  ScanLine,
  Search,
  Send,
  Settings,
  ShieldCheck,
  Trash2,
  TrendingUp,
  Unlock,
  UserCheck,
  UserPlus,
  UserRound,
  Users,
  Warehouse,
  X,
  Zap,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import {
  DEFAULT_SUB_ADMIN_PERMISSIONS,
  VALIDATION_RULES,
  type AppNotification,
  type AuditActionCategory,
  type AuditLogEntry,
  type Beneficiary,
  type DistributionRecord,
  type DistributionSchedule,
  type NotificationType,
  type Product,
  type ProfileChangeRequest,
  type AdminProfile,
  type ProgramSettings,
  type ScheduleItem,
  type SmsLog,
  type StockLog,
  type SubAdminPermissions,
  type SubAdminUser,
  type SupportTicket,
  type UserRole,
  type Expense,
} from '../types';
import {
  compressPortraitImage,
  formatCurrency,
  formatTimestamp,
  generateCardNumber,
  generateQrToken,
  getBengaliDayName,
  normalizeBdPhone,
  normalizeDigits,
  normalizeEmail,
} from '../utils/helpers';
import { matchAndRankBeneficiaries } from '../utils/beneficiarySearch';
import {
  Calendar3DIllustration,
  Hero3DGlobeIllustration,
} from './Admin3DIllustrations';
import { BrandMark } from './BrandMark';
import { DigitalIdCard } from './DigitalIdCard';
import { PWAInstallButton } from './PWAInstallButton';
import { QrScannerPanel } from './QrScannerPanel';
import { EditBeneficiaryModal } from './EditBeneficiaryModal';
import { AdminProfileModal } from './AdminProfileModal';
import { AdminExtraReportsPanel } from './AdminExtraReportsPanel';
import { SecurityAuditBackupPanel } from './SecurityAuditBackupPanel';
import { StaffCitizenRequestsPanel } from './StaffCitizenRequestsPanel';
import { StockManagementPanel } from './StockManagementPanel';
import { BeneficiaryLimitManagerPanel } from './BeneficiaryLimitManagerPanel';
import { CancellationHistoryPanel } from './CancellationHistoryPanel';
import { Boxes as BoxesIcon, CalendarPlus as CalendarPlusIcon } from 'lucide-react';
import { useNotificationReadState } from '../hooks/useNotificationReadState';
import { recordAuditLog } from '../services/auditService';
import {
  CANCELLATION_REASON_LABELS,
  releaseScheduleStockReservation,
  reserveScheduleStock,
  saveLocalScheduleMeta,
} from '../services/inventoryLimitService';
import { useLanguage } from '../i18n/LanguageContext';
import { ReportExportCenterPanel } from './ReportExportCenterPanel';
import { FraudDetectionPanel } from './FraudDetectionPanel';
import { FloatingVoiceAgent } from './FloatingVoiceAgent';
import { executeVoiceMutationAction } from '../services/voiceAgentExecutor';
import type {
  BackupHistoryEntry,
  BeneficiaryLimitConfig,
  BeneficiaryMonthlyUsage,
  CancellationReasonCategory,
  FraudAlert,
} from '../types';
import {
  getPushPermission,
  requestPushPermission,
  sendSmsAndLog,
} from '../services/gateway';
import {
  getCachedFcmToken,
  getVapidKeySummary,
  registerFcmPushToken,
} from '../services/fcmPushService';
import {
  isSupabaseConfigured,
  testSupabaseConnection,
  syncFirebaseToSupabase,
  SUPABASE_SQL_SCHEMA,
  SUPABASE_SQL_EDITOR_URL,
  SUPABASE_TABLE_EDITOR_URL,
  SUPABASE_PROJECT_REF,
  type SupabaseTableCounts,
} from '../services/supabase';

export type StaffTab =
  | 'overview'
  | 'requests'
  | 'beneficiaries'
  | 'scanner'
  | 'products'
  | 'schedules'
  | 'notifications'
  | 'reports'
  | 'financials'
  | 'settings';

interface StaffDashboardProps {
  role: Exclude<UserRole, 'citizen'>;
  staffUid: string;
  staffEmail: string;
  adminProfile?: AdminProfile | null;
  onAdminProfileUpdated?: (updated: AdminProfile) => void;
  settings: ProgramSettings;
  products: Product[];
  schedules: DistributionSchedule[];
  beneficiaries: Beneficiary[];
  distributions: DistributionRecord[];
  notifications: AppNotification[];
  subAdmins: SubAdminUser[];
  auditLogs?: AuditLogEntry[];
  onRefreshAuditLogs?: () => void;
  supportTickets?: SupportTicket[];
  profileChangeRequests?: ProfileChangeRequest[];
  fraudAlerts?: FraudAlert[];
  backupHistory?: BackupHistoryEntry[];
  onRefreshSecurityData?: () => void;
  beneficiaryLimits?: BeneficiaryLimitConfig[];
  beneficiaryUsage?: BeneficiaryMonthlyUsage[];
  onRefreshWorkflow?: () => void;
  onRefreshInventory?: () => void;
  stockLogs?: StockLog[];
  smsLogs?: SmsLog[];
  expenses?: Expense[];
  activeTab: StaffTab;
  onTabChange: (tab: StaffTab) => void;
  onSwitchToSubAdminPreview?: () => void;
  onSwitchToCitizenPreview?: () => void;
  onLogout: () => void;
}

export const StaffDashboard: React.FC<StaffDashboardProps> = ({
  role,
  staffUid,
  staffEmail,
  adminProfile = null,
  onAdminProfileUpdated,
  settings,
  products,
  schedules,
  beneficiaries,
  distributions,
  notifications,
  subAdmins,
  auditLogs = [],
  onRefreshAuditLogs,
  supportTickets = [],
  profileChangeRequests = [],
  fraudAlerts = [],
  backupHistory = [],
  onRefreshSecurityData,
  beneficiaryLimits = [],
  beneficiaryUsage = [],
  onRefreshWorkflow,
  onRefreshInventory,
  stockLogs = [],
  smsLogs = [],
  expenses = [],
  activeTab,
  onTabChange,
  onSwitchToSubAdminPreview,
  onSwitchToCitizenPreview,
  onLogout,
}) => {
  const isAdmin = role === 'admin';
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [showAdminProfileModal, setShowAdminProfileModal] = useState(false);
  const { lang, toggleLang } = useLanguage();
  const [notifMenuOpen, setNotifMenuOpen] = useState(false);
  const [globalSearch, setGlobalSearch] = useState('');
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false);
  const [benSearchCommitted, setBenSearchCommitted] = useState(false);
  const [benSearchDropdownOpen, setBenSearchDropdownOpen] = useState(false);

  const adminDisplayName = adminProfile?.name?.trim() || (lang === 'bn' ? 'সুপার অ্যাডমিন' : 'Super Admin');
  const adminDesignation = adminProfile?.designation?.trim() || (lang === 'bn' ? 'সুপার অ্যাডমিন' : 'Super Admin');
  const adminInitials =
    adminProfile?.name
      ?.trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() || '')
      .join('') || (isAdmin ? 'AD' : 'SA');

  // Financial & Profit state & calculations
  const [expTitle, setExpTitle] = useState('');
  const [expAmount, setExpAmount] = useState('');
  const [expCategory, setExpCategory] = useState<'transport' | 'salary' | 'utility' | 'procurement' | 'other'>('procurement');
  const [expDate, setExpDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [expNote, setExpNote] = useState('');
  const [expSaving, setExpSaving] = useState(false);
  const [deletingExpId, setDeletingExpId] = useState<string | null>(null);

  const totalRevenue = useMemo(() => {
    return distributions.reduce((sum, d) => sum + (d.totalPrice || 0), 0);
  }, [distributions]);

  const procurementExpensesTotal = useMemo(() => {
    return expenses.filter((e) => e.category === 'procurement').reduce((sum, e) => sum + e.amount, 0);
  }, [expenses]);

  const productEstimatedInvestment = useMemo(() => {
    if (procurementExpensesTotal > 0) return procurementExpensesTotal;
    return products.reduce((sum, p) => sum + ((p.stockQuantity || 0) * p.fairPrice * 0.7), 0);
  }, [products, procurementExpensesTotal]);

  const additionalExpensesTotal = useMemo(() => {
    return expenses.filter((e) => e.category !== 'procurement').reduce((sum, e) => sum + e.amount, 0);
  }, [expenses]);

  // Current retail/fair-price value of unsold products in warehouse
  const currentStockRetailValue = useMemo(() => {
    return products.reduce((sum, p) => sum + (p.stockQuantity || 0) * p.fairPrice, 0);
  }, [products]);

  // Total potential sales value across all stock (sold + unsold)
  const totalPotentialSales = useMemo(() => {
    const fromProducts = currentStockRetailValue + totalRevenue;
    return fromProducts > 0 ? fromProducts : productEstimatedInvestment;
  }, [currentStockRetailValue, totalRevenue, productEstimatedInvestment]);

  // Realized Gross Profit (on distributed goods)
  // When totalRevenue === 0, realized profit is 0 (NOT negative investment!)
  const grossProfit = useMemo(() => {
    if (totalRevenue === 0) return 0;
    const costRatio = totalPotentialSales > 0 ? Math.min(1, productEstimatedInvestment / totalPotentialSales) : 1;
    const cogs = totalRevenue * costRatio;
    return Math.round(totalRevenue - cogs);
  }, [totalRevenue, totalPotentialSales, productEstimatedInvestment]);

  // Realized Net Profit (Gross Profit minus additional operational expenses)
  // When totalRevenue === 0, it stays at 0 (without alarming negative capital)
  const netProfit = useMemo(() => {
    if (totalRevenue === 0) {
      return 0;
    }
    return Math.round(grossProfit - additionalExpensesTotal);
  }, [totalRevenue, grossProfit, additionalExpensesTotal]);

  // Expected Total Profit once 100% of stock is distributed
  const expectedGrossProfit = useMemo(() => {
    return Math.max(0, Math.round(totalPotentialSales - productEstimatedInvestment));
  }, [totalPotentialSales, productEstimatedInvestment]);

  const expectedNetProfit = useMemo(() => {
    return Math.round(expectedGrossProfit - additionalExpensesTotal);
  }, [expectedGrossProfit, additionalExpensesTotal]);

  const capitalRecoveryPercent = useMemo(() => {
    if (productEstimatedInvestment <= 0) return 100;
    return Math.min(100, Math.round((totalRevenue / productEstimatedInvestment) * 100));
  }, [totalRevenue, productEstimatedInvestment]);

  const handleCreateExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || !expTitle.trim() || !expAmount) return;
    const amt = Number(expAmount);
    if (Number.isNaN(amt) || amt < 0) return;

    setExpSaving(true);
    try {
      const payload: Record<string, unknown> = {
        title: expTitle.trim().slice(0, 120),
        amount: amt,
        category: expCategory,
        expenseDate: expDate || new Date().toISOString().slice(0, 10),
        createdBy: staffEmail,
        createdAt: serverTimestamp(),
      };
      if (expNote.trim()) {
        payload.note = expNote.trim().slice(0, 200);
      }
      await setDoc(doc(collection(db, 'expenses')), payload);
      setExpTitle('');
      setExpAmount('');
      setExpNote('');
      showSuccess('নতুন খরচ বা ইনভেস্টমেন্ট সফলভাবে যুক্ত হয়েছে।');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'expenses');
    } finally {
      setExpSaving(false);
    }
  };

  const handleDeleteExpense = async (id: string) => {
    if (!isAdmin) return;
    setDeletingExpId(id);
    try {
      await deleteDoc(doc(db, 'expenses', id));
      showSuccess('খরচের হিসাব মুছে ফেলা হয়েছে।');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `expenses/${id}`);
    } finally {
      setDeletingExpId(null);
    }
  };

  // Supabase Integration & Sync State
  const [supabaseStatusMsg, setSupabaseStatusMsg] = useState<string | null>(null);
  const [supabaseStatusTone, setSupabaseStatusTone] = useState<'success' | 'warn' | 'error'>('success');
  const [supabaseTablesExist, setSupabaseTablesExist] = useState<boolean | null>(null);
  const [supabaseCounts, setSupabaseCounts] = useState<SupabaseTableCounts | null>(null);
  const [supabaseTesting, setSupabaseTesting] = useState(false);
  const [supabaseSyncing, setSupabaseSyncing] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);

  const refreshSupabaseStatus = async (notify = false) => {
    setSupabaseTesting(true);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      const res = await testSupabaseConnection(idToken);
      setSupabaseStatusMsg(res.message);
      setSupabaseTablesExist(Boolean(res.tablesExist));
      if (res.counts) {
        setSupabaseCounts(res.counts);
      }
      if (!res.ok) {
        setSupabaseStatusTone('error');
      } else if (res.tablesExist) {
        setSupabaseStatusTone('success');
        if (notify) showSuccess(res.message);
      } else {
        setSupabaseStatusTone('warn');
      }
    } finally {
      setSupabaseTesting(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'settings' && role === 'admin' && supabaseTablesExist === null && !supabaseTesting) {
      void refreshSupabaseStatus(false);
    }
  }, [activeTab, role]);

  const handleTestSupabase = async () => {
    setSupabaseStatusMsg(null);
    await refreshSupabaseStatus(true);
  };

  const handleSyncToSupabase = async () => {
    setSupabaseSyncing(true);
    setSupabaseStatusMsg(null);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      const res = await syncFirebaseToSupabase(
        beneficiaries,
        distributions,
        expenses,
        products,
        idToken
      );
      setSupabaseStatusMsg(res.message);
      if (res.ok) {
        setSupabaseStatusTone('success');
        setSupabaseTablesExist(true);
        showSuccess(res.message);
        const latest = await testSupabaseConnection(idToken);
        if (latest.counts) {
          setSupabaseCounts(latest.counts);
        }
      } else if (res.needsSchemaRun) {
        setSupabaseStatusTone('warn');
        setSupabaseTablesExist(false);
      } else {
        setSupabaseStatusTone('error');
      }
    } finally {
      setSupabaseSyncing(false);
    }
  };

  const handleCopySqlSchema = async () => {
    try {
      await navigator.clipboard.writeText(SUPABASE_SQL_SCHEMA);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = SUPABASE_SQL_SCHEMA;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    }
    setCopiedSql(true);
    showSuccess('সুপাবেজ SQL DDL স্ক্রিপ্ট ক্লিপবোর্ডে কপি হয়েছে!');
    setTimeout(() => setCopiedSql(false), 3000);
  };

  const [statusFilter, setStatusFilter] = useState<
    'all' | 'pending' | 'approved' | 'rejected' | 'suspended' | 'correction'
  >('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [showAddBeneficiary, setShowAddBeneficiary] = useState(false);
  const [previewCardUser, setPreviewCardUser] = useState<Beneficiary | null>(null);
  const [rejectTarget, setRejectTarget] = useState<Beneficiary | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [correctionTarget, setCorrectionTarget] = useState<Beneficiary | null>(null);
  const [correctionNote, setCorrectionNote] = useState('');
  const [correctionSaving, setCorrectionSaving] = useState(false);
  const [suspendTarget, setSuspendTarget] = useState<Beneficiary | null>(null);
  const [suspendReason, setSuspendReason] = useState('');
  const [suspendSaving, setSuspendSaving] = useState(false);
  const [selectedPreviewNid, setSelectedPreviewNid] = useState<string>('');

  const [bName, setBName] = useState('');
  const [bFather, setBFather] = useState('');
  const [bMother, setBMother] = useState('');
  const [bNid, setBNid] = useState('');
  const [bPhone, setBPhone] = useState('');
  const [bEmail, setBEmail] = useState('');
  const [bWard, setBWard] = useState('');
  const [bCenter, setBCenter] = useState('');
  const [bNomineeName, setBNomineeName] = useState('');
  const [bNomineeRelation, setBNomineeRelation] = useState('');
  const [bNomineeNid, setBNomineeNid] = useState('');
  const [bNomineePhone, setBNomineePhone] = useState('');
  const [bPhotoUrl, setBPhotoUrl] = useState('');
  const [bAutoApprove, setBAutoApprove] = useState(true);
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

  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [pName, setPName] = useState('');
  const [pUnit, setPUnit] = useState('');
  const [pFairPrice, setPFairPrice] = useState('');
  const [pMarketPrice, setPMarketPrice] = useState('');
  const [pStockQty, setPStockQty] = useState('');
  const [pUnitPerBen, setPUnitPerBen] = useState('1');
  const [pImageUrl, setPImageUrl] = useState('');
  const [pNotifyPriceChange, setPNotifyPriceChange] = useState(true);
  const [pSaving, setPSaving] = useState(false);
  const [stockIntakeTarget, setStockIntakeTarget] = useState<Product | null>(null);
  const [stockIntakeQty, setStockIntakeQty] = useState('');
  const [stockIntakeNote, setStockIntakeNote] = useState('');
  const [stockIntakeSaving, setStockIntakeSaving] = useState(false);

  const [editingSchedule, setEditingSchedule] = useState<DistributionSchedule | null>(null);
  const [sTitle, setSTitle] = useState('');
  const [sDate, setSDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [sTime, setSTime] = useState('সকাল ৯:০০ - দুপুর ১২:০০');
  const [sWard, setSWard] = useState('');
  const [sCenter, setSCenter] = useState('');
  const [sSelectedProductIds, setSSelectedProductIds] = useState<string[]>([]);
  const [sItemOverrides, setSItemOverrides] = useState<
    Record<string, { quantity?: string; price?: string }>
  >({});
  const [sNotifyScheduleChange, setSNotifyScheduleChange] = useState(true);
  const [prodSubView, setProdSubView] = useState<'catalog' | 'inventory'>('catalog');
  const [benSubView, setBenSubView] = useState<'list' | 'limits'>('list');
  const [cancelScheduleTarget, setCancelScheduleTarget] = useState<DistributionSchedule | null>(
    null
  );
  const [cancelScheduleCategory, setCancelScheduleCategory] =
    useState<CancellationReasonCategory>('administrative');
  const [cancelScheduleReason, setCancelScheduleReason] = useState('');
  const [cancelScheduleDetails, setCancelScheduleDetails] = useState('');
  const [cancelAutoReleaseStock, setCancelAutoReleaseStock] = useState(true);
  const [cancelScheduleSaving, setCancelScheduleSaving] = useState(false);

  const [rescheduleTarget, setRescheduleTarget] = useState<DistributionSchedule | null>(null);
  const [rescheduleDate, setRescheduleDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [rescheduleTimeRange, setRescheduleTimeRange] = useState('সকাল ৯:০০ - দুপুর ১২:০০');
  const [rescheduleLocation, setRescheduleLocation] = useState('');
  const [rescheduleSaving, setRescheduleSaving] = useState(false);
  const [rescheduleError, setRescheduleError] = useState<string | null>(null);

  const [reserveTarget, setReserveTarget] = useState<DistributionSchedule | null>(null);
  const [reserveCount, setReserveCount] = useState('50');
  const [reserveSaving, setReserveSaving] = useState(false);
  const [reserveError, setReserveError] = useState<string | null>(null);
  const [releasingScheduleId, setReleasingScheduleId] = useState<string | null>(null);

  const [sSaving, setSSaving] = useState(false);
  const [broadcastingScheduleId, setBroadcastingScheduleId] = useState<string | null>(null);
  const [feedbackBanner, setFeedbackBanner] = useState<string | null>(null);

  const [customNotifTitle, setCustomNotifTitle] = useState('');
  const [customNotifMsg, setCustomNotifMsg] = useState('');
  const [customNotifType, setCustomNotifType] =
    useState<NotificationType>('distribution_announcement');
  const [customNotifAudience, setCustomNotifAudience] = useState<'all' | 'ward' | 'selected'>(
    'all'
  );
  const [customNotifWard, setCustomNotifWard] = useState('');
  const [customNotifSelectedEmails, setCustomNotifSelectedEmails] = useState<string[]>([]);
  const [customNotifUserSearch, setCustomNotifUserSearch] = useState('');
  const [sendSmsOnNotif, setSendSmsOnNotif] = useState(true);
  const [customNotifSaving, setCustomNotifSaving] = useState(false);
  const [deletingNotifId, setDeletingNotifId] = useState<string | null>(null);
  const [clearingAllNotifs, setClearingAllNotifs] = useState(false);
  const [confirmClearNotifs, setConfirmClearNotifs] = useState(false);

  const [brandName, setBrandName] = useState(settings.brandName);
  const [brandSubtitle, setBrandSubtitle] = useState(settings.brandSubtitle);
  const [monthlyFrequency, setMonthlyFrequency] = useState(String(settings.monthlyFrequency));
  const [smsGatewayEnabled, setSmsGatewayEnabled] = useState(Boolean(settings.smsGatewayEnabled));
  const [smsProviderName, setSmsProviderName] = useState(
    settings.smsProviderName || 'স্থানীয় SMS গেটওয়ে'
  );
  const [adminOnlyFinalApproval, setAdminOnlyFinalApproval] = useState(
    Boolean(settings.adminOnlyFinalApproval)
  );
  const [pushPerm, setPushPerm] = useState(() => getPushPermission());
  const [fcmToken, setFcmToken] = useState<string | null>(() => getCachedFcmToken(staffEmail));
  const [fcmBusy, setFcmBusy] = useState(false);
  const [fcmNote, setFcmNote] = useState<string | null>(null);
  const [fcmCopied, setFcmCopied] = useState(false);
  const vapidSummary = useMemo(() => getVapidKeySummary(), []);
  const [settingsSaving, setSettingsSaving] = useState(false);

  useEffect(() => {
    setBrandName(settings.brandName);
    setBrandSubtitle(settings.brandSubtitle);
    setMonthlyFrequency(String(settings.monthlyFrequency));
    setSmsGatewayEnabled(Boolean(settings.smsGatewayEnabled));
    setSmsProviderName(settings.smsProviderName || 'স্থানীয় SMS গেটওয়ে');
    setAdminOnlyFinalApproval(Boolean(settings.adminOnlyFinalApproval));
  }, [
    settings.brandName,
    settings.brandSubtitle,
    settings.monthlyFrequency,
    settings.smsGatewayEnabled,
    settings.smsProviderName,
    settings.adminOnlyFinalApproval,
  ]);

  const [subEmail, setSubEmail] = useState('');
  const [subName, setSubName] = useState('');
  const [subNid, setSubNid] = useState('');
  const [subPhone, setSubPhone] = useState('');
  const [subWard, setSubWard] = useState('');
  const [subDealerName, setSubDealerName] = useState('');
  const [subQuota, setSubQuota] = useState('');
  const [subStockNote, setSubStockNote] = useState('');
  const [subPermissions, setSubPermissions] = useState<SubAdminPermissions>({
    ...DEFAULT_SUB_ADMIN_PERMISSIONS,
  });
  const [editingSubAdmin, setEditingSubAdmin] = useState<SubAdminUser | null>(null);
  const [subSaving, setSubSaving] = useState(false);
  const [subError, setSubError] = useState<string | null>(null);

  const [reportMonth, setReportMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [reportWard, setReportWard] = useState('');

  const approvedUsers = useMemo(
    () => beneficiaries.filter((b) => b.status === 'approved'),
    [beneficiaries]
  );
  const approvedCount = approvedUsers.length;
  const pendingCount = beneficiaries.filter((b) => b.status === 'pending').length;
  const suspendedCount = beneficiaries.filter((b) => b.isSuspended === true).length;
  const correctionCount = beneficiaries.filter((b) => b.correctionRequested === true).length;
  const unlockedCount = schedules.filter((s) => !s.isLocked && s.status !== 'cancelled').length;

  const activePreviewBeneficiary =
    approvedUsers.find((b) => b.nidNumber === selectedPreviewNid) ||
    approvedUsers[0] ||
    null;

  const nextSchedule =
    schedules.find((s) => !s.isLocked) || schedules[0] || null;

  const approvalRate =
    beneficiaries.length > 0
      ? Math.round((approvedCount / beneficiaries.length) * 100)
      : 100;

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
    tab: StaffTab,
    filter?: 'all' | 'pending' | 'approved' | 'rejected' | 'suspended' | 'correction'
  ) => {
    if (filter) setStatusFilter(filter);
    onTabChange(tab);
    setSidebarOpen(false);
  };

  const globalSearchMatches = useMemo(
    () =>
      globalSearch.trim()
        ? matchAndRankBeneficiaries(beneficiaries, globalSearch).slice(0, 8)
        : [],
    [beneficiaries, globalSearch]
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
    onTabChange('beneficiaries');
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
    const base = beneficiaries.filter((b) => {
      const matchesStatus =
        effectiveFilter === 'all' ||
        (effectiveFilter === 'suspended'
          ? b.isSuspended === true
          : effectiveFilter === 'correction'
            ? b.correctionRequested === true
            : b.status === effectiveFilter);
      const matchesWard =
        !selectedWardFilter || (b.ward || '').trim() === selectedWardFilter;
      const matchesCenter =
        !selectedCenterFilter || (b.center || '').trim() === selectedCenterFilter;
      return matchesStatus && matchesWard && matchesCenter;
    });
    return searchQuery.trim() ? matchAndRankBeneficiaries(base, searchQuery) : base;
  }, [beneficiaries, effectiveFilter, selectedWardFilter, selectedCenterFilter, searchQuery]);

  const recentActivities = useMemo(() => {
    const events: {
      id: string;
      title: string;
      subtitle: string;
      timeLabel: string;
      sortMs: number;
      tone: 'blue' | 'emerald' | 'violet' | 'amber';
    }[] = [];

    beneficiaries.slice(0, 4).forEach((b) => {
      events.push({
        id: `ben-${b.nidNumber}`,
        title: b.status === 'approved' ? 'গ্রাহক অনুমোদিত' : 'নতুন নিবন্ধন অনুরোধ',
        subtitle: `${b.name} (${b.nidNumber})`,
        timeLabel: formatTimestamp(b.updatedAt || b.createdAt),
        sortMs: (b.updatedAt || b.createdAt)?.toMillis?.() || 0,
        tone: b.status === 'approved' ? 'emerald' : 'blue',
      });
    });

    distributions.slice(0, 4).forEach((d) => {
      events.push({
        id: `dist-${d.id}`,
        title: 'পণ্য বিতরণ সম্পন্ন',
        subtitle: `${d.beneficiaryName} · ${d.scheduleTitle}`,
        timeLabel: formatTimestamp(d.confirmedAt),
        sortMs: d.confirmedAt?.toMillis?.() || 0,
        tone: 'violet',
      });
    });

    notifications.slice(0, 3).forEach((n) => {
      events.push({
        id: `not-${n.id}`,
        title: 'নোটিফিকেশন প্রেরিত',
        subtitle: n.title,
        timeLabel: formatTimestamp(n.createdAt),
        sortMs: n.createdAt?.toMillis?.() || 0,
        tone: 'amber',
      });
    });

    return events.sort((a, b) => b.sortMs - a.sortMs).slice(0, 4);
  }, [beneficiaries, distributions, notifications]);

  // -------------------------------------------------------
  // Beneficiary Handlers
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
        status: bAutoApprove ? 'approved' : 'pending',
        registeredBy: isAdmin ? 'admin' : 'sub_admin',
        approvedBy: bAutoApprove ? staffEmail : '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (bWard.trim()) {
        payload.ward = bWard.trim().slice(0, VALIDATION_RULES.WARD_MAX);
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

  const isPermissionDenied = (err: unknown): boolean =>
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    String((err as { code?: unknown }).code || '') === 'permission-denied';

  const logStaffAction = (
    category: AuditActionCategory,
    action: string,
    details: string,
    targetId?: string
  ) => {
    void recordAuditLog({
      category,
      action,
      details,
      actorEmail: staffEmail,
      actorRole: role,
      targetId,
    }).then(() => onRefreshAuditLogs?.());
  };

  const sendNotificationSafe = async (params: {
    type: NotificationType;
    title: string;
    message: string;
    targetScope: 'all' | 'user';
    targetEmail?: string;
    targetNid?: string;
    targetWard?: string;
    scheduleId?: string;
  }) => {
    const base: Record<string, unknown> = {
      type: params.type,
      title: params.title.trim().slice(0, 160),
      message: params.message.trim().slice(0, 1500),
      targetScope: params.targetScope,
      targetEmail: (params.targetEmail || '').trim().toLowerCase(),
      createdBy: staffEmail,
      createdAt: serverTimestamp(),
    };
    if (params.targetNid) base.targetNid = params.targetNid;
    if (params.targetWard) base.targetWard = params.targetWard.trim().slice(0, 120);
    if (params.scheduleId) base.scheduleId = params.scheduleId;

    try {
      await setDoc(doc(collection(db, 'notifications')), base);
    } catch (err) {
      if (isPermissionDenied(err)) {
        const legacy: Record<string, unknown> = {
          type: 'distribution_announcement',
          title: params.title.trim().slice(0, 160),
          message: params.message.trim().slice(0, 1500),
          targetScope: params.targetScope,
          targetEmail: (params.targetEmail || '').trim().toLowerCase(),
          createdBy: staffEmail,
          createdAt: serverTimestamp(),
        };
        if (params.targetNid) legacy.targetNid = params.targetNid;
        if (params.scheduleId) legacy.scheduleId = params.scheduleId;
        await setDoc(doc(collection(db, 'notifications')), legacy);
      } else {
        throw err;
      }
    }
  };

  const handleApproveBeneficiary = async (b: Beneficiary) => {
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
        if (!isPermissionDenied(err)) throw err;
        await updateDoc(doc(db, 'beneficiaries', b.nidNumber), {
          status: 'approved',
          rejectionReason: '',
          approvedBy: staffEmail,
          updatedAt: serverTimestamp(),
        });
      }

      if (b.ownerEmail) {
        await sendNotificationSafe({
          type: 'account_approved',
          title: 'আপনার স্মার্ট কার্ড অনুমোদিত হয়েছে',
          message: `${b.name} (NID: ${b.nidNumber}), আপনার নিবন্ধন অনুমোদন করা হয়েছে। এখন আপনি অ্যাপ থেকে আপনার QR কোডসহ ডিজিটাল স্মার্ট কার্ড দেখতে ও প্রিন্ট করতে পারবেন।`,
          targetScope: 'user',
          targetEmail: b.ownerEmail,
          targetNid: b.nidNumber,
        });
      }

      logStaffAction('user_management', 'আবেদন অনুমোদন', `${b.name} (NID: ${b.nidNumber})`, b.nidNumber);
      showSuccess(`${b.name}-এর আবেদন অনুমোদিত হয়েছে।`);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `beneficiaries/${b.nidNumber}`);
    }
  };

  const handleRejectBeneficiary = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectTarget) return;
    const reason = rejectReason.trim() || 'NID তথ্যে অসঙ্গতি রয়েছে।';

    try {
      await updateDoc(doc(db, 'beneficiaries', rejectTarget.nidNumber), {
        status: 'rejected',
        rejectionReason: reason,
        approvedBy: staffEmail,
        updatedAt: serverTimestamp(),
      });

      if (rejectTarget.ownerEmail) {
        await sendNotificationSafe({
          type: 'account_rejected',
          title: 'নিবন্ধন আবেদন বাতিল করা হয়েছে',
          message: `${rejectTarget.name}, আপনার আবেদনটি বাতিল হয়েছে। কারণ: ${reason}। আপনি তথ্য সংশোধন করে পুনরায় জমা দিতে পারবেন।`,
          targetScope: 'user',
          targetEmail: rejectTarget.ownerEmail,
          targetNid: rejectTarget.nidNumber,
        });
      }

      logStaffAction(
        'user_management',
        'আবেদন বাতিল',
        `${rejectTarget.name} (NID: ${rejectTarget.nidNumber}) · কারণ: ${reason}`,
        rejectTarget.nidNumber
      );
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
    if (!correctionTarget) return;
    const note = correctionNote.trim();
    if (note.length < 3) return;
    setCorrectionSaving(true);
    try {
      await updateDoc(doc(db, 'beneficiaries', correctionTarget.nidNumber), {
        correctionRequested: true,
        correctionNote: note.slice(0, 300),
        updatedAt: serverTimestamp(),
      });
      if (correctionTarget.ownerEmail) {
        await sendNotificationSafe({
          type: 'correction_requested',
          title: 'তথ্য সংশোধনের অনুরোধ',
          message: `${correctionTarget.name} (NID: ${correctionTarget.nidNumber}), আপনার নিবন্ধন তথ্য সংশোধন করা প্রয়োজন। নির্দেশনা: ${note}`,
          targetScope: 'user',
          targetEmail: correctionTarget.ownerEmail,
          targetNid: correctionTarget.nidNumber,
        });
      }
      logStaffAction(
        'user_management',
        'তথ্য সংশোধন অনুরোধ',
        `${correctionTarget.name} (NID: ${correctionTarget.nidNumber}) · ${note}`,
        correctionTarget.nidNumber
      );
      showSuccess(`${correctionTarget.name}-এর কাছে তথ্য সংশোধনের অনুরোধ পাঠানো হয়েছে।`);
      setCorrectionTarget(null);
      setCorrectionNote('');
    } catch (err) {
      if (isPermissionDenied(err)) {
        if (correctionTarget.ownerEmail) {
          try {
            await sendNotificationSafe({
              type: 'correction_requested',
              title: 'তথ্য সংশোধনের অনুরোধ',
              message: `${correctionTarget.name} (NID: ${correctionTarget.nidNumber}), নির্দেশনা: ${note}`,
              targetScope: 'user',
              targetEmail: correctionTarget.ownerEmail,
              targetNid: correctionTarget.nidNumber,
            });
          } catch {
            // ignore
          }
        }
        showSuccess(
          'সংশোধন নোটিফিকেশন পাঠানো হয়েছে; স্ট্যাটাস ব্যাজ সংরক্ষণে Firebase Console-এ আপডেটেড firestore.rules পাবলিশ করুন।'
        );
        setCorrectionTarget(null);
        setCorrectionNote('');
      } else {
        handleFirestoreError(
          err,
          OperationType.UPDATE,
          `beneficiaries/${correctionTarget.nidNumber}`
        );
      }
    } finally {
      setCorrectionSaving(false);
    }
  };

  const handleConfirmSuspendBeneficiary = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!suspendTarget) return;
    const reason = suspendReason.trim() || 'প্রশাসনিক যাচাইয়ের জন্য সাময়িকভাবে স্থগিত করা হয়েছে।';
    setSuspendSaving(true);
    try {
      await updateDoc(doc(db, 'beneficiaries', suspendTarget.nidNumber), {
        isSuspended: true,
        suspensionReason: reason.slice(0, 300),
        updatedAt: serverTimestamp(),
      });
      if (suspendTarget.ownerEmail) {
        await sendNotificationSafe({
          type: 'account_status',
          title: 'আপনার কার্ড সাময়িকভাবে স্থগিত করা হয়েছে',
          message: `${suspendTarget.name} (NID: ${suspendTarget.nidNumber}), আপনার অ্যাকাউন্টটি স্থগিত করা হয়েছে। কারণ: ${reason}`,
          targetScope: 'user',
          targetEmail: suspendTarget.ownerEmail,
          targetNid: suspendTarget.nidNumber,
        });
      }
      logStaffAction(
        'user_management',
        'গ্রাহক অ্যাকাউন্ট স্থগিত',
        `${suspendTarget.name} (NID: ${suspendTarget.nidNumber}) · কারণ: ${reason}`,
        suspendTarget.nidNumber
      );
      showSuccess(`${suspendTarget.name}-এর অ্যাকাউন্ট স্থগিত করা হয়েছে।`);
      setSuspendTarget(null);
      setSuspendReason('');
    } catch (err) {
      if (isPermissionDenied(err)) {
        showSuccess(
          'অ্যাকাউন্ট স্থগিত করতে Firebase Console > Firestore > Rules-এ আপডেটেড firestore.rules পাবলিশ করুন।'
        );
      } else {
        handleFirestoreError(err, OperationType.UPDATE, `beneficiaries/${suspendTarget.nidNumber}`);
      }
    } finally {
      setSuspendSaving(false);
    }
  };

  const handleReactivateBeneficiary = async (b: Beneficiary) => {
    try {
      await updateDoc(doc(db, 'beneficiaries', b.nidNumber), {
        isSuspended: false,
        suspensionReason: '',
        updatedAt: serverTimestamp(),
      });
      if (b.ownerEmail) {
        await sendNotificationSafe({
          type: 'account_status',
          title: 'আপনার কার্ড পুনরায় সক্রিয় করা হয়েছে',
          message: `${b.name} (NID: ${b.nidNumber}), আপনার স্মার্ট কার্ড পুনরায় সক্রিয় করা হয়েছে।`,
          targetScope: 'user',
          targetEmail: b.ownerEmail,
          targetNid: b.nidNumber,
        });
      }
      logStaffAction(
        'user_management',
        'গ্রাহক অ্যাকাউন্ট সক্রিয়',
        `${b.name} (NID: ${b.nidNumber})`,
        b.nidNumber
      );
      showSuccess(`${b.name}-এর অ্যাকাউন্ট পুনরায় সক্রিয় করা হয়েছে।`);
    } catch (err) {
      if (isPermissionDenied(err)) {
        showSuccess(
          'স্ট্যাটাস আপডেটে Firebase Console > Firestore > Rules-এ আপডেটেড firestore.rules পাবলিশ করুন।'
        );
      } else {
        handleFirestoreError(err, OperationType.UPDATE, `beneficiaries/${b.nidNumber}`);
      }
    }
  };

  // -------------------------------------------------------
  // Product Handlers (Admin Only)
  // -------------------------------------------------------
  const handleProductImageSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await compressPortraitImage(file);
      setPImageUrl(dataUrl);
    } catch (err) {
      showSuccess(err instanceof Error ? err.message : 'পণ্যের ছবি প্রসেস করা যায়নি।');
    }
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    const fair = Number(pFairPrice);
    const market = pMarketPrice ? Number(pMarketPrice) : undefined;
    const stockInput = pStockQty.trim() !== '' ? Number(pStockQty) : undefined;
    const unitPerBenInput = pUnitPerBen.trim() !== '' ? Number(pUnitPerBen) : undefined;
    if (!pName.trim() || !pUnit.trim() || Number.isNaN(fair) || fair < 0) return;

    setPSaving(true);
    try {
      const payload: Record<string, unknown> = {
        name: pName.trim().slice(0, 100),
        unit: pUnit.trim().slice(0, 40),
        fairPrice: fair,
        isActive: editingProduct ? editingProduct.isActive : true,
        updatedAt: serverTimestamp(),
      };
      if (market !== undefined && !Number.isNaN(market) && market >= 0) {
        payload.marketPrice = market;
      }
      if (
        unitPerBenInput !== undefined &&
        !Number.isNaN(unitPerBenInput) &&
        unitPerBenInput > 0 &&
        unitPerBenInput <= 1000
      ) {
        payload.unitPerBeneficiary = unitPerBenInput;
      }
      if (pImageUrl) {
        payload.imageUrl = pImageUrl;
      } else if (editingProduct && editingProduct.imageUrl) {
        payload.imageUrl = '';
      }

      let imageSkippedForLegacyRules = false;
      if (editingProduct) {
        const oldFairPrice = editingProduct.fairPrice;
        if (stockInput !== undefined && !Number.isNaN(stockInput) && stockInput >= 0) {
          payload.stockQuantity = stockInput;
          const prevAllocated =
            typeof editingProduct.allocatedQuantity === 'number'
              ? editingProduct.allocatedQuantity
              : stockInput;
          payload.allocatedQuantity = Math.max(prevAllocated, stockInput);
          if (typeof editingProduct.distributedQuantity !== 'number') {
            payload.distributedQuantity = 0;
          }
        }
        try {
          await updateDoc(doc(db, 'products', editingProduct.id), payload);
        } catch (err) {
          if (isPermissionDenied(err) && 'imageUrl' in payload) {
            const withoutImg = { ...payload };
            delete withoutImg.imageUrl;
            await updateDoc(doc(db, 'products', editingProduct.id), withoutImg);
            imageSkippedForLegacyRules = true;
          } else {
            throw err;
          }
        }
        if (oldFairPrice !== fair && pNotifyPriceChange) {
          await sendNotificationSafe({
            type: 'price_update',
            title: `পণ্যের মূল্য আপডেট: ${pName.trim()}`,
            message: `${pName.trim()} (${pUnit.trim()})-এর ন্যায্য মূল্য ${formatCurrency(oldFairPrice)} থেকে পরিবর্তন করে ${formatCurrency(fair)} নির্ধারণ করা হয়েছে।`,
            targetScope: 'all',
          });
        }
        logStaffAction(
          'product',
          'পণ্য ও মূল্য আপডেট',
          `${pName.trim()} (${pUnit.trim()}): ${formatCurrency(oldFairPrice)} → ${formatCurrency(fair)}`,
          editingProduct.id
        );
        showSuccess(
          imageSkippedForLegacyRules
            ? 'পণ্যের তথ্য ও মূল্য আপডেট হয়েছে (ছবি সংরক্ষণে আপডেটেড firestore.rules পাবলিশ করুন)।'
            : oldFairPrice !== fair && pNotifyPriceChange
              ? 'পণ্যের তথ্য, মূল্য আপডেট হয়েছে এবং সকল গ্রাহককে মূল্য পরিবর্তনের নোটিফিকেশন পাঠানো হয়েছে।'
              : 'পণ্যের তথ্য, মূল্য ও স্টক আপডেট করা হয়েছে।'
        );
      } else {
        if (stockInput !== undefined && !Number.isNaN(stockInput) && stockInput >= 0) {
          payload.stockQuantity = stockInput;
          payload.allocatedQuantity = stockInput;
          payload.distributedQuantity = 0;
        }
        const prodRef = doc(collection(db, 'products'));
        try {
          await setDoc(prodRef, payload);
        } catch (err) {
          if (isPermissionDenied(err) && 'imageUrl' in payload) {
            const withoutImg = { ...payload };
            delete withoutImg.imageUrl;
            await setDoc(prodRef, withoutImg);
            imageSkippedForLegacyRules = true;
          } else {
            throw err;
          }
        }
        if (stockInput !== undefined && !Number.isNaN(stockInput) && stockInput > 0) {
          await setDoc(doc(collection(db, 'stockLogs')), {
            type: 'stock_in',
            productId: prodRef.id,
            productName: pName.trim().slice(0, 100),
            quantity: stockInput,
            note: 'প্রাথমিক গুদাম স্টক যুক্ত',
            createdBy: staffEmail,
            createdAt: serverTimestamp(),
          });
        }
        logStaffAction(
          'product',
          'নতুন পণ্য যুক্ত',
          `${pName.trim()} (${pUnit.trim()}): ${formatCurrency(fair)}`,
          prodRef.id
        );
        showSuccess(
          imageSkippedForLegacyRules
            ? 'নতুন পণ্য তালিকাভুক্ত হয়েছে (ছবি সংরক্ষণে আপডেটেড firestore.rules পাবলিশ করুন)।'
            : 'নতুন পণ্য ও স্টক তালিকাভুক্ত করা হয়েছে।'
        );
      }

      setEditingProduct(null);
      setPName('');
      setPUnit('');
      setPFairPrice('');
      setPMarketPrice('');
      setPStockQty('');
      setPUnitPerBen('1');
      setPImageUrl('');
      setPNotifyPriceChange(true);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'products');
    } finally {
      setPSaving(false);
    }
  };

  const handleStockIntakeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || !stockIntakeTarget) return;
    const addQty = Number(stockIntakeQty);
    if (Number.isNaN(addQty) || addQty <= 0) return;

    setStockIntakeSaving(true);
    try {
      const prodRef = doc(db, 'products', stockIntakeTarget.id);
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(prodRef);
        if (!snap.exists()) return;
        const data = snap.data() as Product;
        const curStock = typeof data.stockQuantity === 'number' ? data.stockQuantity : 0;
        const curAlloc = typeof data.allocatedQuantity === 'number' ? data.allocatedQuantity : curStock;
        const curDist = typeof data.distributedQuantity === 'number' ? data.distributedQuantity : 0;
        tx.update(prodRef, {
          stockQuantity: curStock + addQty,
          allocatedQuantity: curAlloc + addQty,
          distributedQuantity: curDist,
          updatedAt: serverTimestamp(),
        });
        const logRef = doc(collection(db, 'stockLogs'));
        const logPayload: Record<string, unknown> = {
          type: 'stock_in',
          productId: stockIntakeTarget.id,
          productName: data.name,
          quantity: addQty,
          createdBy: staffEmail,
          createdAt: serverTimestamp(),
        };
        if (stockIntakeNote.trim()) {
          logPayload.note = stockIntakeNote.trim().slice(0, 200);
        }
        tx.set(logRef, logPayload);
      });
      showSuccess(`${stockIntakeTarget.name}-এ ${addQty} একক নতুন স্টক যুক্ত হয়েছে।`);
      setStockIntakeTarget(null);
      setStockIntakeQty('');
      setStockIntakeNote('');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `products/${stockIntakeTarget.id}`);
    } finally {
      setStockIntakeSaving(false);
    }
  };

  const handleToggleProductActive = async (product: Product) => {
    if (!isAdmin) return;
    try {
      await updateDoc(doc(db, 'products', product.id), {
        isActive: !product.isActive,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `products/${product.id}`);
    }
  };

  const handleDeleteProduct = async (productId: string) => {
    if (!isAdmin) return;
    try {
      await deleteDoc(doc(db, 'products', productId));
      showSuccess('পণ্যটি তালিকা থেকে মুছে ফেলা হয়েছে।');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `products/${productId}`);
    }
  };

  const handleLoadStarterProducts = async () => {
    if (!isAdmin) return;
    const starters = [
      { name: 'মিনিকেট / আটাশ চাল', unit: '৫ কেজি', fairPrice: 150, marketPrice: 340 },
      { name: 'সয়াবিন তেল', unit: '২ লিটার', fairPrice: 200, marketPrice: 340 },
      { name: 'মসুর ডাল', unit: '২ কেজি', fairPrice: 120, marketPrice: 260 },
      { name: 'চিনি', unit: '১ কেজি', fairPrice: 70, marketPrice: 135 },
      { name: 'দেশি পেঁয়াজ', unit: '২ কেজি', fairPrice: 70, marketPrice: 160 },
    ];
    setPSaving(true);
    try {
      for (const item of starters) {
        await setDoc(doc(collection(db, 'products')), {
          ...item,
          isActive: true,
          updatedAt: serverTimestamp(),
        });
      }
      showSuccess('৫টি ন্যায্য মূল্যের প্রয়োজনীয় পণ্য তালিকায় যুক্ত হয়েছে।');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'products');
    } finally {
      setPSaving(false);
    }
  };

  // -------------------------------------------------------
  // Schedule & Notification Handlers
  // -------------------------------------------------------
  const toggleScheduleProduct = (id: string) => {
    setSSelectedProductIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const selectedScheduleItems: ScheduleItem[] = products
    .filter((p) => sSelectedProductIds.includes(p.id))
    .map((p) => {
      const ov = sItemOverrides[p.id];
      const parsedPrice =
        ov?.price !== undefined && ov.price.trim() !== '' && !Number.isNaN(Number(ov.price))
          ? Math.max(0, Number(ov.price))
          : p.fairPrice;
      const parsedQty =
        ov?.quantity !== undefined &&
        ov.quantity.trim() !== '' &&
        !Number.isNaN(Number(ov.quantity)) &&
        Number(ov.quantity) > 0
          ? Number(ov.quantity)
          : undefined;
      return {
        productId: p.id,
        name: p.name,
        unit: p.unit,
        price: parsedPrice,
        ...(parsedQty !== undefined && parsedQty !== 1 ? { quantity: parsedQty } : {}),
      };
    });

  const computedTotal = selectedScheduleItems.reduce((sum, i) => sum + i.price, 0);

  const resetScheduleForm = () => {
    setEditingSchedule(null);
    setSTitle('');
    setSDate(new Date().toISOString().slice(0, 10));
    setSTime('সকাল ৯:০০ - দুপুর ১২:০০');
    setSWard('');
    setSCenter('');
    setSSelectedProductIds([]);
    setSItemOverrides({});
    setSNotifyScheduleChange(true);
  };

  const startEditSchedule = (sch: DistributionSchedule) => {
    setEditingSchedule(sch);
    setSTitle(sch.title);
    setSDate(sch.distributionDate);
    setSTime(sch.timeRange);
    setSWard(sch.ward || '');
    setSCenter(sch.center || (!sch.ward ? sch.location : ''));
    setSSelectedProductIds(sch.items.map((i) => i.productId));
    const overrides: Record<string, { quantity?: string; price?: string }> = {};
    sch.items.forEach((i) => {
      overrides[i.productId] = {
        quantity: typeof i.quantity === 'number' ? String(i.quantity) : '1',
        price: String(i.price),
      };
    });
    setSItemOverrides(overrides);
    setSNotifyScheduleChange(true);
  };

  const handleCreateSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanWard = sWard.trim();
    const cleanCenter = sCenter.trim();
    const combinedLocation = [cleanWard, cleanCenter].filter(Boolean).join(' · ');
    if (!isAdmin || !sTitle.trim() || !sDate || combinedLocation.length < 2) return;

    setSSaving(true);
    try {
      const dayName = getBengaliDayName(sDate) || 'নির্ধারিত দিন';
      if (editingSchedule) {
        const updatePayload: Record<string, unknown> = {
          title: sTitle.trim(),
          distributionDate: sDate,
          dayName,
          timeRange: sTime.trim() || 'সকাল ৯:০০ - দুপুর ১২:০০',
          location: combinedLocation,
          ward: cleanWard,
          center: cleanCenter,
          items: selectedScheduleItems,
          totalPrice: computedTotal,
          updatedAt: serverTimestamp(),
        };
        await updateDoc(doc(db, 'schedules', editingSchedule.id), updatePayload);
        if (sNotifyScheduleChange) {
          await sendNotificationSafe({
            type: 'schedule_change',
            title: `সময়সূচি আপডেট: ${sTitle.trim()}`,
            message: `নতুন তারিখ: ${sDate} (${dayName}), সময়: ${sTime.trim() || 'সকাল ৯:০০ - দুপুর ১২:০০'}, স্থান: ${combinedLocation}। মোট প্যাকেজ মূল্য: ${formatCurrency(computedTotal)}।`,
            targetScope: 'all',
            scheduleId: editingSchedule.id,
          });
        }
        logStaffAction(
          'schedule',
          'সময়সূচি আপডেট',
          `${sTitle.trim()} (${sDate} · ${combinedLocation})`,
          editingSchedule.id
        );
        resetScheduleForm();
        showSuccess(
          sNotifyScheduleChange
            ? 'বিতরণ সময়সূচি আপডেট হয়েছে এবং গ্রাহকদের পরিবর্তনের নোটিফিকেশন পাঠানো হয়েছে।'
            : 'বিতরণ সময়সূচি সফলভাবে আপডেট হয়েছে।'
        );
      } else {
        const schRef = doc(collection(db, 'schedules'));
        await setDoc(schRef, {
          title: sTitle.trim(),
          distributionDate: sDate,
          dayName,
          timeRange: sTime.trim() || 'সকাল ৯:০০ - দুপুর ১২:০০',
          location: combinedLocation,
          ...(cleanWard ? { ward: cleanWard } : {}),
          ...(cleanCenter ? { center: cleanCenter } : {}),
          items: selectedScheduleItems,
          totalPrice: computedTotal,
          isLocked: true,
          notificationSent: false,
          createdBy: staffEmail,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        logStaffAction(
          'schedule',
          'নতুন বিতরণ সময়সূচি তৈরি',
          `${sTitle.trim()} (${sDate} · ${combinedLocation})`,
          schRef.id
        );
        resetScheduleForm();
        showSuccess('নতুন বিতরণ দিবস তৈরি হয়েছে (সুরক্ষার জন্য প্রাথমিকভাবে লক অবস্থায় আছে)।');
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'schedules');
    } finally {
      setSSaving(false);
    }
  };

  const handleToggleScheduleLock = async (schedule: DistributionSchedule) => {
    if (schedule.status === 'cancelled') {
      showSuccess('বাতিলকৃত সময়সূচি আনলক করা যাবে না।');
      return;
    }
    try {
      await updateDoc(doc(db, 'schedules', schedule.id), {
        isLocked: !schedule.isLocked,
        updatedAt: serverTimestamp(),
      });
      logStaffAction(
        'schedule',
        !schedule.isLocked ? 'সময়সূচি লক' : 'সময়সূচি আনলক',
        `${schedule.title} (${schedule.distributionDate})`,
        schedule.id
      );
      showSuccess(
        !schedule.isLocked
          ? `"${schedule.title}" দিবসটি লক করা হয়েছে।`
          : `"${schedule.title}" দিবসটি আনলক করা হয়েছে — এখন QR স্ক্যান করা যাবে।`
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `schedules/${schedule.id}`);
    }
  };

  const handleMarkScheduleCompleted = async (schedule: DistributionSchedule) => {
    if (!isAdmin) return;
    try {
      await updateDoc(doc(db, 'schedules', schedule.id), {
        status: 'completed',
        isLocked: true,
        updatedAt: serverTimestamp(),
      });
      logStaffAction(
        'schedule',
        'বিতরণ সম্পন্ন চিহ্নিত',
        `${schedule.title} (${schedule.distributionDate})`,
        schedule.id
      );
      showSuccess(`"${schedule.title}" বিতরণ সম্পন্ন হিসেবে চিহ্নিত ও লক করা হয়েছে।`);
    } catch (err) {
      if (isPermissionDenied(err)) {
        await updateDoc(doc(db, 'schedules', schedule.id), {
          isLocked: true,
          updatedAt: serverTimestamp(),
        });
        showSuccess(
          'সময়সূচিটি লক করা হয়েছে (সম্পন্ন ব্যাজ সংরক্ষণে আপডেটেড firestore.rules পাবলিশ করুন)।'
        );
      } else {
        handleFirestoreError(err, OperationType.UPDATE, `schedules/${schedule.id}`);
      }
    }
  };

  const handleCancelScheduleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || !cancelScheduleTarget) return;
    const reason =
      cancelScheduleReason.trim() ||
      CANCELLATION_REASON_LABELS[cancelScheduleCategory] ||
      'অনিবার্য কারণবশত এই দফার বিতরণ বাতিল করা হয়েছে।';
    const details = cancelScheduleDetails.trim().slice(0, 600);
    const cancelledAtIso = new Date().toISOString();
    const categoryLabel = CANCELLATION_REASON_LABELS[cancelScheduleCategory];
    setCancelScheduleSaving(true);
    try {
      let legacyFallback = false;
      try {
        await updateDoc(doc(db, 'schedules', cancelScheduleTarget.id), {
          status: 'cancelled',
          cancellationCategory: cancelScheduleCategory,
          cancellationReason: reason.slice(0, 300),
          ...(details ? { cancellationDetails: details } : {}),
          cancelledBy: staffEmail,
          cancelledAtIso,
          isLocked: true,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        if (isPermissionDenied(err)) {
          try {
            await updateDoc(doc(db, 'schedules', cancelScheduleTarget.id), {
              status: 'cancelled',
              cancellationReason: reason.slice(0, 300),
              isLocked: true,
              updatedAt: serverTimestamp(),
            });
          } catch (innerErr) {
            if (!isPermissionDenied(innerErr)) throw innerErr;
            await updateDoc(doc(db, 'schedules', cancelScheduleTarget.id), {
              isLocked: true,
              updatedAt: serverTimestamp(),
            });
          }
          legacyFallback = true;
        } else {
          throw err;
        }
      }

      saveLocalScheduleMeta(cancelScheduleTarget.id, {
        status: 'cancelled',
        cancellationCategory: cancelScheduleCategory,
        cancellationReason: reason.slice(0, 300),
        ...(details ? { cancellationDetails: details } : {}),
        cancelledBy: staffEmail,
        cancelledAtIso,
      });

      let releasedNote = '';
      if (cancelAutoReleaseStock) {
        try {
          const rel = await releaseScheduleStockReservation({
            schedule: cancelScheduleTarget,
            products,
            actorEmail: staffEmail,
            reason: `${categoryLabel}: ${reason}`,
          });
          if (rel.released) {
            releasedNote = ` এবং রিজার্ভকৃত স্টক (${rel.releasedItems.length}টি পণ্য) মুক্ত করা হয়েছে`;
          }
        } catch {
          // non-fatal
        }
      }

      const fullMsg = [
        `${cancelScheduleTarget.distributionDate} তারিখের "${cancelScheduleTarget.title}" (স্থান: ${cancelScheduleTarget.location}) বিতরণ কর্মসূচি বাতিল করা হয়েছে।`,
        `কারণের ধরন: ${categoryLabel}`,
        `কারণ: ${reason}`,
        details ? `বিস্তারিত: ${details}` : '',
        'নতুন তারিখ নির্ধারণ হলে পুনরায় নোটিফিকেশনের মাধ্যমে জানানো হবে।',
      ]
        .filter(Boolean)
        .join('\n');

      await sendNotificationSafe({
        type: 'distribution_cancelled',
        title: `বিতরণ বাতিল বিজ্ঞপ্তি: ${cancelScheduleTarget.title}`,
        message: fullMsg,
        targetScope: 'all',
        ...(cancelScheduleTarget.ward ? { targetWard: cancelScheduleTarget.ward } : {}),
        scheduleId: cancelScheduleTarget.id,
      });

      // Notify assigned Sub-Admins personally (ward-matched or all active Sub-Admins if global)
      const targetWardLower = (cancelScheduleTarget.ward || '').trim().toLowerCase();
      const matchedSubAdmins = subAdmins.filter((sa) => {
        if (sa.isSuspended || !sa.email) return false;
        if (!targetWardLower) return true;
        const saWard = (sa.assignedWard || '').trim().toLowerCase();
        return !saWard || saWard === targetWardLower || saWard.includes(targetWardLower) || targetWardLower.includes(saWard);
      });
      await Promise.allSettled(
        matchedSubAdmins.map((sa) =>
          sendNotificationSafe({
            type: 'distribution_cancelled',
            title: `[সাব-অ্যাডমিন] বিতরণ বাতিল: ${cancelScheduleTarget.title}`,
            message: `অ্যাডমিন ${cancelScheduleTarget.distributionDate} তারিখের "${cancelScheduleTarget.title}" কর্মসূচি বাতিল করেছেন। এই সময়সূচিতে QR বিতরণ বন্ধ রাখা হয়েছে।\nধরন: ${categoryLabel} · কারণ: ${reason}`,
            targetScope: 'user',
            targetEmail: sa.email,
            scheduleId: cancelScheduleTarget.id,
          })
        )
      );

      logStaffAction(
        'schedule',
        'বিতরণ বাতিল',
        `${cancelScheduleTarget.title} · ধরন: ${categoryLabel} · কারণ: ${reason}${releasedNote}`,
        cancelScheduleTarget.id
      );
      onRefreshInventory?.();
      showSuccess(
        legacyFallback
          ? `"${cancelScheduleTarget.title}" বাতিল/লক ও বিজ্ঞপ্তি পাঠানো হয়েছে${releasedNote} (সব নতুন ফিল্ড ক্লাউডে সংরক্ষণে firestore.rules পাবলিশ করুন)।`
          : `"${cancelScheduleTarget.title}" বাতিল করা হয়েছে, গ্রাহক ও ${matchedSubAdmins.length} জন সাব-অ্যাডমিনকে জানানো হয়েছে${releasedNote}।`
      );
      setCancelScheduleTarget(null);
      setCancelScheduleCategory('administrative');
      setCancelScheduleReason('');
      setCancelScheduleDetails('');
      setCancelAutoReleaseStock(true);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `schedules/${cancelScheduleTarget.id}`);
    } finally {
      setCancelScheduleSaving(false);
    }
  };

  const openRescheduleModal = (sch: DistributionSchedule) => {
    setRescheduleTarget(sch);
    const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    setRescheduleDate(sch.rescheduledDate || tomorrow);
    setRescheduleTimeRange(sch.rescheduledTimeRange || sch.timeRange || 'সকাল ৯:০০ - দুপুর ১২:০০');
    setRescheduleLocation(sch.rescheduledLocation || sch.location || '');
    setRescheduleError(null);
  };

  const handleRescheduleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || !rescheduleTarget) return;
    const nextDate = rescheduleDate.trim();
    const nextTime = rescheduleTimeRange.trim() || rescheduleTarget.timeRange;
    const nextLoc = rescheduleLocation.trim() || rescheduleTarget.location;
    if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(nextDate)) {
      setRescheduleError('সঠিক নতুন তারিখ নির্বাচন করুন।');
      return;
    }
    setRescheduleSaving(true);
    setRescheduleError(null);
    try {
      const newRef = doc(collection(db, 'schedules'));
      const newTitle = `${rescheduleTarget.title} (পুনঃনির্ধারিত)`.slice(0, 120);
      const dayName = getBengaliDayName(nextDate);
      const baseNewDoc: Record<string, unknown> = {
        title: newTitle,
        distributionDate: nextDate,
        dayName,
        timeRange: nextTime.slice(0, 80),
        location: nextLoc.slice(0, 180),
        ...(rescheduleTarget.ward ? { ward: rescheduleTarget.ward } : {}),
        ...(rescheduleTarget.center ? { center: rescheduleTarget.center } : {}),
        items: rescheduleTarget.items,
        totalPrice: rescheduleTarget.totalPrice,
        isLocked: true,
        status: 'scheduled',
        notificationSent: true,
        rescheduledFromId: rescheduleTarget.id,
        createdBy: staffEmail,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      try {
        await setDoc(newRef, baseNewDoc);
      } catch (err) {
        if (!isPermissionDenied(err)) throw err;
        await setDoc(newRef, {
          title: newTitle,
          distributionDate: nextDate,
          dayName,
          timeRange: nextTime.slice(0, 80),
          location: nextLoc.slice(0, 180),
          items: rescheduleTarget.items,
          totalPrice: rescheduleTarget.totalPrice,
          isLocked: true,
          notificationSent: true,
          createdBy: staffEmail,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      saveLocalScheduleMeta(newRef.id, {
        rescheduledFromId: rescheduleTarget.id,
        status: 'scheduled',
      });

      try {
        await updateDoc(doc(db, 'schedules', rescheduleTarget.id), {
          rescheduledDate: nextDate,
          rescheduledTimeRange: nextTime.slice(0, 80),
          rescheduledLocation: nextLoc.slice(0, 180),
          rescheduledScheduleId: newRef.id,
          updatedAt: serverTimestamp(),
        });
      } catch {
        // Mirrored locally if external Firestore rules haven't published reschedule fields yet
      }

      saveLocalScheduleMeta(rescheduleTarget.id, {
        status: 'cancelled',
        rescheduledDate: nextDate,
        rescheduledTimeRange: nextTime.slice(0, 80),
        rescheduledLocation: nextLoc.slice(0, 180),
        rescheduledScheduleId: newRef.id,
      });

      const msg = `বাতিলকৃত "${rescheduleTarget.title}" (${rescheduleTarget.distributionDate}) কর্মসূচি নতুন তারিখে পুনঃনির্ধারণ করা হয়েছে।\nনতুন তারিখ: ${nextDate} (${dayName})\nসময়: ${nextTime}\nস্থান: ${nextLoc}`;
      await sendNotificationSafe({
        type: 'distribution_rescheduled',
        title: `নতুন বিতরণ তারিখ ঘোষণা: ${rescheduleTarget.title}`,
        message: msg,
        targetScope: 'all',
        ...(rescheduleTarget.ward ? { targetWard: rescheduleTarget.ward } : {}),
        scheduleId: newRef.id,
      });

      const targetWardLower = (rescheduleTarget.ward || '').trim().toLowerCase();
      const matchedSubAdmins = subAdmins.filter((sa) => {
        if (sa.isSuspended || !sa.email) return false;
        if (!targetWardLower) return true;
        const saWard = (sa.assignedWard || '').trim().toLowerCase();
        return !saWard || saWard === targetWardLower || saWard.includes(targetWardLower) || targetWardLower.includes(saWard);
      });
      await Promise.allSettled(
        matchedSubAdmins.map((sa) =>
          sendNotificationSafe({
            type: 'distribution_rescheduled',
            title: `[সাব-অ্যাডমিন] নতুন তারিখ: ${rescheduleTarget.title}`,
            message: msg,
            targetScope: 'user',
            targetEmail: sa.email,
            scheduleId: newRef.id,
          })
        )
      );

      logStaffAction(
        'schedule',
        'বিতরণ রিসিডিউল',
        `${rescheduleTarget.title} (${rescheduleTarget.distributionDate} → ${nextDate}, ${nextTime})`,
        newRef.id
      );
      onRefreshInventory?.();
      showSuccess(`নতুন সময়সূচি (${nextDate}) তৈরি হয়েছে এবং সকল গ্রাহক ও সাব-অ্যাডমিনকে জানানো হয়েছে।`);
      setRescheduleTarget(null);
    } catch (err) {
      setRescheduleError(
        err instanceof Error ? err.message : 'নতুন তারিখ সংরক্ষণ করা যায়নি।'
      );
    } finally {
      setRescheduleSaving(false);
    }
  };

  const handleReserveStockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || !reserveTarget) return;
    setReserveSaving(true);
    setReserveError(null);
    try {
      const result = await reserveScheduleStock({
        schedule: reserveTarget,
        expectedBeneficiaries: Number(reserveCount),
        products,
        actorEmail: staffEmail,
      });
      onRefreshInventory?.();
      onRefreshAuditLogs?.();
      showSuccess(
        `"${reserveTarget.title}"-এর জন্য ${reserveCount} জন গ্রাহকের স্টক (${result.reservations.length}টি পণ্য) রিজার্ভ হয়েছে।`
      );
      setReserveTarget(null);
    } catch (err) {
      setReserveError(err instanceof Error ? err.message : 'স্টক রিজার্ভ ব্যর্থ হয়েছে।');
    } finally {
      setReserveSaving(false);
    }
  };

  const handleManualReleaseReservation = async (sch: DistributionSchedule) => {
    if (!isAdmin || releasingScheduleId) return;
    setReleasingScheduleId(sch.id);
    try {
      const res = await releaseScheduleStockReservation({
        schedule: sch,
        products,
        actorEmail: staffEmail,
        reason: sch.cancellationReason || 'অ্যাডমিন কর্তৃক রিজার্ভ মুক্ত',
      });
      onRefreshInventory?.();
      onRefreshAuditLogs?.();
      showSuccess(
        res.released
          ? `"${sch.title}"-এর রিজার্ভকৃত স্টক (${res.releasedItems.length}টি পণ্য) সফলভাবে মুক্ত করা হয়েছে।`
          : 'এই সময়সূচির রিজার্ভ আগেই মুক্ত করা হয়েছে।'
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `schedules/${sch.id}`);
    } finally {
      setReleasingScheduleId(null);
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
            message: `${settings.brandName}: ${schedule.title} (${schedule.distributionDate}, ${schedule.timeRange}) স্থান: ${schedule.location}। মোট প্যাকেজ: ${schedule.totalPrice} টাকা।`,
            purpose: 'schedule_alert',
            staffEmail,
            providerName: settings.smsProviderName,
          });
          if (smsRes.ok) {
            smsNote =
              smsRes.status === 'sent'
                ? ` এবং ${smsRes.count} জনকে SMS পাঠানো হয়েছে।`
                : ` (${smsRes.count} জনকে SMS গেটওয়ে লগে সংরক্ষিত হয়েছে)।`;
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
      let sentLabel = 'সকল গ্রাহকের কাছে';
      let smsRecipients = approvedUsers;

      if (customNotifAudience === 'all') {
        await sendNotificationSafe({
          type: customNotifType,
          title: titleText,
          message: msgText,
          targetScope: 'all',
        });
      } else if (customNotifAudience === 'ward') {
        const cleanWard = customNotifWard.trim();
        if (!cleanWard) {
          showSuccess('অনুগ্রহ করে একটি ওয়ার্ড / এলাকা নির্বাচন করুন।');
          setCustomNotifSaving(false);
          return;
        }
        const wardUsers = beneficiaries.filter((b) => (b.ward || '').trim() === cleanWard);
        smsRecipients = wardUsers.filter((b) => b.status === 'approved');
        const withEmail = wardUsers.filter((b) => b.ownerEmail);
        if (withEmail.length > 0) {
          for (const u of withEmail) {
            await sendNotificationSafe({
              type: customNotifType,
              title: `[${cleanWard}] ${titleText}`,
              message: msgText,
              targetScope: 'user',
              targetEmail: u.ownerEmail,
              targetNid: u.nidNumber,
              targetWard: cleanWard,
            });
          }
          sentLabel = `${cleanWard}-এর ${withEmail.length} জন গ্রাহকের কাছে`;
        } else {
          await sendNotificationSafe({
            type: customNotifType,
            title: `[${cleanWard}] ${titleText}`,
            message: msgText,
            targetScope: 'all',
            targetWard: cleanWard,
          });
          sentLabel = `${cleanWard} এলাকাভিত্তিক ঘোষণা হিসেবে`;
        }
      } else {
        if (customNotifSelectedEmails.length === 0) {
          showSuccess('কমপক্ষে ১ জন গ্রাহক নির্বাচন করুন।');
          setCustomNotifSaving(false);
          return;
        }
        const chosen = beneficiaries.filter(
          (b) => b.ownerEmail && customNotifSelectedEmails.includes(b.ownerEmail)
        );
        smsRecipients = chosen;
        for (const u of chosen) {
          await sendNotificationSafe({
            type: customNotifType,
            title: titleText,
            message: msgText,
            targetScope: 'user',
            targetEmail: u.ownerEmail,
            targetNid: u.nidNumber,
            targetWard: u.ward,
          });
        }
        sentLabel = `নির্বাচিত ${chosen.length} জন গ্রাহকের কাছে`;
      }

      let smsNote = '';
      if (settings.smsGatewayEnabled && sendSmsOnNotif && smsRecipients.length > 0) {
        const smsRes = await sendSmsAndLog({
          recipients: smsRecipients.map((u) => ({ phone: u.phone, name: u.name })),
          message: `${titleText}: ${msgText}`,
          purpose: 'manual',
          staffEmail,
          providerName: settings.smsProviderName,
        });
        if (smsRes.ok) {
          smsNote = ` (${smsRes.count} নম্বরে SMS প্রেরিত/লগ হয়েছে)`;
        }
      }

      logStaffAction('notification', 'নোটিফিকেশন প্রেরণ', `${sentLabel} · ${titleText}`);
      setCustomNotifTitle('');
      setCustomNotifMsg('');
      setCustomNotifSelectedEmails([]);
      showSuccess(`${sentLabel} নোটিফিকেশন পাঠানো হয়েছে${smsNote}।`);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'notifications');
    } finally {
      setCustomNotifSaving(false);
    }
  };

  const handleDeleteSchedule = async (scheduleId: string) => {
    if (!isAdmin) return;
    try {
      await deleteDoc(doc(db, 'schedules', scheduleId));
      logStaffAction('schedule', 'সময়সূচি অপসারণ', `Schedule ID: ${scheduleId}`, scheduleId);
      showSuccess('বিতরণ সময়সূচি মুছে ফেলা হয়েছে।');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `schedules/${scheduleId}`);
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
      showSuccess('দেখা হয়েছে এমন সকল নোটিফিকেশন মুছে ফেলা হয়েছে।');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, 'notifications');
    } finally {
      setClearingAllNotifs(false);
    }
  };

  // -------------------------------------------------------
  // Settings & Sub-Admin Handlers (Admin Only)
  // -------------------------------------------------------
  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    const freq = Math.min(31, Math.max(1, Number(monthlyFrequency) || 1));

    setSettingsSaving(true);
    try {
      const baseSettings = {
        brandName: brandName.trim() || settings.brandName,
        brandSubtitle: brandSubtitle.trim(),
        monthlyFrequency: freq,
        smsGatewayEnabled,
        smsProviderName: smsProviderName.trim().slice(0, 80) || 'স্থানীয় SMS গেটওয়ে',
        updatedBy: staffEmail,
        updatedAt: serverTimestamp(),
      };
      let approvalFallback = false;
      try {
        await setDoc(doc(db, 'settings', 'program'), {
          ...baseSettings,
          adminOnlyFinalApproval,
        });
      } catch (err) {
        if (isPermissionDenied(err)) {
          await setDoc(doc(db, 'settings', 'program'), baseSettings);
          approvalFallback = true;
        } else {
          throw err;
        }
      }
      logStaffAction(
        'settings',
        'সিস্টেম সেটিংস আপডেট',
        `মাসিক বিতরণ: ${freq} · অ্যাডমিন-অনলি চূড়ান্ত অনুমোদন: ${adminOnlyFinalApproval ? 'চালু' : 'বন্ধ'}`
      );
      showSuccess(
        approvalFallback
          ? 'মূল সেটিংস আপডেট হয়েছে (চূড়ান্ত অনুমোদন নীতি সংরক্ষণে আপডেটেড firestore.rules পাবলিশ করুন)।'
          : 'ব্র্যান্ড, SMS গেটওয়ে, অনুমোদন নীতি ও মাসিক বিতরণ সেটিংস আপডেট হয়েছে।'
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'settings/program');
    } finally {
      setSettingsSaving(false);
    }
  };

  const resetSubAdminForm = () => {
    setEditingSubAdmin(null);
    setSubEmail('');
    setSubName('');
    setSubNid('');
    setSubPhone('');
    setSubWard('');
    setSubDealerName('');
    setSubQuota('');
    setSubStockNote('');
    setSubPermissions({ ...DEFAULT_SUB_ADMIN_PERMISSIONS });
    setSubError(null);
  };

  const handleSaveSubAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    setSubError(null);

    const cleanEmail = normalizeEmail(subEmail);
    const cleanName = subName.trim().slice(0, VALIDATION_RULES.NAME_MAX);
    const cleanNid = normalizeDigits(subNid).replace(/[^\d]/g, '').trim();
    const cleanPhone = normalizeBdPhone(subPhone.trim());
    const cleanWard = subWard.trim().slice(0, 120);

    if (!editingSubAdmin && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setSubError('সাব-অ্যাডমিনের সঠিক Google (Gmail) ইমেইল দিন।');
      return;
    }
    if (cleanName.length < 2) {
      setSubError('সাব-অ্যাডমিনের রিয়েল NID নাম দিন (কমপক্ষে ২ অক্ষর)।');
      return;
    }
    if (!VALIDATION_RULES.NID_REGEX.test(cleanNid)) {
      setSubError('সঠিক ১০ থেকে ১৭ ডিজিটের NID নম্বর দিন।');
      return;
    }
    if (!VALIDATION_RULES.PHONE_REGEX.test(cleanPhone)) {
      setSubError('পাসওয়ার্ড হিসেবে সঠিক ১১ ডিজিটের মোবাইল নম্বর দিন (যেমন: 01712345678)।');
      return;
    }
    if (!cleanWard) {
      setSubError('দায়িত্বপ্রাপ্ত ওয়ার্ড / কেন্দ্রের নাম দিন।');
      return;
    }

    const parsedQuota =
      subQuota.trim() !== '' ? Math.min(100000, Math.max(0, Math.trunc(Number(subQuota)))) : undefined;

    setSubSaving(true);
    try {
      let permsSkippedForLegacy = false;
      if (editingSubAdmin) {
        const updatePayload: Record<string, unknown> = {
          name: cleanName,
          nidNumber: cleanNid,
          phone: cleanPhone,
          assignedWard: cleanWard,
          dealerName: subDealerName.trim().slice(0, 120),
          stockQuotaNote: subStockNote.trim().slice(0, 200),
          permissions: subPermissions,
        };
        if (parsedQuota !== undefined && !Number.isNaN(parsedQuota)) {
          updatePayload.beneficiaryQuota = parsedQuota;
        }
        try {
          await updateDoc(doc(db, 'subAdmins', editingSubAdmin.email), updatePayload);
        } catch (err) {
          if (isPermissionDenied(err)) {
            const legacy = { ...updatePayload };
            delete legacy.permissions;
            await updateDoc(doc(db, 'subAdmins', editingSubAdmin.email), legacy);
            permsSkippedForLegacy = true;
          } else {
            throw err;
          }
        }
        logStaffAction(
          'sub_admin',
          'সাব-অ্যাডমিন আপডেট',
          `${editingSubAdmin.email} (${cleanWard})`,
          editingSubAdmin.email
        );
        showSuccess(
          permsSkippedForLegacy
            ? `${editingSubAdmin.email}-এর তথ্য আপডেট হয়েছে (পারমিশন সেভে আপডেটেড firestore.rules পাবলিশ করুন)।`
            : `${editingSubAdmin.email}-এর লগইন তথ্য, ওয়ার্ড কোটা ও পারমিশন আপডেট হয়েছে।`
        );
      } else {
        const createPayload: Record<string, unknown> = {
          email: cleanEmail,
          name: cleanName,
          nidNumber: cleanNid,
          phone: cleanPhone,
          assignedWard: cleanWard,
          isSuspended: false,
          permissions: subPermissions,
          addedBy: staffEmail,
          createdAt: serverTimestamp(),
        };
        if (subDealerName.trim()) {
          createPayload.dealerName = subDealerName.trim().slice(0, 120);
        }
        if (parsedQuota !== undefined && !Number.isNaN(parsedQuota)) {
          createPayload.beneficiaryQuota = parsedQuota;
        }
        if (subStockNote.trim()) {
          createPayload.stockQuotaNote = subStockNote.trim().slice(0, 200);
        }
        try {
          await setDoc(doc(db, 'subAdmins', cleanEmail), createPayload);
        } catch (err) {
          if (isPermissionDenied(err)) {
            const legacy = { ...createPayload };
            delete legacy.permissions;
            delete legacy.isSuspended;
            await setDoc(doc(db, 'subAdmins', cleanEmail), legacy);
            permsSkippedForLegacy = true;
          } else {
            throw err;
          }
        }
        logStaffAction(
          'sub_admin',
          'নতুন সাব-অ্যাডমিন তৈরি',
          `${cleanName} (${cleanEmail} · ${cleanWard})`,
          cleanEmail
        );
        showSuccess(
          permsSkippedForLegacy
            ? `${cleanEmail} যুক্ত হয়েছে (পারমিশন সেভে আপডেটেড firestore.rules পাবলিশ করুন)।`
            : `${cleanEmail}-কে সাব-অ্যাডমিন হিসেবে (NID, মোবাইল ও পারমিশনসহ) যুক্ত করা হয়েছে।`
        );
      }
      resetSubAdminForm();
    } catch (err) {
      if (isPermissionDenied(err)) {
        setSubError(
          'Firestore Security Rules-এ permission-denied এসেছে। অনুগ্রহ করে Firebase Console > Firestore > Rules-এ আপডেটেড firestore.rules পাবলিশ করে পুনরায় চেষ্টা করুন।'
        );
      } else {
        setSubError(err instanceof Error ? err.message : 'সাব-অ্যাডমিন সংরক্ষণ করা যায়নি।');
      }
      console.error('Sub-admin save error:', err);
    } finally {
      setSubSaving(false);
    }
  };

  const handleToggleSuspendSubAdmin = async (sa: SubAdminUser) => {
    if (!isAdmin) return;
    const nextSuspended = !sa.isSuspended;
    try {
      await updateDoc(doc(db, 'subAdmins', sa.email), {
        isSuspended: nextSuspended,
      });
      logStaffAction(
        'sub_admin',
        nextSuspended ? 'সাব-অ্যাডমিন স্থগিত' : 'সাব-অ্যাডমিন সক্রিয়',
        `${sa.name} (${sa.email})`,
        sa.email
      );
      showSuccess(
        nextSuspended
          ? `${sa.name}-এর সাব-অ্যাডমিন অ্যাকাউন্ট স্থগিত করা হয়েছে।`
          : `${sa.name}-এর সাব-অ্যাডমিন অ্যাকাউন্ট পুনরায় সক্রিয় করা হয়েছে।`
      );
    } catch (err) {
      if (isPermissionDenied(err)) {
        setSubError(
          'সাব-অ্যাডমিন স্থগিত/সক্রিয় করতে Firebase Console > Firestore > Rules-এ আপডেটেড firestore.rules পাবলিশ করুন।'
        );
      } else {
        handleFirestoreError(err, OperationType.UPDATE, `subAdmins/${sa.email}`);
      }
    }
  };

  const handleRemoveSubAdmin = async (email: string) => {
    if (!isAdmin) return;
    try {
      await deleteDoc(doc(db, 'subAdmins', email));
      if (editingSubAdmin?.email === email) {
        resetSubAdminForm();
      }
      logStaffAction('sub_admin', 'সাব-অ্যাডমিন অপসারণ', email, email);
      showSuccess('সাব-অ্যাডমিন অপসারণ করা হয়েছে।');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `subAdmins/${email}`);
    }
  };

  // Monthly & Ward-based Audit Report Calculations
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
    return distributions.filter((d) => {
      const monthOk =
        reportMonth === 'all' || d.distributionDate.slice(0, 7) === reportMonth;
      if (!monthOk) return false;
      if (!reportWard) return true;
      const ben = beneficiaryByNid.get(d.nidNumber);
      return (ben?.ward || '').trim() === reportWard;
    });
  }, [distributions, reportMonth, reportWard, beneficiaryByNid]);

  const wardMonthlyAuditRows = useMemo(() => {
    const wardKeys = new Set<string>();
    subAdmins.forEach((sa) => {
      if (sa.assignedWard) wardKeys.add(sa.assignedWard.trim());
    });
    beneficiaries.forEach((b) => {
      wardKeys.add((b.ward || '').trim() || 'অনির্ধারিত');
    });

    return Array.from(wardKeys)
      .filter((w) => !reportWard || w === reportWard)
      .map((ward) => {
        const sub = subAdmins.find((sa) => sa.assignedWard.trim() === ward);
        const wardBeneficiaries = beneficiaries.filter(
          (b) => ((b.ward || '').trim() || 'অনির্ধারিত') === ward
        );
        const wardDistributions = filteredReportDistributions.filter((d) => {
          const benWard = (beneficiaryByNid.get(d.nidNumber)?.ward || '').trim() || 'অনির্ধারিত';
          return benWard === ward;
        });
        const totalSales = wardDistributions.reduce((sum, r) => sum + (r.totalPrice || 0), 0);
        return {
          ward,
          dealerLabel: sub ? `${sub.dealerName || sub.name}` : '—',
          quota: sub?.beneficiaryQuota ?? 0,
          registeredCount: wardBeneficiaries.length,
          deliveryCount: wardDistributions.length,
          totalSales,
        };
      })
      .sort((a, b) => b.deliveryCount - a.deliveryCount || a.ward.localeCompare(b.ward, 'bn'));
  }, [subAdmins, beneficiaries, filteredReportDistributions, beneficiaryByNid, reportWard]);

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
      const collectorType = d.collectedBy === 'nominee' ? 'Nominee' : 'Beneficiary';
      const collectorName = d.collectorName || d.beneficiaryName;
      return [
        `"${d.scheduleTitle}"`,
        d.distributionDate,
        `"${ben?.ward || ''}"`,
        `"${d.beneficiaryName}"`,
        d.nidNumber,
        d.cardNumber,
        collectorType,
        `"${collectorName}"`,
        String(d.totalPrice),
        d.confirmedByEmail,
      ];
    });
    // Prepend UTF-8 BOM (\uFEFF) so Microsoft Excel renders Bengali characters cleanly
    const csvContent = `\uFEFF${[header.join(','), ...rows.map((r) => r.join(','))].join('\n')}`;
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const monthTag = reportMonth === 'all' ? 'all' : reportMonth;
    link.download = `fairprice-audit-${monthTag}${reportWard ? `-${reportWard}` : ''}.csv`;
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

  const chartPoints = useMemo(() => {
    if (schedules.length === 0) {
      return [
        { label: '01', users: Math.max(1, approvedCount), dist: distributions.length },
        { label: '07', users: Math.max(2, beneficiaries.length), dist: Math.max(1, distributions.length) },
        { label: '14', users: Math.max(2, beneficiaries.length), dist: distributions.length },
      ];
    }
    return [...schedules]
      .slice(0, 6)
      .reverse()
      .map((s) => ({
        label: s.distributionDate.slice(5),
        users: beneficiaries.length,
        dist: distributions.filter((d) => d.scheduleId === s.id).length,
      }));
  }, [schedules, beneficiaries.length, approvedCount, distributions]);

  const maxChartVal = Math.max(
    1,
    ...chartPoints.map((p) => Math.max(p.users, p.dist))
  );

  const t = (bn: string, en: string) => (lang === 'bn' ? bn : en);

  const darkInput =
    'w-full min-h-[44px] rounded-xl border border-sky-400/25 bg-[#061028]/90 px-3.5 py-2 text-sm text-white placeholder:text-slate-400 focus:border-sky-400 focus:outline-none';

  return (
    <div className="admin-canvas-bg min-h-screen md:h-screen md:overflow-hidden text-slate-100 flex flex-col md:flex-row pb-16 md:pb-0">
      {/* Mobile Sidebar Backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/70 backdrop-blur-sm md:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Left Sidebar (Static on Tablet md+ & Desktop, Zero Vertical Scrollbar) */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-56 xl:w-60 flex-col justify-between border-r border-sky-400/25 bg-gradient-to-b from-[#081538] via-[#06112C] to-[#040B1F] transition-transform duration-200 md:static md:h-screen md:translate-x-0 shrink-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex-1 flex flex-col min-h-0 overflow-y-auto">
          {/* Brand Lockup */}
          <div className="flex items-center justify-between gap-2 border-b border-sky-400/20 px-3 py-2 shrink-0">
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

          {/* Menu */}
          <nav className="space-y-0.5 px-2 py-1 text-[11px]">
            <button
              type="button"
              data-agent-tab="overview"
              onClick={() => navigateTo('overview')}
              className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 font-semibold transition-all cursor-pointer ${
                activeTab === 'overview'
                  ? 'btn-3d-blue text-white'
                  : 'text-slate-300 hover:bg-white/5 hover:text-white'
              }`}
            >
              <LayoutDashboard className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{t('ড্যাশবোর্ড', 'Dashboard')}</span>
            </button>

            <div className="pt-0.5">
              <p className="px-2.5 pb-0.5 text-[9.5px] font-semibold text-cyan-300/80">
                {t('ইউজার ম্যানেজমেন্ট', 'User Management')}
              </p>
              <button
                type="button"
                data-agent-tab="requests"
                onClick={() => navigateTo('requests', 'pending')}
                className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1 font-medium transition-colors cursor-pointer ${
                  activeTab === 'requests'
                    ? 'bg-amber-500/20 text-white border border-amber-400/45'
                    : 'text-slate-300 hover:bg-white/5'
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <Clock className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                  <span className="truncate">{t('নিবন্ধন অনুরোধ', 'Registration Requests')}</span>
                </span>
                {pendingCount > 0 && (
                  <span className="rounded-md bg-gradient-to-r from-red-500 to-rose-600 px-1.5 py-0.5 font-mono text-[9px] font-bold text-white shadow-sm tabular-nums shrink-0">
                    {pendingCount}
                  </span>
                )}
              </button>
              <button
                type="button"
                data-agent-tab="beneficiaries"
                onClick={() => navigateTo('beneficiaries', 'all')}
                className={`mt-0.5 flex w-full items-center gap-2 rounded-lg px-2.5 py-1 font-medium transition-colors cursor-pointer ${
                  activeTab === 'beneficiaries'
                    ? 'bg-sky-500/20 text-white border border-sky-400/45'
                    : 'text-slate-300 hover:bg-white/5'
                }`}
              >
                <Users className="h-3.5 w-3.5 text-sky-400 shrink-0" />
                <span className="truncate">{t('সকল গ্রাহক ও কার্ড', 'All Users & Cards')}</span>
              </button>
              <button
                type="button"
                data-agent-tab="scanner"
                onClick={() => navigateTo('scanner')}
                className={`mt-0.5 flex w-full items-center gap-2 rounded-lg px-2.5 py-1 font-medium transition-colors cursor-pointer ${
                  activeTab === 'scanner'
                    ? 'bg-emerald-500/20 text-white border border-emerald-400/45'
                    : 'text-slate-300 hover:bg-white/5'
                }`}
              >
                <QrCode className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                <span className="truncate">{t('স্ক্যান ও যাচাই', 'Scan & Verify')}</span>
              </button>
            </div>

            <div className="pt-0.5">
              <p className="px-2.5 pb-0.5 text-[9.5px] font-semibold text-emerald-300/80">
                {t('পণ্য ও বিতরণ পরিকল্পনা', 'Products & Distribution')}
              </p>
              <button
                type="button"
                data-agent-tab="products"
                onClick={() => navigateTo('products')}
                className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1 font-medium transition-colors cursor-pointer ${
                  activeTab === 'products'
                    ? 'bg-emerald-500/20 text-white border border-emerald-400/45'
                    : 'text-slate-300 hover:bg-white/5'
                }`}
              >
                <PackagePlus className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                <span className="truncate">{t('পণ্য তালিকা ও মূল্য', 'Products & Price')}</span>
              </button>
              <button
                type="button"
                data-agent-tab="schedules"
                onClick={() => navigateTo('schedules')}
                className={`mt-0.5 flex w-full items-center gap-2 rounded-lg px-2.5 py-1 font-medium transition-colors cursor-pointer ${
                  activeTab === 'schedules'
                    ? 'bg-cyan-500/20 text-white border border-cyan-400/45'
                    : 'text-slate-300 hover:bg-white/5'
                }`}
              >
                <CalendarPlus className="h-3.5 w-3.5 text-cyan-400 shrink-0" />
                <span className="truncate">{t('সময়সূচি ও লক/আনলক', 'Schedule & Lock Dates')}</span>
              </button>
            </div>

            <div className="pt-0.5">
              <p className="px-2.5 pb-0.5 text-[9.5px] font-semibold text-violet-300/80">
                {t('বার্তা ও রিপোর্ট', 'Notices & Reports')}
              </p>
              <button
                type="button"
                data-agent-tab="notifications"
                onClick={() => navigateTo('notifications')}
                className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1 font-medium transition-colors cursor-pointer ${
                  activeTab === 'notifications'
                    ? 'bg-rose-500/20 text-white border border-rose-400/45'
                    : 'text-slate-300 hover:bg-white/5'
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <BellRing className="h-3.5 w-3.5 text-rose-400 shrink-0" />
                  <span className="truncate">{t('নোটিফিকেশন পাঠান', 'Notifications')}</span>
                </span>
                {unreadCount > 0 && (
                  <span className="rounded-full bg-gradient-to-r from-red-500 to-rose-600 px-1.5 py-0.5 font-mono text-[9px] font-bold text-white shadow-sm tabular-nums shrink-0">
                    {unreadCount > 99 ? '99+' : unreadCount}
                  </span>
                )}
              </button>
              <button
                type="button"
                data-agent-tab="reports"
                onClick={() => navigateTo('reports')}
                className={`mt-0.5 flex w-full items-center gap-2 rounded-lg px-2.5 py-1 font-medium transition-colors cursor-pointer ${
                  activeTab === 'reports'
                    ? 'bg-violet-500/20 text-white border border-violet-400/45'
                    : 'text-slate-300 hover:bg-white/5'
                }`}
              >
                <BarChart3 className="h-3.5 w-3.5 text-violet-400 shrink-0" />
                <span className="truncate">{t('রিপোর্ট ও অ্যানালিটিক্স', 'Reports & Analytics')}</span>
              </button>
              {isAdmin && (
                <button
                  type="button"
                  data-agent-tab="financials"
                  onClick={() => navigateTo('financials')}
                  className={`mt-0.5 flex w-full items-center gap-2 rounded-lg px-2.5 py-1 font-medium transition-colors cursor-pointer ${
                    activeTab === 'financials'
                      ? 'bg-emerald-500/20 text-white border border-emerald-400/45'
                      : 'text-slate-300 hover:bg-white/5'
                  }`}
                >
                  <TrendingUp className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                  <span className="truncate">{t('ইনভেস্ট ও প্রফিট হিসাব', 'Investment & Profit')}</span>
                </button>
              )}
              {isAdmin && (
                <button
                  type="button"
                  data-agent-tab="settings"
                  onClick={() => navigateTo('settings')}
                  className={`mt-0.5 flex w-full items-center gap-2 rounded-lg px-2.5 py-1 font-medium transition-colors cursor-pointer ${
                    activeTab === 'settings'
                      ? 'bg-sky-500/20 text-white border border-sky-400/45'
                      : 'text-slate-300 hover:bg-white/5'
                  }`}
                >
                  <Settings className="h-3.5 w-3.5 text-amber-300 shrink-0" />
                  <span className="truncate">{t('সেটিংস ও গাইডলাইন', 'Settings & Security')}</span>
                </button>
              )}
            </div>
          </nav>
        </div>

        {/* Bottom Admin Profile + Compact Side-by-Side Preview Switches + Logout */}
        <div className="border-t border-sky-400/20 p-2 space-y-1 shrink-0">
          {isAdmin ? (
            <button
              type="button"
              onClick={() => {
                setSidebarOpen(false);
                setShowAdminProfileModal(true);
              }}
              title={t('প্রোফাইল এডিট করুন', 'Edit Profile')}
              aria-label={t('প্রোফাইল এডিট করুন', 'Edit Profile')}
              className="glass-card-3d flex w-full items-center justify-between gap-2 rounded-xl px-2 py-1.5 text-left hover:border-cyan-300/70 transition-colors cursor-pointer group"
            >
              <div className="flex items-center gap-2 min-w-0">
                {adminProfile?.photoUrl ? (
                  <img
                    src={adminProfile.photoUrl}
                    alt={adminDisplayName}
                    className="h-7 w-7 rounded-full object-cover border border-cyan-400/60 shrink-0"
                  />
                ) : (
                  <div className="orb-3d-blue flex h-7 w-7 items-center justify-center rounded-full text-[10px] font-bold text-white shrink-0">
                    {adminInitials}
                  </div>
                )}
                <div className="min-w-0">
                  <p className="text-[10.5px] font-bold text-white truncate leading-tight">
                    {adminDisplayName}
                  </p>
                  <p className="text-[9px] text-sky-200/80 truncate">{staffEmail}</p>
                </div>
              </div>
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-cyan-400/35 bg-cyan-500/15 text-cyan-200 group-hover:bg-cyan-500/30 group-hover:text-white transition-colors">
                <Edit3 className="h-3 w-3" />
              </span>
            </button>
          ) : (
            <div className="glass-card-3d flex items-center gap-2 rounded-xl px-2 py-1.5 min-w-0">
              <div className="orb-3d-blue flex h-7 w-7 items-center justify-center rounded-full text-[10px] font-bold text-white shrink-0">
                {adminInitials}
              </div>
              <div className="min-w-0">
                <p className="text-[10.5px] font-bold text-white truncate leading-tight">
                  {t('সাব-অ্যাডমিন', 'Sub Admin')}
                </p>
                <p className="text-[9px] text-sky-200/80 truncate">{staffEmail}</p>
              </div>
            </div>
          )}

          {isAdmin && (onSwitchToSubAdminPreview || onSwitchToCitizenPreview) && (
            <div className="grid grid-cols-2 gap-1">
              {onSwitchToSubAdminPreview && (
                <button
                  type="button"
                  onClick={onSwitchToSubAdminPreview}
                  className="flex min-h-[26px] items-center justify-center gap-1 rounded-lg border border-cyan-400/40 bg-gradient-to-r from-cyan-500/20 to-sky-500/20 px-1.5 py-1 text-[9.5px] font-semibold text-cyan-100 hover:border-cyan-300/70 transition-all cursor-pointer truncate"
                  title="সাব-অ্যাডমিন প্যানেল দেখুন"
                >
                  <UserCheck className="h-3 w-3 text-cyan-300 shrink-0" />
                  <span className="truncate">{t('সাব-অ্যাডমিন', 'Sub-Admin')}</span>
                </button>
              )}
              {onSwitchToCitizenPreview && (
                <button
                  type="button"
                  onClick={onSwitchToCitizenPreview}
                  className="flex min-h-[26px] items-center justify-center gap-1 rounded-lg border border-emerald-400/40 bg-gradient-to-r from-emerald-500/20 to-teal-500/20 px-1.5 py-1 text-[9.5px] font-semibold text-emerald-100 hover:border-emerald-300/70 transition-all cursor-pointer truncate"
                  title="সাধারণ ইউজার প্যানেল দেখুন"
                >
                  <Users className="h-3 w-3 text-emerald-300 shrink-0" />
                  <span className="truncate">{t('ইউজার প্যানেল', 'Citizen UI')}</span>
                </button>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={onLogout}
            className="flex w-full min-h-[28px] items-center justify-center gap-1.5 rounded-lg border border-rose-400/35 bg-gradient-to-r from-[#1A1638] to-[#0A1838] px-2.5 py-1 text-[10.5px] font-semibold text-rose-100 hover:border-rose-400/60 hover:bg-rose-950/50 transition-colors cursor-pointer"
          >
            <LogOut className="h-3 w-3 text-rose-400" />
            <span>{t('লগআউট', 'Logout')}</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex flex-1 flex-col min-w-0 md:h-screen md:overflow-hidden">
        {/* Top Utility Header */}
        <header className="sticky top-0 z-30 border-b border-sky-400/25 bg-[#06112C]/90 backdrop-blur-xl shrink-0">
          <div className="flex h-11 items-center justify-between gap-2.5 px-3 md:px-4">
            <div className="flex items-center gap-2 flex-1 min-w-0">
              <button
                type="button"
                data-agent-menu="true"
                onClick={() => setSidebarOpen(true)}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-sky-400/30 bg-[#0D1E45] text-slate-200 hover:bg-sky-900/50 md:hidden shrink-0 cursor-pointer"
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
                  placeholder={t('নাম, NID, ফোন বা কার্ড নম্বর খুঁজুন...', 'Search name, NID, phone or card...')}
                  className="w-full h-8 rounded-full border border-cyan-400/35 bg-[#0A1A42]/95 pl-8 pr-[76px] py-1 text-xs text-white placeholder:text-slate-400 shadow-[inset_0_1px_0_rgba(255,255,255,0.1)] focus:border-cyan-300 focus:outline-none"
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
                    <div className="flex items-center justify-between border-b border-sky-400/20 px-3 py-1.5 text-[11px] text-cyan-200">
                      <span>
                        তাৎক্ষণিক ফলাফল: <strong>{globalSearchMatches.length}</strong> জন
                        {matchAndRankBeneficiaries(beneficiaries, globalSearch).length > 8
                          ? ` (মোট ${matchAndRankBeneficiaries(beneficiaries, globalSearch).length})`
                          : ''}
                      </span>
                      <span className="text-[10px] text-slate-400">Enter / সার্চ চাপুন</span>
                    </div>
                    {globalSearchMatches.length === 0 ? (
                      <div className="px-3 py-3 text-center text-xs text-slate-400">
                        “{globalSearch.trim()}” দিয়ে কোনো গ্রাহক পাওয়া যায়নি
                      </div>
                    ) : (
                      <div className="max-h-72 overflow-y-auto divide-y divide-sky-400/10">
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
                                onTabChange('beneficiaries');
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
                        onTabChange('beneficiaries');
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
              <PWAInstallButton variant="glow" />

              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    const next = !notifMenuOpen;
                    setNotifMenuOpen(next);
                    if (next) markAllAsRead();
                  }}
                  className="relative flex h-8 w-8 items-center justify-center rounded-lg border border-violet-400/35 bg-[#121D4A] text-slate-200 hover:bg-violet-900/50 cursor-pointer"
                  aria-label="নোটিফিকেশন"
                >
                  <Bell className="h-4 w-4 text-amber-300" />
                  {unreadCount > 0 && (
                    <span className="absolute -right-1 -top-1 flex h-4 min-w-[15px] items-center justify-center rounded-full bg-gradient-to-r from-red-500 to-rose-600 px-1 font-mono text-[9px] font-bold text-white shadow-md">
                      {unreadCount > 9 ? '9+' : unreadCount}
                    </span>
                  )}
                </button>

                {notifMenuOpen && (
                  <div className="glass-card-violet absolute right-0 mt-2 w-80 rounded-2xl p-3.5 shadow-2xl z-50">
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
                className="hidden sm:inline-flex h-8 items-center gap-1 rounded-lg border border-emerald-400/35 bg-[#0C2244] px-2.5 py-1 text-xs font-medium text-slate-100 hover:bg-emerald-900/40 cursor-pointer"
              >
                <Globe className="h-3.5 w-3.5 text-emerald-400" />
                <span>{lang === 'bn' ? 'বাংলা' : 'EN'}</span>
                <ChevronDown className="h-3 w-3 text-slate-400" />
              </button>

              {isAdmin && (
                <button
                  type="button"
                  onClick={() => setShowAdminProfileModal(true)}
                  title={t('অ্যাডমিন প্রোফাইল এডিট করুন', 'Edit Admin Profile')}
                  aria-label={t('অ্যাডমিন প্রোফাইল এডিট করুন', 'Edit Admin Profile')}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-cyan-400/45 bg-[#0B224B] pl-1 pr-2 text-xs font-semibold text-white hover:border-cyan-300 hover:bg-cyan-950/70 transition-colors cursor-pointer"
                >
                  {adminProfile?.photoUrl ? (
                    <img
                      src={adminProfile.photoUrl}
                      alt={adminDisplayName}
                      className="h-6 w-6 rounded-md object-cover border border-cyan-300/60 shrink-0"
                    />
                  ) : (
                    <span className="orb-3d-blue flex h-6 w-6 items-center justify-center rounded-md text-[10px] font-bold text-white shrink-0">
                      {adminInitials}
                    </span>
                  )}
                  <span className="hidden md:inline max-w-[130px] truncate">{adminDisplayName}</span>
                  <Edit3 className="h-3 w-3 text-cyan-300 shrink-0" />
                </button>
              )}
            </div>
          </div>
        </header>

        {/* Main Workspace: Zero-Scroll Single-Screen Overview on Tablet md+ & Desktop, Scrollable on Mobile or Sub-pages */}
        <main
          className={`flex-1 min-h-0 px-3 py-1.5 md:px-3.5 md:py-1.5 flex flex-col gap-1.5 ${
            activeTab === 'overview' ? 'md:overflow-hidden' : 'overflow-y-auto'
          }`}
        >
          {feedbackBanner && (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-400/50 bg-gradient-to-r from-emerald-500/25 to-cyan-500/20 px-3 py-1.5 text-xs font-medium text-emerald-100 shadow-lg shrink-0">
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
          {/* OVERVIEW DASHBOARD (Single-Screen Vibrant Aurora Cockpit)  */}
          {/* ========================================================== */}
          {activeTab === 'overview' && (
            <div className="flex flex-col gap-2 md:flex-1 md:min-h-0 md:grid md:grid-rows-[auto_auto_minmax(0,0.96fr)_minmax(0,1.04fr)] md:gap-2">
              {/* Row 1: Luminous Multi-Stop Aurora Welcome Hero Banner */}
              <div className="hero-aurora-banner relative overflow-hidden rounded-2xl px-4 py-2 md:px-5 md:py-1.5">
                <div className="relative z-10 flex flex-col justify-between gap-2 md:flex-row md:items-center">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="hidden sm:flex h-12 w-16 items-center justify-center rounded-xl border border-cyan-300/60 bg-white p-1 shadow-[0_0_22px_rgba(34,211,238,0.5)] shrink-0">
                      <BrandMark className="h-full w-full" variant="cart" />
                    </div>
                    <div className="min-w-0">
                      <h1 className="truncate text-base font-bold tracking-tight text-white md:text-lg drop-shadow">
                        {isAdmin
                          ? adminProfile?.name
                            ? `${t('স্বাগতম', 'Welcome Back')}, ${adminProfile.name}!`
                            : t('স্বাগতম, অ্যাডমিন!', 'Welcome Back, Admin!')
                          : t('স্বাগতম, সাব-অ্যাডমিন!', 'Welcome Back, Officer!')}
                      </h1>
                      <div className="flex flex-wrap items-center gap-2 text-[11px]">
                        <span className="text-cyan-100 font-medium">
                          {settings.brandName} · মাসে {settings.monthlyFrequency} বার বিতরণ
                        </span>
                        <button
                          type="button"
                          onClick={() => navigateTo('schedules')}
                          className="btn-3d-emerald inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-semibold text-white cursor-pointer"
                        >
                          <CheckCircle2 className="h-2.5 w-2.5" />
                          <span>{t('সিস্টেম সক্রিয়', 'System Online')}</span>
                        </button>
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={() => setShowAdminProfileModal(true)}
                            className="inline-flex items-center gap-1 rounded-full border border-white/35 bg-white/15 px-2.5 py-0.5 text-[10px] font-semibold text-white hover:bg-white/25 transition-colors cursor-pointer"
                          >
                            <Edit3 className="h-2.5 w-2.5 text-cyan-100" />
                            <span>{t('প্রোফাইল এডিট', 'Edit Profile')}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Desktop Dedicated AI Bot Dock Slot (center-right open hero area) */}
                  <div
                    data-voice-agent-slot="true"
                    data-voice-slot-variant="desktop"
                    className="hidden lg:flex items-center justify-center shrink-0 mx-1 xl:mx-2"
                  />

                  {/* 3D Holographic Globe + Slogan (+ Mobile Dedicated AI Bot Dock Slot) */}
                  <div className="flex items-center justify-between gap-2 md:justify-end shrink-0">
                    <div className="hidden md:block">
                      <Hero3DGlobeIllustration className="h-[66px] w-28 xl:h-[74px] xl:w-40" />
                    </div>
                    <div className="text-left md:text-right leading-tight min-w-0">
                      <p className="text-xs font-bold text-white md:text-sm drop-shadow">
                        ন্যায্য মূল্যে পণ্য বিতরণ
                      </p>
                      <p className="text-[11px] font-bold text-amber-300 drop-shadow">
                        সবার জন্য, সবার পাশে
                      </p>
                    </div>
                    <div
                      data-voice-agent-slot="true"
                      data-voice-slot-variant="mobile"
                      className="hidden min-[340px]:flex sm:hidden items-center justify-end shrink-0"
                    />
                  </div>
                </div>
              </div>

              {/* Row 2: 4 Vibrant 3D Colored KPI Cards (Crisp Non-Truncating Titles on Tablet & Desktop) */}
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
                          {t('মোট গ্রাহক', 'Total Users')}
                        </p>
                        <p className="font-mono text-lg font-bold text-white tabular-nums leading-tight">
                          {beneficiaries.length}
                        </p>
                      </div>
                    </div>
                    <svg viewBox="0 0 90 36" className="hidden xl:block h-7 w-14 shrink-0" aria-hidden="true">
                      <path d="M2 27 Q 18 17, 32 22 T 60 11 T 88 4" fill="none" stroke="#BAE6FD" strokeWidth="2.5" strokeLinecap="round" />
                    </svg>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => navigateTo('beneficiaries', 'approved')}
                  className="kpi-3d-emerald text-left rounded-2xl px-3 py-1.5 transition-transform hover:-translate-y-0.5 cursor-pointer overflow-hidden"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="orb-3d-emerald flex h-8 w-8 items-center justify-center rounded-full text-white shrink-0">
                        <CheckCircle2 className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-[10.5px] font-medium text-emerald-100">
                          {t('অনুমোদিত', 'Approved')}
                        </p>
                        <p className="font-mono text-lg font-bold text-white tabular-nums leading-tight">
                          {approvedCount}
                        </p>
                      </div>
                    </div>
                    <svg viewBox="0 0 90 36" className="hidden xl:block h-7 w-14 shrink-0" aria-hidden="true">
                      <path d="M2 26 Q 22 18, 36 21 T 64 10 T 88 4" fill="none" stroke="#A7F3D0" strokeWidth="2.5" strokeLinecap="round" />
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
                          {pendingCount}
                        </p>
                      </div>
                    </div>
                    <svg viewBox="0 0 90 36" className="hidden xl:block h-7 w-14 shrink-0" aria-hidden="true">
                      <path d="M2 25 Q 18 14, 34 20 T 62 13 T 88 5" fill="none" stroke="#FEF08A" strokeWidth="2.5" strokeLinecap="round" />
                    </svg>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => navigateTo('reports')}
                  className="kpi-3d-violet text-left rounded-2xl px-3 py-1.5 transition-transform hover:-translate-y-0.5 cursor-pointer overflow-hidden"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="orb-3d-violet flex h-8 w-8 items-center justify-center rounded-full text-white shrink-0">
                        <Package className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-[10.5px] font-medium text-violet-100">
                          {t('মোট বিতরণ', 'Distribution')}
                        </p>
                        <p className="font-mono text-lg font-bold text-white tabular-nums leading-tight">
                          {distributions.length}
                        </p>
                      </div>
                    </div>
                    <svg viewBox="0 0 90 36" className="hidden xl:block h-7 w-14 shrink-0" aria-hidden="true">
                      <path d="M2 27 Q 22 21, 38 15 T 64 12 T 88 4" fill="none" stroke="#E9D5FF" strokeWidth="2.5" strokeLinecap="round" />
                    </svg>
                  </div>
                </button>
              </div>

              {/* Row 3: Glowing Chart + System Ring + Next Distribution Plan (Strict Containment) */}
              <div className="grid grid-cols-1 gap-2 md:grid-cols-[4.5fr_3fr_4.5fr] md:min-h-0">
                {/* Distribution Overview Chart */}
                <div className="glass-card-cyan rounded-2xl p-2.5 grid grid-rows-[auto_minmax(0,1fr)] gap-1 min-h-0 overflow-hidden">
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <h2 className="flex items-center gap-1.5 text-xs font-bold text-white truncate">
                      <BarChart3 className="h-3.5 w-3.5 text-cyan-300 shrink-0" />
                      <span className="truncate">{t('বিতরণ পর্যালোচনা', 'Distribution Overview')}</span>
                    </h2>
                    <div className="flex items-center gap-2 text-[9.5px] shrink-0">
                      <span className="inline-flex items-center gap-1 text-cyan-300">
                        <span className="h-1.5 w-1.5 rounded-full bg-cyan-400" />
                        <span>গ্রাহক</span>
                      </span>
                      <span className="inline-flex items-center gap-1 text-emerald-300">
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                        <span>বিতরণ</span>
                      </span>
                      <span className="hidden sm:inline-flex rounded-md border border-cyan-400/35 bg-[#08163A] px-1.5 py-0.5 text-[9px] font-semibold text-cyan-200 whitespace-nowrap">
                        এই মাস
                      </span>
                    </div>
                  </div>

                  <div className="min-h-0 flex items-center">
                    <svg viewBox="0 0 360 116" className="w-full h-24 md:h-full max-h-[116px]" role="img" aria-label="Distribution overview chart">
                      <defs>
                        <linearGradient id="chartBlueFill" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#22D3EE" stopOpacity="0.52" />
                          <stop offset="100%" stopColor="#22D3EE" stopOpacity="0" />
                        </linearGradient>
                        <linearGradient id="chartGreenFill" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#34D399" stopOpacity="0.52" />
                          <stop offset="100%" stopColor="#34D399" stopOpacity="0" />
                        </linearGradient>
                      </defs>

                      {[
                        { y: 18, label: maxChartVal },
                        { y: 55, label: Math.max(1, Math.round(maxChartVal / 2)) },
                        { y: 92, label: 0 },
                      ].map((tick) => (
                        <g key={tick.y}>
                          <line x1="28" y1={tick.y} x2="345" y2={tick.y} stroke="#1E40AF" strokeDasharray="3 3" strokeOpacity="0.5" />
                          <text x="22" y={tick.y + 3} textAnchor="end" fill="#7DD3FC" fontSize="8.5" fontFamily="monospace">
                            {tick.label}
                          </text>
                        </g>
                      ))}
                      {(() => {
                        const stepX = chartPoints.length > 1 ? 280 / (chartPoints.length - 1) : 140;
                        const coordsU = chartPoints.map((pt, idx) => ({
                          x: 45 + idx * stepX,
                          y: 92 - (pt.users / maxChartVal) * 72,
                          label: pt.label,
                        }));
                        const coordsD = chartPoints.map((pt, idx) => ({
                          x: 45 + idx * stepX,
                          y: 92 - (pt.dist / maxChartVal) * 72,
                        }));

                        const userLine = coordsU.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x} ${c.y}`).join(' ');
                        const userArea = `${userLine} L ${coordsU[coordsU.length - 1].x} 92 L ${coordsU[0].x} 92 Z`;
                        const distLine = coordsD.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x} ${c.y}`).join(' ');
                        const distArea = `${distLine} L ${coordsD[coordsD.length - 1].x} 92 L ${coordsD[0].x} 92 Z`;

                        return (
                          <>
                            <path d={userArea} fill="url(#chartBlueFill)" />
                            <path d={distArea} fill="url(#chartGreenFill)" />
                            <path d={userLine} fill="none" stroke="#22D3EE" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
                            <path d={distLine} fill="none" stroke="#34D399" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
                            {coordsU.map((c, idx) => (
                              <g key={c.label + idx}>
                                <circle cx={c.x} cy={c.y} r="3.4" fill="#FFFFFF" stroke="#22D3EE" strokeWidth="2" />
                                <circle cx={coordsD[idx].x} cy={coordsD[idx].y} r="3.4" fill="#FFFFFF" stroke="#34D399" strokeWidth="2" />
                                <text x={c.x} y="109" textAnchor="middle" fill="#A5F3FC" fontSize="9">
                                  {c.label}
                                </text>
                              </g>
                            ))}
                          </>
                        );
                      })()}
                    </svg>
                  </div>
                </div>

                {/* System Status 3D Luminous Ring */}
                <div className="glass-card-emerald rounded-2xl p-2.5 grid grid-rows-[auto_minmax(0,1fr)] gap-1 min-h-0 overflow-hidden">
                  <h2 className="flex items-center gap-1.5 text-xs font-bold text-white truncate">
                    <ShieldCheck className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                    <span className="truncate">{t('সিস্টেম অবস্থা', 'System Status')}</span>
                  </h2>

                  <div className="flex items-center justify-center gap-3 min-h-0">
                    <div className="relative h-20 w-20 xl:h-24 xl:w-24 shrink-0 drop-shadow-[0_0_18px_rgba(16,185,129,0.7)]">
                      <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90">
                        <defs>
                          <linearGradient id="ringEmerald" x1="0%" y1="0%" x2="100%" y2="100%">
                            <stop offset="0%" stopColor="#A7F3D0" />
                            <stop offset="45%" stopColor="#10B981" />
                            <stop offset="100%" stopColor="#22D3EE" />
                          </linearGradient>
                        </defs>
                        <circle cx="50" cy="50" r="39" fill="none" stroke="#163056" strokeWidth="12" />
                        <circle
                          cx="50"
                          cy="50"
                          r="39"
                          fill="none"
                          stroke="url(#ringEmerald)"
                          strokeWidth="12"
                          strokeLinecap="round"
                          strokeDasharray={`${(approvalRate / 100) * 245} 245`}
                        />
                      </svg>
                      <div className="absolute inset-0 flex flex-col items-center justify-center">
                        <span className="font-mono text-base xl:text-lg font-extrabold text-white tabular-nums leading-none">
                          {approvalRate}%
                        </span>
                        <span className="mt-0.5 text-[8.5px] text-emerald-300 font-semibold">অনুমোদিত</span>
                      </div>
                    </div>

                    <div className="space-y-1.5 text-[10px] xl:text-[10.5px] text-slate-100 min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_6px_#34D399] shrink-0" />
                        <span className="truncate">ফায়ারবেজ লাইভ</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className={`h-2 w-2 rounded-full shrink-0 ${isSupabaseConfigured() ? 'bg-emerald-400 shadow-[0_0_6px_#34D399]' : 'bg-cyan-400 shadow-[0_0_6px_#22D3EE]'}`} />
                        <span className="truncate">{isSupabaseConfigured() ? 'সুপাবেজ সিঙ্ক প্রস্তুত' : 'সিস্টেম সক্রিয়'}</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="h-2 w-2 rounded-full bg-amber-400 shadow-[0_0_6px_#FBBF24] shrink-0" />
                        <span className="truncate">আনলক: {unlockedCount}টি</span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Next Distribution Plan (Zero-Overflow Structured Card) */}
                <div className="glass-card-3d rounded-2xl p-2.5 grid grid-rows-[auto_minmax(0,1fr)_auto] gap-1.5 min-h-0 overflow-hidden">
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <h2 className="flex items-center gap-1.5 text-xs font-bold text-white truncate">
                      <CalendarDays className="h-3.5 w-3.5 text-amber-300 shrink-0" />
                      <span className="truncate">{t('পরবর্তী বিতরণ পরিকল্পনা', 'Next Distribution Plan')}</span>
                    </h2>
                    <button
                      type="button"
                      onClick={() => navigateTo('schedules')}
                      className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-cyan-300 hover:text-cyan-200 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <span>সব দেখুন</span>
                      <ArrowRight className="h-3 w-3" />
                    </button>
                  </div>

                  {nextSchedule ? (
                    <>
                      <div className="flex items-center gap-2.5 min-w-0 min-h-0">
                        <Calendar3DIllustration className="h-14 w-14 xl:h-16 xl:w-16 shrink-0" />
                        <div className="space-y-0.5 text-[10px] text-slate-100 min-w-0 flex-1 leading-tight">
                          <p className="text-[11px] font-bold text-white truncate">
                            {nextSchedule.title}
                          </p>
                          <p className="truncate text-cyan-200">
                            <span className="text-slate-400">তারিখ:</span>{' '}
                            <span className="font-mono tabular-nums">{nextSchedule.distributionDate}</span> ({nextSchedule.dayName})
                          </p>
                          <p className="truncate text-slate-200">
                            <span className="text-slate-400">সময়:</span> {nextSchedule.timeRange}
                          </p>
                          <p className="truncate text-slate-200">
                            <span className="text-slate-400">স্থান:</span>{' '}
                            {[nextSchedule.ward, nextSchedule.center].filter(Boolean).join(' · ') || nextSchedule.location}
                          </p>
                          <div className="flex items-center justify-between gap-2">
                            <p className="truncate text-slate-300">
                              <span className="text-slate-400">পণ্য:</span>{' '}
                              {nextSchedule.items.map((i) => i.name).join(', ') || 'নির্ধারিত প্যাকেজ'}
                            </p>
                            <span className="font-mono font-bold text-emerald-300 tabular-nums whitespace-nowrap shrink-0">
                              {formatCurrency(nextSchedule.totalPrice)}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={broadcastingScheduleId === nextSchedule.id}
                          onClick={() => handleBroadcastScheduleNotification(nextSchedule)}
                          className="btn-3d-emerald inline-flex flex-1 min-h-[26px] items-center justify-center gap-1 rounded-lg px-2 py-1 text-[10px] font-semibold text-white disabled:opacity-60 cursor-pointer min-w-0"
                        >
                          <Send className="h-3 w-3 shrink-0" />
                          <span className="truncate">
                            {broadcastingScheduleId === nextSchedule.id
                              ? 'পাঠানো হচ্ছে...'
                              : nextSchedule.notificationSent
                                ? 'পুনরায় নোটিস পাঠান'
                                : 'নোটিফিকেশন পাঠান'}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleScheduleLock(nextSchedule)}
                          className={`inline-flex min-h-[26px] items-center gap-1 rounded-lg px-2.5 py-1 text-[10px] font-semibold shrink-0 whitespace-nowrap cursor-pointer ${
                            nextSchedule.isLocked
                              ? 'border border-amber-400/55 bg-amber-500/25 text-amber-200 hover:bg-amber-500/35'
                              : 'border border-emerald-400/55 bg-emerald-500/25 text-emerald-200 hover:bg-emerald-500/35'
                          }`}
                        >
                          {nextSchedule.isLocked ? (
                            <>
                              <Lock className="h-3 w-3" />
                              <span>আনলক</span>
                            </>
                          ) : (
                            <>
                              <Unlock className="h-3 w-3" />
                              <span>লক</span>
                            </>
                          )}
                        </button>
                      </div>
                    </>
                  ) : (
                    <div className="row-span-2 my-auto flex flex-col items-center text-center space-y-1.5 py-1">
                      <Calendar3DIllustration className="h-14 w-14" />
                      <p className="text-[10.5px] text-slate-300">
                        এখনো কোনো বিতরণ সময়সূচি তৈরি হয়নি।
                      </p>
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => navigateTo('schedules')}
                          className="btn-3d-blue inline-flex min-h-[26px] items-center gap-1 rounded-lg px-3 py-1 text-[10.5px] font-semibold text-white cursor-pointer"
                        >
                          <Plus className="h-3 w-3" />
                          <span>সময়সূচি তৈরি করুন</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Row 4: Quick Actions + Recent Activity + User ID Card Generator + Quick Tools & Special Security */}
              <div className="grid grid-cols-1 gap-2 md:grid-cols-[2.4fr_2.7fr_4.1fr_2.8fr] xl:grid-cols-[2.6fr_2.8fr_3.8fr_2.8fr] md:min-h-0">
                {/* Quick Actions */}
                <div className="glass-card-amber rounded-2xl p-2.5 grid grid-rows-[auto_minmax(0,1fr)] gap-1.5 min-h-0 overflow-hidden">
                  <h2 className="flex items-center gap-1.5 text-xs font-bold text-white truncate">
                    <Zap className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                    <span className="truncate">{t('দ্রুত অ্যাকশন', 'Quick Actions')}</span>
                  </h2>
                  <div className="grid grid-cols-3 gap-1.5 items-center content-center min-h-0">
                    {[
                      {
                        label: 'পণ্য যোগ',
                        icon: PackagePlus,
                        orb: 'orb-3d-amber',
                        onClick: () => navigateTo('products'),
                      },
                      {
                        label: 'সময়সূচি',
                        icon: CalendarPlus,
                        orb: 'orb-3d-emerald',
                        onClick: () => navigateTo('schedules'),
                      },
                      {
                        label: 'নোটিস',
                        icon: BellRing,
                        orb: 'orb-3d-rose',
                        onClick: () => navigateTo('notifications'),
                      },
                      {
                        label: 'QR স্ক্যান',
                        icon: QrCode,
                        orb: 'orb-3d-cyan',
                        onClick: () => navigateTo('scanner'),
                      },
                      {
                        label: 'কার্ড প্রিন্ট',
                        icon: Printer,
                        orb: 'orb-3d-blue',
                        onClick: () =>
                          activePreviewBeneficiary
                            ? setPreviewCardUser(activePreviewBeneficiary)
                            : navigateTo('beneficiaries', 'approved'),
                      },
                      {
                        label: 'রিপোর্ট',
                        icon: BarChart3,
                        orb: 'orb-3d-violet',
                        onClick: () => navigateTo('reports'),
                      },
                    ].map((action) => {
                      const Icon = action.icon;
                      return (
                        <button
                          key={action.label}
                          type="button"
                          onClick={action.onClick}
                          className="flex flex-col items-center justify-center gap-1 rounded-xl border border-white/15 bg-[#0A183A]/90 px-1 py-1.5 text-center shadow-[inset_0_1px_0_rgba(255,255,255,0.12)] hover:border-cyan-300/60 hover:-translate-y-0.5 transition-all cursor-pointer"
                        >
                          <div className={`${action.orb} flex h-6 w-6 xl:h-7 xl:w-7 items-center justify-center rounded-lg text-white shrink-0`}>
                            <Icon className="h-3.5 w-3.5" />
                          </div>
                          <span className="text-[9px] font-semibold text-slate-100 leading-tight truncate max-w-full">
                            {action.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Recent Activity (Zero H/V Scrollbars, Clean 3-row Feed) */}
                <div className="glass-card-3d rounded-2xl p-2.5 grid grid-rows-[auto_minmax(0,1fr)] gap-1 min-h-0 overflow-hidden">
                  <div className="flex items-center justify-between gap-1.5 min-w-0">
                    <h2 className="flex items-center gap-1.5 text-xs font-bold text-white truncate">
                      <Clock className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                      <span className="truncate">{t('সাম্প্রতিক কার্যক্রম', 'Recent Activity')}</span>
                    </h2>
                    <button
                      type="button"
                      onClick={() => navigateTo('beneficiaries', 'all')}
                      className="text-[10px] font-semibold text-cyan-300 hover:underline cursor-pointer whitespace-nowrap shrink-0"
                    >
                      সব →
                    </button>
                  </div>

                  <div className="space-y-1 min-h-0 overflow-hidden flex flex-col justify-center">
                    {recentActivities.length === 0 ? (
                      <p className="py-3 text-center text-[10.5px] text-slate-400">
                        এখনো কোনো কার্যক্রম রেকর্ড হয়নি।
                      </p>
                    ) : (
                      recentActivities.slice(0, 3).map((ev) => (
                        <button
                          key={ev.id}
                          type="button"
                          onClick={() =>
                            navigateTo(
                              ev.tone === 'violet'
                                ? 'reports'
                                : ev.tone === 'amber'
                                  ? 'notifications'
                                  : 'beneficiaries',
                              ev.tone === 'blue' ? 'pending' : 'all'
                            )
                          }
                          className="flex w-full items-center justify-between gap-1.5 rounded-lg border border-white/5 bg-white/[0.02] px-1.5 py-1 text-left hover:border-sky-400/30 hover:bg-white/[0.05] text-[10px] transition-colors cursor-pointer min-w-0"
                        >
                          <div className="flex items-center gap-1.5 min-w-0 flex-1">
                            <span
                              className={`flex h-5 w-5 items-center justify-center rounded-full text-white shrink-0 ${
                                ev.tone === 'emerald'
                                  ? 'orb-3d-emerald'
                                  : ev.tone === 'violet'
                                    ? 'orb-3d-violet'
                                    : ev.tone === 'amber'
                                      ? 'orb-3d-rose'
                                      : 'orb-3d-blue'
                              }`}
                            >
                              {ev.tone === 'emerald' ? (
                                <Check className="h-2.5 w-2.5" />
                              ) : ev.tone === 'violet' ? (
                                <Package className="h-2.5 w-2.5" />
                              ) : ev.tone === 'amber' ? (
                                <Bell className="h-2.5 w-2.5" />
                              ) : (
                                <Users className="h-2.5 w-2.5" />
                              )}
                            </span>
                            <div className="min-w-0 flex-1">
                              <p className="font-semibold text-white truncate leading-tight">{ev.title}</p>
                              <p className="truncate text-[9px] text-slate-300 leading-tight">{ev.subtitle}</p>
                            </div>
                          </div>
                          <span className="font-mono text-[8.5px] text-cyan-200/80 shrink-0 tabular-nums whitespace-nowrap">
                            {ev.timeLabel.split(',')[0]}
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                </div>

                {/* User ID Card Generator Preview (Strictly Contained Above Footer) */}
                <div className="glass-card-violet rounded-2xl p-2.5 grid grid-rows-[auto_minmax(0,1fr)_auto] gap-1 min-h-0 overflow-hidden">
                  <div className="flex items-center justify-between gap-1.5 min-w-0">
                    <h2 className="flex items-center gap-1 text-xs font-bold text-white whitespace-nowrap shrink-0">
                      <CreditCard className="h-3.5 w-3.5 text-violet-300 shrink-0" />
                      <span>{t('আইডি কার্ড জেনারেটর', 'ID Card Generator')}</span>
                    </h2>
                    {approvedUsers.length > 0 && (
                      <select
                        value={activePreviewBeneficiary?.nidNumber || ''}
                        onChange={(e) => setSelectedPreviewNid(e.target.value)}
                        className="max-w-[92px] rounded-md border border-violet-400/40 bg-[#0D1638] px-1.5 py-0.5 text-[9.5px] text-white shrink-0"
                        aria-label="গ্রাহক নির্বাচন"
                      >
                        {approvedUsers.map((u) => (
                          <option key={u.nidNumber} value={u.nidNumber}>
                            {u.name}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>

                  {activePreviewBeneficiary ? (
                    <>
                      <div className="min-h-0 flex items-center justify-center overflow-hidden">
                        <DigitalIdCard
                          beneficiary={activePreviewBeneficiary}
                          settings={settings}
                          showPrintButton={false}
                          compact
                        />
                      </div>
                      <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5 shrink-0 pt-1">
                        <button
                          type="button"
                          onClick={() => setPreviewCardUser(activePreviewBeneficiary)}
                          className="btn-3d-emerald flex-1 min-h-[26px] rounded-lg px-3 py-1 text-[10px] font-semibold text-white cursor-pointer whitespace-nowrap"
                        >
                          কার্ড প্রিন্ট / ডাউনলোড
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditIdTarget(activePreviewBeneficiary)}
                          title="গ্রাহক আইডি এডিট করুন"
                          className="inline-flex min-h-[26px] items-center gap-1 rounded-lg border border-cyan-400/45 bg-[#091B44] px-2.5 py-1 text-[10px] font-semibold text-cyan-100 hover:bg-cyan-500/20 cursor-pointer shrink-0 whitespace-nowrap"
                        >
                          <Edit3 className="h-3 w-3 text-cyan-300" />
                          <span>এডিট</span>
                        </button>
                      </div>
                    </>
                  ) : (
                    <div className="row-span-2 flex flex-col items-center justify-center rounded-xl border border-dashed border-violet-400/40 bg-[#091230]/70 p-2.5 text-center text-[10px] text-slate-300">
                      <CreditCard className="h-5 w-5 text-violet-300 mb-1" />
                      <p>অনুমোদিত গ্রাহক থাকলে এখানে লাইভ ছবি ও QR কার্ড দেখাবে।</p>
                    </div>
                  )}
                </div>

                {/* Quick Tools (Full Bottom-Right Card Height) */}
                <div className="glass-card-emerald rounded-2xl p-2.5 grid grid-rows-[auto_minmax(0,1fr)] gap-1.5 min-h-0 overflow-hidden">
                  <h3 className="flex items-center gap-1.5 text-xs font-bold text-white truncate">
                    <ShieldCheck className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                    <span className="truncate">{t('দ্রুত টুলস', 'Quick Tools')}</span>
                  </h3>
                  <div className="grid grid-rows-3 gap-1.5 min-h-0">
                    <button
                      type="button"
                      onClick={() => navigateTo('scanner')}
                      className="flex items-center gap-2.5 rounded-xl border border-cyan-400/35 bg-[#081636]/90 px-2.5 py-1.5 text-left hover:border-cyan-300/75 hover:bg-[#0B1D46] transition-all cursor-pointer min-w-0"
                    >
                      <span className="orb-3d-cyan flex h-7 w-7 items-center justify-center rounded-lg text-white shrink-0">
                        <ScanLine className="h-3.5 w-3.5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-[11px] font-bold text-white truncate leading-tight">
                          QR কোড স্ক্যান
                        </p>
                        <p className="text-[9px] text-cyan-200/80 truncate leading-tight mt-0.5">
                          উপস্থিতি ও বিতরণ কনফার্ম করুন
                        </p>
                      </div>
                      <ArrowRight className="h-3.5 w-3.5 text-cyan-300/80 shrink-0" />
                    </button>

                    <button
                      type="button"
                      onClick={() => navigateTo('schedules')}
                      className="flex items-center gap-2.5 rounded-xl border border-amber-400/35 bg-[#081636]/90 px-2.5 py-1.5 text-left hover:border-amber-300/75 hover:bg-[#0B1D46] transition-all cursor-pointer min-w-0"
                    >
                      <span className="orb-3d-amber flex h-7 w-7 items-center justify-center rounded-lg text-white shrink-0">
                        <Lock className="h-3.5 w-3.5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-[11px] font-bold text-white truncate leading-tight">
                          দিন লক / আনলক
                        </p>
                        <p className="text-[9px] text-amber-200/80 truncate leading-tight mt-0.5">
                          {unlockedCount > 0
                            ? `${unlockedCount}টি বিতরণ দিন আনলক আছে`
                            : 'সব বিতরণ দিন লক করা আছে'}
                        </p>
                      </div>
                      <ArrowRight className="h-3.5 w-3.5 text-amber-300/80 shrink-0" />
                    </button>

                    <button
                      type="button"
                      onClick={() => navigateTo('requests', 'pending')}
                      className="flex items-center gap-2.5 rounded-xl border border-emerald-400/35 bg-[#081636]/90 px-2.5 py-1.5 text-left hover:border-emerald-300/75 hover:bg-[#0B1D46] transition-all cursor-pointer min-w-0"
                    >
                      <span className="orb-3d-emerald flex h-7 w-7 items-center justify-center rounded-lg text-white shrink-0">
                        <Users className="h-3.5 w-3.5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-[11px] font-bold text-white truncate leading-tight">
                          ওয়েটিং লিস্ট ({pendingCount})
                        </p>
                        <p className="text-[9px] text-emerald-200/80 truncate leading-tight mt-0.5">
                          {pendingCount > 0
                            ? `${pendingCount}টি আবেদন অনুমোদনের অপেক্ষায়`
                            : 'কোনো অপেক্ষমাণ আবেদন নেই'}
                        </p>
                      </div>
                      <ArrowRight className="h-3.5 w-3.5 text-emerald-300/80 shrink-0" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ========================================================== */}
          {/* QR SCANNER TAB                                             */}
          {/* ========================================================== */}
          {activeTab === 'scanner' && (
            <QrScannerPanel
              schedules={schedules}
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
              actorRole={role}
              theme="dark"
            />
          )}

          {/* ========================================================== */}
          {/* BENEFICIARIES & WAITING LIST TAB                           */}
          {/* ========================================================== */}
          {(activeTab === 'beneficiaries' || activeTab === 'requests') && (
            <div className="space-y-5">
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
                    সকল গ্রাহক ({beneficiaries.length})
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
                    গ্রাহক লিমিট ও স্পেশাল কোটা
                  </button>
                </div>
              )}

              {activeTab === 'beneficiaries' && benSubView === 'limits' ? (
                <BeneficiaryLimitManagerPanel
                  actorRole="admin"
                  actorEmail={staffEmail}
                  beneficiaries={beneficiaries}
                  products={products}
                  schedules={schedules}
                  distributions={distributions}
                  beneficiaryLimits={beneficiaryLimits}
                  beneficiaryUsage={beneficiaryUsage}
                  monthlyFrequency={settings.monthlyFrequency}
                  onRefreshInventory={() => {
                    onRefreshInventory?.();
                    onRefreshAuditLogs?.();
                  }}
                  onNotify={(_type, text) => showSuccess(text)}
                />
              ) : (
                <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="glass-card-3d flex flex-wrap items-center gap-1 rounded-xl p-1">
                  {[
                    { id: 'all' as const, label: `সব (${beneficiaries.length})` },
                    { id: 'pending' as const, label: `ওয়েটিং লিস্ট (${pendingCount})` },
                    { id: 'approved' as const, label: `অনুমোদিত (${approvedCount})` },
                    {
                      id: 'rejected' as const,
                      label: `বাতিল (${beneficiaries.filter((b) => b.status === 'rejected').length})`,
                    },
                    { id: 'correction' as const, label: `সংশোধন (${correctionCount})` },
                    { id: 'suspended' as const, label: `স্থগিত (${suspendedCount})` },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => {
                        setStatusFilter(f.id);
                        if (activeTab === 'requests' && f.id !== 'pending') {
                          onTabChange('beneficiaries');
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
                  className="btn-3d-emerald inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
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
                      প্যানেল থেকে সরাসরি গ্রাহক NID নিবন্ধন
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

                  {/* Optional Portrait Photo Upload */}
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

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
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
                        গ্রাহকের Gmail (ঐচ্ছিক - লগইনের জন্য)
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
                  <div className="rounded-xl border border-emerald-400/25 bg-[#061435] p-3.5 space-y-3">
                    <p className="text-xs font-bold text-emerald-200">
                      প্রতিনিধির তথ্য (Nominee — ঐচ্ছিক, অসুস্থ/প্রবীণ গ্রাহকের ক্ষেত্রে পণ্য গ্রহণের জন্য)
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
                        placeholder="প্রতিনিধির NID (১০-১৭ ডিজিট)"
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

                  <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
                    <label className="inline-flex items-center gap-2 text-sm text-slate-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={bAutoApprove}
                        onChange={(e) => setBAutoApprove(e.target.checked)}
                        className="h-4 w-4 rounded border-slate-600 bg-slate-800 text-emerald-500"
                      />
                      <span>সরাসরি অনুমোদিত (Approved) হিসেবে নিবন্ধন করুন</span>
                    </label>

                    <button
                      type="submit"
                      disabled={bSaving}
                      className="btn-3d-emerald min-h-[44px] rounded-xl px-5 py-2 text-sm font-semibold text-white cursor-pointer"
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
                        <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-sky-300" />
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
                      <div className="absolute left-0 right-0 top-full mt-1.5 z-30 overflow-hidden rounded-xl border border-sky-400/40 bg-[#07163B]/98 shadow-[0_14px_36px_rgba(2,8,28,0.85)] backdrop-blur-xl">
                        <div className="flex items-center justify-between border-b border-sky-400/20 px-3 py-1.5 text-[11px] text-sky-200">
                          <span>সম্ভাব্য মিল ({filteredBeneficiaries.length} জন) — নির্বাচন করুন বা ‘সার্চ করুন’ চাপুন</span>
                        </div>
                        <div className="max-h-56 overflow-y-auto divide-y divide-sky-400/10">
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
                              className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-sky-500/15 transition cursor-pointer"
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
                                    সংশোধন অনুরোধকৃত
                                  </span>
                                )}
                              </div>
                              <p className="text-xs text-slate-300">
                                পিতা: {b.fatherName} · মাতা: {b.motherName}
                              </p>
                              <p className="font-mono text-xs text-sky-200/75 tabular-nums">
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
                                  সংশোধন নোট: {b.correctionNote}
                                </p>
                              )}
                              {b.isSuspended && b.suspensionReason && (
                                <p className="text-xs text-rose-300">
                                  স্থগিতের কারণ: {b.suspensionReason}
                                </p>
                              )}
                            </div>
                          </div>

                          {/* Actions Positioned Cleanly on the Left Below Info */}
                          <div className="flex flex-wrap items-center gap-2 pl-0 sm:pl-15">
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

                            {b.status === 'pending' && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleApproveBeneficiary(b)}
                                  className="btn-3d-emerald inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold text-white cursor-pointer"
                                >
                                  <Check className="h-3.5 w-3.5" />
                                  <span>এপ্রুভ</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setRejectTarget(b)}
                                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-red-500/40 bg-red-500/15 px-3.5 py-1.5 text-xs font-semibold text-red-300 hover:bg-red-500/25 cursor-pointer"
                                >
                                  <X className="h-3.5 w-3.5" />
                                  <span>রিজেক্ট</span>
                                </button>
                              </>
                            )}
                            {b.status === 'rejected' && (
                              <button
                                type="button"
                                onClick={() => handleApproveBeneficiary(b)}
                                className="btn-3d-emerald inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold text-white cursor-pointer"
                              >
                                <UserCheck className="h-3.5 w-3.5" />
                                <span>পুনরায় অনুমোদন</span>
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
                            {isAdmin &&
                              (b.isSuspended ? (
                                <button
                                  type="button"
                                  onClick={() => handleReactivateBeneficiary(b)}
                                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-emerald-400/45 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 cursor-pointer"
                                >
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                  <span>পুনরায় সক্রিয়</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSuspendTarget(b);
                                    setSuspendReason('');
                                  }}
                                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-500/25 cursor-pointer"
                                >
                                  <Ban className="h-3.5 w-3.5" />
                                  <span>স্থগিত করুন</span>
                                </button>
                              ))}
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
                    {/* Ward List */}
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

                    {/* Center List */}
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

              {activeTab === 'requests' && (
                <div className="pt-2">
                  <StaffCitizenRequestsPanel
                    actorRole="admin"
                    staffEmail={staffEmail}
                    supportTickets={supportTickets}
                    profileChangeRequests={profileChangeRequests}
                    subAdmins={subAdmins}
                    onChanged={(msg) => {
                      onRefreshWorkflow?.();
                      onRefreshAuditLogs?.();
                      setFeedbackBanner(msg);
                      setTimeout(() => setFeedbackBanner(null), 4500);
                    }}
                  />
                </div>
              )}
                </>
              )}
            </div>
          )}

          {/* ========================================================== */}
          {/* PRODUCTS & FAIR PRICES TAB                                 */}
          {/* ========================================================== */}
          {activeTab === 'products' && (
            <div className="space-y-6">
              <div className="glass-card-3d inline-flex flex-wrap items-center gap-1 rounded-xl p-1">
                <button
                  type="button"
                  onClick={() => setProdSubView('catalog')}
                  className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                    prodSubView === 'catalog'
                      ? 'btn-3d-blue text-white'
                      : 'text-slate-300 hover:bg-white/5'
                  }`}
                >
                  পণ্য ও মূল্য তালিকা ({products.length})
                </button>
                <button
                  type="button"
                  onClick={() => setProdSubView('inventory')}
                  className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                    prodSubView === 'inventory'
                      ? 'btn-3d-emerald text-white'
                      : 'text-slate-300 hover:bg-white/5'
                  }`}
                >
                  স্টক ও ইনভেন্টরি সিস্টেম
                </button>
              </div>

              {prodSubView === 'inventory' ? (
                <StockManagementPanel
                  actorRole={isAdmin ? 'admin' : 'sub_admin'}
                  actorEmail={staffEmail}
                  products={products}
                  stockLogs={stockLogs}
                  schedules={schedules}
                  distributions={distributions}
                  onRefreshInventory={() => {
                    onRefreshInventory?.();
                    onRefreshAuditLogs?.();
                  }}
                  onOpenScanner={() => onTabChange('scanner')}
                  onNotify={(_type, text) => showSuccess(text)}
                />
              ) : (
                <>
              {/* Warehouse Stock Summary Strip */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="glass-card-cyan rounded-2xl p-4">
                  <p className="text-xs text-cyan-200">মোট গুদাম বরাদ্দ</p>
                  <p className="mt-1 font-mono text-xl font-bold text-white tabular-nums">
                    {products.reduce((s, p) => s + (p.allocatedQuantity || 0), 0)} একক
                  </p>
                </div>
                <div className="glass-card-violet rounded-2xl p-4">
                  <p className="text-xs text-violet-200">QR স্ক্যানে বিতরণকৃত</p>
                  <p className="mt-1 font-mono text-xl font-bold text-white tabular-nums">
                    {products.reduce((s, p) => s + (p.distributedQuantity || 0), 0)} একক
                  </p>
                </div>
                <div className="glass-card-emerald rounded-2xl p-4">
                  <p className="text-xs text-emerald-200">অবশিষ্ট গুদাম মজুত</p>
                  <p className="mt-1 font-mono text-xl font-bold text-white tabular-nums">
                    {products.reduce((s, p) => s + (p.stockQuantity || 0), 0)} একক
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                {isAdmin && (
                  <div className="lg:col-span-5">
                    <form
                      onSubmit={handleSaveProduct}
                      className="glass-card-3d rounded-2xl p-5 space-y-4"
                    >
                      <div className="flex items-center justify-between">
                        <h3 className="text-base font-bold text-white">
                          {editingProduct ? 'পণ্য ও স্টক সম্পাদনা করুন' : 'নতুন পণ্য ও স্টক যোগ করুন'}
                        </h3>
                        {editingProduct && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingProduct(null);
                              setPName('');
                              setPUnit('');
                              setPFairPrice('');
                              setPMarketPrice('');
                              setPStockQty('');
                              setPUnitPerBen('1');
                              setPImageUrl('');
                              setPNotifyPriceChange(true);
                            }}
                            className="text-xs font-medium text-slate-400 hover:text-white cursor-pointer"
                          >
                            বাতিল
                          </button>
                        )}
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-300">পণ্যের নাম</label>
                        <input
                          type="text"
                          required
                          value={pName}
                          onChange={(e) => setPName(e.target.value)}
                          placeholder="যেমন: মিনিকেট চাল"
                          className={`mt-1 ${darkInput}`}
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-300">পরিমাণ / একক</label>
                        <input
                          type="text"
                          required
                          value={pUnit}
                          onChange={(e) => setPUnit(e.target.value)}
                          placeholder="যেমন: ৫ কেজি বা ২ লিটার"
                          className={`mt-1 ${darkInput}`}
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-medium text-slate-300">
                            ন্যায্য মূল্য (টাকা)
                          </label>
                          <input
                            type="number"
                            required
                            min={0}
                            value={pFairPrice}
                            onChange={(e) => setPFairPrice(e.target.value)}
                            placeholder="150"
                            className={`mt-1 font-mono ${darkInput}`}
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-300">
                            বাজার মূল্য (ঐচ্ছিক)
                          </label>
                          <input
                            type="number"
                            min={0}
                            value={pMarketPrice}
                            onChange={(e) => setPMarketPrice(e.target.value)}
                            placeholder="340"
                            className={`mt-1 font-mono ${darkInput}`}
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-medium text-cyan-200">
                            গুদাম স্টক (ঐচ্ছিক একক)
                          </label>
                          <input
                            type="number"
                            min={0}
                            step="0.5"
                            value={pStockQty}
                            onChange={(e) => setPStockQty(e.target.value)}
                            placeholder="যেমন: 500"
                            className={`mt-1 font-mono ${darkInput}`}
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-cyan-200">
                            গ্রাহকপ্রতি স্টক বিয়োগ
                          </label>
                          <input
                            type="number"
                            min={0.1}
                            max={1000}
                            step="0.5"
                            value={pUnitPerBen}
                            onChange={(e) => setPUnitPerBen(e.target.value)}
                            placeholder="1"
                            className={`mt-1 font-mono ${darkInput}`}
                          />
                        </div>
                      </div>

                      {/* Optional Product Image Upload */}
                      <div className="flex items-center gap-3 rounded-xl border border-sky-400/25 bg-[#061028] p-3">
                        {pImageUrl ? (
                          <img
                            src={pImageUrl}
                            alt="পণ্যের ছবি"
                            className="h-12 w-12 rounded-xl object-cover border border-cyan-400/50 shrink-0"
                          />
                        ) : (
                          <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-dashed border-cyan-400/40 bg-[#0A1B45] text-cyan-300 shrink-0">
                            <Package className="h-5 w-5" />
                          </div>
                        )}
                        <div className="min-w-0 flex-1 space-y-1">
                          <p className="text-[11px] font-semibold text-white">পণ্যের ছবি (ঐচ্ছিক)</p>
                          <div className="flex flex-wrap items-center gap-2">
                            <label className="inline-flex items-center gap-1 rounded-lg border border-cyan-400/40 bg-cyan-500/15 px-2.5 py-1 text-[11px] font-semibold text-cyan-100 hover:bg-cyan-500/25 cursor-pointer">
                              <Camera className="h-3 w-3" />
                              <span>{pImageUrl ? 'ছবি পরিবর্তন' : 'ছবি আপলোড'}</span>
                              <input
                                type="file"
                                accept="image/*"
                                className="sr-only"
                                onChange={handleProductImageSelect}
                              />
                            </label>
                            {pImageUrl && (
                              <button
                                type="button"
                                onClick={() => setPImageUrl('')}
                                className="text-[11px] text-rose-300 hover:underline cursor-pointer"
                              >
                                মুছুন
                              </button>
                            )}
                          </div>
                        </div>
                      </div>

                      {editingProduct && Number(pFairPrice) !== editingProduct.fairPrice && (
                        <label className="flex items-center gap-2 rounded-xl border border-amber-400/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-100 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={pNotifyPriceChange}
                            onChange={(e) => setPNotifyPriceChange(e.target.checked)}
                            className="h-4 w-4 rounded border-slate-600 bg-slate-800 text-amber-500"
                          />
                          <span>মূল্য পরিবর্তনের নোটিফিকেশন সকল গ্রাহককে পাঠান</span>
                        </label>
                      )}

                      <button
                        type="submit"
                        disabled={pSaving}
                        className="btn-3d-emerald w-full min-h-[44px] rounded-xl px-4 py-2.5 text-sm font-semibold text-white cursor-pointer"
                      >
                        {pSaving
                          ? 'সংরক্ষণ হচ্ছে...'
                          : editingProduct
                            ? 'আপডেট সংরক্ষণ করুন'
                            : 'তালিকায় যোগ করুন'}
                      </button>
                    </form>
                  </div>
                )}

                <div className={isAdmin ? 'lg:col-span-7 space-y-5' : 'lg:col-span-12 space-y-5'}>
                  <div className="glass-card-3d rounded-2xl">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-5 py-4">
                      <div>
                        <h3 className="text-base font-bold text-white">
                          বিতরণযোগ্য পণ্যের মূল্য ও গুদাম স্টক তালিকা
                        </h3>
                        <p className="text-xs text-slate-300">
                          QR স্ক্যান করার সাথে সাথে অবশিষ্ট স্টক স্বয়ংক্রিয়ভাবে বিয়োগ হয়
                        </p>
                      </div>
                      {isAdmin && products.length === 0 && (
                        <button
                          type="button"
                          disabled={pSaving}
                          onClick={handleLoadStarterProducts}
                          className="btn-3d-emerald inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>স্টার্টার পণ্য লোড করুন</span>
                        </button>
                      )}
                    </div>

                    {products.length === 0 ? (
                      <div className="p-8 text-center text-sm text-slate-400">
                        এখনো কোনো পণ্য যুক্ত করা হয়নি।
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-800">
                        {products.map((p) => {
                          const hasStock = typeof p.stockQuantity === 'number';
                          const alloc = p.allocatedQuantity || p.stockQuantity || 0;
                          const dist = p.distributedQuantity || 0;
                          const pct =
                            alloc > 0 ? Math.min(100, Math.round(((p.stockQuantity || 0) / alloc) * 100)) : 0;
                          return (
                            <div
                              key={p.id}
                              className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5"
                            >
                              <div className="flex items-start gap-3 min-w-0 flex-1">
                                {p.imageUrl && (
                                  <img
                                    src={p.imageUrl}
                                    alt={p.name}
                                    className="h-11 w-11 rounded-xl object-cover border border-cyan-400/40 shrink-0 mt-0.5"
                                  />
                                )}
                                <div className="min-w-0 flex-1 space-y-1">
                                  <p className="text-sm font-bold text-white">
                                    {p.name}{' '}
                                    <span className="font-normal text-slate-400">({p.unit})</span>
                                  </p>
                                <p className="font-mono text-xs text-emerald-300 tabular-nums">
                                  ন্যায্য মূল্য: {formatCurrency(p.fairPrice)}
                                  {p.marketPrice ? ` · বাজার দর: ${formatCurrency(p.marketPrice)}` : ''}
                                  {' · '}
                                  <span className={p.isActive ? 'text-emerald-400' : 'text-slate-500'}>
                                    {p.isActive ? 'সক্রিয়' : 'নিষ্ক্রিয়'}
                                  </span>
                                </p>
                                {hasStock && (
                                  <div className="space-y-1 pt-0.5 max-w-sm">
                                    <div className="flex items-center justify-between text-[11px] text-cyan-200 font-mono">
                                      <span>
                                        মজুত: <strong className="text-white">{p.stockQuantity}</strong> / বরাদ্দ: {alloc} · বিতরণ: {dist}
                                      </span>
                                      <span>গ্রাহকপ্রতি: {p.unitPerBeneficiary || 1}</span>
                                    </div>
                                    <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                                      <div
                                        className={`h-full rounded-full ${
                                          (p.stockQuantity || 0) <= 5 ? 'bg-rose-500' : 'bg-emerald-400'
                                        }`}
                                        style={{ width: `${pct}%` }}
                                      />
                                    </div>
                                  </div>
                                )}
                                </div>
                              </div>

                              {isAdmin && (
                                <div className="flex flex-wrap items-center gap-2 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setStockIntakeTarget(p);
                                      setStockIntakeQty('');
                                      setStockIntakeNote('');
                                    }}
                                    className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-cyan-400/45 bg-cyan-500/15 px-2.5 py-1.5 text-xs font-semibold text-cyan-100 hover:bg-cyan-500/25 cursor-pointer"
                                  >
                                    <Warehouse className="h-3.5 w-3.5 text-cyan-300" />
                                    <span>+ স্টক যোগ</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleToggleProductActive(p)}
                                    className="min-h-[36px] rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/5 cursor-pointer"
                                  >
                                    {p.isActive ? 'বন্ধ রাখুন' : 'চালু করুন'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingProduct(p);
                                      setPName(p.name);
                                      setPUnit(p.unit);
                                      setPFairPrice(String(p.fairPrice));
                                      setPMarketPrice(p.marketPrice ? String(p.marketPrice) : '');
                                      setPStockQty(
                                        typeof p.stockQuantity === 'number' ? String(p.stockQuantity) : ''
                                      );
                                      setPUnitPerBen(
                                        typeof p.unitPerBeneficiary === 'number'
                                          ? String(p.unitPerBeneficiary)
                                          : '1'
                                      );
                                      setPImageUrl(p.imageUrl || '');
                                      setPNotifyPriceChange(true);
                                    }}
                                    className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-700 text-slate-300 hover:bg-white/5 cursor-pointer"
                                    aria-label="সম্পাদনা"
                                  >
                                    <Edit3 className="h-4 w-4" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteProduct(p.id)}
                                    className="flex h-9 w-9 items-center justify-center rounded-lg border border-red-500/40 text-red-400 hover:bg-red-500/15 cursor-pointer"
                                    aria-label="মুছে ফেলুন"
                                  >
                                    <Trash2 className="h-4 w-4" />
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Warehouse Stock Ledger */}
                  <div className="glass-card-3d rounded-2xl overflow-hidden">
                    <div className="border-b border-slate-800 px-5 py-3.5 flex items-center justify-between">
                      <h3 className="flex items-center gap-2 text-sm font-bold text-white">
                        <Warehouse className="h-4 w-4 text-cyan-300" />
                        <span>গুদাম স্টক ইনভেন্টরি লেজার (সর্বশেষ ১৫টি)</span>
                      </h3>
                      <span className="font-mono text-xs text-slate-400">{stockLogs.length} এন্ট্রি</span>
                    </div>
                    {stockLogs.length === 0 ? (
                      <p className="p-6 text-center text-xs text-slate-400">
                        এখনো কোনো স্টক গ্রহণ বা স্বয়ংক্রিয় বিয়োগের লগ রেকর্ড হয়নি।
                      </p>
                    ) : (
                      <div className="divide-y divide-slate-800/80 max-h-72 overflow-y-auto">
                        {stockLogs.slice(0, 15).map((log) => (
                          <div
                            key={log.id}
                            className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 text-xs"
                          >
                            <div className="min-w-0">
                              <p className="font-semibold text-white">
                                {log.productName}{' '}
                                <span
                                  className={
                                    log.type === 'stock_in' ? 'text-emerald-400' : 'text-amber-300'
                                  }
                                >
                                  ({log.type === 'stock_in' ? 'স্টক ইন' : 'বিতরণ বিয়োগ'})
                                </span>
                              </p>
                              <p className="text-[11px] text-slate-400">
                                {log.note || 'গুদাম আপডেট'} · {log.createdBy}
                              </p>
                            </div>
                            <div className="text-right font-mono tabular-nums">
                              <p
                                className={`font-bold ${
                                  log.quantity >= 0 ? 'text-emerald-400' : 'text-rose-300'
                                }`}
                              >
                                {log.quantity >= 0 ? `+${log.quantity}` : log.quantity}
                              </p>
                              <p className="text-[10px] text-slate-400">{formatTimestamp(log.createdAt)}</p>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
                </>
              )}
            </div>
          )}

          {/* ========================================================== */}
          {/* DISTRIBUTION SCHEDULES & LOCK/UNLOCK TAB                   */}
          {/* ========================================================== */}
          {activeTab === 'schedules' && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              {isAdmin && (
                <div className="lg:col-span-5">
                  <form
                    onSubmit={handleCreateSchedule}
                    className="glass-card-3d rounded-2xl p-5 space-y-4"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="text-base font-bold text-white">
                          {editingSchedule
                            ? 'বিতরণ সময়সূচি সম্পাদনা করুন'
                            : 'নতুন বিতরণ দিবস তৈরি করুন'}
                        </h3>
                        <p className="text-xs text-slate-300">
                          মাসিক নির্ধারিত সংখ্যা: মাসে {settings.monthlyFrequency} বার
                        </p>
                      </div>
                      {editingSchedule && (
                        <button
                          type="button"
                          onClick={resetScheduleForm}
                          className="text-xs text-slate-400 hover:text-white cursor-pointer"
                        >
                          বাতিল
                        </button>
                      )}
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-300">
                        বিতরণের শিরোনাম / দফা
                      </label>
                      <input
                        type="text"
                        required
                        value={sTitle}
                        onChange={(e) => setSTitle(e.target.value)}
                        placeholder="যেমন: ডিসেম্বর ১ম দফা বিতরণ"
                        className={`mt-1 ${darkInput}`}
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-300">তারিখ</label>
                        <input
                          type="date"
                          required
                          value={sDate}
                          onChange={(e) => setSDate(e.target.value)}
                          className={`mt-1 font-mono ${darkInput}`}
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-300">সময়সীমা</label>
                        <input
                          type="text"
                          required
                          value={sTime}
                          onChange={(e) => setSTime(e.target.value)}
                          className={`mt-1 ${darkInput}`}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-300">ওয়ার্ড</label>
                        <input
                          type="text"
                          required
                          value={sWard}
                          onChange={(e) => setSWard(e.target.value)}
                          placeholder="যেমন: ওয়ার্ড ০৪"
                          className={`mt-1 ${darkInput}`}
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-300">কেন্দ্র</label>
                        <input
                          type="text"
                          required
                          value={sCenter}
                          onChange={(e) => setSCenter(e.target.value)}
                          placeholder="যেমন: কমিউনিটি সেন্টার"
                          className={`mt-1 ${darkInput}`}
                        />
                      </div>
                    </div>

                    <div>
                      <p className="text-xs font-medium text-slate-300 mb-2">
                        এই দিবসের পণ্যসমূহ নির্বাচন করুন
                      </p>
                      {products.filter((p) => p.isActive).length === 0 ? (
                        <p className="text-xs text-amber-300">
                          আগে &ldquo;পণ্য ও মূল্য&rdquo; মেনু থেকে পণ্য যোগ করুন।
                        </p>
                      ) : (
                        <div className="max-h-60 overflow-y-auto rounded-xl border border-sky-400/25 bg-[#061028] divide-y divide-slate-800">
                          {products
                            .filter((p) => p.isActive || sSelectedProductIds.includes(p.id))
                            .map((p) => {
                              const checked = sSelectedProductIds.includes(p.id);
                              const ov = sItemOverrides[p.id];
                              return (
                                <div key={p.id} className="px-3 py-2.5 text-xs hover:bg-white/5 space-y-2">
                                  <label className="flex items-center justify-between gap-2 cursor-pointer">
                                    <span className="flex items-center gap-2">
                                      <input
                                        type="checkbox"
                                        checked={checked}
                                        onChange={() => toggleScheduleProduct(p.id)}
                                        className="h-4 w-4 rounded border-slate-600 bg-slate-800 text-emerald-500"
                                      />
                                      <span className="font-medium text-slate-200">
                                        {p.name} ({p.unit})
                                      </span>
                                    </span>
                                    <span className="font-mono text-emerald-300 tabular-nums">
                                      {formatCurrency(
                                        ov?.price !== undefined && ov.price !== ''
                                          ? Number(ov.price) || 0
                                          : p.fairPrice
                                      )}
                                    </span>
                                  </label>
                                  {checked && (
                                    <div className="grid grid-cols-2 gap-2 pl-6">
                                      <div>
                                        <span className="block text-[10px] text-slate-400">
                                          পরিমাণ (গুণিতক)
                                        </span>
                                        <input
                                          type="number"
                                          min={0.5}
                                          step="0.5"
                                          value={ov?.quantity ?? '1'}
                                          onChange={(e) => {
                                            const qtyVal = e.target.value;
                                            const n = Number(qtyVal);
                                            setSItemOverrides((prev) => ({
                                              ...prev,
                                              [p.id]: {
                                                ...prev[p.id],
                                                quantity: qtyVal,
                                                ...(n > 0 && !Number.isNaN(n)
                                                  ? { price: String(Math.round(p.fairPrice * n)) }
                                                  : {}),
                                              },
                                            }));
                                          }}
                                          className="mt-0.5 w-full rounded-lg border border-slate-700 bg-[#0A183D] px-2 py-1 font-mono text-[11px] text-white"
                                        />
                                      </div>
                                      <div>
                                        <span className="block text-[10px] text-slate-400">
                                          কাস্টম মূল্য (৳)
                                        </span>
                                        <input
                                          type="number"
                                          min={0}
                                          value={ov?.price ?? String(p.fairPrice)}
                                          onChange={(e) =>
                                            setSItemOverrides((prev) => ({
                                              ...prev,
                                              [p.id]: {
                                                ...prev[p.id],
                                                price: e.target.value,
                                              },
                                            }))
                                          }
                                          className="mt-0.5 w-full rounded-lg border border-slate-700 bg-[#0A183D] px-2 py-1 font-mono text-[11px] text-emerald-300"
                                        />
                                      </div>
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center justify-between rounded-xl border border-sky-400/25 bg-[#061028] px-4 py-3 text-sm">
                      <span className="font-medium text-slate-300">টোটাল প্যাকেজ মূল্য</span>
                      <span className="font-mono font-bold text-emerald-400 tabular-nums">
                        {formatCurrency(computedTotal)}
                      </span>
                    </div>

                    {editingSchedule && (
                      <label className="flex items-center gap-2 rounded-xl border border-cyan-400/35 bg-cyan-500/10 px-3 py-2 text-xs text-cyan-100 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={sNotifyScheduleChange}
                          onChange={(e) => setSNotifyScheduleChange(e.target.checked)}
                          className="h-4 w-4 rounded border-slate-600 bg-slate-800 text-cyan-500"
                        />
                        <span>সময়সূচি পরিবর্তনের নোটিফিকেশন সকল গ্রাহককে পাঠান</span>
                      </label>
                    )}

                    <button
                      type="submit"
                      disabled={sSaving}
                      className="btn-3d-emerald w-full min-h-[44px] rounded-xl px-4 py-2.5 text-sm font-semibold text-white cursor-pointer"
                    >
                      {sSaving
                        ? 'সংরক্ষণ হচ্ছে...'
                        : editingSchedule
                          ? 'সময়সূচি আপডেট করুন'
                          : 'সময়সূচি তৈরি করুন'}
                    </button>
                  </form>
                </div>
              )}

              <div className={isAdmin ? 'lg:col-span-7 space-y-4' : 'lg:col-span-12 space-y-4'}>
                <div className="glass-card-3d rounded-2xl p-4 text-xs text-slate-200">
                  <strong className="text-white">দিন লক / আনলক সুরক্ষা:</strong> যে দিনটিতে পণ্য বিতরণ চলবে শুধুমাত্র সেই দিনটি <strong>আনলক</strong> রাখুন এবং বাকি দিনগুলো <strong>লক</strong> রাখুন। এতে কোনো গ্রাহকের কার্ড দ্বিতীয়বার স্ক্যান করা হলে ভুলক্রমে অন্য কোনো দিনে কনফার্ম হয়ে যাওয়ার ঝুঁকি থাকবে না।
                </div>

                {schedules.length === 0 ? (
                  <div className="glass-card-3d rounded-2xl p-8 text-center text-sm text-slate-400">
                    এখনো কোনো বিতরণ দিবস তৈরি করা হয়নি।
                  </div>
                ) : (
                  schedules.map((sch) => {
                    const deliveredCount = distributions.filter(
                      (d) => d.scheduleId === sch.id
                    ).length;

                    return (
                      <div
                        key={sch.id}
                        className="glass-card-3d rounded-2xl p-5 space-y-4"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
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
                              {sch.reservedStock && sch.reservedStock.length > 0 && !sch.reservationReleased && sch.status !== 'cancelled' && (
                                <span className="rounded-md border border-violet-400/45 bg-violet-500/20 px-2 py-0.5 text-[10px] font-bold text-violet-200">
                                  স্টক রিজার্ভকৃত{sch.expectedBeneficiaries ? ` (${sch.expectedBeneficiaries} জন)` : ''}
                                </span>
                              )}
                            </div>
                            <p className="mt-0.5 text-xs text-sky-200/80">
                              {sch.distributionDate} · {sch.dayName} · {sch.timeRange}
                            </p>
                            <p className="mt-1 flex items-center gap-1.5 text-xs text-slate-300">
                              <MapPin className="h-3.5 w-3.5 text-sky-400 shrink-0" />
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
                                {sch.cancellationReason && (
                                  <p>বাতিলের কারণ: {sch.cancellationReason}</p>
                                )}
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
                              বিতরণ সম্পন্ন: {deliveredCount} জন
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
                                <span className="font-mono tabular-nums">
                                  {formatCurrency(i.price)}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-3">
                          <button
                            type="button"
                            disabled={sch.status === 'cancelled'}
                            onClick={() => handleToggleScheduleLock(sch)}
                            className={`inline-flex min-h-[40px] items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                              sch.isLocked
                                ? 'border border-amber-400/45 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30'
                                : 'border border-emerald-400/45 bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30'
                            }`}
                          >
                            {sch.isLocked ? (
                              <>
                                <Lock className="h-4 w-4" />
                                <span>লক করা আছে (আনলক করুন)</span>
                              </>
                            ) : (
                              <>
                                <Unlock className="h-4 w-4" />
                                <span>আনলক আছে (লক করুন)</span>
                              </>
                            )}
                          </button>

                          <div className="flex flex-wrap items-center gap-2">
                            {isAdmin && sch.status !== 'cancelled' && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => startEditSchedule(sch)}
                                  className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-cyan-400/40 bg-cyan-500/15 px-3 py-2 text-xs font-semibold text-cyan-100 hover:bg-cyan-500/25 cursor-pointer"
                                >
                                  <Edit3 className="h-3.5 w-3.5" />
                                  <span>এডিট</span>
                                </button>
                                {sch.status !== 'completed' && (
                                  <button
                                    type="button"
                                    onClick={() => handleMarkScheduleCompleted(sch)}
                                    className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-emerald-400/40 bg-emerald-500/15 px-3 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 cursor-pointer"
                                  >
                                    <CheckCircle2 className="h-3.5 w-3.5" />
                                    <span>সম্পন্ন</span>
                                  </button>
                                )}
                                {sch.status !== 'completed' &&
                                  !(sch.reservedStock && sch.reservedStock.length > 0 && !sch.reservationReleased) && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setReserveTarget(sch);
                                        setReserveCount(
                                          String(
                                            Math.max(
                                              1,
                                              sch.expectedBeneficiaries || approvedCount || 50
                                            )
                                          )
                                        );
                                        setReserveError(null);
                                      }}
                                      className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-violet-400/40 bg-violet-500/15 px-3 py-2 text-xs font-semibold text-violet-200 hover:bg-violet-500/25 cursor-pointer"
                                    >
                                      <BoxesIcon className="h-3.5 w-3.5" />
                                      <span>স্টক রিজার্ভ</span>
                                    </button>
                                  )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setCancelScheduleTarget(sch);
                                    setCancelScheduleCategory('administrative');
                                    setCancelScheduleReason('');
                                    setCancelScheduleDetails('');
                                    setCancelAutoReleaseStock(true);
                                  }}
                                  className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-rose-400/40 bg-rose-500/15 px-3 py-2 text-xs font-semibold text-rose-200 hover:bg-rose-500/25 cursor-pointer"
                                >
                                  <Ban className="h-3.5 w-3.5" />
                                  <span>বাতিল</span>
                                </button>
                              </>
                            )}
                            {isAdmin && sch.status === 'cancelled' && (
                              <button
                                type="button"
                                onClick={() => openRescheduleModal(sch)}
                                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-cyan-400/45 bg-cyan-500/15 px-3 py-2 text-xs font-semibold text-cyan-100 hover:bg-cyan-500/25 cursor-pointer"
                              >
                                <CalendarPlusIcon className="h-3.5 w-3.5" />
                                <span>{sch.rescheduledDate ? 'পুনরায় রিসিডিউল' : 'রিসিডিউল'}</span>
                              </button>
                            )}
                            {sch.status !== 'cancelled' && (
                              <button
                                type="button"
                                onClick={() => handleBroadcastScheduleNotification(sch)}
                                className="btn-3d-blue inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold text-white cursor-pointer"
                              >
                                <BellRing className="h-3.5 w-3.5" />
                                <span>
                                  {sch.notificationSent
                                    ? 'পুনরায় নোটিফিকেশন পাঠান'
                                    : 'নোটিফিকেশন পাঠান'}
                                </span>
                              </button>
                            )}
                            {isAdmin && sch.status !== 'cancelled' && (
                              <button
                                type="button"
                                onClick={() => handleDeleteSchedule(sch.id)}
                                className="flex h-10 w-10 items-center justify-center rounded-xl border border-red-500/40 text-red-400 hover:bg-red-500/15 cursor-pointer"
                                aria-label="সময়সূচি মুছুন"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}

                <CancellationHistoryPanel
                  schedules={schedules}
                  distributions={distributions}
                  actorRole={isAdmin ? 'admin' : 'sub_admin'}
                  releasingId={releasingScheduleId}
                  onReschedule={isAdmin ? openRescheduleModal : undefined}
                  onReleaseReservation={isAdmin ? handleManualReleaseReservation : undefined}
                />
              </div>
            </div>
          )}

          {/* ========================================================== */}
          {/* NOTIFICATIONS TAB                                          */}
          {/* ========================================================== */}
          {activeTab === 'notifications' && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <div className="lg:col-span-5 space-y-4">
                <form
                  onSubmit={handleSendCustomNotification}
                  className="glass-card-3d rounded-2xl p-5 space-y-4"
                >
                  <h3 className="text-base font-bold text-white">
                    নোটিফিকেশন ও বিজ্ঞপ্তি পাঠান
                  </h3>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-slate-300">
                        নোটিফিকেশনের ধরন
                      </label>
                      <select
                        value={customNotifType}
                        onChange={(e) => setCustomNotifType(e.target.value as NotificationType)}
                        className={`mt-1 ${darkInput}`}
                      >
                        <option value="distribution_announcement">সাধারণ / বিতরণ ঘোষণা</option>
                        <option value="price_update">পণ্যের মূল্য পরিবর্তন</option>
                        <option value="schedule_change">সময়সূচি পরিবর্তন</option>
                        <option value="distribution_cancelled">বিতরণ বাতিল বিজ্ঞপ্তি</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-300">প্রাপক</label>
                      <select
                        value={customNotifAudience}
                        onChange={(e) =>
                          setCustomNotifAudience(e.target.value as 'all' | 'ward' | 'selected')
                        }
                        className={`mt-1 ${darkInput}`}
                      >
                        <option value="all">সকল গ্রাহক</option>
                        <option value="ward">নির্ধারিত এলাকা / ওয়ার্ড</option>
                        <option value="selected">নির্বাচিত গ্রাহকগণ</option>
                      </select>
                    </div>
                  </div>
                  {customNotifAudience === 'ward' && (
                    <div>
                      <label className="block text-xs font-medium text-cyan-200">
                        এলাকা / ওয়ার্ড নির্বাচন করুন
                      </label>
                      <select
                        required
                        value={customNotifWard}
                        onChange={(e) => setCustomNotifWard(e.target.value)}
                        className={`mt-1 ${darkInput}`}
                      >
                        <option value="">-- ওয়ার্ড বাছুন --</option>
                        {wardStats.map(([w, count]) => (
                          <option key={w} value={w}>
                            {w} ({count} জন)
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  {customNotifAudience === 'selected' && (
                    <div className="space-y-2 rounded-xl border border-cyan-400/25 bg-[#061028] p-3">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-cyan-200">
                          গ্রাহক নির্বাচন ({customNotifSelectedEmails.length} জন)
                        </span>
                        {customNotifSelectedEmails.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setCustomNotifSelectedEmails([])}
                            className="text-[11px] text-rose-300 hover:underline cursor-pointer"
                          >
                            সব বাদ দিন
                          </button>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <div className="relative flex-1">
                          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-cyan-300" />
                          <input
                            type="text"
                            value={customNotifUserSearch}
                            onChange={(e) => setCustomNotifUserSearch(e.target.value)}
                            placeholder="কার্ড/আইডি, নাম, NID, ফোন বা ওয়ার্ড লিখুন..."
                            className="w-full rounded-lg border border-slate-700 bg-[#0A183D] pl-8 pr-7 py-1.5 text-xs text-white placeholder:text-slate-400 focus:border-cyan-400 focus:outline-none"
                          />
                          {customNotifUserSearch && (
                            <button
                              type="button"
                              onClick={() => setCustomNotifUserSearch('')}
                              aria-label="মুছুন"
                              className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => setCustomNotifUserSearch((prev) => prev.trim())}
                          className="inline-flex h-[30px] shrink-0 items-center gap-1 rounded-lg border border-cyan-400/45 bg-cyan-500/20 px-2.5 text-[11px] font-semibold text-cyan-100 hover:bg-cyan-500/30 cursor-pointer"
                        >
                          <Search className="h-3 w-3" />
                          <span>সার্চ</span>
                        </button>
                      </div>
                      <div className="max-h-36 overflow-y-auto divide-y divide-slate-800">
                        {matchAndRankBeneficiaries(
                          beneficiaries.filter((b) => Boolean(b.ownerEmail)),
                          customNotifUserSearch
                        )
                          .slice(0, 50)
                          .map((b) => {
                            const checked = customNotifSelectedEmails.includes(b.ownerEmail);
                            return (
                              <label
                                key={b.nidNumber}
                                className="flex items-center gap-2 py-1.5 text-[11px] text-slate-200 cursor-pointer hover:bg-white/5 px-1"
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() =>
                                    setCustomNotifSelectedEmails((prev) =>
                                      prev.includes(b.ownerEmail)
                                        ? prev.filter((em) => em !== b.ownerEmail)
                                        : [...prev, b.ownerEmail]
                                    )
                                  }
                                  className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-800 text-cyan-500"
                                />
                                <span className="truncate font-medium">{b.name}</span>
                                <span className="ml-auto font-mono text-[10px] text-slate-400 shrink-0">
                                  {b.ward || b.nidNumber}
                                </span>
                              </label>
                            );
                          })}
                      </div>
                    </div>
                  )}
                  <div>
                    <label className="block text-xs font-medium text-slate-300">শিরোনাম</label>
                    <input
                      type="text"
                      required
                      value={customNotifTitle}
                      onChange={(e) => setCustomNotifTitle(e.target.value)}
                      placeholder="যেমন: জরুরি সময়সূচি পরিবর্তন"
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
                      className="mt-1 w-full rounded-xl border border-sky-400/25 bg-[#061028]/90 p-3 text-sm text-white placeholder:text-slate-400 focus:border-sky-400 focus:outline-none"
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
                    className="btn-3d-emerald inline-flex w-full min-h-[44px] items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-white cursor-pointer"
                  >
                    <Send className="h-4 w-4" />
                    <span>{customNotifSaving ? 'পাঠানো হচ্ছে...' : 'নোটিফিকেশন পাঠান'}</span>
                  </button>
                </form>

                {/* Recent SMS Gateway Logs */}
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
                    <div className="divide-y divide-slate-800 max-h-56 overflow-y-auto">
                      {smsLogs.slice(0, 10).map((s) => (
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
                    <h3 className="text-base font-bold text-white">প্রেরিত নোটিফিকেশন ইতিহাস</h3>
                    <span className="rounded-lg border border-sky-400/25 bg-[#0A183D] px-2 py-0.5 font-mono text-[11px] text-cyan-300">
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
                    <div
                      key={n.id}
                      className="glass-card-3d rounded-2xl p-4 space-y-1.5"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-[11px] font-semibold text-emerald-400">
                            {n.targetScope === 'all'
                              ? n.targetWard
                                ? `এলাকা: ${n.targetWard}`
                                : 'সকল গ্রাহক'
                              : `ব্যক্তিগত (${n.targetEmail})${n.targetWard ? ` · ${n.targetWard}` : ''}`}
                            {n.type === 'price_update'
                              ? ' · মূল্য পরিবর্তন'
                              : n.type === 'schedule_change'
                                ? ' · সময়সূচি পরিবর্তন'
                                : n.type === 'distribution_cancelled'
                                  ? ' · বিতরণ বাতিল'
                                  : n.type === 'correction_requested'
                                    ? ' · সংশোধন অনুরোধ'
                                    : n.type === 'account_status'
                                      ? ' · অ্যাকাউন্ট স্ট্যাটাস'
                                      : ''}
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
          {/* REPORTS & ANALYTICS TAB                                    */}
          {/* ========================================================== */}
          {activeTab === 'reports' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold text-white">মাসিক ও ওয়ার্ডভিত্তিক অডিট রিপোর্ট</h2>
                  <p className="text-xs text-slate-300">
                    ওয়ার্ড ডিলার কোটা, মজুত ও মাসিক এক্সেল (CSV) / পিডিএফ (PDF) অডিট রিপোর্ট
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={reportMonth}
                    onChange={(e) => setReportMonth(e.target.value)}
                    className="h-10 rounded-xl border border-sky-400/30 bg-[#08163A] px-3 text-xs text-white"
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
                    className="h-10 rounded-xl border border-sky-400/30 bg-[#08163A] px-3 text-xs text-white"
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

              {/* Printable Audit Report Scope */}
              <div id="printable-monthly-report" className="space-y-5">
                <div className="hidden print:block border-b border-slate-300 pb-3 text-slate-900">
                  <h1 className="text-xl font-bold">{settings.brandName}</h1>
                  <p className="text-sm">{settings.brandSubtitle}</p>
                  <p className="text-xs mt-1">
                    মাসিক অডিট রিপোর্ট · মাস: {reportMonth === 'all' ? 'সকল' : reportMonth}
                    {reportWard ? ` · ওয়ার্ড: ${reportWard}` : ''} · প্রিন্ট তারিখ:{' '}
                    {new Date().toISOString().slice(0, 10)}
                  </p>
                </div>

                {/* Ward & Dealer Quota Summary Table */}
                <div className="glass-card-3d rounded-2xl p-4 space-y-3 print:border print:border-slate-300 print:bg-white print:text-slate-900">
                  <h3 className="text-sm font-bold text-white print:text-slate-900">
                    ওয়ার্ড ভিত্তিক ডিলার কোটা ও বিতরণ সারাংশ
                  </h3>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-700/70 text-cyan-200 print:text-slate-700">
                          <th className="py-2 pr-3">ওয়ার্ড</th>
                          <th className="py-2 pr-3">ডিলার / সাব-অ্যাডমিন</th>
                          <th className="py-2 pr-3">নিবন্ধিত / কোটা</th>
                          <th className="py-2 pr-3">মাসিক বিতরণ</th>
                          <th className="py-2 text-right">মোট বিক্রয় মূল্য</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/70 print:divide-slate-200">
                        {wardMonthlyAuditRows.map((row) => (
                          <tr key={row.ward}>
                            <td className="py-2 pr-3 font-semibold text-white print:text-slate-900">
                              {row.ward}
                            </td>
                            <td className="py-2 pr-3 text-slate-300 print:text-slate-700">
                              {row.dealerLabel}
                            </td>
                            <td className="py-2 pr-3 font-mono tabular-nums text-sky-200 print:text-slate-800">
                              {row.registeredCount} {row.quota > 0 ? `/ ${row.quota}` : ''}
                            </td>
                            <td className="py-2 pr-3 font-mono tabular-nums text-emerald-300 print:text-emerald-700">
                              {row.deliveryCount} জন
                            </td>
                            <td className="py-2 text-right font-mono tabular-nums font-bold text-emerald-400 print:text-slate-900">
                              {formatCurrency(row.totalSales)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Product Stock Audit Snapshot */}
                {products.some((p) => typeof p.stockQuantity === 'number') && (
                  <div className="glass-card-3d rounded-2xl p-4 space-y-2 print:border print:border-slate-300 print:bg-white print:text-slate-900">
                    <h3 className="text-sm font-bold text-white print:text-slate-900">
                      গুদাম স্টক অডিট সারাংশ
                    </h3>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 text-xs">
                      {products
                        .filter((p) => typeof p.stockQuantity === 'number')
                        .map((p) => (
                          <div
                            key={p.id}
                            className="rounded-xl border border-slate-700/60 bg-[#071538] p-2.5 print:border-slate-300 print:bg-slate-50"
                          >
                            <p className="font-bold text-white print:text-slate-900">
                              {p.name} ({p.unit})
                            </p>
                            <p className="font-mono text-[11px] text-cyan-200 print:text-slate-700">
                              বরাদ্দ: {p.allocatedQuantity || 0} · বিতরণ: {p.distributedQuantity || 0} · অবশিষ্ট: {p.stockQuantity || 0}
                            </p>
                          </div>
                        ))}
                    </div>
                  </div>
                )}

                {/* Distribution Audit Records */}
                <div className="glass-card-3d overflow-hidden rounded-2xl divide-y divide-slate-800/80 print:border print:border-slate-300 print:bg-white print:text-slate-900 print:divide-slate-200">
                  {filteredReportDistributions.length === 0 ? (
                    <div className="p-8 text-center text-sm text-slate-400">
                      নির্বাচিত ফিল্টারে কোনো বিতরণ রেকর্ড পাওয়া যায়নি।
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
                          <p className="font-mono text-sky-200/75 tabular-nums print:text-slate-600">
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

              {/* Feature 06: Official 16-Report PDF & Excel (.xlsx) Export Center */}
              <ReportExportCenterPanel
                actorRole={isAdmin ? 'admin' : 'sub_admin'}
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
                subAdmins={subAdmins}
                auditLogs={auditLogs}
                onNotify={showSuccess}
              />

              {/* Extended Admin Reports (1.9): Users CSV, Daily, QR Attendance, Products, Sub-Admin Activity */}
              <AdminExtraReportsPanel
                beneficiaries={beneficiaries}
                distributions={distributions}
                schedules={schedules}
                products={products}
                subAdmins={subAdmins}
                auditLogs={auditLogs}
              />
            </div>
          )}

          {/* ========================================================== */}
          {/* FINANCIAL & PROFIT MANAGEMENT PANEL                        */}
          {/* ========================================================== */}
          {activeTab === 'financials' && isAdmin && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold text-white">ইনভেস্ট, প্রফিট, অতিরিক্ত খরচ ও নিট প্রফিট</h2>
                  <p className="text-xs text-slate-300">
                    ন্যায্যমূল্য বিতরণ কেন্দ্রের আর্থিক হিসাব, পণ্য ক্রয় ইনভেস্টমেন্ট, অপারেশনাল খরচ ও লাভ-ক্ষতির স্বচ্ছ খতিয়ান
                  </p>
                </div>
              </div>

              {/* KPI Financial Cards (Vibrant 3D, Balanced Grid & Clear State) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3">
                <div className="kpi-3d-blue rounded-2xl p-3.5 flex flex-col justify-between transition-transform hover:-translate-y-0.5">
                  <div>
                    <div className="flex items-center justify-between gap-1">
                      <p className="text-xs text-sky-100 font-medium">মোট ইনভেস্টমেন্ট</p>
                      <span className="rounded-md bg-sky-400/25 px-1.5 py-0.5 text-[9px] font-semibold text-sky-200">মূলধন</span>
                    </div>
                    <p className="font-mono text-xl font-bold text-white mt-1.5 tabular-nums">
                      {formatCurrency(productEstimatedInvestment)}
                    </p>
                  </div>
                  <p className="text-[10px] text-cyan-200 mt-2">পণ্য সংগ্রহ ও ক্রয় মূলধন</p>
                </div>

                <div className="kpi-3d-emerald rounded-2xl p-3.5 flex flex-col justify-between transition-transform hover:-translate-y-0.5">
                  <div>
                    <div className="flex items-center justify-between gap-1">
                      <p className="text-xs text-emerald-100 font-medium">মোট রেভিনিউ (বিক্রয়)</p>
                      <span className="rounded-md bg-emerald-400/25 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-200">বিক্রয়</span>
                    </div>
                    <p className="font-mono text-xl font-bold text-white mt-1.5 tabular-nums">
                      {formatCurrency(totalRevenue)}
                    </p>
                  </div>
                  <p className="text-[10px] text-emerald-200 mt-2">বিতরণ থেকে সংগৃহীত মূল্য</p>
                </div>

                <div className="kpi-3d-amber rounded-2xl p-3.5 flex flex-col justify-between transition-transform hover:-translate-y-0.5">
                  <div>
                    <div className="flex items-center justify-between gap-1">
                      <p className="text-xs text-amber-100 font-medium">গ্রস প্রফিট</p>
                      <span className="rounded-md bg-amber-400/25 px-1.5 py-0.5 text-[9px] font-semibold text-amber-200">
                        {totalRevenue > 0 ? 'অর্জিত লাভ' : 'অপেক্ষমাণ'}
                      </span>
                    </div>
                    <p className="font-mono text-xl font-bold text-white mt-1.5 tabular-nums">
                      {grossProfit > 0 ? `+${formatCurrency(grossProfit)}` : formatCurrency(grossProfit)}
                    </p>
                  </div>
                  <div className="mt-2 text-[10px] space-y-0.5">
                    <p className="text-amber-200/90 leading-tight">
                      {totalRevenue === 0
                        ? 'বিতরণ শুরু হলে বিক্রিত পণ্যের লাভ যুক্ত হবে'
                        : 'বিক্রিত পণ্যের নিট গ্রস লাভ'}
                    </p>
                    {expectedGrossProfit > 0 && (
                      <p className="text-amber-300 font-semibold">
                        প্রত্যাশিত পূর্ণ লাভ: +{formatCurrency(expectedGrossProfit)}
                      </p>
                    )}
                  </div>
                </div>

                <div className="kpi-3d-rose rounded-2xl p-3.5 flex flex-col justify-between transition-transform hover:-translate-y-0.5">
                  <div>
                    <div className="flex items-center justify-between gap-1">
                      <p className="text-xs text-rose-100 font-medium">অতিরিক্ত খরচ</p>
                      <span className="rounded-md bg-rose-400/25 px-1.5 py-0.5 text-[9px] font-semibold text-rose-200">ব্যয়</span>
                    </div>
                    <p className="font-mono text-xl font-bold text-white mt-1.5 tabular-nums">
                      {formatCurrency(additionalExpensesTotal)}
                    </p>
                  </div>
                  <p className="text-[10px] text-rose-200 mt-2">পরিবহন, বেতন ও অন্যান্য অপারেশনাল</p>
                </div>

                <div className="kpi-3d-violet rounded-2xl p-3.5 sm:col-span-2 xl:col-span-1 flex flex-col justify-between transition-transform hover:-translate-y-0.5">
                  <div>
                    <div className="flex items-center justify-between gap-1">
                      <p className="text-xs text-violet-100 font-medium">নিট প্রফিট (নিট লাভ)</p>
                      <span className="rounded-md bg-violet-400/25 px-1.5 py-0.5 text-[9px] font-semibold text-violet-200">
                        {totalRevenue > 0 ? 'প্রকৃত লাভ' : 'অপেক্ষমাণ'}
                      </span>
                    </div>
                    <p className="font-mono text-xl font-bold text-white mt-1.5 tabular-nums">
                      {netProfit > 0 ? `+${formatCurrency(netProfit)}` : formatCurrency(netProfit)}
                    </p>
                  </div>
                  <div className="mt-2 text-[10px] space-y-0.5">
                    <p className="text-violet-200/90 leading-tight">
                      {totalRevenue === 0
                        ? additionalExpensesTotal > 0
                          ? `বিতরণ অপেক্ষায় · অতিরিক্ত খরচ ${formatCurrency(additionalExpensesTotal)} সমন্বিত হবে`
                          : 'বিতরণ শুরু হলে বিক্রয় থেকে নিট লাভ হিসাব হবে'
                        : 'গ্রস প্রফিট বিয়োগ অতিরিক্ত খরচ'}
                    </p>
                    {expectedNetProfit > 0 && (
                      <p className="text-violet-300 font-semibold">
                        প্রত্যাশিত নিট লাভ: +{formatCurrency(expectedNetProfit)}
                      </p>
                    )}
                  </div>
                </div>
              </div>

              {/* Capital Recovery & Warehouse Asset Health Bar */}
              <div className="glass-card-3d rounded-2xl p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-3 pb-2.5 border-b border-sky-400/20">
                  <div className="flex items-center gap-2">
                    <span className="orb-3d-blue flex h-7 w-7 items-center justify-center rounded-lg text-white">
                      <TrendingUp className="h-4 w-4" />
                    </span>
                    <div>
                      <h3 className="text-xs font-bold text-white">মূলধন ও পণ্য মজুদ স্থিতি (Capital & Stock Health)</h3>
                      <p className="text-[10px] text-slate-300">ইনভেস্টমেন্ট নিরাপদ পণ্য হিসেবে গুদামে সংরক্ষিত রয়েছে</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-4 text-xs font-mono">
                    <div className="text-right">
                      <p className="text-[10px] text-slate-400">গুদামে অবশিষ্ট পণ্য মূল্য</p>
                      <p className="font-bold text-cyan-200 tabular-nums">{formatCurrency(currentStockRetailValue || productEstimatedInvestment)}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-[10px] text-slate-400">মূলধন রিকভারি</p>
                      <p className="font-bold text-emerald-300 tabular-nums">{capitalRecoveryPercent}%</p>
                    </div>
                  </div>
                </div>
                <div className="pt-2.5">
                  <div className="flex items-center justify-between text-[10px] text-slate-300 pb-1">
                    <span>রিকভারি অগ্রগতি (বিক্রয় রেভিনিউ / মোট ইনভেস্টমেন্ট)</span>
                    <span className="font-mono text-emerald-300 tabular-nums">{formatCurrency(totalRevenue)} / {formatCurrency(productEstimatedInvestment)}</span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-[#08173E] overflow-hidden border border-sky-400/25">
                    <div
                      className="h-full bg-gradient-to-r from-cyan-400 via-emerald-400 to-teal-300 transition-all duration-500 rounded-full"
                      style={{ width: `${Math.max(2, capitalRecoveryPercent)}%` }}
                    />
                  </div>
                </div>
              </div>

              {isAdmin && (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                  {/* Add Expense / Investment Form */}
                  <form onSubmit={handleCreateExpense} className="glass-card-3d rounded-2xl p-5 space-y-4 lg:col-span-5">
                    <h3 className="text-sm font-bold text-white flex items-center gap-2">
                      <Plus className="h-4 w-4 text-emerald-400" />
                      <span>নতুন খরচ বা ইনভেস্টমেন্ট এন্ট্রি</span>
                    </h3>

                    <div className="space-y-3 text-xs">
                      <div>
                        <label className="block text-slate-300 font-medium mb-1">বিবরণ / শিরোনাম *</label>
                        <input
                          type="text"
                          required
                          value={expTitle}
                          onChange={(e) => setExpTitle(e.target.value)}
                          placeholder="যেমন: পরিবহন ভাড়া / স্টাফ বেতন / নতুন চাল ক্রয়"
                          className="w-full h-10 rounded-xl border border-sky-400/30 bg-[#08163A] px-3 text-white placeholder:text-slate-500"
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-slate-300 font-medium mb-1">টাকার পরিমাণ (টাকা) *</label>
                          <input
                            type="number"
                            required
                            min="0"
                            step="any"
                            value={expAmount}
                            onChange={(e) => setExpAmount(e.target.value)}
                            placeholder="যেমন: 5000"
                            className="w-full h-10 rounded-xl border border-sky-400/30 bg-[#08163A] px-3 font-mono text-white"
                          />
                        </div>
                        <div>
                          <label className="block text-slate-300 font-medium mb-1">খাত / ক্যাটাগরি</label>
                          <select
                            value={expCategory}
                            onChange={(e) => setExpCategory(e.target.value as any)}
                            className="w-full h-10 rounded-xl border border-sky-400/30 bg-[#08163A] px-3 text-white"
                          >
                            <option value="procurement">পণ্য ক্রয় / ইনভেস্ট</option>
                            <option value="transport">পরিবহন ও যাতায়াত</option>
                            <option value="salary">স্টাফ বেতন ও সম্মানী</option>
                            <option value="utility">বিদ্যুৎ ও ইউটিলিটি</option>
                            <option value="other">অন্যান্য অপারেশনাল</option>
                          </select>
                        </div>
                      </div>

                      <div>
                        <label className="block text-slate-300 font-medium mb-1">তারিখ</label>
                        <input
                          type="date"
                          value={expDate}
                          onChange={(e) => setExpDate(e.target.value)}
                          className="w-full h-10 rounded-xl border border-sky-400/30 bg-[#08163A] px-3 text-white font-mono"
                        />
                      </div>

                      <div>
                        <label className="block text-slate-300 font-medium mb-1">নোট / মন্তব্য (ঐচ্ছিক)</label>
                        <input
                          type="text"
                          value={expNote}
                          onChange={(e) => setExpNote(e.target.value)}
                          placeholder="প্রয়োজনীয় তথ্য বা ভাউচার নম্বর..."
                          className="w-full h-10 rounded-xl border border-sky-400/30 bg-[#08163A] px-3 text-white"
                        />
                      </div>

                      <button
                        type="submit"
                        disabled={expSaving}
                        className="btn-3d-emerald w-full min-h-[42px] rounded-xl py-2.5 font-semibold text-white disabled:opacity-50 cursor-pointer"
                      >
                        {expSaving ? 'সংরক্ষণ হচ্ছে...' : 'খরচ বা ইনভেস্ট সংরক্ষণ করুন'}
                      </button>
                    </div>
                  </form>

                  {/* Expense History Table */}
                  <div className="glass-card-3d rounded-2xl p-5 space-y-3 lg:col-span-7 flex flex-col">
                    <h3 className="text-sm font-bold text-white">সকল খরচ ও ইনভেস্টমেন্ট তালিকা</h3>
                    <div className="flex-1 overflow-x-auto max-h-[380px] overflow-y-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-700/70 text-cyan-200">
                            <th className="py-2 pr-3">তারিখ ও বিবরণ</th>
                            <th className="py-2 pr-3">খাত</th>
                            <th className="py-2 pr-3">পরিমাণ</th>
                            <th className="py-2 text-right">অ্যাকশন</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/70">
                          {expenses.length === 0 ? (
                            <tr>
                              <td colSpan={4} className="py-6 text-center text-slate-400">
                                কোনো খরচ বা ইনভেস্টমেন্ট রেকর্ড নেই।
                              </td>
                            </tr>
                          ) : (
                            expenses.map((exp) => (
                              <tr key={exp.id}>
                                <td className="py-2.5 pr-3">
                                  <p className="font-semibold text-white">{exp.title}</p>
                                  <p className="text-[10px] text-slate-400 font-mono">{exp.expenseDate} {exp.note ? `· ${exp.note}` : ''}</p>
                                </td>
                                <td className="py-2.5 pr-3">
                                  <span className="rounded-md border border-cyan-400/30 bg-cyan-500/10 px-2 py-0.5 text-[10px] text-cyan-200">
                                    {exp.category === 'procurement' ? 'পণ্য ক্রয়' : exp.category === 'transport' ? 'পরিবহন' : exp.category === 'salary' ? 'বেতন' : exp.category === 'utility' ? 'ইউটিলিটি' : 'অন্যান্য'}
                                  </span>
                                </td>
                                <td className="py-2.5 pr-3 font-mono font-bold text-rose-300 tabular-nums">
                                  {formatCurrency(exp.amount)}
                                </td>
                                <td className="py-2.5 text-right">
                                  <button
                                    type="button"
                                    disabled={deletingExpId === exp.id}
                                    onClick={() => handleDeleteExpense(exp.id)}
                                    className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-rose-400/30 bg-rose-500/10 text-rose-300 hover:bg-rose-500/25 disabled:opacity-50 cursor-pointer"
                                    title="মুছে ফেলুন"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ========================================================== */}
          {/* ADMIN SETTINGS, SUB-ADMINS & GUIDELINES TAB                */}
          {/* ========================================================== */}
          {activeTab === 'settings' && isAdmin && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <div className="space-y-6 lg:col-span-6">
                {/* Admin Profile Card */}
                <div className="glass-card-3d rounded-2xl p-5 border border-cyan-400/30 space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3.5 min-w-0">
                      {adminProfile?.photoUrl ? (
                        <img
                          src={adminProfile.photoUrl}
                          alt={adminDisplayName}
                          className="h-14 w-14 rounded-full object-cover border-2 border-cyan-400/60 shadow-lg shrink-0"
                        />
                      ) : (
                        <div className="orb-3d-blue flex h-14 w-14 items-center justify-center rounded-full text-base font-bold text-white shrink-0">
                          {adminInitials}
                        </div>
                      )}
                      <div className="min-w-0">
                        <h3 className="text-base font-bold text-white truncate">
                          {adminDisplayName}
                        </h3>
                        <p className="text-xs text-cyan-300 font-medium truncate">
                          {adminDesignation}
                        </p>
                        <p className="text-[11px] text-slate-300 font-mono truncate">
                          {staffEmail}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowAdminProfileModal(true)}
                      className="btn-3d-cyan inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold text-white shrink-0 cursor-pointer"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      <span>প্রোফাইল এডিট</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                    <div className="rounded-xl border border-slate-700/70 bg-[#061435]/90 px-3 py-2">
                      <p className="text-[10px] text-slate-400">পূর্ণ নাম / রিয়েল NID নাম</p>
                      <p className="font-semibold text-white truncate">{adminDisplayName}</p>
                    </div>
                    <div className="rounded-xl border border-slate-700/70 bg-[#061435]/90 px-3 py-2">
                      <p className="text-[10px] text-slate-400">পদবি / পরিচয়</p>
                      <p className="font-semibold text-cyan-200 truncate">{adminDesignation}</p>
                    </div>
                    <div className="rounded-xl border border-slate-700/70 bg-[#061435]/90 px-3 py-2">
                      <p className="text-[10px] text-slate-400">NID নম্বর</p>
                      <p className="font-mono font-semibold text-white">
                        {adminProfile?.nidNumber || 'নির্ধারিত নয়'}
                      </p>
                    </div>
                    <div className="rounded-xl border border-slate-700/70 bg-[#061435]/90 px-3 py-2">
                      <p className="text-[10px] text-slate-400">মোবাইল নম্বর (লগইন পাসওয়ার্ড)</p>
                      <p className="font-mono font-semibold text-emerald-300">
                        {adminProfile?.phone || 'নির্ধারিত নয়'}
                      </p>
                    </div>
                    {adminProfile?.altPhone && (
                      <div className="rounded-xl border border-slate-700/70 bg-[#061435]/90 px-3 py-2">
                        <p className="text-[10px] text-slate-400">বিকল্প মোবাইল নম্বর</p>
                        <p className="font-mono text-slate-100">{adminProfile.altPhone}</p>
                      </div>
                    )}
                    {adminProfile?.contactEmail && (
                      <div className="rounded-xl border border-slate-700/70 bg-[#061435]/90 px-3 py-2">
                        <p className="text-[10px] text-slate-400">যোগাযোগের ইমেইল</p>
                        <p className="font-mono text-slate-100 truncate">{adminProfile.contactEmail}</p>
                      </div>
                    )}
                    {adminProfile?.fatherName && (
                      <div className="rounded-xl border border-slate-700/70 bg-[#061435]/90 px-3 py-2">
                        <p className="text-[10px] text-slate-400">পিতার নাম</p>
                        <p className="text-slate-100">{adminProfile.fatherName}</p>
                      </div>
                    )}
                    {adminProfile?.motherName && (
                      <div className="rounded-xl border border-slate-700/70 bg-[#061435]/90 px-3 py-2">
                        <p className="text-[10px] text-slate-400">মাতার নাম</p>
                        <p className="text-slate-100">{adminProfile.motherName}</p>
                      </div>
                    )}
                    {adminProfile?.dateOfBirth && (
                      <div className="rounded-xl border border-slate-700/70 bg-[#061435]/90 px-3 py-2">
                        <p className="text-[10px] text-slate-400">জন্ম তারিখ</p>
                        <p className="font-mono text-slate-100">{adminProfile.dateOfBirth}</p>
                      </div>
                    )}
                    {adminProfile?.bloodGroup && (
                      <div className="rounded-xl border border-slate-700/70 bg-[#061435]/90 px-3 py-2">
                        <p className="text-[10px] text-slate-400">রক্তের গ্রুপ</p>
                        <p className="font-mono font-semibold text-rose-300">{adminProfile.bloodGroup}</p>
                      </div>
                    )}
                    {adminProfile?.officeName && (
                      <div className="sm:col-span-2 rounded-xl border border-slate-700/70 bg-[#061435]/90 px-3 py-2">
                        <p className="text-[10px] text-slate-400">প্রতিষ্ঠান / ডিলারশিপ / ওয়ার্ড</p>
                        <p className="text-slate-100">{adminProfile.officeName}</p>
                      </div>
                    )}
                    {adminProfile?.address && (
                      <div className="sm:col-span-2 rounded-xl border border-slate-700/70 bg-[#061435]/90 px-3 py-2">
                        <p className="text-[10px] text-slate-400">কার্যালয় / স্থায়ী ঠিকানা</p>
                        <p className="text-slate-100">{adminProfile.address}</p>
                      </div>
                    )}
                    {adminProfile?.bio && (
                      <div className="sm:col-span-2 rounded-xl border border-slate-700/70 bg-[#061435]/90 px-3 py-2">
                        <p className="text-[10px] text-slate-400">সংক্ষিপ্ত পরিচিতি / নোট</p>
                        <p className="text-slate-200 whitespace-pre-line">{adminProfile.bio}</p>
                      </div>
                    )}
                  </div>
                </div>

                <form
                  onSubmit={handleSaveSettings}
                  className="glass-card-3d rounded-2xl p-5 space-y-4"
                >
                  <h3 className="text-base font-bold text-white">
                    ব্র্যান্ড, SMS গেটওয়ে ও মাসিক বিতরণ সেটিংস
                  </h3>
                  <div>
                    <label className="block text-xs font-medium text-slate-300">
                      প্রতিষ্ঠানের / ব্র্যান্ডের নাম (আইডি কার্ডে প্রদর্শিত হবে)
                    </label>
                    <input
                      type="text"
                      required
                      value={brandName}
                      onChange={(e) => setBrandName(e.target.value)}
                      className={`mt-1 ${darkInput}`}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-300">সাবটাইটেল</label>
                    <input
                      type="text"
                      value={brandSubtitle}
                      onChange={(e) => setBrandSubtitle(e.target.value)}
                      className={`mt-1 ${darkInput}`}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-300">
                      মাসে কতবার পণ্য বিতরণ হবে
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={31}
                      required
                      value={monthlyFrequency}
                      onChange={(e) => setMonthlyFrequency(e.target.value)}
                      className={`mt-1 font-mono ${darkInput}`}
                    />
                  </div>

                  {/* SMS & Push Gateway Config */}
                  <div className="rounded-xl border border-cyan-400/25 bg-[#061435] p-3.5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <label className="inline-flex items-center gap-2 text-xs font-semibold text-white cursor-pointer">
                        <input
                          type="checkbox"
                          checked={smsGatewayEnabled}
                          onChange={(e) => setSmsGatewayEnabled(e.target.checked)}
                          className="h-4 w-4 rounded border-slate-600 bg-slate-800 text-emerald-500"
                        />
                        <span>SMS গেটওয়ে সক্রিয় রাখুন (বিতরণ ও ক্রয় কনফার্মেশন SMS)</span>
                      </label>
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-300">SMS প্রোভাইডার নাম</label>
                      <input
                        type="text"
                        maxLength={80}
                        value={smsProviderName}
                        onChange={(e) => setSmsProviderName(e.target.value)}
                        placeholder="যেমন: BulkSMS BD / SSL Wireless"
                        className={`mt-1 ${darkInput}`}
                      />
                    </div>
                    <div className="space-y-2 pt-1 border-t border-white/10">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] text-slate-300">
                          ব্রাউজার ও FCM পুশ নোটিফিকেশন:{' '}
                          <strong className="text-cyan-200">
                            {pushPerm === 'granted'
                              ? 'চালু আছে'
                              : pushPerm === 'denied'
                                ? 'ব্লকড'
                                : pushPerm === 'unsupported'
                                  ? 'অসমর্থিত'
                                  : 'বন্ধ'}
                          </strong>
                        </span>
                        {pushPerm !== 'unsupported' && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            {pushPerm !== 'granted' ? (
                              <button
                                type="button"
                                disabled={fcmBusy}
                                onClick={async () => {
                                  setFcmBusy(true);
                                  setFcmNote(null);
                                  try {
                                    const next = await requestPushPermission();
                                    setPushPerm(next);
                                    if (next === 'granted') {
                                      const res = await registerFcmPushToken({
                                        uid: staffUid,
                                        email: staffEmail,
                                        role: isAdmin ? 'admin' : 'sub_admin',
                                        requestPermissionIfDefault: false,
                                      });
                                      if (res.ok && res.token) {
                                        setFcmToken(res.token);
                                        setFcmNote('FCM Web Push ডিভাইস টোকেন সংযুক্ত হয়েছে।');
                                      } else if (res.reason) {
                                        setFcmNote(res.reason);
                                      }
                                    }
                                  } finally {
                                    setFcmBusy(false);
                                  }
                                }}
                                className="rounded-lg border border-cyan-400/45 bg-cyan-500/20 px-2.5 py-1 text-[11px] font-semibold text-cyan-100 hover:bg-cyan-500/30 disabled:opacity-50 cursor-pointer"
                              >
                                {fcmBusy ? 'চালু হচ্ছে...' : 'পুশ চালু করুন'}
                              </button>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  disabled={fcmBusy}
                                  onClick={async () => {
                                    setFcmBusy(true);
                                    setFcmNote(null);
                                    try {
                                      const res = await registerFcmPushToken({
                                        uid: staffUid,
                                        email: staffEmail,
                                        role: isAdmin ? 'admin' : 'sub_admin',
                                        requestPermissionIfDefault: false,
                                      });
                                      if (res.ok && res.token) {
                                        setFcmToken(res.token);
                                        setFcmNote(
                                          res.savedToFirestore
                                            ? 'ডিভাইস টোকেন রিফ্রেশ ও সংরক্ষিত হয়েছে।'
                                            : 'ডিভাইস টোকেন সক্রিয় হয়েছে।'
                                        );
                                      } else if (res.reason) {
                                        setFcmNote(res.reason);
                                      }
                                    } finally {
                                      setFcmBusy(false);
                                    }
                                  }}
                                  className="inline-flex items-center gap-1 rounded-lg border border-sky-400/40 bg-sky-500/15 px-2 py-1 text-[11px] font-semibold text-sky-100 hover:bg-sky-500/25 disabled:opacity-50 cursor-pointer"
                                >
                                  <RefreshCw className={`h-3 w-3 ${fcmBusy ? 'animate-spin' : ''}`} />
                                  <span>{fcmToken ? 'টোকেন রিফ্রেশ' : 'টোকেন যুক্ত করুন'}</span>
                                </button>
                                {fcmToken && (
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      try {
                                        await navigator.clipboard.writeText(fcmToken);
                                        setFcmCopied(true);
                                        window.setTimeout(() => setFcmCopied(false), 2000);
                                      } catch {
                                        setFcmNote('কপি করা যায়নি।');
                                      }
                                    }}
                                    className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/40 bg-emerald-500/15 px-2 py-1 text-[11px] font-semibold text-emerald-100 hover:bg-emerald-500/25 cursor-pointer"
                                  >
                                    {fcmCopied ? (
                                      <>
                                        <Check className="h-3 w-3" />
                                        <span>কপি হয়েছে</span>
                                      </>
                                    ) : (
                                      <>
                                        <Copy className="h-3 w-3" />
                                        <span>টোকেন কপি</span>
                                      </>
                                    )}
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                        )}
                      </div>
                      {vapidSummary.configured && (
                        <p className="text-[10px] text-slate-400">
                          Web Push সার্টিফিকেট (Key pair):{' '}
                          <span className="font-mono text-emerald-300">{vapidSummary.preview}</span>
                        </p>
                      )}
                      {fcmNote && (
                        <p className="text-[10px] text-cyan-200">{fcmNote}</p>
                      )}
                    </div>
                  </div>

                  {/* Approval Policy Control (Admin-only Final Approval) */}
                  <div className="rounded-xl border border-amber-400/30 bg-amber-500/10 p-3.5">
                    <label className="flex items-start gap-2.5 text-xs text-amber-100 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={adminOnlyFinalApproval}
                        onChange={(e) => setAdminOnlyFinalApproval(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border-slate-600 bg-slate-800 text-amber-500"
                      />
                      <span>
                        <strong className="block text-white">
                          চূড়ান্ত অনুমোদন শুধুমাত্র অ্যাডমিনের কাছে সংরক্ষিত রাখুন
                        </strong>
                        <span className="text-[11px] text-amber-100/80">
                          চালু থাকলে সাব-অ্যাডমিনরা আবেদন যাচাই ও সংশোধন অনুরোধ করতে পারবেন, তবে চূড়ান্ত অনুমোদন (Approve) শুধু অ্যাডমিন করবেন।
                        </span>
                      </span>
                    </label>
                  </div>

                  <button
                    type="submit"
                    disabled={settingsSaving}
                    className="btn-3d-emerald min-h-[44px] rounded-xl px-5 py-2.5 text-sm font-semibold text-white cursor-pointer"
                  >
                    {settingsSaving ? 'সংরক্ষণ হচ্ছে...' : 'সেটিংস আপডেট করুন'}
                  </button>
                </form>

                <div className="glass-card-3d rounded-2xl p-5 space-y-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-base font-bold text-white">
                        সাব-অ্যাডমিন ও ওয়ার্ড ভিত্তিক ডিলার বরাদ্দ
                      </h3>
                      <p className="mt-0.5 text-[11px] text-slate-300">
                        এখানে দেওয়া Google ইমেইল, নাম, NID নম্বর ও মোবাইল নম্বর (পাসওয়ার্ড) দিয়ে লগইন করলে সরাসরি সাব-অ্যাডমিন প্যানেল ওপেন হবে।
                      </p>
                    </div>
                    {editingSubAdmin && (
                      <button
                        type="button"
                        onClick={resetSubAdminForm}
                        className="text-xs text-slate-400 hover:text-white cursor-pointer shrink-0"
                      >
                        বাতিল
                      </button>
                    )}
                  </div>

                  {subError && (
                    <div className="rounded-xl border border-rose-500/40 bg-rose-950/60 px-3 py-2 text-xs text-rose-200">
                      {subError}
                    </div>
                  )}

                  <form noValidate onSubmit={handleSaveSubAdmin} className="space-y-3">
                    <input
                      type="email"
                      required
                      disabled={Boolean(editingSubAdmin)}
                      value={subEmail}
                      onChange={(e) => {
                        setSubEmail(e.target.value);
                        setSubError(null);
                      }}
                      placeholder="সাব-অ্যাডমিনের Google (Gmail) ইমেইল *"
                      className={`${darkInput} disabled:opacity-60`}
                    />
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <input
                        type="text"
                        required
                        maxLength={VALIDATION_RULES.NAME_MAX}
                        value={subName}
                        onChange={(e) => {
                          setSubName(e.target.value);
                          setSubError(null);
                        }}
                        placeholder="রিয়েল NID নাম (লগইনের জন্য) *"
                        className={darkInput}
                      />
                      <input
                        type="text"
                        inputMode="numeric"
                        required
                        maxLength={17}
                        value={subNid}
                        onChange={(e) => {
                          setSubNid(normalizeDigits(e.target.value).replace(/[^\d]/g, ''));
                          setSubError(null);
                        }}
                        placeholder="NID নম্বর (১০-১৭ ডিজিট) *"
                        className={`font-mono ${darkInput}`}
                      />
                      <input
                        type="tel"
                        required
                        maxLength={14}
                        value={subPhone}
                        onChange={(e) => {
                          setSubPhone(normalizeDigits(e.target.value));
                          setSubError(null);
                        }}
                        placeholder="মোবাইল নম্বর (লগইন পাসওয়ার্ড) *"
                        className={`font-mono ${darkInput}`}
                      />
                      <input
                        type="text"
                        required
                        maxLength={120}
                        value={subWard}
                        onChange={(e) => {
                          setSubWard(e.target.value);
                          setSubError(null);
                        }}
                        placeholder="ওয়ার্ড / কেন্দ্র (যেমন: ওয়ার্ড ০৪) *"
                        className={darkInput}
                      />
                      <input
                        type="text"
                        maxLength={120}
                        value={subDealerName}
                        onChange={(e) => setSubDealerName(e.target.value)}
                        placeholder="ডিলার / কেন্দ্র প্রধানের নাম (ঐচ্ছিক)"
                        className={darkInput}
                      />
                      <input
                        type="number"
                        min={0}
                        max={100000}
                        value={subQuota}
                        onChange={(e) => setSubQuota(e.target.value)}
                        placeholder="ওয়ার্ড গ্রাহক কোটা (যেমন: 200)"
                        className={`font-mono ${darkInput}`}
                      />
                    </div>
                    <input
                      type="text"
                      maxLength={200}
                      value={subStockNote}
                      onChange={(e) => setSubStockNote(e.target.value)}
                      placeholder="বরাদ্দকৃত স্টক নোট (যেমন: ৫০০ কেজি চাল, ২০০ লি. তেল)"
                      className={darkInput}
                    />

                    {/* Granular Sub-Admin Permissions (1.3 / 2.5) */}
                    <div className="rounded-xl border border-cyan-400/25 bg-[#06122E] p-3 space-y-2">
                      <p className="text-[11px] font-bold text-cyan-200">
                        সাব-অ্যাডমিন পারমিশন (অনুমতি ও সীমাবদ্ধতা)
                      </p>
                      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 text-[11px] text-slate-200">
                        {(
                          [
                            ['canApproveUsers', 'গ্রাহক আবেদন অনুমোদন'],
                            ['canRejectUsers', 'গ্রাহক আবেদন বাতিল'],
                            ['canRequestCorrection', 'তথ্য সংশোধন অনুরোধ'],
                            ['canEditBeneficiary', 'গ্রাহক তথ্য ও ছবি এডিট'],
                            ['canScanQr', 'QR স্ক্যান ও বিতরণ কনফার্ম'],
                            ['canSendNotifications', 'নোটিফিকেশন প্রেরণ'],
                            ['canManageComplaints', 'অভিযোগ ব্যবস্থাপনা ও সমাধান রিপোর্ট'],
                            ['canExportReports', 'রিপোর্ট এক্সপোর্ট (PDF ও Excel)'],
                            ['canViewSecurityAlerts', 'নিরাপত্তা ও ফ্রড অ্যালার্ট পর্যবেক্ষণ'],
                            ['canManageScheduleLock', 'সময়সূচি লক/আনলক (ডিফল্ট বন্ধ)'],
                          ] as Array<[keyof SubAdminPermissions, string]>
                        ).map(([key, label]) => (
                          <label key={key} className="flex items-center gap-2 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={Boolean(subPermissions[key])}
                              onChange={(e) =>
                                setSubPermissions((prev) => ({
                                  ...prev,
                                  [key]: e.target.checked,
                                }))
                              }
                              className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-800 text-cyan-500"
                            />
                            <span className={key === 'canManageScheduleLock' ? 'text-amber-200' : ''}>
                              {label}
                            </span>
                          </label>
                        ))}
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={subSaving}
                      className="btn-3d-blue min-h-[44px] rounded-xl px-4 py-2 text-sm font-semibold text-white cursor-pointer disabled:opacity-60"
                    >
                      {subSaving
                        ? 'সংরক্ষণ হচ্ছে...'
                        : editingSubAdmin
                          ? 'তথ্য, কোটা ও পারমিশন আপডেট করুন'
                          : 'সাব-অ্যাডমিন যুক্ত করুন'}
                    </button>
                  </form>

                  <div className="divide-y divide-slate-800 border-t border-slate-800 pt-2">
                    {subAdmins.length === 0 ? (
                      <p className="py-3 text-xs text-slate-400">কোনো সাব-অ্যাডমিন যুক্ত নেই।</p>
                    ) : (
                      subAdmins.map((sa) => {
                        const wardRegistered = beneficiaries.filter(
                          (b) => (b.ward || '').trim() === sa.assignedWard.trim()
                        ).length;
                        const quota = sa.beneficiaryQuota || 0;
                        const pct =
                          quota > 0 ? Math.min(100, Math.round((wardRegistered / quota) * 100)) : 0;
                        const confirmedCount = distributions.filter(
                          (d) => normalizeEmail(d.confirmedByEmail) === normalizeEmail(sa.email)
                        ).length;
                        const activePermCount = Object.values({
                          ...DEFAULT_SUB_ADMIN_PERMISSIONS,
                          ...(sa.permissions || {}),
                        }).filter(Boolean).length;
                        return (
                          <div key={sa.email} className="space-y-1.5 py-3 text-xs">
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0 space-y-0.5">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <p className="font-semibold text-white">
                                    {sa.name}
                                    {sa.dealerName ? ` · ডিলার: ${sa.dealerName}` : ''}
                                  </p>
                                  <span
                                    className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold border ${
                                      sa.isSuspended
                                        ? 'border-rose-400/50 bg-rose-500/20 text-rose-200'
                                        : 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300'
                                    }`}
                                  >
                                    {sa.isSuspended ? 'স্থগিত' : 'সক্রিয়'}
                                  </span>
                                </div>
                                <p className="text-slate-300">
                                  {sa.email} · {sa.assignedWard}
                                </p>
                                {(sa.nidNumber || sa.phone) ? (
                                  <p className="font-mono text-[11px] text-emerald-300">
                                    {sa.nidNumber ? `NID: ${sa.nidNumber}` : ''}
                                    {sa.nidNumber && sa.phone ? ' · ' : ''}
                                    {sa.phone ? `ফোন (পাসওয়ার্ড): ${sa.phone}` : ''}
                                  </p>
                                ) : (
                                  <p className="text-[11px] text-amber-300">
                                    লগইন যাচাইয়ের জন্য "এডিট" করে NID ও মোবাইল নম্বর যুক্ত করুন।
                                  </p>
                                )}
                                <p className="font-mono text-[10.5px] text-sky-200/80">
                                  বিতরণ কনফার্ম: {confirmedCount} বার · সক্রিয় পারমিশন: {activePermCount}/7
                                </p>
                                {sa.stockQuotaNote && (
                                  <p className="text-[11px] text-cyan-200">{sa.stockQuotaNote}</p>
                                )}
                              </div>
                              <div className="flex flex-wrap items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => handleToggleSuspendSubAdmin(sa)}
                                  className={`font-medium hover:underline cursor-pointer ${
                                    sa.isSuspended ? 'text-emerald-300' : 'text-amber-300'
                                  }`}
                                >
                                  {sa.isSuspended ? 'সক্রিয়' : 'স্থগিত'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSubError(null);
                                    setEditingSubAdmin(sa);
                                    setSubEmail(sa.email);
                                    setSubName(sa.name);
                                    setSubNid(sa.nidNumber || '');
                                    setSubPhone(sa.phone || '');
                                    setSubWard(sa.assignedWard);
                                    setSubDealerName(sa.dealerName || '');
                                    setSubQuota(
                                      typeof sa.beneficiaryQuota === 'number'
                                        ? String(sa.beneficiaryQuota)
                                        : ''
                                    );
                                    setSubStockNote(sa.stockQuotaNote || '');
                                    setSubPermissions({
                                      ...DEFAULT_SUB_ADMIN_PERMISSIONS,
                                      ...(sa.permissions || {}),
                                    });
                                  }}
                                  className="text-cyan-300 hover:underline font-medium cursor-pointer"
                                >
                                  এডিট
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleRemoveSubAdmin(sa.email)}
                                  className="text-red-400 hover:underline font-medium cursor-pointer"
                                >
                                  অপসারণ
                                </button>
                              </div>
                            </div>
                            {quota > 0 && (
                              <div className="space-y-1">
                                <div className="flex justify-between font-mono text-[10.5px] text-cyan-200">
                                  <span>ওয়ার্ড গ্রাহক কোটা: {wardRegistered} / {quota}</span>
                                  <span>{pct}%</span>
                                </div>
                                <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                                  <div
                                    className={`h-full rounded-full ${
                                      wardRegistered > quota ? 'bg-rose-500' : 'bg-cyan-400'
                                    }`}
                                    style={{ width: `${pct}%` }}
                                  />
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>

              <div className="space-y-6 lg:col-span-6">
                {/* Firebase & Supabase Cloud Database Integration & Guideline Card */}
                <div className="glass-card-3d rounded-2xl p-6 space-y-5 border border-cyan-500/25">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <div className="orb-3d-cyan flex h-10 w-10 items-center justify-center rounded-xl text-white shrink-0">
                        <Database className="h-5 w-5 text-cyan-200" />
                      </div>
                      <div>
                        <h3 className="text-base font-bold text-white flex items-center gap-2">
                          <span>ক্লাউড ডাটাবেস: ফায়ারবেজ ও সুপাবেজ ইন্টিগ্রেশন</span>
                        </h3>
                        <p className="mt-0.5 text-xs text-slate-300">
                          লাইভ রিয়েল-টাইম ফায়ারস্টোর ও পোস্টগ্রেএসকিউএল (Supabase PostgreSQL) ব্যাকআপ সিঙ্ক
                        </p>
                      </div>
                    </div>
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-400/30 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 shrink-0">
                      <span className="h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_8px_#34D399]" />
                      ফায়ারবেজ সক্রিয়
                    </span>
                  </div>

                  {/* Dual Cloud Status Badges */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div className="rounded-xl border border-emerald-500/30 bg-[#061e38]/80 p-3.5 space-y-2">
                      <div className="flex items-center justify-between text-xs font-bold text-emerald-300">
                        <span className="flex items-center gap-1.5">
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" /> Google Firebase
                        </span>
                        <span className="text-[10px] bg-emerald-500/20 px-2 py-0.5 rounded text-emerald-200">
                          সংযুক্ত
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-300 font-mono">
                        DB: ai-studio-2f0dd0ce...
                      </p>
                      <div className="flex flex-wrap gap-1 text-[10px] text-slate-400 pt-1">
                        <span className="rounded bg-slate-800/80 px-1.5 py-0.5 border border-slate-700/60">Firestore Live</span>
                        <span className="rounded bg-slate-800/80 px-1.5 py-0.5 border border-slate-700/60">Firebase Auth</span>
                        <span className="rounded bg-slate-800/80 px-1.5 py-0.5 border border-slate-700/60">Security Rules</span>
                      </div>
                    </div>

                    <div className="rounded-xl border border-cyan-500/30 bg-[#081a3d]/80 p-3.5 space-y-2">
                      <div className="flex items-center justify-between text-xs font-bold text-cyan-300">
                        <span className="flex items-center gap-1.5">
                          <Database className="h-3.5 w-3.5 text-cyan-400" /> Supabase PostgreSQL
                        </span>
                        <span
                          className={`text-[10px] px-2 py-0.5 rounded border font-semibold ${
                            supabaseTablesExist === false
                              ? 'bg-amber-500/20 text-amber-300 border-amber-400/30'
                              : 'bg-emerald-500/20 text-emerald-300 border-emerald-400/30'
                          }`}
                        >
                          {supabaseTesting
                            ? 'যাচাই হচ্ছে...'
                            : supabaseTablesExist === true
                              ? '৪/৪ টেবিল সক্রিয়'
                              : supabaseTablesExist === false
                                ? 'স্কিমা বাকি'
                                : 'সংযুক্ত ও প্রস্তুত'}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-300 font-mono truncate">
                        Project ID: {SUPABASE_PROJECT_REF} (.supabase.co)
                      </p>
                      <div className="flex flex-wrap gap-1 text-[10px] text-slate-400 pt-1">
                        <span className="rounded bg-slate-800/80 px-1.5 py-0.5 border border-slate-700/60">PostgreSQL</span>
                        <span className="rounded bg-slate-800/80 px-1.5 py-0.5 border border-slate-700/60">Auto Sync</span>
                        <span className="rounded bg-slate-800/80 px-1.5 py-0.5 border border-slate-700/60">Credentials Loaded</span>
                      </div>
                    </div>
                  </div>

                  {/* Live 4-table row counts */}
                  {supabaseCounts && supabaseTablesExist && (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                      <div className="rounded-lg border border-slate-700/70 bg-slate-900/70 px-2.5 py-2">
                        <p className="text-[10px] text-slate-400 font-mono">beneficiaries</p>
                        <p className="text-sm font-bold text-emerald-300">{supabaseCounts.beneficiaries}</p>
                      </div>
                      <div className="rounded-lg border border-slate-700/70 bg-slate-900/70 px-2.5 py-2">
                        <p className="text-[10px] text-slate-400 font-mono">distributions</p>
                        <p className="text-sm font-bold text-cyan-300">{supabaseCounts.distributions}</p>
                      </div>
                      <div className="rounded-lg border border-slate-700/70 bg-slate-900/70 px-2.5 py-2">
                        <p className="text-[10px] text-slate-400 font-mono">expenses</p>
                        <p className="text-sm font-bold text-amber-300">{supabaseCounts.expenses}</p>
                      </div>
                      <div className="rounded-lg border border-slate-700/70 bg-slate-900/70 px-2.5 py-2">
                        <p className="text-[10px] text-slate-400 font-mono">products</p>
                        <p className="text-sm font-bold text-blue-300">{supabaseCounts.products}</p>
                      </div>
                    </div>
                  )}

                  {/* Status message banner */}
                  {supabaseStatusMsg && (
                    <div
                      className={`rounded-xl border p-3 text-xs flex items-start gap-2 ${
                        supabaseStatusTone === 'error'
                          ? 'border-rose-400/40 bg-rose-950/50 text-rose-200'
                          : supabaseStatusTone === 'warn'
                            ? 'border-amber-400/40 bg-amber-950/40 text-amber-200'
                            : 'border-emerald-400/35 bg-emerald-950/40 text-emerald-200'
                      }`}
                    >
                      <Zap
                        className={`h-4 w-4 shrink-0 mt-0.5 ${
                          supabaseStatusTone === 'error'
                            ? 'text-rose-400'
                            : supabaseStatusTone === 'warn'
                              ? 'text-amber-400'
                              : 'text-emerald-400'
                        }`}
                      />
                      <span>{supabaseStatusMsg}</span>
                    </div>
                  )}

                  {/* Action Buttons */}
                  <div className="flex flex-wrap gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={handleTestSupabase}
                      disabled={supabaseTesting}
                      className="btn-3d-cyan flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${supabaseTesting ? 'animate-spin' : ''}`} />
                      {supabaseTesting ? 'সংযোগ পরীক্ষা হচ্ছে...' : 'সুপাবেজ সংযোগ পরীক্ষা'}
                    </button>

                    <button
                      type="button"
                      onClick={handleSyncToSupabase}
                      disabled={supabaseSyncing}
                      className="btn-3d-emerald flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
                    >
                      <Database className="h-3.5 w-3.5" />
                      {supabaseSyncing ? 'সিঙ্ক হচ্ছে...' : 'ফায়ারবেজ ➔ সুপাবেজে ডাটা সিঙ্ক করুন'}
                    </button>

                    <button
                      type="button"
                      onClick={handleCopySqlSchema}
                      className="rounded-xl border border-cyan-400/40 bg-slate-800/80 px-3.5 py-2 text-xs font-semibold text-cyan-200 hover:bg-slate-700/80 flex items-center gap-2 cursor-pointer transition-all"
                    >
                      {copiedSql ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                          <span>SQL কপি সম্পন্ন!</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5 text-cyan-300" />
                          <span>SQL Schema DDL কপি</span>
                        </>
                      )}
                    </button>

                    <a
                      href={SUPABASE_SQL_EDITOR_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rounded-xl border border-emerald-400/40 bg-emerald-950/60 hover:bg-emerald-900/60 px-3.5 py-2 text-xs font-semibold text-emerald-200 flex items-center gap-2 cursor-pointer transition-all"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      <span>সুপাবেজ SQL Editor খুলুন</span>
                    </a>

                    <a
                      href={SUPABASE_TABLE_EDITOR_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rounded-xl border border-blue-400/40 bg-blue-950/60 hover:bg-blue-900/60 px-3.5 py-2 text-xs font-semibold text-blue-200 flex items-center gap-2 cursor-pointer transition-all"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      <span>Table Editor দেখুন</span>
                    </a>
                  </div>

                  {/* Step-by-Step Bengali Connection Guideline */}
                  <div className="border-t border-slate-800 pt-4 space-y-3.5">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-cyan-300 flex items-center gap-1.5">
                      <BookOpenCheck className="h-4 w-4 text-cyan-400" />
                      ফায়ারবেজ ও সুপাবেজ সংযোগ গাইডলাইন (Step-by-Step Guide)
                    </h4>

                    <div className="space-y-3 text-xs text-slate-200">
                      <div className="rounded-lg bg-slate-900/60 border border-slate-800 p-3 space-y-1">
                        <div className="flex items-center justify-between text-white font-semibold">
                          <span className="flex items-center gap-1.5">
                            <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                            ধাপ ১ ও ২: সুপাবেজ ক্রেডেনশিয়াল কনফিগারেশন (সম্পন্ন)
                          </span>
                          <span className="text-[10.5px] text-emerald-400 font-mono">active</span>
                        </div>
                        <p className="text-[11px] leading-relaxed text-slate-300">
                          আপনার সুপাবেজ প্রজেক্ট <code className="text-cyan-300 bg-slate-800 px-1 py-0.5 rounded">{SUPABASE_PROJECT_REF}</code> এর URL ও Publishable Key সংযুক্ত আছে। (Vercel-এ অতিরিক্ত নিরাপত্তার জন্য Environment Variables-এ <code className="text-cyan-300">SUPABASE_SECRET_KEY</code> যুক্ত করতে পারেন।)
                        </p>
                      </div>

                      <div
                        className={`rounded-lg bg-slate-900/60 border p-3 space-y-1.5 ${
                          supabaseTablesExist ? 'border-emerald-500/35' : 'border-cyan-500/30'
                        }`}
                      >
                        <p className="font-semibold text-white flex items-center justify-between gap-2">
                          <span className="flex items-center gap-1.5">
                            {supabaseTablesExist && (
                              <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                            )}
                            ধাপ ৩: সুপাবেজে PostgreSQL স্কিমা টেবিল চালু করুন
                          </span>
                          {supabaseTablesExist ? (
                            <span className="text-[10px] text-emerald-300 bg-emerald-500/15 border border-emerald-400/30 px-1.5 py-0.5 rounded shrink-0">
                              সম্পন্ন (৪/৪)
                            </span>
                          ) : (
                            <span className="text-[10px] text-amber-300 bg-amber-500/15 border border-amber-400/30 px-1.5 py-0.5 rounded shrink-0">
                              প্রয়োজনীয়
                            </span>
                          )}
                        </p>
                        <p className="text-[11px] leading-relaxed text-slate-300">
                          ১. উপরের <strong>"SQL Schema DDL কপি"</strong> বাটনে ক্লিক করে পুরো স্কিমা স্ক্রিপ্ট কপি করুন।<br />
                          ২. পাশের <strong>"সুপাবেজ SQL Editor খুলুন"</strong> বাটনে ক্লিক করে পেস্ট ও <strong>"Run"</strong> চাপুন।<br />
                          ৩. SQL Editor-এ <code className="text-emerald-300 bg-slate-800 px-1 py-0.5 rounded">Success. No rows returned</code> দেখালে চিন্তার কিছু নেই — এটিই <strong>সফলভাবে টেবিল তৈরির</strong> বার্তা! (নতুন স্ক্রিপ্ট Run করলে শেষে ৪টি টেবিলের তালিকাও দেখাবে।)
                        </p>
                      </div>

                      <div className="rounded-lg bg-slate-900/60 border border-slate-800 p-3 space-y-1">
                        <p className="font-semibold text-white">
                          ধাপ ৪: ফায়ারবেজ থেকে এক ক্লিকে সম্পূর্ণ ডাটা সিঙ্ক
                        </p>
                        <p className="text-[11px] leading-relaxed text-slate-300">
                          টেবিল তৈরি হয়ে গেলে উপরের <strong>"ফায়ারবেজ ➔ সুপাবেজে ডাটা সিঙ্ক করুন"</strong> বাটনে ক্লিক করুন। তারপর <strong>"Table Editor দেখুন"</strong> বাটনে গিয়ে আপনার সকল গ্রাহক, বিতরণ, খরচ ও পণ্যের লাইভ সারিগুলো দেখতে পারবেন!
                        </p>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Feature 10: Human-Review-First Fraud Detection & Suspicious Activity Monitoring */}
                <FraudDetectionPanel
                  actorRole="admin"
                  actorEmail={staffEmail}
                  settings={settings}
                  beneficiaries={beneficiaries}
                  distributions={distributions}
                  stockLogs={stockLogs}
                  beneficiaryLimits={beneficiaryLimits}
                  products={products}
                  auditLogs={auditLogs}
                  fraudAlerts={fraudAlerts}
                  onRefreshAlerts={onRefreshSecurityData}
                  onSuspendBeneficiary={async (nid, reason) => {
                    await updateDoc(doc(db, 'beneficiaries', nid), {
                      isSuspended: true,
                      suspensionReason: reason.slice(0, 300),
                      updatedAt: serverTimestamp(),
                    });
                    await recordAuditLog({
                      category: 'user_management',
                      action: 'ফ্রড পর্যালোচনায় গ্রাহক অ্যাকাউন্ট স্থগিত',
                      details: `কারণ: ${reason}`,
                      actorEmail: staffEmail,
                      actorRole: 'admin',
                      targetId: nid,
                    });
                    onRefreshAuditLogs?.();
                  }}
                  onNotify={showSuccess}
                />

                {/* Security, RBAC, Session, Audit Log & Scheduled Backup/Recovery (Features 08 & 09) */}
                <SecurityAuditBackupPanel
                  staffEmail={staffEmail}
                  settings={settings}
                  products={products}
                  schedules={schedules}
                  beneficiaries={beneficiaries}
                  distributions={distributions}
                  expenses={expenses}
                  subAdmins={subAdmins}
                  auditLogs={auditLogs}
                  supportTickets={supportTickets}
                  beneficiaryLimits={beneficiaryLimits}
                  backupHistory={backupHistory}
                  onRefreshBackupHistory={onRefreshSecurityData}
                  onRefreshAuditLogs={onRefreshAuditLogs}
                  onLogout={onLogout}
                  onNotice={showSuccess}
                />

                <div className="glass-card-3d rounded-2xl p-6 space-y-5">
                  <div className="flex items-start gap-3">
                    <div className="orb-3d-emerald flex h-10 w-10 items-center justify-center rounded-xl text-white shrink-0">
                      <BookOpenCheck className="h-5 w-5" />
                    </div>
                    <div>
                      <h3 className="text-base font-bold text-white">
                        বাস্তবায়িত স্বচ্ছতা ও স্কেলেবিলিটি বৈশিষ্ট্যসমূহ
                      </h3>
                      <p className="mt-0.5 text-xs text-slate-300">
                        মাঠ পর্যায়ে পূর্ণাঙ্গ স্বচ্ছতা ও নির্ভরযোগ্যতার জন্য সিস্টেমের সকল মডিউল সক্রিয়
                      </p>
                    </div>
                  </div>

                  <div className="space-y-4 text-sm text-slate-200">
                    <div className="border-t border-slate-800 pt-3">
                      <p className="font-semibold text-white">
                        ১. এসএমএস (SMS) ও পুশ নোটিফিকেশন গেটওয়ে (সক্রিয়)
                      </p>
                      <p className="mt-1 text-xs leading-relaxed text-slate-300">
                        বিতরণের সময়সূচি ও পণ্য গ্রহণের কনফার্মেশন গ্রাহকের মোবাইলে SMS গেটওয়ে ও ব্রাউজার পুশ নোটিফিকেশনে পাঠানো হয় এবং SMS লগে অডিট থাকে।
                      </p>
                    </div>

                    <div className="border-t border-slate-800 pt-3">
                      <p className="font-semibold text-white">
                        ২. গ্রাহকের ছবি (Photo) ও প্রতিনিধি (Nominee) NID (সক্রিয়)
                      </p>
                      <p className="mt-1 text-xs leading-relaxed text-slate-300">
                        QR স্ক্যানের সময় গ্রাহকের ছবি যাচাই এবং অসুস্থ/প্রবীণ গ্রাহকের ক্ষেত্রে অনুমোদিত প্রতিনিধির NID মিলিয়ে পণ্য বিতরণ রেকর্ড করা হয়।
                      </p>
                    </div>

                    <div className="border-t border-slate-800 pt-3">
                      <p className="font-semibold text-white">
                        ৩. গুদাম / স্টক ইনভেন্টরি ও স্বয়ংক্রিয় বিয়োগ (সক্রিয়)
                      </p>
                      <p className="mt-1 text-xs leading-relaxed text-slate-300">
                        প্রতিটি পণ্যের বরাদ্দ ও মজুত সংরক্ষিত থাকে এবং QR স্ক্যান কনফার্মের সাথে সাথে স্বয়ংক্রিয়ভাবে স্টক বিয়োগ ও লেজার আপডেট হয়।
                      </p>
                    </div>

                    <div className="border-t border-slate-800 pt-3">
                      <p className="font-semibold text-white">
                        ৪. ওয়ার্ড ভিত্তিক ডিলার বরাদ্দ ও মাসিক Excel/PDF রিপোর্ট (সক্রিয়)
                      </p>
                      <p className="mt-1 text-xs leading-relaxed text-slate-300">
                        সাব-অ্যাডমিনদের অধীনে ডিলার ও ওয়ার্ড কোটা নির্ধারণ এবং মাসভিত্তিক Excel/CSV ও প্রিন্টযোগ্য PDF অডিট রিপোর্ট ডাউনলোড করা যায়।
                      </p>
                    </div>

                    <div className="border-t border-slate-800 pt-3">
                      <p className="font-semibold text-white">
                        ৫. মোবাইল OTP ভেরিফিকেশন ও অফলাইন স্ক্যান সিঙ্ক (সক্রিয়)
                      </p>
                      <p className="mt-1 text-xs leading-relaxed text-slate-300">
                        নিবন্ধনে মোবাইল OTP যাচাই এবং ইন্টারনেট না থাকলে অফলাইন কিউতে স্ক্যান সংরক্ষণ করে নেটওয়ার্ক ফিরলে স্বয়ংক্রিয়ভাবে সিঙ্ক হয়।
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar */}
      <nav
        aria-label="মোবাইল অ্যাডমিন নেভিগেশন"
        className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-cyan-400/30 bg-[#050E26]/95 backdrop-blur-xl px-1 py-1 md:hidden"
      >
        {[
          { id: 'overview' as const, label: 'ড্যাশবোর্ড', icon: LayoutDashboard },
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
              className="w-full rounded-xl border border-sky-400/25 bg-[#061028] p-3 text-sm text-white focus:border-sky-400 focus:outline-none"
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

      {/* Stock Intake Modal */}
      {stockIntakeTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleStockIntakeSubmit}
            className="glass-card-3d w-full max-w-md rounded-2xl p-6 space-y-4 shadow-2xl"
          >
            <h3 className="text-base font-bold text-white">
              গুদামে নতুন স্টক যুক্ত করুন
            </h3>
            <p className="text-xs text-cyan-200">
              পণ্য: <strong className="text-white">{stockIntakeTarget.name}</strong> ({stockIntakeTarget.unit}) · বর্তমান মজুত:{' '}
              <span className="font-mono font-bold text-emerald-300">
                {stockIntakeTarget.stockQuantity || 0}
              </span>
            </p>
            <div>
              <label className="block text-xs font-medium text-slate-300">নতুন স্টক পরিমাণ (একক)</label>
              <input
                type="number"
                required
                min={0.5}
                step="0.5"
                value={stockIntakeQty}
                onChange={(e) => setStockIntakeQty(e.target.value)}
                placeholder="যেমন: 200"
                className={`mt-1 font-mono ${darkInput}`}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300">নোট (ঐচ্ছিক)</label>
              <input
                type="text"
                maxLength={200}
                value={stockIntakeNote}
                onChange={(e) => setStockIntakeNote(e.target.value)}
                placeholder="যেমন: চালান নং ১০৪ — কেন্দ্রীয় গুদাম"
                className={`mt-1 ${darkInput}`}
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setStockIntakeTarget(null);
                  setStockIntakeQty('');
                  setStockIntakeNote('');
                }}
                className="min-h-[40px] rounded-xl border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 cursor-pointer"
              >
                বাতিল
              </button>
              <button
                type="submit"
                disabled={stockIntakeSaving}
                className="btn-3d-emerald min-h-[40px] rounded-xl px-4 py-2 text-xs font-semibold text-white cursor-pointer"
              >
                {stockIntakeSaving ? 'সংরক্ষণ হচ্ছে...' : 'স্টক যুক্ত করুন'}
              </button>
            </div>
          </form>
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

      {/* Request Information Correction Modal (1.2) */}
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
              placeholder="কোন তথ্যটি সংশোধন করতে হবে তা স্পষ্টভাবে লিখুন (যেমন: পিতার নামের বানান ও স্পষ্ট ছবি দিন)।"
              className="w-full rounded-xl border border-amber-400/35 bg-[#061028] p-3 text-sm text-white focus:border-amber-400 focus:outline-none"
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

      {/* Suspend Beneficiary Account Modal (1.2) */}
      {suspendTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleConfirmSuspendBeneficiary}
            className="glass-card-3d w-full max-w-md rounded-2xl p-6 space-y-4 shadow-2xl"
          >
            <h3 className="text-base font-bold text-white">গ্রাহক অ্যাকাউন্ট স্থগিত করুন</h3>
            <p className="text-xs text-slate-300">
              গ্রাহক: {suspendTarget.name} (NID: {suspendTarget.nidNumber})। স্থগিত অবস্থায় QR স্ক্যান দিয়ে পণ্য গ্রহণ করা যাবে না।
            </p>
            <textarea
              required
              maxLength={300}
              rows={3}
              value={suspendReason}
              onChange={(e) => setSuspendReason(e.target.value)}
              placeholder="স্থগিত করার কারণ লিখুন..."
              className="w-full rounded-xl border border-rose-400/35 bg-[#061028] p-3 text-sm text-white focus:border-rose-400 focus:outline-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setSuspendTarget(null);
                  setSuspendReason('');
                }}
                className="min-h-[40px] rounded-xl border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 cursor-pointer"
              >
                বাতিল
              </button>
              <button
                type="submit"
                disabled={suspendSaving}
                className="min-h-[40px] rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500 cursor-pointer disabled:opacity-60"
              >
                {suspendSaving ? 'স্থগিত হচ্ছে...' : 'স্থগিত নিশ্চিত করুন'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Cancel Distribution Schedule Modal (Feature 04) */}
      {cancelScheduleTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleCancelScheduleSubmit}
            className="glass-card-3d w-full max-w-lg rounded-2xl p-6 space-y-4 shadow-2xl border border-rose-500/35"
          >
            <div>
              <h3 className="text-base font-bold text-white">বিতরণ সময়সূচি বাতিল করুন</h3>
              <p className="mt-1 text-xs text-slate-300">
                সময়সূচি: <strong className="text-white">{cancelScheduleTarget.title}</strong> ({cancelScheduleTarget.distributionDate})। বাতিল করলে QR স্ক্যান স্থায়ীভাবে বন্ধ হবে এবং সংশ্লিষ্ট সকল গ্রাহক ও সাব-অ্যাডমিনকে বিজ্ঞপ্তি পাঠানো হবে।
              </p>
            </div>

            <div>
              <label className="block text-xs font-medium text-rose-200 mb-1">
                বাতিলের কারণের ধরন *
              </label>
              <select
                value={cancelScheduleCategory}
                onChange={(e) =>
                  setCancelScheduleCategory(e.target.value as CancellationReasonCategory)
                }
                className="w-full rounded-xl border border-rose-400/35 bg-[#061028] px-3 py-2.5 text-sm text-white focus:border-rose-400 focus:outline-none"
              >
                {(Object.keys(CANCELLATION_REASON_LABELS) as CancellationReasonCategory[]).map(
                  (key) => (
                    <option key={key} value={key}>
                      {CANCELLATION_REASON_LABELS[key]}
                    </option>
                  )
                )}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-rose-200 mb-1">
                সংক্ষিপ্ত কারণ *
              </label>
              <textarea
                required
                maxLength={300}
                rows={2}
                value={cancelScheduleReason}
                onChange={(e) => setCancelScheduleReason(e.target.value)}
                placeholder="যেমন: ভারী বর্ষণ ও জলাবদ্ধতার কারণে আজকের বিতরণ স্থগিত করা হলো..."
                className="w-full rounded-xl border border-rose-400/35 bg-[#061028] p-3 text-sm text-white focus:border-rose-400 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                বিস্তারিত নির্দেশনা (ঐচ্ছিক)
              </label>
              <textarea
                maxLength={600}
                rows={2}
                value={cancelScheduleDetails}
                onChange={(e) => setCancelScheduleDetails(e.target.value)}
                placeholder="গ্রাহকদের জন্য অতিরিক্ত নির্দেশনা (যদি থাকে)..."
                className="w-full rounded-xl border border-slate-700 bg-[#061028] p-3 text-xs text-white focus:border-cyan-400 focus:outline-none"
              />
            </div>

            {Boolean(
              cancelScheduleTarget.reservedStock &&
                cancelScheduleTarget.reservedStock.length > 0 &&
                !cancelScheduleTarget.reservationReleased
            ) && (
              <label className="flex items-start gap-2 rounded-xl border border-violet-400/35 bg-violet-500/10 p-3 text-xs text-violet-100 cursor-pointer">
                <input
                  type="checkbox"
                  checked={cancelAutoReleaseStock}
                  onChange={(e) => setCancelAutoReleaseStock(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-600 bg-slate-800 text-violet-500"
                />
                <span>
                  এই সময়সূচির জন্য রিজার্ভকৃত স্টক ({cancelScheduleTarget.reservedStock?.length}টি পণ্য) স্বয়ংক্রিয়ভাবে মুক্ত করে ফ্রি স্টকে ফেরত নিন।
                </span>
              </label>
            )}

            <div className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-200">
              সুরক্ষা নোট: এই সময়সূচির আওতায় ইতিমধ্যে সম্পন্ন হওয়া{' '}
              <strong className="font-mono">
                {distributions.filter((d) => d.scheduleId === cancelScheduleTarget.id).length}
              </strong>
              টি বিতরণ রেকর্ড অপরিবর্তিত ও সংরক্ষিত থাকবে (মুছে ফেলা হবে না)।
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setCancelScheduleTarget(null);
                  setCancelScheduleReason('');
                  setCancelScheduleDetails('');
                }}
                className="min-h-[40px] rounded-xl border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 cursor-pointer"
              >
                ফিরে যান
              </button>
              <button
                type="submit"
                disabled={cancelScheduleSaving}
                className="min-h-[40px] rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500 cursor-pointer disabled:opacity-60"
              >
                {cancelScheduleSaving ? 'বাতিল হচ্ছে...' : 'বাতিল ও বিজ্ঞপ্তি পাঠান'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Reschedule Cancelled Distribution Modal (Feature 04) */}
      {rescheduleTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleRescheduleSubmit}
            className="glass-card-3d w-full max-w-md rounded-2xl p-6 space-y-4 shadow-2xl border border-cyan-400/35"
          >
            <div>
              <h3 className="text-base font-bold text-white">নতুন তারিখে রিসিডিউল করুন</h3>
              <p className="mt-1 text-xs text-slate-300">
                বাতিলকৃত: <strong className="text-white">{rescheduleTarget.title}</strong> ({rescheduleTarget.distributionDate})। নতুন একটি সংযুক্ত সময়সূচি তৈরি হয়ে গ্রাহক ও সাব-অ্যাডমিনদের নোটিফিকেশন যাবে।
              </p>
            </div>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-cyan-200 mb-1">নতুন তারিখ *</label>
                <input
                  type="date"
                  required
                  value={rescheduleDate}
                  onChange={(e) => setRescheduleDate(e.target.value)}
                  className={`font-mono ${darkInput}`}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-cyan-200 mb-1">নতুন সময়সীমা *</label>
                <input
                  type="text"
                  required
                  maxLength={80}
                  value={rescheduleTimeRange}
                  onChange={(e) => setRescheduleTimeRange(e.target.value)}
                  className={darkInput}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-cyan-200 mb-1">বিতরণের স্থান *</label>
                <input
                  type="text"
                  required
                  maxLength={180}
                  value={rescheduleLocation}
                  onChange={(e) => setRescheduleLocation(e.target.value)}
                  className={darkInput}
                />
              </div>
            </div>
            {rescheduleError && (
              <p className="rounded-xl border border-rose-400/40 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
                {rescheduleError}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRescheduleTarget(null)}
                className="min-h-[40px] rounded-xl border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 cursor-pointer"
              >
                বাতিল
              </button>
              <button
                type="submit"
                disabled={rescheduleSaving}
                className="btn-3d-emerald min-h-[40px] rounded-xl px-4 py-2 text-xs font-semibold text-white cursor-pointer disabled:opacity-60"
              >
                {rescheduleSaving ? 'সংরক্ষণ হচ্ছে...' : 'রিসিডিউল ও নোটিফাই করুন'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Reserve Stock for Schedule Modal (Feature 01 & 04) */}
      {reserveTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleReserveStockSubmit}
            className="glass-card-3d w-full max-w-md rounded-2xl p-6 space-y-4 shadow-2xl border border-violet-400/35"
          >
            <div>
              <h3 className="text-base font-bold text-white">বিতরণের জন্য স্টক রিজার্ভ করুন</h3>
              <p className="mt-1 text-xs text-slate-300">
                সময়সূচি: <strong className="text-white">{reserveTarget.title}</strong> ({reserveTarget.distributionDate})। সম্ভাব্য গ্রাহক সংখ্যার ভিত্তিতে প্রয়োজনীয় পণ্য রিজার্ভ থাকবে; কর্মসূচি বাতিল হলে স্বয়ংক্রিয়ভাবে মুক্ত হবে।
              </p>
            </div>
            <div>
              <label className="block text-xs font-medium text-violet-200 mb-1">
                সম্ভাব্য গ্রাহকের সংখ্যা *
              </label>
              <input
                type="number"
                min={1}
                max={50000}
                required
                value={reserveCount}
                onChange={(e) => setReserveCount(e.target.value)}
                className={`font-mono ${darkInput}`}
              />
            </div>
            {reserveTarget.items.length > 0 && Number(reserveCount) > 0 && (
              <div className="rounded-xl border border-violet-400/25 bg-[#061028] p-3 text-xs space-y-1 text-slate-200">
                <p className="text-[11px] font-bold text-violet-200 mb-1">প্রয়োজনীয় রিজার্ভ হিসাব:</p>
                {reserveTarget.items.map((it) => {
                  const perUser = it.quantity && it.quantity > 0 ? it.quantity : 1;
                  const need = Math.round(perUser * Number(reserveCount) * 100) / 100;
                  return (
                    <div key={it.productId} className="flex justify-between">
                      <span>{it.name}</span>
                      <span className="font-mono text-violet-200">
                        {need} {it.unit}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
            {reserveError && (
              <p className="rounded-xl border border-rose-400/40 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
                {reserveError}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReserveTarget(null)}
                className="min-h-[40px] rounded-xl border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 cursor-pointer"
              >
                ফিরে যান
              </button>
              <button
                type="submit"
                disabled={reserveSaving}
                className="min-h-[40px] rounded-xl bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-500 cursor-pointer disabled:opacity-60"
              >
                {reserveSaving ? 'রিজার্ভ হচ্ছে...' : 'স্টক রিজার্ভ নিশ্চিত করুন'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Admin Profile Edit Modal */}
      {isAdmin && (
        <AdminProfileModal
          open={showAdminProfileModal}
          staffUid={staffUid}
          staffEmail={staffEmail}
          profile={adminProfile}
          onClose={() => setShowAdminProfileModal(false)}
          onSaved={(updated, notice) => {
            onAdminProfileUpdated?.(updated);
            showSuccess(notice || 'অ্যাডমিন প্রোফাইল সফলভাবে আপডেট হয়েছে।');
          }}
        />
      )}
      {/* Free Floating Voice Assistant — Phase 2 (confirmation-gated actions, 100% free, On/Off toggleable) */}
      <FloatingVoiceAgent
        context={{
          role: isAdmin ? 'admin' : 'sub_admin',
          userName: adminDisplayName,
          brandName: settings.brandName,
          activeTab,
          beneficiaries,
          products,
          schedules,
          distributions,
          supportTickets,
          unreadNotifications: unreadCount,
          adminOnlyFinalApproval: Boolean(settings.adminOnlyFinalApproval),
          capabilities: {
            canApprove: true,
            canReject: true,
            canSendNotice: true,
            canUpdateStock: isAdmin,
            canExportReports: true,
            canFillForms: true,
          },
          ...(isAdmin
            ? {
                subAdminsCount: subAdmins.length,
                openFraudAlertsCount: fraudAlerts.filter(
                  (a) => a.status === 'open' || a.status === 'under_review' || a.status === 'escalated'
                ).length,
                totalRevenue,
                totalExpenses: Math.max(0, totalRevenue - netProfit),
                netProfit,
              }
            : {}),
        }}
        onExecuteAction={async (action) => {
          if (action.type === 'navigate' && action.tabId) {
            const tab = action.tabId as StaffTab;
            if (tab === 'requests') {
              navigateTo('requests', 'pending');
            } else if (tab === 'beneficiaries') {
              setBenSubView('list');
              navigateTo('beneficiaries', 'all');
            } else if (tab === 'products') {
              setProdSubView('catalog');
              navigateTo('products');
            } else {
              navigateTo(tab);
            }
          } else if (action.type === 'open_subview') {
            if (action.tabId === 'products') {
              setProdSubView(action.subView === 'stock' ? 'inventory' : 'catalog');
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
            setSelectedWardFilter(action.ward);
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
            if (d.ward) setBWard(d.ward);
            if (d.center) setBCenter(d.center);
            setBenSubView('list');
            setShowAddBeneficiary(true);
            navigateTo('beneficiaries', 'all');
            showSuccess('ভয়েস সহায়ক নতুন গ্রাহক ফর্ম পূরণ করেছে। যাচাই করে সংরক্ষণ করুন।');
          } else if (action.type === 'fill_notice_form') {
            if (action.noticeTitle) setCustomNotifTitle(action.noticeTitle);
            if (action.noticeMessage) setCustomNotifMsg(action.noticeMessage);
            if (action.noticeAudience === 'ward' && action.ward) {
              setCustomNotifAudience('ward');
              setCustomNotifWard(action.ward);
            } else {
              setCustomNotifAudience('all');
            }
            navigateTo('notifications');
            showSuccess('নোটিশ ফর্ম খুলে খসড়া পূরণ করা হয়েছে। যাচাই করে পাঠান।');
          } else if (
            action.type === 'send_notice' ||
            action.type === 'update_stock' ||
            action.type === 'approve_beneficiary' ||
            action.type === 'reject_beneficiary' ||
            action.type === 'export_report'
          ) {
            if (action.type === 'update_stock') {
              setProdSubView('inventory');
              navigateTo('products');
            } else if (action.tabId) {
              navigateTo(action.tabId as StaffTab);
            }
            return executeVoiceMutationAction(action, {
              role: isAdmin ? 'admin' : 'sub_admin',
              staffEmail,
              brandName: settings.brandName,
              brandSubtitle: settings.brandSubtitle,
              lang,
              beneficiaries,
              products,
              schedules,
              distributions,
              supportTickets,
              capabilities: {
                canApprove: true,
                canReject: true,
                canSendNotice: true,
                canUpdateStock: isAdmin,
                canExportReports: true,
                canFillForms: true,
              },
              onNotifySuccess: showSuccess,
              onRefreshInventory,
            });
          }
        }}
      />
    </div>
  );
};
