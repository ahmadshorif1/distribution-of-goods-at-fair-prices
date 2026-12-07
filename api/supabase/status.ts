import { createClient } from '@supabase/supabase-js';
import {
  SUPABASE_PUBLISHABLE_KEY,
  SUPABASE_SECRET_KEY,
  SUPABASE_URL,
  applyApiSecurityHeaders,
  isVerifiedAdmin,
  verifyFirebaseRequest,
  type ApiRequest,
  type ApiResponse,
} from '../_lib/shared.js';

const SUPABASE_TABLES = ['beneficiaries', 'distributions', 'expenses', 'products'] as const;

export default async function handler(req: ApiRequest, res: ApiResponse) {
  applyApiSecurityHeaders(res);
  if (req.method && req.method !== 'GET') {
    res.status(405).json({ ok: false, error: 'Method Not Allowed' });
    return;
  }

  const user = await verifyFirebaseRequest(req, res);
  if (!user) return;
  if (!(await isVerifiedAdmin(user))) {
    res.status(403).json({
      ok: false,
      error: 'শুধুমাত্র অনুমোদিত অ্যাডমিন ডাটাবেস স্ট্যাটাস দেখতে পারবেন।',
    });
    return;
  }

  try {
    const sbKey = SUPABASE_SECRET_KEY || SUPABASE_PUBLISHABLE_KEY;
    if (!SUPABASE_URL || !sbKey) {
      res.status(200).json({
        ok: false,
        configured: false,
        message: 'Supabase URL বা কী কনফিগার করা হয়নি।',
      });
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
          res.status(200).json({
            ok: false,
            configured: true,
            tablesExist: false,
            hasSecretKey: Boolean(SUPABASE_SECRET_KEY),
            message: `সুপাবেজ টেবিল যাচাইয়ে ত্রুটি (${table})। অনুগ্রহ করে RLS পলিসি যাচাই করুন।`,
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

    res.status(200).json({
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
    res.status(500).json({
      ok: false,
      error: 'সুপাবেজ স্ট্যাটাস যাচাই করতে সার্ভার ত্রুটি হয়েছে।',
    });
  }
}
