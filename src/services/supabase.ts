import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Beneficiary, DistributionRecord, Expense, Product } from '../types';

export const SUPABASE_PROJECT_REF = 'sopfgeicltujlislpydt';
export const SUPABASE_SQL_EDITOR_URL = `https://supabase.com/dashboard/project/${SUPABASE_PROJECT_REF}/sql/new`;

const DEFAULT_SUPABASE_URL = 'https://sopfgeicltujlislpydt.supabase.co';
const DEFAULT_SUPABASE_KEY = 'sb_publishable_IloCw_AAjmro6HNqFuXp4g_evCB5wbB';

const supabaseUrl =
  (import.meta.env.VITE_SUPABASE_URL as string) ||
  (import.meta.env.SUPABASE_URL as string) ||
  DEFAULT_SUPABASE_URL;

const supabaseAnonKey =
  (import.meta.env.VITE_SUPABASE_ANON_KEY as string) ||
  (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string) ||
  (import.meta.env.SUPABASE_PUBLISHABLE_KEY as string) ||
  DEFAULT_SUPABASE_KEY;

export const isSupabaseConfigured = (): boolean => {
  return Boolean(
    supabaseUrl &&
    supabaseUrl.startsWith('http') &&
    supabaseAnonKey &&
    supabaseAnonKey.length > 15
  );
};

export const getSupabaseClient = (): SupabaseClient | null => {
  if (!isSupabaseConfigured()) {
    return null;
  }
  try {
    return createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: false,
      },
    });
  } catch (err) {
    console.warn('Supabase initialization failed:', err);
    return null;
  }
};

export const testSupabaseConnection = async (): Promise<{
  ok: boolean;
  message: string;
  tablesExist?: boolean;
}> => {
  if (!isSupabaseConfigured()) {
    return {
      ok: false,
      tablesExist: false,
      message: 'সুপাবেজ কনফিগার করা হয়নি। .env ফাইলে VITE_SUPABASE_URL এবং VITE_SUPABASE_ANON_KEY সেট করুন।',
    };
  }

  const client = getSupabaseClient();
  if (!client) {
    return { ok: false, tablesExist: false, message: 'সুপাবেজ ক্লায়েন্ট তৈরি করা যায়নি।' };
  }

  try {
    const { error } = await client
      .from('beneficiaries')
      .select('nid_number')
      .limit(1);

    if (error) {
      if (error.code === 'PGRST205') {
        // Table does not exist in schema cache yet, but connection succeeded!
        return {
          ok: true,
          tablesExist: false,
          message:
            'সুপাবেজ ক্লাউড সংযোগ সম্পূর্ণ সক্রিয়! তবে ডাটাবেসে টেবিলগুলো তৈরি করা হয়নি। নিচে "SQL Editor খুলুন" বাটনে ক্লিক করে স্কিমা কোডটি পেস্ট ও Run করুন।',
        };
      }
      return {
        ok: false,
        tablesExist: false,
        message: `সুপাবেজ রেসপন্স ত্রুটি: ${error.message} (${error.code})`,
      };
    }
    return {
      ok: true,
      tablesExist: true,
      message: 'সুপাবেজ ক্লাউড ডাটাবেস ও টেবিল সম্পূর্ণ সক্রিয় এবং সিঙ্কের জন্য প্রস্তুত!',
    };
  } catch (err) {
    return {
      ok: false,
      tablesExist: false,
      message: err instanceof Error ? err.message : 'সুপাবেজ কানেকশনে সমস্যা হয়েছে।',
    };
  }
};

