import { createClient } from '@supabase/supabase-js';
import {
  SUPABASE_PUBLISHABLE_KEY,
  SUPABASE_SECRET_KEY,
  SUPABASE_URL,
  type ApiRequest,
  type ApiResponse,
} from '../_lib/shared';

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method && req.method !== 'GET') {
    res.status(405).json({ ok: false, error: 'Method Not Allowed' });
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
    const benCheck = await sb.from('beneficiaries').select('nid_number').limit(1);
    const tablesExist = !benCheck.error;

    res.status(200).json({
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
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'সুপাবেজ স্ট্যাটাস ত্রুটি',
    });
  }
}
