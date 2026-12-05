import React, { useMemo, useState } from 'react';
import {
  Award,
  CheckCircle2,
  RotateCcw,
  Save,
  Scale,
  Search,
  ShieldCheck,
  Sparkles,
  UserCheck,
  AlertCircle,
} from 'lucide-react';
import type {
  Beneficiary,
  BeneficiaryLimitConfig,
  BeneficiaryMonthlyUsage,
  DistributionRecord,
  DistributionSchedule,
  Product,
  ProductLimitOverride,
} from '../types';
import {
  deleteBeneficiaryLimitConfig,
  evaluateBeneficiaryEligibility,
  getCurrentMonthKey,
  saveBeneficiaryLimitConfig,
  updateProductAlertAndLimit,
} from '../services/inventoryLimitService';

interface BeneficiaryLimitManagerPanelProps {
  actorRole: 'admin' | 'sub_admin';
  actorEmail: string;
  beneficiaries: Beneficiary[];
  products: Product[];
  schedules: DistributionSchedule[];
  distributions: DistributionRecord[];
  beneficiaryLimits: BeneficiaryLimitConfig[];
  beneficiaryUsage: BeneficiaryMonthlyUsage[];
  monthlyFrequency?: number;
  restrictedWard?: string;
  onRefreshInventory?: () => void;
  onNotify?: (type: 'success' | 'error', text: string) => void;
}

