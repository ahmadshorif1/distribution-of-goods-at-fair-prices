import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import { createClient } from '@supabase/supabase-js';
import 'dotenv/config';

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const SUPABASE_URL =
  process.env.SUPABASE_URL ||
  process.env.VITE_SUPABASE_URL ||
  'https://sopfgeicltujlislpydt.supabase.co';
const SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY || '';
const SUPABASE_PUBLISHABLE_KEY =
  process.env.SUPABASE_PUBLISHABLE_KEY ||
  process.env.VITE_SUPABASE_ANON_KEY ||
  'sb_publishable_IloCw_AAjmro6HNqFuXp4g_evCB5wbB';

const OTP_HMAC_SECRET =
  process.env.OTP_HMAC_SECRET || crypto.randomBytes(32).toString('hex');

const firebaseConfigPath = path.resolve(
  import.meta.dirname,
  'firebase-applet-config.json'
);
const firebaseConfig = JSON.parse(
  fs.readFileSync(firebaseConfigPath, 'utf-8')
) as { apiKey?: string; projectId?: string; firestoreDatabaseId?: string };

const PHONE_REGEX = /^01[0-9]{9}$/;
const OTP_REGEX = /^[0-9]{6}$/;
const NID_REGEX = /^[0-9]{10,17}$/;
const DATE_REGEX = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const SAFE_DOC_ID_REGEX = /^[A-Za-z0-9_-]{1,128}$/;

interface AuthenticatedRequest extends Request {
  authToken?: string;
  authUser?: {
    uid: string;
    email: string;
    emailVerified: boolean;
  };
}

function decodeFirestoreValue(val: unknown): unknown {
  if (!val || typeof val !== 'object') return undefined;
  const v = val as Record<string, unknown>;
  if ('stringValue' in v) return String(v.stringValue ?? '');
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('nullValue' in v) return null;
  if ('timestampValue' in v) return String(v.timestampValue ?? '');
  if ('arrayValue' in v) {
    const arr = (v.arrayValue as { values?: unknown[] })?.values;
    return Array.isArray(arr) ? arr.map(decodeFirestoreValue) : [];
  }
  if ('mapValue' in v) {
    const fields = (v.mapValue as { fields?: Record<string, unknown> })?.fields;
    if (!fields || typeof fields !== 'object') return {};
    const out: Record<string, unknown> = {};
    for (const [k, inner] of Object.entries(fields)) {
      out[k] = decodeFirestoreValue(inner);
    }
    return out;
  }
  return undefined;
}

function decodeFirestoreDoc(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object') return null;
  const fields = (raw as { fields?: Record<string, unknown> }).fields;
  if (!fields || typeof fields !== 'object') return null;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) {
    out[k] = decodeFirestoreValue(v);
  }
  return out;
}

async function fetchFirestoreDoc(
  docPath: string,
  idToken: string
): Promise<{ status: number; data: Record<string, unknown> | null }> {
  const projectId = firebaseConfig.projectId || '';
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  if (!projectId) return { status: 500, data: null };
  const safePath = docPath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(dbId)}/documents/${safePath}`;
  const resp = await fetch(url, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (resp.status === 404) return { status: 404, data: null };
  if (!resp.ok) return { status: resp.status, data: null };
  const json = await resp.json();
  return { status: 200, data: decodeFirestoreDoc(json) };
}

interface OtpEntry {
  hashHex: string;
  expiresAt: number;
  sentAt: number;
  attempts: number;
}

const otpStore = new Map<string, OtpEntry>();

const BOOTSTRAPPED_ADMIN_EMAIL = 'ahmadshorif00001@gmail.com';
const CONTROL_CHARS_REGEX = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const FORBIDDEN_OBJ_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const ALLOWED_BEN_STATUS = new Set(['pending', 'approved', 'rejected', 'suspended']);
const ALLOWED_COLLECTED_BY = new Set(['beneficiary', 'nominee']);
const ALLOWED_EXPENSE_CATEGORY = new Set(['procurement', 'transport', 'salary', 'utility', 'other']);

function stripControlChars(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(CONTROL_CHARS_REGEX, '').trim().slice(0, maxLen);
}

/**
 * Recursively sanitizes JSON payloads against prototype pollution (__proto__, constructor, prototype),
 * null-byte / control-char injection, operator-injection keys ($gt, $where, etc.), and deep-nesting DoS.
 */
function sanitizeIncomingPayload(
  value: unknown,
  depth = 0
): { ok: true; value: unknown } | { ok: false; reason: string } {
  if (depth > 12) {
    return { ok: false, reason: 'অনুরোধের ডাটা কাঠামো অতিরিক্ত গভীর।' };
  }
  if (value === null || value === undefined) return { ok: true, value };
  if (typeof value === 'string') {
    return { ok: true, value: value.replace(/\u0000/g, '') };
  }
  if (typeof value === 'number') {
    return { ok: true, value: Number.isFinite(value) ? value : 0 };
  }
  if (typeof value === 'boolean') return { ok: true, value };
  if (Array.isArray(value)) {
    const out: unknown[] = [];
    for (let i = 0; i < value.length; i += 1) {
      const child = sanitizeIncomingPayload(value[i], depth + 1);
      if (!child.ok) return child;
      out.push(child.value);
    }
    return { ok: true, value: out };
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = Object.create(null);
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (FORBIDDEN_OBJ_KEYS.has(k)) {
        return { ok: false, reason: 'অননুমোদিত অবজেক্ট কী ব্লক করা হয়েছে।' };
      }
      if (k.startsWith('$') && /^\$[a-zA-Z0-9_]+$/.test(k)) {
        return { ok: false, reason: 'সন্দেহজনক কোয়েরি অপারেটর ব্লক করা হয়েছে।' };
      }
      const child = sanitizeIncomingPayload(v, depth + 1);
      if (!child.ok) return child;
      out[k] = child.value;
    }
    return { ok: true, value: out };
  }
  return { ok: true, value: undefined };
}

function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  const first = Array.isArray(fwd) ? fwd[0] : typeof fwd === 'string' ? fwd.split(',')[0] : '';
  return (first || req.socket?.remoteAddress || 'unknown').trim().slice(0, 64);
}

function createSlidingWindowLimiter(maxRequests: number, windowMs: number) {
  const hits = new Map<string, number[]>();
  const timer = setInterval(() => {
    const cutoff = Date.now() - windowMs;
    for (const [key, list] of hits.entries()) {
      const fresh = list.filter((ts) => ts > cutoff);
      if (fresh.length === 0) hits.delete(key);
      else hits.set(key, fresh);
    }
  }, Math.max(30_000, windowMs));
  timer.unref?.();

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const ip = getClientIp(req);
    const cutoff = now - windowMs;
    const prev = (hits.get(ip) || []).filter((ts) => ts > cutoff);
    if (prev.length >= maxRequests) {
      res.setHeader('Retry-After', String(Math.ceil(windowMs / 1000)));
      res.status(429).json({
        ok: false,
        error: 'অতিরিক্ত অনুরোধ পাঠানো হয়েছে। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।',
      });
      return;
    }
    prev.push(now);
    hits.set(ip, prev);
    next();
  };
}

function resolvePublicOrigin(req: Request): string {
  const envUrl = (process.env.APP_URL || '').trim();
  if (envUrl && envUrl !== 'MY_APP_URL') {
    try {
      const parsed = new URL(envUrl);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return parsed.origin;
      }
    } catch {
      // ignore invalid APP_URL
    }
  }
  const rawProto = req.headers['x-forwarded-proto'];
  const proto = (Array.isArray(rawProto) ? rawProto[0] : rawProto || req.protocol || 'https')
    .split(',')[0]
    .trim();
  const safeProto = proto === 'http' ? 'http' : 'https';
  const rawHost = req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000';
  const host = (Array.isArray(rawHost) ? rawHost[0] : rawHost).split(',')[0].trim();
  if (/^[a-zA-Z0-9._-]+(?::\d{1,5})?$/.test(host)) {
    return `${safeProto}://${host}`;
  }
  return 'http://localhost:3000';
}

function isSafeExternalWebhookUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.username || parsed.password) {
      return false;
    }
    if (IS_PROD ? parsed.protocol !== 'https:' : parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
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

function hashOtp(key: string, code: string): string {
  return crypto
    .createHmac('sha256', OTP_HMAC_SECRET)
    .update(`${key}:${code}`)
    .digest('hex');
}

const GOOGLE_X509_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const SYNTHETIC_CITIZEN_EMAIL_REGEX = /^nid_[0-9]{10,17}@citizen\.jonosheba\.local$/;

let cachedGoogleCerts: { map: Record<string, string>; expiresAt: number; fetchedAt: number } | null = null;

async function fetchGooglePublicCerts(forceRefresh = false): Promise<Record<string, string> | null> {
  const now = Date.now();
  if (!forceRefresh && cachedGoogleCerts && cachedGoogleCerts.expiresAt > now) {
    return cachedGoogleCerts.map;
  }
  if (forceRefresh && cachedGoogleCerts && now - cachedGoogleCerts.fetchedAt < 30_000) {
    return cachedGoogleCerts.map;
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
    cachedGoogleCerts = { map: cleanMap, expiresAt: now + maxAgeSec * 1000, fetchedAt: now };
    return cleanMap;
  } catch {
    return null;
  }
}

async function verifyFirebaseIdTokenCrypto(
  idToken: string,
  projectId: string
): Promise<
  | { status: 'ok'; uid: string; email: string; emailVerified: boolean }
  | { status: 'invalid'; message: string }
  | { status: 'cert_unavailable' }
> {
  if (!idToken || idToken.length > 8192) {
    return { status: 'invalid', message: 'অবৈধ বা মেয়াদোত্তীর্ণ সেশন টোকেন।' };
  }
  const parts = idToken.split('.');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    return { status: 'invalid', message: 'অবৈধ বা মেয়াদোত্তীর্ণ সেশন টোকেন।' };
  }
  const [headerB64, payloadB64, sigB64] = parts;
  let header: { alg?: unknown; kid?: unknown };
  let payload: {
    aud?: unknown;
    iss?: unknown;
    sub?: unknown;
    exp?: unknown;
    iat?: unknown;
    email?: unknown;
    email_verified?: unknown;
    phone_number?: unknown;
    firebase?: { sign_in_provider?: unknown };
  };
  try {
    header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf-8')) as typeof header;
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf-8')) as typeof payload;
  } catch {
    return { status: 'invalid', message: 'অবৈধ সেশন টোকেন ফরম্যাট।' };
  }

  if (header?.alg !== 'RS256' || typeof header?.kid !== 'string' || !header.kid) {
    return { status: 'invalid', message: 'অবৈধ সেশন টোকেন স্বাক্ষর পদ্ধতি।' };
  }

  let certs = await fetchGooglePublicCerts(false);
  if (!certs) return { status: 'cert_unavailable' };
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
    uid: payload.sub,
    email: rawEmail || `phone_${validBdPhone}@phone.jonosheba.local`,
    emailVerified: hasVerifiedEmail,
  };
}

function extractHeaderHost(rawValue: string | string[] | undefined): string {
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

async function requireFirebaseAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match || !match[1]) {
    res.status(401).json({ ok: false, error: 'অননুমোদিত অনুরোধ (লগইন টোকেন অনুপস্থিত)।' });
    return;
  }
  const idToken = match[1].trim();
  const projectId = (
    process.env.FIREBASE_PROJECT_ID ||
    process.env.VITE_FIREBASE_PROJECT_ID ||
    firebaseConfig.projectId ||
    'tcb-bd'
  ).trim();

  const cryptoResult = await verifyFirebaseIdTokenCrypto(idToken, projectId);
  if (cryptoResult.status === 'ok') {
    req.authToken = idToken;
    req.authUser = {
      uid: cryptoResult.uid,
      email: cryptoResult.email,
      emailVerified: cryptoResult.emailVerified,
    };
    next();
    return;
  }
  if (cryptoResult.status === 'invalid') {
    res.status(401).json({ ok: false, error: cryptoResult.message });
    return;
  }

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
    return;
  }

  try {
    const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
    const refererHeader = typeof req.headers.referer === 'string' ? req.headers.referer.trim() : '';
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
      return;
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
      return;
    }
    req.authToken = idToken;
    req.authUser = {
      uid: user.localId,
      email: rawEmail || `phone_${validBdPhone}@phone.jonosheba.local`,
      emailVerified: hasVerifiedEmail,
    };
    next();
  } catch {
    res.status(401).json({ ok: false, error: 'টোকেন যাচাই করতে ব্যর্থ।' });
  }
}

