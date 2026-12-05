import React, { useMemo, useState } from 'react';
import {
  CalendarDays,
  FileSpreadsheet,
  Package,
  QrCode,
  UserCheck,
  Users,
} from 'lucide-react';
import type {
  AuditLogEntry,
  Beneficiary,
  DistributionRecord,
  DistributionSchedule,
  Product,
  SubAdminUser,
} from '../types';
import { formatCurrency } from '../utils/helpers';

interface AdminExtraReportsPanelProps {
  beneficiaries: Beneficiary[];
  distributions: DistributionRecord[];
  schedules: DistributionSchedule[];
  products: Product[];
  subAdmins: SubAdminUser[];
  auditLogs: AuditLogEntry[];
}

export const AdminExtraReportsPanel: React.FC<AdminExtraReportsPanelProps> = ({
  beneficiaries,
  distributions,
  schedules,
  products,
  subAdmins,
  auditLogs,
}) => {
  const [dailyDate, setDailyDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [userReportFilter, setUserReportFilter] = useState<
    'all' | 'approved' | 'pending' | 'rejected' | 'suspended' | 'correction'
  >('all');

  const userSummary = useMemo(() => {
    const total = beneficiaries.length;
    const approved = beneficiaries.filter((b) => b.status === 'approved' && !b.isSuspended).length;
    const pending = beneficiaries.filter((b) => b.status === 'pending').length;
    const rejected = beneficiaries.filter((b) => b.status === 'rejected').length;
    const suspended = beneficiaries.filter((b) => b.isSuspended === true).length;
    const correction = beneficiaries.filter((b) => b.correctionRequested === true).length;
    return { total, approved, pending, rejected, suspended, correction };
  }, [beneficiaries]);

  const filteredUsersForExport = useMemo(() => {
    return beneficiaries.filter((b) => {
      if (userReportFilter === 'approved') return b.status === 'approved' && !b.isSuspended;
      if (userReportFilter === 'pending') return b.status === 'pending';
      if (userReportFilter === 'rejected') return b.status === 'rejected';
      if (userReportFilter === 'suspended') return b.isSuspended === true;
      if (userReportFilter === 'correction') return b.correctionRequested === true;
      return true;
    });
  }, [beneficiaries, userReportFilter]);

  const dailyRecords = useMemo(
    () => distributions.filter((d) => d.distributionDate === dailyDate),
    [distributions, dailyDate]
  );

  const dailyRevenue = useMemo(
    () => dailyRecords.reduce((sum, r) => sum + (r.totalPrice || 0), 0),
    [dailyRecords]
  );

  const productDistributionRows = useMemo(() => {
    const scheduleMap = new Map<string, DistributionSchedule>();
    schedules.forEach((s) => scheduleMap.set(s.id, s));

    const stats = new Map<
      string,
      { name: string; unit: string; count: number; totalQty: number; totalValue: number; stockLeft?: number }
    >();

    products.forEach((p) => {
      stats.set(p.id, {
        name: p.name,
        unit: p.unit,
        count: 0,
        totalQty: 0,
        totalValue: 0,
        stockLeft: typeof p.stockQuantity === 'number' ? p.stockQuantity : undefined,
      });
    });

    distributions.forEach((d) => {
      const sch = scheduleMap.get(d.scheduleId);
      if (!sch || !Array.isArray(sch.items)) return;
      sch.items.forEach((item) => {
        const qty = typeof item.quantity === 'number' && item.quantity > 0 ? item.quantity : 1;
        const prev = stats.get(item.productId) || {
          name: item.name,
          unit: item.unit,
          count: 0,
          totalQty: 0,
          totalValue: 0,
        };
        prev.count += 1;
        prev.totalQty += qty;
        prev.totalValue += item.price || 0;
        stats.set(item.productId, prev);
      });
    });

    return Array.from(stats.values()).sort((a, b) => b.count - a.count);
  }, [distributions, schedules, products]);

  const subAdminActivityRows = useMemo(() => {
    return subAdmins.map((sa) => {
      const email = sa.email.toLowerCase();
      const confirmed = distributions.filter(
        (d) => (d.confirmedByEmail || '').toLowerCase() === email
      );
      const approvedByMe = beneficiaries.filter(
        (b) => (b.approvedBy || '').toLowerCase() === email && b.status === 'approved'
      ).length;
      const sales = confirmed.reduce((s, d) => s + (d.totalPrice || 0), 0);
      const auditCount = auditLogs.filter(
        (l) => (l.actorEmail || '').toLowerCase() === email
      ).length;
      return {
        email: sa.email,
        name: sa.name,
        ward: sa.assignedWard,
        isSuspended: sa.isSuspended === true,
        confirmedCount: confirmed.length,
        approvedByMe,
        sales,
        auditCount,
      };
    });
  }, [subAdmins, distributions, beneficiaries, auditLogs]);

  const qrVerificationStats = useMemo(() => {
    const totalScans = distributions.length;
    const selfCollected = distributions.filter((d) => d.collectedBy !== 'nominee').length;
    const nomineeCollected = distributions.filter((d) => d.collectedBy === 'nominee').length;
    const uniqueBeneficiaries = new Set(distributions.map((d) => d.nidNumber)).size;
    return { totalScans, selfCollected, nomineeCollected, uniqueBeneficiaries };
  }, [distributions]);

  const handleDownloadUsersCsv = () => {
    const header = ['CardNumber', 'Name', 'FatherName', 'MotherName', 'NID', 'Phone', 'Ward', 'Center', 'Status', 'Suspended', 'CorrectionRequested'];
    const rows = filteredUsersForExport.map((b) => [
      `"${b.cardNumber}"`,
      `"${b.name.replace(/"/g, '""')}"`,
      `"${b.fatherName.replace(/"/g, '""')}"`,
      `"${b.motherName.replace(/"/g, '""')}"`,
      `"${b.nidNumber}"`,
      `"${b.phone}"`,
      `"${(b.ward || '').replace(/"/g, '""')}"`,
      `"${(b.center || '').replace(/"/g, '""')}"`,
      b.status,
      b.isSuspended ? 'YES' : 'NO',
      b.correctionRequested ? 'YES' : 'NO',
    ]);
    const csv = '\uFEFF' + [header.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tcb-users-${userReportFilter}-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      {/* 1. Users Report (Total / Approved / Pending / Rejected / Suspended / Correction) */}
      <div className="glass-card-3d rounded-2xl p-4 space-y-3 print:border print:border-slate-300 print:bg-white print:text-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-sm font-bold text-white print:text-slate-900">
            <Users className="h-4 w-4 text-cyan-300" />
            <span>গ্রাহক তালিকা রিপোর্ট (মোট / অনুমোদিত / অপেক্ষমান / স্থগিত)</span>
          </h3>
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <select
              value={userReportFilter}
              onChange={(e) => setUserReportFilter(e.target.value as typeof userReportFilter)}
              className="rounded-lg border border-sky-400/30 bg-[#08163A] px-2.5 py-1.5 text-xs text-white"
            >
              <option value="all">সকল গ্রাহক ({userSummary.total})</option>
              <option value="approved">অনুমোদিত ও সক্রিয় ({userSummary.approved})</option>
              <option value="pending">অপেক্ষমান আবেদন ({userSummary.pending})</option>
              <option value="rejected">বাতিলকৃত ({userSummary.rejected})</option>
              <option value="suspended">স্থগিত অ্যাকাউন্ট ({userSummary.suspended})</option>
              <option value="correction">সংশোধন অনুরোধ ({userSummary.correction})</option>
            </select>
            <button
              type="button"
              onClick={handleDownloadUsersCsv}
              className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/40 bg-cyan-500/20 px-3 py-1.5 text-xs font-semibold text-cyan-100 hover:bg-cyan-500/30 cursor-pointer"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              <span>গ্রাহক CSV ({filteredUsersForExport.length})</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-center text-xs">
          <div className="rounded-xl border border-slate-700/70 bg-[#061435] p-2.5 print:bg-slate-50">
            <p className="text-[10px] text-slate-400">মোট গ্রাহক</p>
            <p className="font-mono text-base font-bold text-white print:text-slate-900">{userSummary.total}</p>
          </div>
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/30 p-2.5 print:bg-slate-50">
            <p className="text-[10px] text-emerald-300">অনুমোদিত</p>
            <p className="font-mono text-base font-bold text-emerald-400">{userSummary.approved}</p>
          </div>
          <div className="rounded-xl border border-amber-500/30 bg-amber-950/30 p-2.5 print:bg-slate-50">
            <p className="text-[10px] text-amber-300">অপেক্ষমান</p>
            <p className="font-mono text-base font-bold text-amber-300">{userSummary.pending}</p>
          </div>
          <div className="rounded-xl border border-rose-500/30 bg-rose-950/30 p-2.5 print:bg-slate-50">
            <p className="text-[10px] text-rose-300">বাতিলকৃত</p>
            <p className="font-mono text-base font-bold text-rose-300">{userSummary.rejected}</p>
          </div>
          <div className="rounded-xl border border-red-500/30 bg-red-950/30 p-2.5 print:bg-slate-50">
            <p className="text-[10px] text-red-300">স্থগিত</p>
            <p className="font-mono text-base font-bold text-red-400">{userSummary.suspended}</p>
          </div>
          <div className="rounded-xl border border-violet-500/30 bg-violet-950/30 p-2.5 print:bg-slate-50">
            <p className="text-[10px] text-violet-300">সংশোধন বাকি</p>
            <p className="font-mono text-base font-bold text-violet-300">{userSummary.correction}</p>
          </div>
        </div>
      </div>

      {/* 2. Daily Distribution Report + QR Verification Report */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="glass-card-3d rounded-2xl p-4 space-y-3 print:border print:border-slate-300 print:bg-white print:text-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-sm font-bold text-white print:text-slate-900">
              <CalendarDays className="h-4 w-4 text-emerald-300" />
              <span>দৈনিক বিতরণ রিপোর্ট</span>
            </h3>
            <input
              type="date"
              value={dailyDate}
              onChange={(e) => setDailyDate(e.target.value)}
              className="rounded-lg border border-sky-400/30 bg-[#08163A] px-2.5 py-1 font-mono text-xs text-white print:hidden"
            />
          </div>
          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <div className="rounded-xl border border-emerald-400/25 bg-[#061435] p-3">
              <p className="text-[10px] text-slate-400">{dailyDate} তারিখে বিতরণ</p>
              <p className="font-mono text-lg font-bold text-emerald-300">{dailyRecords.length} জন</p>
            </div>
            <div className="rounded-xl border border-cyan-400/25 bg-[#061435] p-3">
              <p className="text-[10px] text-slate-400">দৈনিক মোট বিক্রয়</p>
              <p className="font-mono text-lg font-bold text-cyan-300">{formatCurrency(dailyRevenue)}</p>
            </div>
          </div>
        </div>

        <div className="glass-card-3d rounded-2xl p-4 space-y-3 print:border print:border-slate-300 print:bg-white print:text-slate-900">
          <h3 className="flex items-center gap-2 text-sm font-bold text-white print:text-slate-900">
            <QrCode className="h-4 w-4 text-violet-300" />
            <span>QR যাচাইকরণ ও উপস্থিতি রিপোর্ট</span>
          </h3>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center text-xs">
            <div className="rounded-xl border border-slate-700/70 bg-[#061435] p-2.5">
              <p className="text-[10px] text-slate-400">মোট যাচাই</p>
              <p className="font-mono text-base font-bold text-white">{qrVerificationStats.totalScans}</p>
            </div>
            <div className="rounded-xl border border-slate-700/70 bg-[#061435] p-2.5">
              <p className="text-[10px] text-slate-400">নিজ উপস্থিতি</p>
              <p className="font-mono text-base font-bold text-emerald-300">{qrVerificationStats.selfCollected}</p>
            </div>
            <div className="rounded-xl border border-slate-700/70 bg-[#061435] p-2.5">
              <p className="text-[10px] text-slate-400">নমিনি সংগ্রহ</p>
              <p className="font-mono text-base font-bold text-amber-300">{qrVerificationStats.nomineeCollected}</p>
            </div>
            <div className="rounded-xl border border-slate-700/70 bg-[#061435] p-2.5">
              <p className="text-[10px] text-slate-400">স্বতন্ত্র গ্রাহক</p>
              <p className="font-mono text-base font-bold text-cyan-300">{qrVerificationStats.uniqueBeneficiaries}</p>
            </div>
          </div>
        </div>
      </div>

      {/* 3. Product Distribution Report */}
      {productDistributionRows.length > 0 && (
        <div className="glass-card-3d rounded-2xl p-4 space-y-3 print:border print:border-slate-300 print:bg-white print:text-slate-900">
          <h3 className="flex items-center gap-2 text-sm font-bold text-white print:text-slate-900">
            <Package className="h-4 w-4 text-amber-300" />
            <span>পণ্যভিত্তিক বিতরণ রিপোর্ট</span>
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-700/70 text-amber-200 print:text-slate-700">
                  <th className="py-2 pr-3">পণ্য</th>
                  <th className="py-2 pr-3">একক</th>
                  <th className="py-2 pr-3">বিতরণকৃত গ্রাহক</th>
                  <th className="py-2 pr-3">মোট পরিমাণ</th>
                  <th className="py-2 pr-3">অবশিষ্ট স্টক</th>
                  <th className="py-2 text-right">মোট বিক্রয় মূল্য</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 print:divide-slate-200">
                {productDistributionRows.map((row) => (
                  <tr key={`${row.name}-${row.unit}`}>
                    <td className="py-2 pr-3 font-semibold text-white print:text-slate-900">{row.name}</td>
                    <td className="py-2 pr-3 text-slate-300 print:text-slate-700">{row.unit}</td>
                    <td className="py-2 pr-3 font-mono text-cyan-200 tabular-nums">{row.count} জন</td>
                    <td className="py-2 pr-3 font-mono text-white tabular-nums">{row.totalQty}</td>
                    <td className="py-2 pr-3 font-mono text-slate-300 tabular-nums">
                      {row.stockLeft !== undefined ? row.stockLeft : '—'}
                    </td>
                    <td className="py-2 text-right font-mono font-bold text-emerald-400 tabular-nums">
                      {formatCurrency(row.totalValue)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 4. Sub-Admin Activity Report */}
      {subAdminActivityRows.length > 0 && (
        <div className="glass-card-3d rounded-2xl p-4 space-y-3 print:border print:border-slate-300 print:bg-white print:text-slate-900">
          <h3 className="flex items-center gap-2 text-sm font-bold text-white print:text-slate-900">
            <UserCheck className="h-4 w-4 text-sky-300" />
            <span>সাব-অ্যাডমিন কার্যক্রম রিপোর্ট</span>
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-700/70 text-sky-200 print:text-slate-700">
                  <th className="py-2 pr-3">নাম ও ইমেইল</th>
                  <th className="py-2 pr-3">দায়িত্বপ্রাপ্ত এলাকা</th>
                  <th className="py-2 pr-3">অবস্থা</th>
                  <th className="py-2 pr-3">অনুমোদিত গ্রাহক</th>
                  <th className="py-2 pr-3">বিতরণ কনফার্ম</th>
                  <th className="py-2 text-right">সংগৃহীত মূল্য</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 print:divide-slate-200">
                {subAdminActivityRows.map((row) => (
                  <tr key={row.email}>
                    <td className="py-2 pr-3">
                      <p className="font-semibold text-white print:text-slate-900">{row.name}</p>
                      <p className="font-mono text-[10px] text-slate-400">{row.email}</p>
                    </td>
                    <td className="py-2 pr-3 text-slate-200 print:text-slate-700">{row.ward}</td>
                    <td className="py-2 pr-3">
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                          row.isSuspended
                            ? 'bg-rose-500/20 text-rose-300 border border-rose-400/30'
                            : 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30'
                        }`}
                      >
                        {row.isSuspended ? 'স্থগিত' : 'সক্রিয়'}
                      </span>
                    </td>
                    <td className="py-2 pr-3 font-mono text-sky-200 tabular-nums">{row.approvedByMe} জন</td>
                    <td className="py-2 pr-3 font-mono text-emerald-300 tabular-nums">{row.confirmedCount} টি</td>
                    <td className="py-2 text-right font-mono font-bold text-emerald-400 tabular-nums">
                      {formatCurrency(row.sales)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
