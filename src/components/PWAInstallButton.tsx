import React, { useState } from 'react';
import { Download, X, Smartphone } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
  variant?: 'default' | 'compact' | 'glow';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  compact = false,
  variant,
}) => {
  const { isInstallable, isInstalled, install } = usePWAInstall();
  const [showModal, setShowModal] = useState(false);

  if (isInstalled) {
    return null;
  }

  const resolvedVariant = variant ?? (compact ? 'compact' : 'default');

  const handleClick = async () => {
    if (isInstallable) {
      await install();
    } else {
      setShowModal(true);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className={`inline-flex items-center justify-center gap-1.5 font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer ${
          resolvedVariant === 'glow'
            ? 'btn-3d-blue h-7 rounded-lg px-2.5 py-0.5 text-[11px] text-white'
            : resolvedVariant === 'compact'
            ? 'min-h-[44px] rounded-lg border border-emerald-700/20 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 hover:bg-emerald-100'
            : 'min-h-[44px] rounded-lg bg-emerald-700 px-4 py-2 text-sm text-white hover:bg-emerald-800 shadow-lg'
        }`}
      >
        <Download className="h-3.5 w-3.5 shrink-0" />
        <span>অ্যাপ ইনস্টল</span>
      </button>

      {/* Modern Non-Intrusive Install Guide Modal instead of browser alert */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm animate-fadeIn">
          <div className="w-full max-w-md rounded-3xl border border-cyan-500/30 bg-[#06163a] p-6 text-white shadow-[0_0_50px_rgba(6,182,212,0.4)] space-y-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/20 text-emerald-400 border border-emerald-500/40">
                  <Smartphone className="h-5 w-5" />
                </div>
                <h3 className="text-base font-bold text-white">মোবাইলে অ্যাপ ইনস্টল করুন</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs text-slate-300 leading-relaxed">
              <p className="text-slate-200">
                আপনার ফোনে অ্যাপটি হোম স্ক্রিনে যুক্ত করতে নিচের সহজ ধাপটি অনুসরণ করুন:
              </p>

              <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-3.5 space-y-2">
                <div className="flex items-start gap-2.5">
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-cyan-500/20 text-cyan-400 font-bold text-[10px] shrink-0 mt-0.5">
                    ১
                  </span>
                  <span>আপনার ব্রাউজারের ওপরের ডানকোণায় অথবা নিচে থাকা মেনু (<span className="text-cyan-300 font-bold">⋮ তিন বিন্দু</span> বা <span className="text-cyan-300 font-bold">Share</span>) আইকনে ক্লিক করুন।</span>
                </div>
                <div className="flex items-start gap-2.5">
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-cyan-500/20 text-cyan-400 font-bold text-[10px] shrink-0 mt-0.5">
                    ২
                  </span>
                  <span>মেনু থেকে <span className="text-emerald-400 font-bold">"Add to Home Screen"</span> অথবা <span className="text-emerald-400 font-bold">"Install App"</span> অপশনটি সিলেক্ট করুন।</span>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowModal(false)}
              className="w-full rounded-xl bg-emerald-600 hover:bg-emerald-700 py-3 text-xs font-bold text-white shadow-[0_0_15px_rgba(16,185,129,0.5)] cursor-pointer transition-all"
            >
              বুঝেছি
            </button>
          </div>
        </div>
      )}
    </>
  );
};