async function dispatchSmsViaGateway(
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

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  const httpServer = http.createServer(app);
  app.use(express.json({ limit: '1mb', strict: true }));

  // Handle malformed JSON cleanly without leaking stack traces
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err && typeof err === 'object' && 'type' in err && (err as { type?: string }).type === 'entity.parse.failed') {
      res.status(400).json({ ok: false, error: 'অবৈধ JSON অনুরোধ।' });
      return;
    }
    if (err && typeof err === 'object' && 'status' in err && (err as { status?: number }).status === 413) {
      res.status(413).json({ ok: false, error: 'অনুরোধের আকার অনুমোদিত সীমার চেয়ে বড়।' });
      return;
    }
    next(err);
  });

  // Defensive security headers (preserves AI Studio iframe embedding, Firebase Auth popups, Phone reCAPTCHA, camera & mic)
  const cspPolicy = [
    "default-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self' https://accounts.google.com https://tcb-bd.firebaseapp.com",
    "script-src 'self' 'unsafe-inline' https://apis.google.com https://accounts.google.com https://www.google.com https://www.gstatic.com https://ssl.gstatic.com https://*.firebaseapp.com https://*.web.app https://www.googletagmanager.com",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob: https://*.googleusercontent.com https://*.googleapis.com https://www.gstatic.com https://www.google.com https://ssl.gstatic.com",
    "connect-src 'self' https://*.googleapis.com https://apis.google.com https://accounts.google.com https://www.google.com https://www.gstatic.com https://*.firebaseio.com wss://*.firebaseio.com https://*.firebaseapp.com https://*.web.app https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://*.supabase.co https://fcmregistrations.googleapis.com https://firebaseinstallations.googleapis.com",
    "frame-src 'self' https://accounts.google.com https://tcb-bd.firebaseapp.com https://*.firebaseapp.com https://tcb-bd.web.app https://*.web.app https://www.google.com https://recaptcha.google.com https://*.recaptcha.net",
    "worker-src 'self' blob:",
    "media-src 'self' blob: mediastream:",
  ].join('; ');

  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.setHeader(
      'Permissions-Policy',
      'camera=(self), microphone=(self), geolocation=(), payment=(), usb=()'
    );
    if (IS_PROD || req.headers['x-forwarded-proto'] === 'https') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    if (IS_PROD && !req.path.startsWith('/__/auth/')) {
      res.setHeader('Content-Security-Policy', cspPolicy);
    }
    next();
  });

  // Rate limiting & injection/prototype-pollution/origin guard for all /api/* routes
  const apiGeneralLimiter = createSlidingWindowLimiter(120, 60_000);
  const apiSensitiveLimiter = createSlidingWindowLimiter(25, 60_000);

  app.use('/api', apiGeneralLimiter, (req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');

    // Enforce same-origin on state-changing browser requests when Origin header is present
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase())) {
      const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
      if (originHeader) {
        try {
          const originHost = new URL(originHeader).host.toLowerCase();
          const allowedHosts = new Set<string>();
          const candidates = [
            extractHeaderHost(req.headers['x-forwarded-host']),
            extractHeaderHost(req.headers.host),
            process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL'
              ? extractHeaderHost(process.env.APP_URL)
              : '',
            extractHeaderHost(process.env.VERCEL_URL),
            extractHeaderHost(process.env.VERCEL_PROJECT_PRODUCTION_URL),
          ];
          for (const h of candidates) {
            if (h) allowedHosts.add(h);
          }
          if (originHost && allowedHosts.size > 0 && !allowedHosts.has(originHost)) {
            res.status(403).json({ ok: false, error: 'অননুমোদিত ক্রস-অরিজিন অনুরোধ ব্লক করা হয়েছে।' });
            return;
          }
        } catch {
          res.status(403).json({ ok: false, error: 'অবৈধ Origin হেডার।' });
          return;
        }
      }
    }

    if (req.body && typeof req.body === 'object') {
      const cleaned = sanitizeIncomingPayload(req.body);
      if (!cleaned.ok) {
        res.status(400).json({ ok: false, error: cleaned.reason });
        return;
      }
      req.body = cleaned.value;
    }
    if (req.query && typeof req.query === 'object') {
      const cleanedQuery = sanitizeIncomingPayload(req.query);
      if (!cleanedQuery.ok) {
        res.status(400).json({ ok: false, error: cleanedQuery.reason });
        return;
      }
    }
    next();
  });

  // Role verification helpers (server-authoritative against Firestore via caller's verified Firebase token)
  const verifyCallerIsAdmin = async (req: AuthenticatedRequest): Promise<boolean> => {
    const email = (req.authUser?.email || '').toLowerCase();
    const token = req.authToken || '';
    if (!email || !req.authUser?.emailVerified) return false;
    if (email === BOOTSTRAPPED_ADMIN_EMAIL) return true;
    const adminDoc = await fetchFirestoreDoc(`admins/${email}`, token);
    return adminDoc.status === 200 && Boolean(adminDoc.data);
  };

  const verifyCallerIsStaff = async (req: AuthenticatedRequest): Promise<boolean> => {
    if (await verifyCallerIsAdmin(req)) return true;
    const email = (req.authUser?.email || '').toLowerCase();
    const token = req.authToken || '';
    if (!email || !req.authUser?.emailVerified) return false;
    const subDoc = await fetchFirestoreDoc(`subAdmins/${email}`, token);
    return (
      subDoc.status === 200 &&
      Boolean(subDoc.data) &&
      subDoc.data?.isSuspended !== true
    );
  };

  // Dynamic SEO endpoints (always reflect live APP_URL or active Host for Google Search Console)
  app.get('/robots.txt', (req: Request, res: Response) => {
    const origin = resolvePublicOrigin(req);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(
      [
        'User-agent: *',
        'Allow: /',
        'Disallow: /api/',
        'Disallow: /__/auth/',
        '',
        `Sitemap: ${origin}/sitemap.xml`,
        '',
      ].join('\n')
    );
  });

  app.get('/sitemap.xml', (req: Request, res: Response) => {
    const origin = resolvePublicOrigin(req);
    const today = new Date().toISOString().split('T')[0];
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(
      [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
        '  <url>',
        `    <loc>${origin}/</loc>`,
        `    <lastmod>${today}</lastmod>`,
        '    <changefreq>weekly</changefreq>',
        '    <priority>1.0</priority>',
        '  </url>',
        '</urlset>',
        '',
      ].join('\n')
    );
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      smsGatewayConfigured: Boolean((process.env.SMS_GATEWAY_URL || '').trim()),
    });
  });

  app.post('/api/auth/hash-password', apiSensitiveLimiter, requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (password.length < 6 || password.length > 72) {
      res.status(400).json({
        ok: false,
        error: 'পাসওয়ার্ড কমপক্ষে ৬ থেকে ৭২ অক্ষরের মধ্যে হতে হবে।',
      });
      return;
    }
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(password, salt, 64).toString('hex');
    res.json({ ok: true, passwordHash: `scrypt$${salt}$${derived}` });
  });

  app.post('/api/auth/verify-password', apiSensitiveLimiter, requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const passwordHash = typeof req.body?.passwordHash === 'string' ? req.body.passwordHash : '';
    if (!password || password.length > 128 || !passwordHash || passwordHash.length > 300) {
      res.json({ ok: true, valid: false });
      return;
    }
    const parts = passwordHash.split('$');
    if (parts.length !== 3 || parts[0] !== 'scrypt') {
      res.json({ ok: true, valid: false });
      return;
    }
    const [, salt, expectedHex] = parts;
    if (
      salt.length !== 32 ||
      expectedHex.length !== 128 ||
      !/^[a-f0-9]+$/i.test(salt) ||
      !/^[a-f0-9]+$/i.test(expectedHex)
    ) {
      res.json({ ok: true, valid: false });
      return;
    }
    try {
      const derivedBuf = crypto.scryptSync(password, salt, 64);
      const expectedBuf = Buffer.from(expectedHex, 'hex');
      const valid =
        derivedBuf.length === expectedBuf.length && crypto.timingSafeEqual(derivedBuf, expectedBuf);
      res.json({ ok: true, valid });
    } catch {
      res.json({ ok: true, valid: false });
    }
  });

  app.post('/api/otp/send', apiSensitiveLimiter, requireFirebaseAuth, async (req: AuthenticatedRequest, res: Response) => {
    const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';
    if (!PHONE_REGEX.test(phone)) {
      res.status(400).json({ ok: false, error: 'সঠিক ১১ ডিজিটের বাংলাদেশি মোবাইল নম্বর দিন।' });
      return;
    }

    const uid = req.authUser?.uid || '';
    const key = `${uid}:${phone}`;
    const existing = otpStore.get(key);
    const now = Date.now();
    if (existing && now - existing.sentAt < 25_000) {
      res.status(429).json({
        ok: false,
        error: 'অনুগ্রহ করে পুনরায় OTP পাঠানোর আগে কয়েক সেকেন্ড অপেক্ষা করুন।',
      });
      return;
    }

    const code = String(crypto.randomInt(100000, 1000000));
    otpStore.set(key, {
      hashHex: hashOtp(key, code),
      expiresAt: now + 5 * 60 * 1000,
      sentAt: now,
      attempts: 0,
    });

    const smsText = `জনসেবা ন্যায্যমূল্য কেন্দ্র: আপনার মোবাইল যাচাইকরণ OTP কোড হলো ${code} (মেয়াদ ৫ মিনিট)।`;
    const gatewayStatus = await dispatchSmsViaGateway(phone, smsText);

    if (gatewayStatus === 'sent') {
      res.json({
        ok: true,
        deliveryMode: 'sms_gateway',
        expiresInSeconds: 300,
      });
      return;
    }

    res.json({
      ok: true,
      deliveryMode: 'preview',
      previewOtp: code,
      expiresInSeconds: 300,
    });
  });

  app.post('/api/otp/verify', apiSensitiveLimiter, requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
    const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    if (!PHONE_REGEX.test(phone) || !OTP_REGEX.test(code)) {
      res.status(400).json({ ok: false, error: 'সঠিক ১১ ডিজিটের নম্বর ও ৬ ডিজিটের OTP কোড দিন।' });
      return;
    }

    const uid = req.authUser?.uid || '';
    const key = `${uid}:${phone}`;
    const entry = otpStore.get(key);
    if (!entry) {
      res.status(400).json({ ok: false, error: 'OTP পাওয়া যায়নি বা মেয়াদ শেষ হয়েছে। অনুগ্রহ করে নতুন OTP পাঠান।' });
      return;
    }
    if (Date.now() > entry.expiresAt) {
      otpStore.delete(key);
      res.status(400).json({ ok: false, error: 'OTP-এর মেয়াদ শেষ হয়ে গেছে। নতুন OTP নিন।' });
      return;
    }
    if (entry.attempts >= 5) {
      otpStore.delete(key);
      res.status(429).json({ ok: false, error: 'অনেকবার ভুল কোড দেওয়া হয়েছে। নতুন OTP নিন।' });
      return;
    }

    entry.attempts += 1;
    const expected = Buffer.from(entry.hashHex, 'hex');
    const actual = Buffer.from(hashOtp(key, code), 'hex');
    if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
      res.status(400).json({ ok: false, error: 'OTP কোডটি সঠিক নয়। আবার চেষ্টা করুন।' });
      return;
    }

    otpStore.delete(key);
    res.json({ ok: true, verified: true, phone });
  });

  app.post('/api/sms/send', apiSensitiveLimiter, requireFirebaseAuth, async (req: AuthenticatedRequest, res: Response) => {
    const allowedStaff = await verifyCallerIsStaff(req);
    if (!allowedStaff) {
      res.status(403).json({ ok: false, error: 'শুধুমাত্র অনুমোদিত অ্যাডমিন বা সাব-অ্যাডমিন SMS পাঠাতে পারবেন।' });
      return;
    }
    const rawRecipients = Array.isArray(req.body?.recipients) ? req.body.recipients : [];
    const message = stripControlChars(req.body?.message, 500);

    if (!message || message.length > 500) {
      res.status(400).json({ ok: false, error: 'SMS বার্তা ১ থেকে ৫০০ অক্ষরের মধ্যে হতে হবে।' });
      return;
    }
    if (rawRecipients.length === 0 || rawRecipients.length > 200) {
      res.status(400).json({ ok: false, error: '১ থেকে ২০০ জন প্রাপক নির্বাচন করুন।' });
      return;
    }

    const validRecipients: Array<{ phone: string; name?: string }> = [];
    for (const r of rawRecipients) {
      const p = typeof r?.phone === 'string' ? r.phone.trim() : '';
      if (PHONE_REGEX.test(p)) {
        validRecipients.push({
          phone: p,
          name: typeof r?.name === 'string' ? r.name.slice(0, 100) : undefined,
        });
      }
    }

    if (validRecipients.length === 0) {
      res.status(400).json({ ok: false, error: 'কোনো বৈধ ১১ ডিজিটের মোবাইল নম্বর পাওয়া যায়নি।' });
      return;
    }

    const gatewayConfigured = Boolean((process.env.SMS_GATEWAY_URL || '').trim());
    if (!gatewayConfigured) {
      res.json({
        ok: true,
        deliveryMode: 'preview',
        status: 'queued_gateway_unconfigured',
        count: validRecipients.length,
      });
      return;
    }

    let sentCount = 0;
    let failedCount = 0;
    for (const rec of validRecipients) {
      const st = await dispatchSmsViaGateway(rec.phone, message);
      if (st === 'sent') sentCount += 1;
      else failedCount += 1;
    }

    res.json({
      ok: true,
      deliveryMode: 'sms_gateway',
      status: sentCount > 0 ? 'sent' : 'failed',
      count: sentCount,
      failedCount,
    });
  });

  // Server-side distribution eligibility & stock/limit enforcement (Features 01, 02 & 04)
  app.post(
    '/api/distribution/verify-eligibility',
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      const idToken = req.authToken || '';
      const nidNumber = typeof req.body?.nidNumber === 'string' ? req.body.nidNumber.trim() : '';
      const scheduleId = typeof req.body?.scheduleId === 'string' ? req.body.scheduleId.trim() : '';
      const distributionDate =
        typeof req.body?.distributionDate === 'string' ? req.body.distributionDate.trim() : '';
      const monthlyFrequency = Math.max(
        1,
        Math.min(12, Number(req.body?.monthlyFrequency) || 2)
      );

      if (
        !NID_REGEX.test(nidNumber) ||
        !SAFE_DOC_ID_REGEX.test(scheduleId) ||
        !DATE_REGEX.test(distributionDate)
      ) {
        res.status(400).json({
          ok: false,
          eligible: false,
          source: 'firestore_server',
          blockingReasons: ['অবৈধ NID, সময়সূচি আইডি অথবা তারিখ।'],
        });
        return;
      }

      const monthKey = distributionDate.slice(0, 7);

      try {
        const [benRes, schRes, dupRes, limitRes, usageRes] = await Promise.all([
          fetchFirestoreDoc(`beneficiaries/${nidNumber}`, idToken),
          fetchFirestoreDoc(`schedules/${scheduleId}`, idToken),
          fetchFirestoreDoc(`distributions/${scheduleId}_${nidNumber}`, idToken),
          fetchFirestoreDoc(`beneficiaryLimits/${nidNumber}`, idToken),
          fetchFirestoreDoc(`beneficiaryUsage/${nidNumber}_${monthKey}`, idToken),
        ]);

        if (benRes.status === 403 || schRes.status === 403 || benRes.status === 401) {
          res.status(403).json({
            ok: false,
            eligible: false,
            source: 'firestore_server',
            blockedCode: 'UNAUTHORIZED',
            error: 'বিতরণ যাচাই করার জন্য অনুমোদিত স্টাফ অ্যাকাউন্ট প্রয়োজন।',
            blockingReasons: ['বিতরণ যাচাই করার জন্য অনুমোদিত স্টাফ অ্যাকাউন্ট প্রয়োজন।'],
          });
          return;
        }

        if (!schRes.data) {
          res.json({
            ok: true,
            eligible: false,
            source: 'firestore_server',
            blockedCode: 'SCHEDULE_NOT_FOUND',
            blockingReasons: ['নির্বাচিত বিতরণ সময়সূচি ডাটাবেসে পাওয়া যায়নি।'],
          });
          return;
        }

        if (schRes.data.status === 'cancelled') {
          const reason =
            typeof schRes.data.cancellationReason === 'string' && schRes.data.cancellationReason
              ? ` (${schRes.data.cancellationReason})`
              : '';
          res.json({
            ok: true,
            eligible: false,
            source: 'firestore_server',
            blockedCode: 'SCHEDULE_CANCELLED',
            blockingReasons: [`এই বিতরণ সময়সূচিটি বাতিল করা হয়েছে${reason} — বিতরণ অনুমোদিত নয়।`],
          });
          return;
        }

        if (schRes.data.isLocked === true) {
          res.json({
            ok: true,
            eligible: false,
            source: 'firestore_server',
            blockedCode: 'SCHEDULE_LOCKED',
            blockingReasons: ['এই বিতরণ সময়সূচিটি বর্তমানে লক করা আছে।'],
          });
          return;
        }

        if (!benRes.data) {
          res.json({
            ok: true,
            eligible: false,
            source: 'firestore_server',
            blockedCode: 'BENEFICIARY_NOT_FOUND',
            blockingReasons: ['গ্রাহকের তথ্য ডাটাবেসে পাওয়া যায়নি।'],
          });
          return;
        }

        if (benRes.data.status !== 'approved') {
          res.json({
            ok: true,
            eligible: false,
            source: 'firestore_server',
            blockedCode: 'BENEFICIARY_NOT_APPROVED',
            blockingReasons: ['গ্রাহকের অ্যাকাউন্ট এখনো অনুমোদিত নয়।'],
          });
          return;
        }

        if (benRes.data.isSuspended === true) {
          res.json({
            ok: true,
            eligible: false,
            source: 'firestore_server',
            blockedCode: 'BENEFICIARY_SUSPENDED',
            blockingReasons: ['গ্রাহকের অ্যাকাউন্ট বর্তমানে স্থগিত (Suspended) রয়েছে।'],
          });
          return;
        }

        if (dupRes.status === 200 && dupRes.data) {
          res.json({
            ok: true,
            eligible: false,
            source: 'firestore_server',
            blockedCode: 'DUPLICATE_DISTRIBUTION',
            blockingReasons: ['এই গ্রাহক ইতিমধ্যে বর্তমান সময়সূচিতে পণ্য গ্রহণ করেছেন (ডুপ্লিকেট ব্লক)।'],
          });
          return;
        }

        const scheduleItems = Array.isArray(schRes.data.items)
          ? (schRes.data.items as Array<Record<string, unknown>>)
          : [];

        const productDocs = new Map<string, Record<string, unknown>>();
        await Promise.all(
          scheduleItems.map(async (it) => {
            const pid = typeof it.productId === 'string' ? it.productId.trim() : '';
            if (!pid || !SAFE_DOC_ID_REGEX.test(pid)) return;
            const pRes = await fetchFirestoreDoc(`products/${pid}`, idToken);
            if (pRes.status === 200 && pRes.data) {
              productDocs.set(pid, pRes.data);
            }
          })
        );

        // Merge received quantities for YYYY-MM from beneficiaryUsage + Firestore distributions query + client floor
        const receivedMap: Record<string, number> = {};
        const usageMap =
          usageRes.status === 200 &&
          usageRes.data &&
          typeof usageRes.data.receivedByProduct === 'object' &&
          usageRes.data.receivedByProduct
            ? (usageRes.data.receivedByProduct as Record<string, unknown>)
            : {};
        for (const [pid, v] of Object.entries(usageMap)) {
          const n = Number(v);
          if (Number.isFinite(n) && n > 0) receivedMap[pid] = n;
        }

        // Also query distributions for this nidNumber so legacy deliveries without usage ledger count
        const projectId = firebaseConfig.projectId || '';
        const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
        if (projectId) {
          try {
            const qResp = await fetch(
              `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(dbId)}/documents:runQuery`,
              {
                method: 'POST',
                headers: {
                  Authorization: `Bearer ${idToken}`,
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                  structuredQuery: {
                    from: [{ collectionId: 'distributions' }],
                    where: {
                      fieldFilter: {
                        field: { fieldPath: 'nidNumber' },
                        op: 'EQUAL',
                        value: { stringValue: nidNumber },
                      },
                    },
                    limit: 60,
                  },
                }),
              }
            );
            if (qResp.ok) {
              const qRows = (await qResp.json()) as Array<{ document?: unknown }>;
              const fromDist: Record<string, number> = {};
              const pastScheduleIds = new Set<string>();
              const monthDists: Array<Record<string, unknown>> = [];

              for (const row of qRows) {
                const d = decodeFirestoreDoc(row.document);
                if (!d) continue;
                const dDate = typeof d.distributionDate === 'string' ? d.distributionDate : '';
                if (!dDate.startsWith(monthKey)) continue;
                monthDists.push(d);
                if (!Array.isArray(d.deliveredItems) && typeof d.scheduleId === 'string') {
                  pastScheduleIds.add(d.scheduleId);
                }
              }

              const pastSchedules = new Map<string, Array<Record<string, unknown>>>();
              await Promise.all(
                Array.from(pastScheduleIds).map(async (sid) => {
                  if (!SAFE_DOC_ID_REGEX.test(sid)) return;
                  const s = await fetchFirestoreDoc(`schedules/${sid}`, idToken);
                  if (s.status === 200 && s.data && Array.isArray(s.data.items)) {
                    pastSchedules.set(sid, s.data.items as Array<Record<string, unknown>>);
                  }
                })
              );

              for (const d of monthDists) {
                if (Array.isArray(d.deliveredItems) && d.deliveredItems.length > 0) {
                  for (const di of d.deliveredItems as Array<Record<string, unknown>>) {
                    const pid = String(di.productId || '');
                    const q = Number(di.quantity || 0);
                    if (pid && Number.isFinite(q) && q > 0) {
                      fromDist[pid] = Math.round(((fromDist[pid] || 0) + q) * 100) / 100;
                    }
                  }
                } else if (typeof d.scheduleId === 'string') {
                  const sItems = pastSchedules.get(d.scheduleId) || [];
                  for (const si of sItems) {
                    const pid = String(si.productId || '');
                    const prod = productDocs.get(pid);
                    const q = Number(si.quantity ?? prod?.unitPerBeneficiary ?? 1);
                    if (pid && Number.isFinite(q) && q > 0) {
                      fromDist[pid] = Math.round(((fromDist[pid] || 0) + q) * 100) / 100;
                    }
                  }
                }
              }

              for (const [pid, val] of Object.entries(fromDist)) {
                receivedMap[pid] = Math.max(receivedMap[pid] || 0, val);
              }
            }
          } catch {
            // Non-fatal if runQuery unavailable; usage doc + floor still checked
          }
        }

        // Only allow client hint to RAISE received count (never lower it) when external rules haven't published usage doc
        if (req.body?.clientMonthlyReceived && typeof req.body.clientMonthlyReceived === 'object') {
          for (const [pid, val] of Object.entries(
            req.body.clientMonthlyReceived as Record<string, unknown>
          )) {
            const n = Number(val);
            if (Number.isFinite(n) && n > 0) {
              receivedMap[pid] = Math.max(receivedMap[pid] || 0, n);
            }
          }
        }

        const remoteLimitActive =
          limitRes.status === 200 &&
          limitRes.data &&
          (!limitRes.data.monthKey || limitRes.data.monthKey === monthKey) &&
          typeof limitRes.data.productLimits === 'object' &&
          limitRes.data.productLimits
            ? (limitRes.data.productLimits as Record<string, Record<string, unknown>>)
            : null;

        const clientOverrides =
          !remoteLimitActive &&
          limitRes.status === 403 &&
          req.body?.clientLimitOverride &&
          typeof req.body.clientLimitOverride === 'object'
            ? (req.body.clientLimitOverride as Record<string, Record<string, unknown>>)
            : null;

        const effectiveOverrides = remoteLimitActive || clientOverrides || {};

        const blockingReasons: string[] = [];
        let blockedCode: string | undefined;
        const rows: Array<Record<string, unknown>> = [];

        for (const it of scheduleItems) {
          const pid = String(it.productId || '');
          const name = String(it.name || 'পণ্য');
          const unit = String(it.unit || '');
          const prod = productDocs.get(pid);
          const requestedQty =
            Math.round(Number(it.quantity ?? prod?.unitPerBeneficiary ?? 1) * 100) / 100;
          const defaultPerDist = Math.max(
            0.1,
            Math.round(Number(prod?.unitPerBeneficiary ?? (requestedQty || 1)) * 100) / 100
          );
          const baseMonthly =
            typeof prod?.monthlyLimit === 'number' && Number(prod.monthlyLimit) > 0
              ? Number(prod.monthlyLimit)
              : Math.round(defaultPerDist * monthlyFrequency * 100) / 100;

          const ov = effectiveOverrides[pid];
          const ovMonthly =
            ov && typeof ov.monthlyLimit === 'number' && Number.isFinite(ov.monthlyLimit)
              ? Math.max(0, Number(ov.monthlyLimit))
              : baseMonthly;
          const specialQuota =
            ov && typeof ov.specialQuota === 'number' && Number.isFinite(ov.specialQuota)
              ? Math.max(0, Number(ov.specialQuota))
              : 0;
          const allowedMonthly = Math.round((ovMonthly + specialQuota) * 100) / 100;
          const perDistributionLimit =
            ov &&
            typeof ov.perDistributionLimit === 'number' &&
            Number(ov.perDistributionLimit) > 0
              ? Number(ov.perDistributionLimit)
              : defaultPerDist;

          const alreadyReceived = Math.round((receivedMap[pid] || 0) * 100) / 100;
          const remainingBefore = Math.max(
            0,
            Math.round((allowedMonthly - alreadyReceived) * 100) / 100
          );
          const remainingAfter = Math.max(
            0,
            Math.round((remainingBefore - requestedQty) * 100) / 100
          );

          const availableStock =
            prod && typeof prod.stockQuantity === 'number'
              ? Number(prod.stockQuantity)
              : undefined;

          let itemReason: string | undefined;
          if (typeof availableStock === 'number' && availableStock < requestedQty) {
            itemReason = `${name}: পর্যাপ্ত স্টক নেই (উপলব্ধ ${availableStock}, প্রয়োজন ${requestedQty} ${unit})`;
            blockingReasons.push(itemReason);
            blockedCode = blockedCode || 'OUT_OF_STOCK';
          } else if (alreadyReceived + requestedQty > allowedMonthly + 0.001) {
            itemReason = `${name}: মাসিক সীমা অতিক্রম (অনুমোদিত ${allowedMonthly}, গৃহীত ${alreadyReceived}, বাকি ${remainingBefore}, প্রয়োজন ${requestedQty} ${unit})`;
            blockingReasons.push(itemReason);
            blockedCode = blockedCode || 'LIMIT_EXCEEDED';
          } else if (requestedQty > perDistributionLimit + 0.001) {
            itemReason = `${name}: প্রতি বিতরণ সীমা অতিক্রম (সর্বোচ্চ ${perDistributionLimit}, নির্ধারিত ${requestedQty} ${unit})`;
            blockingReasons.push(itemReason);
            blockedCode = blockedCode || 'LIMIT_EXCEEDED';
          }

          rows.push({
            productId: pid,
            productName: name,
            unit,
            allowedMonthly,
            perDistributionLimit,
            alreadyReceived,
            requestedQty,
            remainingBefore,
            remainingAfter,
            ...(typeof availableStock === 'number' ? { availableStock } : {}),
            eligible: !itemReason,
            ...(itemReason ? { reason: itemReason } : {}),
          });
        }

        res.json({
          ok: true,
          eligible: blockingReasons.length === 0,
          source: 'firestore_server',
          ...(blockedCode ? { blockedCode } : {}),
          blockingReasons,
          rows,
        });
      } catch (err) {
        console.error('Eligibility verify error:', err);
        res.status(500).json({
          ok: false,
          eligible: false,
          source: 'firestore_server',
          error: 'যোগ্যতা যাচাই করতে সার্ভার ত্রুটি হয়েছে।',
          blockingReasons: ['যোগ্যতা যাচাই করতে সার্ভার ত্রুটি হয়েছে।'],
        });
      }
    }
  );

  const SUPABASE_TABLES = ['beneficiaries', 'distributions', 'expenses', 'products'] as const;
  const MAX_SYNC_ROWS = 5000;
  const dedupeRows = <T extends Record<string, unknown>>(rows: T[], key: keyof T): T[] => {
    const map = new Map<string, T>();
    for (const row of rows) {
      const id = String(row[key] ?? '').trim();
      if (id) map.set(id, row);
    }
    return Array.from(map.values());
  };

  app.get('/api/supabase/status', apiSensitiveLimiter, requireFirebaseAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const allowed = await verifyCallerIsAdmin(req);
      if (!allowed) {
        res.status(403).json({ ok: false, error: 'শুধুমাত্র অনুমোদিত অ্যাডমিন ডাটাবেস স্ট্যাটাস দেখতে পারবেন।' });
        return;
      }
      const sbKey = SUPABASE_SECRET_KEY || SUPABASE_PUBLISHABLE_KEY;
      if (!SUPABASE_URL || !sbKey) {
        res.json({ ok: false, configured: false, message: 'Supabase URL বা কী কনফিগার করা হয়নি।' });
        return;
      }
      const sb = createClient(SUPABASE_URL, sbKey);
      const counts = {
        beneficiaries: 0,
        distributions: 0,
        expenses: 0,
        products: 0,
      };
      const missingTables: string[] = [];

      const checks = await Promise.all(
        SUPABASE_TABLES.map(async (table) => ({
          table,
          result: await sb.from(table).select('*', { count: 'exact', head: true }),
        }))
      );

      for (const { table, result } of checks) {
        if (result.error) {
          if (result.error.code === 'PGRST205') {
            missingTables.push(table);
          } else {
            res.json({
              ok: false,
              configured: true,
              tablesExist: false,
              hasSecretKey: Boolean(SUPABASE_SECRET_KEY),
              message: `সুপাবেজ টেবিল যাচাইয়ে ত্রুটি (${table})। অনুগ্রহ করে RLS পলিসি ও কনফিগারেশন যাচাই করুন।`,
            });
            return;
          }
        } else {
          counts[table] = result.count ?? 0;
        }
      }

      const tablesExist = missingTables.length === 0;
      const totalRows =
        counts.beneficiaries + counts.distributions + counts.expenses + counts.products;

      res.json({
        ok: true,
        configured: true,
        tablesExist,
        missingTables,
        counts,
        hasSecretKey: Boolean(SUPABASE_SECRET_KEY),
        message: !tablesExist
          ? `সুপাবেজ সংযোগ সফল! তবে এই টেবিলগুলো তৈরি করা হয়নি: ${missingTables.join(', ')}।`
          : totalRows === 0
            ? 'সুপাবেজ সংযোগ ও ৪টি টেবিলই সফলভাবে তৈরি আছে! এখন ডাটা পাঠাতে "ফায়ারবেজ ➔ সুপাবেজে ডাটা সিঙ্ক করুন" বাটনে ক্লিক করুন।'
            : `সুপাবেজ সংযোগ ও ডাটাবেস টেবিল সম্পূর্ণ সক্রিয়। (গ্রাহক: ${counts.beneficiaries}, বিতরণ: ${counts.distributions}, খরচ: ${counts.expenses}, পণ্য: ${counts.products})`,
      });
    } catch {
      res.status(500).json({ ok: false, error: 'সুপাবেজ স্ট্যাটাস যাচাই করতে সার্ভার ত্রুটি হয়েছে।' });
    }
  });

  app.post('/api/supabase/sync', apiSensitiveLimiter, requireFirebaseAuth, async (req: AuthenticatedRequest, res: Response) => {
    const allowed = await verifyCallerIsAdmin(req);
    if (!allowed) {
      res.status(403).json({ ok: false, error: 'শুধুমাত্র অনুমোদিত অ্যাডমিন ডাটা সিঙ্ক করতে পারবেন।' });
      return;
    }

    try {
      const sbKey = SUPABASE_SECRET_KEY || SUPABASE_PUBLISHABLE_KEY;
      if (!SUPABASE_URL || !sbKey) {
        res.status(400).json({ ok: false, error: 'সুপাবেজ কনফিগার করা হয়নি।' });
        return;
      }
      const sb = createClient(SUPABASE_URL, sbKey);
      const { beneficiaries, distributions, expenses, products } = req.body || {};

      let syncedBen = 0;
      let syncedDist = 0;
      let syncedExp = 0;
      let syncedProd = 0;
      const validNids = new Set<string>();

      const handleTableError = (error: { code?: string; message?: string }) => {
        if (error.code === 'PGRST205') {
          res.status(400).json({
            ok: false,
            error: 'সুপাবেজে টেবিল পাওয়া যায়নি। অনুগ্রহ করে SQL Editor-এ গিয়ে SQL Schema স্ক্রিপ্ট রান করুন।',
            needsSchemaRun: true,
          });
          return true;
        }
        if (error.code === '42501') {
          res.status(403).json({
            ok: false,
            error: 'সুপাবেজ RLS পলিসি দ্বারা ব্লক হয়েছে। SQL Schema রান করুন অথবা SUPABASE_SECRET_KEY সেট করুন।',
          });
          return true;
        }
        return false;
      };

      if (Array.isArray(beneficiaries) && beneficiaries.length > 0) {
        const payload = dedupeRows(
          beneficiaries
            .slice(0, MAX_SYNC_ROWS)
            .filter((b): b is Record<string, unknown> => Boolean(b && typeof b === 'object'))
            .map((b) => {
              const rawStatus = stripControlChars(b.status, 20).toLowerCase();
              return {
                nid_number: stripControlChars(b.nidNumber, 20),
                card_number: stripControlChars(b.cardNumber, 32),
                name: stripControlChars(b.name, 100),
                father_name: b.fatherName ? stripControlChars(b.fatherName, 100) || null : null,
                mother_name: b.motherName ? stripControlChars(b.motherName, 100) || null : null,
                phone: stripControlChars(b.phone, 15),
                ward: stripControlChars(b.ward, 80),
                center: stripControlChars(b.center, 120),
                nominee_name: b.nomineeName ? stripControlChars(b.nomineeName, 100) || null : null,
                nominee_nid: b.nomineeNid ? stripControlChars(b.nomineeNid, 20) || null : null,
                status: ALLOWED_BEN_STATUS.has(rawStatus) ? rawStatus : 'approved',
              };
            }),
          'nid_number'
        );
        if (payload.length > 0) {
          payload.forEach((b) => validNids.add(b.nid_number));
          const { error } = await sb.from('beneficiaries').upsert(payload, { onConflict: 'nid_number' });
          if (error) {
            if (handleTableError(error)) return;
            throw error;
          }
          syncedBen = payload.length;
        }
      }

      if (Array.isArray(distributions) && distributions.length > 0) {
        const fallbackDate = new Date().toISOString().split('T')[0];
        const payload = dedupeRows(
          distributions
            .slice(0, MAX_SYNC_ROWS)
            .filter((d): d is Record<string, unknown> => Boolean(d && typeof d === 'object'))
            .map((d) => {
              const dateVal = stripControlChars(d.distributionDate, 10);
              const collected = stripControlChars(d.collectedBy, 20).toLowerCase();
              return {
                id: stripControlChars(d.id, 150),
                schedule_id: stripControlChars(d.scheduleId, 128),
                schedule_title: stripControlChars(d.scheduleTitle, 120),
                distribution_date: DATE_REGEX.test(dateVal) ? dateVal : fallbackDate,
                nid_number: stripControlChars(d.nidNumber, 20) || null,
                beneficiary_name: stripControlChars(d.beneficiaryName, 100),
                card_number: stripControlChars(d.cardNumber, 32),
                total_price: Number.isFinite(Number(d.totalPrice)) ? Math.max(0, Number(d.totalPrice)) : 0,
                collected_by: ALLOWED_COLLECTED_BY.has(collected) ? collected : 'beneficiary',
                collector_name: stripControlChars(d.collectorName, 100),
                confirmed_by_email: stripControlChars(d.confirmedByEmail, 160),
              };
            }),
          'id'
        );
        if (payload.length > 0) {
          const { error } = await sb.from('distributions').upsert(payload, { onConflict: 'id' });
          if (error) {
            if (error.code === '23503') {
              const safePayload = payload.map((row) => ({
                ...row,
                nid_number: row.nid_number && validNids.has(row.nid_number) ? row.nid_number : null,
              }));
              const retry = await sb.from('distributions').upsert(safePayload, { onConflict: 'id' });
              if (retry.error) {
                if (handleTableError(retry.error)) return;
                throw retry.error;
              }
            } else {
              if (handleTableError(error)) return;
              throw error;
            }
          }
          syncedDist = payload.length;
        }
      }

      if (Array.isArray(expenses) && expenses.length > 0) {
        const fallbackDate = new Date().toISOString().split('T')[0];
        const payload = dedupeRows(
          expenses
            .slice(0, MAX_SYNC_ROWS)
            .filter((e): e is Record<string, unknown> => Boolean(e && typeof e === 'object'))
            .map((e) => {
              const dateVal = stripControlChars(e.expenseDate, 10);
              const cat = stripControlChars(e.category, 30).toLowerCase();
              return {
                id: stripControlChars(e.id, 128),
                title: stripControlChars(e.title, 120),
                amount: Number.isFinite(Number(e.amount)) ? Math.max(0, Number(e.amount)) : 0,
                category: ALLOWED_EXPENSE_CATEGORY.has(cat) ? cat : 'procurement',
                expense_date: DATE_REGEX.test(dateVal) ? dateVal : fallbackDate,
                note: stripControlChars(e.note, 1000),
                created_by: stripControlChars(e.createdBy, 160),
              };
            }),
          'id'
        );
        if (payload.length > 0) {
          const { error } = await sb.from('expenses').upsert(payload, { onConflict: 'id' });
          if (error) {
            if (handleTableError(error)) return;
            throw error;
          }
          syncedExp = payload.length;
        }
      }

      if (Array.isArray(products) && products.length > 0) {
        const payload = dedupeRows(
          products
            .slice(0, MAX_SYNC_ROWS)
            .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === 'object'))
            .map((p) => ({
              id: stripControlChars(p.id, 128),
              name: stripControlChars(p.name, 100),
              unit: stripControlChars(p.unit, 40) || 'কেজি',
              fair_price: Number.isFinite(Number(p.fairPrice)) ? Math.max(0, Number(p.fairPrice)) : 0,
              market_price:
                p.marketPrice && Number.isFinite(Number(p.marketPrice))
                  ? Math.max(0, Number(p.marketPrice))
                  : null,
              stock_quantity: Number.isFinite(Number(p.stockQuantity))
                ? Math.max(0, Number(p.stockQuantity))
                : 0,
              allocated_quantity: Number.isFinite(Number(p.allocatedQuantity))
                ? Math.max(0, Number(p.allocatedQuantity))
                : 0,
              distributed_quantity: Number.isFinite(Number(p.distributedQuantity))
                ? Math.max(0, Number(p.distributedQuantity))
                : 0,
              is_active: Boolean(p.isActive),
            })),
          'id'
        );
        if (payload.length > 0) {
          const { error } = await sb.from('products').upsert(payload, { onConflict: 'id' });
          if (error) {
            if (handleTableError(error)) return;
            throw error;
          }
          syncedProd = payload.length;
        }
      }

      res.json({
        ok: true,
        message: `ফায়ারবেজ থেকে সুপাবেজে সফলভাবে ডাটা সিঙ্ক সম্পন্ন হয়েছে! (গ্রাহক: ${syncedBen}, বিতরণ: ${syncedDist}, খরচ: ${syncedExp}, পণ্য: ${syncedProd})`,
        stats: {
          beneficiaries: syncedBen,
          distributions: syncedDist,
          expenses: syncedExp,
          products: syncedProd,
        },
      });
    } catch (err) {
      console.error('Supabase sync error:', err);
      res.status(500).json({
        ok: false,
        error: 'সুপাবেজ ডাটা সিঙ্ক ব্যর্থ হয়েছে। অনুগ্রহ করে পরে আবার চেষ্টা করুন।',
      });
    }
  });

  // Feature 09: Server-side Admin backup policy & integrity checksum endpoint

  app.get('/api/admin/backup/policy', requireFirebaseAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const allowed = await verifyCallerIsAdmin(req);
      if (!allowed) {
        res.status(403).json({ ok: false, error: 'শুধুমাত্র অ্যাডমিন ব্যাকআপ পলিসি দেখতে পারবেন।' });
        return;
      }
      res.json({
        ok: true,
        projectId: firebaseConfig.projectId || '',
        databaseId: firebaseConfig.firestoreDatabaseId || '(default)',
        serverTimestamp: new Date().toISOString(),
        managedBackupCommand: `gcloud firestore backups schedules create --database='${firebaseConfig.firestoreDatabaseId || '(default)'}' --recurrence=daily --retention=30d --project='${firebaseConfig.projectId || 'YOUR_PROJECT_ID'}'`,
        storageBackupPolicy: 'Firebase Storage buckets should enable Object Versioning (30-day retention) and scheduled GCS bucket replication for uploaded evidence/ID photos.',
      });
    } catch {
      res.status(500).json({ ok: false, error: 'ব্যাকআপ পলিসি লোড ব্যর্থ হয়েছে।' });
    }
  });

  app.post('/api/admin/backup/verify-snapshot', requireFirebaseAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const allowed = await verifyCallerIsAdmin(req);
      if (!allowed) {
        res.status(403).json({ ok: false, error: 'শুধুমাত্র অনুমোদিত অ্যাডমিন ব্যাকআপ যাচাই করতে পারবেন।' });
        return;
      }
      const snapshotJson = typeof req.body?.snapshotJson === 'string' ? req.body.snapshotJson : '';
      if (!snapshotJson || snapshotJson.length > 900_000) {
        res.status(400).json({ ok: false, error: 'অবৈধ বা অতিরিক্ত বড় স্ন্যাপশট পে-লোড।' });
        return;
      }
      const checksumSha256 = crypto.createHash('sha256').update(snapshotJson, 'utf8').digest('hex');
      const sizeBytes = Buffer.byteLength(snapshotJson, 'utf8');
      res.json({
        ok: true,
        checksumSha256,
        sizeBytes,
        verifiedAtIso: new Date().toISOString(),
      });
    } catch {
      res.status(500).json({ ok: false, error: 'ব্যাকআপ চেকসাম যাচাই ব্যর্থ হয়েছে।' });
    }
  });

  if (!IS_PROD) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(import.meta.dirname, 'dist');
    const distIndexPath = path.join(distDir, 'index.html');
    const rawDistIndexHtml = fs.existsSync(distIndexPath)
      ? fs.readFileSync(distIndexPath, 'utf-8')
      : '';

    app.use(
      express.static(distDir, {
        index: false,
        setHeaders: (res, filePath) => {
          if (
            filePath.endsWith('index.html') ||
            filePath.endsWith('sw.js') ||
            filePath.endsWith('firebase-messaging-sw.js') ||
            filePath.endsWith('manifest.webmanifest')
          ) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          }
        },
      })
    );
    app.get('*', (req: Request, res: Response) => {
      if (req.path.startsWith('/assets/') || req.path.startsWith('/api/') || path.extname(req.path)) {
        res.status(404).end();
        return;
      }
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      if (rawDistIndexHtml) {
        const origin = resolvePublicOrigin(req);
        const safePath = req.path.replace(/["'<>\\]/g, '') || '/';
        const canonical = `${origin}${safePath === '/' ? '/' : safePath}`;
        const hydrated = rawDistIndexHtml
          .replace(/<link rel="canonical" href="[^"]*"\s*\/?>/, `<link rel="canonical" href="${canonical}" />`)
          .replace(/<meta property="og:url" content="[^"]*"\s*\/?>/, `<meta property="og:url" content="${canonical}" />`)
          .replace(/content="\/pwa-512x512\.png"/g, `content="${origin}/pwa-512x512.png"`)
          .replace(/"\/pwa-512x512\.png"/g, `"${origin}/pwa-512x512.png"`);
        res.send(hydrated);
        return;
      }
      res.sendFile(distIndexPath);
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
