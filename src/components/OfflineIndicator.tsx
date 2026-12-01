import React, { useEffect, useState } from 'react';
import { CloudUpload, WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { OFFLINE_QUEUE_EVENT, readOfflineScanQueue } from '../hooks/useOfflineScanQueue';

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  const [queuedCount, setQueuedCount] = useState<number>(() => readOfflineScanQueue().length);

  useEffect(() => {
    const syncCount = () => setQueuedCount(readOfflineScanQueue().length);
    window.addEventListener(OFFLINE_QUEUE_EVENT, syncCount);
    window.addEventListener('storage', syncCount);
    return () => {
      window.removeEventListener(OFFLINE_QUEUE_EVENT, syncCount);
      window.removeEventListener('storage', syncCount);
    };
  }, []);

  if (isOnline && queuedCount === 0) return null;

  return (
    <div className="fixed bottom-20 left-4 z-50 flex items-center gap-2 rounded-xl border border-amber-300/70 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-950 shadow-lg lg:bottom-4">
      {!isOnline ? (
        <>
          <WifiOff className="h-4 w-4 text-amber-700 shrink-0" />
          <span>
            অফলাইন মোড — সংরক্ষিত তথ্য প্রদর্শিত হচ্ছে
            {queuedCount > 0 ? ` (${queuedCount}টি স্ক্যান অপেক্ষমাণ)` : ''}
          </span>
        </>
      ) : (
        <>
          <CloudUpload className="h-4 w-4 text-cyan-700 shrink-0 animate-pulse" />
          <span>{queuedCount}টি অফলাইন স্ক্যান সিঙ্কের জন্য অপেক্ষমাণ...</span>
        </>
      )}
    </div>
  );
};
