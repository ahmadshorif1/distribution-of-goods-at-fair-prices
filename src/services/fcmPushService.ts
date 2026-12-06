import {
  getMessaging,
  getToken,
  isSupported as isFcmMessagingSupported,
  onMessage,
  type MessagePayload,
  type Messaging,
} from 'firebase/messaging';
import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { app, db, FIREBASE_VAPID_KEY } from '../firebase';
import { isPushSupported, requestPushPermission, triggerBrowserPush } from './gateway';
import { normalizeEmail } from '../utils/helpers';

const FCM_SW_URL = '/firebase-messaging-sw.js';
const FCM_SW_SCOPE = '/firebase-cloud-messaging-push-scope';
const TOKEN_STORAGE_PREFIX = 'tcb_fcm_token_v1_';

export type FcmUserRole = 'admin' | 'sub_admin' | 'citizen';

export interface FcmRegistrationResult {
  ok: boolean;
  permission: NotificationPermission | 'unsupported';
  token?: string;
  savedToFirestore?: boolean;
  reason?: string;
}

let cachedMessagingPromise: Promise<Messaging | null> | null = null;

async function getMessagingInstance(): Promise<Messaging | null> {
  if (typeof window === 'undefined' || !window.isSecureContext) return null;
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return null;
  if (!cachedMessagingPromise) {
    cachedMessagingPromise = isFcmMessagingSupported()
      .then((supported) => (supported ? getMessaging(app) : null))
      .catch(() => null);
  }
  return cachedMessagingPromise;
}

async function ensureFcmServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
  try {
    const existing = await navigator.serviceWorker.getRegistration(FCM_SW_SCOPE);
    const reg =
      existing ||
      (await navigator.serviceWorker.register(FCM_SW_URL, {
        scope: FCM_SW_SCOPE,
        updateViaCache: 'none',
      }));

    if (reg.active) return reg;

    const worker = reg.installing || reg.waiting;
    if (!worker) return reg;

    await new Promise<void>((resolve) => {
      const timeout = window.setTimeout(resolve, 4000);
      const handleState = () => {
        if (worker.state === 'activated' || worker.state === 'redundant') {
          window.clearTimeout(timeout);
          worker.removeEventListener('statechange', handleState);
          resolve();
        }
      };
      worker.addEventListener('statechange', handleState);
    });
    return reg;
  } catch {
    return null;
  }
}

async function computeTokenDocId(email: string, token: string): Promise<string> {
  const raw = `${normalizeEmail(email)}::${token}`;
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const encoded = new TextEncoder().encode(raw);
      const digest = await crypto.subtle.digest('SHA-256', encoded);
      const hex = Array.from(new Uint8Array(digest))
        .slice(0, 16)
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      return `fcm_${hex}`;
    }
  } catch {
    // fallback deterministic hash below
  }
  let h = 2166136261;
  for (let i = 0; i < raw.length; i += 1) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const suffix = token.replace(/[^a-zA-Z0-9]/g, '').slice(-16) || 'dev';
  return `fcm_${(h >>> 0).toString(16)}_${suffix}`;
}

function detectPlatform(): 'web' | 'web_pwa' {
  if (typeof window === 'undefined') return 'web';
  const isStandalone =
    window.matchMedia?.('(display-mode: standalone)')?.matches === true ||
    Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
  return isStandalone ? 'web_pwa' : 'web';
}

export function getCachedFcmToken(email: string): string | null {
  try {
    const cleanEmail = normalizeEmail(email || '');
    if (!cleanEmail) return null;
    const raw = localStorage.getItem(`${TOKEN_STORAGE_PREFIX}${cleanEmail}`);
    return raw && raw.length >= 20 ? raw : null;
  } catch {
    return null;
  }
}

function saveCachedFcmToken(email: string, token: string): void {
  try {
    const cleanEmail = normalizeEmail(email || '');
    if (!cleanEmail || !token) return;
    localStorage.setItem(`${TOKEN_STORAGE_PREFIX}${cleanEmail}`, token);
  } catch {
    // ignore storage quota errors
  }
}

export function getVapidKeySummary(): { configured: boolean; preview: string } {
  const key = (FIREBASE_VAPID_KEY || '').trim();
  if (key.length < 24) {
    return { configured: false, preview: '' };
  }
  return {
    configured: true,
    preview: `${key.slice(0, 10)}...${key.slice(-8)}`,
  };
}

/**
 * Registers the browser/PWA with Firebase Cloud Messaging using the configured
 * Web Push certificate VAPID public key (`FIREBASE_VAPID_KEY`), caches the token
 * locally, and persists it safely in Firestore `pushTokens/{tokenId}`.
 */
