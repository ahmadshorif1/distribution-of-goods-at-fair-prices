import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Beneficiary, DistributionRecord, Expense, Product } from '../types';

export const SUPABASE_PROJECT_REF = 'sopfgeicltujlislpydt';
export const SUPABASE_SQL_EDITOR_URL = `https://supabase.com/dashboard/project/${SUPABASE_PROJECT_REF}/sql/new`;
export const SUPABASE_TABLE_EDITOR_URL = `https://supabase.com/dashboard/project/${SUPABASE_PROJECT_REF}/editor`;

const DEFAULT_SUPABASE_URL = 'https://sopfgeicltujlislpydt.supabase.co';
const DEFAULT_SUPABASE_KEY = 'sb_publishable_IloCw_AAjmro6HNqFuXp4g_evCB5wbB';

export const SUPABASE_TABLES = ['beneficiaries', 'distributions', 'expenses', 'products'] as const;
export type SupabaseTableName = (typeof SUPABASE_TABLES)[number];

export interface SupabaseTableCounts {
  beneficiaries: number;
  distributions: number;
  expenses: number;
  products: number;
}

export interface SupabaseStatusResult {
  ok: boolean;
  message: string;
  tablesExist?: boolean;
  missingTables?: string[];
  counts?: SupabaseTableCounts;
  hasSecretKey?: boolean;
}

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

function dedupeByKey<T extends Record<string, unknown>>(rows: T[], key: keyof T): T[] {
  const map = new Map<string, T>();
  for (const row of rows) {
    const id = String(row[key] ?? '').trim();
    if (id) {
      map.set(id, row);
    }
  }
  return Array.from(map.values());
}

function formatSupabaseError(err: unknown): { message: string; needsSchemaRun?: boolean } {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  const rawMsg =
    typeof err === 'object' && err !== null && 'message' in err
      ? String((err as { message?: unknown }).message || '')
      : err instanceof Error
        ? err.message
        : 'সুপাবেজে ডাটা সিঙ্ক করার সময় সমস্যা হয়েছে।';

  if (code === 'PGRST205' || rawMsg.includes('schema cache')) {
    return {
      needsSchemaRun: true,
      message:
        'সুপাবেজে প্রয়োজনীয় টেবিল পাওয়া যায়নি। "SQL Schema DDL কপি" করে SQL Editor-এ পেস্ট ও Run করুন।',
    };
  }
  if (code === '42501' || rawMsg.toLowerCase().includes('row-level security')) {
    return {
      message:
        'সুপাবেজ RLS পলিসি দ্বারা ব্লক হয়েছে। SQL Schema-র POLICY অংশ Run করুন অথবা সার্ভারে SUPABASE_SECRET_KEY যুক্ত করুন।',
    };
  }
  if (code === '23503') {
    return {
      message:
        'বিতরণ রেকর্ডের একটি NID গ্রাহক তালিকায় পাওয়া যায়নি (Foreign Key ত্রুটি)। আগে গ্রাহক তালিকা সিঙ্ক করে পুনরায় চেষ্টা করুন।',
    };
  }
  return { message: code ? `${rawMsg} (${code})` : rawMsg };
}

