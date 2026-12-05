import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownCircle,
  ArrowUpCircle,
  Bell,
  Boxes,
  CheckCircle2,
  ClipboardList,
  Download,
  FileSpreadsheet,
  History,
  Lock,
  MinusCircle,
  Package,
  PlusCircle,
  Search,
  Settings2,
  SlidersHorizontal,
  Unlock,
  X,
} from 'lucide-react';
import type {
  DistributionRecord,
  DistributionSchedule,
  Product,
  StockLog,
  StockMovementType,
} from '../types';
import {
  computeProductStockMetrics,
  exportRowsToCsv,
  recordStockMovement,
  updateProductAlertAndLimit,
} from '../services/inventoryLimitService';
import { formatTimestamp } from '../utils/helpers';

interface StockManagementPanelProps {
  actorRole: 'admin' | 'sub_admin';
  actorEmail: string;
  products: Product[];
  stockLogs: StockLog[];
  schedules: DistributionSchedule[];
  distributions: DistributionRecord[];
  restrictedWard?: string;
  onRefreshInventory?: () => void;
  onOpenScanner?: () => void;
  onNotify?: (type: 'success' | 'error', text: string) => void;
}

type SubTab = 'overview' | 'ledger' | 'product_report' | 'distribution_report';
type ModalMode = 'purchase' | 'stock_in' | 'adjustment' | 'distribution_deduct' | 'threshold';

const MOVEMENT_META: Record<
  StockMovementType,
  { label: string; cls: string; signHint: string }
> = {
  purchase: {
    label: 'ক্রয় / স্টক এন্ট্রি',
    cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30',
    signHint: '+',
  },
  stock_in: {
    label: 'স্টক সংযোজন',
    cls: 'bg-cyan-500/15 text-cyan-300 border-cyan-400/30',
    signHint: '+',
  },
  distribution_deduct: {
    label: 'বিতরণ কর্তন',
    cls: 'bg-rose-500/15 text-rose-300 border-rose-400/30',
    signHint: '−',
  },
  adjustment: {
    label: 'স্টক সমন্বয়',
    cls: 'bg-amber-500/15 text-amber-300 border-amber-400/30',
    signHint: '±',
  },
  reservation: {
    label: 'স্টক রিজার্ভ',
    cls: 'bg-indigo-500/15 text-indigo-300 border-indigo-400/30',
    signHint: '🔒',
  },
  reservation_release: {
    label: 'রিজার্ভ মুক্ত',
    cls: 'bg-teal-500/15 text-teal-300 border-teal-400/30',
    signHint: '🔓',
  },
};

