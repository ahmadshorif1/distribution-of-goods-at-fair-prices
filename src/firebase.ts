import { initializeApp } from 'firebase/app';
import {
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  signOut,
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
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

// Scoped public Firebase Cloud Messaging (Web Push certificate) VAPID key pair
export const FIREBASE_VAPID_KEY =
  ((import.meta.env.VITE_FIREBASE_VAPID_KEY as string | undefined) || '').trim() ||
  'BEUQajZShE-VxeOO8hG2IMucCdfOO9cn6H1Z1HuMdxSzJAGkPuFi5eTMtZT6Xi502UaxmuEZ2016VMaVoxFG_eM';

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

type InternalPopupResolver = {
  _initialize?: (authInstance: typeof auth) => Promise<unknown>;
  _originValidation?: (authInstance: typeof auth) => Promise<unknown>;
};

let warmupStarted = false;

/**
 * Firebase Auth skips proactive iframe loading on Desktop Chrome/Edge
 * (`_shouldInitProactively` only returns true on mobile/Safari/iOS).
 * Lazy loading `__/auth/iframe` + `gapi` inside the click handler can expire
 * Chrome's transient user-gesture window and trigger `auth/popup-blocked`.
 * Pre-warming the resolver on page load makes `signInWithPopup` open synchronously.
 */
export function warmUpGooglePopupAuth(): void {
  if (warmupStarted || typeof window === 'undefined') return;
  warmupStarted = true;

  const runWarmup = async () => {
    try {
      await auth.authStateReady();
      const resolver = (auth as unknown as { _popupRedirectResolver?: InternalPopupResolver })
        ._popupRedirectResolver;
      await resolver?._initialize?.(auth);
      await resolver?._originValidation?.(auth);
    } catch {
      // Non-fatal: signInWithPopup will retry initialization if needed
    }
  };

  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', () => void runWarmup(), { once: true });
  } else {
    void runWarmup();
  }
}

warmUpGooglePopupAuth();

export async function signInWithGoogle() {
  try {
    return await signInWithPopup(auth, googleProvider);
  } catch (err: unknown) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code || '')
        : '';
    if (
      code === 'auth/internal-error' ||
      code === 'auth/popup-blocked' ||
      code === 'auth/cancelled-popup-request' ||
      code === 'auth/unauthorized-domain'
    ) {
      return signInWithGoogleRedirect();
    }
    throw err;
  }
}

export async function signInWithGoogleRedirect() {
  try {
    sessionStorage.setItem(REDIRECT_PENDING_KEY, '1');
  } catch {
    // ignore storage errors
  }
  return signInWithRedirect(auth, googleProvider);
}

export async function resolveGoogleRedirectResult() {
  let wasPending = false;
  try {
    wasPending = sessionStorage.getItem(REDIRECT_PENDING_KEY) === '1';
  } catch {
    wasPending = false;
  }

  try {
    const result = await getRedirectResult(auth);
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

export async function signOutUser() {
  return signOut(auth);
}
