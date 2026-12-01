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
) as { apiKey?: string };

const PHONE_REGEX = /^01[0-9]{9}$/;
const OTP_REGEX = /^[0-9]{6}$/;

interface AuthenticatedRequest extends Request {
  authUser?: {
    uid: string;
    email: string;
    emailVerified: boolean;
  };
}

interface OtpEntry {
  hashHex: string;
  expiresAt: number;
  sentAt: number;
  attempts: number;
}

const otpStore = new Map<string, OtpEntry>();

function isSafeExternalWebhookUrl(rawUrl: string): boolean {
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

function hashOtp(key: string, code: string): string {
  return crypto
    .createHmac('sha256', OTP_HMAC_SECRET)
    .update(`${key}:${code}`)
    .digest('hex');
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
  const apiKey = firebaseConfig.apiKey || '';
  if (!apiKey) {
    res.status(500).json({ ok: false, error: 'Firebase API কনফিগারেশন পাওয়া যায়নি।' });
    return;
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
      return;
    }
    const data = (await verifyRes.json()) as {
      users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }>;
    };
    const user = data.users?.[0];
    if (!user?.localId || !user?.email) {
      res.status(401).json({ ok: false, error: 'ব্যবহারকারী যাচাই করা যায়নি।' });
      return;
    }
    req.authUser = {
      uid: user.localId,
      email: user.email.toLowerCase(),
      emailVerified: Boolean(user.emailVerified),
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
  const httpServer = http.createServer(app);
  app.use(express.json({ limit: '100kb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      smsGatewayConfigured: Boolean((process.env.SMS_GATEWAY_URL || '').trim()),
    });
  });

  app.post('/api/auth/hash-password', requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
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

  app.post('/api/auth/verify-password', requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const passwordHash = typeof req.body?.passwordHash === 'string' ? req.body.passwordHash : '';
    const parts = passwordHash.split('$');
    if (!password || parts.length !== 3 || parts[0] !== 'scrypt') {
      res.json({ ok: true, valid: false });
      return;
    }
    const [, salt, expectedHex] = parts;
    if (!salt || !expectedHex || !/^[a-f0-9]+$/i.test(salt) || !/^[a-f0-9]+$/i.test(expectedHex)) {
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

  app.post('/api/otp/send', requireFirebaseAuth, async (req: AuthenticatedRequest, res: Response) => {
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

  app.post('/api/otp/verify', requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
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

  app.post('/api/sms/send', requireFirebaseAuth, async (req: AuthenticatedRequest, res: Response) => {
    if (!req.authUser?.emailVerified) {
      res.status(403).json({ ok: false, error: 'ভেরিফাইড অ্যাকাউন্ট প্রয়োজন।' });
      return;
    }
    const rawRecipients = Array.isArray(req.body?.recipients) ? req.body.recipients : [];
    const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';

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

  app.get('/api/supabase/status', async (_req: Request, res: Response) => {
    try {
      const sbKey = SUPABASE_SECRET_KEY || SUPABASE_PUBLISHABLE_KEY;
      if (!SUPABASE_URL || !sbKey) {
        res.json({ ok: false, configured: false, message: 'Supabase URL বা কী কনফিগার করা হয়নি।' });
        return;
      }
      const sb = createClient(SUPABASE_URL, sbKey);
      const benCheck = await sb.from('beneficiaries').select('nid_number').limit(1);
      const tablesExist = !benCheck.error;
      res.json({
        ok: true,
        configured: true,
        url: SUPABASE_URL,
        tablesExist,
        hasSecretKey: Boolean(SUPABASE_SECRET_KEY),
        message: tablesExist
          ? 'সুপাবেজ সংযোগ ও ডাটাবেস টেবিল সম্পূর্ণ সক্রিয়।'
          : 'সুপাবেজ সংযোগ সফল! তবে টেবিল স্কিমা তৈরি করা হয়নি।',
      });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'সুপাবেজ স্ট্যাটাস ত্রুটি' });
    }
  });

  app.post('/api/supabase/sync', requireFirebaseAuth, async (req: AuthenticatedRequest, res: Response) => {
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

      if (Array.isArray(beneficiaries) && beneficiaries.length > 0) {
        const payload = beneficiaries
          .map((b: any) => ({
            nid_number: String(b.nidNumber || ''),
            card_number: String(b.cardNumber || ''),
            name: String(b.name || ''),
            father_name: b.fatherName || null,
            mother_name: b.motherName || null,
            phone: String(b.phone || ''),
            ward: b.ward || '',
            center: b.center || '',
            nominee_name: b.nomineeName || null,
            nominee_nid: b.nomineeNid || null,
            status: b.status || 'approved',
          }))
          .filter((b: any) => b.nid_number);
        const { error } = await sb.from('beneficiaries').upsert(payload, { onConflict: 'nid_number' });
        if (error) {
          if (error.code === 'PGRST205') {
            res.status(400).json({
              ok: false,
              error: 'সুপাবেজে টেবিল পাওয়া যায়নি। অনুগ্রহ করে SQL Editor-এ গিয়ে SQL Schema স্ক্রিপ্ট রান করুন।',
              needsSchemaRun: true,
            });
            return;
          }
          throw error;
        }
        syncedBen = payload.length;
      }

      if (Array.isArray(distributions) && distributions.length > 0) {
        const payload = distributions
          .map((d: any) => ({
            id: String(d.id || ''),
            schedule_id: String(d.scheduleId || ''),
            schedule_title: String(d.scheduleTitle || ''),
            distribution_date: d.distributionDate || new Date().toISOString().split('T')[0],
            nid_number: String(d.nidNumber || ''),
            beneficiary_name: String(d.beneficiaryName || ''),
            card_number: String(d.cardNumber || ''),
            total_price: Number(d.totalPrice || 0),
            collected_by: d.collectedBy || 'beneficiary',
            collector_name: d.collectorName || '',
            confirmed_by_email: d.confirmedByEmail || '',
          }))
          .filter((d: any) => d.id);
        const { error } = await sb.from('distributions').upsert(payload, { onConflict: 'id' });
        if (error) throw error;
        syncedDist = payload.length;
      }

      if (Array.isArray(expenses) && expenses.length > 0) {
        const payload = expenses
          .map((e: any) => ({
            id: String(e.id || ''),
            title: String(e.title || ''),
            amount: Number(e.amount || 0),
            category: e.category || 'procurement',
            expense_date: e.expenseDate || new Date().toISOString().split('T')[0],
            note: e.note || '',
            created_by: e.createdBy || '',
          }))
          .filter((e: any) => e.id);
        const { error } = await sb.from('expenses').upsert(payload, { onConflict: 'id' });
        if (error) throw error;
        syncedExp = payload.length;
      }

      if (Array.isArray(products) && products.length > 0) {
        const payload = products
          .map((p: any) => ({
            id: String(p.id || ''),
            name: String(p.name || ''),
            unit: p.unit || 'কেজি',
            fair_price: Number(p.fairPrice || 0),
            market_price: p.marketPrice ? Number(p.marketPrice) : null,
            stock_quantity: Number(p.stockQuantity || 0),
            allocated_quantity: Number(p.allocatedQuantity || 0),
            distributed_quantity: Number(p.distributedQuantity || 0),
            is_active: Boolean(p.isActive),
          }))
          .filter((p: any) => p.id);
        const { error } = await sb.from('products').upsert(payload, { onConflict: 'id' });
        if (error) throw error;
        syncedProd = payload.length;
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
        error: err instanceof Error ? err.message : 'সুপাবেজ ডাটা সিঙ্ক ব্যর্থ হয়েছে।',
      });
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
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          if (
            filePath.endsWith('index.html') ||
            filePath.endsWith('sw.js') ||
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
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
