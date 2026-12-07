import { collection, doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { auth, db } from '../firebase';
import { VALIDATION_RULES, type SmsLog } from '../types';

export interface OtpSendResult {
  ok: boolean;
  deliveryMode?: 'sms_gateway' | 'preview';
  previewOtp?: string;
  expiresInSeconds?: number;
  otpToken?: string;
  error?: string;
}

export interface OtpVerifyResult {
  ok: boolean;
  verified?: boolean;
  error?: string;
}

export interface SmsDispatchRecipient {
  phone: string;
  name?: string;
}

export interface SmsDispatchResult {
  ok: boolean;
  deliveryMode?: 'sms_gateway' | 'preview';
  status: 'sent' | 'queued_gateway_unconfigured' | 'failed';
  count: number;
  error?: string;
}

const otpTokenCache = new Map<string, string>();

async function safeParseJson<T>(res: Response): Promise<T | null> {
  try {
    const text = await res.text();
    if (!text) return null;
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

async function getAuthHeaders(
  explicitIdToken?: string,
  forceRefresh = false
): Promise<Record<string, string>> {
  const token =
    explicitIdToken && !forceRefresh
      ? explicitIdToken
      : await auth.currentUser?.getIdToken(forceRefresh);
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

function formatApiHttpError(status: number, serverError?: string, fallback?: string): string {
  if (serverError) return serverError;
  if (status === 401) return 'লগইন সেশন যাচাই হয়নি (HTTP 401)। অনুগ্রহ করে পুনরায় চেষ্টা করুন।';
  if (status === 403) return 'অনুরোধের অনুমতি নেই (HTTP 403)।';
  if (status === 404) return 'সার্ভার API পাওয়া যায়নি (HTTP 404)।';
  if (status === 429) return 'অনেকবার চেষ্টা করা হয়েছে। ১ মিনিট পর আবার চেষ্টা করুন।';
  if (status >= 500) return `সার্ভার সাময়িক ত্রুটি (HTTP ${status})। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।`;
  return fallback || `অনুরোধ ব্যর্থ হয়েছে (HTTP ${status})।`;
}

export async function sendPhoneOtp(phone: string): Promise<OtpSendResult> {
  try {
    const cleanPhone = phone.trim();
    const headers = await getAuthHeaders();
    const res = await fetch('/api/otp/send', {
      method: 'POST',
      headers,
      body: JSON.stringify({ phone: cleanPhone }),
    });
    const data = await safeParseJson<OtpSendResult>(res);
    if (!res.ok || !data) {
      return { ok: false, error: data?.error || 'OTP পাঠানো যায়নি।' };
    }
    if (data.otpToken) {
      otpTokenCache.set(cleanPhone, data.otpToken);
    }
    return data;
  } catch {
    return { ok: false, error: 'সার্ভারের সাথে সংযোগ স্থাপন করা যায়নি।' };
  }
}

export async function verifyPhoneOtp(phone: string, code: string): Promise<OtpVerifyResult> {
  try {
    const cleanPhone = phone.trim();
    const headers = await getAuthHeaders();
    const otpToken = otpTokenCache.get(cleanPhone) || '';
    const res = await fetch('/api/otp/verify', {
      method: 'POST',
      headers,
      body: JSON.stringify({ phone: cleanPhone, code: code.trim(), otpToken }),
    });
    const data = await safeParseJson<OtpVerifyResult>(res);
    if (!res.ok || !data) {
      return { ok: false, error: data?.error || 'OTP যাচাই করা যায়নি।' };
    }
    if (data.ok && data.verified) {
      otpTokenCache.delete(cleanPhone);
    }
    return data;
  } catch {
    return { ok: false, error: 'সার্ভারের সাথে সংযোগ স্থাপন করা যায়নি।' };
  }
}

export async function sendSmsAndLog(params: {
  recipients: SmsDispatchRecipient[];
  message: string;
  purpose: SmsLog['purpose'];
  staffEmail: string;
  providerName?: string;
}): Promise<SmsDispatchResult> {
  const validMap = new Map<string, SmsDispatchRecipient>();
  params.recipients.forEach((r) => {
    const cleanPhone = (r.phone || '').trim();
    if (VALIDATION_RULES.PHONE_REGEX.test(cleanPhone) && !validMap.has(cleanPhone)) {
      validMap.set(cleanPhone, {
        phone: cleanPhone,
        name: r.name?.trim().slice(0, 100),
      });
    }
  });

  const uniqueRecipients = Array.from(validMap.values());
  if (uniqueRecipients.length === 0) {
    return {
      ok: false,
      status: 'failed',
      count: 0,
      error: 'কোনো বৈধ মোবাইল নম্বর পাওয়া যায়নি।',
    };
  }

  const cleanMessage = params.message.trim().slice(0, 500);
  if (!cleanMessage) {
    return {
      ok: false,
      status: 'failed',
      count: 0,
      error: 'SMS বার্তা খালি হতে পারবে না।',
    };
  }

  let finalStatus: SmsDispatchResult['status'] = 'queued_gateway_unconfigured';
  let deliveryMode: 'sms_gateway' | 'preview' = 'preview';
  let deliveredCount = 0;

  try {
    const headers = await getAuthHeaders();
    const batchRecipients = uniqueRecipients.slice(0, 200);
    const res = await fetch('/api/sms/send', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        recipients: batchRecipients,
        message: cleanMessage,
      }),
    });
    const data = await safeParseJson<Partial<SmsDispatchResult>>(res);
    if (res.ok && data?.ok) {
      finalStatus = data.status || 'queued_gateway_unconfigured';
      deliveryMode = data.deliveryMode || 'preview';
      deliveredCount = data.count || batchRecipients.length;
    } else {
      finalStatus = 'failed';
    }
  } catch {
    finalStatus = 'failed';
  }

  // Record audit entries in /smsLogs (up to 40 entries per action)
  try {
    const logTargets = uniqueRecipients.slice(0, 40);
    const batch = writeBatch(db);
    logTargets.forEach((rec) => {
      const ref = doc(collection(db, 'smsLogs'));
      const entry: Record<string, unknown> = {
        recipientPhone: rec.phone,
        message: cleanMessage,
        purpose: params.purpose,
        status: finalStatus,
        provider: (params.providerName || 'স্থানীয় SMS গেটওয়ে').slice(0, 80),
        createdBy: params.staffEmail,
        createdAt: serverTimestamp(),
      };
      if (rec.name) {
        entry.recipientName = rec.name;
      }
      batch.set(ref, entry);
    });
    await batch.commit();
  } catch {
    // non-fatal if log write fails
  }

  return {
    ok: finalStatus !== 'failed',
    deliveryMode,
    status: finalStatus,
    count: deliveredCount,
  };
}

// -------------------------------------------------------
// Web Push / Browser Notification Helpers
// -------------------------------------------------------
export function isPushSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function getPushPermission(): NotificationPermission | 'unsupported' {
  if (!isPushSupported()) return 'unsupported';
  return Notification.permission;
}

export async function requestPushPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (!isPushSupported()) return 'unsupported';
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export async function triggerBrowserPush(title: string, body: string): Promise<void> {
  if (!isPushSupported() || Notification.permission !== 'granted') return;
  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.ready;
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, {
          body: body.slice(0, 220),
          icon: '/pwa-192x192.png',
          badge: '/pwa-192x192.png',
        });
        return;
      }
    }
    new Notification(title, { body: body.slice(0, 220) });
  } catch {
    // ignore browser notification failures
  }
}

