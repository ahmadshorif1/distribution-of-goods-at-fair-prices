import React, { useMemo, useState } from 'react';
import { Edit3, RefreshCw, ShieldAlert, X } from 'lucide-react';
import {
  doc,
  getDoc,
  serverTimestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  VALIDATION_RULES,
  type Beneficiary,
  type BeneficiaryStatus,
  type DistributionRecord,
} from '../types';
import {
  generateCardNumber,
  generateQrToken,
  normalizeEmail,
} from '../utils/helpers';

interface EditBeneficiaryModalProps {
  beneficiary: Beneficiary;
  distributions: DistributionRecord[];
  staffEmail: string;
  onClose: () => void;
  onSaved: (message: string) => void;
}

export const EditBeneficiaryModal: React.FC<EditBeneficiaryModalProps> = ({
  beneficiary,
  distributions,
  staffEmail,
  onClose,
  onSaved,
}) => {
  const [name, setName] = useState(beneficiary.name);
  const [fatherName, setFatherName] = useState(beneficiary.fatherName);
  const [motherName, setMotherName] = useState(beneficiary.motherName);
  const [nidNumber, setNidNumber] = useState(beneficiary.nidNumber);
  const [phone, setPhone] = useState(beneficiary.phone);
  const [cardNumber, setCardNumber] = useState(beneficiary.cardNumber);
  const [ownerEmail, setOwnerEmail] = useState(beneficiary.ownerEmail || '');
  const [ward, setWard] = useState(beneficiary.ward || '');
  const [center, setCenter] = useState(beneficiary.center || '');
  const [nomineeName, setNomineeName] = useState(beneficiary.nomineeName || '');
  const [nomineeRelation, setNomineeRelation] = useState(beneficiary.nomineeRelation || '');
  const [nomineeNid, setNomineeNid] = useState(beneficiary.nomineeNid || '');
  const [nomineePhone, setNomineePhone] = useState(beneficiary.nomineePhone || '');
  const [phoneVerified, setPhoneVerified] = useState(Boolean(beneficiary.phoneVerified));
  const [status, setStatus] = useState<BeneficiaryStatus>(beneficiary.status);
  const [rejectionReason, setRejectionReason] = useState(beneficiary.rejectionReason || '');
  const [regenerateQr, setRegenerateQr] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const hasDistributions = useMemo(
    () => distributions.some((d) => d.nidNumber === beneficiary.nidNumber),
    [distributions, beneficiary.nidNumber]
  );

  const darkInput =
    'w-full min-h-[38px] rounded-xl border border-cyan-400/35 bg-[#06122E]/95 px-3 py-1.5 text-sm text-white placeholder:text-slate-400 focus:border-cyan-300 focus:outline-none disabled:opacity-55 disabled:cursor-not-allowed';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanName = name.trim();
    const cleanFather = fatherName.trim();
    const cleanMother = motherName.trim();
    const cleanNid = hasDistributions ? beneficiary.nidNumber : nidNumber.trim();
    const cleanPhone = phone.trim();
    const cleanCard = cardNumber.trim().toUpperCase();
    const cleanEmail = ownerEmail.trim() ? normalizeEmail(ownerEmail) : '';
    const cleanWard = ward.trim();
    const cleanCenter = center.trim();
    const cleanNomName = nomineeName.trim();
    const cleanNomRelation = nomineeRelation.trim();
    const cleanNomNid = nomineeNid.trim();
    const cleanNomPhone = nomineePhone.trim();
    const cleanReject = status === 'rejected' ? rejectionReason.trim() : '';

    if (
      cleanName.length < 2 ||
      cleanName.length > VALIDATION_RULES.NAME_MAX ||
      cleanFather.length < 2 ||
      cleanFather.length > VALIDATION_RULES.NAME_MAX ||
      cleanMother.length < 2 ||
      cleanMother.length > VALIDATION_RULES.NAME_MAX
    ) {
      setError('গ্রাহকের নাম, পিতার নাম এবং মাতার নাম ২ থেকে ১০০ অক্ষরের মধ্যে হতে হবে।');
      return;
    }
    if (!VALIDATION_RULES.NID_REGEX.test(cleanNid)) {
      setError('NID নম্বর ১০ থেকে ১৭ ডিজিটের শুধুমাত্র ইংরেজি সংখ্যা হতে হবে।');
      return;
    }
    if (!VALIDATION_RULES.PHONE_REGEX.test(cleanPhone)) {
      setError('মোবাইল নম্বর 01 দিয়ে শুরু করে ১১ ডিজিটের হতে হবে।');
      return;
    }
    if (
      cleanCard.length < 4 ||
      cleanCard.length > 32 ||
      !VALIDATION_RULES.CARD_REGEX.test(cleanCard)
    ) {
      setError('স্মার্ট কার্ড আইডি ৪ থেকে ৩২ অক্ষরের মধ্যে এবং শুধুমাত্র ইংরেজি বড় হাতের অক্ষর, সংখ্যা বা "-" হতে হবে।');
      return;
    }
    if (cleanEmail && (!/^[^\s/]+@[^\s/]+\.[^\s/]+$/.test(cleanEmail) || cleanEmail.length > 160)) {
      setError('সঠিক জিমেইল ঠিকানা দিন অথবা ঘরটি ফাঁকা রাখুন।');
      return;
    }
    if (cleanWard.length > VALIDATION_RULES.WARD_MAX) {
      setError(`ওয়ার্ড সর্বোচ্চ ${VALIDATION_RULES.WARD_MAX} অক্ষরের মধ্যে হতে হবে।`);
      return;
    }
    if (cleanCenter.length > VALIDATION_RULES.CENTER_MAX) {
      setError(`বিতরণ কেন্দ্র সর্বোচ্চ ${VALIDATION_RULES.CENTER_MAX} অক্ষরের মধ্যে হতে হবে।`);
      return;
    }
    if (cleanNomName.length > VALIDATION_RULES.NAME_MAX) {
      setError(`প্রতিনিধির নাম সর্বোচ্চ ${VALIDATION_RULES.NAME_MAX} অক্ষরের মধ্যে হতে হবে।`);
      return;
    }
    if (cleanNomRelation.length > VALIDATION_RULES.RELATION_MAX) {
      setError(`প্রতিনিধির সম্পর্ক সর্বোচ্চ ${VALIDATION_RULES.RELATION_MAX} অক্ষরের মধ্যে হতে হবে।`);
      return;
    }
    if (cleanNomNid && !VALIDATION_RULES.NID_REGEX.test(cleanNomNid)) {
      setError('প্রতিনিধির NID নম্বর ১০ থেকে ১৭ ডিজিটের হতে হবে (অথবা ফাঁকা রাখুন)।');
      return;
    }
    if (cleanNomPhone && !VALIDATION_RULES.PHONE_REGEX.test(cleanNomPhone)) {
      setError('প্রতিনিধির মোবাইল নম্বর 01 দিয়ে শুরু করে ১১ ডিজিটের হতে হবে।');
      return;
    }
    if (status === 'rejected' && cleanReject.length > VALIDATION_RULES.REASON_MAX) {
      setError(`বাতিলের কারণ সর্বোচ্চ ${VALIDATION_RULES.REASON_MAX} অক্ষরের মধ্যে হতে হবে।`);
      return;
    }

    setSaving(true);
    try {
      const nidChanged = cleanNid !== beneficiary.nidNumber;

      if (!nidChanged) {
        const updatePayload: Record<string, unknown> = {
          name: cleanName,
          fatherName: cleanFather,
          motherName: cleanMother,
          phone: cleanPhone,
          phoneVerified,
          cardNumber: cleanCard,
          ownerEmail: cleanEmail,
          ward: cleanWard,
          center: cleanCenter,
          nomineeName: cleanNomName,
          nomineeRelation: cleanNomRelation,
          nomineeNid: cleanNomNid,
          nomineePhone: cleanNomPhone,
          status,
          rejectionReason: cleanReject,
          updatedAt: serverTimestamp(),
        };
        if (regenerateQr) {
          updatePayload.qrToken = generateQrToken(cleanNid);
        }
        if (status === 'approved') {
          updatePayload.approvedBy = beneficiary.approvedBy || staffEmail;
        }

        await updateDoc(doc(db, 'beneficiaries', beneficiary.nidNumber), updatePayload);
        onSaved(`${cleanName}-এর গ্রাহক আইডি ও তথ্য সফলভাবে আপডেট করা হয়েছে।`);
        return;
      }

      // NID changed and no distributions exist: atomically create new NID doc & remove old NID doc
      const newRef = doc(db, 'beneficiaries', cleanNid);
      const existingSnap = await getDoc(newRef);
      if (existingSnap.exists()) {
        setError(`নতুন NID নম্বর (${cleanNid}) ইতিমধ্যেই অন্য গ্রাহকের নামে নিবন্ধিত রয়েছে।`);
        setSaving(false);
        return;
      }

      const newPayload: Record<string, unknown> = {
        cardNumber: cleanCard,
        qrToken: regenerateQr ? generateQrToken(cleanNid) : beneficiary.qrToken,
        name: cleanName,
        fatherName: cleanFather,
        motherName: cleanMother,
        nidNumber: cleanNid,
        phone: cleanPhone,
        phoneVerified,
        ownerUid: beneficiary.ownerUid || '',
        ownerEmail: cleanEmail,
        status,
        registeredBy: beneficiary.registeredBy || 'admin',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (cleanWard) newPayload.ward = cleanWard;
      if (cleanCenter) newPayload.center = cleanCenter;
      if (cleanNomName) newPayload.nomineeName = cleanNomName;
      if (cleanNomRelation) newPayload.nomineeRelation = cleanNomRelation;
      if (cleanNomNid) newPayload.nomineeNid = cleanNomNid;
      if (cleanNomPhone) newPayload.nomineePhone = cleanNomPhone;
      if (beneficiary.photoUrl) newPayload.photoUrl = beneficiary.photoUrl;
      if (cleanReject) newPayload.rejectionReason = cleanReject;
      if (status === 'approved') {
        newPayload.approvedBy = beneficiary.approvedBy || staffEmail;
      } else if (beneficiary.approvedBy) {
        newPayload.approvedBy = beneficiary.approvedBy;
      }

      const batch = writeBatch(db);
      batch.set(newRef, newPayload);
      batch.delete(doc(db, 'beneficiaries', beneficiary.nidNumber));
      await batch.commit();

      onSaved(
        `${cleanName}-এর NID (${beneficiary.nidNumber} → ${cleanNid}) ও গ্রাহক আইডি সফলভাবে সংশোধন করা হয়েছে।`
      );
    } catch (err) {
      handleFirestoreError(
        err,
        OperationType.UPDATE,
        `beneficiaries/${beneficiary.nidNumber}`
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 sm:p-4 backdrop-blur-sm overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="edit-beneficiary-title"
    >
      <form
        onSubmit={handleSubmit}
        className="glass-card-3d w-full max-w-2xl rounded-2xl p-5 sm:p-6 space-y-4 shadow-2xl max-h-[92vh] overflow-y-auto my-auto"
      >
        <div className="flex items-start justify-between gap-3 border-b border-cyan-400/20 pb-3">
          <div className="min-w-0">
            <h3
              id="edit-beneficiary-title"
              className="flex items-center gap-2 text-base sm:text-lg font-bold text-white"
            >
              <Edit3 className="h-4 w-4 text-cyan-300 shrink-0" />
              <span>গ্রাহক আইডি ও তথ্য সংশোধন (Edit ID)</span>
            </h3>
            <p className="mt-0.5 text-xs text-cyan-200/80 truncate">
              বর্তমান NID: <span className="font-mono">{beneficiary.nidNumber}</span> · কার্ড:{' '}
              <span className="font-mono">{beneficiary.cardNumber}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-700 bg-slate-800/80 text-slate-300 hover:text-white cursor-pointer shrink-0"
            aria-label="বন্ধ করুন"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {error && (
          <div className="rounded-xl border border-rose-400/50 bg-rose-500/20 px-3.5 py-2.5 text-xs text-rose-100">
            {error}
          </div>
        )}

        {hasDistributions && (
          <div className="flex items-start gap-2 rounded-xl border border-amber-400/40 bg-amber-500/15 px-3.5 py-2.5 text-xs text-amber-100">
            <ShieldAlert className="h-4 w-4 text-amber-300 shrink-0 mt-0.5" />
            <span>
              এই NID নম্বরে ইতিমধ্যেই পণ্য বিতরণ সম্পন্ন হয়েছে, তাই নিরাপত্তা কারণে NID নম্বরটি পরিবর্তন করা যাবে না। তবে নাম, কার্ড নম্বর, মোবাইল, জিমেইল ও ওয়ার্ড/কেন্দ্র সংশোধন করা যাবে।
            </span>
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label htmlFor="edit-b-name" className="block text-xs font-semibold text-cyan-100 mb-1">
              ১. পূর্ণ নাম (NID অনুযায়ী)
            </label>
            <input
              id="edit-b-name"
              type="text"
              required
              maxLength={VALIDATION_RULES.NAME_MAX}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className={darkInput}
            />
          </div>

          <div>
            <label htmlFor="edit-b-father" className="block text-xs font-semibold text-cyan-100 mb-1">
              ২. পিতার নাম
            </label>
            <input
              id="edit-b-father"
              type="text"
              required
              maxLength={VALIDATION_RULES.NAME_MAX}
              value={fatherName}
              onChange={(e) => setFatherName(e.target.value)}
              className={darkInput}
            />
          </div>

          <div>
            <label htmlFor="edit-b-mother" className="block text-xs font-semibold text-cyan-100 mb-1">
              ৩. মাতার নাম
            </label>
            <input
              id="edit-b-mother"
              type="text"
              required
              maxLength={VALIDATION_RULES.NAME_MAX}
              value={motherName}
              onChange={(e) => setMotherName(e.target.value)}
              className={darkInput}
            />
          </div>

          <div>
            <label htmlFor="edit-b-nid" className="block text-xs font-semibold text-cyan-100 mb-1">
              ৪. ন্যাশনাল আইডি (NID) নম্বর
            </label>
            <input
              id="edit-b-nid"
              type="text"
              inputMode="numeric"
              required
              disabled={hasDistributions}
              maxLength={17}
              value={nidNumber}
              onChange={(e) => setNidNumber(e.target.value.replace(/\D/g, ''))}
              className={`${darkInput} font-mono`}
            />
          </div>

          <div>
            <label htmlFor="edit-b-phone" className="block text-xs font-semibold text-cyan-100 mb-1">
              ৫. মোবাইল নম্বর
            </label>
            <input
              id="edit-b-phone"
              type="tel"
              inputMode="numeric"
              required
              maxLength={11}
              value={phone}
              onChange={(e) => setPhone(e.target.value.replace(/\D/g, ''))}
              className={`${darkInput} font-mono`}
            />
          </div>

          <div>
            <label htmlFor="edit-b-card" className="block text-xs font-semibold text-cyan-100 mb-1">
              ৬. স্মার্ট কার্ড আইডি নম্বর
            </label>
            <div className="flex gap-1.5">
              <input
                id="edit-b-card"
                type="text"
                required
                maxLength={32}
                value={cardNumber}
                onChange={(e) =>
                  setCardNumber(e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, ''))
                }
                className={`${darkInput} font-mono flex-1`}
              />
              <button
                type="button"
                onClick={() =>
                  setCardNumber(
                    generateCardNumber(
                      VALIDATION_RULES.NID_REGEX.test(nidNumber.trim())
                        ? nidNumber.trim()
                        : beneficiary.nidNumber
                    )
                  )
                }
                title="নতুন কার্ড আইডি জেনারেট করুন"
                className="inline-flex items-center gap-1 rounded-xl border border-cyan-400/40 bg-[#0A1E4C] px-2.5 text-[11px] font-semibold text-cyan-200 hover:bg-cyan-500/20 shrink-0 cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>অটো</span>
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="edit-b-email" className="block text-xs font-semibold text-cyan-100 mb-1">
              ৭. জিমেইল অ্যাকাউন্ট (ঐচ্ছিক)
            </label>
            <input
              id="edit-b-email"
              type="email"
              maxLength={160}
              value={ownerEmail}
              onChange={(e) => setOwnerEmail(e.target.value)}
              placeholder="citizen@gmail.com"
              className={darkInput}
            />
          </div>

          <div>
            <label htmlFor="edit-b-ward" className="block text-xs font-semibold text-cyan-100 mb-1">
              ৮. ওয়ার্ড নম্বর / এলাকা (ঐচ্ছিক)
            </label>
            <input
              id="edit-b-ward"
              type="text"
              maxLength={VALIDATION_RULES.WARD_MAX}
              value={ward}
              onChange={(e) => setWard(e.target.value)}
              placeholder="যেমন: ওয়ার্ড ০৪"
              className={darkInput}
            />
          </div>

          <div>
            <label htmlFor="edit-b-center" className="block text-xs font-semibold text-cyan-100 mb-1">
              ৯. বিতরণ কেন্দ্র (ঐচ্ছিক)
            </label>
            <input
              id="edit-b-center"
              type="text"
              maxLength={VALIDATION_RULES.CENTER_MAX}
              value={center}
              onChange={(e) => setCenter(e.target.value)}
              placeholder="যেমন: সরকারি প্রাথমিক বিদ্যালয়"
              className={darkInput}
            />
          </div>

          <div>
            <label htmlFor="edit-b-status" className="block text-xs font-semibold text-cyan-100 mb-1">
              ১০. আইডি স্ট্যাটাস
            </label>
            <select
              id="edit-b-status"
              value={status}
              onChange={(e) => setStatus(e.target.value as BeneficiaryStatus)}
              className={darkInput}
            >
              <option value="approved">অনুমোদিত (Approved)</option>
              <option value="pending">ওয়েটিং লিস্ট (Pending)</option>
              <option value="rejected">বাতিল (Rejected)</option>
            </select>
          </div>

          <div className="flex items-end gap-2">
            <label className="flex w-full min-h-[38px] items-center gap-2 rounded-xl border border-cyan-400/25 bg-[#071535]/80 px-3 py-1.5 text-xs text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={regenerateQr}
                onChange={(e) => setRegenerateQr(e.target.checked)}
                className="h-4 w-4 accent-cyan-400"
              />
              <span>নতুন QR টোকেন</span>
            </label>
            <label className="flex w-full min-h-[38px] items-center gap-2 rounded-xl border border-emerald-400/25 bg-[#071535]/80 px-3 py-1.5 text-xs text-emerald-100 cursor-pointer">
              <input
                type="checkbox"
                checked={phoneVerified}
                onChange={(e) => setPhoneVerified(e.target.checked)}
                className="h-4 w-4 accent-emerald-400"
              />
              <span>OTP ভেরিফাইড</span>
            </label>
          </div>

          {/* Nominee / Representative Section */}
          <div className="sm:col-span-2 rounded-xl border border-indigo-400/30 bg-[#08173D]/80 p-3 space-y-2.5">
            <p className="text-xs font-bold text-indigo-200">
              ১১. প্রতিনিধি / নমিনি তথ্য (মূল গ্রাহক অনুপস্থিত থাকলে পণ্য গ্রহণের জন্য)
            </p>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <input
                type="text"
                maxLength={VALIDATION_RULES.NAME_MAX}
                value={nomineeName}
                onChange={(e) => setNomineeName(e.target.value)}
                placeholder="প্রতিনিধির পূর্ণ নাম (ঐচ্ছিক)"
                className={darkInput}
              />
              <input
                type="text"
                maxLength={VALIDATION_RULES.RELATION_MAX}
                value={nomineeRelation}
                onChange={(e) => setNomineeRelation(e.target.value)}
                placeholder="সম্পর্ক (যেমন: স্ত্রী / পুত্র / কন্যা)"
                className={darkInput}
              />
              <input
                type="text"
                inputMode="numeric"
                maxLength={17}
                value={nomineeNid}
                onChange={(e) => setNomineeNid(e.target.value.replace(/\D/g, ''))}
                placeholder="প্রতিনিধির NID নম্বর (১০-১৭ ডিজিট)"
                className={`${darkInput} font-mono`}
              />
              <input
                type="tel"
                inputMode="numeric"
                maxLength={11}
                value={nomineePhone}
                onChange={(e) => setNomineePhone(e.target.value.replace(/\D/g, ''))}
                placeholder="প্রতিনিধির মোবাইল (01XXXXXXXXX)"
                className={`${darkInput} font-mono`}
              />
            </div>
          </div>

          {status === 'rejected' && (
            <div className="sm:col-span-2">
              <label htmlFor="edit-b-reject" className="block text-xs font-semibold text-rose-200 mb-1">
                বাতিলের কারণ
              </label>
              <input
                id="edit-b-reject"
                type="text"
                maxLength={VALIDATION_RULES.REASON_MAX}
                value={rejectionReason}
                onChange={(e) => setRejectionReason(e.target.value)}
                placeholder="উদাহরণ: NID নম্বর ও নামের বানানে অসঙ্গতি"
                className={darkInput}
              />
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-cyan-400/20 pt-3">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] rounded-xl border border-slate-700 px-4 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-800 cursor-pointer"
          >
            বাতিল
          </button>
          <button
            type="submit"
            disabled={saving}
            className="btn-3d-emerald min-h-[40px] rounded-xl px-5 py-2 text-xs font-bold text-white disabled:opacity-60 cursor-pointer"
          >
            {saving ? 'আপডেট হচ্ছে...' : 'পরিবর্তন সংরক্ষণ করুন'}
          </button>
        </div>
      </form>
    </div>
  );
};
