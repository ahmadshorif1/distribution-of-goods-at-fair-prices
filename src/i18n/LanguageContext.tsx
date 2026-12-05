import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { AppLanguage, NotificationType } from '../types';

export const APP_LANG_STORAGE_KEY = 'tcb_app_lang';

const DICTIONARY: Record<string, { bn: string; en: string }> = {
  // Common actions & labels
  'common.search': { bn: 'অনুসন্ধান করুন...', en: 'Search...' },
  'common.filter': { bn: 'ফিল্টার', en: 'Filter' },
  'common.all': { bn: 'সকল', en: 'All' },
  'common.save': { bn: 'সংরক্ষণ করুন', en: 'Save' },
  'common.saving': { bn: 'সংরক্ষণ হচ্ছে...', en: 'Saving...' },
  'common.cancel': { bn: 'বাতিল', en: 'Cancel' },
  'common.close': { bn: 'বন্ধ করুন', en: 'Close' },
  'common.retry': { bn: 'পুনরায় চেষ্টা', en: 'Retry' },
  'common.refresh': { bn: 'রিফ্রেশ', en: 'Refresh' },
  'common.download': { bn: 'ডাউনলোড', en: 'Download' },
  'common.export_pdf': { bn: 'PDF এক্সপোর্ট', en: 'Export PDF' },
  'common.export_xlsx': { bn: 'Excel (.xlsx)', en: 'Excel (.xlsx)' },
  'common.print': { bn: 'প্রিন্ট', en: 'Print' },
  'common.reset': { bn: 'রিসেট', en: 'Reset' },
  'common.date_from': { bn: 'শুরুর তারিখ', en: 'From Date' },
  'common.date_to': { bn: 'শেষের তারিখ', en: 'To Date' },
  'common.area': { bn: 'এলাকা / ওয়ার্ড', en: 'Area / Ward' },
  'common.status': { bn: 'অবস্থা', en: 'Status' },
  'common.total': { bn: 'মোট', en: 'Total' },
  'common.no_data': { bn: 'কোনো তথ্য পাওয়া যায়নি।', en: 'No records found.' },
  'common.online': { bn: 'অনলাইন', en: 'Online' },
  'common.offline': { bn: 'অফলাইন', en: 'Offline' },
  'common.verified': { bn: 'যাচাইকৃত', en: 'Verified' },
  'common.pending': { bn: 'অপেক্ষমাণ', en: 'Pending' },
  'common.approved': { bn: 'অনুমোদিত', en: 'Approved' },
  'common.rejected': { bn: 'বাতিলকৃত', en: 'Rejected' },
  'common.suspended': { bn: 'স্থগিত', en: 'Suspended' },
  'common.logout': { bn: 'লগআউট', en: 'Logout' },
  'common.language_bn': { bn: 'বাংলা', en: 'বাংলা' },
  'common.language_en': { bn: 'English', en: 'English' },

  // Offline Queue (Feature 05)
  'offline.banner_offline': {
    bn: 'অফলাইন মোড — সংরক্ষিত তথ্য প্রদর্শিত হচ্ছে',
    en: 'Offline Mode — Showing cached data',
  },
  'offline.banner_pending_suffix': {
    bn: 'টি অপেক্ষমাণ (সার্ভার যাচাই বাকি)',
    en: ' pending (awaiting server verification)',
  },
  'offline.banner_syncing': {
    bn: 'টি অফলাইন স্ক্যান সার্ভার যাচাই ও সিঙ্কের অপেক্ষায়...',
    en: ' offline scan(s) queued for server verification & sync...',
  },
  'offline.banner_failed': {
    bn: 'টি সিঙ্ক ব্যর্থ/স্থগিত — পুনরায় চেষ্টা প্রয়োজন',
    en: ' sync failed/held — retry required',
  },
  'offline.queue_title': {
    bn: 'অফলাইন পেন্ডিং কিউ ও সিঙ্ক ইতিহাস',
    en: 'Offline Pending Queue & Sync History',
  },
  'offline.rule_notice': {
    bn: 'সুরক্ষা নীতি: অফলাইন স্ক্যান কখনোই চূড়ান্ত/যাচাইকৃত বিতরণ বা হাজিরা নয়। অনলাইনে এসে সার্ভার যাচাই (যোগ্যতা, সময়সূচি লক/বাতিল, ডুপ্লিকেট ও স্টক) সফল হলেই কেবল বিতরণ সম্পন্ন হবে।',
    en: 'Security Rule: Offline scans are NEVER finalized attendance or verified distributions. Finalization occurs only after online server verification (eligibility, schedule lock/cancellation, duplicate check, and stock).',
  },
  'offline.sync_now': { bn: 'সার্ভারে সিঙ্ক করুন', en: 'Sync to Server' },
  'offline.retry_failed': { bn: 'ব্যর্থগুলো পুনরায় সিঙ্ক', en: 'Retry Failed' },
  'offline.syncing': { bn: 'সার্ভার যাচাই ও সিঙ্ক হচ্ছে...', en: 'Verifying & syncing...' },
  'offline.pending_badge': {
    bn: 'অপেক্ষমাণ (সার্ভার যাচাই বাকি)',
    en: 'Pending (Unverified Offline)',
  },
  'offline.history_tab': { bn: 'সিঙ্ক ইতিহাস', en: 'Sync History' },
  'offline.pending_tab': { bn: 'অপেক্ষমাণ কিউ', en: 'Pending Queue' },

  // Reports (Feature 06)
  'reports.center_title': {
    bn: 'প্রফেশনাল PDF ও Excel (.xlsx) রিপোর্ট এক্সপোর্ট সেন্টার',
    en: 'Professional PDF & Excel (.xlsx) Report Export Center',
  },
  'reports.center_subtitle': {
    bn: 'TCB লোগো, ব্র্যান্ড নাম, তারিখ সীমা, সারাংশ ও অনুমোদিত স্বাক্ষরের স্থানসহ ১৬ ধরনের অফিসিয়াল রিপোর্ট',
    en: '16 official reports with TCB logo, brand name, date range, summary KPIs & authorized signature space',
  },
  'reports.mask_nid': {
    bn: 'গোপনীয়তা: NID মাস্ক করুন (1234****89)',
    en: 'Privacy: Mask NID (1234****89)',
  },
  'reports.sub_admin_scope': {
    bn: 'এলাকাভিত্তিক অনুমতি: আপনি শুধুমাত্র আপনার নির্ধারিত ওয়ার্ডের অনুমোদিত রিপোর্ট এক্সপোর্ট করতে পারবেন।',
    en: 'Area-Scoped Access: You may export authorized reports only for your assigned ward.',
  },

  // Audit Trail (Feature 08)
  'audit.title': {
    bn: 'অ্যাডমিন অডিট ট্রেইল সিস্টেম (অপরিবর্তনীয়)',
    en: 'Admin Audit Trail System (Immutable)',
  },
  'audit.privacy_badge': {
    bn: 'পাসওয়ার্ড, টোকেন ও পূর্ণ NID স্বয়ংক্রিয়ভাবে মাস্কড',
    en: 'Passwords, tokens & full NID auto-masked',
  },

  // Backup & Recovery (Feature 09)
  'backup.title': {
    bn: 'অটোমেটিক ডাটাবেজ ব্যাকআপ ও রিকভারি সিস্টেম',
    en: 'Automatic Database Backup & Recovery System',
  },
  'backup.manual_btn': { bn: 'ম্যানুয়াল ব্যাকআপ তৈরি করুন', en: 'Create Manual Backup' },
  'backup.test_btn': { bn: 'রিকভারি টেস্ট (ড্রাই-রান)', en: 'Test Recovery (Dry-Run)' },
  'backup.pre_snapshot_note': {
    bn: 'রিস্টোর শুরু করার আগে বর্তমান ডাটাবেজের একটি নিরাপদ স্ন্যাপশট স্বয়ংক্রিয়ভাবে সংরক্ষণ ও ডাউনলোড হবে।',
    en: 'Before restoring, a safety snapshot of the current database is automatically saved and downloaded.',
  },

  // Fraud Detection (Feature 10)
  'fraud.title': {
    bn: 'ফ্রড ডিটেকশন ও সন্দেহজনক কার্যক্রম মনিটরিং',
    en: 'Fraud Detection & Suspicious Activity Monitoring',
  },
  'fraud.human_review_notice': {
    bn: 'গ্রাহক সুরক্ষা নীতি: সিস্টেম কখনোই কোনো গ্রাহককে স্বয়ংক্রিয়ভাবে অপরাধী বা স্থগিত করে না। প্রতিটি অসঙ্গতি প্রথমে অ্যালার্ট হিসেবে সংরক্ষিত হয় এবং মানবিক যাচাইয়ের (Human Review) পরই সিদ্ধান্ত নেওয়া হয়।',
    en: 'Customer Protection Policy: No customer is ever auto-flagged as guilty or auto-suspended. Every anomaly starts as an alert requiring human review before any action.',
  },
  'fraud.scan_now': { bn: 'লাইভ অসঙ্গতি স্ক্যান করুন', en: 'Run Anomaly Scan' },
  'fraud.report_btn': { bn: 'সন্দেহজনক কার্যক্রম রিপোর্ট', en: 'Report Suspicious Activity' },

  // Validation messages (Feature 07)
  'val.required': { bn: 'এই ঘরটি পূরণ করা বাধ্যতামূলক।', en: 'This field is required.' },
  'val.invalid_nid': {
    bn: 'NID নম্বর ১০ থেকে ১৭ সংখ্যার হতে হবে।',
    en: 'NID number must be 10 to 17 digits.',
  },
  'val.invalid_phone': {
    bn: 'সঠিক ১১ সংখ্যার মোবাইল নম্বর (01XXXXXXXXX) লিখুন।',
    en: 'Enter a valid 11-digit BD mobile number (01XXXXXXXXX).',
  },
  'val.invalid_email': {
    bn: 'সঠিক ইমেইল ঠিকানা লিখুন।',
    en: 'Enter a valid email address.',
  },
  'val.password_short': {
    bn: 'পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।',
    en: 'Password must be at least 6 characters.',
  },
  'val.invalid_date': {
    bn: 'সঠিক তারিখ নির্বাচন করুন।',
    en: 'Please select a valid date.',
  },
  'val.network_error': {
    bn: 'ইন্টারনেট সংযোগ বিচ্ছিন্ন। সংযোগ ফিরে এলে পুনরায় চেষ্টা করুন।',
    en: 'Network connection lost. Please retry once online.',
  },
  'val.permission_denied': {
    bn: 'এই কাজটি করার অনুমতি আপনার নেই।',
    en: 'You do not have permission to perform this action.',
  },
};

