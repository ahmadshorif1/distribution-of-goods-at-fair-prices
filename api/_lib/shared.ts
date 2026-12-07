import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

interface FirebaseAppletConfig {
  apiKey?: string;
  projectId?: string;
  firestoreDatabaseId?: string;
}

function loadFirebaseConfig(): FirebaseAppletConfig {
  const candidates: Array<string | URL> = [
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
  ];
  try {
    if (typeof import.meta !== 'undefined' && import.meta.url) {
      candidates.unshift(new URL('../../firebase-applet-config.json', import.meta.url));
    }
  } catch {
    // ignore URL resolution errors in non-ESM runtimes
  }
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        const parsed = JSON.parse(fs.readFileSync(candidate, 'utf-8')) as FirebaseAppletConfig;
        if (parsed && typeof parsed === 'object') {
          return parsed;
        }
      }
    } catch {
      // try next candidate
    }
  }
  return {
    apiKey: (process.env.FIREBASE_API_KEY || process.env.VITE_FIREBASE_API_KEY || '').trim(),
    projectId: (process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || 'tcb-bd').trim(),
    firestoreDatabaseId: (
      process.env.FIREBASE_DATABASE_ID ||
      process.env.VITE_FIREBASE_DATABASE_ID ||
      '(default)'
    ).trim(),
  };
}

const firebaseConfig = loadFirebaseConfig();

export const PHONE_REGEX = /^01[0-9]{9}$/;
export const OTP_REGEX = /^[0-9]{6}$/;
export const DATE_REGEX = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
export const BOOTSTRAPPED_ADMIN_EMAIL = 'ahmadshorif00001@gmail.com';
const SYNTHETIC_CITIZEN_EMAIL_REGEX = /^nid_[0-9]{10,17}@citizen\.jonosheba\.local$/;

const GOOGLE_X509_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedCerts: { map: Record<string, string>; expiresAt: number; fetchedAt: number } | null = null;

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
  body?: unknown;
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

export function parseJsonBody(req: ApiRequest): Record<string, unknown> | null {
  const raw = req.body;
  if (raw == null) return {};
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return {};
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
      return null;
    } catch {
      return null;
    }
  }
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  return null;
}

