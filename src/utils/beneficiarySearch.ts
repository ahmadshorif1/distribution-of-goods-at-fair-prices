import type { Beneficiary } from '../types';
import { normalizeDigits } from './helpers';

/**
 * Matches and ranks beneficiaries by Card/ID number, NID, phone, name, father's name, ward, or center.
 * Supports Bengali digits (০-৯) seamlessly and prioritizes exact ID/NID/phone matches first.
 */
export function matchAndRankBeneficiaries(
  list: Beneficiary[],
  rawQuery: string
): Beneficiary[] {
  const trimmed = rawQuery.trim();
  if (!trimmed) return list;

  const qNormalized = normalizeDigits(trimmed).toLowerCase();
  const qDigits = normalizeDigits(trimmed).replace(/\D/g, '');
  const qCompact = qNormalized.replace(/[\s-]+/g, '');

  const scored: Array<{ b: Beneficiary; score: number }> = [];

  for (const b of list) {
    const cardLow = (b.cardNumber || '').toLowerCase();
    const cardCompact = cardLow.replace(/[\s-]+/g, '');
    const nid = normalizeDigits(b.nidNumber || '').replace(/\D/g, '');
    const phone = normalizeDigits(b.phone || '').replace(/\D/g, '');
    const nameLow = (b.name || '').toLowerCase();
    const fatherLow = (b.fatherName || '').toLowerCase();
    const wardLow = (b.ward || '').toLowerCase();
    const centerLow = (b.center || '').toLowerCase();
    const emailLow = (b.ownerEmail || '').toLowerCase();

    let score = 0;

    // Exact matches (highest priority)
    if (cardLow === qNormalized || (qCompact && cardCompact === qCompact)) {
      score = 100;
    } else if (qDigits && (nid === qDigits || phone === qDigits)) {
      score = 98;
    } else if (nameLow === qNormalized) {
      score = 95;
    }
    // Prefix / starts-with matches
    else if (cardLow.startsWith(qNormalized) || (qCompact && cardCompact.startsWith(qCompact))) {
      score = 85;
    } else if (qDigits && (nid.startsWith(qDigits) || phone.startsWith(qDigits))) {
      score = 82;
    } else if (nameLow.startsWith(qNormalized)) {
      score = 78;
    }
    // Ends-with for quick last-digit NID/Card/Phone lookup
    else if (qDigits && qDigits.length >= 3 && (nid.endsWith(qDigits) || phone.endsWith(qDigits) || cardCompact.endsWith(qDigits))) {
      score = 72;
    }
    // Substring matches
    else if (cardLow.includes(qNormalized) || (qCompact && cardCompact.includes(qCompact))) {
      score = 65;
    } else if (qDigits && (nid.includes(qDigits) || phone.includes(qDigits))) {
      score = 62;
    } else if (nameLow.includes(qNormalized)) {
      score = 55;
    } else if (fatherLow.includes(qNormalized)) {
      score = 45;
    } else if (wardLow.includes(qNormalized) || centerLow.includes(qNormalized) || emailLow.includes(qNormalized)) {
      score = 35;
    }

    if (score > 0) {
      scored.push({ b, score });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.map((item) => item.b);
}
