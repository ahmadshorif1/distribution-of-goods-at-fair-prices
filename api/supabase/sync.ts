import { createClient } from '@supabase/supabase-js';
import {
  SUPABASE_PUBLISHABLE_KEY,
  SUPABASE_SECRET_KEY,
  SUPABASE_URL,
  verifyFirebaseRequest,
  type ApiRequest,
  type ApiResponse,
} from '../_lib/shared';

const MAX_ROWS_PER_TABLE = 5000;

function dedupeByKey<T extends Record<string, unknown>>(rows: T[], key: keyof T): T[] {
  const map = new Map<string, T>();
  for (const row of rows) {
    const id = String(row[key] ?? '').trim();
    if (id) map.set(id, row);
  }
  return Array.from(map.values());
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, error: 'Method Not Allowed' });
    return;
  }

  const user = await verifyFirebaseRequest(req, res);
  if (!user) return;
  if (!user.emailVerified) {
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
    const body = (req.body || {}) as {
      beneficiaries?: Array<Record<string, unknown>>;
      distributions?: Array<Record<string, unknown>>;
      expenses?: Array<Record<string, unknown>>;
      products?: Array<Record<string, unknown>>;
    };

    const { beneficiaries, distributions, expenses, products } = body;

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
      const payload = dedupeByKey(
        beneficiaries.slice(0, MAX_ROWS_PER_TABLE).map((b) => ({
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
      const payload = dedupeByKey(
        distributions.slice(0, MAX_ROWS_PER_TABLE).map((d) => ({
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
      const payload = dedupeByKey(
        expenses.slice(0, MAX_ROWS_PER_TABLE).map((e) => ({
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
      const payload = dedupeByKey(
        products.slice(0, MAX_ROWS_PER_TABLE).map((p) => ({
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

    res.status(200).json({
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
}
