import React from 'react';
import {
  Ban,
  CalendarClock,
  CalendarPlus,
  CheckCircle2,
  Lock,
  ShieldCheck,
  Unlock,
} from 'lucide-react';
import type { DistributionRecord, DistributionSchedule } from '../types';
import { CANCELLATION_REASON_LABELS } from '../services/inventoryLimitService';

interface CancellationHistoryPanelProps {
  schedules: DistributionSchedule[];
  distributions: DistributionRecord[];
  actorRole: 'admin' | 'sub_admin';
  releasingId?: string | null;
  onReschedule?: (schedule: DistributionSchedule) => void;
  onReleaseReservation?: (schedule: DistributionSchedule) => void;
}

export const CancellationHistoryPanel: React.FC<CancellationHistoryPanelProps> = ({
  schedules,
  distributions,
  actorRole,
  releasingId,
  onReschedule,
  onReleaseReservation,
}) => {
  const cancelledSchedules = schedules.filter((s) => s.status === 'cancelled');

  if (cancelledSchedules.length === 0) {
    return null;
  }

  const isAdmin = actorRole === 'admin';

  return (
    <div className="glass-card-3d rounded-2xl p-4 sm:p-5 border border-rose-500/30 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-rose-300 font-bold text-sm sm:text-base">
          <Ban className="w-5 h-5" />
          <span>বাতিলকৃত বিতরণের ইতিহাস ({cancelledSchedules.length}টি)</span>
        </div>
        <span className="text-[11px] text-emerald-300 inline-flex items-center gap-1 bg-emerald-500/10 border border-emerald-400/25 px-2.5 py-1 rounded-lg">
          <ShieldCheck className="w-3.5 h-3.5" />
          পূর্বের সম্পন্ন বিতরণ রেকর্ড সম্পূর্ণ সুরক্ষিত
        </span>
      </div>

      <div className="space-y-3">
        {cancelledSchedules.map((sch) => {
          const priorDistCount = distributions.filter((d) => d.scheduleId === sch.id).length;
          const hasReserved = Boolean(sch.reservedStock && sch.reservedStock.length > 0);
          const categoryLabel = sch.cancellationCategory
            ? CANCELLATION_REASON_LABELS[sch.cancellationCategory]
            : null;
          const cancelledTime = sch.cancelledAtIso
            ? (() => {
                try {
                  return new Date(sch.cancelledAtIso).toLocaleString('bn-BD', {
                    day: '2-digit',
                    month: 'short',
                    year: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  });
                } catch {
                  return sch.cancelledAtIso;
                }
              })()
            : null;

          return (
            <div
              key={sch.id}
              className="rounded-xl bg-slate-950/60 border border-rose-500/25 p-3.5 space-y-2.5"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h4 className="font-bold text-white text-sm line-through decoration-rose-400/70">
                      {sch.title}
                    </h4>
                    <span className="px-2 py-0.5 rounded-md bg-rose-500/20 text-rose-200 border border-rose-400/35 text-[10px] font-semibold">
                      বাতিল (QR ব্লকড)
                    </span>
                    {categoryLabel && (
                      <span className="px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-200 border border-amber-400/30 text-[10px]">
                        {categoryLabel}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-400">
                    মূল তারিখ: {sch.distributionDate} ({sch.dayName}) · {sch.timeRange} ·{' '}
                    {sch.ward || 'সকল ওয়ার্ড'} · {sch.location}
                  </p>
                </div>

                {isAdmin && (
                  <div className="flex flex-wrap gap-1.5">
                    {hasReserved && !sch.reservationReleased && onReleaseReservation && (
                      <button
                        type="button"
                        disabled={releasingId === sch.id}
                        onClick={() => onReleaseReservation(sch)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-teal-500/20 hover:bg-teal-500/30 border border-teal-400/40 text-teal-200 text-[11px] font-semibold"
                      >
                        <Unlock className="w-3.5 h-3.5" />
                        {releasingId === sch.id ? 'রিলিজ হচ্ছে...' : 'রিজার্ভ রিলিজ করুন'}
                      </button>
                    )}
                    {onReschedule && !sch.rescheduledDate && (
                      <button
                        type="button"
                        onClick={() => onReschedule(sch)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/40 text-cyan-200 text-[11px] font-semibold"
                      >
                        <CalendarPlus className="w-3.5 h-3.5" />
                        নতুন তারিখে রিসিডিউল
                      </button>
                    )}
                  </div>
                )}
              </div>

              {(sch.cancellationReason || sch.cancellationDetails) && (
                <div className="rounded-lg bg-rose-500/10 border border-rose-400/20 p-2.5 text-xs space-y-1">
                  {sch.cancellationReason && (
                    <div className="text-rose-200">
                      <strong className="text-rose-100">বাতিলের কারণ:</strong> {sch.cancellationReason}
                    </div>
                  )}
                  {sch.cancellationDetails && (
                    <div className="text-slate-300 text-[11px]">
                      <strong>বিস্তারিত:</strong> {sch.cancellationDetails}
                    </div>
                  )}
                  {(sch.cancelledBy || cancelledTime) && (
                    <div className="text-[10px] text-slate-400">
                      বাতিল করেছেন: {sch.cancelledBy || 'অ্যাডমিন'}
                      {cancelledTime ? ` · ${cancelledTime}` : ''}
                    </div>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/10 border border-emerald-400/25 text-emerald-200">
                  <CheckCircle2 className="w-3 h-3" />
                  {priorDistCount} জন পূর্বে পণ্য গ্রহণ করেছেন — রেকর্ড সুরক্ষিত ✓
                </span>

                {hasReserved ? (
                  <span
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border ${
                      sch.reservationReleased
                        ? 'bg-teal-500/15 border-teal-400/30 text-teal-200'
                        : 'bg-amber-500/15 border-amber-400/30 text-amber-200'
                    }`}
                  >
                    {sch.reservationReleased ? (
                      <>
                        <Unlock className="w-3 h-3" /> রিজার্ভ স্টক মুক্ত করা হয়েছে ✓
                      </>
                    ) : (
                      <>
                        <Lock className="w-3 h-3" /> রিজার্ভ স্টক এখনো মুক্ত হয়নি
                      </>
                    )}
                  </span>
                ) : (
                  <span className="px-2.5 py-1 rounded-lg bg-white/5 border border-white/10 text-slate-400">
                    আলাদা স্টক রিজার্ভ ছিল না
                  </span>
                )}

                {sch.rescheduledDate && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-cyan-500/15 border border-cyan-400/35 text-cyan-200 font-semibold">
                    <CalendarClock className="w-3.5 h-3.5" />
                    নতুন তারিখ: {sch.rescheduledDate}
                    {sch.rescheduledTimeRange ? ` · ${sch.rescheduledTimeRange}` : ''}
                    {sch.rescheduledLocation ? ` · ${sch.rescheduledLocation}` : ''}
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
