import crypto from 'node:crypto';
import firebaseConfig from '../../firebase-applet-config.json';

export const PHONE_REGEX = /^01[0-9]{9}$/;
export const OTP_REGEX = /^[0-9]{6}$/;

export const SUPABASE_URL =
  process.env.SUPABASE_URL ||
  process.env.VITE_SUPABASE_URL ||
  'https://sopfgeicltujlislpydt.supabase.co';

export const SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY || '';
export const SUPABASE_PUBLISHABLE_KEY =
  process.env.SUPABASE_PUBLISHABLE_KEY ||
  process.env.VITE_SUPABASE_ANON_KEY ||
  'sb_publishable_IloCw_AAjmro6HNqFuXp4g_evCB5wbB';

const OTP_HMAC_SECRET =
  process.env.OTP_HMAC_SECRET ||
  crypto
    .createHash('sha256')
    .update(`${firebaseConfig.projectId || 'tcb-bd'}:${firebaseConfig.appId || 'app'}:otp-secret`)
    .digest('hex');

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
}

export function isSafeExternalWebhookUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '0.0.0.0' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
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

export async function verifyFirebaseRequest(
  req: ApiRequest,
  res: ApiResponse
): Promise<VerifiedFirebaseUser | null> {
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
      users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }>;
    };
    const user = data.users?.[0];
    if (!user?.localId || !user?.email) {
      res.status(401).json({ ok: false, error: 'ব্যবহারকারী যাচাই করা যায়নি।' });
      return null;
    }
    return {
      uid: user.localId,
      email: user.email.toLowerCase(),
      emailVerified: Boolean(user.emailVerified),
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
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex || !/^[a-f0-9]+$/i.test(salt) || !/^[a-f0-9]+$/i.test(expectedHex)) {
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
