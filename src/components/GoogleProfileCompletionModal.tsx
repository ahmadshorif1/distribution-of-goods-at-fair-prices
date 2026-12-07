import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  CreditCard,
  Loader2,
  LogOut,
  Mail,
  Phone,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { BrandMark } from './BrandMark';
import { VALIDATION_RULES } from '../types';
import { normalizeBdPhone, normalizeDigits } from '../utils/helpers';

export interface GoogleProfileCompletionPayload {
  nidName: string;
  fatherName: string;
  motherName: string;
  nidNumber: string;
  phone: string;
  password: string;
}

interface GoogleProfileCompletionModalProps {
  brandName: string;
  verifiedEmail: string;
  defaultName?: string;
  submitting?: boolean;
  externalError?: string | null;
  onComplete: (payload: GoogleProfileCompletionPayload) => Promise<void>;
  onCancelLogout: () => void;
}

export const GoogleProfileCompletionModal: React.FC<GoogleProfileCompletionModalProps> = ({
  brandName,
  verifiedEmail,
  defaultName = '',
  submitting = false,
  externalError = null,
  onComplete,
  onCancelLogout,
}) => {
  const [nidName, setNidName] = useState(defaultName);
  const [fatherName, setFatherName] = useState('');
  const [motherName, setMotherName] = useState('');
  const [nidNumber, setNidNumber] = useState('');
  const [mobileNumber, setMobileNumber] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);

    const cleanName = nidName.trim();
    const cleanFather = fatherName.trim();
    const cleanMother = motherName.trim();
    const cleanNid = normalizeDigits(nidNumber).replace(/[^\d]/g, '').trim();
    const cleanPhone = normalizeBdPhone(mobileNumber.trim());

    if (cleanName.length < 2 || cleanName.length > VALIDATION_RULES.NAME_MAX) {
      setLocalError('জাতীয় পরিচয়পত্র (NID) অনুযায়ী পূর্ণ নাম পূরণ করুন (কমপক্ষে ২ অক্ষর)।');
      return;
    }
    if (cleanFather.length < 2 || cleanFather.length > VALIDATION_RULES.NAME_MAX) {
      setLocalError('পিতার পূর্ণ নাম পূরণ করা আবশ্যক (কমপক্ষে ২ অক্ষর)।');
      return;
    }
    if (cleanMother.length < 2 || cleanMother.length > VALIDATION_RULES.NAME_MAX) {
      setLocalError('মাতার পূর্ণ নাম পূরণ করা আবশ্যক (কমপক্ষে ২ অক্ষর)।');
      return;
    }
    if (![10, 13, 17].includes(cleanNid.length) || !VALIDATION_RULES.NID_REGEX.test(cleanNid)) {
      setLocalError('সঠিক ১০, ১৩ অথবা ১৭ সংখ্যার জাতীয় পরিচয়পত্র (NID) নম্বর দিন।');
      return;
    }
    if (!VALIDATION_RULES.PHONE_REGEX.test(cleanPhone)) {
      setLocalError('সঠিক ১১ ডিজিটের বাংলাদেশি মোবাইল নম্বর দিন (যেমন: 01712345678)।');
      return;
    }

    await onComplete({
      nidName: cleanName,
      fatherName: cleanFather,
      motherName: cleanMother,
      nidNumber: cleanNid,
      phone: cleanPhone,
      password: cleanPhone,
    });
  };

  const displayError = localError || externalError || null;

  return (
    <div className="min-h-screen admin-canvas-bg text-slate-100 flex flex-col justify-center items-center px-4 py-8 relative overflow-x-hidden">
      <div className="absolute top-0 left-1/4 w-[500px] h-[320px] bg-cyan-500/15 rounded-full blur-3xl pointer-events-none" />
      <div className="absolute bottom-0 right-1/4 w-[520px] h-[360px] bg-emerald-500/15 rounded-full blur-3xl pointer-events-none" />

      <div className="relative z-10 w-full max-w-lg rounded-3xl border border-cyan-400/50 bg-[#06163a]/95 p-6 sm:p-8 backdrop-blur-2xl shadow-[0_0_60px_rgba(6,182,212,0.35)] space-y-5">
        {/* Top bar */}
        <div className="flex items-center justify-between gap-3 border-b border-cyan-500/25 pb-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-10 w-14 rounded-xl bg-white p-1 border border-cyan-300/60 flex items-center justify-center shrink-0">
              <BrandMark className="h-full w-full" variant="cart" />
            </div>
            <div className="min-w-0">
              <h1 className="text-sm sm:text-base font-black text-white leading-snug">
                অ্যাকাউন্ট তথ্য সম্পন্ন করুন
              </h1>
              <p className="text-[11px] text-cyan-200/80 truncate">
                {brandName} · নতুন Google নিবন্ধন
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancelLogout}
            disabled={submitting}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900/80 px-3 py-2 text-xs font-semibold text-slate-300 hover:text-white hover:border-rose-400/50 transition-colors cursor-pointer shrink-0 disabled:opacity-60"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>অন্য অ্যাকাউন্ট</span>
          </button>
        </div>

        {/* Verified Google email indicator */}
        <div className="flex items-center justify-between gap-2 rounded-2xl border border-emerald-500/35 bg-emerald-950/40 px-4 py-2.5 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <Mail className="h-4 w-4 text-emerald-400 shrink-0" />
            <span className="text-slate-300 shrink-0">Google ইমেইল:</span>
            <span className="font-semibold text-white truncate">{verifiedEmail}</span>
          </div>
          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-300 shrink-0">
            <CheckCircle2 className="h-3.5 w-3.5" />
            যাচাইকৃত
          </span>
        </div>

        <p className="text-xs text-slate-300 leading-relaxed">
          আপনার Google লগইন সফল হয়েছে। অ্যাকাউন্ট তৈরি সম্পন্ন করতে নিচের NID তথ্য ও মোবাইল নম্বর দিয়ে কনফার্ম করুন—কোনো SMS OTP লাগবে না।
        </p>

        {displayError && (
          <div className="rounded-xl border border-rose-500/45 bg-rose-950/60 p-3.5 text-xs text-rose-200 flex items-start gap-2">
            <AlertCircle className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" />
            <p className="leading-relaxed font-medium">{displayError}</p>
          </div>
        )}

        <form noValidate onSubmit={handleSubmit} className="space-y-3.5">
          <div>
            <label className="mb-1 block text-[11px] font-semibold text-cyan-200">
              পূর্ণ নাম (NID কার্ড অনুযায়ী) <span className="text-rose-400">*</span>
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 flex items-center pl-3.5 pointer-events-none text-slate-400">
                <Users className="h-4 w-4" />
              </div>
              <input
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

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-cyan-200">
                পিতার নাম <span className="text-rose-400">*</span>
              </label>
              <input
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

          <div>
            <label className="mb-1 block text-[11px] font-semibold text-cyan-200">
              জাতীয় পরিচয়পত্র (NID) নম্বর (১০, ১৩ বা ১৭ ডিজিট) <span className="text-rose-400">*</span>
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 flex items-center pl-3.5 pointer-events-none text-slate-400">
                <CreditCard className="h-4 w-4" />
              </div>
              <input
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
              মোবাইল নম্বর (পাসওয়ার্ড হিসেবে সংরক্ষিত হবে) <span className="text-rose-400">*</span>
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 flex items-center pl-3.5 pointer-events-none text-slate-400">
                <Phone className="h-4 w-4 text-cyan-300 mr-1" />
                <span className="text-xs font-mono font-bold text-cyan-300">+88</span>
              </div>
              <input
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
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-2xl bg-gradient-to-r from-emerald-500 via-emerald-600 to-cyan-500 p-3.5 text-sm font-bold text-white shadow-[0_0_25px_rgba(16,185,129,0.5)] hover:from-emerald-600 hover:to-cyan-600 disabled:opacity-60 transition-all cursor-pointer flex items-center justify-center gap-2"
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>অ্যাকাউন্ট সংরক্ষণ হচ্ছে...</span>
              </>
            ) : (
              <>
                <ShieldCheck className="h-4 w-4" />
                <span>কনফার্ম করে অ্যাকাউন্ট তৈরি করুন</span>
              </>
            )}
          </button>
        </form>
      </div>
    </div>
  );
};
