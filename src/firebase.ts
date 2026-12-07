import { initializeApp } from 'firebase/app';
import {
  browserPopupRedirectResolver,
  createUserWithEmailAndPassword,
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

export const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
auth.languageCode = 'bn';

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

// Scoped public Firebase Cloud Messaging (Web Push certificate) VAPID key pair
export const FIREBASE_VAPID_KEY =
  ((import.meta.env.VITE_FIREBASE_VAPID_KEY as string | undefined) || '').trim() ||
  'BEUQajZShE-VxeOO8hG2IMucCdfOO9cn6H1Z1HuMdxSzJAGkPuFi5eTMtZT6Xi502UaxmuEZ2016VMaVoxFG_eM';

export const BD_E164_REGEX = /^\+8801[0-9]{9}$/;
export const CITIZEN_NID_EMAIL_REGEX = /^nid_[0-9]{10,17}@citizen\.jonosheba\.local$/i;
export const CITIZEN_PHONE_EMAIL_REGEX = /^phone_01[0-9]{9}@phone\.jonosheba\.local$/i;

/**
 * Deterministic internal Firebase Auth email for standalone NID + Phone citizen accounts.
 * Always lowercase so it matches `firestore.rules` `hasCitizenPasswordAuth()`.
 */
export function buildCitizenNidEmail(nidNumber: string): string {
  const digits = nidNumber.replace(/[^\d]/g, '').trim();
  return `nid_${digits}@citizen.jonosheba.local`;
}

export function isCitizenNidAccountKey(key: string): boolean {
  return CITIZEN_NID_EMAIL_REGEX.test((key || '').trim());
}

export function isPhoneOnlyAccountKey(key: string): boolean {
  return CITIZEN_PHONE_EMAIL_REGEX.test((key || '').trim());
}

/**
 * Extracts normalized 11-digit BD mobile number (01XXXXXXXXX) when Firebase Auth
 * has a verified Bangladesh phone number attached to the user (legacy compatibility).
 */
export function getVerifiedBdPhone(firebaseUser: User | null | undefined): string {
  const raw = (firebaseUser?.phoneNumber || '').trim();
  if (BD_E164_REGEX.test(raw)) {
    return raw.slice(3, 14);
  }
  return '';
}

/**
 * Returns the canonical account key used across Firestore collections:
 * - Verified Google email user -> lowercase Google email
 * - Standalone NID + Phone citizen user -> nid_<nidNumber>@citizen.jonosheba.local
 * - Legacy Phone SMS citizen user -> phone_01XXXXXXXXX@phone.jonosheba.local
 * Must stay synchronized with `userEmail()` in `firestore.rules`.
 */
export function getUserIdentityKey(firebaseUser: User | null | undefined): string {
  if (!firebaseUser) return '';
  if (firebaseUser.email && firebaseUser.email.trim()) {
    return firebaseUser.email.trim().toLowerCase();
  }
  const phone11 = getVerifiedBdPhone(firebaseUser);
  if (phone11) {
    return `phone_${phone11}@phone.jonosheba.local`;
  }
  return '';
}

/**
 * Formats an account key cleanly for UI display so synthetic internal keys
 * never appear raw in headers or profile cards.
 */
export function formatAccountContactLabel(key: string, fallbackPhone?: string): string {
  const trimmed = (key || '').trim();
  if (isCitizenNidAccountKey(trimmed)) {
    if (fallbackPhone && /^01[0-9]{9}$/.test(fallbackPhone.trim())) {
      return `+88${fallbackPhone.trim()}`;
    }
    const nid = trimmed.slice(4, trimmed.indexOf('@'));
    return `NID: ${nid}`;
  }
  if (isPhoneOnlyAccountKey(trimmed)) {
    const num = trimmed.slice(6, 17);
    return `+88${num}`;
  }
  return trimmed || (fallbackPhone ? `+88${fallbackPhone}` : '');
}

/**
 * Returns true if the Firebase user has a valid session accepted by `firestore.rules`
 * (verified Google email, standalone NID citizen password account, or legacy verified BD phone).
 */
export function isVerifiedAuthUser(firebaseUser: User | null | undefined): boolean {
  if (!firebaseUser) return false;
  const email = (firebaseUser.email || '').trim().toLowerCase();
  if (email && firebaseUser.emailVerified) return true;
  if (email && isCitizenNidAccountKey(email)) return true;
  return Boolean(getVerifiedBdPhone(firebaseUser));
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    phoneNumber?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      phoneNumber: auth.currentUser?.phoneNumber,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

const REDIRECT_PENDING_KEY = 'tcb_pending_google_redirect';

/**
 * Clean popup-based Google Sign-In using the official resolver.
 */
export async function signInWithGoogle() {
  return signInWithPopup(auth, googleProvider, browserPopupRedirectResolver);
}

export async function signInWithGoogleRedirect() {
  try {
    sessionStorage.setItem(REDIRECT_PENDING_KEY, '1');
  } catch {
    // ignore storage errors
  }
  return signInWithRedirect(auth, googleProvider, browserPopupRedirectResolver);
}

export async function resolveGoogleRedirectResult() {
  let wasPending = false;
  try {
    wasPending = sessionStorage.getItem(REDIRECT_PENDING_KEY) === '1';
  } catch {
    wasPending = false;
  }

  try {
    const result = await getRedirectResult(auth, browserPopupRedirectResolver);
    try {
      sessionStorage.removeItem(REDIRECT_PENDING_KEY);
    } catch {
      // ignore storage errors
    }
    return { result, wasPending };
  } catch (err) {
    try {
      sessionStorage.removeItem(REDIRECT_PENDING_KEY);
    } catch {
      // ignore storage errors
    }
    throw err;
  }
}

/**
 * Simple standalone Citizen Sign Up (NO Google, NO SMS OTP) using Firebase Email/Password
 * on the free Spark tier. Uses NID as unique identifier and 11-digit BD mobile number as password.
 */
export async function signUpWithNidAndPhone(
  nidNumber: string,
  phoneAsPassword: string,
  displayName?: string
) {
  const internalEmail = buildCitizenNidEmail(nidNumber);
  const credential = await createUserWithEmailAndPassword(auth, internalEmail, phoneAsPassword);
  if (displayName && displayName.trim()) {
    try {
      await updateProfile(credential.user, { displayName: displayName.trim() });
    } catch {
      // non-fatal
    }
  }
  return credential;
}

/**
 * Simple standalone Citizen Login (NO Google, NO SMS OTP) using Firebase Email/Password.
 * Uses NID as unique identifier and registered 11-digit BD mobile number as password.
 */
export async function loginWithNidAndPhone(nidNumber: string, phoneAsPassword: string) {
  const internalEmail = buildCitizenNidEmail(nidNumber);
  return signInWithEmailAndPassword(auth, internalEmail, phoneAsPassword);
}

export function extractFirebaseErrorCode(err: unknown): string {
  if (typeof err === 'object' && err !== null && 'code' in err) {
    return String((err as { code?: unknown }).code || '');
  }
  return '';
}

export function formatCitizenPasswordAuthError(
  err: unknown,
  intent: 'signup' | 'login'
): string {
  const code = extractFirebaseErrorCode(err);
  const host = typeof window !== 'undefined' ? window.location.hostname : '';

  if (code === 'auth/email-already-in-use') {
    return 'এই NID নম্বর দিয়ে ইতিমধ্যে একটি অ্যাকাউন্ট তৈরি করা আছে। অনুগ্রহ করে Login ট্যাবে গিয়ে NID নাম, NID নম্বর ও মোবাইল নম্বর দিয়ে লগইন করুন।';
  }
  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found'
  ) {
    return intent === 'login'
      ? 'NID নম্বর অথবা মোবাইল নম্বর (পাসওয়ার্ড) সঠিক নয়, অথবা এখনো অ্যাকাউন্ট নিবন্ধিত হয়নি। নতুন হলে Sign Up ট্যাবে গিয়ে নিবন্ধন করুন।'
      : 'তথ্য যাচাই করা যায়নি। অনুগ্রহ করে সঠিক NID ও মোবাইল নম্বর দিন।';
  }
  if (code === 'auth/operation-not-allowed' || code === 'auth/admin-restricted-operation') {
    return 'Firebase Console-এ "Email/Password" সাইন-ইন অপশনটি এখনো চালু করা হয়নি। Firebase Console → Authentication → Sign-in method → Email/Password চালু (Enable) করে Save করুন (সম্পূর্ণ ফ্রি), অথবা উপরের "Google দিয়ে লগইন করুন" বাটন ব্যবহার করুন।';
  }
  if (code === 'auth/weak-password') {
    return 'পাসওয়ার্ড (মোবাইল নম্বর) কমপক্ষে ৬ সংখ্যার হতে হবে। সঠিক ১১ ডিজিটের মোবাইল নম্বর দিন।';
  }
  if (code === 'auth/too-many-requests') {
    return 'বারবার ভুল চেষ্টার কারণে সাময়িকভাবে লগইন স্থগিত রয়েছে। কিছুক্ষণ পর আবার চেষ্টা করুন।';
  }
  if (code === 'auth/network-request-failed') {
    return 'ইন্টারনেট বা Firebase সার্ভারের সাথে সংযোগ স্থাপন করা যায়নি। নেটওয়ার্ক যাচাই করে পুনরায় চেষ্টা করুন।';
  }
  if (code === 'auth/unauthorized-domain') {
    return `এই ডোমেইন (${host}) Firebase Authorized domains-এ যুক্ত নেই।`;
  }
  if (code === 'auth/internal-error') {
    return `Firebase Auth ত্রুটি (auth/internal-error)। অনুগ্রহ করে পেজটি Hard Refresh (Ctrl+Shift+R) করে আবার চেষ্টা করুন এবং Firebase Console-এ Email/Password চালু আছে কিনা দেখুন।`;
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return `প্রক্রিয়া সম্পন্ন হয়নি (${code || 'অজানা ত্রুটি'})। অনুগ্রহ করে পুনরায় চেষ্টা করুন।`;
}

export async function signOutUser() {
  return signOut(auth);
}
