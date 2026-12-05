import React, { useEffect, useState } from 'react';
import { Download, PlusSquare, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
  variant?: 'default' | 'compact' | 'glow';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  compact = false,
  variant,
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [inlineHint, setInlineHint] = useState<string | null>(null);
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  useEffect(() => {
    if (!inlineHint) return;
    const timer = window.setTimeout(() => setInlineHint(null), 5000);
    return () => window.clearTimeout(timer);
  }, [inlineHint]);

  if (isInstalled) {
    return null;
  }

  const resolvedVariant = variant ?? (compact ? 'compact' : 'default');

  const handleClick = async () => {
    setInlineHint(null);
    const hadNativePrompt = isInstallable || Boolean(window.__deferredPWAInstallPrompt);
    if (hadNativePrompt) {
      await install();
      return;
    }

    if (isIOS) {
      setShowIOSGuide(true);
      return;
    }

    const inIframe = typeof window !== 'undefined' && window.self !== window.top;
    if (inIframe) {
      setInlineHint('সরাসরি ইনস্টল করতে সাইটটি মূল ব্রাউজার ট্যাবে খুলুন।');
      return;
    }

    setInlineHint('ব্রাউজার মেনু (⋮) থেকে "Install App" বা "Add to Home Screen" চাপুন।');
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        title={isInstallable ? 'সরাসরি অ্যাপ ইনস্টল করুন' : 'অ্যাপ ইনস্টল করুন'}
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

      {inlineHint && (
        <div
          role="status"
          className="fixed bottom-4 right-4 z-50 max-w-xs rounded-xl border border-emerald-400/50 bg-[#06163a]/95 px-4 py-2.5 text-xs font-medium text-emerald-100 shadow-xl backdrop-blur-md"
        >
          {inlineHint}
        </div>
      )}

      {showIOSGuide && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="iOS অ্যাপ ইনস্টল নির্দেশিকা"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm"
          onClick={() => setShowIOSGuide(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-emerald-400/35 bg-[#071632] p-5 text-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/20 text-emerald-300">
                  <Smartphone className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-white">হোম স্ক্রিনে অ্যাপ যুক্ত করুন</h3>
                  <p className="text-[11px] text-slate-300">iPhone / iPad (Safari ব্রাউজার)</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
                aria-label="বন্ধ করুন"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <ol className="mt-4 space-y-2.5 text-xs text-slate-200">
              <li className="flex items-center gap-2.5 rounded-xl border border-white/10 bg-white/5 px-3 py-2.5">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-500/25 text-[11px] font-bold text-emerald-300">
                  ১
                </span>
                <span className="flex-1">
                  Safari ব্রাউজারের নিচে <strong className="text-white">Share</strong> বাটনে চাপুন
                </span>
                <Share className="h-4 w-4 shrink-0 text-sky-300" />
              </li>
              <li className="flex items-center gap-2.5 rounded-xl border border-white/10 bg-white/5 px-3 py-2.5">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-500/25 text-[11px] font-bold text-emerald-300">
                  ২
                </span>
                <span className="flex-1">
                  নিচে স্ক্রল করে <strong className="text-white">Add to Home Screen</strong> নির্বাচন করুন
                </span>
                <PlusSquare className="h-4 w-4 shrink-0 text-emerald-300" />
              </li>
              <li className="flex items-center gap-2.5 rounded-xl border border-white/10 bg-white/5 px-3 py-2.5">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-500/25 text-[11px] font-bold text-emerald-300">
                  ৩
                </span>
                <span className="flex-1">
                  উপরে ডান পাশে <strong className="text-white">Add</strong> চাপলেই অ্যাপ ইনস্টল হবে
                </span>
              </li>
            </ol>

            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="mt-4 w-full min-h-[42px] rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-500 transition cursor-pointer"
            >
              বুঝেছি
            </button>
          </div>
        </div>
      )}
    </>
  );
};
