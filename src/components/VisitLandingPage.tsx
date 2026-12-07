import React, { useRef, useState } from 'react';
import {
  Home,
  Package,
  CalendarDays,
  Bell,
  HelpCircle,
  Moon,
  Sun,
  LogIn,
  UserPlus,
  ShieldCheck,
  Users,
  Scale,
  Phone,
  CheckCircle2,
  X,
  Loader2,
  AlertCircle,
  CreditCard,
} from 'lucide-react';
import { BrandMark } from './BrandMark';
import { PWAInstallButton } from './PWAInstallButton';
import { VALIDATION_RULES } from '../types';
import { normalizeBdPhone, normalizeDigits } from '../utils/helpers';
import { getSafeCanonicalUrl } from '../utils/security';
import heroDistributionImg from '../assets/images/fair_price_distribution_hero_1795921773198.jpg';

export interface CitizenAuthPayload {
  nidName: string;
  fatherName?: string;
  motherName?: string;
  nidNumber: string;
  phone: string;
  password: string;
  intent: 'signup' | 'login';
}

interface VisitLandingPageProps {
  brandName: string;
  authMode: 'signup' | 'login';
  onAuthModeChange: (mode: 'signup' | 'login') => void;
  onCitizenFormAuth: (payload: CitizenAuthPayload) => Promise<void>;
  onGoogleVerifiedFormLogin?: (payload: CitizenAuthPayload) => Promise<void>;
  onDirectGoogleLogin: () => void;
  onRedirectLogin?: () => void;
  googleLoading?: boolean;
  formLoading?: boolean;
  authError?: string | null;
  onDismissAuthError?: () => void;
}

const NAV_PREVIEWS: Record<
  string,
  { title: string; subtitle: string; points: string[] }
> = {
  products: {
    title: 'ন্যায্যমূল্যের পণ্য ও স্টক ব্যবস্থা',
    subtitle: 'চাল, ডাল, তেল ও নিত্যপণ্য সরাসরি নির্ধারিত মূল্যে',
    points: [
      'প্রতিটি পণ্যের সরকারি ও বাজারমূল্যের তুলনা',
      'ওয়ার্ডভিত্তিক লাইভ স্টক ও কোটা হিসাব',
      'স্বচ্ছ রসিদ ও ডেলিভারি নিশ্চিতকরণ',
    ],
  },
  schedule: {
    title: 'বিতরণ সময়সূচী ও কিউআর যাচাই',
    subtitle: 'আপনার ওয়ার্ড ও কেন্দ্র অনুযায়ী নির্ধারিত তারিখ',
    points: [
      'এনআইডি স্মার্ট কার্ড ও ডিজিটাল QR কোড প্রিন্ট',
      'কেন্দ্রে স্ক্যান করে দ্রুত পণ্য গ্রহণ',
      'নমিনি কর্তৃক পণ্য সংগ্রহের সুবিধা',
    ],
  },
  notif: {
    title: 'তাৎক্ষণিক নোটিফিকেশন ও সতর্কতা',
    subtitle: 'বিতরণের তারিখ ও স্ট্যাটাস সরাসরি পোর্টালে',
    points: [
      'নতুন শিডিউল প্রকাশিত হলে সাথে সাথে বার্তা',
      'পণ্য ডেলিভারি নিশ্চিত হলে তাৎক্ষণিক অ্যালার্ট',
      'অ্যাডমিন ও সাব-অ্যাডমিনের সরাসরি ঘোষণা',
    ],
  },
  help: {
    title: 'সহায়তা ও ব্যবহার নির্দেশিকা',
    subtitle: 'NID নাম, NID নম্বর ও ফোন নম্বর (পাসওয়ার্ড) দিয়ে সহজেই প্রবেশ করুন',
    points: [
      'নিবন্ধিত থাকলে NID নাম, NID নম্বর ও মোবাইল নম্বর দিয়ে সরাসরি Login করুন',
      'নতুন হলে সহজ Sign Up ফর্ম অথবা আলাদা Google বাটন ব্যবহার করুন',
      'অ্যাডমিন অনুমোদনের পর স্মার্ট কার্ড ডাউনলোড করুন',
    ],
  },
};

const canUseSameOriginRedirect =
  typeof window !== 'undefined' &&
  (window.location.hostname.endsWith('.firebaseapp.com') ||
    window.location.hostname.endsWith('.web.app'));

const isInsideIframe = (() => {
  try {
    return typeof window !== 'undefined' && window.self !== window.top;
  } catch {
    return true;
  }
})();

