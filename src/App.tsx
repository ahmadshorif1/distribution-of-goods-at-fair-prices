import React, { useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  auth,
  buildCitizenNidEmail,
  db,
  extractFirebaseErrorCode,
  formatCitizenPasswordAuthError,
  getUserIdentityKey,
  getVerifiedBdPhone,
  handleFirestoreError,
  isCitizenNidAccountKey,
  isPhoneOnlyAccountKey,
  isVerifiedAuthUser,
  loginWithNidAndPhone,
  OperationType,
  resolveGoogleRedirectResult,
  signInWithGoogle,
  signInWithGoogleRedirect,
  signOutUser,
  signUpWithNidAndPhone,
  testConnection,
} from './firebase';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  BOOTSTRAPPED_ADMIN_PROFILE,
  DEFAULT_SETTINGS,
  DEFAULT_SUB_ADMIN_PERMISSIONS,
  type AdminProfile,
  type AppNotification,
  type AuditLogEntry,
  type BackupHistoryEntry,
  type Beneficiary,
  type BeneficiaryLimitConfig,
  type BeneficiaryMonthlyUsage,
  type CitizenAccount,
  type DistributionRecord,
  type DistributionSchedule,
  type FraudAlert,
  type Product,
  type ProfileChangeRequest,
  type ProgramSettings,
  type SmsLog,
  type StockLog,
  type SubAdminPermissions,
  type SubAdminUser,
  type SupportTicket,
  type UserRole,
  type Expense,
} from './types';
import {
  generateCardNumber,
  generateQrToken,
  normalizeBdPhone,
  normalizeDigits,
  normalizeEmail,
} from './utils/helpers';
import { hashPasswordOnServer, verifyPasswordOnServer } from './services/gateway';
import {
  registerFcmPushToken,
  subscribeForegroundFcmMessages,
} from './services/fcmPushService';
import { mergeAuditLogs, readLocalAuditLogs, recordAuditLog } from './services/auditService';
import { mergeBackupHistory, readLocalBackupHistory } from './services/backupService';
import { mergeFraudAlerts, readLocalFraudAlerts } from './services/fraudDetectionService';
import {
  mergeProfileChangeRequests,
  mergeSupportTickets,
  readCitizenOfflineSnapshot,
  readLocalProfileChangeRequests,
  readLocalSupportTickets,
  saveCitizenOfflineSnapshot,
} from './services/citizenWorkflowService';
import {
  applyLocalProductMeta,
  applyLocalScheduleMeta,
  mergeBeneficiaryLimits,
  mergeBeneficiaryUsage,
  mergeStockLogs,
  readLocalBeneficiaryLimits,
  readLocalBeneficiaryUsage,
  readLocalStockLogsExt,
} from './services/inventoryLimitService';
import { cacheOfflineVerificationData } from './hooks/useOfflineScanQueue';
import { BrandMark } from './components/BrandMark';
import { CitizenPortal, type CitizenTab } from './components/CitizenPortal';
import { OfflineIndicator } from './components/OfflineIndicator';
import { StaffDashboard, type StaffTab } from './components/StaffDashboard';
import { SubAdminDashboard } from './components/SubAdminDashboard';
import {
  readLocalAdminProfileRecord,
  writeLocalAdminProfile,
} from './components/AdminProfileModal';
import {
  VisitLandingPage,
  type CitizenAuthPayload,
} from './components/VisitLandingPage';
import {
  GoogleProfileCompletionModal,
  type GoogleProfileCompletionPayload,
} from './components/GoogleProfileCompletionModal';
import { syncDynamicSeoMeta } from './utils/seo';

function normalizePhoneInput(raw: string): string {
  return normalizeBdPhone(raw);
}

function normalizeAdminName(raw: string): string {
  return raw.replace(/\./g, ' ').replace(/\s+/g, ' ').trim().toUpperCase();
}