function formatDateDisplay(log: StockLog): string {
  if (log.createdAt?.toDate) {
    return formatTimestamp(log.createdAt);
  }
  if (log.createdAtIso) {
    try {
      return new Date(log.createdAtIso).toLocaleString('bn-BD', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return log.createdAtIso;
    }
  }
  return '—';
}

export const StockManagementPanel: React.FC<StockManagementPanelProps> = ({
  actorRole,
  actorEmail,
  products,
  stockLogs,
  schedules,
  distributions,
  restrictedWard,
  onRefreshInventory,
  onOpenScanner,
  onNotify,
}) => {
  const isAdmin = actorRole === 'admin';
  const [subTab, setSubTab] = useState<SubTab>('overview');
  const [searchLedger, setSearchLedger] = useState('');
  const [filterProduct, setFilterProduct] = useState<string>('all');
  const [filterType, setFilterType] = useState<string>('all');

  // Action modal state
  const [modalMode, setModalMode] = useState<ModalMode | null>(null);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [qtyInput, setQtyInput] = useState('');
  const [adjustDirection, setAdjustDirection] = useState<'add' | 'sub'>('add');
  const [supplierInput, setSupplierInput] = useState('');
  const [wardInput, setWardInput] = useState(restrictedWard || '');
  const [scheduleIdInput, setScheduleIdInput] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [minAlertInput, setMinAlertInput] = useState('20');
  const [monthlyLimitInput, setMonthlyLimitInput] = useState('4');
  const [perDistInput, setPerDistInput] = useState('1');
  const [saving, setSaving] = useState(false);
  const [localError, setLocalError] = useState('');

  const productMetricsList = useMemo(
    () =>
      products.map((p) => ({
        product: p,
        metrics: computeProductStockMetrics(p),
      })),
    [products]
  );

  const totals = useMemo(() => {
    let received = 0;
    let distributed = 0;
    let adjustments = 0;
    let available = 0;
    let reserved = 0;
    let lowCount = 0;
    let outCount = 0;
    productMetricsList.forEach(({ metrics }) => {
      received += metrics.received;
      distributed += metrics.distributed;
      adjustments += metrics.adjustments;
      available += metrics.available;
      reserved += metrics.reserved;
      if (metrics.isOutOfStock) outCount += 1;
      else if (metrics.isLowStock) lowCount += 1;
    });
    return {
      received: Math.round(received * 100) / 100,
      distributed: Math.round(distributed * 100) / 100,
      adjustments: Math.round(adjustments * 100) / 100,
      available: Math.round(available * 100) / 100,
      reserved: Math.round(reserved * 100) / 100,
      freeAvailable: Math.max(0, Math.round((available - reserved) * 100) / 100),
      lowCount,
      outCount,
    };
  }, [productMetricsList]);

  const alertProducts = useMemo(
    () => productMetricsList.filter((item) => item.metrics.isOutOfStock || item.metrics.isLowStock),
    [productMetricsList]
  );

  const visibleLogs = useMemo(() => {
    const q = searchLedger.trim().toLowerCase();
    return stockLogs.filter((log) => {
      if (!isAdmin && restrictedWard) {
        if (log.ward && log.ward.trim() !== restrictedWard.trim()) return false;
      }
      if (filterProduct !== 'all' && log.productId !== filterProduct) return false;
      if (filterType !== 'all' && log.type !== filterType) return false;
      if (q) {
        const hay = [
          log.referenceId,
          log.productName,
          log.ward,
          log.supplierOrSource,
          log.note,
          log.scheduleTitle,
          log.createdBy,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [stockLogs, isAdmin, restrictedWard, filterProduct, filterType, searchLedger]);

  const distributionStockRows = useMemo(() => {
    const prodMap = new Map(products.map((p) => [p.id, p]));
    const filteredSchedules =
      !isAdmin && restrictedWard
        ? schedules.filter((s) => !s.ward || s.ward === restrictedWard)
        : schedules;

    return filteredSchedules.map((sch) => {
      const schDists = distributions.filter((d) => d.scheduleId === sch.id);
      const count = schDists.length;
      const itemBreakdown = (sch.items || []).map((it) => {
        const prod = prodMap.get(it.productId);
        const perUser = Number(it.quantity ?? prod?.unitPerBeneficiary ?? 1);
        let actualDistributed = 0;
        schDists.forEach((d) => {
          const found = d.deliveredItems?.find((di) => di.productId === it.productId);
          actualDistributed += found ? Number(found.quantity || 0) : perUser;
        });
        const rsv = sch.reservedStock?.find((r) => r.productId === it.productId)?.reservedQty || 0;
        const availNow = prod ? computeProductStockMetrics(prod).available : 0;
        return {
          productId: it.productId,
          name: it.name,
          unit: it.unit,
          perUser,
          reserved: rsv,
          distributed: Math.round(actualDistributed * 100) / 100,
          requiredForRemaining:
            sch.expectedBeneficiaries && sch.expectedBeneficiaries > count
              ? Math.round((sch.expectedBeneficiaries - count) * perUser * 100) / 100
              : 0,
          availNow,
        };
      });
      return {
        schedule: sch,
        beneficiaryCount: count,
        itemBreakdown,
      };
    });
  }, [schedules, distributions, products, isAdmin, restrictedWard]);

  const openModal = (mode: ModalMode, product: Product) => {
    const metrics = computeProductStockMetrics(product);
    setModalMode(mode);
    setSelectedProduct(product);
    setQtyInput('');
    setAdjustDirection('add');
    setSupplierInput('');
    setWardInput(restrictedWard || '');
    setScheduleIdInput('');
    setNoteInput('');
    setMinAlertInput(String(metrics.minAlert));
    setMonthlyLimitInput(
      String(product.monthlyLimit ?? Math.max(1, (product.unitPerBeneficiary || 1) * 2))
    );
    setPerDistInput(String(product.unitPerBeneficiary ?? 1));
    setLocalError('');
  };

  const closeModal = () => {
    setModalMode(null);
    setSelectedProduct(null);
    setLocalError('');
  };

  const handleModalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProduct || !modalMode) return;
    setLocalError('');

    if (modalMode === 'threshold') {
      const minA = Number(minAlertInput);
      const monL = Number(monthlyLimitInput);
      const perD = Number(perDistInput);
      if (!Number.isFinite(minA) || minA < 0) {
        setLocalError('সঠিক ন্যূনতম সতর্কতা সীমা দিন (০ বা তার বেশি)।');
        return;
      }
      if (!Number.isFinite(monL) || monL < 0) {
        setLocalError('সঠিক মাসিক লিমিট দিন।');
        return;
      }
      if (!Number.isFinite(perD) || perD <= 0) {
        setLocalError('প্রতি বিতরণে পণ্যের পরিমাণ ০-এর বেশি হতে হবে।');
        return;
      }
      setSaving(true);
      try {
        await updateProductAlertAndLimit({
          product: selectedProduct,
          minStockAlert: minA,
          monthlyLimit: monL,
          unitPerBeneficiary: perD,
          actorEmail,
        });
        onRefreshInventory?.();
        onNotify?.('success', `${selectedProduct.name}-এর সতর্কতা ও লিমিট আপডেট হয়েছে।`);
        closeModal();
      } catch (err) {
        setLocalError(err instanceof Error ? err.message : 'আপডেট করা যায়নি।');
      } finally {
        setSaving(false);
      }
      return;
    }

    const rawQty = Number(qtyInput);
    if (!Number.isFinite(rawQty) || rawQty <= 0) {
      setLocalError('সঠিক ধনাত্মক পরিমাণ লিখুন।');
      return;
    }
    if (modalMode === 'adjustment' && !noteInput.trim()) {
      setLocalError('স্টক সমন্বয়ের (Adjustment) জন্য কারণ উল্লেখ করা বাধ্যতামূলক।');
      return;
    }

    const signedQty =
      modalMode === 'adjustment' && adjustDirection === 'sub' ? -rawQty : rawQty;
    const chosenSchedule = schedules.find((s) => s.id === scheduleIdInput);

    setSaving(true);
    try {
      const result = await recordStockMovement({
        product: selectedProduct,
        type: modalMode,
        quantity: signedQty,
        supplierOrSource: supplierInput.trim() || undefined,
        ward: wardInput.trim() || undefined,
        scheduleId: chosenSchedule?.id,
        scheduleTitle: chosenSchedule?.title,
        note: noteInput.trim() || undefined,
        actorEmail,
        actorRole,
      });
      onRefreshInventory?.();
      onNotify?.(
        'success',
        `স্টক আপডেট সফল (রেফ: ${result.referenceId}) · অবশিষ্ট: ${result.balanceAfter} ${selectedProduct.unit}${result.lowStockTriggered ? ' (লো-স্টক সতর্কতা!)' : ''}`
      );
      closeModal();
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'স্টক আপডেট ব্যর্থ হয়েছে।');
    } finally {
      setSaving(false);
    }
  };

  const handleExportProductCsv = () => {
    const headers = [
      'পণ্যের নাম',
      'একক',
      'ন্যায্যমূল্য (টাকা)',
      'মোট প্রাপ্ত / ক্রয়',
      'মোট বিতরণ',
      'সমন্বয় (+/-)',
      'বর্তমান উপলব্ধ স্টক',
      'রিজার্ভ স্টক',
      'ফ্রি স্টক',
      'ন্যূনতম সতর্কতা সীমা',
      'ডিফল্ট মাসিক লিমিট',
      'অবস্থা',
    ];
    const rows = productMetricsList.map(({ product, metrics }) => [
      product.name,
      product.unit,
      product.fairPrice,
      metrics.received,
      metrics.distributed,
      metrics.adjustments,
      metrics.available,
      metrics.reserved,
      metrics.freeAvailable,
      metrics.minAlert,
      product.monthlyLimit ?? (product.unitPerBeneficiary || 1) * 2,
      metrics.isOutOfStock ? 'স্টক শেষ' : metrics.isLowStock ? 'লো-স্টক' : 'পর্যাপ্ত',
    ]);
    exportRowsToCsv(
      `tcb-product-inventory-${new Date().toISOString().slice(0, 10)}.csv`,
      headers,
      rows
    );
  };

  const handleExportDistributionCsv = () => {
    const headers = [
      'সময়সূচি',
      'তারিখ',
      'ওয়ার্ড',
      'অবস্থা',
      'বিতরণ সম্পন্ন (জন)',
      'পণ্য',
      'একক',
      'জনপ্রতি',
      'রিজার্ভ',
      'মোট বিতরণকৃত',
      'রিজার্ভ স্ট্যাটাস',
    ];
    const rows: Array<Array<string | number>> = [];
    distributionStockRows.forEach(({ schedule, beneficiaryCount, itemBreakdown }) => {
      const schStatus =
        schedule.status === 'cancelled'
          ? 'বাতিল'
          : schedule.status === 'completed'
            ? 'সম্পন্ন'
            : 'সক্রিয়';
      const rsvStatus = !schedule.reservedStock?.length
        ? 'রিজার্ভ নেই'
        : schedule.reservationReleased
          ? 'মুক্ত করা হয়েছে'
          : 'সক্রিয় রিজার্ভ';
      itemBreakdown.forEach((it) => {
        rows.push([
          schedule.title,
          schedule.distributionDate,
          schedule.ward || 'সকল ওয়ার্ড',
          schStatus,
          beneficiaryCount,
          it.name,
          it.unit,
          it.perUser,
          it.reserved,
          it.distributed,
          rsvStatus,
        ]);
      });
    });
    exportRowsToCsv(
      `tcb-distribution-stock-${new Date().toISOString().slice(0, 10)}.csv`,
      headers,
      rows
    );
  };

  const previewModalStock = useMemo(() => {
    if (!selectedProduct || !modalMode || modalMode === 'threshold') return null;
    const metrics = computeProductStockMetrics(selectedProduct);
    const rawQty = Number(qtyInput);
    if (!Number.isFinite(rawQty) || rawQty <= 0) return { cur: metrics.available, next: metrics.available };
    let delta = rawQty;
    if (modalMode === 'distribution_deduct') delta = -rawQty;
    if (modalMode === 'adjustment' && adjustDirection === 'sub') delta = -rawQty;
    return {
      cur: metrics.available,
      next: Math.round((metrics.available + delta) * 100) / 100,
    };
  }, [selectedProduct, modalMode, qtyInput, adjustDirection]);

  return (
    <div className="space-y-4">
      {/* Header Banner */}
      <div className="glass-card-3d glass-card-emerald rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-emerald-300 font-bold text-base sm:text-lg">
            <Boxes className="w-5 h-5" />
            <span>
              {isAdmin
                ? 'সম্পূর্ণ স্টক ও ইনভেন্টরি ম্যানেজমেন্ট সিস্টেম'
                : `নির্ধারিত এলাকার স্টক ও ইনভেন্টরি (${restrictedWard || 'সকল ওয়ার্ড'})`}
            </span>
          </div>
          <p className="text-xs text-slate-300/80 mt-1">
            সূত্র: উপলব্ধ স্টক = মোট প্রাপ্ত (ক্রয়/বরাদ্দ) − মোট বিতরণ + বৈধ সমন্বয়। স্টক কখনো ঋণাত্মক (Negative) হতে পারবে না এবং প্রতিটি লেনদেনের ইউনিক রেফারেন্স আইডি সংরক্ষিত থাকে।
          </p>
        </div>
        {!isAdmin && onOpenScanner && (
          <button
            type="button"
            onClick={onOpenScanner}
            className="btn-3d-emerald px-4 py-2 rounded-xl text-xs font-semibold text-white shrink-0"
          >
            অনুমোদিত বিতরণ (QR স্ক্যান)
          </button>
        )}
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="glass-card-3d rounded-xl p-3.5 border border-cyan-500/20">
          <div className="text-[11px] text-slate-400">মোট প্রাপ্ত / ক্রয়</div>
          <div className="text-xl font-bold text-cyan-300 mt-1">{totals.received}</div>
          <div className="text-[10px] text-slate-400">সকল পণ্যের একক</div>
        </div>
        <div className="glass-card-3d rounded-xl p-3.5 border border-rose-500/20">
          <div className="text-[11px] text-slate-400">মোট বিতরণকৃত</div>
          <div className="text-xl font-bold text-rose-300 mt-1">{totals.distributed}</div>
          <div className="text-[10px] text-slate-400">অটো + ম্যানুয়াল</div>
        </div>
        <div className="glass-card-3d rounded-xl p-3.5 border border-amber-500/20">
          <div className="text-[11px] text-slate-400">নিট সমন্বয় (±)</div>
          <div className="text-xl font-bold text-amber-300 mt-1">
            {totals.adjustments > 0 ? `+${totals.adjustments}` : totals.adjustments}
          </div>
          <div className="text-[10px] text-slate-400">বৈধ অ্যাডজাস্টমেন্ট</div>
        </div>
        <div className="glass-card-3d rounded-xl p-3.5 border border-emerald-500/30 bg-emerald-500/5">
          <div className="text-[11px] text-emerald-300/90">অবশিষ্ট উপলব্ধ স্টক</div>
          <div className="text-xl font-bold text-emerald-300 mt-1">{totals.available}</div>
          <div className="text-[10px] text-slate-400">ফ্রি: {totals.freeAvailable}</div>
        </div>
        <div className="glass-card-3d rounded-xl p-3.5 border border-indigo-500/20">
          <div className="text-[11px] text-slate-400">রিজার্ভ স্টক</div>
          <div className="text-xl font-bold text-indigo-300 mt-1">{totals.reserved}</div>
          <div className="text-[10px] text-slate-400">চলমান সময়সূচির জন্য</div>
        </div>
        <div className="glass-card-3d rounded-xl p-3.5 border border-orange-500/25">
          <div className="text-[11px] text-slate-400">লো / শেষ স্টক</div>
          <div className="text-xl font-bold text-orange-300 mt-1">
            {totals.lowCount + totals.outCount}
          </div>
          <div className="text-[10px] text-slate-400">
            শেষ: {totals.outCount} · কম: {totals.lowCount}
          </div>
        </div>
      </div>

      {/* Low Stock Alert Banner */}
      {alertProducts.length > 0 && (
        <div className="rounded-2xl border border-amber-400/40 bg-amber-500/10 p-3.5 sm:p-4 space-y-2">
          <div className="flex items-center gap-2 text-amber-300 font-semibold text-sm">
            <Bell className="w-4 h-4 shrink-0" />
            <span>লো-স্টক সতর্কতা ({alertProducts.length}টি পণ্য ন্যূনতম সীমার নিচে বা শেষ)</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {alertProducts.map(({ product, metrics }) => (
              <div
                key={product.id}
                className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-900/70 border border-amber-400/30 text-xs"
              >
                <AlertTriangle
                  className={`w-3.5 h-3.5 ${metrics.isOutOfStock ? 'text-rose-400' : 'text-amber-300'}`}
                />
                <span className="text-white font-medium">{product.name}:</span>
                <span className={metrics.isOutOfStock ? 'text-rose-300 font-bold' : 'text-amber-200 font-semibold'}>
                  {metrics.available} {product.unit}
                </span>
                <span className="text-slate-400 text-[11px]">(সীমা: {metrics.minAlert})</span>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => openModal('purchase', product)}
                    className="ml-1 px-2 py-0.5 rounded-lg bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30 border border-emerald-400/30 text-[11px] font-medium"
                  >
                    + স্টক দিন
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Sub-Tabs */}
      <div className="flex flex-wrap gap-2">
        {[
          { id: 'overview' as SubTab, label: 'ইনভেন্টরি ওভারভিউ', icon: Package },
          { id: 'ledger' as SubTab, label: `স্টক ইতিহাস (${visibleLogs.length})`, icon: History },
          { id: 'product_report' as SubTab, label: 'পণ্য-ভিত্তিক রিপোর্ট', icon: FileSpreadsheet },
          { id: 'distribution_report' as SubTab, label: 'বিতরণ-ভিত্তিক রিপোর্ট', icon: ClipboardList },
        ].map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border transition ${
                active
                  ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/50 shadow-sm'
                  : 'bg-slate-900/60 text-slate-300 border-white/10 hover:bg-white/5'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* SUB-TAB 1: Overview */}
      {subTab === 'overview' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
          {productMetricsList.length === 0 ? (
            <div className="col-span-full glass-card-3d rounded-2xl p-8 text-center text-sm text-slate-400">
              এখনো কোনো পণ্য যুক্ত করা হয়নি।
            </div>
          ) : (
            productMetricsList.map(({ product, metrics }) => {
              const denom = Math.max(metrics.received + Math.max(0, metrics.adjustments), metrics.available, 1);
              const pct = Math.min(100, Math.round((metrics.available / denom) * 100));
              const wardQty =
                restrictedWard && product.wardStock
                  ? product.wardStock[restrictedWard]
                  : undefined;

              return (
                <div
                  key={product.id}
                  className={`glass-card-3d rounded-2xl p-4 border space-y-3 ${
                    metrics.isOutOfStock
                      ? 'border-rose-500/40'
                      : metrics.isLowStock
                        ? 'border-amber-400/40'
                        : 'border-white/10'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h4 className="font-bold text-white text-sm sm:text-base">{product.name}</h4>
                        <span className="text-[11px] px-2 py-0.5 rounded-md bg-white/5 text-slate-300 border border-white/10">
                          {product.fairPrice} ৳ / {product.unit}
                        </span>
                        {metrics.isOutOfStock ? (
                          <span className="text-[11px] px-2 py-0.5 rounded-md bg-rose-500/20 text-rose-300 border border-rose-400/30 font-semibold">
                            স্টক শেষ
                          </span>
                        ) : metrics.isLowStock ? (
                          <span className="text-[11px] px-2 py-0.5 rounded-md bg-amber-500/20 text-amber-200 border border-amber-400/30 font-semibold">
                            লো-স্টক
                          </span>
                        ) : (
                          <span className="text-[11px] px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300 border border-emerald-400/25">
                            পর্যাপ্ত
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-400 mt-1">
                        ন্যূনতম সতর্কতা: {metrics.minAlert} {product.unit} · প্রতি বিতরণ: {product.unitPerBeneficiary ?? 1} {product.unit} · মাসিক লিমিট: {product.monthlyLimit ?? (product.unitPerBeneficiary || 1) * 2} {product.unit}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-lg font-extrabold text-emerald-300">
                        {metrics.available} <span className="text-xs font-normal text-slate-300">{product.unit}</span>
                      </div>
                      <div className="text-[10px] text-slate-400">
                        ফ্রি: {metrics.freeAvailable} · রিজার্ভ: {metrics.reserved}
                      </div>
                    </div>
                  </div>

                  {/* Progress Bar */}
                  <div className="space-y-1">
                    <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full transition-all ${
                          metrics.isOutOfStock
                            ? 'bg-rose-500'
                            : metrics.isLowStock
                              ? 'bg-amber-400'
                              : 'bg-emerald-400'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <div className="grid grid-cols-4 gap-1.5 text-[11px] pt-1">
                      <div className="bg-slate-900/60 rounded-lg px-2 py-1 border border-white/5">
                        <span className="text-slate-400 block text-[10px]">মোট প্রাপ্ত</span>
                        <span className="text-cyan-300 font-semibold">{metrics.received}</span>
                      </div>
                      <div className="bg-slate-900/60 rounded-lg px-2 py-1 border border-white/5">
                        <span className="text-slate-400 block text-[10px]">বিতরণ</span>
                        <span className="text-rose-300 font-semibold">−{metrics.distributed}</span>
                      </div>
                      <div className="bg-slate-900/60 rounded-lg px-2 py-1 border border-white/5">
                        <span className="text-slate-400 block text-[10px]">সমন্বয়</span>
                        <span className="text-amber-300 font-semibold">
                          {metrics.adjustments >= 0 ? `+${metrics.adjustments}` : metrics.adjustments}
                        </span>
                      </div>
                      <div className="bg-slate-900/60 rounded-lg px-2 py-1 border border-emerald-400/20">
                        <span className="text-slate-400 block text-[10px]">অবশিষ্ট</span>
                        <span className="text-emerald-300 font-bold">{metrics.available}</span>
                      </div>
                    </div>
                  </div>

                  {/* Ward allocation breakdown */}
                  {wardQty !== undefined && (
                    <div className="text-xs px-2.5 py-1.5 rounded-lg bg-cyan-500/10 border border-cyan-400/20 text-cyan-200">
                      আপনার এলাকা ({restrictedWard}) রেকর্ডকৃত স্টক: <strong>{wardQty} {product.unit}</strong>
                    </div>
                  )}
                  {isAdmin && product.wardStock && Object.keys(product.wardStock).length > 0 && (
                    <div className="flex flex-wrap gap-1.5 text-[11px]">
                      {Object.entries(product.wardStock).map(([w, q]) => (
                        <span
                          key={w}
                          className="px-2 py-0.5 rounded-md bg-slate-900/70 border border-white/10 text-slate-300"
                        >
                          {w}: <strong className="text-cyan-300">{q}</strong>
                        </span>
                      ))}
                    </div>
                  )}

                  {/* Admin Action Buttons */}
                  {isAdmin && (
                    <div className="flex flex-wrap gap-1.5 pt-1 border-t border-white/10">
                      <button
                        type="button"
                        onClick={() => openModal('purchase', product)}
                        className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 border border-emerald-400/30 text-[11px] font-semibold"
                      >
                        <PlusCircle className="w-3.5 h-3.5" /> ক্রয় / এন্ট্রি
                      </button>
                      <button
                        type="button"
                        onClick={() => openModal('stock_in', product)}
                        className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-200 border border-cyan-400/30 text-[11px] font-semibold"
                      >
                        <ArrowUpCircle className="w-3.5 h-3.5" /> স্টক যোগ
                      </button>
                      <button
                        type="button"
                        onClick={() => openModal('adjustment', product)}
                        className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 border border-amber-400/30 text-[11px] font-semibold"
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5" /> সমন্বয় (±)
                      </button>
                      <button
                        type="button"
                        onClick={() => openModal('distribution_deduct', product)}
                        className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 border border-rose-400/30 text-[11px] font-semibold"
                      >
                        <MinusCircle className="w-3.5 h-3.5" /> বিতরণ কর্তন
                      </button>
                      <button
                        type="button"
                        onClick={() => openModal('threshold', product)}
                        className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-slate-200 border border-white/15 text-[11px] font-medium ml-auto"
                      >
                        <Settings2 className="w-3.5 h-3.5" /> সতর্কতা / লিমিট
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* SUB-TAB 2: Stock History Ledger */}
      {subTab === 'ledger' && (
        <div className="glass-card-3d rounded-2xl p-4 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchLedger}
                onChange={(e) => setSearchLedger(e.target.value)}
                placeholder="রেফারেন্স আইডি, পণ্য, ওয়ার্ড, উৎস..."
                className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-900/70 border border-white/10 text-xs text-white focus:outline-none focus:border-emerald-400/60"
              />
            </div>
            <select
              value={filterProduct}
              onChange={(e) => setFilterProduct(e.target.value)}
              className="px-3 py-2 rounded-xl bg-slate-900/70 border border-white/10 text-xs text-white focus:outline-none focus:border-emerald-400/60"
            >
              <option value="all">সকল পণ্য</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <select
              value={filterType}
              onChange={(e) => setFilterType(e.target.value)}
              className="px-3 py-2 rounded-xl bg-slate-900/70 border border-white/10 text-xs text-white focus:outline-none focus:border-emerald-400/60"
            >
              <option value="all">সকল লেনদেনের ধরন</option>
              {Object.entries(MOVEMENT_META).map(([k, v]) => (
                <option key={k} value={k}>
                  {v.label}
                </option>
              ))}
            </select>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse min-w-[760px]">
              <thead>
                <tr className="border-b border-white/10 text-slate-400">
                  <th className="py-2 px-2">তারিখ ও সময়</th>
                  <th className="py-2 px-2">রেফারেন্স আইডি</th>
                  <th className="py-2 px-2">পণ্য</th>
                  <th className="py-2 px-2">ধরন</th>
                  <th className="py-2 px-2 text-right">পরিমাণ</th>
                  <th className="py-2 px-2 text-right">অবশিষ্ট</th>
                  <th className="py-2 px-2">ওয়ার্ড / উৎস</th>
                  <th className="py-2 px-2">মন্তব্য</th>
                  <th className="py-2 px-2">সম্পাদনাকারী</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {visibleLogs.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-8 text-center text-slate-400">
                      কোনো স্টক লেনদেন পাওয়া যায়নি।
                    </td>
                  </tr>
                ) : (
                  visibleLogs.slice(0, 150).map((log) => {
                    const meta = MOVEMENT_META[log.type] || MOVEMENT_META.stock_in;
                    const isNeg = log.quantity < 0 || log.type === 'distribution_deduct';
                    const displayQty =
                      log.type === 'reservation' || log.type === 'reservation_release'
                        ? `${Math.abs(log.quantity)}`
                        : isNeg
                          ? `−${Math.abs(log.quantity)}`
                          : `+${Math.abs(log.quantity)}`;
                    return (
                      <tr key={log.id} className="hover:bg-white/[0.03]">
                        <td className="py-2 px-2 text-slate-300 whitespace-nowrap">
                          {formatDateDisplay(log)}
                        </td>
                        <td className="py-2 px-2 font-mono text-[11px] text-cyan-300 whitespace-nowrap">
                          {log.referenceId || log.id.slice(0, 12)}
                        </td>
                        <td className="py-2 px-2 text-white font-medium">{log.productName}</td>
                        <td className="py-2 px-2 whitespace-nowrap">
                          <span className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold ${meta.cls}`}>
                            {meta.label}
                          </span>
                        </td>
                        <td
                          className={`py-2 px-2 text-right font-bold whitespace-nowrap ${
                            log.type === 'reservation'
                              ? 'text-indigo-300'
                              : log.type === 'reservation_release'
                                ? 'text-teal-300'
                                : isNeg
                                  ? 'text-rose-300'
                                  : 'text-emerald-300'
                          }`}
                        >
                          {displayQty}
                        </td>
                        <td className="py-2 px-2 text-right text-slate-200">
                          {typeof log.balanceAfter === 'number' ? log.balanceAfter : '—'}
                        </td>
                        <td className="py-2 px-2 text-slate-300">
                          {[log.ward, log.supplierOrSource, log.scheduleTitle]
                            .filter(Boolean)
                            .join(' · ') || '—'}
                        </td>
                        <td className="py-2 px-2 text-slate-300 max-w-[200px] truncate" title={log.note || ''}>
                          {log.note || '—'}
                        </td>
                        <td className="py-2 px-2 text-slate-400 text-[11px]">{log.createdBy}</td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUB-TAB 3: Product-Wise Inventory Report */}
      {subTab === 'product_report' && (
        <div className="glass-card-3d rounded-2xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="font-bold text-white text-sm">পণ্য-ভিত্তিক ইনভেন্টরি রিপোর্ট</h4>
              <p className="text-[11px] text-slate-400">
                সকল পণ্যের প্রাপ্ত, বিতরণ, সমন্বয়, রিজার্ভ ও অবশিষ্ট স্টকের পূর্ণাঙ্গ হিসাব।
              </p>
            </div>
            <button
              type="button"
              onClick={handleExportProductCsv}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 border border-emerald-400/35 text-xs font-semibold"
            >
              <Download className="w-3.5 h-3.5" /> CSV ডাউনলোড
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse min-w-[720px]">
              <thead>
                <tr className="border-b border-white/10 text-slate-400">
                  <th className="py-2 px-2">পণ্য</th>
                  <th className="py-2 px-2 text-right">প্রাপ্ত</th>
                  <th className="py-2 px-2 text-right">বিতরণ</th>
                  <th className="py-2 px-2 text-right">সমন্বয় (±)</th>
                  <th className="py-2 px-2 text-right">উপলব্ধ স্টক</th>
                  <th className="py-2 px-2 text-right">রিজার্ভ</th>
                  <th className="py-2 px-2 text-right">ফ্রি স্টক</th>
                  <th className="py-2 px-2 text-right">সতর্কতা সীমা</th>
                  <th className="py-2 px-2 text-right">মোট মূল্য (৳)</th>
                  <th className="py-2 px-2">অবস্থা</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {productMetricsList.map(({ product, metrics }) => (
                  <tr key={product.id} className="hover:bg-white/[0.03]">
                    <td className="py-2 px-2 text-white font-medium">
                      {product.name} <span className="text-slate-400">({product.unit})</span>
                    </td>
                    <td className="py-2 px-2 text-right text-cyan-300">{metrics.received}</td>
                    <td className="py-2 px-2 text-right text-rose-300">{metrics.distributed}</td>
                    <td className="py-2 px-2 text-right text-amber-300">
                      {metrics.adjustments >= 0 ? `+${metrics.adjustments}` : metrics.adjustments}
                    </td>
                    <td className="py-2 px-2 text-right text-emerald-300 font-bold">
                      {metrics.available}
                    </td>
                    <td className="py-2 px-2 text-right text-indigo-300">{metrics.reserved}</td>
                    <td className="py-2 px-2 text-right text-slate-200">{metrics.freeAvailable}</td>
                    <td className="py-2 px-2 text-right text-slate-400">{metrics.minAlert}</td>
                    <td className="py-2 px-2 text-right text-slate-200">
                      {Math.round(metrics.available * product.fairPrice).toLocaleString('bn-BD')} ৳
                    </td>
                    <td className="py-2 px-2">
                      {metrics.isOutOfStock ? (
                        <span className="text-rose-300 font-semibold">স্টক শেষ</span>
                      ) : metrics.isLowStock ? (
                        <span className="text-amber-300 font-semibold">লো-স্টক</span>
                      ) : (
                        <span className="text-emerald-300 inline-flex items-center gap-1">
                          <CheckCircle2 className="w-3 h-3" /> পর্যাপ্ত
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUB-TAB 4: Distribution-Wise Stock Report */}
      {subTab === 'distribution_report' && (
        <div className="glass-card-3d rounded-2xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="font-bold text-white text-sm">বিতরণ-ভিত্তিক স্টক রিপোর্ট</h4>
              <p className="text-[11px] text-slate-400">
                প্রতিটি সময়সূচিতে রিজার্ভকৃত, প্রকৃত বিতরণকৃত, প্রয়োজনীয় স্টক ও বাতিল হলে রিজার্ভ মুক্তির অবস্থা।
              </p>
            </div>
            <button
              type="button"
              onClick={handleExportDistributionCsv}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-200 border border-cyan-400/35 text-xs font-semibold"
            >
              <Download className="w-3.5 h-3.5" /> CSV ডাউনলোড
            </button>
          </div>

          <div className="space-y-3">
            {distributionStockRows.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-400">কোনো সময়সূচি পাওয়া যায়নি।</div>
            ) : (
              distributionStockRows.map(({ schedule, beneficiaryCount, itemBreakdown }) => {
                const isCancelled = schedule.status === 'cancelled';
                const hasRsv = Boolean(schedule.reservedStock?.length);
                return (
                  <div
                    key={schedule.id}
                    className={`rounded-xl p-3.5 border bg-slate-900/50 space-y-2 ${
                      isCancelled ? 'border-rose-500/30' : 'border-white/10'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-bold text-white text-xs sm:text-sm">
                          {schedule.title}
                        </span>
                        <span className="ml-2 text-[11px] text-slate-400">
                          {schedule.distributionDate} · {schedule.ward || 'সকল ওয়ার্ড'}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 text-[11px]">
                        <span className="px-2 py-0.5 rounded-md bg-white/5 border border-white/10 text-slate-200">
                          বিতরণ: <strong>{beneficiaryCount}</strong> জন
                          {schedule.expectedBeneficiaries
                            ? ` / লক্ষ্য ${schedule.expectedBeneficiaries}`
                            : ''}
                        </span>
                        {hasRsv && (
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border ${
                              schedule.reservationReleased
                                ? 'bg-teal-500/15 text-teal-300 border-teal-400/30'
                                : 'bg-indigo-500/15 text-indigo-300 border-indigo-400/30'
                            }`}
                          >
                            {schedule.reservationReleased ? (
                              <>
                                <Unlock className="w-3 h-3" /> রিজার্ভ মুক্ত
                              </>
                            ) : (
                              <>
                                <Lock className="w-3 h-3" /> রিজার্ভ সক্রিয়
                              </>
                            )}
                          </span>
                        )}
                        {isCancelled && (
                          <span className="px-2 py-0.5 rounded-md bg-rose-500/20 text-rose-300 border border-rose-400/30 font-semibold">
                            বাতিল
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                      {itemBreakdown.map((it) => (
                        <div
                          key={it.productId}
                          className="rounded-lg bg-slate-950/60 border border-white/5 p-2.5 text-[11px] flex items-center justify-between"
                        >
                          <div>
                            <div className="text-white font-semibold">{it.name}</div>
                            <div className="text-slate-400">
                              জনপ্রতি: {it.perUser} {it.unit} · রিজার্ভ: {it.reserved}
                            </div>
                          </div>
                          <div className="text-right">
                            <div className="text-rose-300 font-bold">
                              বিতরণ: {it.distributed} {it.unit}
                            </div>
                            {it.requiredForRemaining > 0 && !isCancelled && (
                              <div className="text-amber-300 text-[10px]">
                                বাকি প্রয়োজন: {it.requiredForRemaining} (আছে: {it.availNow})
                              </div>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* Action Modal */}
      {modalMode && selectedProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4">
          <div className="glass-card-3d rounded-2xl w-full max-w-md border border-white/15 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-white font-bold text-sm sm:text-base">
                {modalMode === 'purchase' && <PlusCircle className="w-5 h-5 text-emerald-400" />}
                {modalMode === 'stock_in' && <ArrowUpCircle className="w-5 h-5 text-cyan-400" />}
                {modalMode === 'adjustment' && <SlidersHorizontal className="w-5 h-5 text-amber-400" />}
                {modalMode === 'distribution_deduct' && (
                  <ArrowDownCircle className="w-5 h-5 text-rose-400" />
                )}
                {modalMode === 'threshold' && <Settings2 className="w-5 h-5 text-slate-300" />}
                <span>
                  {modalMode === 'purchase'
                    ? 'স্টক ক্রয় / এন্ট্রি'
                    : modalMode === 'stock_in'
                      ? 'স্টক সংযোজন'
                      : modalMode === 'adjustment'
                        ? 'স্টক সমন্বয় (Adjustment)'
                        : modalMode === 'distribution_deduct'
                          ? 'ম্যানুয়াল বিতরণ কর্তন'
                          : 'লো-স্টক সতর্কতা ও ডিফল্ট লিমিট'}
                </span>
              </div>
              <button
                type="button"
                onClick={closeModal}
                className="p-1 rounded-lg hover:bg-white/10 text-slate-400"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl bg-slate-900/70 border border-white/10 px-3 py-2 text-xs flex items-center justify-between">
              <span className="text-slate-300">
                পণ্য: <strong className="text-white">{selectedProduct.name}</strong> ({selectedProduct.unit})
              </span>
              <span className="text-emerald-300 font-bold">
                বর্তমান: {computeProductStockMetrics(selectedProduct).available} {selectedProduct.unit}
              </span>
            </div>

            <form onSubmit={handleModalSubmit} className="space-y-3">
              {modalMode === 'threshold' ? (
                <>
                  <div>
                    <label className="block text-xs text-slate-300 mb-1">
                      ন্যূনতম লো-স্টক সতর্কতা সীমা ({selectedProduct.unit})
                    </label>
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      value={minAlertInput}
                      onChange={(e) => setMinAlertInput(e.target.value)}
                      required
                      className="w-full px-3 py-2 rounded-xl bg-slate-900/80 border border-white/15 text-sm text-white focus:outline-none focus:border-emerald-400"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-300 mb-1">
                      ডিফল্ট মাসিক লিমিট / গ্রাহক ({selectedProduct.unit})
                    </label>
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      value={monthlyLimitInput}
                      onChange={(e) => setMonthlyLimitInput(e.target.value)}
                      required
                      className="w-full px-3 py-2 rounded-xl bg-slate-900/80 border border-white/15 text-sm text-white focus:outline-none focus:border-emerald-400"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-300 mb-1">
                      প্রতি বিতরণে ডিফল্ট পরিমাণ ({selectedProduct.unit})
                    </label>
                    <input
                      type="number"
                      step="0.5"
                      min="0.1"
                      value={perDistInput}
                      onChange={(e) => setPerDistInput(e.target.value)}
                      required
                      className="w-full px-3 py-2 rounded-xl bg-slate-900/80 border border-white/15 text-sm text-white focus:outline-none focus:border-emerald-400"
                    />
                  </div>
                </>
              ) : (
                <>
                  {modalMode === 'adjustment' && (
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setAdjustDirection('add')}
                        className={`py-2 rounded-xl text-xs font-semibold border ${
                          adjustDirection === 'add'
                            ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/50'
                            : 'bg-slate-900/60 text-slate-400 border-white/10'
                        }`}
                      >
                        + স্টক বৃদ্ধি
                      </button>
                      <button
                        type="button"
                        onClick={() => setAdjustDirection('sub')}
                        className={`py-2 rounded-xl text-xs font-semibold border ${
                          adjustDirection === 'sub'
                            ? 'bg-rose-500/20 text-rose-200 border-rose-400/50'
                            : 'bg-slate-900/60 text-slate-400 border-white/10'
                        }`}
                      >
                        − স্টক হ্রাস (ক্ষতি/ঘাটতি)
                      </button>
                    </div>
                  )}

                  <div>
                    <label className="block text-xs text-slate-300 mb-1">
                      পরিমাণ ({selectedProduct.unit}) *
                    </label>
                    <input
                      type="number"
                      step="0.5"
                      min="0.1"
                      value={qtyInput}
                      onChange={(e) => setQtyInput(e.target.value)}
                      placeholder="যেমন: 100"
                      required
                      className="w-full px-3 py-2 rounded-xl bg-slate-900/80 border border-white/15 text-sm text-white focus:outline-none focus:border-emerald-400"
                    />
                    {previewModalStock && qtyInput && (
                      <p
                        className={`text-[11px] mt-1 font-medium ${
                          previewModalStock.next < 0 ? 'text-rose-400' : 'text-emerald-300'
                        }`}
                      >
                        আপডেটের পর সম্ভাব্য স্টক: {previewModalStock.next} {selectedProduct.unit}
                        {previewModalStock.next < 0 ? ' (ঋণাত্মক স্টক অনুমোদিত নয়!)' : ''}
                      </p>
                    )}
                  </div>

                  {(modalMode === 'purchase' || modalMode === 'stock_in') && (
                    <div>
                      <label className="block text-xs text-slate-300 mb-1">
                        সরবরাহকারী / চালান নম্বর (ঐচ্ছিক)
                      </label>
                      <input
                        type="text"
                        value={supplierInput}
                        onChange={(e) => setSupplierInput(e.target.value)}
                        placeholder="যেমন: TCB গুদাম চালান #INV-2026-44"
                        maxLength={120}
                        className="w-full px-3 py-2 rounded-xl bg-slate-900/80 border border-white/15 text-xs text-white focus:outline-none focus:border-emerald-400"
                      />
                    </div>
                  )}

                  {modalMode === 'distribution_deduct' && schedules.length > 0 && (
                    <div>
                      <label className="block text-xs text-slate-300 mb-1">
                        সংশ্লিষ্ট সময়সূচি (ঐচ্ছিক)
                      </label>
                      <select
                        value={scheduleIdInput}
                        onChange={(e) => setScheduleIdInput(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl bg-slate-900/80 border border-white/15 text-xs text-white focus:outline-none focus:border-emerald-400"
                      >
                        <option value="">সাধারণ বিতরণ</option>
                        {schedules
                          .filter((s) => s.status !== 'cancelled')
                          .map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.title} ({s.distributionDate})
                            </option>
                          ))}
                      </select>
                    </div>
                  )}

                  <div>
                    <label className="block text-xs text-slate-300 mb-1">
                      এলাকা / ওয়ার্ড বরাদ্দ (ঐচ্ছিক)
                    </label>
                    <input
                      type="text"
                      value={wardInput}
                      onChange={(e) => setWardInput(e.target.value)}
                      placeholder="যেমন: ওয়ার্ড-০১"
                      maxLength={80}
                      className="w-full px-3 py-2 rounded-xl bg-slate-900/80 border border-white/15 text-xs text-white focus:outline-none focus:border-emerald-400"
                    />
                  </div>

                  <div>
                    <label className="block text-xs text-slate-300 mb-1">
                      কারণ / মন্তব্য {modalMode === 'adjustment' ? '(বাধ্যতামূলক *)' : '(ঐচ্ছিক)'}
                    </label>
                    <textarea
                      rows={2}
                      value={noteInput}
                      onChange={(e) => setNoteInput(e.target.value)}
                      required={modalMode === 'adjustment'}
                      maxLength={300}
                      placeholder={
                        modalMode === 'adjustment'
                          ? 'সমন্বয়ের সুনির্দিষ্ট কারণ লিখুন (যেমন: পরিবহন ক্ষতি / পুনঃগণনা)...'
                          : 'অতিরিক্ত নোট লিখুন...'
                      }
                      className="w-full px-3 py-2 rounded-xl bg-slate-900/80 border border-white/15 text-xs text-white focus:outline-none focus:border-emerald-400"
                    />
                  </div>
                </>
              )}

              {localError && (
                <div className="rounded-xl bg-rose-500/15 border border-rose-400/40 px-3 py-2 text-xs text-rose-200">
                  {localError}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={closeModal}
                  className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-xs text-slate-300"
                >
                  বাতিল
                </button>
                <button
                  type="submit"
                  disabled={saving || Boolean(previewModalStock && previewModalStock.next < 0)}
                  className="btn-3d-emerald px-4 py-2 rounded-xl text-xs font-semibold text-white disabled:opacity-50"
                >
                  {saving ? 'সংরক্ষণ হচ্ছে...' : 'নিশ্চিত করুন'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