export async function registerFcmPushToken(params: {
  uid: string;
  email: string;
  role: FcmUserRole;
  ward?: string;
  nidNumber?: string;
  requestPermissionIfDefault?: boolean;
}): Promise<FcmRegistrationResult> {
  if (!isPushSupported()) {
    return { ok: false, permission: 'unsupported', reason: 'এই ব্রাউজারে পুশ নোটিফিকেশন সমর্থিত নয়।' };
  }

  let permission: NotificationPermission | 'unsupported' = Notification.permission;
  if (permission === 'default' && params.requestPermissionIfDefault) {
    permission = await requestPushPermission();
  }
  if (permission !== 'granted') {
    return {
      ok: false,
      permission,
      reason:
        permission === 'denied'
          ? 'ব্রাউজার থেকে নোটিফিকেশন অনুমতি ব্লক করা আছে।'
          : 'পুশ নোটিফিকেশনের অনুমতি এখনো দেওয়া হয়নি।',
    };
  }

  const vapidKey = (FIREBASE_VAPID_KEY || '').trim();
  if (!vapidKey) {
    return { ok: false, permission, reason: 'Web Push VAPID Key সেট করা নেই।' };
  }

  const messaging = await getMessagingInstance();
  if (!messaging) {
    return {
      ok: false,
      permission,
      reason: 'ব্যাকগ্রাউন্ড Web Push (FCM) এই ব্রাউজার/এনভায়রনমেন্টে সীমাবদ্ধ; লোকাল ব্রাউজার নোটিফিকেশন সক্রিয় আছে।',
    };
  }

  const swReg = await ensureFcmServiceWorker();
  if (!swReg) {
    return {
      ok: false,
      permission,
      reason: 'পুশ সার্ভিস ওয়ার্কার চালু করা যায়নি; সাধারণ ব্রাউজার নোটিফিকেশন চালু আছে।',
    };
  }

  let token = '';
  try {
    token = await getToken(messaging, {
      vapidKey,
      serviceWorkerRegistration: swReg,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      permission,
      reason: `FCM টোকেন পাওয়া যায়নি (${msg.slice(0, 90)})`,
    };
  }

  if (!token || token.length < 20) {
    return { ok: false, permission, reason: 'বৈধ FCM ডিভাইস টোকেন তৈরি হয়নি।' };
  }

  const cleanEmail = normalizeEmail(params.email);
  saveCachedFcmToken(cleanEmail, token);

  let savedToFirestore = false;
  if (params.uid && cleanEmail) {
    try {
      const tokenDocId = await computeTokenDocId(cleanEmail, token);
      const tokenRef = doc(db, 'pushTokens', tokenDocId);
      const cleanWard = (params.ward || '').trim().slice(0, 80);
      const cleanNid = (params.nidNumber || '').replace(/\D/g, '');
      const validNid = cleanNid.length >= 10 && cleanNid.length <= 17 ? cleanNid : '';
      const cleanUa = (typeof navigator !== 'undefined' ? navigator.userAgent : '').slice(0, 180);
      const platform = detectPlatform();
      const vapidKeyPrefix = vapidKey.slice(0, 16);

      const existingSnap = await getDoc(tokenRef);
      if (existingSnap.exists()) {
        const updatePayload: Record<string, unknown> = {
          role: params.role,
          token: token.slice(0, 512),
          platform,
          vapidKeyPrefix,
          userAgent: cleanUa,
          updatedAt: serverTimestamp(),
        };
        if (cleanWard) updatePayload.ward = cleanWard;
        if (validNid) updatePayload.nidNumber = validNid;
        await updateDoc(tokenRef, updatePayload);
      } else {
        const createPayload: Record<string, unknown> = {
          ownerUid: params.uid.slice(0, 128),
          ownerEmail: cleanEmail.slice(0, 160),
          role: params.role,
          token: token.slice(0, 512),
          platform,
          vapidKeyPrefix,
          userAgent: cleanUa,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (cleanWard) createPayload.ward = cleanWard;
        if (validNid) createPayload.nidNumber = validNid;
        await setDoc(tokenRef, createPayload);
      }
      savedToFirestore = true;
    } catch {
      // Non-fatal: keep local FCM token active even if external Firestore rules are not deployed yet
      savedToFirestore = false;
    }
  }

  return {
    ok: true,
    permission,
    token,
    savedToFirestore,
  };
}

/**
 * Listens for foreground Firebase Cloud Messaging push payloads while the app is open
 * and surfaces them via the native Notification API.
 */
export function subscribeForegroundFcmMessages(
  onReceive?: (payload: MessagePayload) => void
): () => void {
  let cancelled = false;
  let unsubscribeFn: (() => void) | null = null;

  void getMessagingInstance().then((messaging) => {
    if (cancelled || !messaging) return;
    try {
      unsubscribeFn = onMessage(messaging, (payload) => {
        const title = payload.notification?.title || payload.data?.title || 'জনসেবা রেশন';
        const body =
          payload.notification?.body ||
          payload.data?.body ||
          payload.data?.message ||
          'নতুন নোটিফিকেশন এসেছে।';
        void triggerBrowserPush(title, body);
        onReceive?.(payload);
      });
    } catch {
      // ignore listener errors
    }
  });

  return () => {
    cancelled = true;
    if (unsubscribeFn) {
      try {
        unsubscribeFn();
      } catch {
        // ignore unsubscribe errors
      }
      unsubscribeFn = null;
    }
  };
}