const NOTIFICATION_LABELS: Record<NotificationType, { bn: string; en: string }> = {
  distribution_announcement: { bn: 'বিতরণ সময়সূচি ঘোষণা', en: 'Distribution Schedule Announcement' },
  delivery_confirmed: { bn: 'সফল পণ্য গ্রহণ', en: 'Delivery Confirmed' },
  account_approved: { bn: 'নিবন্ধন অনুমোদন (Approved)', en: 'Registration Approved' },
  account_rejected: { bn: 'আবেদন বাতিল (Rejected)', en: 'Application Rejected' },
  price_update: { bn: 'পণ্যের মূল্য আপডেট', en: 'Product Price Update' },
  schedule_change: { bn: 'সময়সূচি পরিবর্তন', en: 'Schedule Changed' },
  schedule_time_update: { bn: 'বিতরণের সময় আপডেট', en: 'Distribution Time Updated' },
  schedule_location_update: { bn: 'বিতরণের স্থান আপডেট', en: 'Distribution Location Updated' },
  distribution_cancelled: { bn: 'বিতরণ বাতিল ঘোষণা', en: 'Distribution Cancelled' },
  distribution_rescheduled: { bn: 'নতুন তারিখ ঘোষণা (রিসিডিউল)', en: 'Distribution Rescheduled' },
  correction_requested: { bn: 'তথ্য সংশোধন অনুরোধ', en: 'Information Correction Requested' },
  account_status: { bn: 'অ্যাকাউন্ট অবস্থা আপডেট', en: 'Account Status Updated' },
  support_reply: { bn: 'অভিযোগ / সাপোর্ট উত্তর', en: 'Complaint / Support Reply' },
  complaint_assigned: { bn: 'অভিযোগ দায়িত্ব অর্পণ', en: 'Complaint Assigned' },
  low_stock_alert: { bn: 'লো-স্টক সতর্কতা', en: 'Low Stock Alert' },
  security_alert: { bn: 'নিরাপত্তা সতর্কতা', en: 'Security & Suspicious Activity Alert' },
  backup_alert: { bn: 'ডাটাবেজ ব্যাকআপ বিজ্ঞপ্তি', en: 'Database Backup Alert' },
  profile_change_status: { bn: 'প্রোফাইল পরিবর্তন আপডেট', en: 'Profile Change Update' },
};

