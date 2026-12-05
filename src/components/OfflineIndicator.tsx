import React, { useEffect, useState } from 'react';
import { AlertTriangle, CloudUpload, WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { OFFLINE_QUEUE_EVENT, readOfflineScanQueue } from '../hooks/useOfflineScanQueue';
import { useLanguage } from '../i18n/LanguageContext';

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  const { t } = useLanguage();
  const [counts, setCounts] = useState<{ total: number; failed: number }>(() => {
    const q = readOfflineScanQueue();
    return {
      total: q.length,
      failed: q.filter((item) => item.queueStatus === 'failed').length,
    };
  });

  useEffect(() => {
    const syncCount = () => {
      const q = readOfflineScanQueue();
      setCounts({
        total: q.length,
        failed: q.filter((item) => item.queueStatus === 'failed').length,
      });
    };
    window.addEventListener(OFFLINE_QUEUE_EVENT, syncCount);
    window.addEventListener('storage', syncCount);
    return () => {
      window.removeEventListener(OFFLINE_QUEUE_EVENT, syncCount);
      window.removeEventListener('storage', syncCount);
    };
  }, []);

  if (isOnline && counts.total === 0) return null;

  const hasOnlyFailed = isOnline && counts.failed > 0 && counts.failed === counts.total;

  return (
    <div
      className={`fixed bottom-20 left-4 z-50 flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-semibold shadow-lg backdrop-blur-md lg:bottom-4 ${
        !isOnline
          ? 'border-amber-400/60 bg-amber-950/90 text-amber-100'
          : hasOnlyFailed
            ? 'border-rose-400/60 bg-rose-950/90 text-rose-100'
            : 'border-cyan-400/60 bg-slate-900/95 text-cyan-100'
      }`}
      role="status"
      aria-live="polite"
    >
      {!isOnline ? (
        <>
          <WifiOff className="h-4 w-4 text-amber-300 shrink-0" />
          <span>
            {t('offline.banner_offline')}
            {counts.total > 0 ? ` (${counts.total}${t('offline.banner_pending_suffix')})` : ''}
          </span>
        </>
      ) : hasOnlyFailed ? (
        <>
          <AlertTriangle className="h-4 w-4 text-rose-300 shrink-0" />
          <span>
            {counts.failed}
            {t('offline.banner_failed')}
          </span>
        </>
      ) : (
        <>
          <CloudUpload className="h-4 w-4 text-cyan-300 shrink-0 animate-pulse" />
          <span>
            {counts.total}
            {t('offline.banner_syncing')}
            {counts.failed > 0 ? ` (${counts.failed}!)` : ''}
          </span>
        </>
      )}
    </div>
  );
};