export const VisitLandingPage: React.FC<VisitLandingPageProps> = ({
  brandName,
  authMode,
  onAuthModeChange,
  onCitizenFormAuth,
  onGoogleVerifiedFormLogin,
  onDirectGoogleLogin,
  onRedirectLogin,
  googleLoading = false,
  formLoading = false,
  authError,
  onDismissAuthError,
}) => {
  const [activeNav, setActiveNav] = useState<'home' | 'products' | 'schedule' | 'notif' | 'help'>('home');
  const [highContrast, setHighContrast] = useState(false);

  // Simple standalone form fields (NO separate password box, NO SMS OTP):
  // Sign Up: NID Name, Father's Name, Mother's Name, NID Number, Mobile Number (used as password)
  // Login:   NID Name, NID Number, Registered Mobile Number (used as password)
  const [nidName, setNidName] = useState('');
  const [fatherName, setFatherName] = useState('');
  const [motherName, setMotherName] = useState('');
  const [nidNumber, setNidNumber] = useState('');
  const [mobileNumber, setMobileNumber] = useState('');

  const [localError, setLocalError] = useState<string | null>(null);
  const [heroFailed, setHeroFailed] = useState(false);

  const authCardRef = useRef<HTMLDivElement | null>(null);
  const nidNameInputRef = useRef<HTMLInputElement | null>(null);
  const fatherNameInputRef = useRef<HTMLInputElement | null>(null);
  const motherNameInputRef = useRef<HTMLInputElement | null>(null);
  const nidNumberInputRef = useRef<HTMLInputElement | null>(null);
  const phoneInputRef = useRef<HTMLInputElement | null>(null);

  const switchAuthMode = (targetMode: 'signup' | 'login') => {
    setLocalError(null);
    onDismissAuthError?.();
    onAuthModeChange(targetMode);
  };

  const scrollToAuthCard = (targetMode: 'signup' | 'login') => {
    switchAuthMode(targetMode);
    authCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    window.setTimeout(() => {
      nidNameInputRef.current?.focus();
    }, 250);
  };

  const buildValidatedPayload = (intent: 'signup' | 'login'): CitizenAuthPayload | null => {
    const cleanName = nidName.trim();
    const cleanNid = normalizeDigits(nidNumber).replace(/[^\d]/g, '').trim();
    const cleanPhone = normalizeBdPhone(mobileNumber.trim());

    if (cleanName.length < 2 || cleanName.length > VALIDATION_RULES.NAME_MAX) {
      setLocalError('জাতীয় পরিচয়পত্র (NID) অনুযায়ী পূর্ণ নাম পূরণ করুন (কমপক্ষে ২ অক্ষর)।');
      nidNameInputRef.current?.focus();
      return null;
    }

    if (intent === 'signup') {
      const cleanFather = fatherName.trim();
      const cleanMother = motherName.trim();

      if (cleanFather.length < 2 || cleanFather.length > VALIDATION_RULES.NAME_MAX) {
        setLocalError('পিতার পূর্ণ নাম পূরণ করা আবশ্যক (কমপক্ষে ২ অক্ষর)।');
        fatherNameInputRef.current?.focus();
        return null;
      }
      if (cleanMother.length < 2 || cleanMother.length > VALIDATION_RULES.NAME_MAX) {
        setLocalError('মাতার পূর্ণ নাম পূরণ করা আবশ্যক (কমপক্ষে ২ অক্ষর)।');
        motherNameInputRef.current?.focus();
        return null;
      }
      if (![10, 13, 17].includes(cleanNid.length) || !VALIDATION_RULES.NID_REGEX.test(cleanNid)) {
        setLocalError('সঠিক ১০, ১৩ অথবা ১৭ ডিজিটের NID নম্বর পূরণ করা আবশ্যক।');
        nidNumberInputRef.current?.focus();
        return null;
      }
      if (!VALIDATION_RULES.PHONE_REGEX.test(cleanPhone)) {
        setLocalError('সঠিক ১১ ডিজিটের মোবাইল নম্বর দিন (যেমন: 01712345678)।');
        phoneInputRef.current?.focus();
        return null;
      }

      return {
        nidName: cleanName,
        fatherName: cleanFather,
        motherName: cleanMother,
        nidNumber: cleanNid,
        phone: cleanPhone,
        password: cleanPhone,
        intent: 'signup',
      };
    }

    // Simple Login: Real NID Name + Real NID Number + Registered Mobile Number (as password)
    if (![10, 13, 17].includes(cleanNid.length) || !VALIDATION_RULES.NID_REGEX.test(cleanNid)) {
      setLocalError('সঠিক ১০, ১৩ অথবা ১৭ ডিজিটের NID নম্বর পূরণ করুন।');
      nidNumberInputRef.current?.focus();
      return null;
    }
    if (!VALIDATION_RULES.PHONE_REGEX.test(cleanPhone)) {
      setLocalError('সঠিক ১১ ডিজিটের নিবন্ধিত মোবাইল নম্বর (পাসওয়ার্ড) দিন (যেমন: 01712345678)।');
      phoneInputRef.current?.focus();
      return null;
    }

    return {
      nidName: cleanName,
      nidNumber: cleanNid,
      phone: cleanPhone,
      password: cleanPhone,
      intent: 'login',
    };
  };

  const submitFormIntent = async (intent: 'signup' | 'login') => {
    if (googleLoading || formLoading) return;
    setLocalError(null);
    onDismissAuthError?.();

    const payload = buildValidatedPayload(intent);
    if (!payload) return;

    await onCitizenFormAuth(payload);
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void submitFormIntent(authMode);
  };

  const handleHeaderAction = (targetMode: 'signup' | 'login') => {
    setLocalError(null);
    onDismissAuthError?.();
    const missingLogin = !nidName.trim() || !nidNumber.trim() || !mobileNumber.trim();
    const missingSignup = missingLogin || !fatherName.trim() || !motherName.trim();

    if ((targetMode === 'login' && missingLogin) || (targetMode === 'signup' && missingSignup)) {
      scrollToAuthCard(targetMode);
      setLocalError(
        targetMode === 'login'
          ? 'লগইন করতে NID অনুযায়ী নাম, NID নম্বর ও নিবন্ধিত মোবাইল নম্বর (পাসওয়ার্ড) পূরণ করুন।'
          : 'নিবন্ধন করতে নিচের তথ্যগুলো পূরণ করে Sign Up বাটনে ক্লিক করুন।'
      );
      return;
    }
    onAuthModeChange(targetMode);
    void submitFormIntent(targetMode);
  };

  const isBusy = googleLoading || formLoading;
  const combinedCardError = localError || authError || null;
  const showProviderEnableQuickGoogle = Boolean(
    combinedCardError && combinedCardError.includes('Email/Password')
  );
  const showAlreadyExistsQuickLogin = Boolean(
    combinedCardError && combinedCardError.includes('ইতিমধ্যে একটি অ্যাকাউন্ট তৈরি করা আছে')
  );
  const showGoogleVerifyFormLogin = Boolean(
    authMode === 'login' &&
      onGoogleVerifiedFormLogin &&
      combinedCardError &&
      (combinedCardError.includes('Google যাচাই') || combinedCardError.includes('Google-যুক্ত'))
  );

  const activePreview = activeNav !== 'home' ? NAV_PREVIEWS[activeNav] : null;

  return (
    <div
      className={`min-h-screen text-slate-100 flex flex-col justify-between selection:bg-emerald-500 selection:text-white relative overflow-x-hidden transition-colors ${
        highContrast ? 'bg-[#020617]' : 'admin-canvas-bg'
      }`}
    >
      {/* Background ambient glow effects */}
      <div className="absolute top-0 left-1/4 w-[550px] h-[350px] bg-cyan-500/15 rounded-full blur-3xl pointer-events-none" />
      <div className="absolute top-1/3 right-1/4 w-[600px] h-[400px] bg-emerald-500/15 rounded-full blur-3xl pointer-events-none" />

      {/* Top Header Bar */}
      <header className="relative z-30 border-b border-cyan-500/20 bg-[#040c24]/80 backdrop-blur-xl">
        <div className="mx-auto flex h-20 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
          {/* Logo brand */}
          <div className="flex items-center gap-3">
            <div className="h-11 w-16 rounded-xl bg-white p-1 border border-cyan-300/60 flex items-center justify-center shadow-[0_0_20px_rgba(34,211,238,0.45)] shrink-0">
              <BrandMark className="h-full w-full" variant="cart" />
            </div>
            <div>
              <span className="text-xl font-black tracking-tight text-white block">
                FairPrice
              </span>
              <span className="text-xs font-bold tracking-widest text-emerald-400 uppercase block -mt-1">
                Distribution
              </span>
            </div>
          </div>

          {/* Central Icon Navigation Bar */}
          <nav className="hidden md:flex items-center gap-2 rounded-full border border-cyan-500/30 bg-[#061435]/90 px-3 py-1.5 shadow-[0_0_25px_rgba(6,182,212,0.2)]">
            <button
              type="button"
              title="হোম"
              onClick={() => setActiveNav('home')}
              className={`flex h-10 w-10 items-center justify-center rounded-full transition-all cursor-pointer ${
                activeNav === 'home'
                  ? 'bg-blue-600 text-white shadow-[0_0_15px_#2563EB]'
                  : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
              }`}
            >
              <Home className="h-4 w-4" />
            </button>
            <button
              type="button"
              title="পণ্য তালিকা"
              onClick={() => setActiveNav(activeNav === 'products' ? 'home' : 'products')}
              className={`flex h-10 w-10 items-center justify-center rounded-full transition-all cursor-pointer ${
                activeNav === 'products'
                  ? 'bg-blue-600 text-white shadow-[0_0_15px_#2563EB]'
                  : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
              }`}
            >
              <Package className="h-4 w-4" />
            </button>
            <button
              type="button"
              title="বিতরণ সময়সূচী"
              onClick={() => setActiveNav(activeNav === 'schedule' ? 'home' : 'schedule')}
              className={`flex h-10 w-10 items-center justify-center rounded-full transition-all cursor-pointer ${
                activeNav === 'schedule'
                  ? 'bg-blue-600 text-white shadow-[0_0_15px_#2563EB]'
                  : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
              }`}
            >
              <CalendarDays className="h-4 w-4" />
            </button>
            <button
              type="button"
              title="নোটিফিকেশন"
              onClick={() => setActiveNav(activeNav === 'notif' ? 'home' : 'notif')}
              className={`flex h-10 w-10 items-center justify-center rounded-full transition-all cursor-pointer ${
                activeNav === 'notif'
                  ? 'bg-blue-600 text-white shadow-[0_0_15px_#2563EB]'
                  : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
              }`}
            >
              <Bell className="h-4 w-4" />
            </button>
            <button
              type="button"
              title="সহায়তা"
              onClick={() => setActiveNav(activeNav === 'help' ? 'home' : 'help')}
              className={`flex h-10 w-10 items-center justify-center rounded-full transition-all cursor-pointer ${
                activeNav === 'help'
                  ? 'bg-blue-600 text-white shadow-[0_0_15px_#2563EB]'
                  : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
              }`}
            >
              <HelpCircle className="h-4 w-4" />
            </button>
          </nav>

          {/* Right Action buttons */}
          <div className="flex items-center gap-2 sm:gap-3">
            <PWAInstallButton />
            <button
              type="button"
              title={highContrast ? 'ডিফল্ট অরোরা থিম' : 'ডার্ক কন্ট্রাস্ট থিম'}
              onClick={() => setHighContrast((prev) => !prev)}
              className="hidden sm:flex h-10 w-10 items-center justify-center rounded-full border border-cyan-500/30 bg-[#06163a] text-cyan-300 hover:bg-cyan-950/60 transition-colors cursor-pointer"
            >
              {highContrast ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            <button
              type="button"
              onClick={() => handleHeaderAction('login')}
              disabled={isBusy}
              className={`flex items-center gap-2 rounded-full border px-3.5 sm:px-4 py-2 text-xs font-semibold transition-all cursor-pointer ${
                authMode === 'login'
                  ? 'border-cyan-400 bg-cyan-600/30 text-white shadow-[0_0_16px_rgba(34,211,238,0.45)]'
                  : 'border-cyan-500/40 bg-[#06163a] text-cyan-200 hover:bg-cyan-900/40 shadow-[0_0_12px_rgba(6,182,212,0.25)]'
              } disabled:opacity-70`}
            >
              {isBusy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <LogIn className="h-3.5 w-3.5" />
              )}
              <span>{isBusy ? 'অপেক্ষা...' : 'Login'}</span>
            </button>

            <button
              type="button"
              onClick={() => handleHeaderAction('signup')}
              disabled={isBusy}
              className="flex items-center gap-2 rounded-full bg-gradient-to-r from-emerald-500 to-emerald-600 px-4 sm:px-5 py-2 text-xs font-bold text-white shadow-[0_0_20px_rgba(16,185,129,0.6)] hover:from-emerald-600 hover:to-emerald-700 disabled:opacity-70 transition-all cursor-pointer"
            >
              {isBusy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <UserPlus className="h-3.5 w-3.5" />
              )}
              <span>{isBusy ? 'প্রক্রিয়াকরণ...' : 'Sign Up'}</span>
            </button>
          </div>
        </div>
      </header>

      {activePreview && (
        <div className="relative z-25 mx-auto mt-4 w-full max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="rounded-2xl border border-cyan-400/40 bg-[#06163a]/95 p-4 sm:p-5 backdrop-blur-xl shadow-[0_0_30px_rgba(6,182,212,0.25)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold text-white">{activePreview.title}</h3>
                <span className="text-xs text-cyan-300">• {activePreview.subtitle}</span>
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-300">
                {activePreview.points.map((pt) => (
                  <span key={pt} className="inline-flex items-center gap-1.5">
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                    {pt}
                  </span>
                ))}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => handleHeaderAction('signup')}
                disabled={isBusy}
                className="rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-70 px-4 py-2 text-xs font-bold text-white cursor-pointer transition-colors"
              >
                {isBusy ? 'অপেক্ষা...' : 'সাইন আপ / প্রবেশ করুন'}
              </button>
              <button
                type="button"
                onClick={() => setActiveNav('home')}
                className="rounded-xl border border-slate-700 p-2 text-slate-400 hover:text-white cursor-pointer"
                aria-label="বন্ধ করুন"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Hero & Auth Section */}
      <main className="relative z-20 mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8 w-full flex-grow flex flex-col justify-center">
        <div className="grid grid-cols-1 items-center gap-8 lg:grid-cols-12">
          {/* Left Hero Content & Image Banner */}
          <div className="lg:col-span-7 space-y-6">
            <div className="space-y-3">
              <h1 className="text-4xl sm:text-5xl lg:text-[56px] font-black tracking-tight text-white leading-[1.1]">
                FairPrice Distribution <br />
                <span className="bg-gradient-to-r from-emerald-400 via-cyan-300 to-emerald-300 bg-clip-text text-transparent">
                  for a Fairer Tomorrow
                </span>
              </h1>
              <p className="text-sm sm:text-base font-medium text-slate-300 flex flex-wrap items-center gap-3">
                <span className="text-cyan-300 font-semibold">Transparent</span>
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                <span className="text-cyan-300 font-semibold">Reliable</span>
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                <span className="text-cyan-300 font-semibold">Community Focused</span>
              </p>
            </div>

            {/* Warehouse Distribution Preview Banner */}
            <div className="relative rounded-2xl border border-cyan-500/30 overflow-hidden shadow-[0_0_40px_rgba(6,182,212,0.25)] bg-[#05112e] min-h-[300px]">
              {!heroFailed ? (
                <img
                  src={heroDistributionImg}
                  alt="Fair Price Distribution Community"
                  referrerPolicy="no-referrer"
                  onError={() => setHeroFailed(true)}
                  className="h-full w-full object-cover min-h-[300px] max-h-[360px]"
                />
              ) : (
                <div className="flex h-[320px] flex-col items-center justify-center bg-gradient-to-br from-emerald-900 to-slate-900 p-8 text-center text-white">
                  <div className="rounded-2xl bg-white p-3 shadow-lg">
                    <BrandMark className="h-20 w-28" />
                  </div>
                  <p className="mt-4 text-xl font-bold">{brandName}</p>
                </div>
              )}

              {/* Bottom Feature Badges Glass Bar inside the image */}
              <div className="absolute bottom-0 inset-x-0 bg-[#030a1e]/90 backdrop-blur-md border-t border-cyan-500/30 p-3.5 grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
                <div className="flex flex-col items-center justify-center p-2 rounded-xl bg-slate-900/60 border border-slate-800">
                  <ShieldCheck className="h-5 w-5 text-emerald-400 mb-1" />
                  <span className="text-xs font-bold text-white">Trusted & Secure</span>
                </div>
                <div className="flex flex-col items-center justify-center p-2 rounded-xl bg-slate-900/60 border border-slate-800">
                  <Users className="h-5 w-5 text-cyan-400 mb-1" />
                  <span className="text-xs font-bold text-white">Community Driven</span>
                </div>
                <div className="flex flex-col items-center justify-center p-2 rounded-xl bg-slate-900/60 border border-slate-800">
                  <Scale className="h-5 w-5 text-amber-400 mb-1" />
                  <span className="text-xs font-bold text-white">Fair Pricing for Everyone</span>
                </div>
                <div className="flex flex-col items-center justify-center p-2 rounded-xl bg-slate-900/60 border border-slate-800">
                  <CheckCircle2 className="h-5 w-5 text-emerald-400 mb-1" />
                  <span className="text-xs font-bold text-white">A Better Society</span>
                </div>
              </div>
            </div>
          </div>

          {/* Right Floating Glowing Glass Auth Card */}
          <div id="auth-card" ref={authCardRef} className="lg:col-span-5">
            <div className="relative rounded-3xl border border-cyan-400/50 bg-[#06163a]/90 p-6 sm:p-7 backdrop-blur-2xl shadow-[0_0_60px_rgba(6,182,212,0.35),inset_0_1px_0_rgba(255,255,255,0.25)] space-y-4">
              {/* FLOW A: Completely Separate Direct Google Login */}
              <div className="space-y-1.5">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => {
                    setLocalError(null);
                    onDismissAuthError?.();
                    onDirectGoogleLogin();
                  }}
                  className="w-full rounded-2xl border border-cyan-400/40 bg-gradient-to-r from-blue-600 via-cyan-600 to-blue-700 p-3.5 text-sm font-bold text-white shadow-[0_0_20px_rgba(37,99,235,0.45)] hover:from-blue-700 hover:to-cyan-700 transition-all cursor-pointer flex items-center justify-center gap-3 disabled:opacity-75"
                >
                  {googleLoading ? (
                    <Loader2 className="h-5 w-5 animate-spin shrink-0" />
                  ) : (
                    <svg className="h-5 w-5 bg-white rounded-full p-0.5 shrink-0" viewBox="0 0 24 24">
                      <path
                        fill="#4285F4"
                        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
                      />
                      <path
                        fill="#34A853"
                        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.13 0-5.78-2.11-6.73-4.96H1.18v3.15C3.18 21.34 7.22 24 12 24z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M5.27 14.24c-.25-.72-.38-1.49-.38-2.24s.13-1.52.38-2.24V6.6H1.18C.43 8.1 0 9.79 0 12s.43 3.9 1.18 5.4l4.09-3.16z"
                      />
                      <path
                        fill="#EA4335"
                        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.22 0 3.18 2.66 1.18 6.6l4.09 3.15c.95-2.85 3.6-4.96 6.73-4.96z"
                      />
                    </svg>
                  )}
                  <span>
                    {googleLoading ? 'Google যাচাই হচ্ছে...' : 'Google দিয়ে লগইন করুন'}
                  </span>
                </button>
                <p className="text-[11px] text-center text-slate-400 leading-snug">
                  অ্যাডমিন / নিবন্ধিত ব্যবহারকারী সরাসরি ঢুকবেন; নতুন হলে পরের ধাপে NID তথ্য দিয়ে কনফার্ম করুন।
                </p>
              </div>

              {/* Clean Divider */}
              <div className="relative flex py-1 items-center">
                <div className="flex-grow border-t border-cyan-500/25"></div>
                <span className="flex-shrink mx-3 text-[11px] font-semibold text-cyan-200/80 tracking-wide">
                  অথবা NID ও ফোন নম্বর দিয়ে
                </span>
                <div className="flex-grow border-t border-cyan-500/25"></div>
              </div>

              {/* FLOW B: Simple Standalone Sign Up / Login Tabs (NO Google, NO SMS OTP) */}
              <div className="grid grid-cols-2 gap-1.5 rounded-2xl border border-cyan-500/30 bg-[#030b22]/90 p-1">
                <button
                  type="button"
                  onClick={() => switchAuthMode('signup')}
                  disabled={isBusy}
                  className={`rounded-xl py-2 text-xs font-bold transition-all cursor-pointer ${
                    authMode === 'signup'
                      ? 'bg-gradient-to-r from-emerald-500 to-cyan-500 text-white shadow-[0_0_16px_rgba(16,185,129,0.5)]'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Sign Up (নিবন্ধন)
                </button>
                <button
                  type="button"
                  onClick={() => switchAuthMode('login')}
                  disabled={isBusy}
                  className={`rounded-xl py-2 text-xs font-bold transition-all cursor-pointer ${
                    authMode === 'login'
                      ? 'bg-gradient-to-r from-blue-600 to-cyan-500 text-white shadow-[0_0_16px_rgba(37,99,235,0.5)]'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Login (লগইন)
                </button>
              </div>

              {/* Heading */}
              <div className="text-center space-y-1">
                <h2 className="text-lg sm:text-xl font-black text-white tracking-tight">
                  {authMode === 'signup' ? 'সহজ অ্যাকাউন্ট নিবন্ধন' : 'নিরাপদ লগইন'}
                </h2>
                <p className="text-xs text-slate-300">
                  {authMode === 'signup'
                    ? 'রিয়েল NID তথ্য ও মোবাইল নম্বর দিয়ে সরাসরি অ্যাকাউন্ট তৈরি করুন'
                    : 'NID নাম, NID নম্বর ও পাসওয়ার্ড হিসেবে মোবাইল নম্বর দিন'}
                </p>
              </div>

              {combinedCardError && (
                <div className="rounded-xl border border-rose-500/40 bg-rose-950/60 p-3.5 text-xs text-rose-200 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2">
                      <AlertCircle className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" />
                      <p className="leading-relaxed font-medium">{combinedCardError}</p>
                    </div>
                    {onDismissAuthError && !localError && (
                      <button
                        type="button"
                        onClick={onDismissAuthError}
                        className="rounded-lg p-1 text-rose-300 hover:text-white cursor-pointer shrink-0"
                        aria-label="বার্তা বন্ধ করুন"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>

                  {showAlreadyExistsQuickLogin && (
                    <button
                      type="button"
                      onClick={() => switchAuthMode('login')}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/50 bg-cyan-950/80 px-3 py-1.5 text-[11px] font-bold text-cyan-200 hover:bg-cyan-900/80 transition-colors cursor-pointer"
                    >
                      Login ট্যাবে যান →
                    </button>
                  )}

                  {showGoogleVerifyFormLogin && onGoogleVerifiedFormLogin && (
                    <button
                      type="button"
                      onClick={() => {
                        setLocalError(null);
                        onDismissAuthError?.();
                        const payload = buildValidatedPayload('login');
                        if (payload) {
                          void onGoogleVerifiedFormLogin(payload);
                        }
                      }}
                      disabled={isBusy}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-400/50 bg-emerald-950/80 px-3 py-1.5 text-[11px] font-bold text-emerald-200 hover:bg-emerald-900/80 transition-colors cursor-pointer"
                    >
                      এই তথ্য দিয়ে Google যাচাই করে Login করুন →
                    </button>
                  )}

                  {showProviderEnableQuickGoogle && (
                    <button
                      type="button"
                      onClick={() => {
                        setLocalError(null);
                        onDismissAuthError?.();
                        onDirectGoogleLogin();
                      }}
                      disabled={isBusy}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/50 bg-cyan-950/80 px-3 py-1.5 text-[11px] font-bold text-cyan-200 hover:bg-cyan-900/80 transition-colors cursor-pointer"
                    >
                      Google দিয়ে সরাসরি লগইন করুন →
                    </button>
                  )}

                  {combinedCardError.includes('পপ-আপ') && isInsideIframe && typeof window !== 'undefined' && (
                    <a
                      href={getSafeCanonicalUrl()}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/50 bg-cyan-950/80 px-3 py-1.5 text-[11px] font-bold text-cyan-200 hover:bg-cyan-900/80 transition-colors"
                    >
                      নতুন ট্যাবে অ্যাপ খুলে লগইন করুন →
                    </a>
                  )}

                  {combinedCardError.includes('পপ-আপ') && !isInsideIframe && (
                    <ol className="list-decimal list-inside space-y-1 text-[11px] text-rose-100/90 bg-rose-900/30 rounded-lg p-2.5 border border-rose-500/20">
                      <li>
                        ব্রাউজারের অ্যাড্রেস বারের ডান পাশে <strong>Pop-up blocked</strong> আইকনে ক্লিক করুন।
                      </li>
                      <li>
                        <strong>Pop-ups and redirects → Always allow</strong> সিলেক্ট করুন।
                      </li>
                      <li>
                        উপরের <strong>Google দিয়ে লগইন করুন</strong> বাটনে আবার ক্লিক করুন।
                      </li>
                    </ol>
                  )}

                  {canUseSameOriginRedirect && combinedCardError.includes('পপ-আপ') && onRedirectLogin && (
                    <button
                      type="button"
                      onClick={onRedirectLogin}
                      className="inline-flex items-center rounded-lg border border-cyan-400/40 bg-cyan-950/70 px-3 py-1.5 text-[11px] font-semibold text-cyan-200 hover:bg-cyan-900/70 transition-colors cursor-pointer"
                    >
                      পপ-আপ ছাড়া সরাসরি গুগল পেজে গিয়ে লগইন করুন →
                    </button>
                  )}
                </div>
              )}

              <form noValidate onSubmit={handleFormSubmit} className="space-y-3">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-cyan-200">
                    পূর্ণ নাম (NID কার্ড অনুযায়ী) <span className="text-rose-400">*</span>
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 flex items-center pl-3.5 pointer-events-none text-slate-400">
                      <Users className="h-4 w-4" />
                    </div>
                    <input
                      ref={nidNameInputRef}
                      type="text"
                      required
                      maxLength={VALIDATION_RULES.NAME_MAX}
                      value={nidName}
                      onChange={(e) => {
                        setNidName(e.target.value);
                        setLocalError(null);
                      }}
                      placeholder="National ID অনুযায়ী পূর্ণ নাম"
                      className="w-full rounded-2xl border border-cyan-500/30 bg-[#030b22]/90 pl-10 pr-3.5 py-2.5 text-sm text-white placeholder-slate-400 focus:border-cyan-400 focus:outline-none focus:ring-2 focus:ring-cyan-500/30"
                    />
                  </div>
                </div>

                {authMode === 'signup' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-cyan-200">
                        পিতার নাম <span className="text-rose-400">*</span>
                      </label>
                      <input
                        ref={fatherNameInputRef}
                        type="text"
                        required
                        maxLength={VALIDATION_RULES.NAME_MAX}
                        value={fatherName}
                        onChange={(e) => {
                          setFatherName(e.target.value);
                          setLocalError(null);
                        }}
                        placeholder="পিতার পূর্ণ নাম"
                        className="w-full rounded-2xl border border-cyan-500/30 bg-[#030b22]/90 px-3.5 py-2.5 text-sm text-white placeholder-slate-400 focus:border-cyan-400 focus:outline-none focus:ring-2 focus:ring-cyan-500/30"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-cyan-200">
                        মাতার নাম <span className="text-rose-400">*</span>
                      </label>
                      <input
                        ref={motherNameInputRef}
                        type="text"
                        required
                        maxLength={VALIDATION_RULES.NAME_MAX}
                        value={motherName}
                        onChange={(e) => {
                          setMotherName(e.target.value);
                          setLocalError(null);
                        }}
                        placeholder="মাতার পূর্ণ নাম"
                        className="w-full rounded-2xl border border-cyan-500/30 bg-[#030b22]/90 px-3.5 py-2.5 text-sm text-white placeholder-slate-400 focus:border-cyan-400 focus:outline-none focus:ring-2 focus:ring-cyan-500/30"
                      />
                    </div>
                  </div>
                )}

                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-cyan-200">
                    জাতীয় পরিচয়পত্র (NID) নম্বর (১০, ১৩ বা ১৭ ডিজিট){' '}
                    <span className="text-rose-400">*</span>
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 flex items-center pl-3.5 pointer-events-none text-slate-400">
                      <CreditCard className="h-4 w-4" />
                    </div>
                    <input
                      ref={nidNumberInputRef}
                      type="text"
                      inputMode="numeric"
                      required
                      maxLength={17}
                      value={nidNumber}
                      onChange={(e) => {
                        setNidNumber(normalizeDigits(e.target.value).replace(/[^\d]/g, ''));
                        setLocalError(null);
                      }}
                      placeholder="যেমন: 1995123456789"
                      className="w-full rounded-2xl border border-cyan-500/30 bg-[#030b22]/90 pl-10 pr-3.5 py-2.5 text-sm text-white placeholder-slate-400 focus:border-cyan-400 focus:outline-none focus:ring-2 focus:ring-cyan-500/30 font-mono"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-cyan-200">
                    {authMode === 'login'
                      ? 'নিবন্ধিত মোবাইল নম্বর (পাসওয়ার্ড)'
                      : 'মোবাইল নম্বর (পাসওয়ার্ড হিসেবে ব্যবহৃত হবে)'}{' '}
                    <span className="text-rose-400">*</span>
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 flex items-center pl-3.5 pointer-events-none text-slate-400">
                      <Phone className="h-4 w-4 text-cyan-300 mr-1" />
                      <span className="text-xs font-mono font-bold text-cyan-300">+88</span>
                    </div>
                    <input
                      ref={phoneInputRef}
                      type="tel"
                      inputMode="numeric"
                      required
                      maxLength={14}
                      value={mobileNumber}
                      onChange={(e) => {
                        setMobileNumber(normalizeDigits(e.target.value));
                        setLocalError(null);
                      }}
                      placeholder="01XXXXXXXXX"
                      className="w-full rounded-2xl border border-cyan-500/30 bg-[#030b22]/90 pl-19 pr-3.5 py-2.5 text-sm text-white placeholder-slate-400 focus:border-cyan-400 focus:outline-none focus:ring-2 focus:ring-cyan-500/30 font-mono"
                    />
                  </div>
                  <p className="mt-1 text-[10px] text-slate-400 leading-relaxed">
                    {authMode === 'login'
                      ? 'আলাদা পাসওয়ার্ড বা SMS OTP লাগবে না — মোবাইল নম্বরই পাসওয়ার্ড। অ্যাডমিন, সাব-অ্যাডমিন ও Google-যুক্ত অ্যাকাউন্টে নিরাপত্তার জন্য Google যাচাই হবে।'
                      : 'আলাদা পাসওয়ার্ড বা SMS OTP লাগবে না — আপনার মোবাইল নম্বরটিই পাসওয়ার্ড।'}
                  </p>
                </div>

                {/* Standalone Submit Button: literally "Sign Up" / "Login" (NO Google icon or text) */}
                <button
                  type="submit"
                  disabled={isBusy}
                  className={`w-full rounded-2xl p-3.5 text-sm font-bold text-white transition-all cursor-pointer flex items-center justify-center gap-2.5 disabled:opacity-75 ${
                    authMode === 'login'
                      ? 'bg-gradient-to-r from-blue-600 via-cyan-600 to-emerald-500 shadow-[0_0_25px_rgba(37,99,235,0.6)] hover:from-blue-700 hover:to-emerald-600'
                      : 'bg-gradient-to-r from-emerald-500 via-emerald-600 to-cyan-500 shadow-[0_0_25px_rgba(16,185,129,0.65)] hover:from-emerald-600 hover:to-cyan-600'
                  }`}
                >
                  {formLoading ? (
                    <>
                      <Loader2 className="h-5 w-5 animate-spin" />
                      <span>
                        {authMode === 'login' ? 'লগইন হচ্ছে...' : 'নিবন্ধন হচ্ছে...'}
                      </span>
                    </>
                  ) : authMode === 'login' ? (
                    <>
                      <LogIn className="h-4 w-4" />
                      <span>Login</span>
                    </>
                  ) : (
                    <>
                      <UserPlus className="h-4 w-4" />
                      <span>Sign Up</span>
                    </>
                  )}
                </button>
              </form>

              {/* Switch mode footer */}
              <div className="pt-1 text-center text-xs text-slate-300 border-t border-cyan-500/20">
                {authMode === 'signup' ? (
                  <>
                    ইতিমধ্যে অ্যাকাউন্ট আছে?{' '}
                    <button
                      type="button"
                      onClick={() => switchAuthMode('login')}
                      disabled={isBusy}
                      className="text-cyan-400 font-bold hover:underline disabled:opacity-60 cursor-pointer"
                    >
                      Login
                    </button>
                  </>
                ) : (
                  <>
                    নতুন ব্যবহারকারী?{' '}
                    <button
                      type="button"
                      onClick={() => switchAuthMode('signup')}
                      disabled={isBusy}
                      className="text-emerald-400 font-bold hover:underline disabled:opacity-60 cursor-pointer"
                    >
                      Sign Up
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      </main>

      {/* Footer copyright */}
      <footer className="relative z-20 border-t border-cyan-500/20 bg-[#03091c]/80 py-4 text-center text-xs text-slate-400">
        <div className="mx-auto max-w-7xl px-4 flex flex-col sm:flex-row items-center justify-between gap-3">
          <span>© 2026 FairPrice Distribution. All rights reserved.</span>
          <div className="flex items-center gap-4">
            <PWAInstallButton />
          </div>
        </div>
      </footer>
    </div>
  );
};
