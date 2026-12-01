import { VALIDATION_RULES } from '../types';

export function generateCardNumber(nidNumber: string): string {
  const year = new Date().getFullYear();
  const tail = nidNumber.slice(-4);
  const rand = Math.floor(100 + Math.random() * 900);
  return `JS-${year}-${tail}-${rand}`;
}

export function generateQrToken(nidNumber: string): string {
  const randomBytes = new Uint8Array(6);
  crypto.getRandomValues(randomBytes);
  const hex = Array.from(randomBytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `FP-${nidNumber.slice(-4)}-${hex.toUpperCase()}`;
}

export function buildQrPayload(nidNumber: string, cardNumber: string, qrToken: string): string {
  return JSON.stringify({
    v: 1,
    nid: nidNumber,
    card: cardNumber,
    tok: qrToken,
  });
}

export interface ParsedQrPayload {
  nid: string;
  card?: string;
  tok?: string;
}

export function parseScannedQrInput(raw: string): ParsedQrPayload | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // 1. JSON payload encoded by DigitalIdCard
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as { nid?: string; card?: string; tok?: string };
      if (parsed.nid && VALIDATION_RULES.NID_REGEX.test(parsed.nid)) {
        return {
          nid: parsed.nid,
          card: parsed.card,
          tok: parsed.tok,
        };
      }
    } catch {
      return null;
    }
  }

  // 2. Direct NID digits
  if (VALIDATION_RULES.NID_REGEX.test(trimmed)) {
    return { nid: trimmed };
  }

  return null;
}

export function getBengaliDayName(dateStr: string): string {
  if (!VALIDATION_RULES.DATE_REGEX.test(dateStr)) return '';
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const days = [
    'রবিবার',
    'সোমবার',
    'মঙ্গলবার',
    'বুধবার',
    'বৃহস্পতিবার',
    'শুক্রবার',
    'শনিবার',
  ];
  return days[dt.getDay()] || '';
}

export function formatCurrency(amount: number): string {
  return `${amount.toLocaleString('bn-BD')} টাকা`;
}

export function formatTimestamp(ts?: { toDate: () => Date }): string {
  if (!ts) return 'এখনই';
  try {
    return ts.toDate().toLocaleString('bn-BD', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

const BENGALI_DIGITS = '০১২৩৪৫৬৭৮৯';

export function normalizeDigits(raw: string): string {
  return raw.replace(/[০-৯]/g, (ch) => {
    const idx = BENGALI_DIGITS.indexOf(ch);
    return idx >= 0 ? String(idx) : ch;
  });
}

export function normalizeBdPhone(raw: string): string {
  const digits = normalizeDigits(raw).replace(/[^\d]/g, '');
  if (digits.startsWith('8801') && digits.length === 13) {
    return digits.slice(2);
  }
  return digits;
}

export async function compressPortraitImage(file: File, maxSize = 180): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('শুধুমাত্র ছবি ফাইল (JPG, PNG, WebP) নির্বাচন করুন।');
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('ছবিটি লোড করা যায়নি।'));
      image.src = objectUrl;
    });

    const canvas = document.createElement('canvas');
    canvas.width = maxSize;
    canvas.height = maxSize;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('ছবি প্রসেস করা যায়নি।');

    const minSide = Math.min(img.width, img.height);
    const sx = (img.width - minSide) / 2;
    const sy = (img.height - minSide) / 2;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, maxSize, maxSize);
    ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, maxSize, maxSize);

    let dataUrl = canvas.toDataURL('image/jpeg', 0.8);
    if (dataUrl.length > 90000) {
      dataUrl = canvas.toDataURL('image/jpeg', 0.62);
    }
    if (dataUrl.length > 98000) {
      throw new Error('ছবির সাইজ অনেক বড়। অনুগ্রহ করে ছোট ছবি নির্বাচন করুন।');
    }
    return dataUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