export const BeneficiaryLimitManagerPanel: React.FC<BeneficiaryLimitManagerPanelProps> = ({
  actorRole,
  actorEmail,
  beneficiaries,
  products,
  schedules,
  distributions,
  beneficiaryLimits,
  beneficiaryUsage,
  monthlyFrequency = 2,
  restrictedWard,
  onRefreshInventory,
  onNotify,
}) => {
  const isAdmin = actorRole === 'admin';
  const [monthKey, setMonthKey] = useState<string>(() => getCurrentMonthKey());
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedNid, setSelectedNid] = useState<string>('');

  // Admin: Product default limits editor map
  const [prodDrafts, setProdDrafts] = useState<
    Record<string, { monthlyLimit: string; perDist: string }>
  >({});
  const [savingProdId, setSavingProdId] = useState<string | null>(null);

  // Admin: Individual beneficiary limit draft
  const [editingIndividual, setEditingIndividual] = useState(false);
  const [overrideMonthOnly, setOverrideMonthOnly] = useState(false);
  const [hasSpecialQuota, setHasSpecialQuota] = useState(false);
  const [specialQuotaReason, setSpecialQuotaReason] = useState('');
  const [individualDraft, setIndividualDraft] = useState<
    Record<string, { monthlyLimit: string; perDistributionLimit: string; specialQuota: string }>
  >({});
  const [savingIndividual, setSavingIndividual] = useState(false);

  const activeProducts = useMemo(() => products.filter((p) => p.isActive), [products]);

  const limitByNid = useMemo(() => {
    const m = new Map<string, BeneficiaryLimitConfig>();
    beneficiaryLimits.forEach((c) => m.set(c.nidNumber, c));
    return m;
  }, [beneficiaryLimits]);

  const scopedBeneficiaries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return beneficiaries.filter((b) => {
      if (!isAdmin && restrictedWard && b.ward && b.ward.trim() !== restrictedWard.trim()) {
        return false;
      }
      if (!q) return true;
      return (
        b.name.toLowerCase().includes(q) ||
        b.nidNumber.includes(q) ||
        b.cardNumber.toLowerCase().includes(q) ||
        (b.phone || '').includes(q) ||
        (b.ward || '').toLowerCase().includes(q)
      );
    });
  }, [beneficiaries, isAdmin, restrictedWard, searchQuery]);

  const selectedBeneficiary = useMemo(
    () => beneficiaries.find((b) => b.nidNumber === selectedNid) || null,
    [beneficiaries, selectedNid]
  );

  const selectedConfig = selectedBeneficiary
    ? limitByNid.get(selectedBeneficiary.nidNumber) || null
    : null;

  const eligibility = useMemo(() => {
    if (!selectedBeneficiary) return null;
    return evaluateBeneficiaryEligibility({
      nidNumber: selectedBeneficiary.nidNumber,
      products,
      schedules,
      distributions,
      limitConfig: selectedConfig,
      usageRecords: beneficiaryUsage,
      monthKey,
      monthlyFrequency,
    });
  }, [
    selectedBeneficiary,
    products,
    schedules,
    distributions,
    selectedConfig,
    beneficiaryUsage,
    monthKey,
    monthlyFrequency,
  ]);

  const beginEditBeneficiary = (ben: Beneficiary) => {
    setSelectedNid(ben.nidNumber);
    const existing = limitByNid.get(ben.nidNumber);
    const nextDraft: Record<
      string,
      { monthlyLimit: string; perDistributionLimit: string; specialQuota: string }
    > = {};
    activeProducts.forEach((p) => {
      const defPerDist = p.unitPerBeneficiary ?? 1;
      const defMonthly = p.monthlyLimit ?? defPerDist * monthlyFrequency;
      const ov = existing?.productLimits?.[p.id];
      nextDraft[p.id] = {
        monthlyLimit: String(ov?.monthlyLimit ?? defMonthly),
        perDistributionLimit: String(ov?.perDistributionLimit ?? defPerDist),
        specialQuota: String(ov?.specialQuota ?? 0),
      };
    });
    setIndividualDraft(nextDraft);
    setOverrideMonthOnly(Boolean(existing?.monthKey));
    setHasSpecialQuota(Boolean(existing?.hasSpecialQuota));
    setSpecialQuotaReason(existing?.specialQuotaReason || '');
    setEditingIndividual(true);
  };

  const handleSaveProductDefault = async (product: Product) => {
    const draft = prodDrafts[product.id];
    const defPerDist = product.unitPerBeneficiary ?? 1;
    const defMonthly = product.monthlyLimit ?? defPerDist * monthlyFrequency;
    const monthlyLimit = Number(draft?.monthlyLimit ?? defMonthly);
    const unitPerBeneficiary = Number(draft?.perDist ?? defPerDist);

    if (!Number.isFinite(monthlyLimit) || monthlyLimit < 0 || !Number.isFinite(unitPerBeneficiary) || unitPerBeneficiary <= 0) {
      onNotify?.('error', 'সঠিক মাসিক ও প্রতি-বিতরণ সীমা দিন।');
      return;
    }
    setSavingProdId(product.id);
    try {
      await updateProductAlertAndLimit({
        product,
        monthlyLimit,
        unitPerBeneficiary,
        actorEmail,
      });
      onRefreshInventory?.();
      onNotify?.('success', `${product.name}-এর ডিফল্ট লিমিট সংরক্ষিত হয়েছে।`);
    } catch (err) {
      onNotify?.('error', err instanceof Error ? err.message : 'সংরক্ষণ ব্যর্থ হয়েছে।');
    } finally {
      setSavingProdId(null);
    }
  };

  const handleSaveIndividualLimit = async () => {
    if (!selectedBeneficiary) return;
    const productLimits: Record<string, ProductLimitOverride> = {};
    let hasAnySpecial = false;

    for (const p of activeProducts) {
      const d = individualDraft[p.id];
      if (!d) continue;
      const ml = Math.max(0, Number(d.monthlyLimit) || 0);
      const pdl = Math.max(0.1, Number(d.perDistributionLimit) || p.unitPerBeneficiary || 1);
      const sq = Math.max(0, Number(d.specialQuota) || 0);
      if (sq > 0) hasAnySpecial = true;
      productLimits[p.id] = {
        monthlyLimit: ml,
        perDistributionLimit: pdl,
        ...(sq > 0 ? { specialQuota: sq } : {}),
      };
    }

    setSavingIndividual(true);
    try {
      const res = await saveBeneficiaryLimitConfig({
        beneficiary: selectedBeneficiary,
        monthKey: overrideMonthOnly ? monthKey : undefined,
        hasSpecialQuota: hasSpecialQuota || hasAnySpecial,
        specialQuotaReason: specialQuotaReason.trim() || undefined,
        productLimits,
        actorEmail,
      });
      onRefreshInventory?.();
      setEditingIndividual(false);
      onNotify?.(
        'success',
        `${selectedBeneficiary.name}-এর ব্যক্তিগত কোটা/লিমিট সংরক্ষিত হয়েছে${res.syncedToCloud ? '' : ' (লোকাল সিঙ্ক — firestore.rules পাবলিশ করলে ক্লাউডে যাবে)'}।`
      );
    } catch (err) {
      onNotify?.('error', err instanceof Error ? err.message : 'সংরক্ষণ করা যায়নি।');
    } finally {
      setSavingIndividual(false);
    }
  };

  const handleResetIndividualLimit = async () => {
    if (!selectedBeneficiary) return;
    setSavingIndividual(true);
    try {
      await deleteBeneficiaryLimitConfig(selectedBeneficiary.nidNumber, actorEmail);
      onRefreshInventory?.();
      setEditingIndividual(false);
      onNotify?.('success', `${selectedBeneficiary.name}-এর লিমিট ডিফল্ট সীমায় ফিরিয়ে আনা হয়েছে।`);
    } catch (err) {
      onNotify?.('error', err instanceof Error ? err.message : 'রিসেট করা যায়নি।');
    } finally {
      setSavingIndividual(false);
    }
  };

  const scopedCustomConfigs = useMemo(() => {
    if (isAdmin || !restrictedWard) return beneficiaryLimits;
    return beneficiaryLimits.filter(
      (c) => !c.ward || c.ward.trim() === restrictedWard.trim()
    );
  }, [beneficiaryLimits, isAdmin, restrictedWard]);

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="glass-card-3d glass-card-cyan rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-cyan-300 font-bold text-base sm:text-lg">
            <Scale className="w-5 h-5" />
            <span>
              {isAdmin
                ? 'গ্রাহক লিমিট, মাসিক কোটা ও স্পেশাল বরাদ্দ ম্যানেজমেন্ট'
                : 'গ্রাহকের মাসিক পণ্যের লিমিট ও যোগ্যতা যাচাই'}
            </span>
          </div>
          <p className="text-xs text-slate-300/80 mt-1">
            QR বিতরণ নিশ্চিত করার আগে সার্ভার-সাইড ও লেনদেন-পর্যায়ে মাসিক এবং প্রতি-বিতরণ সীমা স্বয়ংক্রিয়ভাবে যাচাই করা হয় — অতিরিক্ত পণ্য বিতরণ সম্পূর্ণ ব্লক থাকে।
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <label className="text-xs text-slate-300">মাস:</label>
          <input
            type="month"
            value={monthKey}
            onChange={(e) => setMonthKey(e.target.value || getCurrentMonthKey())}
            className="px-3 py-1.5 rounded-xl bg-slate-900/80 border border-cyan-400/30 text-xs text-white focus:outline-none focus:border-cyan-400"
          />
        </div>
      </div>

      {/* Product-Wise Default Limits (Admin editable, Sub-Admin read-only) */}
      <div className="glass-card-3d rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h4 className="font-bold text-white text-sm flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            পণ্য-ভিত্তিক ডিফল্ট মাসিক ও প্রতি-বিতরণ সীমা
          </h4>
          <span className="text-[11px] text-slate-400">সক্রিয় পণ্য: {activeProducts.length}টি</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {activeProducts.map((p) => {
            const defPerDist = p.unitPerBeneficiary ?? 1;
            const defMonthly = p.monthlyLimit ?? defPerDist * monthlyFrequency;
            const draft = prodDrafts[p.id];
            const monthlyVal = draft?.monthlyLimit ?? String(defMonthly);
            const perDistVal = draft?.perDist ?? String(defPerDist);
            const dirty =
              draft &&
              (Number(draft.monthlyLimit) !== defMonthly ||
                Number(draft.perDist) !== defPerDist);

            return (
              <div
                key={p.id}
                className="rounded-xl bg-slate-900/60 border border-white/10 p-3 space-y-2"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-white">{p.name}</span>
                  <span className="text-[11px] text-slate-400">একক: {p.unit}</span>
                </div>
                {isAdmin ? (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-[10px] text-slate-400 block mb-0.5">
                        মাসিক লিমিট
                      </label>
                      <input
                        type="number"
                        step="0.5"
                        min="0"
                        value={monthlyVal}
                        onChange={(e) =>
                          setProdDrafts((prev) => ({
                            ...prev,
                            [p.id]: {
                              monthlyLimit: e.target.value,
                              perDist: prev[p.id]?.perDist ?? String(defPerDist),
                            },
                          }))
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950/80 border border-white/15 text-xs text-white focus:outline-none focus:border-cyan-400"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] text-slate-400 block mb-0.5">
                        প্রতি বিতরণে
                      </label>
                      <input
                        type="number"
                        step="0.5"
                        min="0.1"
                        value={perDistVal}
                        onChange={(e) =>
                          setProdDrafts((prev) => ({
                            ...prev,
                            [p.id]: {
                              monthlyLimit: prev[p.id]?.monthlyLimit ?? String(defMonthly),
                              perDist: e.target.value,
                            },
                          }))
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950/80 border border-white/15 text-xs text-white focus:outline-none focus:border-cyan-400"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center justify-between text-xs pt-1">
                    <span className="text-cyan-300 font-semibold">
                      মাসিক: {defMonthly} {p.unit}
                    </span>
                    <span className="text-slate-300">
                      প্রতি বিতরণ: {defPerDist} {p.unit}
                    </span>
                  </div>
                )}
                {isAdmin && dirty && (
                  <button
                    type="button"
                    disabled={savingProdId === p.id}
                    onClick={() => handleSaveProductDefault(p)}
                    className="w-full flex items-center justify-center gap-1 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-emerald-200 text-[11px] font-semibold"
                  >
                    <Save className="w-3 h-3" />
                    {savingProdId === p.id ? 'সংরক্ষণ হচ্ছে...' : 'ডিফল্ট সংরক্ষণ করুন'}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Individual Beneficiary Lookup & Custom Limit / Special Quota */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left: Beneficiary Picker */}
        <div className="lg:col-span-4 glass-card-3d rounded-2xl p-4 space-y-3">
          <div className="font-bold text-white text-sm flex items-center gap-2">
            <UserCheck className="w-4 h-4 text-cyan-300" />
            গ্রাহক নির্বাচন করুন
          </div>
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="নাম, NID, কার্ড বা ওয়ার্ড..."
              className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-900/70 border border-white/10 text-xs text-white focus:outline-none focus:border-cyan-400"
            />
          </div>
          <div className="max-h-[380px] overflow-y-auto space-y-1.5 pr-1">
            {scopedBeneficiaries.slice(0, 60).map((b) => {
              const cfg = limitByNid.get(b.nidNumber);
              const selected = b.nidNumber === selectedNid;
              return (
                <button
                  key={b.nidNumber}
                  type="button"
                  onClick={() => {
                    setSelectedNid(b.nidNumber);
                    setEditingIndividual(false);
                  }}
                  className={`w-full text-left p-2.5 rounded-xl border transition text-xs ${
                    selected
                      ? 'bg-cyan-500/15 border-cyan-400/50 text-white'
                      : 'bg-slate-900/50 border-white/5 text-slate-300 hover:bg-white/5'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-semibold text-white truncate">{b.name}</span>
                    {cfg?.hasSpecialQuota ? (
                      <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-200 border border-amber-400/30 text-[10px] shrink-0">
                        স্পেশাল
                      </span>
                    ) : cfg ? (
                      <span className="px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-200 border border-cyan-400/30 text-[10px] shrink-0">
                        কাস্টম
                      </span>
                    ) : null}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-0.5 font-mono">
                    NID: {b.nidNumber} · {b.ward || 'সাধারণ'}
                  </div>
                </button>
              );
            })}
            {scopedBeneficiaries.length === 0 && (
              <div className="py-6 text-center text-xs text-slate-400">
                কোনো গ্রাহক পাওয়া যায়নি।
              </div>
            )}
          </div>
        </div>

        {/* Right: Eligibility & Custom Limit Editor */}
        <div className="lg:col-span-8 glass-card-3d rounded-2xl p-4 space-y-4">
          {!selectedBeneficiary || !eligibility ? (
            <div className="py-12 text-center space-y-2">
              <Scale className="w-8 h-8 text-slate-500 mx-auto" />
              <p className="text-sm text-slate-300 font-medium">
                বাম পাশ থেকে যেকোনো একজন গ্রাহক নির্বাচন করুন
              </p>
              <p className="text-xs text-slate-400">
                নির্বাচিত মাসের ({monthKey}) অনুমোদিত সীমা, গৃহীত পরিমাণ, অবশিষ্ট যোগ্যতা ও স্পেশাল কোটা এখানে দেখা যাবে।
              </p>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/10 pb-3">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h4 className="font-bold text-white text-base">{selectedBeneficiary.name}</h4>
                    {eligibility.hasSpecialQuota && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/20 text-amber-200 border border-amber-400/40 text-[11px] font-semibold">
                        <Award className="w-3 h-3" /> স্পেশাল কোটা সক্রিয়
                      </span>
                    )}
                    {selectedBeneficiary.status !== 'approved' && (
                      <span className="px-2 py-0.5 rounded-md bg-rose-500/20 text-rose-300 text-[11px]">
                        অননুমোদিত ({selectedBeneficiary.status})
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-400 mt-0.5">
                    NID: <span className="font-mono text-slate-200">{selectedBeneficiary.nidNumber}</span> · কার্ড: {selectedBeneficiary.cardNumber} · ওয়ার্ড: {selectedBeneficiary.ward || '—'} · মাস: <strong className="text-cyan-300">{monthKey}</strong>
                  </p>
                  {eligibility.specialQuotaReason && (
                    <p className="text-xs text-amber-200/90 mt-1">
                      স্পেশাল কোটার কারণ: {eligibility.specialQuotaReason}
                    </p>
                  )}
                </div>
                {isAdmin && (
                  <div className="flex items-center gap-2">
                    {!editingIndividual ? (
                      <button
                        type="button"
                        onClick={() => beginEditBeneficiary(selectedBeneficiary)}
                        className="btn-3d-blue px-3.5 py-1.5 rounded-xl text-xs font-semibold text-white inline-flex items-center gap-1.5"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        লিমিট / স্পেশাল কোটা সেট করুন
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setEditingIndividual(false)}
                        className="px-3 py-1.5 rounded-xl bg-white/5 text-xs text-slate-300 hover:bg-white/10"
                      >
                        বাতিল
                      </button>
                    )}
                    {selectedConfig && (
                      <button
                        type="button"
                        disabled={savingIndividual}
                        onClick={handleResetIndividualLimit}
                        className="px-2.5 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/30 text-rose-200 text-xs inline-flex items-center gap-1"
                        title="ডিফল্ট সীমায় ফিরিয়ে নিন"
                      >
                        <RotateCcw className="w-3.5 h-3.5" /> রিসেট
                      </button>
                    )}
                  </div>
                )}
              </div>

              {editingIndividual && isAdmin ? (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-900/60 border border-white/10 rounded-xl p-3">
                    <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={overrideMonthOnly}
                        onChange={(e) => setOverrideMonthOnly(e.target.checked)}
                        className="accent-cyan-400"
                      />
                      শুধুমাত্র {monthKey} মাসের জন্য প্রযোজ্য
                    </label>
                    <label className="flex items-center gap-2 text-xs text-amber-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={hasSpecialQuota}
                        onChange={(e) => setHasSpecialQuota(e.target.checked)}
                        className="accent-amber-400"
                      />
                      বিশেষ মানবিক / স্পেশাল কোটা চিহ্নিত করুন
                    </label>
                    <div className="sm:col-span-2">
                      <input
                        type="text"
                        value={specialQuotaReason}
                        onChange={(e) => setSpecialQuotaReason(e.target.value)}
                        maxLength={300}
                        placeholder="স্পেশাল কোটা বা কাস্টম লিমিটের কারণ (যেমন: বড় পরিবার / প্রতিবন্ধী / জরুরি সহায়তা)..."
                        className="w-full px-3 py-1.5 rounded-lg bg-slate-950/80 border border-white/15 text-xs text-white focus:outline-none focus:border-amber-400"
                      />
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left border-collapse min-w-[520px]">
                      <thead>
                        <tr className="border-b border-white/10 text-slate-400">
                          <th className="py-2 px-2">পণ্য</th>
                          <th className="py-2 px-2">মাসিক মূল সীমা</th>
                          <th className="py-2 px-2">স্পেশাল কোটা (+)</th>
                          <th className="py-2 px-2">প্রতি বিতরণে সীমা</th>
                          <th className="py-2 px-2 text-right">মোট অনুমোদিত</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/5">
                        {activeProducts.map((p) => {
                          const d = individualDraft[p.id] || {
                            monthlyLimit: String(p.monthlyLimit ?? (p.unitPerBeneficiary || 1) * monthlyFrequency),
                            perDistributionLimit: String(p.unitPerBeneficiary ?? 1),
                            specialQuota: '0',
                          };
                          const totalAllowed =
                            Math.round(
                              ((Number(d.monthlyLimit) || 0) + (Number(d.specialQuota) || 0)) * 100
                            ) / 100;
                          return (
                            <tr key={p.id}>
                              <td className="py-2 px-2 text-white font-medium">
                                {p.name} ({p.unit})
                              </td>
                              <td className="py-2 px-2">
                                <input
                                  type="number"
                                  step="0.5"
                                  min="0"
                                  value={d.monthlyLimit}
                                  onChange={(e) =>
                                    setIndividualDraft((prev) => ({
                                      ...prev,
                                      [p.id]: { ...d, monthlyLimit: e.target.value },
                                    }))
                                  }
                                  className="w-24 px-2 py-1 rounded-lg bg-slate-950/80 border border-white/15 text-white"
                                />
                              </td>
                              <td className="py-2 px-2">
                                <input
                                  type="number"
                                  step="0.5"
                                  min="0"
                                  value={d.specialQuota}
                                  onChange={(e) =>
                                    setIndividualDraft((prev) => ({
                                      ...prev,
                                      [p.id]: { ...d, specialQuota: e.target.value },
                                    }))
                                  }
                                  className="w-24 px-2 py-1 rounded-lg bg-slate-950/80 border border-amber-400/30 text-amber-200"
                                />
                              </td>
                              <td className="py-2 px-2">
                                <input
                                  type="number"
                                  step="0.5"
                                  min="0.1"
                                  value={d.perDistributionLimit}
                                  onChange={(e) =>
                                    setIndividualDraft((prev) => ({
                                      ...prev,
                                      [p.id]: { ...d, perDistributionLimit: e.target.value },
                                    }))
                                  }
                                  className="w-24 px-2 py-1 rounded-lg bg-slate-950/80 border border-white/15 text-white"
                                />
                              </td>
                              <td className="py-2 px-2 text-right font-bold text-emerald-300">
                                {totalAllowed} {p.unit}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      disabled={savingIndividual}
                      onClick={handleSaveIndividualLimit}
                      className="btn-3d-emerald px-4 py-2 rounded-xl text-xs font-semibold text-white inline-flex items-center gap-1.5"
                    >
                      <Save className="w-3.5 h-3.5" />
                      {savingIndividual ? 'সংরক্ষণ হচ্ছে...' : 'ব্যক্তিগত লিমিট সংরক্ষণ করুন'}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left border-collapse min-w-[540px]">
                    <thead>
                      <tr className="border-b border-white/10 text-slate-400">
                        <th className="py-2 px-2">পণ্য</th>
                        <th className="py-2 px-2 text-right">মাসিক সীমা</th>
                        <th className="py-2 px-2 text-right">স্পেশাল</th>
                        <th className="py-2 px-2 text-right">মোট অনুমোদিত</th>
                        <th className="py-2 px-2 text-right">ইতিমধ্যে গৃহীত</th>
                        <th className="py-2 px-2 text-right">অবশিষ্ট যোগ্যতা</th>
                        <th className="py-2 px-2">অগ্রগতি</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {eligibility.rows.map((row) => {
                        const pct =
                          row.allowedMonthly > 0
                            ? Math.min(100, Math.round((row.alreadyReceived / row.allowedMonthly) * 100))
                            : 100;
                        const exhausted = row.remainingBefore <= 0;
                        return (
                          <tr key={row.productId} className="hover:bg-white/[0.03]">
                            <td className="py-2.5 px-2 text-white font-medium">
                              {row.productName}
                              <span className="block text-[10px] text-slate-400">
                                প্রতি বিতরণে সর্বোচ্চ: {row.perDistributionLimit} {row.unit}
                              </span>
                            </td>
                            <td className="py-2.5 px-2 text-right text-slate-300">
                              {row.overrideMonthlyLimit ?? row.baseMonthlyLimit} {row.unit}
                            </td>
                            <td className="py-2.5 px-2 text-right text-amber-300">
                              {row.specialQuota > 0 ? `+${row.specialQuota}` : '—'}
                            </td>
                            <td className="py-2.5 px-2 text-right text-cyan-300 font-semibold">
                              {row.allowedMonthly} {row.unit}
                            </td>
                            <td className="py-2.5 px-2 text-right text-rose-300 font-semibold">
                              {row.alreadyReceived} {row.unit}
                            </td>
                            <td
                              className={`py-2.5 px-2 text-right font-bold ${
                                exhausted ? 'text-rose-400' : 'text-emerald-300'
                              }`}
                            >
                              {row.remainingBefore} {row.unit}
                            </td>
                            <td className="py-2.5 px-2 w-28">
                              <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                                <div
                                  className={`h-full ${
                                    exhausted
                                      ? 'bg-rose-500'
                                      : pct >= 75
                                        ? 'bg-amber-400'
                                        : 'bg-emerald-400'
                                  }`}
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                              <div className="text-[10px] mt-0.5 flex items-center gap-1 text-slate-400">
                                {exhausted ? (
                                  <span className="text-rose-300 inline-flex items-center gap-0.5">
                                    <AlertCircle className="w-2.5 h-2.5" /> সীমা পূর্ণ
                                  </span>
                                ) : (
                                  <span className="text-emerald-300 inline-flex items-center gap-0.5">
                                    <CheckCircle2 className="w-2.5 h-2.5" /> যোগ্য ({pct}%)
                                  </span>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Custom Limits / Special Quotas List */}
      {scopedCustomConfigs.length > 0 && (
        <div className="glass-card-3d rounded-2xl p-4 space-y-2.5">
          <h4 className="font-bold text-white text-sm flex items-center gap-2">
            <Award className="w-4 h-4 text-amber-300" />
            কাস্টম লিমিট ও স্পেশাল কোটাপ্রাপ্ত গ্রাহক ({scopedCustomConfigs.length} জন)
          </h4>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
            {scopedCustomConfigs.map((cfg) => (
              <button
                key={cfg.nidNumber}
                type="button"
                onClick={() => {
                  setSelectedNid(cfg.nidNumber);
                  setEditingIndividual(false);
                }}
                className="text-left rounded-xl p-3 bg-slate-900/60 border border-white/10 hover:border-amber-400/40 transition text-xs space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-white truncate">{cfg.beneficiaryName}</span>
                  {cfg.hasSpecialQuota && (
                    <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-200 border border-amber-400/30 text-[10px]">
                      স্পেশাল কোটা
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-slate-400 font-mono">
                  NID: {cfg.nidNumber} · {cfg.monthKey ? `মাস: ${cfg.monthKey}` : 'নিয়মিত'}
                </div>
                {cfg.specialQuotaReason && (
                  <div className="text-[11px] text-amber-200/80 truncate">
                    {cfg.specialQuotaReason}
                  </div>
                )}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