export const testSupabaseConnection = async (idToken?: string): Promise<SupabaseStatusResult> => {
  // Prefer server-side status check first so SUPABASE_SECRET_KEY is utilized when configured
  try {
    const headers: Record<string, string> = {};
    if (idToken) {
      headers.Authorization = `Bearer ${idToken}`;
    }
    const resp = await fetch('/api/supabase/status', { method: 'GET', headers });
    const text = await resp.text();
    if (resp.ok && text) {
      const data = JSON.parse(text) as {
        ok?: boolean;
        configured?: boolean;
        tablesExist?: boolean;
        missingTables?: string[];
        counts?: SupabaseTableCounts;
        hasSecretKey?: boolean;
        message?: string;
      };
      if (typeof data.ok === 'boolean' && data.counts) {
        return {
          ok: data.ok,
          tablesExist: Boolean(data.tablesExist),
          missingTables: Array.isArray(data.missingTables) ? data.missingTables : [],
          counts: data.counts,
          hasSecretKey: Boolean(data.hasSecretKey),
          message:
            data.message ||
            (data.tablesExist
              ? 'সুপাবেজ ক্লাউড ডাটাবেস ও ৪টি টেবিল সম্পূর্ণ সক্রিয় এবং সিঙ্কের জন্য প্রস্তুত!'
              : 'সুপাবেজ সংযোগ সফল! তবে সব টেবিল তৈরি করা হয়নি।'),
        };
      }
    }
  } catch {
    // Fallback to direct browser client check
  }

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
    const counts: SupabaseTableCounts = {
      beneficiaries: 0,
      distributions: 0,
      expenses: 0,
      products: 0,
    };
    const missingTables: string[] = [];

    const results = await Promise.all(
      SUPABASE_TABLES.map(async (table) => {
        const res = await client.from(table).select('*', { count: 'exact', head: true });
        return { table, res };
      })
    );

    for (const { table, res } of results) {
      if (res.error) {
        if (res.error.code === 'PGRST205') {
          missingTables.push(table);
        } else {
          return {
            ok: false,
            tablesExist: false,
            message: `সুপাবেজ রেসপন্স ত্রুটি (${table}): ${res.error.message} (${res.error.code})`,
          };
        }
      } else {
        counts[table] = res.count ?? 0;
      }
    }

    if (missingTables.length > 0) {
      return {
        ok: true,
        tablesExist: false,
        missingTables,
        counts,
        message: `সুপাবেজ সংযোগ সক্রিয়! তবে এই টেবিলগুলো তৈরি হয়নি: ${missingTables.join(', ')}। "SQL Editor খুলুন" বাটনে গিয়ে স্কিমা Run করুন।`,
      };
    }

    const totalRows =
      counts.beneficiaries + counts.distributions + counts.expenses + counts.products;
    return {
      ok: true,
      tablesExist: true,
      missingTables: [],
      counts,
      message:
        totalRows === 0
          ? 'সুপাবেজ সংযোগ ও ৪টি টেবিলই সফলভাবে তৈরি আছে! এখন ডাটা পাঠাতে "ফায়ারবেজ ➔ সুপাবেজে ডাটা সিঙ্ক করুন" বাটনে ক্লিক করুন।'
          : `সুপাবেজ ক্লাউড ডাটাবেস সম্পূর্ণ সক্রিয়! (গ্রাহক: ${counts.beneficiaries}, বিতরণ: ${counts.distributions}, খরচ: ${counts.expenses}, পণ্য: ${counts.products})`,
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
-- নোট: নিচের কোড পেস্ট করে Run চাপলে শেষে ৪টি টেবিলের তালিকা দেখাবে।
-- (আগে Run করে থাকলে "Success. No rows returned" দেখালেও টেবিল সফলভাবে তৈরি হয়ে গেছে!)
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
  nid_number VARCHAR(20) REFERENCES beneficiaries(nid_number) ON DELETE SET NULL,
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
-- (সার্ভারে SUPABASE_SECRET_KEY যোগ করার পর চাইলে এই ওপেন পলিসিগুলো সীমিত করতে পারবেন)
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

-- [প্রোডাকশন নিরাপত্তা নির্দেশনা — ঐচ্ছিক তবে অত্যন্ত সুপারিশকৃত]
-- আপনার সার্ভার/Vercel এনভায়রনমেন্টে SUPABASE_SECRET_KEY যুক্ত করার পর নিচের ৪টি লাইন
-- আনকমেন্ট করে Run করলে ব্রাউজার থেকে সরাসরি কোনো আনঅথোরাইজড ব্যক্তি টেবিল অ্যাক্সেস করতে পারবে না
-- (শুধুমাত্র অ্যাডমিন-যাচাইকৃত সার্ভার রুট থেকেই ব্যাকআপ সিঙ্ক চলবে):
-- DROP POLICY IF EXISTS "Allow all access on beneficiaries" ON beneficiaries;
-- DROP POLICY IF EXISTS "Allow all access on distributions" ON distributions;
-- DROP POLICY IF EXISTS "Allow all access on expenses" ON expenses;
-- DROP POLICY IF EXISTS "Allow all access on products" ON products;

-- 6. Verification Query (টেবিলগুলো তৈরি হয়েছে কিনা সরাসরি নিচে ফলাফল দেখাবে)
SELECT table_name AS "টেবিলের_নাম", 'সফলভাবে তৈরি (Ready)' AS "অবস্থা"
FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_name IN ('beneficiaries', 'distributions', 'expenses', 'products')
ORDER BY table_name;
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
  stats?: SupabaseTableCounts;
  needsSchemaRun?: boolean;
}> => {
  // Strip bulky fields (like base64 photoUrl & Firestore Timestamps) before sending over the network
  const compactBeneficiaries = beneficiaries
    .map((b) => ({
      nidNumber: String(b.nidNumber || '').trim().slice(0, 20),
      cardNumber: String(b.cardNumber || '').trim().slice(0, 32),
      name: String(b.name || '').trim().slice(0, 100),
      fatherName: b.fatherName ? String(b.fatherName).trim().slice(0, 100) : null,
      motherName: b.motherName ? String(b.motherName).trim().slice(0, 100) : null,
      phone: String(b.phone || '').trim().slice(0, 15),
      ward: String(b.ward || '').trim().slice(0, 80),
      center: String(b.center || '').trim().slice(0, 120),
      nomineeName: b.nomineeName ? String(b.nomineeName).trim().slice(0, 100) : null,
      nomineeNid: b.nomineeNid ? String(b.nomineeNid).trim().slice(0, 20) : null,
      status: String(b.status || 'approved').trim().slice(0, 20),
    }))
    .filter((b) => b.nidNumber.length > 0);

  const compactDistributions = distributions
    .map((d) => ({
      id: String(d.id || '').trim().slice(0, 150),
      scheduleId: String(d.scheduleId || '').trim().slice(0, 128),
      scheduleTitle: String(d.scheduleTitle || '').trim().slice(0, 120),
      distributionDate: String(d.distributionDate || new Date().toISOString().split('T')[0]).slice(0, 10),
      nidNumber: String(d.nidNumber || '').trim().slice(0, 20),
      beneficiaryName: String(d.beneficiaryName || '').trim().slice(0, 100),
      cardNumber: String(d.cardNumber || '').trim().slice(0, 32),
      totalPrice: Number.isFinite(Number(d.totalPrice)) ? Number(d.totalPrice) : 0,
      collectedBy: String(d.collectedBy || 'beneficiary').trim().slice(0, 20),
      collectorName: String(d.collectorName || '').trim().slice(0, 100),
      confirmedByEmail: String(d.confirmedByEmail || '').trim().slice(0, 160),
    }))
    .filter((d) => d.id.length > 0);

  const compactExpenses = expenses
    .map((e) => ({
      id: String(e.id || '').trim().slice(0, 128),
      title: String(e.title || '').trim().slice(0, 120),
      amount: Number.isFinite(Number(e.amount)) ? Number(e.amount) : 0,
      category: String(e.category || 'procurement').trim().slice(0, 30),
      expenseDate: String(e.expenseDate || new Date().toISOString().split('T')[0]).slice(0, 10),
      note: String(e.note || '').slice(0, 1000),
      createdBy: String(e.createdBy || '').trim().slice(0, 160),
    }))
    .filter((e) => e.id.length > 0);

  const compactProducts = products
    .map((p) => ({
      id: String(p.id || '').trim().slice(0, 128),
      name: String(p.name || '').trim().slice(0, 100),
      unit: String(p.unit || 'কেজি').trim().slice(0, 40),
      fairPrice: Number.isFinite(Number(p.fairPrice)) ? Number(p.fairPrice) : 0,
      marketPrice: p.marketPrice && Number.isFinite(Number(p.marketPrice)) ? Number(p.marketPrice) : null,
      stockQuantity: Number.isFinite(Number(p.stockQuantity)) ? Number(p.stockQuantity) : 0,
      allocatedQuantity: Number.isFinite(Number(p.allocatedQuantity)) ? Number(p.allocatedQuantity) : 0,
      distributedQuantity: Number.isFinite(Number(p.distributedQuantity)) ? Number(p.distributedQuantity) : 0,
      isActive: Boolean(p.isActive),
    }))
    .filter((p) => p.id.length > 0);

  if (
    compactBeneficiaries.length === 0 &&
    compactDistributions.length === 0 &&
    compactExpenses.length === 0 &&
    compactProducts.length === 0
  ) {
    const check = await testSupabaseConnection(idToken);
    if (!check.tablesExist) {
      return {
        ok: false,
        needsSchemaRun: true,
        message: check.message,
      };
    }
    return {
      ok: true,
      stats: { beneficiaries: 0, distributions: 0, expenses: 0, products: 0 },
      message:
        'সুপাবেজ টেবিলগুলো সম্পূর্ণ প্রস্তুত আছে! বর্তমানে ফায়ারবেজে সিঙ্ক করার মতো কোনো নতুন গ্রাহক, পণ্য, খরচ বা বিতরণ তথ্য নেই।',
    };
  }

  // If idToken is provided, try server-side backend sync first (uses SUPABASE_SECRET_KEY when set)
  if (idToken) {
    try {
      const resp = await fetch('/api/supabase/sync', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          beneficiaries: compactBeneficiaries,
          distributions: compactDistributions,
          expenses: compactExpenses,
          products: compactProducts,
        }),
      });
      const text = await resp.text();
      const data = text
        ? (JSON.parse(text) as {
            ok?: boolean;
            message?: string;
            error?: string;
            stats?: SupabaseTableCounts;
            needsSchemaRun?: boolean;
          })
        : null;
      if (resp.ok && data?.ok) {
        return {
          ok: true,
          message: data.message || 'ফায়ারবেজ থেকে সুপাবেজে সফলভাবে ডাটা সিঙ্ক সম্পন্ন হয়েছে!',
          stats: data.stats,
        };
      } else if (data?.needsSchemaRun) {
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

    const validNids = new Set<string>();

    // 1. Sync Beneficiaries
    if (compactBeneficiaries.length > 0) {
      const benPayload = dedupeByKey(
        compactBeneficiaries.map((b) => ({
          nid_number: b.nidNumber,
          card_number: b.cardNumber,
          name: b.name,
          father_name: b.fatherName,
          mother_name: b.motherName,
          phone: b.phone,
          ward: b.ward,
          center: b.center,
          nominee_name: b.nomineeName,
          nominee_nid: b.nomineeNid,
          status: b.status,
        })),
        'nid_number'
      );
      benPayload.forEach((b) => validNids.add(b.nid_number));
      const { error } = await client
        .from('beneficiaries')
        .upsert(benPayload, { onConflict: 'nid_number' });
      if (error) {
        const formatted = formatSupabaseError(error);
        return { ok: false, ...formatted };
      }
      syncedBen = benPayload.length;
    }

    // 2. Sync Distributions
    if (compactDistributions.length > 0) {
      const distPayload = dedupeByKey(
        compactDistributions.map((d) => ({
          id: d.id,
          schedule_id: d.scheduleId,
          schedule_title: d.scheduleTitle,
          distribution_date: d.distributionDate,
          nid_number: d.nidNumber || null,
          beneficiary_name: d.beneficiaryName,
          card_number: d.cardNumber,
          total_price: d.totalPrice,
          collected_by: d.collectedBy,
          collector_name: d.collectorName,
          confirmed_by_email: d.confirmedByEmail,
        })),
        'id'
      );
      const { error } = await client
        .from('distributions')
        .upsert(distPayload, { onConflict: 'id' });
      if (error) {
        if (error.code === '23503') {
          // Retry linking only NIDs present in beneficiaries so deleted-beneficiary records still back up
          const safeDistPayload = distPayload.map((row) => ({
            ...row,
            nid_number: row.nid_number && validNids.has(row.nid_number) ? row.nid_number : null,
          }));
          const retry = await client
            .from('distributions')
            .upsert(safeDistPayload, { onConflict: 'id' });
          if (retry.error) {
            return { ok: false, ...formatSupabaseError(retry.error) };
          }
        } else {
          return { ok: false, ...formatSupabaseError(error) };
        }
      }
      syncedDist = distPayload.length;
    }

    // 3. Sync Expenses
    if (compactExpenses.length > 0) {
      const expPayload = dedupeByKey(
        compactExpenses.map((e) => ({
          id: e.id,
          title: e.title,
          amount: e.amount,
          category: e.category,
          expense_date: e.expenseDate,
          note: e.note,
          created_by: e.createdBy,
        })),
        'id'
      );
      const { error } = await client
        .from('expenses')
        .upsert(expPayload, { onConflict: 'id' });
      if (error) {
        return { ok: false, ...formatSupabaseError(error) };
      }
      syncedExp = expPayload.length;
    }

    // 4. Sync Products
    if (compactProducts.length > 0) {
      const prodPayload = dedupeByKey(
        compactProducts.map((p) => ({
          id: p.id,
          name: p.name,
          unit: p.unit,
          fair_price: p.fairPrice,
          market_price: p.marketPrice,
          stock_quantity: p.stockQuantity,
          allocated_quantity: p.allocatedQuantity,
          distributed_quantity: p.distributedQuantity,
          is_active: p.isActive,
        })),
        'id'
      );
      const { error } = await client
        .from('products')
        .upsert(prodPayload, { onConflict: 'id' });
      if (error) {
        return { ok: false, ...formatSupabaseError(error) };
      }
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
      ...formatSupabaseError(err),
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
    const safeNid = String(nidNumber || '').replace(/[^0-9]/g, '').slice(0, 20) || 'unknown';
    const fileName = `citizen_${safeNid}_${Date.now()}.jpg`;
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