function readInitialLanguage(): AppLanguage {
  try {
    const saved = localStorage.getItem(APP_LANG_STORAGE_KEY);
    if (saved === 'en' || saved === 'bn') return saved;
  } catch {
    // ignore storage restriction
  }
  return 'bn';
}

interface LanguageContextValue {
  lang: AppLanguage;
  setLang: (next: AppLanguage | ((prev: AppLanguage) => AppLanguage)) => void;
  toggleLang: () => void;
  t: (key: string, fallbackBn?: string, fallbackEn?: string) => string;
  bi: (bn: string, en: string) => string;
  localizeNotificationType: (type: NotificationType) => string;
  formatLocalizedDate: (value: string | Date | number | undefined | null) => string;
  formatLocalizedDateTime: (value: string | Date | number | undefined | null) => string;
  formatLocalizedNumber: (n: number) => string;
  localizeError: (err: unknown, fallbackBn?: string, fallbackEn?: string) => string;
}

const defaultCtx: LanguageContextValue = {
  lang: 'bn',
  setLang: () => {},
  toggleLang: () => {},
  t: (key, fallbackBn) => DICTIONARY[key]?.bn ?? fallbackBn ?? key,
  bi: (bn) => bn,
  localizeNotificationType: (type) => NOTIFICATION_LABELS[type]?.bn ?? type,
  formatLocalizedDate: (v) => (v ? String(v) : '—'),
  formatLocalizedDateTime: (v) => (v ? String(v) : '—'),
  formatLocalizedNumber: (n) => String(n),
  localizeError: (_err, fallbackBn) => fallbackBn || 'একটি ত্রুটি ঘটেছে।',
};

