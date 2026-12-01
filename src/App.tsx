import React, { useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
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
  DEFAULT_SETTINGS,
  type AppNotification,
  type Beneficiary,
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
import { normalizeEmail } from './utils/helpers';
import { cacheOfflineVerificationData } from './hooks/useOfflineScanQueue';
import { BrandMark } from './components/BrandMark';
import { CitizenPortal, type CitizenTab } from './components/CitizenPortal';
import { OfflineIndicator } from './components/OfflineIndicator';
import { StaffDashboard, type StaffTab } from './components/StaffDashboard';
import { SubAdminDashboard } from './components/SubAdminDashboard';
import { VisitLandingPage } from './components/VisitLandingPage';

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [role, setRole] = useState<UserRole>('citizen');
  const [roleLoading, setRoleLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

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

  // Startup connection validation & pending redirect auth resolution
  useEffect(() => {
    testConnection();
    resolveGoogleRedirectResult().catch((err: unknown) => {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      if (code === 'auth/unauthorized-domain') {
        const host = typeof window !== 'undefined' ? window.location.hostname : '';
        setAuthError(
          `এই ডোমেইন (${host}) Firebase-এ অনুমোদিত নয়। Firebase Console > Authentication > Settings > Authorized domains-এ গিয়ে "${host}" যুক্ত করুন।`
        );
      }
    });
  }, []);

  // Auth listener & Role Resolution
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (firebaseUser) => {
      setUser(firebaseUser);
      if (!firebaseUser || !firebaseUser.email) {
        setRole('citizen');
        setSubAdminProfile(null);
        setPreviewSubAdmin(false);
        setPreviewCitizen(false);
        setAuthReady(true);
        setRoleLoading(false);
        return;
      }

      setRoleLoading(true);
      const email = normalizeEmail(firebaseUser.email);

      try {
        if (email === BOOTSTRAPPED_ADMIN_EMAIL) {
          setRole('admin');
          setSubAdminProfile(null);
        } else {
          const adminDoc = await getDoc(doc(db, 'admins', email));
          if (adminDoc.exists()) {
            setRole('admin');
            setSubAdminProfile(null);
          } else {
            const subAdminDoc = await getDoc(doc(db, 'subAdmins', email));
            if (subAdminDoc.exists()) {
              const data = subAdminDoc.data() as Partial<SubAdminUser>;
              setRole('sub_admin');
              setSubAdminProfile({
                name: data.name || firebaseUser.displayName || 'সাব-অ্যাডমিন অফিসার',
                assignedWard: data.assignedWard || 'ইউনিট / ওয়ার্ড ০১',
                dealerName: data.dealerName,
                beneficiaryQuota: data.beneficiaryQuota,
                stockQuotaNote: data.stockQuotaNote,
              });
            } else {
              setRole('citizen');
              setSubAdminProfile(null);
            }
          }
        }
      } catch {
        setRole(email === BOOTSTRAPPED_ADMIN_EMAIL ? 'admin' : 'citizen');
        setSubAdminProfile(null);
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

  const handleLogin = async () => {
    setAuthError(null);
    try {
      await signInWithGoogle();
    } catch (err: unknown) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      if (code === 'auth/unauthorized-domain') {
        const host = typeof window !== 'undefined' ? window.location.hostname : '';
        setAuthError(
          `এই ডোমেইন (${host}) Firebase-এ অনুমোদিত নয়। Firebase Console > Authentication > Settings > Authorized domains-এ গিয়ে "${host}" যুক্ত করুন।`
        );
      } else if (code === 'auth/popup-blocked') {
        const isInIframe = typeof window !== 'undefined' && window.self !== window.top;
        if (!isInIframe) {
          try {
            await signInWithGoogleRedirect();
            return;
          } catch {
            // Fall through to helpful instructions if redirect also fails
          }
        }
        setAuthError(
          'ব্রাউজার পপ-আপ ব্লক করেছে। অ্যাড্রেস বারের ডান কোণার Pop-up blocked আইকনে ক্লিক করে "Always allow pop-ups" চালু করে পুনরায় Login-এ ক্লিক করুন।'
        );
      } else if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setAuthError('লগইন পপ-আপ বন্ধ করা হয়েছে। পুনরায় চেষ্টা করুন।');
      } else {
        setAuthError('লগইন সম্পন্ন হয়নি। অনুগ্রহ করে পপ-আপ অনুমতি দিয়ে পুনরায় চেষ্টা করুন।');
      }
    }
  };

  const handleRedirectLogin = async () => {
    setAuthError(null);
    try {
      await signInWithGoogleRedirect();
    } catch {
      setAuthError('রিডাইরেক্ট লগইন শুরু করা যায়নি। অনুগ্রহ করে ব্রাউজারে পপ-আপ অনুমতি দিয়ে Login করুন।');
    }
  };

  const handleLogout = async () => {
    setPreviewSubAdmin(false);
    setPreviewCitizen(false);
    setSubAdminProfile(null);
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
        onLogin={handleLogin}
        onRedirectLogin={handleRedirectLogin}
        authError={authError}
      />
      <OfflineIndicator />
    </>
  );
}