// SQL Schema for user to run in Supabase SQL editor
export const SUPABASE_SQL_SCHEMA = `-- ==========================================================
-- জনসেবা ন্যায্যমূল্য কেন্দ্র - Supabase PostgreSQL Schema
-- প্রজেক্ট আইডি: sopfgeicltujlislpydt
-- ==========================================================

-- 1. Beneficiaries Table (উপকারভোগী / গ্রাহক তালিকা)
CREATE TABLE IF NOT EXISTS beneficiaries (
  nid_number VARCHAR(20) PRIMARY KEY,
  card_number VARCHAR(32) NOT NULL,
  name VARCHAR(100) NOT NULL,
  father_name VARCHAR(100),
  mother_name VARCHAR(100),
  phone VARCHAR(15) NOT NULL,
  ward VARCHAR(80),
  center VARCHAR(120),
  nominee_name VARCHAR(100),
  nominee_nid VARCHAR(20),
  status VARCHAR(20) DEFAULT 'approved',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 2. Distribution Records Table (পণ্য বিতরণ খতিয়ান)
CREATE TABLE IF NOT EXISTS distributions (
  id VARCHAR(150) PRIMARY KEY,
  schedule_id VARCHAR(128) NOT NULL,
  schedule_title VARCHAR(120) NOT NULL,
  distribution_date DATE NOT NULL,
  nid_number VARCHAR(20) REFERENCES beneficiaries(nid_number),
  beneficiary_name VARCHAR(100) NOT NULL,
  card_number VARCHAR(32) NOT NULL,
  total_price NUMERIC(12,2) DEFAULT 0,
  collected_by VARCHAR(20),
  collector_name VARCHAR(100),
  confirmed_by_email VARCHAR(160),
  confirmed_at TIMESTAMPTZ DEFAULT NOW()
);

-- 3. Expenses & Investment Ledger Table (ইনভেস্ট ও অতিরিক্ত খরচ)
CREATE TABLE IF NOT EXISTS expenses (
  id VARCHAR(128) PRIMARY KEY,
  title VARCHAR(120) NOT NULL,
  amount NUMERIC(12,2) NOT NULL,
  category VARCHAR(30) NOT NULL, -- procurement, transport, salary, utility, other
  expense_date DATE NOT NULL,
  note TEXT,
  created_by VARCHAR(160),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 4. Products Table (পণ্য ও মজুত স্টক)
CREATE TABLE IF NOT EXISTS products (
  id VARCHAR(128) PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  unit VARCHAR(40) NOT NULL,
  fair_price NUMERIC(12,2) NOT NULL,
  market_price NUMERIC(12,2),
  stock_quantity NUMERIC(12,2) DEFAULT 0,
  allocated_quantity NUMERIC(12,2) DEFAULT 0,
  distributed_quantity NUMERIC(12,2) DEFAULT 0,
  is_active BOOLEAN DEFAULT TRUE,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 5. Row Level Security (RLS) Policies
ALTER TABLE beneficiaries ENABLE ROW LEVEL SECURITY;
ALTER TABLE distributions ENABLE ROW LEVEL SECURITY;
ALTER TABLE expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE products ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow all access on beneficiaries" ON beneficiaries;
CREATE POLICY "Allow all access on beneficiaries" ON beneficiaries FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow all access on distributions" ON distributions;
CREATE POLICY "Allow all access on distributions" ON distributions FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow all access on expenses" ON expenses;
CREATE POLICY "Allow all access on expenses" ON expenses FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow all access on products" ON products;
CREATE POLICY "Allow all access on products" ON products FOR ALL USING (true) WITH CHECK (true);
`;

