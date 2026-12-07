import crypto from 'node:crypto';
import firebaseConfig from '../../firebase-applet-config.json';

export const PHONE_REGEX = /^01[0-9]{9}$/;
export const OTP_REGEX = /^[0-9]{6}$/;
export const DATE_REGEX = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
export const BOOTSTRAPPED_ADMIN_EMAIL = 'ahmadshorif00001@gmail.com';

const CONTROL_CHARS_REGEX = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const FORBIDDEN_OBJ_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export const ALLOWED_BEN_STATUS = new Set(['pending', 'approved', 'rejected', 'suspended']);
export const ALLOWED_COLLECTED_BY = new Set(['beneficiary', 'nominee']);
export const ALLOWED_EXPENSE_CATEGORY = new Set([
  'procurement',
  'transport',
  'salary',
  'utility',
  'other',
]);

export const SUPABASE_URL =
  process.env.SUPABASE_URL ||
  process.env.VITE_SUPABASE_URL ||
  'https://sopfgeicltujlislpydt.supabase.co';

export const SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY || '';
export const SUPABASE_PUBLISHABLE_KEY =
  process.env.SUPABASE_PUBLISHABLE_KEY ||
  process.env.VITE_SUPABASE_ANON_KEY ||
  'sb_publishable_IloCw_AAjmro6HNqFuXp4g_evCB5wbB';

// Use explicit env var in production, falling back to unpredictable cryptographically random runtime bytes
const OTP_HMAC_SECRET =
  (process.env.OTP_HMAC_SECRET || '').trim() || crypto.randomBytes(32).toString('hex');

export interface ApiRequest {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: Record<string, unknown>;
}

export interface ApiResponse {
  status(code: number): ApiResponse;
  json(payload: unknown): void;
  setHeader?(name: string, value: string): void;
}

export interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  idToken: string;
}

export function applyApiSecurityHeaders(res: ApiResponse): void {
  res.setHeader?.('X-Content-Type-Options', 'nosniff');
  res.setHeader?.('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader?.('Cache-Control', 'no-store');
  res.setHeader?.('Pragma', 'no-cache');
}

export function verifySameOriginRequest(req: ApiRequest, res: ApiResponse): boolean {
  const rawOrigin = req.headers.origin;
  const originHeader = (Array.isArray(rawOrigin) ? rawOrigin[0] : rawOrigin || '').trim();
  if (!originHeader) return true;
  try {
    const originHost = new URL(originHeader).host.toLowerCase();
    const rawHost = req.headers['x-forwarded-host'] || req.headers.host;
    const reqHost = (Array.isArray(rawHost) ? rawHost[0] : rawHost || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    const envAppHost = (() => {
      const raw = (process.env.APP_URL || '').trim();
      if (!raw || raw === 'MY_APP_URL') return '';
      try {
        return new URL(raw).host.toLowerCase();
      } catch {
        return '';
      }
    })();
    if (originHost && reqHost && originHost !== reqHost && originHost !== envAppHost) {
      res.status(403).json({ ok: false, error: 'অননুমোদিত ক্রস-অরিজিন অনুরোধ ব্লক করা হয়েছে।' });
      return false;
    }
    return true;
  } catch {
    res.status(403).json({ ok: false, error: 'অবৈধ Origin হেডার।' });
    return false;
  }
}

export function stripControlChars(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(CONTROL_CHARS_REGEX, '').trim().slice(0, maxLen);
}

export function hasInjectionKey(value: unknown, depth = 0): boolean {
  if (depth > 12) return true;
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value)) {
    return value.some((item) => hasInjectionKey(item, depth + 1));
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_OBJ_KEYS.has(k)) return true;
    if (k.startsWith('$') && /^\$[a-zA-Z0-9_]+$/.test(k)) return true;
    if (hasInjectionKey(v, depth + 1)) return true;
  }
  return false;
}

