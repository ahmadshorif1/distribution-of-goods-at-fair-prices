import React, { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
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

    const inIframe = typeof window !== 'undefined' && window.self !== window.top;
    if (inIframe) {
      setInlineHint('সরাসরি ইনস্টল করতে সাইটটি মূল ব্রাউজার ট্যাবে খুলুন।');
      return;
    }

    if (isIOS) {
      setInlineHint('iPhone/iPad-এ Share → "Add to Home Screen" সিলেক্ট করুন।');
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
    </>
  );
};