function extractHost(rawValue: string | string[] | undefined): string {
  const val = (Array.isArray(rawValue) ? rawValue[0] : rawValue || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (!val) return '';
  if (val.includes('://')) {
    try {
      return new URL(val).host.toLowerCase();
    } catch {
      return '';
    }
  }
  return val.replace(/\/.*$/, '');
}

export function verifySameOriginRequest(req: ApiRequest, res: ApiResponse): boolean {
  const rawOrigin = req.headers.origin;
  const originHeader = (Array.isArray(rawOrigin) ? rawOrigin[0] : rawOrigin || '').trim();
  if (!originHeader) return true;
  try {
    const originHost = new URL(originHeader).host.toLowerCase();
    const allowedHosts = new Set<string>();
    const candidates = [
      extractHost(req.headers['x-forwarded-host']),
      extractHost(req.headers.host),
      process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL'
        ? extractHost(process.env.APP_URL)
        : '',
      extractHost(process.env.VERCEL_URL),
      extractHost(process.env.VERCEL_PROJECT_PRODUCTION_URL),
    ];
    for (const h of candidates) {
      if (h) allowedHosts.add(h);
    }
    if (originHost && allowedHosts.size > 0 && !allowedHosts.has(originHost)) {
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

async function fetchGooglePublicCerts(forceRefresh = false): Promise<Record<string, string> | null> {
  const now = Date.now();
  if (!forceRefresh && cachedCerts && cachedCerts.expiresAt > now) {
    return cachedCerts.map;
  }
  if (forceRefresh && cachedCerts && now - cachedCerts.fetchedAt < 30_000) {
    return cachedCerts.map;
  }
  try {
    const resp = await fetch(GOOGLE_X509_CERTS_URL, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (!resp.ok) return null;
    const json = (await resp.json()) as Record<string, unknown>;
    if (!json || typeof json !== 'object') return null;
    const cleanMap: Record<string, string> = {};
    for (const [kid, pem] of Object.entries(json)) {
      if (typeof pem === 'string' && pem.includes('BEGIN CERTIFICATE')) {
        cleanMap[kid] = pem;
      }
    }
    if (Object.keys(cleanMap).length === 0) return null;
    const cc = resp.headers.get('cache-control') || '';
    const maxAgeMatch = cc.match(/max-age=(\d+)/i);
    const maxAgeSec = maxAgeMatch ? Math.min(86400, Math.max(60, Number(maxAgeMatch[1]))) : 3600;
    cachedCerts = { map: cleanMap, expiresAt: now + maxAgeSec * 1000, fetchedAt: now };
    return cleanMap;
  } catch {
    return null;
  }
}

interface FirebaseJwtPayload {
  aud?: unknown;
  iss?: unknown;
  sub?: unknown;
  exp?: unknown;
  iat?: unknown;
  email?: unknown;
  email_verified?: unknown;
  phone_number?: unknown;
  firebase?: {
    sign_in_provider?: unknown;
  };
}

async function verifyFirebaseIdTokenCrypto(
  idToken: string,
  projectId: string
): Promise<
  | { status: 'ok'; user: VerifiedFirebaseUser }
  | { status: 'invalid'; message: string }
  | { status: 'cert_unavailable' }
> {
  if (!idToken || idToken.length > 8192) {
    return { status: 'invalid', message: 'অবৈধ বা মেয়াদোত্তীর্ণ সেশন টোকেন।' };
  }
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    return { status: 'invalid', message: 'অবৈধ বা মেয়াদোত্তীর্ণ সেশন টোকেন।' };
  }
  const [headerB64, payloadB64, sigB64] = parts;
  if (!headerB64 || !payloadB64 || !sigB64) {
    return { status: 'invalid', message: 'অবৈধ বা মেয়াদোত্তীর্ণ সেশন টোকেন।' };
  }

  let header: { alg?: unknown; kid?: unknown };
  let payload: FirebaseJwtPayload;
  try {
    header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf-8')) as {
      alg?: unknown;
      kid?: unknown;
    };
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf-8')) as FirebaseJwtPayload;
  } catch {
    return { status: 'invalid', message: 'অবৈধ সেশন টোকেন ফরম্যাট।' };
  }

  if (header?.alg !== 'RS256' || typeof header?.kid !== 'string' || !header.kid) {
    return { status: 'invalid', message: 'অবৈধ সেশন টোকেন স্বাক্ষর পদ্ধতি।' };
  }

  let certs = await fetchGooglePublicCerts(false);
  if (!certs) {
    return { status: 'cert_unavailable' };
  }
  let pem = certs[header.kid];
  if (!pem) {
    certs = await fetchGooglePublicCerts(true);
    if (!certs) return { status: 'cert_unavailable' };
    pem = certs[header.kid];
  }
  if (!pem) {
    return { status: 'invalid', message: 'অবৈধ বা মেয়াদোত্তীর্ণ সেশন টোকেন।' };
  }

  let signatureValid = false;
  try {
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    signatureValid = verifier.verify(pem, Buffer.from(sigB64, 'base64url'));
  } catch {
    signatureValid = false;
  }
  if (!signatureValid) {
    return { status: 'invalid', message: 'অবৈধ সেশন টোকেন স্বাক্ষর।' };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;
  if (
    payload.aud !== projectId ||
    payload.iss !== expectedIssuer ||
    typeof payload.sub !== 'string' ||
    payload.sub.length < 1 ||
    payload.sub.length > 128 ||
    typeof payload.exp !== 'number' ||
    payload.exp <= nowSec ||
    typeof payload.iat !== 'number' ||
    payload.iat > nowSec + 300
  ) {
    return { status: 'invalid', message: 'অবৈধ বা মেয়াদোত্তীর্ণ সেশন টোকেন।' };
  }

  const rawEmail = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
  const rawPhone = typeof payload.phone_number === 'string' ? payload.phone_number.trim() : '';
  const signInProvider =
    typeof payload.firebase?.sign_in_provider === 'string'
      ? payload.firebase.sign_in_provider
      : '';
  const validBdPhone = /^\+8801[0-9]{9}$/.test(rawPhone) ? rawPhone.slice(3, 14) : '';
  const hasVerifiedEmail = Boolean(rawEmail && payload.email_verified === true);
  const isSyntheticCitizenEmail =
    signInProvider === 'password' && SYNTHETIC_CITIZEN_EMAIL_REGEX.test(rawEmail);

  if (!hasVerifiedEmail && !isSyntheticCitizenEmail && !validBdPhone) {
    return { status: 'invalid', message: 'ব্যবহারকারী যাচাই করা যায়নি।' };
  }

  return {
    status: 'ok',
    user: {
      uid: payload.sub,
      email: rawEmail || `phone_${validBdPhone}@phone.jonosheba.local`,
      emailVerified: hasVerifiedEmail,
      idToken,
    },
  };
}

async function fetchFirestoreDocRaw(
  docPath: string,
  idToken: string
): Promise<{ status: number; fields?: Record<string, { booleanValue?: boolean }> }> {
  const projectId =
    process.env.FIREBASE_PROJECT_ID ||
    process.env.VITE_FIREBASE_PROJECT_ID ||
    firebaseConfig.projectId ||
    'tcb-bd';
  const dbId =
    process.env.FIREBASE_DATABASE_ID ||
    process.env.VITE_FIREBASE_DATABASE_ID ||
    firebaseConfig.firestoreDatabaseId ||
    '(default)';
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
  const projectId = (
    process.env.FIREBASE_PROJECT_ID ||
    process.env.VITE_FIREBASE_PROJECT_ID ||
    firebaseConfig.projectId ||
    'tcb-bd'
  ).trim();

  // Primary verification: cryptographic RS256 signature + claims check via Google's public X.509 certs.
  // Works reliably even if the Firebase browser API key has HTTP Referer restrictions.
  const cryptoResult = await verifyFirebaseIdTokenCrypto(idToken, projectId);
  if (cryptoResult.status === 'ok') {
    return cryptoResult.user;
  }
  if (cryptoResult.status === 'invalid') {
    res.status(401).json({ ok: false, error: cryptoResult.message });
    return null;
  }

  // Fallback only when Google's public certificate endpoint is transiently unreachable
  const apiKey = (
    process.env.FIREBASE_API_KEY ||
    process.env.VITE_FIREBASE_API_KEY ||
    firebaseConfig.apiKey ||
    ''
  ).trim();
  if (!apiKey) {
    res.status(503).json({
      ok: false,
      error: 'টোকেন যাচাইকরণ সেবা সাময়িকভাবে অনুপলব্ধ। অনুগ্রহ করে পুনরায় চেষ্টা করুন।',
    });
    return null;
  }

  try {
    const rawOrigin = req.headers.origin;
    const originHeader = (Array.isArray(rawOrigin) ? rawOrigin[0] : rawOrigin || '').trim();
    const rawReferer = req.headers.referer;
    const refererHeader = (Array.isArray(rawReferer) ? rawReferer[0] : rawReferer || '').trim();
    const lookupHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
    if (originHeader) lookupHeaders.Referer = `${originHeader.replace(/\/$/, '')}/`;
    else if (refererHeader) lookupHeaders.Referer = refererHeader;

    const verifyRes = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: lookupHeaders,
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
    const isSyntheticCitizenEmail = SYNTHETIC_CITIZEN_EMAIL_REGEX.test(rawEmail);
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
