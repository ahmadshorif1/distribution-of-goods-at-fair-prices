import React, { useState } from 'react';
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
  Lock,
  Eye,
  EyeOff,
  CheckCircle2,
  X,
} from 'lucide-react';
import { BrandMark } from './BrandMark';
import { PWAInstallButton } from './PWAInstallButton';
import heroDistributionImg from '../assets/images/fair_price_distribution_hero_1795921773198.jpg';

interface VisitLandingPageProps {
  brandName: string;
  onLogin: () => void;
  onRedirectLogin?: () => void;
  authError?: string | null;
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
    title: 'তাৎক্ষণিক নোটিফিকেশন ও SMS সতর্কতা',
    subtitle: 'বিতরণের তারিখ ও স্ট্যাটাস সরাসরি ফোনে',
    points: [
      'নতুন শিডিউল প্রকাশিত হলে সাথে সাথে বার্তা',
      'পণ্য ডেলিভারি নিশ্চিত হলে তাৎক্ষণিক অ্যালার্ট',
      'অ্যাডমিন ও সাব-অ্যাডমিনের সরাসরি ঘোষণা',
    ],
  },
  help: {
    title: 'সহায়তা ও ব্যবহার নির্দেশিকা',
    subtitle: 'সিস্টেমে প্রবেশ করতে গুগল অ্যাকাউন্ট ব্যবহার করুন',
    points: [
      'নাগরিক হিসেবে নিবন্ধন করতে "Sign Up with Google" চাপুন',
      'ফোন নম্বর OTP যাচাই ও এনআইডি তথ্য পূরণ করুন',
      'অ্যাডমিন অনুমোদনের পর স্মার্ট কার্ড ডাউনলোড করুন',
    ],
  },
};