export async function hashPasswordOnServer(
  password: string,
  explicitIdToken?: string
): Promise<{ ok: boolean; passwordHash?: string; error?: string }> {
  try {
    const attempt = async (forceRefresh: boolean) => {
      const headers = await getAuthHeaders(explicitIdToken, forceRefresh);
      const res = await fetch('/api/auth/hash-password', {
        method: 'POST',
        headers,
        body: JSON.stringify({ password }),
      });
      const data = await safeParseJson<{ ok?: boolean; passwordHash?: string; error?: string }>(res);
      return { res, data };
    };

    let { res, data } = await attempt(false);
    if (res.status === 401 && auth.currentUser) {
      ({ res, data } = await attempt(true));
    }

    if (!res.ok || !data?.ok || !data.passwordHash) {
      return {
        ok: false,
        error: formatApiHttpError(res.status, data?.error, 'পাসওয়ার্ড এনক্রিপ্ট করা যায়নি।'),
      };
    }
    return { ok: true, passwordHash: data.passwordHash };
  } catch {
    return { ok: false, error: 'পাসওয়ার্ড সার্ভারে সংরক্ষণ করতে সংযোগ ব্যর্থ হয়েছে।' };
  }
}

export async function verifyPasswordOnServer(
  password: string,
  passwordHash: string,
  explicitIdToken?: string
): Promise<{ ok: boolean; valid: boolean; error?: string }> {
  try {
    const attempt = async (forceRefresh: boolean) => {
      const headers = await getAuthHeaders(explicitIdToken, forceRefresh);
      const res = await fetch('/api/auth/verify-password', {
        method: 'POST',
        headers,
        body: JSON.stringify({ password, passwordHash }),
      });
      const data = await safeParseJson<{ ok?: boolean; valid?: boolean; error?: string }>(res);
      return { res, data };
    };

    let { res, data } = await attempt(false);
    if (res.status === 401 && auth.currentUser) {
      ({ res, data } = await attempt(true));
    }

    if (!res.ok || !data?.ok) {
      return {
        ok: false,
        valid: false,
        error: formatApiHttpError(res.status, data?.error, 'পাসওয়ার্ড যাচাই করা যায়নি।'),
      };
    }
    return { ok: true, valid: Boolean(data.valid) };
  } catch {
    return { ok: false, valid: false, error: 'পাসওয়ার্ড যাচাই করতে সার্ভারের সাথে সংযোগ ব্যর্থ।' };
  }
}