export function isSafeExternalWebhookUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.username || parsed.password) {
      return false;
    }
    if (parsed.protocol !== 'https:') {
      return false;
    }
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (
      !host ||
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '0.0.0.0' ||
      host === 'metadata.google.internal' ||
      host === 'metadata' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host.endsWith('.localhost') ||
      host.startsWith('10.') ||
      host.startsWith('127.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      host.startsWith('100.64.') ||
      host.startsWith('fe80:') ||
      host.startsWith('fc00:') ||
      host.startsWith('fd') ||
      host.startsWith('::ffff:127.') ||
      host.startsWith('::ffff:10.') ||
      host.startsWith('::ffff:192.168.') ||
      host.startsWith('::ffff:169.254.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      /^(?:\d+|0x[0-9a-f]+)$/i.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function hashOtp(key: string, code: string): string {
  return crypto
    .createHmac('sha256', OTP_HMAC_SECRET)
    .update(`${key}:${code}`)
    .digest('hex');
}

export function signOtpChallenge(uid: string, phone: string, code: string, expiresAt: number): string {
  const key = `${uid}:${phone}`;
  const codeHash = hashOtp(key, code);
  const payload = Buffer.from(
    JSON.stringify({ uid, phone, codeHash, expiresAt }),
    'utf-8'
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', OTP_HMAC_SECRET)
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyOtpChallenge(
  token: string,
  uid: string,
  phone: string,
  code: string
): { ok: boolean; error?: string } {
  if (!token || token.length > 2048) {
    return { ok: false, error: 'অবৈধ OTP টোকেন।' };
  }
  const parts = token.split('.');
  if (parts.length !== 2) {
    return { ok: false, error: 'অবৈধ OTP টোকেন।' };
  }
  const [payloadB64, sigB64] = parts;
  const expectedSig = crypto
    .createHmac('sha256', OTP_HMAC_SECRET)
    .update(payloadB64)
    .digest('base64url');

  const sigBuf = Buffer.from(sigB64);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { ok: false, error: 'OTP যাচাইকরণ টোকেন বৈধ নয়।' };
  }

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf-8')) as {
      uid?: string;
      phone?: string;
      codeHash?: string;
      expiresAt?: number;
    };
    if (parsed.uid !== uid || parsed.phone !== phone) {
      return { ok: false, error: 'OTP অনুরোধটি এই অ্যাকাউন্ট বা নম্বরের সাথে মিলছে না।' };
    }
    if (!parsed.expiresAt || Date.now() > parsed.expiresAt) {
      return { ok: false, error: 'OTP-এর মেয়াদ শেষ হয়ে গেছে। নতুন OTP নিন।' };
    }
    const actualHash = Buffer.from(hashOtp(`${uid}:${phone}`, code), 'hex');
    const expectedHash = Buffer.from(parsed.codeHash || '', 'hex');
    if (actualHash.length !== expectedHash.length || !crypto.timingSafeEqual(actualHash, expectedHash)) {
      return { ok: false, error: 'OTP কোডটি সঠিক নয়। আবার চেষ্টা করুন।' };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'OTP যাচাই করতে ব্যর্থ।' };
  }
}

async function fetchFirestoreDocRaw(
  docPath: string,
  idToken: string
): Promise<{ status: number; fields?: Record<string, { booleanValue?: boolean }> }> {
  const projectId = firebaseConfig.projectId || '';
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  if (!projectId) return { status: 500 };
  const safePath = docPath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(dbId)}/documents/${safePath}`;
  const resp = await fetch(url, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (!resp.ok) return { status: resp.status };
  const json = (await resp.json()) as { fields?: Record<string, { booleanValue?: boolean }> };
  return { status: 200, fields: json.fields };
}

export async function isVerifiedAdmin(user: VerifiedFirebaseUser): Promise<boolean> {
  if (!user.emailVerified || !user.email) return false;
  const email = user.email.toLowerCase();
  if (email === BOOTSTRAPPED_ADMIN_EMAIL) return true;
  const doc = await fetchFirestoreDocRaw(`admins/${email}`, user.idToken);
  return doc.status === 200 && Boolean(doc.fields);
}

export async function isVerifiedStaff(user: VerifiedFirebaseUser): Promise<boolean> {
  if (await isVerifiedAdmin(user)) return true;
  if (!user.emailVerified || !user.email) return false;
  const doc = await fetchFirestoreDocRaw(`subAdmins/${user.email.toLowerCase()}`, user.idToken);
  return doc.status === 200 && Boolean(doc.fields) && doc.fields?.isSuspended?.booleanValue !== true;
}

export async function verifyFirebaseRequest(
  req: ApiRequest,
  res: ApiResponse
): Promise<VerifiedFirebaseUser | null> {
  applyApiSecurityHeaders(res);
  const rawAuth = req.headers.authorization;
  const authHeader = Array.isArray(rawAuth) ? rawAuth[0] || '' : rawAuth || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match || !match[1]) {
    res.status(401).json({ ok: false, error: 'অননুমোদিত অনুরোধ (লগইন টোকেন অনুপস্থিত)।' });
    return null;
  }

  const idToken = match[1].trim();
  const apiKey = process.env.FIREBASE_API_KEY || firebaseConfig.apiKey || '';
  if (!apiKey) {
    res.status(500).json({ ok: false, error: 'Firebase API কনফিগারেশন পাওয়া যায়নি।' });
    return null;
  }

  try {
    const verifyRes = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!verifyRes.ok) {
      res.status(401).json({ ok: false, error: 'অবৈধ বা মেয়াদোত্তীর্ণ সেশন টোকেন।' });
      return null;
    }
    const data = (await verifyRes.json()) as {
      users?: Array<{
        localId?: string;
        email?: string;
        emailVerified?: boolean;
        phoneNumber?: string;
      }>;
    };
    const user = data.users?.[0];
    const rawEmail = typeof user?.email === 'string' ? user.email.trim().toLowerCase() : '';
    const rawPhone = typeof user?.phoneNumber === 'string' ? user.phoneNumber.trim() : '';
    const validBdPhone = /^\+8801[0-9]{9}$/.test(rawPhone) ? rawPhone.slice(3, 14) : '';
    const hasVerifiedEmail = Boolean(rawEmail && user?.emailVerified);
    const isSyntheticCitizenEmail = /^nid_[0-9]{10,17}@citizen\.jonosheba\.local$/.test(rawEmail);
    if (!user?.localId || (!hasVerifiedEmail && !isSyntheticCitizenEmail && !validBdPhone)) {
      res.status(401).json({ ok: false, error: 'ব্যবহারকারী যাচাই করা যায়নি।' });
      return null;
    }
    return {
      uid: user.localId,
      email: rawEmail || `phone_${validBdPhone}@phone.jonosheba.local`,
      emailVerified: hasVerifiedEmail,
      idToken,
    };
  } catch {
    res.status(401).json({ ok: false, error: 'টোকেন যাচাই করতে ব্যর্থ।' });
    return null;
  }
}

export async function dispatchSmsViaGateway(
  phone: string,
  message: string
): Promise<'sent' | 'queued_gateway_unconfigured' | 'failed'> {
  const gatewayUrl = (process.env.SMS_GATEWAY_URL || '').trim();
  if (!gatewayUrl) {
    return 'queued_gateway_unconfigured';
  }
  if (!isSafeExternalWebhookUrl(gatewayUrl)) {
    return 'failed';
  }
  const apiKey = (process.env.SMS_API_KEY || '').trim();
  const senderId = (process.env.SMS_SENDER_ID || 'JonoSheba').trim();

  try {
    const resp = await fetch(gatewayUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}`, 'X-Api-Key': apiKey } : {}),
      },
      body: JSON.stringify({
        to: phone,
        senderId,
        message,
      }),
    });
    return resp.ok ? 'sent' : 'failed';
  } catch {
    return 'failed';
  }
}

export function hashCitizenPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyCitizenPassword(password: string, storedHash: string): boolean {
  if (!password || password.length > 128 || !storedHash || storedHash.length > 300) {
    return false;
  }
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }
  const [, salt, expectedHex] = parts;
  if (
    salt.length !== 32 ||
    expectedHex.length !== 128 ||
    !/^[a-f0-9]+$/i.test(salt) ||
    !/^[a-f0-9]+$/i.test(expectedHex)
  ) {
    return false;
  }
  try {
    const derivedBuf = crypto.scryptSync(password, salt, 64);
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    if (derivedBuf.length !== expectedBuf.length) {
      return false;
    }
    return crypto.timingSafeEqual(derivedBuf, expectedBuf);
  } catch {
    return false;
  }
}
