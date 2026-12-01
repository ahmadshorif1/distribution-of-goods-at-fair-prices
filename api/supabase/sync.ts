import { createClient } from '@supabase/supabase-js';
import {
  SUPABASE_PUBLISHABLE_KEY,
  SUPABASE_SECRET_KEY,
  SUPABASE_URL,
  verifyFirebaseRequest,
  type ApiRequest,
  type ApiResponse,
} from '../_lib/shared';

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, error: 'Method Not Allowed' });
    return;
  }

  const user = await verifyFirebaseRequest(req, res);
  if (!user) return;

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

    if (Array.isArray(beneficiaries) && beneficiaries.length > 0) {
      const payload = beneficiaries
        .map((b) => ({
          nid_number: String(b.nidNumber || ''),
          card_number: String(b.cardNumber || ''),
          name: String(b.name || ''),
          father_name: b.fatherName ? String(b.fatherName) : null,
          mother_name: b.motherName ? String(b.motherName) : null,
          phone: String(b.phone || ''),
          ward: String(b.ward || ''),
          center: String(b.center || ''),
          nominee_name: b.nomineeName ? String(b.nomineeName) : null,
          nominee_nid: b.nomineeNid ? String(b.nomineeNid) : null,
          status: String(b.status || 'approved'),
        }))
        .filter((b) => b.nid_number);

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
        .map((d) => ({
          id: String(d.id || ''),
          schedule_id: String(d.scheduleId || ''),
          schedule_title: String(d.scheduleTitle || ''),
          distribution_date: String(d.distributionDate || new Date().toISOString().split('T')[0]),
          nid_number: String(d.nidNumber || ''),
          beneficiary_name: String(d.beneficiaryName || ''),
          card_number: String(d.cardNumber || ''),
          total_price: Number(d.totalPrice || 0),
          collected_by: String(d.collectedBy || 'beneficiary'),
          collector_name: String(d.collectorName || ''),
          confirmed_by_email: String(d.confirmedByEmail || ''),
        }))
        .filter((d) => d.id);

      const { error } = await sb.from('distributions').upsert(payload, { onConflict: 'id' });
      if (error) throw error;
      syncedDist = payload.length;
    }

    if (Array.isArray(expenses) && expenses.length > 0) {
      const payload = expenses
        .map((e) => ({
          id: String(e.id || ''),
          title: String(e.title || ''),
          amount: Number(e.amount || 0),
          category: String(e.category || 'procurement'),
          expense_date: String(e.expenseDate || new Date().toISOString().split('T')[0]),
          note: String(e.note || ''),
          created_by: String(e.createdBy || ''),
        }))
        .filter((e) => e.id);

      const { error } = await sb.from('expenses').upsert(payload, { onConflict: 'id' });
      if (error) throw error;
      syncedExp = payload.length;
    }

    if (Array.isArray(products) && products.length > 0) {
      const payload = products
        .map((p) => ({
          id: String(p.id || ''),
          name: String(p.name || ''),
          unit: String(p.unit || 'কেজি'),
          fair_price: Number(p.fairPrice || 0),
          market_price: p.marketPrice ? Number(p.marketPrice) : null,
          stock_quantity: Number(p.stockQuantity || 0),
          allocated_quantity: Number(p.allocatedQuantity || 0),
          distributed_quantity: Number(p.distributedQuantity || 0),
          is_active: Boolean(p.isActive),
        }))
        .filter((p) => p.id);

      const { error } = await sb.from('products').upsert(payload, { onConflict: 'id' });
      if (error) throw error;
      syncedProd = payload.length;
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