export interface ServerEligibilityRow {
  productId: string;
  productName: string;
  unit: string;
  allowedMonthly: number;
  perDistributionLimit: number;
  alreadyReceived: number;
  requestedQty: number;
  remainingBefore: number;
  remainingAfter: number;
  availableStock?: number;
  eligible: boolean;
  reason?: string;
}

export interface ServerEligibilityResult {
  ok: boolean;
  eligible: boolean;
  source: 'firestore_server' | 'fallback';
  blockedCode?:
    | 'UNAUTHORIZED'
    | 'SCHEDULE_NOT_FOUND'
    | 'SCHEDULE_CANCELLED'
    | 'SCHEDULE_LOCKED'
    | 'BENEFICIARY_NOT_FOUND'
    | 'BENEFICIARY_NOT_APPROVED'
    | 'BENEFICIARY_SUSPENDED'
    | 'DUPLICATE_DISTRIBUTION'
    | 'OUT_OF_STOCK'
    | 'LIMIT_EXCEEDED';
  blockingReasons: string[];
  rows?: ServerEligibilityRow[];
  error?: string;
}

export async function verifyDistributionEligibilityOnServer(params: {
  nidNumber: string;
  scheduleId: string;
  distributionDate: string;
  monthlyFrequency?: number;
  items?: Array<{ productId: string; quantity: number }>;
  clientLimitOverride?: Record<
    string,
    { monthlyLimit: number; perDistributionLimit?: number; specialQuota?: number }
  >;
  clientMonthlyReceived?: Record<string, number>;
}): Promise<ServerEligibilityResult> {
  try {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/distribution/verify-eligibility', {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
    });
    const data = await safeParseJson<ServerEligibilityResult>(res);
    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        eligible: false,
        source: 'firestore_server',
        blockedCode: 'UNAUTHORIZED',
        blockingReasons: [data?.error || 'বিতরণ যাচাইয়ের অনুমতি নেই।'],
      };
    }
    if (!res.ok || !data) {
      return {
        ok: false,
        eligible: true,
        source: 'fallback',
        blockingReasons: [],
        error: data?.error || 'সার্ভার যাচাই অস্থায়ীভাবে অনুপলব্ধ।',
      };
    }
    return data;
  } catch {
    return {
      ok: false,
      eligible: true,
      source: 'fallback',
      blockingReasons: [],
      error: 'সার্ভারের সাথে সংযোগ পাওয়া যায়নি (অফলাইন/লোকাল যাচাই চালু)।',
    };
  }
}

