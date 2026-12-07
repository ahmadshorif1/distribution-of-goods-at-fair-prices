import { createClient } from '@supabase/supabase-js';
import {
  ALLOWED_BEN_STATUS,
  ALLOWED_COLLECTED_BY,
  ALLOWED_EXPENSE_CATEGORY,
  DATE_REGEX,
  SUPABASE_PUBLISHABLE_KEY,
  SUPABASE_SECRET_KEY,
  SUPABASE_URL,
  applyApiSecurityHeaders,
  hasInjectionKey,
  isVerifiedAdmin,
  parseJsonBody,
  stripControlChars,
  verifyFirebaseRequest,
  verifySameOriginRequest,
  type ApiRequest,
  type ApiResponse,
} from '../_lib/shared.js';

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
  applyApiSecurityHeaders(res);
  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, error: 'Method Not Allowed' });
    return;
  }
  if (!verifySameOriginRequest(req, res)) return;

  const user = await verifyFirebaseRequest(req, res);
  if (!user) return;
  if (!(await isVerifiedAdmin(user))) {
    res.status(403).json({
      ok: false,
      error: 'শুধুমাত্র অনুমোদিত অ্যাডমিন ডাটা সিঙ্ক করতে পারবেন।',
    });
    return;
  }

  const parsedBody = parseJsonBody(req);
  if (!parsedBody || hasInjectionKey(parsedBody)) {
    res.status(400).json({ ok: false, error: 'সন্দেহজনক পে-লোড কী ব্লক করা হয়েছে।' });
    return;
  }

  try {
    const sbKey = SUPABASE_SECRET_KEY || SUPABASE_PUBLISHABLE_KEY;
    if (!SUPABASE_URL || !sbKey) {
      res.status(400).json({ ok: false, error: 'সুপাবেজ কনফিগার করা হয়নি।' });
      return;
    }

    const sb = createClient(SUPABASE_URL, sbKey);
    const body = parsedBody as {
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
    const fallbackDate = new Date().toISOString().split('T')[0];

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
        beneficiaries
          .slice(0, MAX_ROWS_PER_TABLE)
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
      const payload = dedupeByKey(
        distributions
          .slice(0, MAX_ROWS_PER_TABLE)
          .filter((d): d is Record<string, unknown> => Boolean(d && typeof d === 'object'))
          .map((d) => {
            const dVal = stripControlChars(d.distributionDate, 10);
            const collected = stripControlChars(d.collectedBy, 20).toLowerCase();
            return {
              id: stripControlChars(d.id, 150),
              schedule_id: stripControlChars(d.scheduleId, 128),
              schedule_title: stripControlChars(d.scheduleTitle, 120),
              distribution_date: DATE_REGEX.test(dVal) ? dVal : fallbackDate,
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
      const payload = dedupeByKey(
        expenses
          .slice(0, MAX_ROWS_PER_TABLE)
          .filter((e): e is Record<string, unknown> => Boolean(e && typeof e === 'object'))
          .map((e) => {
            const eVal = stripControlChars(e.expenseDate, 10);
            const cat = stripControlChars(e.category, 30).toLowerCase();
            return {
              id: stripControlChars(e.id, 128),
              title: stripControlChars(e.title, 120),
              amount: Number.isFinite(Number(e.amount)) ? Math.max(0, Number(e.amount)) : 0,
              category: ALLOWED_EXPENSE_CATEGORY.has(cat) ? cat : 'procurement',
              expense_date: DATE_REGEX.test(eVal) ? eVal : fallbackDate,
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
      const payload = dedupeByKey(
        products
          .slice(0, MAX_ROWS_PER_TABLE)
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
      error: 'সুপাবেজ ডাটা সিঙ্ক ব্যর্থ হয়েছে। অনুগ্রহ করে পরে আবার চেষ্টা করুন।',
    });
  }
}
