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
  app.use(express.json({ limit: '1mb' }));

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

  app.get('/api/supabase/status', async (_req: Request, res: Response) => {
    try {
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
              url: SUPABASE_URL,
              tablesExist: false,
              hasSecretKey: Boolean(SUPABASE_SECRET_KEY),
              message: `সুপাবেজ টেবিল যাচাইয়ে ত্রুটি (${table}): ${result.error.message}`,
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
        url: SUPABASE_URL,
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
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'সুপাবেজ স্ট্যাটাস ত্রুটি' });
    }
  });

  app.post('/api/supabase/sync', requireFirebaseAuth, async (req: AuthenticatedRequest, res: Response) => {
    if (!req.authUser?.emailVerified) {
      res.status(403).json({ ok: false, error: 'ভেরিফাইড অ্যাকাউন্ট প্রয়োজন।' });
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
          beneficiaries.slice(0, MAX_SYNC_ROWS).map((b: Record<string, unknown>) => ({
            nid_number: String(b.nidNumber || '').trim().slice(0, 20),
            card_number: String(b.cardNumber || '').trim().slice(0, 32),
            name: String(b.name || '').trim().slice(0, 100),
            father_name: b.fatherName ? String(b.fatherName).trim().slice(0, 100) : null,
            mother_name: b.motherName ? String(b.motherName).trim().slice(0, 100) : null,
            phone: String(b.phone || '').trim().slice(0, 15),
            ward: String(b.ward || '').trim().slice(0, 80),
            center: String(b.center || '').trim().slice(0, 120),
            nominee_name: b.nomineeName ? String(b.nomineeName).trim().slice(0, 100) : null,
            nominee_nid: b.nomineeNid ? String(b.nomineeNid).trim().slice(0, 20) : null,
            status: String(b.status || 'approved').trim().slice(0, 20),
          })),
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
        const payload = dedupeRows(
          distributions.slice(0, MAX_SYNC_ROWS).map((d: Record<string, unknown>) => ({
            id: String(d.id || '').trim().slice(0, 150),
            schedule_id: String(d.scheduleId || '').trim().slice(0, 128),
            schedule_title: String(d.scheduleTitle || '').trim().slice(0, 120),
            distribution_date: String(d.distributionDate || new Date().toISOString().split('T')[0]).slice(0, 10),
            nid_number: String(d.nidNumber || '').trim().slice(0, 20) || null,
            beneficiary_name: String(d.beneficiaryName || '').trim().slice(0, 100),
            card_number: String(d.cardNumber || '').trim().slice(0, 32),
            total_price: Number.isFinite(Number(d.totalPrice)) ? Number(d.totalPrice) : 0,
            collected_by: String(d.collectedBy || 'beneficiary').trim().slice(0, 20),
            collector_name: String(d.collectorName || '').trim().slice(0, 100),
            confirmed_by_email: String(d.confirmedByEmail || '').trim().slice(0, 160),
          })),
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
        const payload = dedupeRows(
          expenses.slice(0, MAX_SYNC_ROWS).map((e: Record<string, unknown>) => ({
            id: String(e.id || '').trim().slice(0, 128),
            title: String(e.title || '').trim().slice(0, 120),
            amount: Number.isFinite(Number(e.amount)) ? Number(e.amount) : 0,
            category: String(e.category || 'procurement').trim().slice(0, 30),
            expense_date: String(e.expenseDate || new Date().toISOString().split('T')[0]).slice(0, 10),
            note: String(e.note || '').slice(0, 1000),
            created_by: String(e.createdBy || '').trim().slice(0, 160),
          })),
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
          products.slice(0, MAX_SYNC_ROWS).map((p: Record<string, unknown>) => ({
            id: String(p.id || '').trim().slice(0, 128),
            name: String(p.name || '').trim().slice(0, 100),
            unit: String(p.unit || 'কেজি').trim().slice(0, 40),
            fair_price: Number.isFinite(Number(p.fairPrice)) ? Number(p.fairPrice) : 0,
            market_price: p.marketPrice && Number.isFinite(Number(p.marketPrice)) ? Number(p.marketPrice) : null,
            stock_quantity: Number.isFinite(Number(p.stockQuantity)) ? Number(p.stockQuantity) : 0,
            allocated_quantity: Number.isFinite(Number(p.allocatedQuantity)) ? Number(p.allocatedQuantity) : 0,
            distributed_quantity: Number.isFinite(Number(p.distributedQuantity)) ? Number(p.distributedQuantity) : 0,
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