const LanguageContext = createContext<LanguageContextValue>(defaultCtx);

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLangState] = useState<AppLanguage>(() => readInitialLanguage());

  useEffect(() => {
    try {
      localStorage.setItem(APP_LANG_STORAGE_KEY, lang);
    } catch {
      // ignore storage errors
    }
    try {
      document.documentElement.lang = lang === 'en' ? 'en' : 'bn';
    } catch {
      // ignore
    }
  }, [lang]);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === APP_LANG_STORAGE_KEY && (e.newValue === 'bn' || e.newValue === 'en')) {
        setLangState(e.newValue);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const setLang = useCallback((next: AppLanguage | ((prev: AppLanguage) => AppLanguage)) => {
    setLangState((prev) => {
      const resolved = typeof next === 'function' ? next(prev) : next;
      return resolved === 'en' ? 'en' : 'bn';
    });
  }, []);

  const toggleLang = useCallback(() => {
    setLangState((prev) => (prev === 'bn' ? 'en' : 'bn'));
  }, []);

  const t = useCallback(
    (key: string, fallbackBn?: string, fallbackEn?: string) => {
      const entry = DICTIONARY[key];
      if (entry) return entry[lang];
      if (lang === 'en') return fallbackEn ?? fallbackBn ?? key;
      return fallbackBn ?? fallbackEn ?? key;
    },
    [lang]
  );

  const bi = useCallback((bn: string, en: string) => (lang === 'en' ? en : bn), [lang]);

  const localizeNotificationType = useCallback(
    (type: NotificationType) => NOTIFICATION_LABELS[type]?.[lang] ?? type,
    [lang]
  );

  const locale = lang === 'en' ? 'en-GB' : 'bn-BD';

  const formatLocalizedDate = useCallback(
    (value: string | Date | number | undefined | null): string => {
      if (!value) return '—';
      try {
        const d =
          value instanceof Date
            ? value
            : typeof value === 'number'
              ? new Date(value)
              : /^\d{4}-\d{2}-\d{2}$/.test(value)
                ? new Date(`${value}T00:00:00`)
                : new Date(value);
        if (Number.isNaN(d.getTime())) return String(value);
        return d.toLocaleDateString(locale, {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
        });
      } catch {
        return String(value);
      }
    },
    [locale]
  );

  const formatLocalizedDateTime = useCallback(
    (value: string | Date | number | undefined | null): string => {
      if (!value) return '—';
      try {
        const d = value instanceof Date ? value : new Date(value);
        if (Number.isNaN(d.getTime())) return String(value);
        return d.toLocaleString(locale, {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        });
      } catch {
        return String(value);
      }
    },
    [locale]
  );

  const formatLocalizedNumber = useCallback(
    (n: number): string => {
      if (!Number.isFinite(n)) return '0';
      try {
        return n.toLocaleString(locale);
      } catch {
        return String(n);
      }
    },
    [locale]
  );

  const localizeError = useCallback(
    (err: unknown, fallbackBn?: string, fallbackEn?: string): string => {
      const code = (err as { code?: string })?.code || '';
      if (code === 'permission-denied') return DICTIONARY['val.permission_denied'][lang];
      if (code === 'unavailable' || !navigator.onLine) return DICTIONARY['val.network_error'][lang];
      if (err instanceof Error && err.message) return err.message;
      return lang === 'en'
        ? fallbackEn || 'Something went wrong. Please try again.'
        : fallbackBn || 'একটি ত্রুটি ঘটেছে। পুনরায় চেষ্টা করুন।';
    },
    [lang]
  );

  const value = useMemo<LanguageContextValue>(
    () => ({
      lang,
      setLang,
      toggleLang,
      t,
      bi,
      localizeNotificationType,
      formatLocalizedDate,
      formatLocalizedDateTime,
      formatLocalizedNumber,
      localizeError,
    }),
    [
      lang,
      setLang,
      toggleLang,
      t,
      bi,
      localizeNotificationType,
      formatLocalizedDate,
      formatLocalizedDateTime,
      formatLocalizedNumber,
      localizeError,
    ]
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
};

export function useLanguage(): LanguageContextValue {
  return useContext(LanguageContext);
}
