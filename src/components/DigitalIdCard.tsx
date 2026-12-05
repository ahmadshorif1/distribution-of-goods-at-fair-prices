import React, { useRef, useState } from 'react';
import { Download, Printer, ShieldCheck, UserRound } from 'lucide-react';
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

function loadImageSafe(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export const DigitalIdCard: React.FC<DigitalIdCardProps> = ({
  beneficiary,
  settings,
  showPrintButton = true,
  compact = false,
}) => {
  const qrWrapRef = useRef<HTMLDivElement | null>(null);
  const [downloading, setDownloading] = useState(false);

  // Encodes ONLY the opaque, revocable unique token — ZERO NID or PII inside QR code
  const qrValue = buildQrPayload(beneficiary.qrToken);

  const handlePrint = () => {
    window.print();
  };

  const handleDownloadPng = async () => {
    if (downloading) return;
    setDownloading(true);
    try {
      const width = 920;
      const height = 560;
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      // White card background with rounded border
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, height);

      // Top header gradient
      const headerGrad = ctx.createLinearGradient(0, 0, width, 0);
      headerGrad.addColorStop(0, '#FFFFFF');
      headerGrad.addColorStop(0.5, '#ECFEFF');
      headerGrad.addColorStop(1, '#ECFDF5');
      ctx.fillStyle = headerGrad;
      ctx.fillRect(0, 0, width, 112);

      ctx.strokeStyle = '#E2E8F0';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, 112);
      ctx.lineTo(width, 112);
      ctx.stroke();

      // Official icon badge in header
      const logoImg = await loadImageSafe('/pwa-192x192.png');
      ctx.fillStyle = '#FFFFFF';
      ctx.strokeStyle = '#A7F3D0';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(28, 22, 68, 68, 12);
      ctx.fill();
      ctx.stroke();
      if (logoImg) {
        ctx.drawImage(logoImg, 34, 28, 56, 56);
      }

      // Brand title
      ctx.fillStyle = '#0F172A';
      ctx.font = 'bold 28px "Hind Siliguri", "Plus Jakarta Sans", sans-serif';
      ctx.fillText(settings.brandName || 'TCB স্মার্ট রেশন', 112, 56, 560);
      ctx.fillStyle = '#047857';
      ctx.font = '600 18px "Hind Siliguri", "Plus Jakarta Sans", sans-serif';
      ctx.fillText('স্মার্ট রেশন ডিজিটাল পরিচয়পত্র (Smart ID)', 112, 84, 560);

      // Verified status pill
      const badgeGrad = ctx.createLinearGradient(710, 34, 888, 78);
      badgeGrad.addColorStop(0, '#059669');
      badgeGrad.addColorStop(1, '#0891B2');
      ctx.fillStyle = badgeGrad;
      ctx.beginPath();
      ctx.roundRect(720, 34, 168, 44, 22);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 18px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('✓ VERIFIED', 804, 62);
      ctx.textAlign = 'left';

      // Customer circular portrait
      const avatarX = 112;
      const avatarY = 258;
      const avatarR = 78;
      ctx.save();
      ctx.beginPath();
      ctx.arc(avatarX, avatarY, avatarR, 0, Math.PI * 2);
      ctx.closePath();
      ctx.fillStyle = '#E0F2FE';
      ctx.fill();
      ctx.clip();
      if (beneficiary.photoUrl) {
        const photoImg = await loadImageSafe(beneficiary.photoUrl);
        if (photoImg) {
          ctx.drawImage(photoImg, avatarX - avatarR, avatarY - avatarR, avatarR * 2, avatarR * 2);
        }
      } else {
        ctx.fillStyle = '#1D4ED8';
        ctx.font = 'bold 48px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText((beneficiary.name || 'U').slice(0, 1).toUpperCase(), avatarX, avatarY + 16);
        ctx.textAlign = 'left';
      }
      ctx.restore();
      ctx.strokeStyle = '#06B6D4';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(avatarX, avatarY, avatarR, 0, Math.PI * 2);
      ctx.stroke();

      // Member ID pill under photo
      ctx.fillStyle = '#ECFDF5';
      ctx.strokeStyle = '#6EE7B7';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(26, 354, 174, 48, 10);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#065F46';
      ctx.font = '600 12px "Hind Siliguri", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('সদস্য আইডি (Member ID)', 113, 372);
      ctx.font = 'bold 15px "JetBrains Mono", monospace';
      ctx.fillText(beneficiary.cardNumber, 113, 392, 162);
      ctx.textAlign = 'left';

      // Customer metadata block
      const lines: Array<{ label: string; value: string; mono?: boolean; color?: string }> = [
        { label: 'পূর্ণ নাম:', value: beneficiary.name, color: '#0F172A' },
        { label: 'পিতার নাম:', value: beneficiary.fatherName },
        { label: 'মাতার নাম:', value: beneficiary.motherName },
        { label: 'NID নম্বর:', value: beneficiary.nidNumber, mono: true },
        { label: 'মোবাইল:', value: beneficiary.phone, mono: true },
      ];
      if (beneficiary.ward || beneficiary.center) {
        lines.push({
          label: 'কেন্দ্র:',
          value: [beneficiary.ward, beneficiary.center].filter(Boolean).join(' · '),
          color: '#0369A1',
        });
      }
      if (beneficiary.nomineeName) {
        lines.push({
          label: 'প্রতিনিধি:',
          value: `${beneficiary.nomineeName}${beneficiary.nomineeRelation ? ` (${beneficiary.nomineeRelation})` : ''}`,
          color: '#3730A3',
        });
      }

      let curY = 176;
      lines.forEach((row, i) => {
        ctx.fillStyle = '#64748B';
        ctx.font = '600 17px "Hind Siliguri", sans-serif';
        ctx.fillText(row.label, 224, curY);
        ctx.fillStyle = row.color || '#1E293B';
        ctx.font = row.mono
          ? 'bold 19px "JetBrains Mono", monospace'
          : i === 0
            ? 'bold 23px "Hind Siliguri", sans-serif'
            : '600 19px "Hind Siliguri", sans-serif';
        ctx.fillText(row.value, 330, curY, 315);
        curY += i === 0 ? 44 : 40;
      });

      // QR Code frame (opaque token only)
      const qrBoxX = 668;
      const qrBoxY = 160;
      const qrBoxSize = 216;
      ctx.fillStyle = '#FFFFFF';
      ctx.strokeStyle = '#06B6D4';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(qrBoxX, qrBoxY, qrBoxSize, qrBoxSize, 16);
      ctx.fill();
      ctx.stroke();

      const svgEl = qrWrapRef.current?.querySelector('svg');
      if (svgEl) {
        const serialized = new XMLSerializer().serializeToString(svgEl);
        const svgBlob = new Blob([serialized], { type: 'image/svg+xml;charset=utf-8' });
        const svgUrl = URL.createObjectURL(svgBlob);
        const qrImg = await loadImageSafe(svgUrl);
        if (qrImg) {
          ctx.drawImage(qrImg, qrBoxX + 14, qrBoxY + 14, qrBoxSize - 28, qrBoxSize - 28);
        }
        URL.revokeObjectURL(svgUrl);
      }

      ctx.fillStyle = '#475569';
      ctx.font = '600 12px "Hind Siliguri", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('নিরাপদ টোকেন QR (ব্যক্তিগত তথ্যমুক্ত)', qrBoxX + qrBoxSize / 2, qrBoxY + qrBoxSize + 24);
      ctx.font = '500 11px "JetBrains Mono", monospace';
      ctx.fillStyle = '#047857';
      ctx.fillText(
        `TOK: ${beneficiary.qrToken.slice(0, 12)}...`,
        qrBoxX + qrBoxSize / 2,
        qrBoxY + qrBoxSize + 44
      );
      ctx.textAlign = 'left';

      // Outer emerald border
      ctx.strokeStyle = '#10B981';
      ctx.lineWidth = 6;
      ctx.strokeRect(3, 3, width - 6, height - 6);

      // Bottom emerald-cyan strip
      const footGrad = ctx.createLinearGradient(0, height - 56, width, height - 56);
      footGrad.addColorStop(0, '#059669');
      footGrad.addColorStop(0.5, '#14B8A6');
      footGrad.addColorStop(1, '#06B6D4');
      ctx.fillStyle = footGrad;
      ctx.fillRect(0, height - 56, width, 56);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '600 19px "Hind Siliguri", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(
        settings.brandSubtitle || 'স্বচ্ছ ও নিরাপদ স্মার্ট রেশন বিতরণ ব্যবস্থা',
        width / 2,
        height - 21,
        width - 60
      );

      const dataUrl = canvas.toDataURL('image/png');
      const link = document.createElement('a');
      link.href = dataUrl;
      link.download = `TCB-Smart-ID-${beneficiary.cardNumber.replace(/[^A-Z0-9\-]/gi, '_')}.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className={`${compact ? 'space-y-1.5' : 'space-y-3'} w-full`}>
      <div
        id="printable-id-card"
        className={`mx-auto w-full overflow-hidden rounded-xl border border-emerald-400/70 bg-white text-slate-900 shadow-[0_10px_24px_-8px_rgba(6,182,212,0.5)] ${
          compact ? 'max-w-[300px]' : 'max-w-[460px]'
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
              className={`flex items-center justify-center rounded-md bg-white border border-emerald-200 p-0.5 shadow-sm shrink-0 ${
                compact ? 'h-5 w-7' : 'h-8 w-12'
              }`}
            >
              <BrandMark className="h-full w-full" variant="cart" />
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

        {/* Card Body: User Portrait Photo + NID Details + Secure Opaque-Token QR Code */}
        <div className={compact ? 'px-2 py-1' : 'px-3.5 py-3'}>
          <div className="flex items-center justify-between gap-2">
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

            {/* NID Metadata */}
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
              <div className="truncate">
                <span className="text-slate-500">{compact ? 'ID: ' : 'সদস্য আইডি: '}</span>
                <span className="font-mono font-semibold text-emerald-700 tabular-nums">
                  {beneficiary.cardNumber}
                </span>
              </div>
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

            {/* Scannable Revocable Opaque-Token QR Code (NO NID / PII encoded) */}
            <div
              ref={qrWrapRef}
              className="relative flex flex-col items-center justify-center rounded-lg border border-cyan-500/45 bg-white p-1 shadow-[0_2px_10px_rgba(6,182,212,0.2)] shrink-0"
              title="নিরাপদ ও রিভোকেবল টোকেনভিত্তিক QR কোড (NID সংরক্ষিত নয়)"
            >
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
          className={`bg-gradient-to-r from-emerald-600 via-teal-500 to-cyan-50 px-2 text-center font-semibold text-white truncate ${
            compact ? 'py-0.5 text-[8.5px]' : 'py-1.5 text-[11px]'
          }`}
        >
          {settings.brandSubtitle || 'সবার জন্য সাশ্রয়ী পণ্য'}
        </div>
      </div>

      {showPrintButton && (
        <div className="flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            disabled={downloading}
            onClick={() => void handleDownloadPng()}
            className="btn-3d-blue inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs sm:text-sm font-semibold text-white transition-transform active:translate-y-0.5 disabled:opacity-65 cursor-pointer"
          >
            <Download className="h-4 w-4" />
            <span>{downloading ? 'তৈরি হচ্ছে...' : 'ডাউনলোড ID (PNG)'}</span>
          </button>
          <button
            type="button"
            onClick={handlePrint}
            className="btn-3d-emerald inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs sm:text-sm font-semibold text-white transition-transform active:translate-y-0.5 cursor-pointer"
          >
            <Printer className="h-4 w-4" />
            <span>প্রিন্ট ID / PDF</span>
          </button>
        </div>
      )}
    </div>
  );
};