function readLocalCitizenAccount(email: string): CitizenAccount | null {
  try {
    const raw = localStorage.getItem(`tcb_citizen_account_${email}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CitizenAccount;
    if (parsed && parsed.ownerEmail === email && parsed.nidNumber && parsed.passwordHash) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function writeLocalCitizenAccount(email: string, account: CitizenAccount): void {
  try {
    localStorage.setItem(`tcb_citizen_account_${email}`, JSON.stringify(account));
  } catch {
    // ignore storage quota errors
  }
}

function writeLocalSubAdminNid(email: string, nidNumber?: string): void {
  if (!email || !nidNumber) return;
  const digits = normalizeDigits(nidNumber).replace(/[^\d]/g, '').trim();
  if (!digits) return;
  try {
    localStorage.setItem(`tcb_subadmin_nid_${email.toLowerCase()}`, digits);
  } catch {
    // ignore storage errors
  }
}

/**
 * Checks whether an NID matches a Google-linked account (Admin, Sub-Admin, or Google-registered
 * citizen) so Google OAuth verification can be invoked synchronously inside the click gesture
 * without triggering strict browser popup blockers. Never grants access on its own — full
 * Google OAuth + Firestore role & profile verification still run inside onAuthStateChanged.
 */
function isKnownGoogleLinkedNid(cleanNid: string): boolean {
  if (!cleanNid) return false;
  let hasBootstrappedOverride = false;
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (!key) continue;
      if (key.startsWith('tcb_admin_profile_')) {
        const emailSuffix = key.slice('tcb_admin_profile_'.length).toLowerCase();
        const raw = localStorage.getItem(key);
        if (!raw) continue;
        try {
          const parsed = JSON.parse(raw) as {
            profile?: { nidNumber?: string };
            nidNumber?: string;
          };
          const cachedNid = normalizeDigits(parsed?.profile?.nidNumber || parsed?.nidNumber || '')
            .replace(/[^\d]/g, '')
            .trim();
          if (emailSuffix === BOOTSTRAPPED_ADMIN_EMAIL && cachedNid) {
            hasBootstrappedOverride = true;
          }
          if (cachedNid && cachedNid === cleanNid) return true;
        } catch {
          // ignore malformed cache entry
        }
      } else if (key.startsWith('tcb_subadmin_nid_')) {
        const cachedNid = normalizeDigits(localStorage.getItem(key) || '')
          .replace(/[^\d]/g, '')
          .trim();
        if (cachedNid && cachedNid === cleanNid) return true;
      } else if (key.startsWith('tcb_citizen_account_')) {
        const emailSuffix = key.slice('tcb_citizen_account_'.length).toLowerCase();
        if (isCitizenNidAccountKey(emailSuffix) || isPhoneOnlyAccountKey(emailSuffix)) {
          continue;
        }
        const raw = localStorage.getItem(key);
        if (!raw) continue;
        try {
          const parsed = JSON.parse(raw) as { nidNumber?: string };
          const cachedNid = normalizeDigits(parsed?.nidNumber || '')
            .replace(/[^\d]/g, '')
            .trim();
          if (cachedNid && cachedNid === cleanNid) return true;
        } catch {
          // ignore malformed cache entry
        }
      }
    }
  } catch {
    // ignore storage access errors
  }
  return !hasBootstrappedOverride && cleanNid === BOOTSTRAPPED_ADMIN_PROFILE.nidNumber;
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [role, setRole] = useState<UserRole>('citizen');
  const [roleLoading, setRoleLoading] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [formLoading, setFormLoading] = useState(false);
  const [profileCompletionBusy, setProfileCompletionBusy] = useState(false);
  const [needsGoogleProfileCompletion, setNeedsGoogleProfileCompletion] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authCardMode, setAuthCardMode] = useState<'signup' | 'login'>('signup');
  const [citizenAccount, setCitizenAccount] = useState<CitizenAccount | null>(null);

  const pendingCitizenAuthRef = useRef<CitizenAuthPayload | null>(null);

  // Shared Firestore state
  const [settings, setSettings] = useState<ProgramSettings>(DEFAULT_SETTINGS);
  const [products, setProducts] = useState<Product[]>([]);
  const [schedules, setSchedules] = useState<DistributionSchedule[]>([]);

  // Citizen-specific state
  const [myBeneficiariesByUid, setMyBeneficiariesByUid] = useState<Beneficiary[]>([]);
  const [myBeneficiariesByEmail, setMyBeneficiariesByEmail] = useState<Beneficiary[]>([]);
  const [myDistByUid, setMyDistByUid] = useState<DistributionRecord[]>([]);
  const [myDistByEmail, setMyDistByEmail] = useState<DistributionRecord[]>([]);
  const [broadcastNotifs, setBroadcastNotifs] = useState<AppNotification[]>([]);
  const [personalNotifs, setPersonalNotifs] = useState<AppNotification[]>([]);
  const [citizenTab, setCitizenTab] = useState<CitizenTab>('home');

  // Staff-specific state
  const [allBeneficiaries, setAllBeneficiaries] = useState<Beneficiary[]>([]);
  const [allDistributions, setAllDistributions] = useState<DistributionRecord[]>([]);
  const [allNotifications, setAllNotifications] = useState<AppNotification[]>([]);
  const [stockLogs, setStockLogs] = useState<StockLog[]>([]);
  const [smsLogs, setSmsLogs] = useState<SmsLog[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [subAdmins, setSubAdmins] = useState<SubAdminUser[]>([]);
  const [firestoreAuditLogs, setFirestoreAuditLogs] = useState<AuditLogEntry[]>([]);
  const [firestoreTickets, setFirestoreTickets] = useState<SupportTicket[]>([]);
  const [firestoreProfileReqs, setFirestoreProfileReqs] = useState<ProfileChangeRequest[]>([]);
  const [firestoreBeneficiaryLimits, setFirestoreBeneficiaryLimits] = useState<
    BeneficiaryLimitConfig[]
  >([]);
  const [firestoreBeneficiaryUsage, setFirestoreBeneficiaryUsage] = useState<
    BeneficiaryMonthlyUsage[]
  >([]);
  const [firestoreFraudAlerts, setFirestoreFraudAlerts] = useState<FraudAlert[]>([]);
  const [firestoreBackupHistory, setFirestoreBackupHistory] = useState<BackupHistoryEntry[]>([]);
  const [workflowTick, setWorkflowTick] = useState(0);
  const [inventoryTick, setInventoryTick] = useState(0);
  const [localAuditTick, setLocalAuditTick] = useState(0);
  const [securityTick, setSecurityTick] = useState(0);
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [adminProfile, setAdminProfile] = useState<AdminProfile | null>(null);
  const [subAdminProfile, setSubAdminProfile] = useState<{
    name: string;
    nidNumber?: string;
    phone?: string;
    assignedWard: string;
    dealerName?: string;
    beneficiaryQuota?: number;
    stockQuotaNote?: string;
    isSuspended?: boolean;
    permissions: SubAdminPermissions;
  } | null>(null);
  const [previewSubAdmin, setPreviewSubAdmin] = useState(false);
  const [previewCitizen, setPreviewCitizen] = useState(false);
  const [staffTab, setStaffTab] = useState<StaffTab>('overview');

  const formatAuthError = (err: unknown): string => {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code || '')
        : '';
    const message = err instanceof Error ? err.message : String(err || '');
    const host = typeof window !== 'undefined' ? window.location.hostname : '';

    if (code === 'auth/unauthorized-domain') {
      return `এই ডোমেইন (${host}) Firebase-এ অনুমোদিত নয়। Firebase Console > Authentication > Settings > Authorized domains-এ গিয়ে "${host}" যুক্ত করুন।`;
    }
    if (code === 'auth/operation-not-allowed') {
      return 'Firebase Console > Authentication > Sign-in method-এ Google provider চালু করা নেই। অনুগ্রহ করে Google Sign-In চালু করুন।';
    }
    if (code === 'auth/popup-blocked') {
      return 'ব্রাউজার পপ-আপ ব্লক করেছে। অ্যাড্রেস বারের Pop-up blocked আইকনে ক্লিক করে "Always allow pop-ups" চালু করে পুনরায় Google লগইন বাটনে ক্লিক করুন।';
    }
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      return 'লগইন পপ-আপ বন্ধ করা হয়েছে। পুনরায় "Google দিয়ে লগইন করুন" বাটনে ক্লিক করুন।';
    }
    if (code === 'auth/network-request-failed') {
      return 'ইন্টারনেট বা Firebase সার্ভারের সাথে সংযোগ স্থাপন করা যায়নি। নেটওয়ার্ক যাচাই করে পুনরায় চেষ্টা করুন।';
    }
    if (code === 'auth/web-storage-unsupported') {
      return 'ব্রাউজারে Cookies / Storage বন্ধ আছে। অনুগ্রহ করে Cookies অনুমতি দিয়ে পুনরায় চেষ্টা করুন।';
    }
    if (code === 'auth/internal-error' || code === 'auth/invalid-api-key' || code === 'auth/app-not-authorized') {
      return `Firebase Auth ত্রুটি (${code})। অনুগ্রহ করে পেজটি Hard Refresh (Ctrl+Shift+R) করে আবার চেষ্টা করুন এবং Firebase Authorized domains ("${host}") যাচাই করুন।`;
    }
    return `লগইন সম্পন্ন হয়নি (${code || message || 'অজানা ত্রুটি'})। অনুগ্রহ করে ব্রাউজারে পপ-আপ অনুমতি দিয়ে পুনরায় চেষ্টা করুন।`;
  };

  // Startup connection validation & pending redirect auth cleanup
  useEffect(() => {
    testConnection();
    resolveGoogleRedirectResult()
      .then(({ result, wasPending }) => {
        if (wasPending && !result && !auth.currentUser) {
          setAuthError(
            'অনুগ্রহ করে ব্রাউজারে পপ-আপ অনুমতি দিয়ে সরাসরি "Google দিয়ে লগইন করুন" বাটনে ক্লিক করুন।'
          );
        }
      })
      .catch((err: unknown) => {
        setAuthError(formatAuthError(err));
      });

    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Auth listener, Role Resolution & Citizen Onboarding Gate (Separate Google + Simple NID/Phone)
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (firebaseUser) => {
      const identityKey = getUserIdentityKey(firebaseUser);
      if (!firebaseUser || !identityKey) {
        setUser(null);
        setRole('citizen');
        setCitizenAccount(null);
        setAdminProfile(null);
        setSubAdminProfile(null);
        setNeedsGoogleProfileCompletion(false);
        setPreviewSubAdmin(false);
        setPreviewCitizen(false);
        setAuthReady(true);
        setRoleLoading(false);
        return;
      }

      setRoleLoading(true);
      const email = identityKey;
      const hasVerifiedEmail = Boolean(firebaseUser.email && firebaseUser.emailVerified);
      const verifiedPhone11 = getVerifiedBdPhone(firebaseUser);
      let resolvedRole: UserRole = 'citizen';
      let resolvedAdminProfile: AdminProfile | null = null;
      let resolvedSubAdmin: typeof subAdminProfile = null;

      try {
        let adminDocData: Partial<AdminProfile> | null = null;
        // Strict RBAC: Admin / Sub-Admin privileges require verified Google email
        if (hasVerifiedEmail) {
          try {
            const adminDoc = await getDoc(doc(db, 'admins', email));
            if (adminDoc.exists()) {
              adminDocData = adminDoc.data() as Partial<AdminProfile>;
            }
          } catch {
            // Non-fatal for bootstrapped admin
          }
        }

        if (hasVerifiedEmail && (email === BOOTSTRAPPED_ADMIN_EMAIL || adminDocData)) {
          resolvedRole = 'admin';
          let savedAccData: Partial<CitizenAccount> | null = null;
          try {
            const accSnap = await getDoc(doc(db, 'citizenAccounts', email));
            if (accSnap.exists()) {
              savedAccData = accSnap.data() as Partial<CitizenAccount>;
            }
          } catch {
            // ignore optional lookup errors
          }
          const localRecord = readLocalAdminProfileRecord(email);
          const localAdmin = localRecord?.profile || null;
          const isBootstrapped = email === BOOTSTRAPPED_ADMIN_EMAIL;

          const adminUpdatedAtMs = adminDocData?.updatedAt?.toMillis?.() ?? 0;
          const accUpdatedAtMs = savedAccData?.updatedAt?.toMillis?.() ?? 0;
          const localUpdatedAtMs = localRecord?.localUpdatedAtMs ?? 0;

          // Respect whichever source was saved most recently so edited Name/NID/Phone/details
          // never revert on reload even before updated firestore.rules are published.
          const preferAccOverAdmin = Boolean(savedAccData) && accUpdatedAtMs > adminUpdatedAtMs;
          const preferLocalOverAdmin =
            Boolean(localAdmin) &&
            localRecord?.syncedToFirestore === false &&
            localUpdatedAtMs > adminUpdatedAtMs;

          const resolvedName =
            (preferLocalOverAdmin ? localAdmin?.name : undefined) ||
            (preferAccOverAdmin ? savedAccData?.nidName : undefined) ||
            adminDocData?.name ||
            savedAccData?.nidName ||
            localAdmin?.name ||
            (isBootstrapped
              ? BOOTSTRAPPED_ADMIN_PROFILE.name
              : firebaseUser.displayName || 'অ্যাডমিন');

          const rawNid =
            (preferLocalOverAdmin ? localAdmin?.nidNumber : undefined) ||
            (preferAccOverAdmin ? savedAccData?.nidNumber : undefined) ||
            adminDocData?.nidNumber ||
            savedAccData?.nidNumber ||
            localAdmin?.nidNumber ||
            (isBootstrapped ? BOOTSTRAPPED_ADMIN_PROFILE.nidNumber : '');

          const rawPhone =
            (preferLocalOverAdmin ? localAdmin?.phone : undefined) ||
            (preferAccOverAdmin ? savedAccData?.phone : undefined) ||
            adminDocData?.phone ||
            savedAccData?.phone ||
            localAdmin?.phone ||
            (isBootstrapped ? BOOTSTRAPPED_ADMIN_PROFILE.phone : '');

          const pickExtra = <K extends keyof AdminProfile>(key: K): string => {
            const localVal = typeof localAdmin?.[key] === 'string' ? (localAdmin[key] as string) : undefined;
            const docVal = typeof adminDocData?.[key] === 'string' ? (adminDocData[key] as string) : undefined;
            if (preferLocalOverAdmin && localVal !== undefined) return localVal;
            if (docVal !== undefined) return docVal;
            if (localVal !== undefined) return localVal;
            return '';
          };

          resolvedAdminProfile = {
            email,
            name: resolvedName,
            nidNumber: rawNid ? normalizeDigits(rawNid).replace(/[^\d]/g, '').trim() : undefined,
            phone: rawPhone ? normalizePhoneInput(rawPhone) : undefined,
            altPhone: pickExtra('altPhone'),
            designation: pickExtra('designation') || 'সুপার অ্যাডমিন',
            fatherName: pickExtra('fatherName'),
            motherName: pickExtra('motherName'),
            dateOfBirth: pickExtra('dateOfBirth'),
            bloodGroup: pickExtra('bloodGroup'),
            contactEmail: pickExtra('contactEmail'),
            officeName: pickExtra('officeName'),
            address: pickExtra('address'),
            bio: pickExtra('bio'),
            photoUrl: pickExtra('photoUrl'),
          };
          if (adminDocData?.name && !preferLocalOverAdmin && !preferAccOverAdmin) {
            writeLocalAdminProfile(email, resolvedAdminProfile, {
              syncedToFirestore: true,
              updatedAtMs: adminUpdatedAtMs || Date.now(),
            });
          }
        } else if (hasVerifiedEmail) {
          const subAdminDoc = await getDoc(doc(db, 'subAdmins', email));
          if (subAdminDoc.exists()) {
            const data = subAdminDoc.data() as Partial<SubAdminUser>;
            if (data.isSuspended === true) {
              setAuthError(
                'আপনার সাব-অ্যাডমিন অ্যাকাউন্টটি অ্যাডমিন কর্তৃক সাময়িকভাবে স্থগিত (Suspended) করা হয়েছে। অনুগ্রহ করে অ্যাডমিনের সাথে যোগাযোগ করুন।'
              );
              await signOutUser();
              setSubAdminProfile(null);
              setCitizenAccount(null);
              setUser(null);
              return;
            }
            resolvedRole = 'sub_admin';
            resolvedSubAdmin = {
              name: data.name || firebaseUser.displayName || 'সাব-অ্যাডমিন অফিসার',
              nidNumber: data.nidNumber
                ? normalizeDigits(data.nidNumber).replace(/[^\d]/g, '').trim()
                : undefined,
              phone: data.phone ? normalizePhoneInput(data.phone) : undefined,
              assignedWard: data.assignedWard || 'ইউনিট / ওয়ার্ড ০১',
              dealerName: data.dealerName,
              beneficiaryQuota: data.beneficiaryQuota,
              stockQuotaNote: data.stockQuotaNote,
              isSuspended: false,
              permissions: {
                ...DEFAULT_SUB_ADMIN_PERMISSIONS,
                ...(data.permissions || {}),
              },
            };
            writeLocalSubAdminNid(email, resolvedSubAdmin.nidNumber);
          }
        }

        if (resolvedRole === 'admin' || resolvedRole === 'sub_admin') {
          const pendingStaffAuth = pendingCitizenAuthRef.current;
          pendingCitizenAuthRef.current = null;
          let staffAccountRecord: CitizenAccount | null = null;

          if (pendingStaffAuth) {
            const cleanName = pendingStaffAuth.nidName.trim();
            const cleanNid = pendingStaffAuth.nidNumber
              ? normalizeDigits(pendingStaffAuth.nidNumber).replace(/[^\d]/g, '').trim()
              : '';
            const cleanPhone = normalizePhoneInput(pendingStaffAuth.phone);
            const rawPassword = pendingStaffAuth.password.trim();
            const normalizedPwd = normalizeDigits(rawPassword);

            let existingStaffAcc: Partial<CitizenAccount> | null = null;
            try {
              const existingAccSnap = await getDoc(doc(db, 'citizenAccounts', email));
              if (existingAccSnap.exists()) {
                existingStaffAcc = existingAccSnap.data() as Partial<CitizenAccount>;
              }
            } catch {
              existingStaffAcc = readLocalCitizenAccount(email);
            }

            const verifyStaffPassword = async (expectedPhone?: string): Promise<boolean> => {
              if (expectedPhone) {
                const normExpected = normalizePhoneInput(expectedPhone);
                if (
                  rawPassword === normExpected ||
                  normalizedPwd === normExpected ||
                  normalizePhoneInput(rawPassword) === normExpected
                ) {
                  return true;
                }
              }
              if (existingStaffAcc?.passwordHash) {
                const staffVerifyToken = await firebaseUser.getIdToken();
                const check = await verifyPasswordOnServer(
                  rawPassword,
                  existingStaffAcc.passwordHash,
                  staffVerifyToken
                );
                if (check.ok && check.valid) return true;
                if (normalizedPwd !== rawPassword) {
                  const checkNorm = await verifyPasswordOnServer(
                    normalizedPwd,
                    existingStaffAcc.passwordHash,
                    staffVerifyToken
                  );
                  if (checkNorm.ok && checkNorm.valid) return true;
                }
                return false;
              }
              return !expectedPhone && rawPassword.length >= 6;
            };

            if (resolvedRole === 'admin' && resolvedAdminProfile) {
              const mismatched: string[] = [];
              if (
                resolvedAdminProfile.name &&
                normalizeAdminName(cleanName) !== normalizeAdminName(resolvedAdminProfile.name)
              ) {
                mismatched.push('নাম');
              }
              if (
                cleanNid &&
                resolvedAdminProfile.nidNumber &&
                cleanNid !== resolvedAdminProfile.nidNumber
              ) {
                mismatched.push('NID নম্বর');
              }
              if (resolvedAdminProfile.phone && cleanPhone !== resolvedAdminProfile.phone) {
                mismatched.push('মোবাইল নম্বর');
              }
              const pwdOk = await verifyStaffPassword(resolvedAdminProfile.phone);
              if (!pwdOk) {
                mismatched.push('পাসওয়ার্ড');
              }

              if (mismatched.length > 0) {
                setAuthError(
                  `অ্যাডমিন অ্যাকাউন্টের ${mismatched.join(', ')} সঠিক নয়! অনুগ্রহ করে অ্যাডমিনের সঠিক তথ্য দিয়ে চেষ্টা করুন।`
                );
                await signOutUser();
                setAdminProfile(null);
                setCitizenAccount(null);
                setUser(null);
                return;
              }
            } else if (resolvedRole === 'sub_admin' && resolvedSubAdmin) {
              const mismatched: string[] = [];
              if (
                resolvedSubAdmin.name &&
                normalizeAdminName(cleanName) !== normalizeAdminName(resolvedSubAdmin.name)
              ) {
                mismatched.push('নাম');
              }
              if (
                cleanNid &&
                resolvedSubAdmin.nidNumber &&
                cleanNid !== resolvedSubAdmin.nidNumber
              ) {
                mismatched.push('NID নম্বর');
              }
              if (resolvedSubAdmin.phone && cleanPhone !== resolvedSubAdmin.phone) {
                mismatched.push('মোবাইল নম্বর');
              }
              const pwdOk = await verifyStaffPassword(resolvedSubAdmin.phone);
              if (!pwdOk) {
                mismatched.push('পাসওয়ার্ড');
              }

              if (mismatched.length > 0) {
                setAuthError(
                  `সাব-অ্যাডমিন অ্যাকাউন্টের ${mismatched.join(', ')} মেলেনি! অনুগ্রহ করে অ্যাডমিন কর্তৃক নিবন্ধিত সঠিক তথ্য দিয়ে লগইন করুন।`
                );
                await signOutUser();
                setCitizenAccount(null);
                setUser(null);
                return;
              }
            }

            const resolvedStaffNid =
              cleanNid ||
              (resolvedRole === 'admin'
                ? resolvedAdminProfile?.nidNumber
                : resolvedSubAdmin?.nidNumber) ||
              existingStaffAcc?.nidNumber ||
              '0000000000';

            const shouldHashStaffPwd =
              pendingStaffAuth.intent === 'signup' || !existingStaffAcc?.passwordHash;
            let staffPasswordHash = existingStaffAcc?.passwordHash || '';
            if (shouldHashStaffPwd) {
              const staffHashToken = await firebaseUser.getIdToken();
              const hashRes = await hashPasswordOnServer(rawPassword, staffHashToken);
              if (hashRes.ok && hashRes.passwordHash) {
                staffPasswordHash = hashRes.passwordHash;
              }
            }

            staffAccountRecord = {
              id: email,
              ownerUid: firebaseUser.uid,
              ownerEmail: email,
              nidName: cleanName,
              nidNumber: resolvedStaffNid,
              phone: cleanPhone,
              passwordHash: staffPasswordHash,
            };

            if (staffAccountRecord.passwordHash && shouldHashStaffPwd) {
              try {
                if (existingStaffAcc) {
                  await updateDoc(doc(db, 'citizenAccounts', email), {
                    nidName: staffAccountRecord.nidName,
                    nidNumber: staffAccountRecord.nidNumber,
                    phone: staffAccountRecord.phone,
                    passwordHash: staffAccountRecord.passwordHash,
                    updatedAt: serverTimestamp(),
                  });
                } else {
                  await setDoc(doc(db, 'citizenAccounts', email), {
                    ownerUid: staffAccountRecord.ownerUid,
                    ownerEmail: staffAccountRecord.ownerEmail,
                    nidName: staffAccountRecord.nidName,
                    nidNumber: staffAccountRecord.nidNumber,
                    phone: staffAccountRecord.phone,
                    passwordHash: staffAccountRecord.passwordHash,
                    createdAt: serverTimestamp(),
                    updatedAt: serverTimestamp(),
                  });
                }
              } catch (saveErr) {
                console.warn('Firestore staff citizenAccounts save fallback:', saveErr);
              }
              writeLocalCitizenAccount(email, staffAccountRecord);
            }
          }

          if (pendingStaffAuth) {
            void recordAuditLog({
              category: 'login',
              action: resolvedRole === 'admin' ? 'অ্যাডমিন লগইন' : 'সাব-অ্যাডমিন লগইন',
              details: `${resolvedRole === 'admin' ? resolvedAdminProfile?.name || email : resolvedSubAdmin?.name || email} প্যানেলে প্রবেশ করেছেন`,
              actorEmail: email,
              actorRole: resolvedRole,
            }).then(() => setLocalAuditTick((t) => t + 1));
          }

          setAuthError(null);
          setRole(resolvedRole);
          setNeedsGoogleProfileCompletion(false);
          setAdminProfile(resolvedRole === 'admin' ? resolvedAdminProfile : null);
          setSubAdminProfile(resolvedSubAdmin);
          setCitizenAccount(staffAccountRecord);
          setUser(firebaseUser);
          return;
        }

        // Citizen path: simple standalone NID + Phone Sign Up / Login OR separate direct Google login
        const isNidPasswordUser = isCitizenNidAccountKey(email);
        const pendingAuth = pendingCitizenAuthRef.current;

        if (pendingAuth) {
          pendingCitizenAuthRef.current = null;
          const cleanName = pendingAuth.nidName.trim();
          const cleanPhone = normalizePhoneInput(pendingAuth.phone);
          const rawPassword = pendingAuth.password.trim() || cleanPhone;
          const normalizedPwd = normalizeDigits(rawPassword);
          const cleanNidInput = pendingAuth.nidNumber
            ? normalizeDigits(pendingAuth.nidNumber).replace(/[^\d]/g, '').trim()
            : '';
          const isPhoneVerified = Boolean(verifiedPhone11 && verifiedPhone11 === cleanPhone);

          if (isNidPasswordUser && cleanNidInput && buildCitizenNidEmail(cleanNidInput) !== email) {
            setAuthError('NID নম্বরের সাথে অ্যাকাউন্টের তথ্য মেলেনি। অনুগ্রহ করে পুনরায় চেষ্টা করুন।');
            await signOutUser();
            setCitizenAccount(null);
            setUser(null);
            return;
          }

          if (!hasVerifiedEmail && !isNidPasswordUser && !isPhoneVerified) {
            setAuthError('অ্যাকাউন্ট যাচাই করা যায়নি। অনুগ্রহ করে পুনরায় চেষ্টা করুন।');
            await signOutUser();
            setCitizenAccount(null);
            setUser(null);
            return;
          }

          if (pendingAuth.intent === 'signup') {
            const cleanNid = cleanNidInput;
            const cleanFather = (pendingAuth.fatherName || '').trim();
            const cleanMother = (pendingAuth.motherName || '').trim();

            if (!cleanNid || ![10, 13, 17].includes(cleanNid.length)) {
              setAuthError('সঠিক ১০, ১৩ অথবা ১৭ সংখ্যার জাতীয় পরিচয়পত্র (NID) নম্বর দিন।');
              await signOutUser();
              setCitizenAccount(null);
              setUser(null);
              return;
            }

            if (rawPassword.length < 6) {
              setAuthError('সঠিক ১১ ডিজিটের মোবাইল নম্বর দিন (মোবাইল নম্বরই পাসওয়ার্ড)।');
              await signOutUser();
              setCitizenAccount(null);
              setUser(null);
              return;
            }

            // Hash password strictly on the server (scrypt); never store plain-text password
            const signupIdToken = await firebaseUser.getIdToken();
            const hashRes = await hashPasswordOnServer(rawPassword, signupIdToken);
            if (!hashRes.ok || !hashRes.passwordHash) {
              if (isNidPasswordUser) {
                try {
                  await firebaseUser.delete();
                } catch {
                  // ignore cleanup error
                }
              }
              setAuthError(
                hashRes.error
                  ? `তথ্য নিরাপদভাবে সংরক্ষণ করা যায়নি: ${hashRes.error}`
                  : 'তথ্য নিরাপদভাবে সংরক্ষণ করা যায়নি। অনুগ্রহ করে ইন্টারনেট সংযোগ যাচাই করে পুনরায় Sign Up করুন।'
              );
              await signOutUser();
              setCitizenAccount(null);
              setUser(null);
              return;
            }

            // 1. Check if this citizen already exists in /beneficiaries (including Admin/Sub-Admin registered records)
            let matchedBeneficiaryExists = false;
            let nidBlockedByExistingOwner = false;

            // 1a. Try direct lookup by NID (succeeds if already linked to this account)
            try {
              const directBenSnap = await getDoc(doc(db, 'beneficiaries', cleanNid));
              if (directBenSnap.exists()) {
                const benData = directBenSnap.data() as Partial<Beneficiary>;
                if (benData.ownerUid === '' && benData.ownerEmail === '') {
                  try {
                    await updateDoc(doc(db, 'beneficiaries', cleanNid), {
                      ownerUid: firebaseUser.uid,
                      ownerEmail: email,
                      phone: cleanPhone,
                      phoneVerified: isPhoneVerified,
                      updatedAt: serverTimestamp(),
                    });
                    matchedBeneficiaryExists = true;
                  } catch {
                    // fall through to 1b
                  }
                } else {
                  matchedBeneficiaryExists = true;
                  const patch: Record<string, unknown> = {};
                  if (benData.ownerUid !== firebaseUser.uid) patch.ownerUid = firebaseUser.uid;
                  if (isPhoneVerified && benData.phoneVerified !== true) patch.phoneVerified = true;
                  if (Object.keys(patch).length > 0) {
                    patch.updatedAt = serverTimestamp();
                    try {
                      await updateDoc(doc(db, 'beneficiaries', cleanNid), patch);
                    } catch {
                      // non-fatal
                    }
                  }
                }
              }
            } catch {
              // Permission denied when record is staff-registered with empty ownerUid/ownerEmail -> try atomic claim next
            }

            // 1b. Try claiming an unclaimed Admin/Sub-Admin registered record using matching NID + Phone
            if (!matchedBeneficiaryExists) {
              try {
                await updateDoc(doc(db, 'beneficiaries', cleanNid), {
                  ownerUid: firebaseUser.uid,
                  ownerEmail: email,
                  phone: cleanPhone,
                  phoneVerified: isPhoneVerified,
                  updatedAt: serverTimestamp(),
                });
                matchedBeneficiaryExists = true;
              } catch {
                // Either NID does not exist in DB yet, or belongs to another citizen / different phone
              }
            }

            // 1c. Check any beneficiary already linked to this identityKey or uid
            if (!matchedBeneficiaryExists) {
              try {
                const benByEmail = await getDocs(
                  query(collection(db, 'beneficiaries'), where('ownerEmail', '==', email), limit(1))
                );
                if (!benByEmail.empty) {
                  matchedBeneficiaryExists = true;
                  const d = benByEmail.docs[0];
                  const benData = d.data() as Partial<Beneficiary>;
                  if (benData.ownerUid !== firebaseUser.uid) {
                    try {
                      await updateDoc(d.ref, {
                        ownerUid: firebaseUser.uid,
                        updatedAt: serverTimestamp(),
                      });
                    } catch {
                      // non-fatal
                    }
                  }
                }
              } catch {
                // ignore query errors
              }
            }

            if (!matchedBeneficiaryExists) {
              try {
                const benByUid = await getDocs(
                  query(collection(db, 'beneficiaries'), where('ownerUid', '==', firebaseUser.uid), limit(1))
                );
                if (!benByUid.empty) {
                  matchedBeneficiaryExists = true;
                }
              } catch {
                // ignore query errors
              }
            }

            // 1d. Auto-submit Pending Registration Request with the Sign Up data when no record exists yet
            if (!matchedBeneficiaryExists && cleanFather && cleanMother) {
              try {
                await setDoc(doc(db, 'beneficiaries', cleanNid), {
                  cardNumber: generateCardNumber(cleanNid),
                  qrToken: generateQrToken(),
                  name: cleanName,
                  fatherName: cleanFather,
                  motherName: cleanMother,
                  nidNumber: cleanNid,
                  phone: cleanPhone,
                  phoneVerified: isPhoneVerified,
                  ownerUid: firebaseUser.uid,
                  ownerEmail: email,
                  status: 'pending',
                  registeredBy: 'citizen',
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                });
                matchedBeneficiaryExists = true;
              } catch (createErr: unknown) {
                const errCode =
                  typeof createErr === 'object' && createErr !== null && 'code' in createErr
                    ? String((createErr as { code?: unknown }).code || '')
                    : '';
                if (errCode === 'permission-denied') {
                  nidBlockedByExistingOwner = true;
                }
              }
            }

            // Prevent squatting a pre-registered NID when claim + create both fail with permission-denied
            if (isNidPasswordUser && !matchedBeneficiaryExists && nidBlockedByExistingOwner) {
              try {
                await firebaseUser.delete();
              } catch {
                // ignore cleanup error
              }
              setAuthError(
                'এই NID নম্বরটি সংরক্ষণ করা যায়নি — এটি ইতিমধ্যে অন্য মোবাইল নম্বর বা Google অ্যাকাউন্টের সাথে যুক্ত থাকতে পারে, অথবা নতুন Firestore Rules এখনো পাবলিশ হয়নি। সঠিক নিবন্ধিত নম্বর দিয়ে চেষ্টা করুন অথবা Google দিয়ে লগইন করুন।'
              );
              await signOutUser();
              setCitizenAccount(null);
              setUser(null);
              return;
            }

            // 2. Store credentials with salted server-side password hash in /citizenAccounts/{identityKey}
            const accountRecord: CitizenAccount = {
              id: email,
              ownerUid: firebaseUser.uid,
              ownerEmail: email,
              nidName: cleanName,
              nidNumber: cleanNid,
              phone: cleanPhone,
              phoneVerified: isPhoneVerified,
              passwordHash: hashRes.passwordHash,
            };

            try {
              const existingAccSnap = await getDoc(doc(db, 'citizenAccounts', email));
              if (existingAccSnap.exists()) {
                await updateDoc(doc(db, 'citizenAccounts', email), {
                  nidName: accountRecord.nidName,
                  nidNumber: accountRecord.nidNumber,
                  phone: accountRecord.phone,
                  phoneVerified: isPhoneVerified,
                  passwordHash: accountRecord.passwordHash,
                  updatedAt: serverTimestamp(),
                });
              } else {
                await setDoc(doc(db, 'citizenAccounts', email), {
                  ownerUid: accountRecord.ownerUid,
                  ownerEmail: accountRecord.ownerEmail,
                  nidName: accountRecord.nidName,
                  nidNumber: accountRecord.nidNumber,
                  phone: accountRecord.phone,
                  phoneVerified: isPhoneVerified,
                  passwordHash: accountRecord.passwordHash,
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                });
              }
            } catch (saveErr) {
              console.warn('Firestore citizenAccounts save fallback:', saveErr);
            }
            writeLocalCitizenAccount(email, accountRecord);

            setAuthError(null);
            setNeedsGoogleProfileCompletion(false);
            setRole('citizen');
            setSubAdminProfile(null);
            setCitizenAccount(accountRecord);
            setCitizenTab(matchedBeneficiaryExists ? 'home' : 'profile');
            setUser(firebaseUser);
            return;
          }

          // Simple Verified Citizen Login: NID Name + NID Number + Registered Mobile Number (as password)
          let existingAcc: CitizenAccount | null = null;
          let accPermissionDenied = false;
          try {
            const accSnap = await getDoc(doc(db, 'citizenAccounts', email));
            if (accSnap.exists()) {
              existingAcc = {
                id: accSnap.id,
                ...(accSnap.data() as Omit<CitizenAccount, 'id'>),
              };
            }
          } catch {
            accPermissionDenied = true;
          }
          if (!existingAcc && accPermissionDenied) {
            existingAcc = readLocalCitizenAccount(email);
          }

          let linkedBeneficiary: Beneficiary | null = null;
          try {
            const benByEmail = await getDocs(
              query(collection(db, 'beneficiaries'), where('ownerEmail', '==', email), limit(1))
            );
            if (!benByEmail.empty) {
              const d = benByEmail.docs[0];
              linkedBeneficiary = { id: d.id, ...(d.data() as Omit<Beneficiary, 'id'>) };
            } else {
              const benByUid = await getDocs(
                query(collection(db, 'beneficiaries'), where('ownerUid', '==', firebaseUser.uid), limit(1))
              );
              if (!benByUid.empty) {
                const d = benByUid.docs[0];
                linkedBeneficiary = { id: d.id, ...(d.data() as Omit<Beneficiary, 'id'>) };
              }
            }
          } catch {
            // ignore query error
          }

          // If this is a standalone NID account whose staff-registered card isn't claimed yet, try atomic claim
          if (!linkedBeneficiary && isNidPasswordUser && cleanNidInput) {
            try {
              await updateDoc(doc(db, 'beneficiaries', cleanNidInput), {
                ownerUid: firebaseUser.uid,
                ownerEmail: email,
                phone: cleanPhone,
                updatedAt: serverTimestamp(),
              });
              const claimedSnap = await getDoc(doc(db, 'beneficiaries', cleanNidInput));
              if (claimedSnap.exists()) {
                linkedBeneficiary = {
                  id: claimedSnap.id,
                  ...(claimedSnap.data() as Omit<Beneficiary, 'id'>),
                };
              }
            } catch {
              // ignore if no unclaimed staff card matches
            }
          }

          if (!existingAcc && !linkedBeneficiary) {
            if (isNidPasswordUser) {
              // Auth account already verified NID + phone password on Firebase Auth, let citizen see profile tab
              const fallbackName = firebaseUser.displayName || cleanName;
              const loginSeedToken = await firebaseUser.getIdToken();
              const hashRes = await hashPasswordOnServer(cleanPhone, loginSeedToken);
              if (hashRes.ok && hashRes.passwordHash && cleanNidInput) {
                const seededAcc: CitizenAccount = {
                  id: email,
                  ownerUid: firebaseUser.uid,
                  ownerEmail: email,
                  nidName: fallbackName,
                  nidNumber: cleanNidInput,
                  phone: cleanPhone,
                  phoneVerified: false,
                  passwordHash: hashRes.passwordHash,
                };
                existingAcc = seededAcc;
                try {
                  await setDoc(doc(db, 'citizenAccounts', email), {
                    ownerUid: seededAcc.ownerUid,
                    ownerEmail: seededAcc.ownerEmail,
                    nidName: seededAcc.nidName,
                    nidNumber: seededAcc.nidNumber,
                    phone: seededAcc.phone,
                    phoneVerified: false,
                    passwordHash: seededAcc.passwordHash,
                    createdAt: serverTimestamp(),
                    updatedAt: serverTimestamp(),
                  });
                } catch {
                  // non-fatal
                }
                writeLocalCitizenAccount(email, seededAcc);
              }
              setAuthError(null);
              setNeedsGoogleProfileCompletion(false);
              setRole('citizen');
              setSubAdminProfile(null);
              setCitizenAccount(existingAcc);
              setCitizenTab('profile');
              setUser(firebaseUser);
              return;
            }

            setAuthCardMode('signup');
            setAuthError(
              'এই অ্যাকাউন্টটি এখনো নিবন্ধিত নয়। অনুগ্রহ করে আগে Sign Up ট্যাবে গিয়ে নিবন্ধন সম্পন্ন করুন।'
            );
            await signOutUser();
            setCitizenAccount(null);
            setUser(null);
            return;
          }

          const expectedName = linkedBeneficiary?.name || existingAcc?.nidName || '';
          const expectedNid = linkedBeneficiary?.nidNumber || existingAcc?.nidNumber || '';
          const expectedPhone = linkedBeneficiary?.phone || existingAcc?.phone || '';
          const mismatched: string[] = [];

          if (expectedName && normalizeAdminName(cleanName) !== normalizeAdminName(expectedName)) {
            mismatched.push('NID অনুযায়ী নাম');
          }
          if (cleanNidInput && expectedNid && cleanNidInput !== expectedNid) {
            mismatched.push('NID নম্বর');
          }
          if (expectedPhone && cleanPhone !== normalizePhoneInput(expectedPhone)) {
            mismatched.push('নিবন্ধিত মোবাইল নম্বর');
          }

          let passwordValid = false;
          let serverVerifyFailed = false;

          if (isNidPasswordUser && expectedPhone && cleanPhone === normalizePhoneInput(expectedPhone)) {
            // Firebase Auth Email/Password already verified the registered phone password server-side
            passwordValid = true;
          } else if (isPhoneVerified && expectedPhone && cleanPhone === normalizePhoneInput(expectedPhone)) {
            passwordValid = true;
          } else if (existingAcc?.passwordHash) {
            const verifyIdToken = await firebaseUser.getIdToken();
            const res = await verifyPasswordOnServer(
              rawPassword,
              existingAcc.passwordHash,
              verifyIdToken
            );
            if (!res.ok) {
              serverVerifyFailed = true;
            } else if (res.valid) {
              passwordValid = true;
            } else if (normalizedPwd !== rawPassword) {
              const resNorm = await verifyPasswordOnServer(
                normalizedPwd,
                existingAcc.passwordHash,
                verifyIdToken
              );
              if (resNorm.ok && resNorm.valid) {
                passwordValid = true;
              }
            }
          } else if (expectedPhone) {
            const normExpected = normalizePhoneInput(expectedPhone);
            if (
              rawPassword === normExpected ||
              normalizedPwd === normExpected ||
              normalizePhoneInput(rawPassword) === normExpected
            ) {
              passwordValid = true;
            }
          }

          if (serverVerifyFailed) {
            setAuthError(
              'পাসওয়ার্ড যাচাইকরণ সার্ভারে সাময়িক সমস্যা হয়েছে। অনুগ্রহ করে পুনরায় চেষ্টা করুন।'
            );
            await signOutUser();
            setCitizenAccount(null);
            setUser(null);
            return;
          }

          if (!passwordValid) {
            mismatched.push('মোবাইল নম্বর (পাসওয়ার্ড)');
          }

          if (mismatched.length > 0) {
            setAuthError(
              `লগইন ব্যর্থ! আপনার ${mismatched.join(', ')} মেলেনি। অনুগ্রহ করে সঠিক তথ্য দিয়ে পুনরায় চেষ্টা করুন।`
            );
            await signOutUser();
            setCitizenAccount(null);
            setUser(null);
            return;
          }

          if (!existingAcc && linkedBeneficiary && expectedPhone) {
            const normExpected = normalizePhoneInput(expectedPhone);
            const linkedSeedToken = await firebaseUser.getIdToken();
            const hashRes = await hashPasswordOnServer(normExpected, linkedSeedToken);
            if (hashRes.ok && hashRes.passwordHash) {
              const seededAcc: CitizenAccount = {
                id: email,
                ownerUid: firebaseUser.uid,
                ownerEmail: email,
                nidName: linkedBeneficiary.name,
                nidNumber: linkedBeneficiary.nidNumber,
                phone: normExpected,
                phoneVerified: Boolean(linkedBeneficiary.phoneVerified),
                passwordHash: hashRes.passwordHash,
              };
              existingAcc = seededAcc;
              try {
                await setDoc(doc(db, 'citizenAccounts', email), {
                  ownerUid: seededAcc.ownerUid,
                  ownerEmail: seededAcc.ownerEmail,
                  nidName: seededAcc.nidName,
                  nidNumber: seededAcc.nidNumber,
                  phone: seededAcc.phone,
                  phoneVerified: Boolean(linkedBeneficiary.phoneVerified),
                  passwordHash: seededAcc.passwordHash,
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                });
              } catch {
                // non-fatal
              }
            }
          }

          if (existingAcc) {
            writeLocalCitizenAccount(email, existingAcc);
          }

          setAuthError(null);
          setNeedsGoogleProfileCompletion(false);
          setRole('citizen');
          setSubAdminProfile(null);
          setCitizenAccount(existingAcc);
          setCitizenTab(linkedBeneficiary ? 'home' : 'profile');
          setUser(firebaseUser);
          return;
        }

        // Session resume OR separate Direct Google Login button (without filling the form beforehand)
        let existingAccount: CitizenAccount | null = null;
        let firestorePermissionFallback = false;
        try {
          const accSnap = await getDoc(doc(db, 'citizenAccounts', email));
          if (accSnap.exists()) {
            existingAccount = {
              id: accSnap.id,
              ...(accSnap.data() as Omit<CitizenAccount, 'id'>),
            };
            writeLocalCitizenAccount(email, existingAccount);
          }
        } catch {
          firestorePermissionFallback = true;
        }

        if (!existingAccount && firestorePermissionFallback) {
          existingAccount = readLocalCitizenAccount(email);
        }

        let hasBeneficiaryInDb = false;
        try {
          const benSnap = await getDocs(
            query(collection(db, 'beneficiaries'), where('ownerEmail', '==', email), limit(1))
          );
          if (!benSnap.empty) {
            hasBeneficiaryInDb = true;
          } else {
            const benByUid = await getDocs(
              query(collection(db, 'beneficiaries'), where('ownerUid', '==', firebaseUser.uid), limit(1))
            );
            if (!benByUid.empty) {
              hasBeneficiaryInDb = true;
            }
          }
        } catch {
          // ignore query errors
        }

        if (existingAccount || hasBeneficiaryInDb || isNidPasswordUser) {
          setAuthError(null);
          setNeedsGoogleProfileCompletion(false);
          setRole('citizen');
          setSubAdminProfile(null);
          setCitizenAccount(existingAccount);
          setCitizenTab(hasBeneficiaryInDb ? 'home' : 'profile');
          setUser(firebaseUser);
          return;
        }

        // NEW unregistered Google user -> DO NOT sign out! Open simple post-Google profile completion (no SMS OTP).
        if (hasVerifiedEmail) {
          setAuthError(null);
          setRole('citizen');
          setSubAdminProfile(null);
          setCitizenAccount(null);
          setNeedsGoogleProfileCompletion(true);
          setUser(firebaseUser);
          return;
        }

        // Legacy unregistered session without saved account/card -> return cleanly to Sign Up tab
        setAuthCardMode('signup');
        setAuthError(
          'এই অ্যাকাউন্টটির নিবন্ধন এখনো সম্পন্ন হয়নি। অনুগ্রহ করে Sign Up ফর্ম পূরণ করুন।'
        );
        await signOutUser();
        setCitizenAccount(null);
        setNeedsGoogleProfileCompletion(false);
        setUser(null);
      } catch {
        if (hasVerifiedEmail && email === BOOTSTRAPPED_ADMIN_EMAIL) {
          const fallbackLocal = readLocalAdminProfileRecord(email)?.profile;
          setRole('admin');
          setAdminProfile(
            fallbackLocal || {
              email: BOOTSTRAPPED_ADMIN_PROFILE.email,
              name: BOOTSTRAPPED_ADMIN_PROFILE.name,
              nidNumber: BOOTSTRAPPED_ADMIN_PROFILE.nidNumber,
              phone: BOOTSTRAPPED_ADMIN_PROFILE.phone,
              designation: 'সুপার অ্যাডমিন',
            }
          );
          setSubAdminProfile(null);
          setNeedsGoogleProfileCompletion(false);
          setUser(firebaseUser);
        } else {
          setAuthError('অ্যাকাউন্ট যাচাই করা যায়নি। অনুগ্রহ করে পুনরায় চেষ্টা করুন।');
          await signOutUser();
          setNeedsGoogleProfileCompletion(false);
          setUser(null);
        }
      } finally {
        setRoleLoading(false);
        setAuthReady(true);
      }
    });

    return () => unsub();
  }, []);

  // Core listeners for all verified authenticated users (after role resolves)
  useEffect(() => {
    if (!authReady || !user || !getUserIdentityKey(user) || roleLoading || needsGoogleProfileCompletion) return;

    const unsubSettings = onSnapshot(
      doc(db, 'settings', 'program'),
      (snap) => {
        if (snap.exists()) {
          setSettings(snap.data() as ProgramSettings);
        } else {
          setSettings(DEFAULT_SETTINGS);
        }
      },
      (err) => handleFirestoreError(err, OperationType.GET, 'settings/program')
    );

    if (role === 'admin' || role === 'sub_admin') {
      const unsubProducts = onSnapshot(
        query(collection(db, 'products'), orderBy('name', 'asc')),
        (snap) => {
          setProducts(
            snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Product, 'id'>) }))
          );
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'products')
      );

      const unsubSchedules = onSnapshot(
        query(collection(db, 'schedules'), orderBy('distributionDate', 'desc')),
        (snap) => {
          setSchedules(
            snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<DistributionSchedule, 'id'>),
            }))
          );
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'schedules')
      );

      return () => {
        unsubSettings();
        unsubProducts();
        unsubSchedules();
      };
    }

    // Citizen queries: match firestore.rules list constraints without requiring composite indexes
    let unlockedDocs: DistributionSchedule[] = [];
    let lockedDocs: DistributionSchedule[] = [];

    const mergeCitizenSchedules = () => {
      const map = new Map<string, DistributionSchedule>();
      [...unlockedDocs, ...lockedDocs].forEach((s) => map.set(s.id, s));
      setSchedules(
        Array.from(map.values()).sort((a, b) =>
          b.distributionDate.localeCompare(a.distributionDate)
        )
      );
    };

    const unsubProducts = onSnapshot(
      query(collection(db, 'products'), where('isActive', '==', true)),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Product, 'id'>) }))
          .sort((a, b) => a.name.localeCompare(b.name));
        setProducts(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'products')
    );

    const unsubUnlocked = onSnapshot(
      query(collection(db, 'schedules'), where('isLocked', '==', false)),
      (snap) => {
        unlockedDocs = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<DistributionSchedule, 'id'>),
        }));
        mergeCitizenSchedules();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'schedules')
    );

    const unsubLocked = onSnapshot(
      query(collection(db, 'schedules'), where('isLocked', '==', true)),
      (snap) => {
        lockedDocs = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<DistributionSchedule, 'id'>),
        }));
        mergeCitizenSchedules();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'schedules')
    );

    return () => {
      unsubSettings();
      unsubProducts();
      unsubUnlocked();
      unsubLocked();
    };
  }, [authReady, user, role, roleLoading, needsGoogleProfileCompletion]);

  // Role-specific listeners
  useEffect(() => {
    if (!authReady || !user || roleLoading || needsGoogleProfileCompletion) return;
    const email = getUserIdentityKey(user);
    if (!email) return;

    if (role === 'admin' || role === 'sub_admin') {
      const unsubBeneficiaries = onSnapshot(
        query(collection(db, 'beneficiaries'), orderBy('createdAt', 'desc')),
        (snap) => {
          setAllBeneficiaries(
            snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<Beneficiary, 'id'>),
            }))
          );
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'beneficiaries')
      );

      const unsubDistributions = onSnapshot(
        query(collection(db, 'distributions'), orderBy('confirmedAt', 'desc')),
        (snap) => {
          setAllDistributions(
            snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<DistributionRecord, 'id'>),
            }))
          );
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'distributions')
      );

      const unsubNotifications = onSnapshot(
        query(collection(db, 'notifications'), orderBy('createdAt', 'desc'), limit(150)),
        (snap) => {
          setAllNotifications(
            snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<AppNotification, 'id'>),
            }))
          );
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'notifications')
      );

      const unsubStockLogs = onSnapshot(
        query(collection(db, 'stockLogs'), orderBy('createdAt', 'desc'), limit(150)),
        (snap) => {
          setStockLogs(
            snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<StockLog, 'id'>),
            }))
          );
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'stockLogs')
      );

      const unsubSmsLogs = onSnapshot(
        query(collection(db, 'smsLogs'), orderBy('createdAt', 'desc'), limit(150)),
        (snap) => {
          setSmsLogs(
            snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<SmsLog, 'id'>),
            }))
          );
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'smsLogs')
      );

      let unsubExpenses = () => {};
      let unsubSubAdmins = () => {};
      let unsubAuditLogs = () => {};
      if (role === 'admin') {
        unsubExpenses = onSnapshot(
          query(collection(db, 'expenses'), orderBy('createdAt', 'desc'), limit(250)),
          (snap) => {
            setExpenses(
              snap.docs.map((d) => ({
                id: d.id,
                ...(d.data() as Omit<Expense, 'id'>),
              }))
            );
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'expenses')
        );

        unsubSubAdmins = onSnapshot(
          collection(db, 'subAdmins'),
          (snap) => {
            setSubAdmins(
              snap.docs.map((d) => ({
                id: d.id,
                ...(d.data() as Omit<SubAdminUser, 'id'>),
              }))
            );
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'subAdmins')
        );

        unsubAuditLogs = onSnapshot(
          query(collection(db, 'auditLogs'), orderBy('createdAt', 'desc'), limit(150)),
          (snap) => {
            setFirestoreAuditLogs(
              snap.docs.map((d) => ({
                id: d.id,
                ...(d.data() as Omit<AuditLogEntry, 'id'>),
              }))
            );
          },
          () => {
            // Non-fatal before updated firestore.rules are published on external project
          }
        );
      } else {
        unsubAuditLogs = onSnapshot(
          query(collection(db, 'auditLogs'), where('actorEmail', '==', email), limit(100)),
          (snap) => {
            setFirestoreAuditLogs(
              snap.docs.map((d) => ({
                id: d.id,
                ...(d.data() as Omit<AuditLogEntry, 'id'>),
              }))
            );
          },
          () => {
            // Non-fatal before rules publish
          }
        );
      }

      const unsubTickets = onSnapshot(
        query(collection(db, 'supportTickets'), orderBy('createdAt', 'desc'), limit(150)),
        (snap) => {
          setFirestoreTickets(
            snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<SupportTicket, 'id'>),
            }))
          );
        },
        () => {
          // Non-fatal before updated firestore.rules are published on external project
        }
      );

      let unsubProfileReqs = () => {};
      if (role === 'admin') {
        unsubProfileReqs = onSnapshot(
          query(collection(db, 'profileChangeRequests'), orderBy('createdAt', 'desc'), limit(150)),
          (snap) => {
            setFirestoreProfileReqs(
              snap.docs.map((d) => ({
                id: d.id,
                ...(d.data() as Omit<ProfileChangeRequest, 'id'>),
              }))
            );
          },
          () => {
            // Non-fatal before rules publish
          }
        );
      } else {
        setFirestoreProfileReqs([]);
      }

      const unsubLimits = onSnapshot(
        query(collection(db, 'beneficiaryLimits'), limit(300)),
        (snap) => {
          setFirestoreBeneficiaryLimits(
            snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<BeneficiaryLimitConfig, 'id'>),
            }))
          );
        },
        () => {
          // Non-fatal before updated firestore.rules are published
        }
      );

      const unsubUsage = onSnapshot(
        query(collection(db, 'beneficiaryUsage'), limit(400)),
        (snap) => {
          setFirestoreBeneficiaryUsage(
            snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<BeneficiaryMonthlyUsage, 'id'>),
            }))
          );
        },
        () => {
          // Non-fatal before updated firestore.rules are published
        }
      );

      const unsubFraudAlerts = onSnapshot(
        query(collection(db, 'fraudAlerts'), orderBy('createdAt', 'desc'), limit(150)),
        (snap) => {
          setFirestoreFraudAlerts(
            snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<FraudAlert, 'id'>),
            }))
          );
        },
        () => {
          // Non-fatal before updated firestore.rules are published on external project
        }
      );

      let unsubBackupHistory = () => {};
      if (role === 'admin') {
        unsubBackupHistory = onSnapshot(
          query(collection(db, 'backupHistory'), orderBy('createdAt', 'desc'), limit(100)),
          (snap) => {
            setFirestoreBackupHistory(
              snap.docs.map((d) => ({
                id: d.id,
                ...(d.data() as Omit<BackupHistoryEntry, 'id'>),
              }))
            );
          },
          () => {
            // Non-fatal before updated firestore.rules are published on external project
          }
        );
      } else {
        setFirestoreBackupHistory([]);
      }

      return () => {
        unsubBeneficiaries();
        unsubDistributions();
        unsubNotifications();
        unsubStockLogs();
        unsubSmsLogs();
        unsubExpenses();
        unsubSubAdmins();
        unsubAuditLogs();
        unsubTickets();
        unsubProfileReqs();
        unsubLimits();
        unsubUsage();
        unsubFraudAlerts();
        unsubBackupHistory();
      };
    }

    // Citizen listeners strictly scoped to ownerUid / ownerEmail / broadcast
    const unsubBenUid = onSnapshot(
      query(collection(db, 'beneficiaries'), where('ownerUid', '==', user.uid)),
      (snap) => {
        setMyBeneficiariesByUid(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<Beneficiary, 'id'>),
          }))
        );
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'beneficiaries')
    );

    const unsubBenEmail = onSnapshot(
      query(collection(db, 'beneficiaries'), where('ownerEmail', '==', email)),
      (snap) => {
        setMyBeneficiariesByEmail(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<Beneficiary, 'id'>),
          }))
        );
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'beneficiaries')
    );

    const unsubDistUid = onSnapshot(
      query(collection(db, 'distributions'), where('ownerUid', '==', user.uid)),
      (snap) => {
        setMyDistByUid(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<DistributionRecord, 'id'>),
          }))
        );
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'distributions')
    );

    const unsubDistEmail = onSnapshot(
      query(collection(db, 'distributions'), where('ownerEmail', '==', email)),
      (snap) => {
        setMyDistByEmail(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<DistributionRecord, 'id'>),
          }))
        );
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'distributions')
    );

    const unsubBroadcast = onSnapshot(
      query(collection(db, 'notifications'), where('targetScope', '==', 'all')),
      (snap) => {
        setBroadcastNotifs(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<AppNotification, 'id'>),
          }))
        );
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'notifications')
    );

    const unsubPersonal = onSnapshot(
      query(collection(db, 'notifications'), where('targetEmail', '==', email)),
      (snap) => {
        setPersonalNotifs(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<AppNotification, 'id'>),
          }))
        );
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'notifications')
    );

    const unsubMyTickets = onSnapshot(
      query(collection(db, 'supportTickets'), where('ownerEmail', '==', email)),
      (snap) => {
        setFirestoreTickets(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<SupportTicket, 'id'>),
          }))
        );
      },
      () => {
        // Non-fatal before updated firestore.rules are published
      }
    );

    const unsubMyProfileReqs = onSnapshot(
      query(collection(db, 'profileChangeRequests'), where('ownerEmail', '==', email)),
      (snap) => {
        setFirestoreProfileReqs(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<ProfileChangeRequest, 'id'>),
          }))
        );
      },
      () => {
        // Non-fatal before updated firestore.rules are published
      }
    );

    const unsubMyLimits = onSnapshot(
      query(collection(db, 'beneficiaryLimits'), where('ownerEmail', '==', email)),
      (snap) => {
        setFirestoreBeneficiaryLimits(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<BeneficiaryLimitConfig, 'id'>),
          }))
        );
      },
      () => {
        // Non-fatal before updated firestore.rules are published
      }
    );

    const unsubMyUsage = onSnapshot(
      query(collection(db, 'beneficiaryUsage'), where('ownerEmail', '==', email)),
      (snap) => {
        setFirestoreBeneficiaryUsage(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<BeneficiaryMonthlyUsage, 'id'>),
          }))
        );
      },
      () => {
        // Non-fatal before updated firestore.rules are published
      }
    );

    return () => {
      unsubBenUid();
      unsubBenEmail();
      unsubDistUid();
      unsubDistEmail();
      unsubBroadcast();
      unsubPersonal();
      unsubMyTickets();
      unsubMyProfileReqs();
      unsubMyLimits();
      unsubMyUsage();
    };
  }, [authReady, user, role, roleLoading, needsGoogleProfileCompletion]);

  // Cache staff beneficiaries & schedules locally so offline QR verification works
  useEffect(() => {
    if ((role === 'admin' || role === 'sub_admin') && (allBeneficiaries.length > 0 || schedules.length > 0)) {
      cacheOfflineVerificationData(allBeneficiaries, schedules);
    }
  }, [role, allBeneficiaries, schedules]);

  const citizenEmailNormalized = getUserIdentityKey(user);

  const citizenBeneficiary = useMemo(() => {
    const merged = [...myBeneficiariesByUid, ...myBeneficiariesByEmail];
    return merged[0] || null;
  }, [myBeneficiariesByUid, myBeneficiariesByEmail]);

  const citizenDistributions = useMemo(() => {
    const map = new Map<string, DistributionRecord>();
    [...myDistByUid, ...myDistByEmail].forEach((rec) => map.set(rec.id, rec));
    return Array.from(map.values()).sort((a, b) => {
      const ta = a.confirmedAt?.toMillis?.() || 0;
      const tb = b.confirmedAt?.toMillis?.() || 0;
      return tb - ta;
    });
  }, [myDistByUid, myDistByEmail]);

  const citizenNotifications = useMemo(() => {
    const citizenWard = (citizenBeneficiary?.ward || '').trim().toLowerCase();
    const map = new Map<string, AppNotification>();
    [...personalNotifs, ...broadcastNotifs].forEach((n) => {
      if (n.targetScope === 'all' && n.targetWard && n.targetWard.trim() && citizenWard) {
        if (n.targetWard.trim().toLowerCase() !== citizenWard) {
          return;
        }
      }
      map.set(n.id, n);
    });
    return Array.from(map.values()).sort((a, b) => {
      const ta = a.createdAt?.toMillis?.() || 0;
      const tb = b.createdAt?.toMillis?.() || 0;
      return tb - ta;
    });
  }, [personalNotifs, broadcastNotifs, citizenBeneficiary?.ward]);

  // Persist non-secret citizen offline display snapshot for PWA offline support
  useEffect(() => {
    if (role !== 'citizen' || !citizenEmailNormalized || !isOnline) return;
    if (
      !citizenBeneficiary &&
      products.length === 0 &&
      schedules.length === 0 &&
      citizenDistributions.length === 0 &&
      citizenNotifications.length === 0
    ) {
      return;
    }
    saveCitizenOfflineSnapshot(citizenEmailNormalized, {
      beneficiary: citizenBeneficiary,
      products,
      schedules,
      distributions: citizenDistributions,
      notifications: citizenNotifications,
    });
  }, [
    role,
    citizenEmailNormalized,
    isOnline,
    citizenBeneficiary,
    products,
    schedules,
    citizenDistributions,
    citizenNotifications,
  ]);

  const offlineCitizenSnapshot = useMemo(() => {
    if (isOnline || role !== 'citizen' || !citizenEmailNormalized) return null;
    return readCitizenOfflineSnapshot(citizenEmailNormalized);
  }, [isOnline, role, citizenEmailNormalized]);

  const mergedSupportTickets = useMemo(() => {
    void workflowTick;
    const local = readLocalSupportTickets();
    const filteredLocal =
      role === 'citizen' && citizenEmailNormalized
        ? local.filter((t) => t.ownerEmail.toLowerCase() === citizenEmailNormalized)
        : local;
    return mergeSupportTickets(firestoreTickets, filteredLocal);
  }, [firestoreTickets, workflowTick, role, citizenEmailNormalized]);

  const mergedProfileChangeRequests = useMemo(() => {
    void workflowTick;
    const local = readLocalProfileChangeRequests();
    const filteredLocal =
      role === 'citizen' && citizenEmailNormalized
        ? local.filter((r) => r.ownerEmail.toLowerCase() === citizenEmailNormalized)
        : local;
    return mergeProfileChangeRequests(firestoreProfileReqs, filteredLocal);
  }, [firestoreProfileReqs, workflowTick, role, citizenEmailNormalized]);

  const mergedProducts = useMemo(() => {
    void inventoryTick;
    return applyLocalProductMeta(products);
  }, [products, inventoryTick]);

  const mergedSchedules = useMemo(() => {
    void inventoryTick;
    return applyLocalScheduleMeta(schedules);
  }, [schedules, inventoryTick]);

  const mergedStockLogs = useMemo(() => {
    void inventoryTick;
    return mergeStockLogs(stockLogs, readLocalStockLogsExt());
  }, [stockLogs, inventoryTick]);

  const mergedFraudAlerts = useMemo(() => {
    void securityTick;
    if (role === 'citizen') return [];
    return mergeFraudAlerts(firestoreFraudAlerts, readLocalFraudAlerts());
  }, [firestoreFraudAlerts, securityTick, role]);

  const mergedBackupHistory = useMemo(() => {
    void securityTick;
    if (role !== 'admin') return [];
    return mergeBackupHistory(firestoreBackupHistory, readLocalBackupHistory());
  }, [firestoreBackupHistory, securityTick, role]);

  const triggerSecurityRefresh = () => {
    setSecurityTick((t) => t + 1);
    setLocalAuditTick((t) => t + 1);
  };

  const mergedBeneficiaryLimits = useMemo(() => {
    void inventoryTick;
    const local = readLocalBeneficiaryLimits();
    const filteredLocal =
      role === 'citizen' && citizenEmailNormalized
        ? local.filter(
            (c) =>
              c.ownerEmail?.toLowerCase() === citizenEmailNormalized ||
              (citizenBeneficiary?.nidNumber && c.nidNumber === citizenBeneficiary.nidNumber)
          )
        : local;
    return mergeBeneficiaryLimits(firestoreBeneficiaryLimits, filteredLocal);
  }, [
    firestoreBeneficiaryLimits,
    inventoryTick,
    role,
    citizenEmailNormalized,
    citizenBeneficiary?.nidNumber,
  ]);

  const mergedBeneficiaryUsage = useMemo(() => {
    void inventoryTick;
    const local = readLocalBeneficiaryUsage();
    const filteredLocal =
      role === 'citizen' && citizenEmailNormalized
        ? local.filter(
            (u) =>
              u.ownerEmail?.toLowerCase() === citizenEmailNormalized ||
              (citizenBeneficiary?.nidNumber && u.nidNumber === citizenBeneficiary.nidNumber)
          )
        : local;
    return mergeBeneficiaryUsage(firestoreBeneficiaryUsage, filteredLocal);
  }, [
    firestoreBeneficiaryUsage,
    inventoryTick,
    role,
    citizenEmailNormalized,
    citizenBeneficiary?.nidNumber,
  ]);

  const triggerInventoryRefresh = () => {
    setInventoryTick((t) => t + 1);
    setLocalAuditTick((t) => t + 1);
  };

  // Standalone Citizen Sign Up / Login using NID + Mobile Number as password.
  // For Login: if the NID belongs to a Google-linked account (Admin, Sub-Admin, or Google-registered
  // citizen), securely verifies their Google OAuth session while still validating the entered
  // NID Name, NID Number, and Mobile Number against their Firestore profile in onAuthStateChanged.
  const handleCitizenFormAuth = async (payload: CitizenAuthPayload): Promise<void> => {
    if (authLoading || formLoading) return;
    setAuthError(null);
    setFormLoading(true);
    pendingCitizenAuthRef.current = payload;
    try {
      if (payload.intent === 'signup') {
        await signUpWithNidAndPhone(payload.nidNumber, payload.phone, payload.nidName);
        return;
      }

      const cleanNid = normalizeDigits(payload.nidNumber).replace(/[^\d]/g, '').trim();
      const cleanPhone = normalizePhoneInput(payload.phone);

      if (isKnownGoogleLinkedNid(cleanNid)) {
        try {
          await signInWithGoogle();
          return;
        } catch (googleErr: unknown) {
          pendingCitizenAuthRef.current = null;
          const gCode = extractFirebaseErrorCode(googleErr);
          if (gCode === 'auth/popup-closed-by-user' || gCode === 'auth/cancelled-popup-request') {
            setAuthError(
              'অ্যাডমিন / সাব-অ্যাডমিন ও Google-যুক্ত অ্যাকাউন্টে NID ও মোবাইল নম্বর দিয়ে লগইন করতে Google যাচাই প্রয়োজন। নিচের বাটনে ক্লিক করে Google যাচাই সম্পন্ন করুন।'
            );
          } else if (gCode === 'auth/popup-blocked') {
            setAuthError(
              'ব্রাউজার Google যাচাই পপ-আপ ব্লক করেছে। পপ-আপ অনুমতি দিয়ে নিচের বাটন থেকে পুনরায় চেষ্টা করুন।'
            );
          } else {
            setAuthError(formatAuthError(googleErr));
          }
          return;
        }
      }

      try {
        await loginWithNidAndPhone(cleanNid, cleanPhone);
      } catch (err: unknown) {
        const code = extractFirebaseErrorCode(err);
        const maybeGoogleLinked =
          code === 'auth/invalid-credential' ||
          code === 'auth/user-not-found' ||
          code === 'auth/wrong-password';

        if (maybeGoogleLinked) {
          try {
            await signInWithGoogle();
            return;
          } catch (googleErr: unknown) {
            pendingCitizenAuthRef.current = null;
            const gCode = extractFirebaseErrorCode(googleErr);
            if (gCode === 'auth/popup-blocked') {
              setAuthError(
                'অ্যাডমিন, সাব-অ্যাডমিন বা Google-যুক্ত অ্যাকাউন্টের জন্য Google যাচাই পপ-আপ ব্লক হয়েছে। নিচের বাটনে ক্লিক করে আপনার দেওয়া NID ও মোবাইল নম্বরসহ Google যাচাই করুন।'
              );
            } else {
              setAuthError(
                'NID নম্বর অথবা মোবাইল নম্বর (পাসওয়ার্ড) সঠিক নয়, অথবা এটি একটি Google-যুক্ত (অ্যাডমিন/সাব-অ্যাডমিন/নাগরিক) অ্যাকাউন্ট। Google-যুক্ত হলে নিচের বাটন থেকে Google যাচাই করে লগইন করুন; নতুন হলে Sign Up ট্যাবে নিবন্ধন করুন।'
              );
            }
            return;
          }
        }

        pendingCitizenAuthRef.current = null;
        setAuthError(formatCitizenPasswordAuthError(err, payload.intent));
      }
    } catch (err: unknown) {
      pendingCitizenAuthRef.current = null;
      setAuthError(formatCitizenPasswordAuthError(err, payload.intent));
    } finally {
      setFormLoading(false);
    }
  };

  // Synchronous one-click Google verification with entered Name + NID + Mobile Number (popup-blocker safe)
  const handleGoogleVerifiedFormLogin = async (payload: CitizenAuthPayload): Promise<void> => {
    if (authLoading || formLoading) return;
    setAuthError(null);
    setFormLoading(true);
    pendingCitizenAuthRef.current = { ...payload, intent: 'login' };
    try {
      await signInWithGoogle();
    } catch (err: unknown) {
      pendingCitizenAuthRef.current = null;
      setAuthError(formatAuthError(err));
    } finally {
      setFormLoading(false);
    }
  };

  // Post-Google Account Completion for brand-new Google users (simple NID info + mobile number, NO SMS OTP)
  const handleCompleteGoogleProfile = async (
    payload: GoogleProfileCompletionPayload
  ): Promise<void> => {
    const activeUser = auth.currentUser || user;
    if (!activeUser || !activeUser.email || profileCompletionBusy) return;
    const email = normalizeEmail(activeUser.email);
    const cleanName = payload.nidName.trim();
    const cleanFather = payload.fatherName.trim();
    const cleanMother = payload.motherName.trim();
    const cleanNid = normalizeDigits(payload.nidNumber).replace(/[^\d]/g, '').trim();
    const cleanPhone = normalizePhoneInput(payload.phone);
    const rawPassword = payload.password.trim() || cleanPhone;
    const isPhoneVerified = getVerifiedBdPhone(activeUser) === cleanPhone;

    setAuthError(null);
    setProfileCompletionBusy(true);
    try {
      const activeIdToken = await activeUser.getIdToken();
      const hashRes = await hashPasswordOnServer(rawPassword, activeIdToken);
      if (!hashRes.ok || !hashRes.passwordHash) {
        setAuthError(
          hashRes.error
            ? `পাসওয়ার্ড নিরাপদভাবে সংরক্ষণ করা যায়নি: ${hashRes.error}`
            : 'পাসওয়ার্ড নিরাপদভাবে সংরক্ষণ করা যায়নি। অনুগ্রহ করে ইন্টারনেট সংযোগ যাচাই করে পুনরায় চেষ্টা করুন।'
        );
        return;
      }

      let matchedBeneficiaryExists = false;

      // 1a. Check existing record by NID
      try {
        const directSnap = await getDoc(doc(db, 'beneficiaries', cleanNid));
        if (directSnap.exists()) {
          const benData = directSnap.data() as Partial<Beneficiary>;
          if (benData.ownerUid === '' && benData.ownerEmail === '') {
            try {
              await updateDoc(doc(db, 'beneficiaries', cleanNid), {
                ownerUid: activeUser.uid,
                ownerEmail: email,
                phone: cleanPhone,
                phoneVerified: isPhoneVerified,
                updatedAt: serverTimestamp(),
              });
              matchedBeneficiaryExists = true;
            } catch {
              // fall through to 1b
            }
          } else {
            matchedBeneficiaryExists = true;
            const patch: Record<string, unknown> = {};
            if (benData.ownerUid !== activeUser.uid) patch.ownerUid = activeUser.uid;
            if (isPhoneVerified && benData.phoneVerified !== true) patch.phoneVerified = true;
            if (Object.keys(patch).length > 0) {
              patch.updatedAt = serverTimestamp();
              try {
                await updateDoc(doc(db, 'beneficiaries', cleanNid), patch);
              } catch {
                // non-fatal
              }
            }
          }
        }
      } catch {
        // Staff-registered record with empty ownerUid/ownerEmail -> try atomic claim next
      }

      // 1b. Atomic claim of unclaimed staff record using matching NID + Phone
      if (!matchedBeneficiaryExists) {
        try {
          await updateDoc(doc(db, 'beneficiaries', cleanNid), {
            ownerUid: activeUser.uid,
            ownerEmail: email,
            phone: cleanPhone,
            phoneVerified: isPhoneVerified,
            updatedAt: serverTimestamp(),
          });
          matchedBeneficiaryExists = true;
        } catch {
          // NID not in DB yet or owned by another user
        }
      }

      // 1c. Create new pending registration record
      if (!matchedBeneficiaryExists) {
        try {
          await setDoc(doc(db, 'beneficiaries', cleanNid), {
            cardNumber: generateCardNumber(cleanNid),
            qrToken: generateQrToken(),
            name: cleanName,
            fatherName: cleanFather,
            motherName: cleanMother,
            nidNumber: cleanNid,
            phone: cleanPhone,
            phoneVerified: isPhoneVerified,
            ownerUid: activeUser.uid,
            ownerEmail: email,
            status: 'pending',
            registeredBy: 'citizen',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          matchedBeneficiaryExists = true;
        } catch {
          // Non-fatal if NID belongs to another account; citizen will see profile tab guidance
        }
      }

      const accountRecord: CitizenAccount = {
        id: email,
        ownerUid: activeUser.uid,
        ownerEmail: email,
        nidName: cleanName,
        nidNumber: cleanNid,
        phone: cleanPhone,
        phoneVerified: isPhoneVerified,
        passwordHash: hashRes.passwordHash,
      };

      try {
        const existingAccSnap = await getDoc(doc(db, 'citizenAccounts', email));
        if (existingAccSnap.exists()) {
          await updateDoc(doc(db, 'citizenAccounts', email), {
            nidName: accountRecord.nidName,
            nidNumber: accountRecord.nidNumber,
            phone: accountRecord.phone,
            phoneVerified: isPhoneVerified,
            passwordHash: accountRecord.passwordHash,
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(doc(db, 'citizenAccounts', email), {
            ownerUid: accountRecord.ownerUid,
            ownerEmail: accountRecord.ownerEmail,
            nidName: accountRecord.nidName,
            nidNumber: accountRecord.nidNumber,
            phone: accountRecord.phone,
            phoneVerified: isPhoneVerified,
            passwordHash: accountRecord.passwordHash,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      } catch (saveErr) {
        console.warn('Firestore citizenAccounts save fallback:', saveErr);
      }
      writeLocalCitizenAccount(email, accountRecord);

      setAuthError(null);
      setCitizenAccount(accountRecord);
      setNeedsGoogleProfileCompletion(false);
      setCitizenTab(matchedBeneficiaryExists ? 'home' : 'profile');
    } catch {
      setAuthError('তথ্য সংরক্ষণ করা যায়নি। অনুগ্রহ করে পুনরায় চেষ্টা করুন।');
    } finally {
      setProfileCompletionBusy(false);
    }
  };

  const handleRedirectLogin = async () => {
    if (authLoading || formLoading) return;
    setAuthError(null);
    setAuthLoading(true);
    try {
      await signInWithGoogleRedirect();
    } catch (err: unknown) {
      setAuthError(formatAuthError(err));
      setAuthLoading(false);
    }
  };

  const handleDirectGoogleLogin = async () => {
    if (authLoading || formLoading) return;
    setAuthError(null);
    pendingCitizenAuthRef.current = null;
    setAuthLoading(true);
    try {
      await signInWithGoogle();
    } catch (err: unknown) {
      setAuthError(formatAuthError(err));
    } finally {
      setAuthLoading(false);
    }
  };

  const mergedAuditLogs = useMemo(() => {
    void localAuditTick;
    return mergeAuditLogs(firestoreAuditLogs, readLocalAuditLogs());
  }, [firestoreAuditLogs, localAuditTick]);

  // Keep Firebase Cloud Messaging (Web Push VAPID) token synced for signed-in users with push granted
  useEffect(() => {
    const identityKey = getUserIdentityKey(user);
    if (!user?.uid || !identityKey || !isVerifiedAuthUser(user) || needsGoogleProfileCompletion) return;
    if (role !== 'admin' && role !== 'sub_admin' && role !== 'citizen') return;

    const unsubscribeForeground = subscribeForegroundFcmMessages();

    if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
      const ward =
        role === 'sub_admin'
          ? subAdminProfile?.assignedWard
          : role === 'citizen'
            ? citizenBeneficiary?.ward
            : undefined;
      const nid = role === 'citizen' ? citizenBeneficiary?.nidNumber : undefined;
      void registerFcmPushToken({
        uid: user.uid,
        email: identityKey,
        role,
        ward,
        nidNumber: nid,
        requestPermissionIfDefault: false,
      });
    }

    return () => {
      unsubscribeForeground();
    };
  }, [
    user,
    needsGoogleProfileCompletion,
    role,
    subAdminProfile?.assignedWard,
    citizenBeneficiary?.ward,
    citizenBeneficiary?.nidNumber,
  ]);

  // Keep Google SEO meta tags, canonical URL, OpenGraph cards & private portal noindex synchronized
  useEffect(() => {
    if (!user) {
      syncDynamicSeoMeta('public', settings.brandName);
      return;
    }
    if (role === 'citizen' || (role === 'admin' && previewCitizen)) {
      syncDynamicSeoMeta('citizen', settings.brandName);
    } else if (role === 'sub_admin' || (role === 'admin' && previewSubAdmin)) {
      syncDynamicSeoMeta('sub_admin', settings.brandName);
    } else {
      syncDynamicSeoMeta('admin', settings.brandName);
    }
  }, [user, role, previewCitizen, previewSubAdmin, settings.brandName]);

  const handleLogout = async () => {
    if (user?.email && (role === 'admin' || role === 'sub_admin')) {
      void recordAuditLog({
        category: 'logout',
        action: role === 'admin' ? 'অ্যাডমিন লগআউট' : 'সাব-অ্যাডমিন লগআউট',
        details: `${normalizeEmail(user.email)} সেশন সমাপ্ত করেছেন`,
        actorEmail: normalizeEmail(user.email),
        actorRole: role,
      });
    }
    pendingCitizenAuthRef.current = null;
    setNeedsGoogleProfileCompletion(false);
    setPreviewSubAdmin(false);
    setPreviewCitizen(false);
    setAdminProfile(null);
    setSubAdminProfile(null);
    setCitizenAccount(null);
    await signOutUser();
  };

  if (!authReady || roleLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#050B1C]">
        <div className="text-center space-y-3">
          <div className="mx-auto inline-flex items-center justify-center rounded-2xl bg-white p-2.5 shadow-[0_0_28px_rgba(34,211,238,0.4)]">
            <BrandMark className="h-14 w-20" variant="cart" />
          </div>
          <p className="text-sm font-medium text-slate-300">লোড হচ্ছে...</p>
        </div>
      </div>
    );
  }

  // Post-Google Account Completion Gate for brand-new unregistered Google users (simple NID info, no SMS OTP)
  if (user && role === 'citizen' && needsGoogleProfileCompletion && user.email) {
    return (
      <>
        <GoogleProfileCompletionModal
          brandName={settings.brandName}
          verifiedEmail={normalizeEmail(user.email)}
          defaultName={user.displayName || ''}
          submitting={profileCompletionBusy}
          externalError={authError}
          onComplete={handleCompleteGoogleProfile}
          onCancelLogout={() => void handleLogout()}
        />
        <OfflineIndicator />
      </>
    );
  }

  // Dedicated full-viewport General User (Citizen) Portal (and Admin preview mode)
  if (user && (role === 'citizen' || (role === 'admin' && previewCitizen))) {
    const effectiveCitizenBeneficiary =
      role === 'admin'
        ? null
        : citizenBeneficiary || offlineCitizenSnapshot?.beneficiary || null;
    const effectiveCitizenProducts =
      mergedProducts.length > 0 ? mergedProducts : offlineCitizenSnapshot?.products || [];
    const effectiveCitizenSchedules =
      mergedSchedules.length > 0 ? mergedSchedules : offlineCitizenSnapshot?.schedules || [];
    const effectiveCitizenDistributions =
      role === 'admin'
        ? []
        : citizenDistributions.length > 0
          ? citizenDistributions
          : offlineCitizenSnapshot?.distributions || [];
    const previewNotifs =
      role === 'admin'
        ? allNotifications.filter((n) => n.targetScope === 'all')
        : citizenNotifications.length > 0
          ? citizenNotifications
          : offlineCitizenSnapshot?.notifications || [];

    return (
      <>
        <CitizenPortal
          userUid={user.uid}
          userEmail={getUserIdentityKey(user)}
          displayName={
            role === 'admin'
              ? adminProfile?.name || user.displayName || ''
              : user.displayName || citizenAccount?.nidName || ''
          }
          beneficiary={effectiveCitizenBeneficiary}
          citizenAccount={role === 'admin' ? null : citizenAccount}
          settings={settings}
          products={effectiveCitizenProducts}
          schedules={effectiveCitizenSchedules}
          notifications={previewNotifs}
          distributions={effectiveCitizenDistributions}
          beneficiaryLimits={role === 'admin' ? [] : mergedBeneficiaryLimits}
          beneficiaryUsage={role === 'admin' ? [] : mergedBeneficiaryUsage}
          supportTickets={role === 'admin' ? [] : mergedSupportTickets}
          profileChangeRequests={role === 'admin' ? [] : mergedProfileChangeRequests}
          onRefreshWorkflow={() => setWorkflowTick((t) => t + 1)}
          onAccountUpdated={(updatedAcc) => {
            setCitizenAccount(updatedAcc);
            if (updatedAcc.ownerEmail) {
              writeLocalCitizenAccount(updatedAcc.ownerEmail, updatedAcc);
            }
          }}
          activeTab={citizenTab}
          onTabChange={setCitizenTab}
          onLogout={handleLogout}
          isAdminPreview={role === 'admin'}
          onExitPreview={() => setPreviewCitizen(false)}
        />
        <OfflineIndicator />
      </>
    );
  }

  // Dedicated full-viewport Sub-Admin Panel (and Admin preview mode)
  if (user && (role === 'sub_admin' || (role === 'admin' && previewSubAdmin))) {
    return (
      <>
        <SubAdminDashboard
          staffUid={user.uid}
          staffEmail={normalizeEmail(user.email || '')}
          officerName={
            role === 'admin'
              ? adminProfile?.name || user.displayName || 'সুপার অ্যাডমিন (প্রিভিউ)'
              : subAdminProfile?.name || user.displayName || undefined
          }
          assignedWard={
            role === 'admin'
              ? 'সকল ওয়ার্ড (প্রিভিউ মোড)'
              : subAdminProfile?.assignedWard
          }
          dealerName={role === 'sub_admin' ? subAdminProfile?.dealerName : undefined}
          beneficiaryQuota={role === 'sub_admin' ? subAdminProfile?.beneficiaryQuota : undefined}
          stockQuotaNote={role === 'sub_admin' ? subAdminProfile?.stockQuotaNote : undefined}
          permissions={
            role === 'admin'
              ? { ...DEFAULT_SUB_ADMIN_PERMISSIONS, canManageScheduleLock: true }
              : subAdminProfile?.permissions || DEFAULT_SUB_ADMIN_PERMISSIONS
          }
          auditLogs={mergedAuditLogs}
          isAdminPreview={role === 'admin'}
          onExitPreview={() => setPreviewSubAdmin(false)}
          settings={settings}
          products={mergedProducts}
          schedules={mergedSchedules}
          beneficiaries={allBeneficiaries}
          distributions={allDistributions}
          beneficiaryLimits={mergedBeneficiaryLimits}
          beneficiaryUsage={mergedBeneficiaryUsage}
          notifications={allNotifications}
          stockLogs={mergedStockLogs}
          smsLogs={smsLogs}
          supportTickets={mergedSupportTickets}
          fraudAlerts={mergedFraudAlerts}
          onRefreshSecurityData={triggerSecurityRefresh}
          onRefreshWorkflow={() => setWorkflowTick((t) => t + 1)}
          onRefreshInventory={triggerInventoryRefresh}
          onLogout={handleLogout}
        />
        <OfflineIndicator />
      </>
    );
  }

  // Dedicated full-viewport Admin Dashboard
  if (user && role === 'admin') {
    return (
      <>
        <StaffDashboard
          role={role}
          staffUid={user.uid}
          staffEmail={normalizeEmail(user.email || '')}
          adminProfile={adminProfile}
          onAdminProfileUpdated={(updated) => {
            setAdminProfile(updated);
            void recordAuditLog({
              category: 'profile',
              action: 'অ্যাডমিন প্রোফাইল আপডেট',
              details: `নাম: ${updated.name}${updated.phone ? ` · ফোন: ${updated.phone}` : ''}`,
              actorEmail: normalizeEmail(user.email || ''),
              actorRole: 'admin',
            }).then(() => setLocalAuditTick((t) => t + 1));
          }}
          settings={settings}
          products={mergedProducts}
          schedules={mergedSchedules}
          beneficiaries={allBeneficiaries}
          distributions={allDistributions}
          beneficiaryLimits={mergedBeneficiaryLimits}
          beneficiaryUsage={mergedBeneficiaryUsage}
          notifications={allNotifications}
          subAdmins={subAdmins}
          auditLogs={mergedAuditLogs}
          onRefreshAuditLogs={() => setLocalAuditTick((t) => t + 1)}
          supportTickets={mergedSupportTickets}
          profileChangeRequests={mergedProfileChangeRequests}
          fraudAlerts={mergedFraudAlerts}
          backupHistory={mergedBackupHistory}
          onRefreshSecurityData={triggerSecurityRefresh}
          onRefreshWorkflow={() => setWorkflowTick((t) => t + 1)}
          onRefreshInventory={triggerInventoryRefresh}
          stockLogs={mergedStockLogs}
          smsLogs={smsLogs}
          expenses={expenses}
          activeTab={staffTab}
          onTabChange={setStaffTab}
          onSwitchToSubAdminPreview={() => setPreviewSubAdmin(true)}
          onSwitchToCitizenPreview={() => setPreviewCitizen(true)}
          onLogout={handleLogout}
        />
        <OfflineIndicator />
      </>
    );
  }

  return (
    <>
      <VisitLandingPage
        brandName={settings.brandName}
        authMode={authCardMode}
        onAuthModeChange={setAuthCardMode}
        onCitizenFormAuth={handleCitizenFormAuth}
        onGoogleVerifiedFormLogin={handleGoogleVerifiedFormLogin}
        onDirectGoogleLogin={handleDirectGoogleLogin}
        onRedirectLogin={handleRedirectLogin}
        googleLoading={authLoading}
        formLoading={formLoading}
        authError={authError}
        onDismissAuthError={() => setAuthError(null)}
      />
      <OfflineIndicator />
    </>
  );
}