export const VisitLandingPage: React.FC<VisitLandingPageProps> = ({
  brandName,
  onLogin,
  onRedirectLogin,
  authError,
}) => {
  const [activeNav, setActiveNav] = useState<'home' | 'products' | 'schedule' | 'notif' | 'help'>('home');
  const [highContrast, setHighContrast] = useState(false);
  const [fullName, setFullName] = useState('');
  const [mobileNumber, setMobileNumber] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [heroFailed, setHeroFailed] = useState(false);

  const handleSignupSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onLogin();
  };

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

      {/* Top Header Bar matching user mockup */}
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
              onClick={onLogin}
              className="flex items-center gap-2 rounded-full border border-cyan-500/40 bg-[#06163a] px-3.5 sm:px-4 py-2 text-xs font-semibold text-cyan-200 hover:bg-cyan-900/40 transition-all cursor-pointer shadow-[0_0_12px_rgba(6,182,212,0.25)]"
            >
              <LogIn className="h-3.5 w-3.5" />
              <span>Login</span>
            </button>

            <button
              type="button"
              onClick={onLogin}
              className="flex items-center gap-2 rounded-full bg-gradient-to-r from-emerald-500 to-emerald-600 px-4 sm:px-5 py-2 text-xs font-bold text-white shadow-[0_0_20px_rgba(16,185,129,0.6)] hover:from-emerald-600 hover:to-emerald-700 transition-all cursor-pointer"
            >
              <UserPlus className="h-3.5 w-3.5" />
              <span>Sign Up</span>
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
                onClick={onLogin}
                className="rounded-xl bg-emerald-600 hover:bg-emerald-700 px-4 py-2 text-xs font-bold text-white cursor-pointer transition-colors"
              >
                গুগল দিয়ে প্রবেশ করুন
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

      {/* Main Hero & Community Join Section */}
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

          {/* Right Floating Glowing Glass Join Our Community Card */}
          <div className="lg:col-span-5">
            <div className="relative rounded-3xl border border-cyan-400/50 bg-[#06163a]/90 p-6 sm:p-8 backdrop-blur-2xl shadow-[0_0_60px_rgba(6,182,212,0.35),inset_0_1px_0_rgba(255,255,255,0.25)] space-y-6">
              {/* Header inside card */}
              <div className="text-center space-y-2">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-tr from-blue-600 to-cyan-400 shadow-[0_0_25px_rgba(37,99,235,0.7)]">
                  <Users className="h-7 w-7 text-white" />
                </div>
                <h2 className="text-xl sm:text-2xl font-black text-white tracking-tight">
                  Join Our Community
                </h2>
                <p className="text-xs text-slate-300">
                  Create your account to get started
                </p>
              </div>

              {authError && (
                <div className="rounded-xl border border-rose-500/40 bg-rose-950/50 p-3 text-xs text-rose-200 space-y-2">
                  <p>{authError}</p>
                  {authError.includes('পপ-আপ') && onRedirectLogin && (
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

              {/* Form matching user mockup */}
              <form onSubmit={handleSignupSubmit} className="space-y-4">
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 flex items-center pl-4 pointer-events-none text-slate-400">
                    <Users className="h-4 w-4" />
                  </div>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Full Name"
                    className="w-full rounded-2xl border border-cyan-500/30 bg-[#030b22]/90 pl-11 pr-4 py-3.5 text-sm text-white placeholder-slate-400 focus:border-cyan-400 focus:outline-none focus:ring-2 focus:ring-cyan-500/30"
                  />
                </div>

                <div className="relative">
                  <div className="absolute inset-y-0 left-0 flex items-center pl-4 pointer-events-none text-slate-400">
                    <span className="text-xs font-mono font-bold text-cyan-300">+88</span>
                  </div>
                  <input
                    type="tel"
                    required
                    value={mobileNumber}
                    onChange={(e) => setMobileNumber(e.target.value)}
                    placeholder="Mobile Number"
                    className="w-full rounded-2xl border border-cyan-500/30 bg-[#030b22]/90 pl-14 pr-4 py-3.5 text-sm text-white placeholder-slate-400 focus:border-cyan-400 focus:outline-none focus:ring-2 focus:ring-cyan-500/30 font-mono"
                  />
                </div>

                <div className="relative">
                  <div className="absolute inset-y-0 left-0 flex items-center pl-4 pointer-events-none text-slate-400">
                    <Lock className="h-4 w-4" />
                  </div>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Password"
                    className="w-full rounded-2xl border border-cyan-500/30 bg-[#030b22]/90 pl-11 pr-11 py-3.5 text-sm text-white placeholder-slate-400 focus:border-cyan-400 focus:outline-none focus:ring-2 focus:ring-cyan-500/30 font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute inset-y-0 right-0 flex items-center pr-4 text-slate-400 hover:text-white cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>

                {/* Google Sign up prominent glowing button */}
                <button
                  type="button"
                  onClick={onLogin}
                  className="w-full rounded-2xl bg-gradient-to-r from-emerald-500 via-emerald-600 to-cyan-500 p-4 text-sm font-bold text-white shadow-[0_0_25px_rgba(16,185,129,0.7)] hover:from-emerald-600 hover:to-cyan-600 transition-all cursor-pointer flex items-center justify-center gap-3"
                >
                  <svg className="h-5 w-5 bg-white rounded-full p-0.5" viewBox="0 0 24 24">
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
                  <span>Sign Up with Google</span>
                </button>
              </form>

              {/* Or divider */}
              <div className="relative flex py-1 items-center">
                <div className="flex-grow border-t border-cyan-500/25"></div>
                <span className="flex-shrink mx-4 text-xs font-semibold text-slate-400 uppercase tracking-widest">
                  Or
                </span>
                <div className="flex-grow border-t border-cyan-500/25"></div>
              </div>

              {/* Login link footer */}
              <div className="text-center text-xs text-slate-300">
                Already have an account?{' '}
                <button
                  type="button"
                  onClick={onLogin}
                  className="text-cyan-400 font-bold hover:underline cursor-pointer"
                >
                  Login
                </button>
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
