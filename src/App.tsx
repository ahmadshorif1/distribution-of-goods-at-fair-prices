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
  db,
  handleFirestoreError,
  OperationType,
  resolveGoogleRedirectResult,
  signInWithGoogle,
  signInWithGoogleRedirect,
  signOutUser,
  testConnection,
} from './firebase';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  BOOTSTRAPPED_ADMIN_PROFILE,
  DEFAULT_SETTINGS,
  type AppNotification,
  type Beneficiary,
  type CitizenAccount,
  type DistributionRecord,
  type DistributionSchedule,
  type Product,
  type ProgramSettings,
  type SmsLog,
  type StockLog,
  type SubAdminUser,
  type UserRole,
  type Expense,
} from './types';
import { normalizeBdPhone, normalizeDigits, normalizeEmail } from './utils/helpers';
import { hashPasswordOnServer } from './services/gateway';
import { cacheOfflineVerificationData } from './hooks/useOfflineScanQueue';
import { BrandMark } from './components/BrandMark';
import { CitizenPortal, type CitizenTab } from './components/CitizenPortal';
import { OfflineIndicator } from './components/OfflineIndicator';
import { StaffDashboard, type StaffTab } from './components/StaffDashboard';
import { SubAdminDashboard } from './components/SubAdminDashboard';
import {
  VisitLandingPage,
  type CitizenAuthPayload,
} from './components/VisitLandingPage';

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

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [role, setRole] = useState<UserRole>('citizen');
  const [roleLoading, setRoleLoading] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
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
  const [subAdminProfile, setSubAdminProfile] = useState<{
    name: string;
    assignedWard: string;
    dealerName?: string;
    beneficiaryQuota?: number;
    stockQuotaNote?: string;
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
      return 'ব্রাউজার পপ-আপ ব্লক করেছে। অ্যাড্রেস বারের Pop-up blocked আইকনে ক্লিক করে "Always allow pop-ups" চালু করে পুনরায় Login/Sign Up বাটনে ক্লিক করুন।';
    }
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      return 'লগইন পপ-আপ বন্ধ করা হয়েছে। পুনরায় Sign Up with Google বা Login-এ ক্লিক করুন।';
    }
    if (code === 'auth/network-request-failed') {
      return 'ইন্টারনেট বা Firebase সার্ভারের সাথে সংযোগ স্থাপন করা যায়নি। নেটওয়ার্ক যাচাই করে পুনরায় চেষ্টা করুন।';
    }
    if (code === 'auth/web-storage-unsupported') {
      return 'ব্রাউজারে Cookies / Storage বন্ধ আছে। অনুগ্রহ করে Cookies অনুমতি দিয়ে পুনরায় চেষ্টা করুন।';
    }
    if (code === 'auth/internal-error' || code === 'auth/invalid-api-key' || code === 'auth/app-not-authorized') {
      return `Firebase Auth ত্রুটি (${code})। অনুগ্রহ করে Firebase কনফিগারেশন ও Authorized domains ("${host}") যাচাই করুন।`;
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
            'অনুগ্রহ করে ব্রাউজারে পপ-আপ অনুমতি দিয়ে সরাসরি "Sign Up with Google" বা "Login with Google" বাটনে ক্লিক করে লগইন করুন।'
          );
        }
      })
      .catch((err: unknown) => {
        setAuthError(formatAuthError(err));
      });
  }, []);

  // Auth listener, Role Resolution & Mandatory Citizen Sign-Up Gate
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (firebaseUser) => {
      if (!firebaseUser || !firebaseUser.email) {
        setUser(null);
        setRole('citizen');
        setCitizenAccount(null);
        setSubAdminProfile(null);
        setPreviewSubAdmin(false);
        setPreviewCitizen(false);
        setAuthReady(true);
        setRoleLoading(false);
        return;
      }

      setRoleLoading(true);
      const email = normalizeEmail(firebaseUser.email);
      let resolvedRole: UserRole = 'citizen';
      let resolvedSubAdmin: typeof subAdminProfile = null;

      try {
        if (email === BOOTSTRAPPED_ADMIN_EMAIL) {
          resolvedRole = 'admin';
        } else {
          const adminDoc = await getDoc(doc(db, 'admins', email));
          if (adminDoc.exists()) {
            resolvedRole = 'admin';
          } else {
            const subAdminDoc = await getDoc(doc(db, 'subAdmins', email));
            if (subAdminDoc.exists()) {
              const data = subAdminDoc.data() as Partial<SubAdminUser>;
              resolvedRole = 'sub_admin';
              resolvedSubAdmin = {
                name: data.name || firebaseUser.displayName || 'সাব-অ্যাডমিন অফিসার',
                assignedWard: data.assignedWard || 'ইউনিট / ওয়ার্ড ০১',
                dealerName: data.dealerName,
                beneficiaryQuota: data.beneficiaryQuota,
                stockQuotaNote: data.stockQuotaNote,
              };
            }
          }
        }

        if (resolvedRole === 'admin' || resolvedRole === 'sub_admin') {
          const pendingStaffAuth = pendingCitizenAuthRef.current;
          pendingCitizenAuthRef.current = null;
          let staffAccountRecord: CitizenAccount | null = null;

          if (pendingStaffAuth) {
            const cleanName = pendingStaffAuth.nidName.trim();
            const cleanNid = normalizeDigits(pendingStaffAuth.nidNumber).replace(/[^\d]/g, '').trim();
            const cleanPhone = normalizePhoneInput(pendingStaffAuth.phone);

            if (email === BOOTSTRAPPED_ADMIN_EMAIL) {
              const nameMatches =
                normalizeAdminName(cleanName) === normalizeAdminName(BOOTSTRAPPED_ADMIN_PROFILE.name);
              const nidMatches = cleanNid === BOOTSTRAPPED_ADMIN_PROFILE.nidNumber;
              const phoneMatches = cleanPhone === BOOTSTRAPPED_ADMIN_PROFILE.phone;

              if (!nameMatches || !nidMatches || !phoneMatches) {
                setAuthError(
                  'অ্যাডমিন অ্যাকাউন্টের নাম, NID নম্বর বা মোবাইল নম্বর (পাসওয়ার্ড) সঠিক নয়! অনুগ্রহ করে অ্যাডমিনের সঠিক তথ্য দিয়ে চেষ্টা করুন।'
                );
                await signOutUser();
                setCitizenAccount(null);
                setUser(null);
                return;
              }
            }

            const hashRes = await hashPasswordOnServer(cleanPhone);

            staffAccountRecord = {
              id: email,
              ownerUid: firebaseUser.uid,
              ownerEmail: email,
              nidName: cleanName,
              nidNumber: cleanNid,
              phone: cleanPhone,
              passwordHash: hashRes.ok && hashRes.passwordHash ? hashRes.passwordHash : '',
            };

            if (staffAccountRecord.passwordHash) {
              try {
                const existingAccSnap = await getDoc(doc(db, 'citizenAccounts', email));
                if (existingAccSnap.exists()) {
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

          setAuthError(null);
          setRole(resolvedRole);
          setSubAdminProfile(resolvedSubAdmin);
          setCitizenAccount(staffAccountRecord);
          setUser(firebaseUser);
          return;
        }

        // Citizen path: either active 3-field form submission (NID Name + NID Number + Phone)
        // OR direct session resume / registered Google login
        const pendingAuth = pendingCitizenAuthRef.current;

        if (pendingAuth) {
          pendingCitizenAuthRef.current = null;
          const cleanName = pendingAuth.nidName.trim();
          const cleanNid = normalizeDigits(pendingAuth.nidNumber).replace(/[^\d]/g, '').trim();
          const cleanPhone = normalizePhoneInput(pendingAuth.phone);

          // 1. Check if this citizen already exists in /beneficiaries (including Admin/Sub-Admin registered records)
          let matchedBeneficiaryExists = false;

          // 1a. Try direct lookup by NID (succeeds if already linked to this email or uid)
          try {
            const directBenSnap = await getDoc(doc(db, 'beneficiaries', cleanNid));
            if (directBenSnap.exists()) {
              matchedBeneficiaryExists = true;
              const benData = directBenSnap.data() as Partial<Beneficiary>;
              if (benData.phone !== cleanPhone || benData.ownerUid !== firebaseUser.uid) {
                try {
                  await updateDoc(doc(db, 'beneficiaries', cleanNid), {
                    ownerUid: firebaseUser.uid,
                    phone: cleanPhone,
                    updatedAt: serverTimestamp(),
                  });
                } catch {
                  // Ignore if legacy rules restrict client update
                }
              }
            }
          } catch {
            // Permission denied when record is staff-registered with empty ownerUid/ownerEmail -> try atomic claim next
          }

          // 1b. If not read yet, try claiming an unclaimed Admin/Sub-Admin registered record using matching NID + Phone
          if (!matchedBeneficiaryExists) {
            try {
              await updateDoc(doc(db, 'beneficiaries', cleanNid), {
                ownerUid: firebaseUser.uid,
                ownerEmail: email,
                phone: cleanPhone,
                updatedAt: serverTimestamp(),
              });
              matchedBeneficiaryExists = true;
            } catch {
              // Either NID does not exist in DB yet, or belongs to another citizen
            }
          }

          // 1c. Check any beneficiary already linked to this email or uid
          if (!matchedBeneficiaryExists) {
            try {
              const benByEmail = await getDocs(
                query(collection(db, 'beneficiaries'), where('ownerEmail', '==', email), limit(1))
              );
              if (!benByEmail.empty) {
                matchedBeneficiaryExists = true;
                const d = benByEmail.docs[0];
                const benData = d.data() as Partial<Beneficiary>;
                if (benData.phone !== cleanPhone || benData.ownerUid !== firebaseUser.uid) {
                  try {
                    await updateDoc(d.ref, {
                      ownerUid: firebaseUser.uid,
                      phone: cleanPhone,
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
                const d = benByUid.docs[0];
                const benData = d.data() as Partial<Beneficiary>;
                if (benData.phone !== cleanPhone) {
                  try {
                    await updateDoc(d.ref, {
                      phone: cleanPhone,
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

          // 2. Store / update phone number & NID credentials in /citizenAccounts/{email}
          const hashRes = await hashPasswordOnServer(cleanPhone);
          const accountRecord: CitizenAccount = {
            id: email,
            ownerUid: firebaseUser.uid,
            ownerEmail: email,
            nidName: cleanName,
            nidNumber: cleanNid,
            phone: cleanPhone,
            passwordHash: hashRes.ok && hashRes.passwordHash ? hashRes.passwordHash : '',
          };

          if (accountRecord.passwordHash) {
            try {
              const existingAccSnap = await getDoc(doc(db, 'citizenAccounts', email));
              if (existingAccSnap.exists()) {
                await updateDoc(doc(db, 'citizenAccounts', email), {
                  nidName: accountRecord.nidName,
                  nidNumber: accountRecord.nidNumber,
                  phone: accountRecord.phone,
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
                  passwordHash: accountRecord.passwordHash,
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                });
              }
            } catch (saveErr) {
              console.warn('Firestore citizenAccounts save fallback:', saveErr);
            }
            writeLocalCitizenAccount(email, accountRecord);
          }

          setAuthError(null);
          setRole('citizen');
          setSubAdminProfile(null);
          setCitizenAccount(accountRecord);
          // Existing DB citizen goes straight to portal home; new NID goes straight to Request Point ('profile')
          setCitizenTab(matchedBeneficiaryExists ? 'home' : 'profile');
          setUser(firebaseUser);
          return;
        }

        // Session resume OR direct Google Login button (without filling the 3-field form)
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

        if (existingAccount || hasBeneficiaryInDb) {
          setAuthError(null);
          setRole('citizen');
          setSubAdminProfile(null);
          setCitizenAccount(existingAccount);
          setCitizenTab(hasBeneficiaryInDb ? 'home' : 'profile');
          setUser(firebaseUser);
          return;
        }

        // Unregistered citizen clicked direct Google login without entering NID Name, NID Number & Phone -> BLOCK!
        setAuthCardMode('signup');
        setAuthError(
          'সাইন আপ বা লগইন ফর্ম পূরণ ছাড়া প্রবেশ অনুমোদিত নয়! অনুগ্রহ করে আপনার রিয়েল NID নাম, NID নম্বর এবং পাসওয়ার্ড হিসেবে মোবাইল নম্বরটি দিয়ে প্রবেশ করুন।'
        );
        await signOutUser();
        setCitizenAccount(null);
        setUser(null);
      } catch {
        if (email === BOOTSTRAPPED_ADMIN_EMAIL) {
          setRole('admin');
          setSubAdminProfile(null);
          setUser(firebaseUser);
        } else {
          setAuthError('অ্যাকাউন্ট যাচাই করা যায়নি। অনুগ্রহ করে পুনরায় চেষ্টা করুন।');
          await signOutUser();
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
    if (!authReady || !user || !user.email || roleLoading) return;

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
  }, [authReady, user, role, roleLoading]);

  // Role-specific listeners
  useEffect(() => {
    if (!authReady || !user || !user.email || roleLoading) return;
    const email = normalizeEmail(user.email);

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
      }

      return () => {
        unsubBeneficiaries();
        unsubDistributions();
        unsubNotifications();
        unsubStockLogs();
        unsubSmsLogs();
        unsubExpenses();
        unsubSubAdmins();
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

    return () => {
      unsubBenUid();
      unsubBenEmail();
      unsubDistUid();
      unsubDistEmail();
      unsubBroadcast();
      unsubPersonal();
    };
  }, [authReady, user, role, roleLoading]);

  // Cache staff beneficiaries & schedules locally so offline QR verification works
  useEffect(() => {
    if ((role === 'admin' || role === 'sub_admin') && (allBeneficiaries.length > 0 || schedules.length > 0)) {
      cacheOfflineVerificationData(allBeneficiaries, schedules);
    }
  }, [role, allBeneficiaries, schedules]);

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
    const map = new Map<string, AppNotification>();
    [...personalNotifs, ...broadcastNotifs].forEach((n) => map.set(n.id, n));
    return Array.from(map.values()).sort((a, b) => {
      const ta = a.createdAt?.toMillis?.() || 0;
      const tb = b.createdAt?.toMillis?.() || 0;
      return tb - ta;
    });
  }, [personalNotifs, broadcastNotifs]);

  const handleCitizenAuth = async (payload: CitizenAuthPayload) => {
    if (authLoading) return;
    setAuthError(null);
    pendingCitizenAuthRef.current = payload;
    setAuthLoading(true);
    try {
      await signInWithGoogle();
    } catch (err: unknown) {
      pendingCitizenAuthRef.current = null;
      setAuthError(formatAuthError(err));
    } finally {
      setAuthLoading(false);
    }
  };

  const handleRedirectLogin = async () => {
    if (authLoading) return;
    setAuthError(null);
    setAuthLoading(true);
    try {
      await signInWithGoogleRedirect();
    } catch (err: unknown) {
      setAuthError(formatAuthError(err));
      setAuthLoading(false);
    }
  };

  const handleLogout = async () => {
    pendingCitizenAuthRef.current = null;
    setPreviewSubAdmin(false);
    setPreviewCitizen(false);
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

  // Dedicated full-viewport General User (Citizen) Portal (and Admin preview mode)
  if (user && (role === 'citizen' || (role === 'admin' && previewCitizen))) {
    const previewNotifs =
      role === 'admin'
        ? allNotifications.filter((n) => n.targetScope === 'all')
        : citizenNotifications;

    return (
      <>
        <CitizenPortal
          userUid={user.uid}
          userEmail={normalizeEmail(user.email || '')}
          displayName={user.displayName || ''}
          beneficiary={role === 'admin' ? null : citizenBeneficiary}
          citizenAccount={role === 'admin' ? null : citizenAccount}
          settings={settings}
          products={products}
          schedules={schedules}
          notifications={previewNotifs}
          distributions={role === 'admin' ? [] : citizenDistributions}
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
              ? user.displayName || 'সুপার অ্যাডমিন (প্রিভিউ)'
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
          isAdminPreview={role === 'admin'}
          onExitPreview={() => setPreviewSubAdmin(false)}
          settings={settings}
          products={products}
          schedules={schedules}
          beneficiaries={allBeneficiaries}
          distributions={allDistributions}
          notifications={allNotifications}
          stockLogs={stockLogs}
          smsLogs={smsLogs}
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
          settings={settings}
          products={products}
          schedules={schedules}
          beneficiaries={allBeneficiaries}
          distributions={allDistributions}
          notifications={allNotifications}
          subAdmins={subAdmins}
          stockLogs={stockLogs}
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
        onCitizenAuth={handleCitizenAuth}
        onRedirectLogin={handleRedirectLogin}
        authLoading={authLoading}
        authError={authError}
        onDismissAuthError={() => setAuthError(null)}
      />
      <OfflineIndicator />
    </>
  );
}
