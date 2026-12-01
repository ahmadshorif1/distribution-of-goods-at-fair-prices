import React from 'react';
import { Printer, ShieldCheck, UserRound } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import type { Beneficiary, ProgramSettings } from '../types';
import { buildQrPayload } from '../utils/helpers';
import { BrandMark } from './BrandMark';

interface DigitalIdCardProps {
  beneficiary: Beneficiary;
  settings: ProgramSettings;
  showPrintButton?: boolean;
  compact?: boolean;
}

export const DigitalIdCard: React.FC<DigitalIdCardProps> = ({
  beneficiary,
  settings,
  showPrintButton = true,
  compact = false,
}) => {
  const qrValue = buildQrPayload(
    beneficiary.nidNumber,
    beneficiary.cardNumber,
    beneficiary.qrToken
  );

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className={`${compact ? 'space-y-1.5' : 'space-y-2.5'} w-full`}>
      <div
        id="printable-id-card"
        className={`mx-auto w-full overflow-hidden rounded-xl border border-emerald-400/70 bg-white text-slate-900 shadow-[0_10px_24px_-8px_rgba(6,182,212,0.5)] ${
          compact ? 'max-w-[300px]' : 'max-w-[440px]'
        }`}
      >
        {/* Top Brand Header */}
        <div
          className={`flex items-center justify-between gap-1.5 border-b border-slate-100 bg-gradient-to-r from-white via-cyan-50 to-emerald-50 ${
            compact ? 'px-2 py-0.5' : 'px-4 py-2'
          }`}
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <div
              className={`flex items-center justify-center rounded-md bg-gradient-to-br from-slate-900 to-blue-950 p-0.5 shrink-0 ${
                compact ? 'h-4 w-4' : 'h-7 w-7'
              }`}
            >
              <BrandMark className={compact ? 'h-3 w-3' : 'h-5 w-5'} variant="cart" />
            </div>
            <div className="min-w-0">
              <p
                className={`truncate font-bold tracking-tight text-slate-900 ${
                  compact ? 'text-[9.5px] leading-tight' : 'text-sm'
                }`}
              >
                {settings.brandName}
              </p>
              {!compact && (
                <p className="truncate text-[10px] text-emerald-700 font-semibold">
                  স্মার্ট রেশন পরিচয়পত্র
                </p>
              )}
            </div>
          </div>
          <div className="inline-flex items-center gap-0.5 rounded-full bg-gradient-to-r from-emerald-600 via-teal-500 to-cyan-600 px-1.5 py-0.5 text-[8px] font-bold text-white shadow-sm shrink-0">
            <ShieldCheck className="h-2.5 w-2.5" />
            <span>Verified</span>
          </div>
        </div>

        {/* Card Body: User Portrait Photo + NID Details + QR Code */}
        <div className={compact ? 'px-2 py-1' : 'px-3.5 py-3'}>
          <div className="flex items-center justify-between gap-1.5">
            {/* Customer Portrait Photo */}
            <div
              className={`flex items-center justify-center overflow-hidden rounded-full border-2 border-cyan-500/70 bg-gradient-to-br from-sky-100 via-cyan-50 to-emerald-100 text-blue-700 shadow-sm shrink-0 ${
                compact ? 'h-9 w-9' : 'h-16 w-16'
              }`}
            >
              {beneficiary.photoUrl ? (
                <img
                  src={beneficiary.photoUrl}
                  alt={beneficiary.name}
                  className="h-full w-full object-cover"
                />
              ) : (
                <UserRound className={compact ? 'h-5 w-5 text-blue-700' : 'h-9 w-9 text-blue-700'} />
              )}
            </div>

            {/* 5-Field NID Metadata */}
            <div
              className={`flex-1 min-w-0 ${
                compact ? 'space-y-0 text-[9px] leading-tight' : 'space-y-1 text-[11px]'
              }`}
            >
              <div className="truncate">
                <span className="text-slate-500">নাম: </span>
                <span className="font-bold text-slate-900">{beneficiary.name}</span>
              </div>
              <div className="truncate">
                <span className="text-slate-500">পিতা: </span>
                <span className="font-medium text-slate-800">{beneficiary.fatherName}</span>
              </div>
              {!compact && (
                <div className="truncate">
                  <span className="text-slate-500">মাতা: </span>
                  <span className="font-medium text-slate-800">{beneficiary.motherName}</span>
                </div>
              )}
              <div className="truncate">
                <span className="text-slate-500">NID: </span>
                <span className="font-mono font-semibold text-slate-900 tabular-nums">
                  {beneficiary.nidNumber}
                </span>
              </div>
              <div className="truncate flex items-center gap-1">
                <span className="text-slate-500">ফোন: </span>
                <span className="font-mono font-semibold text-slate-900 tabular-nums">
                  {beneficiary.phone}
                </span>
                {!compact && beneficiary.phoneVerified && (
                  <span className="inline-flex items-center rounded bg-emerald-100 px-1 py-0 text-[9px] font-bold text-emerald-800">
                    OTP
                  </span>
                )}
              </div>
              {!compact && (
                <div className="truncate">
                  <span className="text-slate-500">কার্ড: </span>
                  <span className="font-mono font-semibold text-emerald-700 tabular-nums">
                    {beneficiary.cardNumber}
                  </span>
                </div>
              )}
              {!compact && (beneficiary.ward || beneficiary.center) && (
                <div className="truncate">
                  <span className="text-slate-500">কেন্দ্র: </span>
                  <span className="font-medium text-sky-800">
                    {[beneficiary.ward, beneficiary.center].filter(Boolean).join(' · ')}
                  </span>
                </div>
              )}
              {!compact && (beneficiary.nomineeName || beneficiary.nomineeNid) && (
                <div className="truncate">
                  <span className="text-slate-500">প্রতিনিধি: </span>
                  <span className="font-semibold text-indigo-800">
                    {[
                      beneficiary.nomineeName || '',
                      beneficiary.nomineeRelation ? `(${beneficiary.nomineeRelation})` : '',
                      beneficiary.nomineeNid ? `NID: ${beneficiary.nomineeNid}` : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                  </span>
                </div>
              )}
            </div>

            {/* Scannable Professional QR Code */}
            <div className="relative flex flex-col items-center justify-center rounded-lg border border-cyan-500/45 bg-white p-1 shadow-[0_2px_10px_rgba(6,182,212,0.2)] shrink-0">
              <span className="pointer-events-none absolute top-0 left-0 h-2 w-2 border-t-2 border-l-2 border-emerald-500 rounded-tl" />
              <span className="pointer-events-none absolute top-0 right-0 h-2 w-2 border-t-2 border-r-2 border-emerald-500 rounded-tr" />
              <span className="pointer-events-none absolute bottom-0 left-0 h-2 w-2 border-b-2 border-l-2 border-emerald-500 rounded-bl" />
              <span className="pointer-events-none absolute bottom-0 right-0 h-2 w-2 border-b-2 border-r-2 border-emerald-500 rounded-br" />
              <QRCodeSVG
                value={qrValue}
                size={compact ? 48 : 96}
                level="H"
                bgColor="#FFFFFF"
                fgColor="#0F172A"
              />
            </div>
          </div>
        </div>

        {/* Bottom Emerald-Cyan Gradient Strip */}
        <div
          className={`bg-gradient-to-r from-emerald-600 via-teal-500 to-cyan-500 px-2 text-center font-semibold text-white truncate ${
            compact ? 'py-0.5 text-[8.5px]' : 'py-1.5 text-[11px]'
          }`}
        >
          {settings.brandSubtitle || 'সবার জন্য সাশ্রয়ী পণ্য'}
        </div>
      </div>

      {showPrintButton && (
        <div className="flex justify-center">
          <button
            type="button"
            onClick={handlePrint}
            className="btn-3d-emerald inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl px-5 py-2 text-sm font-semibold text-white transition-transform active:translate-y-0.5 cursor-pointer"
          >
            <Printer className="h-4 w-4" />
            <span>আইডি কার্ড প্রিন্ট / PDF ডাউনলোড</span>
          </button>
        </div>
      )}
    </div>
  );
};