// Sync Firebase Data to Supabase PostgreSQL
export const syncFirebaseToSupabase = async (
  beneficiaries: Beneficiary[],
  distributions: DistributionRecord[],
  expenses: Expense[],
  products: Product[],
  idToken?: string
): Promise<{
  ok: boolean;
  message: string;
  stats?: Record<string, number>;
  needsSchemaRun?: boolean;
}> => {
  // If idToken is provided, try server-side backend sync first (uses SUPABASE_SECRET_KEY)
  if (idToken) {
    try {
      const resp = await fetch('/api/supabase/sync', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ beneficiaries, distributions, expenses, products }),
      });
      const data = await resp.json();
      if (resp.ok && data.ok) {
        return {
          ok: true,
          message: data.message || 'ফায়ারবেজ থেকে সুপাবেজে সফলভাবে ডাটা সিঙ্ক সম্পন্ন হয়েছে!',
          stats: data.stats,
        };
      } else if (data.needsSchemaRun) {
        return {
          ok: false,
          needsSchemaRun: true,
          message:
            data.error ||
            'সুপাবেজে টেবিল তৈরি করা হয়নি। নিচে "SQL Editor খুলুন" বাটনে ক্লিক করে স্কিমা কোড রান করুন।',
        };
      }
    } catch {
      // Continue to client-side fallback
    }
  }

  if (!isSupabaseConfigured()) {
    return {
      ok: false,
      message: 'সুপাবেজ সংযোগ পাওয়া যায়নি। দয়া করে প্রজেক্ট URL ও Anon Key প্রদান করুন।',
    };
  }

  const client = getSupabaseClient();
  if (!client) {
    return { ok: false, message: 'সুপাবেজ ক্লায়েন্ট তৈরি করা যায়নি।' };
  }

  try {
    let syncedBen = 0;
    let syncedDist = 0;
    let syncedExp = 0;
    let syncedProd = 0;

    // 1. Sync Beneficiaries
    if (beneficiaries.length > 0) {
      const benPayload = beneficiaries.map((b) => ({
        nid_number: b.nidNumber,
        card_number: b.cardNumber,
        name: b.name,
        father_name: b.fatherName || null,
        mother_name: b.motherName || null,
        phone: b.phone,
        ward: b.ward || '',
        center: b.center || '',
        nominee_name: b.nomineeName || null,
        nominee_nid: b.nomineeNid || null,
        status: b.status,
      }));
      const { error } = await client
        .from('beneficiaries')
        .upsert(benPayload, { onConflict: 'nid_number' });
      if (error) {
        if (error.code === 'PGRST205') {
          return {
            ok: false,
            needsSchemaRun: true,
            message:
              'সুপাবেজ ডাটাবেসে "beneficiaries" টেবিল পাওয়া যায়নি। নিচে "SQL Editor খুলুন" বাটনে ক্লিক করে স্কিমা কোড রান করুন।',
          };
        }
        throw error;
      }
      syncedBen = benPayload.length;
    }

    // 2. Sync Distributions
    if (distributions.length > 0) {
      const distPayload = distributions.map((d) => ({
        id: d.id,
        schedule_id: d.scheduleId,
        schedule_title: d.scheduleTitle,
        distribution_date: d.distributionDate,
        nid_number: d.nidNumber,
        beneficiary_name: d.beneficiaryName,
        card_number: d.cardNumber,
        total_price: d.totalPrice,
        collected_by: d.collectedBy || 'beneficiary',
        collector_name: d.collectorName || '',
        confirmed_by_email: d.confirmedByEmail,
      }));
      const { error } = await client
        .from('distributions')
        .upsert(distPayload, { onConflict: 'id' });
      if (error) throw error;
      syncedDist = distPayload.length;
    }

    // 3. Sync Expenses
    if (expenses.length > 0) {
      const expPayload = expenses.map((e) => ({
        id: e.id,
        title: e.title,
        amount: e.amount,
        category: e.category,
        expense_date: e.expenseDate,
        note: e.note || '',
        created_by: e.createdBy,
      }));
      const { error } = await client
        .from('expenses')
        .upsert(expPayload, { onConflict: 'id' });
      if (error) throw error;
      syncedExp = expPayload.length;
    }

    // 4. Sync Products
    if (products.length > 0) {
      const prodPayload = products.map((p) => ({
        id: p.id,
        name: p.name,
        unit: p.unit,
        fair_price: p.fairPrice,
        market_price: p.marketPrice || null,
        stock_quantity: p.stockQuantity || 0,
        allocated_quantity: p.allocatedQuantity || 0,
        distributed_quantity: p.distributedQuantity || 0,
        is_active: p.isActive,
      }));
      const { error } = await client
        .from('products')
        .upsert(prodPayload, { onConflict: 'id' });
      if (error) throw error;
      syncedProd = prodPayload.length;
    }

    return {
      ok: true,
      message: `ফায়ারবেজ থেকে সুপাবেজে সফলভাবে ডাটা সিঙ্ক সম্পন্ন হয়েছে! (গ্রাহক: ${syncedBen}, বিতরণ: ${syncedDist}, খরচ: ${syncedExp}, পণ্য: ${syncedProd})`,
      stats: {
        beneficiaries: syncedBen,
        distributions: syncedDist,
        expenses: syncedExp,
        products: syncedProd,
      },
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'সুপাবেজে ডাটা সিঙ্ক করার সময় সমস্যা হয়েছে।',
    };
  }
};

// ==========================================================
// Supabase Storage Integration (Citizen & Nominee Photo Uploads)
// ==========================================================
export const SUPABASE_STORAGE_BUCKET = 'citizen-photos';

export async function uploadCitizenPhotoToSupabase(
  nidNumber: string,
  fileOrBase64: File | string
): Promise<{ ok: boolean; publicUrl?: string; error?: string }> {
  const client = getSupabaseClient();
  if (!client) {
    return { ok: false, error: 'সুপাবেজ ক্লায়েন্ট তৈরি করা যায়নি।' };
  }

  try {
    let fileBody: File | Blob;
    const fileName = `citizen_${nidNumber}_${Date.now()}.jpg`;
    const filePath = `beneficiaries/${fileName}`;

    if (typeof fileOrBase64 === 'string') {
      // Convert base64 / data URL to Blob
      const arr = fileOrBase64.split(',');
      const mimeMatch = arr[0].match(/:(.*?);/);
      const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
      const bstr = atob(arr[1]);
      let n = bstr.length;
      const u8arr = new Uint8Array(n);
      while (n--) {
        u8arr[n] = bstr.charCodeAt(n);
      }
      fileBody = new Blob([u8arr], { type: mime });
    } else {
      fileBody = fileOrBase64;
    }

    const { error: uploadError } = await client.storage
      .from(SUPABASE_STORAGE_BUCKET)
      .upload(filePath, fileBody, {
        upsert: true,
        contentType: 'image/jpeg',
      });

    if (uploadError) {
      // If bucket doesn't exist yet, return helpful error
      return { ok: false, error: uploadError.message };
    }

    const { data: publicUrlData } = client.storage
      .from(SUPABASE_STORAGE_BUCKET)
      .getPublicUrl(filePath);

    return {
      ok: true,
      publicUrl: publicUrlData.publicUrl,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'ছবি আপলোড করতে ব্যর্থ হয়েছে।',
    };
  }
}

