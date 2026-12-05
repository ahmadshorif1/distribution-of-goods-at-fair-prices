import React, { useMemo, useState } from 'react';
import {
  FileSpreadsheet,
  FileText,
  Filter,
  Lock,
  RotateCcw,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext';
import { maskNid, recordAuditLog } from '../services/auditService';
import {
  exportReportToPdf,
  exportReportToXlsx,
  type ExportReportPayload,
  type ReportSummaryMetric,
} from '../services/reportExportService';
import type {
  AuditLogEntry,
  Beneficiary,
  BeneficiaryLimitConfig,
  BeneficiaryMonthlyUsage,
  DistributionRecord,
  DistributionSchedule,
  Product,
  ProgramSettings,
  StockLog,
  SubAdminUser,
  SupportTicket,
} from '../types';

export type OfficialReportKey =
  | 'total_users'
  | 'approved_users'
  | 'pending_users'
  | 'rejected_users'
  | 'product_stock'
  | 'product_distribution'
  | 'daily_distribution'
  | 'monthly_distribution'
  | 'area_distribution'
  | 'beneficiary_limits'
  | 'complaints'
  | 'cancellations'
  | 'attendance'
  | 'sub_admin_activity'
  | 'qr_verification'
  | 'audit_logs';

interface ReportDefinition {
  key: OfficialReportKey;
  code: string;
  bn: string;
  en: string;
  adminOnly?: boolean;
}

const REPORT_DEFINITIONS: ReportDefinition[] = [
  { key: 'total_users', code: 'RPT-01', bn: 'মোট নিবন্ধিত গ্রাহক তালিকা', en: 'Total Registered Users' },
  { key: 'approved_users', code: 'RPT-02', bn: 'অনুমোদিত গ্রাহক তালিকা', en: 'Approved Users Report' },
  { key: 'pending_users', code: 'RPT-03', bn: 'অপেক্ষমাণ নিবন্ধন আবেদন', en: 'Pending Registration Requests' },
  { key: 'rejected_users', code: 'RPT-04', bn: 'বাতিলকৃত আবেদন তালিকা', en: 'Rejected Applications Report' },
  { key: 'product_stock', code: 'RPT-05', bn: 'পণ্য স্টক ও ইনভেন্টরি রিপোর্ট', en: 'Product Stock Overview' },
  { key: 'product_distribution', code: 'RPT-06', bn: 'পণ্যভিত্তিক বিতরণ রিপোর্ট', en: 'Product Distribution Report' },
  { key: 'daily_distribution', code: 'RPT-07', bn: 'দৈনিক বিতরণ রিপোর্ট', en: 'Daily Distribution Report' },
  { key: 'monthly_distribution', code: 'RPT-08', bn: 'মাসিক বিতরণ রিপোর্ট', en: 'Monthly Distribution Report' },
  { key: 'area_distribution', code: 'RPT-09', bn: 'এলাকা / ওয়ার্ডভিত্তিক বিতরণ', en: 'Area / Ward Distribution' },
  { key: 'beneficiary_limits', code: 'RPT-10', bn: 'গ্রাহক মাসিক লিমিট ও বিশেষ কোটা', en: 'Beneficiary Limits & Quotas' },
  { key: 'complaints', code: 'RPT-11', bn: 'অভিযোগ ও সমাধান রিপোর্ট', en: 'Complaints & Resolution Report' },
  { key: 'cancellations', code: 'RPT-12', bn: 'বাতিল ও পুনর্নির্ধারিত বিতরণ', en: 'Cancelled & Rescheduled Report' },
  { key: 'attendance', code: 'RPT-13', bn: 'বিতরণ হাজিরা (Attendance) রিপোর্ট', en: 'Distribution Attendance Report' },
  {
    key: 'sub_admin_activity',
    code: 'RPT-14',
    bn: 'সাব-অ্যাডমিন কার্যক্রম রিপোর্ট',
    en: 'Sub-Admin Activity Report',
    adminOnly: true,
  },
  { key: 'qr_verification', code: 'RPT-15', bn: 'QR যাচাই ও সংগ্রহকারী রিপোর্ট', en: 'QR Verification Log Report' },
  {
    key: 'audit_logs',
    code: 'RPT-16',
    bn: 'অ্যাডমিন অডিট ট্রেইল রিপোর্ট',
    en: 'Admin Audit Trail Report',
    adminOnly: true,
  },
];

interface ReportExportCenterPanelProps {
  actorRole: 'admin' | 'sub_admin';
  actorEmail: string;
  settings: ProgramSettings;
  beneficiaries: Beneficiary[];
  products: Product[];
  schedules: DistributionSchedule[];
  distributions: DistributionRecord[];
  stockLogs: StockLog[];
  beneficiaryLimits: BeneficiaryLimitConfig[];
  beneficiaryUsage: BeneficiaryMonthlyUsage[];
  supportTickets: SupportTicket[];
  subAdmins: SubAdminUser[];
  auditLogs: AuditLogEntry[];
  restrictedWard?: string;
  canExportReports?: boolean;
  onNotify?: (msg: string) => void;
}

function getIsoDate(ts?: { toDate?: () => Date }, fallbackIso?: string): string {
  if (ts && typeof ts.toDate === 'function') {
    try {
      return ts.toDate().toISOString().slice(0, 10);
    } catch {
      // fall through
    }
  }
  if (fallbackIso && fallbackIso.length >= 10) return fallbackIso.slice(0, 10);
  return '';
}

function matchesDateRange(dateStr: string, from: string, to: string, exact: string): boolean {
  if (exact) return dateStr === exact;
  if (!from && !to) return true;
  if (!dateStr) return false;
  if (from && dateStr < from) return false;
  if (to && dateStr > to) return false;
  return true;
}

export const ReportExportCenterPanel: React.FC<ReportExportCenterPanelProps> = ({
  actorRole,
  actorEmail,
  settings,
  beneficiaries,
  products,
  schedules,
  distributions,
  stockLogs,
  beneficiaryLimits,
  beneficiaryUsage,
  supportTickets,
  subAdmins,
  auditLogs,
  restrictedWard,
  canExportReports = true,
  onNotify,
}) => {
  const { lang, bi, formatLocalizedNumber } = useLanguage();
  const isAdmin = actorRole === 'admin';
  const isEn = lang === 'en';
  const lockedWard = !isAdmin && restrictedWard ? restrictedWard.trim() : '';

  const availableReports = useMemo(
    () => REPORT_DEFINITIONS.filter((r) => isAdmin || !r.adminOnly),
    [isAdmin]
  );

  const [selectedKey, setSelectedKey] = useState<OfficialReportKey>('daily_distribution');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [exactDate, setExactDate] = useState('');
  const [wardFilter, setWardFilter] = useState(lockedWard || 'all');
  const [productFilter, setProductFilter] = useState('all');
  const [customerSearch, setCustomerSearch] = useState('');
  const [subAdminFilter, setSubAdminFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [maskNidEnabled, setMaskNidEnabled] = useState(true);
  const [exporting, setExporting] = useState<'pdf' | 'xlsx' | null>(null);

  const effectiveWard = lockedWard || (wardFilter === 'all' ? '' : wardFilter);

  const wardOptions = useMemo(() => {
    const set = new Set<string>();
    beneficiaries.forEach((b) => b.ward && set.add(b.ward.trim()));
    schedules.forEach((s) => s.ward && set.add(s.ward.trim()));
    distributions.forEach((d) => d.ward && set.add(d.ward.trim()));
    supportTickets.forEach((t) => t.ward && set.add(t.ward.trim()));
    if (lockedWard) set.add(lockedWard);
    return Array.from(set).filter(Boolean).sort();
  }, [beneficiaries, schedules, distributions, supportTickets, lockedWard]);

  const benByNid = useMemo(
    () => new Map(beneficiaries.map((b) => [b.nidNumber, b])),
    [beneficiaries]
  );

  const formatNidCell = (nid?: string) => {
    if (!nid) return '—';
    return maskNidEnabled ? maskNid(nid) : nid;
  };

  const resetFilters = () => {
    setDateFrom('');
    setDateTo('');
    setExactDate('');
    setWardFilter(lockedWard || 'all');
    setProductFilter('all');
    setCustomerSearch('');
    setSubAdminFilter('all');
    setStatusFilter('all');
  };

  const activeDef =
    availableReports.find((r) => r.key === selectedKey) || availableReports[0];

  const builtReport = useMemo<{
    headers: string[];
    rows: Array<Array<string | number>>;
    summaryMetrics: ReportSummaryMetric[];
  }>(() => {
    const q = customerSearch.trim().toLowerCase();
    const wardLow = effectiveWard.toLowerCase();
    const saLow = subAdminFilter === 'all' ? '' : subAdminFilter.toLowerCase();

    const matchWard = (w?: string) =>
      !wardLow || (w || '').trim().toLowerCase().includes(wardLow);

    const matchCustomer = (name?: string, nid?: string, card?: string, phone?: string) => {
      if (!q) return true;
      return (
        (name || '').toLowerCase().includes(q) ||
        (nid || '').toLowerCase().includes(q) ||
        (card || '').toLowerCase().includes(q) ||
        (phone || '').toLowerCase().includes(q)
      );
    };

    const benStatusLabel = (b: Beneficiary) => {
      if (b.isSuspended) return isEn ? 'Suspended' : 'স্থগিত';
      if (b.status === 'approved') return isEn ? 'Approved' : 'অনুমোদিত';
      if (b.status === 'pending') return isEn ? 'Pending' : 'অপেক্ষমাণ';
      return isEn ? 'Rejected' : 'বাতিলকৃত';
    };

    const filterBeneficiaries = (fixedStatus?: 'approved' | 'pending' | 'rejected') =>
      beneficiaries.filter((b) => {
        if (fixedStatus && b.status !== fixedStatus) return false;
        if (!fixedStatus && statusFilter !== 'all') {
          if (statusFilter === 'suspended' && !b.isSuspended) return false;
          if (statusFilter !== 'suspended' && b.status !== statusFilter) return false;
        }
        if (!matchWard(b.ward)) return false;
        if (!matchCustomer(b.name, b.nidNumber, b.cardNumber, b.phone)) return false;
        const createdDate = getIsoDate(b.createdAt);
        if ((dateFrom || dateTo || exactDate) && !matchesDateRange(createdDate, dateFrom, dateTo, exactDate)) {
          return false;
        }
        if (saLow && (b.approvedBy || '').toLowerCase() !== saLow) return false;
        return true;
      });

    const filteredDistributions = distributions.filter((d) => {
      const ben = benByNid.get(d.nidNumber);
      const w = d.ward || ben?.ward;
      if (!matchWard(w)) return false;
      if (!matchesDateRange(d.distributionDate || '', dateFrom, dateTo, exactDate)) return false;
      if (!matchCustomer(d.beneficiaryName, d.nidNumber, d.cardNumber, ben?.phone)) return false;
      if (saLow && (d.confirmedByEmail || '').toLowerCase() !== saLow) return false;
      if (productFilter !== 'all') {
        const hasItem = (d.deliveredItems || []).some((it) => it.productId === productFilter);
        if (!hasItem) return false;
      }
      return true;
    });

    switch (activeDef.key) {
      case 'total_users':
      case 'approved_users':
      case 'pending_users':
      case 'rejected_users': {
        const fixed =
          activeDef.key === 'approved_users'
            ? 'approved'
            : activeDef.key === 'pending_users'
              ? 'pending'
              : activeDef.key === 'rejected_users'
                ? 'rejected'
                : undefined;
        const list = filterBeneficiaries(fixed);
        const approved = list.filter((b) => b.status === 'approved' && !b.isSuspended).length;
        const pending = list.filter((b) => b.status === 'pending').length;
        const rejected = list.filter((b) => b.status === 'rejected').length;
        const suspended = list.filter((b) => b.isSuspended).length;
        return {
          headers: isEn
            ? ['#', 'Card No.', 'Full Name', 'Father Name', 'NID', 'Phone', 'Ward / Area', 'Status', 'Registered On', 'Approved By']
            : ['#', 'কার্ড নম্বর', 'গ্রাহকের নাম', 'পিতার নাম', 'NID নম্বর', 'মোবাইল', 'ওয়ার্ড / এলাকা', 'অবস্থা', 'নিবন্ধন তারিখ', 'অনুমোদনকারী'],
          rows: list.map((b, i) => [
            i + 1,
            b.cardNumber || '—',
            b.name,
            b.fatherName || '—',
            formatNidCell(b.nidNumber),
            b.phone || '—',
            b.ward || '—',
            benStatusLabel(b),
            getIsoDate(b.createdAt) || '—',
            b.approvedBy || '—',
          ]),
          summaryMetrics: [
            { label: bi('মোট রেকর্ড', 'Total Records'), value: formatLocalizedNumber(list.length) },
            { label: bi('অনুমোদিত', 'Approved'), value: formatLocalizedNumber(approved) },
            { label: bi('অপেক্ষমাণ', 'Pending'), value: formatLocalizedNumber(pending) },
            { label: bi('বাতিল / স্থগিত', 'Rejected / Susp.'), value: `${formatLocalizedNumber(rejected)} / ${formatLocalizedNumber(suspended)}` },
          ],
        };
      }

      case 'product_stock': {
        const list = products.filter((p) => {
          if (productFilter !== 'all' && p.id !== productFilter) return false;
          if (statusFilter === 'low_stock') {
            return (p.stockQuantity || 0) <= (p.minStockAlert ?? 20);
          }
          if (statusFilter === 'active' && !p.isActive) return false;
          if (statusFilter === 'inactive' && p.isActive) return false;
          if (q && !p.name.toLowerCase().includes(q)) return false;
          return true;
        });
        const totalAvail = list.reduce((s, p) => s + (p.stockQuantity || 0), 0);
        const totalDist = list.reduce((s, p) => s + (p.distributedQuantity || 0), 0);
        const totalRes = list.reduce((s, p) => s + (p.reservedQuantity || 0), 0);
        const lowCount = list.filter((p) => (p.stockQuantity || 0) <= (p.minStockAlert ?? 20)).length;
        return {
          headers: isEn
            ? ['#', 'Product', 'Unit', 'Fair Price', 'Received', 'Distributed', 'Reserved', 'Remaining', 'Min Alert', 'Status']
            : ['#', 'পণ্যের নাম', 'একক', 'ন্যায্যমূল্য (৳)', 'মোট প্রাপ্ত', 'মোট বিতরণ', 'সংরক্ষিত', 'অবশিষ্ট স্টক', 'সতর্কতা সীমা', 'অবস্থা'],
          rows: list.map((p, i) => {
            const rem = p.stockQuantity || 0;
            const minA = p.minStockAlert ?? 20;
            const st = !p.isActive
              ? bi('নিষ্ক্রিয়', 'Inactive')
              : rem <= 0
                ? bi('স্টক শেষ', 'Out of Stock')
                : rem <= minA
                  ? bi('কম স্টক', 'Low Stock')
                  : bi('পর্যাপ্ত', 'Healthy');
            return [
              i + 1,
              p.name,
              p.unit,
              p.fairPrice,
              p.allocatedQuantity || 0,
              p.distributedQuantity || 0,
              p.reservedQuantity || 0,
              rem,
              minA,
              st,
            ];
          }),
          summaryMetrics: [
            { label: bi('মোট পণ্য', 'Products'), value: formatLocalizedNumber(list.length) },
            { label: bi('অবশিষ্ট স্টক', 'Remaining Qty'), value: formatLocalizedNumber(totalAvail) },
            { label: bi('বিতরণকৃত', 'Distributed Qty'), value: formatLocalizedNumber(totalDist) },
            { label: bi('সংরক্ষিত / কম স্টক', 'Reserved / Low'), value: `${formatLocalizedNumber(totalRes)} / ${formatLocalizedNumber(lowCount)}` },
          ],
        };
      }

      case 'product_distribution': {
        const agg = new Map<
          string,
          { name: string; unit: string; qty: number; value: number; deliveries: number }
        >();
        filteredDistributions.forEach((d) => {
          (d.deliveredItems || []).forEach((it) => {
            if (productFilter !== 'all' && it.productId !== productFilter) return;
            const cur = agg.get(it.productId) || {
              name: it.productName,
              unit: it.unit,
              qty: 0,
              value: 0,
              deliveries: 0,
            };
            cur.qty += Number(it.quantity) || 0;
            cur.value += Number(it.price) || 0;
            cur.deliveries += 1;
            agg.set(it.productId, cur);
          });
        });
        const items = Array.from(agg.entries());
        const totalQty = items.reduce((s, [, v]) => s + v.qty, 0);
        const totalVal = items.reduce((s, [, v]) => s + v.value, 0);
        const stockLogsCount = stockLogs.filter((l) => l.type === 'distribution_deduct').length;
        return {
          headers: isEn
            ? ['#', 'Product Name', 'Unit', 'Deliveries', 'Total Distributed Qty', 'Total Value (BDT)']
            : ['#', 'পণ্যের নাম', 'একক', 'বিতরণ সংখ্যা', 'মোট বিতরণকৃত পরিমাণ', 'মোট মূল্য (৳)'],
          rows: items.map(([, v], i) => [
            i + 1,
            v.name,
            v.unit,
            v.deliveries,
            Number(v.qty.toFixed(2)),
            Math.round(v.value),
          ]),
          summaryMetrics: [
            { label: bi('পণ্যের সংখ্যা', 'Products'), value: formatLocalizedNumber(items.length) },
            { label: bi('মোট বিতরণকৃত একক', 'Total Units'), value: formatLocalizedNumber(Math.round(totalQty * 100) / 100) },
            { label: bi('মোট আদায় মূল্য', 'Total Value'), value: `৳${formatLocalizedNumber(Math.round(totalVal))}` },
            { label: bi('স্টক কর্তন লগ', 'Stock Deduct Logs'), value: formatLocalizedNumber(stockLogsCount) },
          ],
        };
      }

      case 'daily_distribution': {
        const totalAmount = filteredDistributions.reduce((s, d) => s + (d.totalPrice || 0), 0);
        const uniqueDates = new Set(filteredDistributions.map((d) => d.distributionDate)).size;
        const nomineeCount = filteredDistributions.filter((d) => d.collectedBy === 'nominee').length;
        return {
          headers: isEn
            ? ['#', 'Date', 'Schedule', 'Card No.', 'Beneficiary', 'NID', 'Ward', 'Items', 'Amount (BDT)', 'Collector', 'Verified By']
            : ['#', 'তারিখ', 'সময়সূচি', 'কার্ড নম্বর', 'গ্রাহকের নাম', 'NID', 'ওয়ার্ড', 'পণ্য বিবরণ', 'মূল্য (৳)', 'সংগ্রহকারী', 'যাচাইকারী'],
          rows: filteredDistributions.map((d, i) => {
            const ben = benByNid.get(d.nidNumber);
            const itemsText = (d.deliveredItems || [])
              .map((it) => `${it.productName} (${it.quantity} ${it.unit})`)
              .join(', ');
            return [
              i + 1,
              d.distributionDate || '—',
              d.scheduleTitle || '—',
              d.cardNumber || '—',
              d.beneficiaryName || '—',
              formatNidCell(d.nidNumber),
              d.ward || ben?.ward || '—',
              itemsText || '—',
              d.totalPrice || 0,
              d.collectedBy === 'nominee'
                ? `${bi('নমিনি', 'Nominee')}: ${d.collectorName || '—'}`
                : bi('নিজ গ্রাহক', 'Beneficiary'),
              d.confirmedByEmail || '—',
            ];
          }),
          summaryMetrics: [
            { label: bi('মোট বিতরণ', 'Total Deliveries'), value: formatLocalizedNumber(filteredDistributions.length) },
            { label: bi('মোট আদায়', 'Total Amount'), value: `৳${formatLocalizedNumber(Math.round(totalAmount))}` },
            { label: bi('বিতরণ দিবস', 'Active Days'), value: formatLocalizedNumber(uniqueDates) },
            { label: bi('নমিনি গ্রহণ', 'Via Nominee'), value: formatLocalizedNumber(nomineeCount) },
          ],
        };
      }

      case 'monthly_distribution': {
        const byMonth = new Map<
          string,
          { count: number; uniqueCards: Set<string>; totalPrice: number; nomineeCount: number }
        >();
        filteredDistributions.forEach((d) => {
          const mk = (d.distributionDate || '').slice(0, 7) || 'Unknown';
          const cur = byMonth.get(mk) || {
            count: 0,
            uniqueCards: new Set<string>(),
            totalPrice: 0,
            nomineeCount: 0,
          };
          cur.count += 1;
          cur.uniqueCards.add(d.nidNumber);
          cur.totalPrice += d.totalPrice || 0;
          if (d.collectedBy === 'nominee') cur.nomineeCount += 1;
          byMonth.set(mk, cur);
        });
        const sorted = Array.from(byMonth.entries()).sort((a, b) => b[0].localeCompare(a[0]));
        const sumAmt = sorted.reduce((s, [, v]) => s + v.totalPrice, 0);
        return {
          headers: isEn
            ? ['#', 'Month (YYYY-MM)', 'Total Deliveries', 'Unique Beneficiaries', 'Nominee Pickups', 'Total Collected (BDT)']
            : ['#', 'মাস (YYYY-MM)', 'মোট বিতরণ', 'মোট স্বতন্ত্র গ্রাহক', 'নমিনি কর্তৃক গ্রহণ', 'মোট আদায়কৃত মূল্য (৳)'],
          rows: sorted.map(([mk, v], i) => [
            i + 1,
            mk,
            v.count,
            v.uniqueCards.size,
            v.nomineeCount,
            Math.round(v.totalPrice),
          ]),
          summaryMetrics: [
            { label: bi('মোট মাস', 'Months'), value: formatLocalizedNumber(sorted.length) },
            { label: bi('মোট বিতরণ', 'Total Deliveries'), value: formatLocalizedNumber(filteredDistributions.length) },
            { label: bi('মোট আদায়', 'Total Amount'), value: `৳${formatLocalizedNumber(Math.round(sumAmt))}` },
          ],
        };
      }

      case 'area_distribution': {
        const byWard = new Map<
          string,
          { reg: number; approved: number; dist: number; amount: number }
        >();
        beneficiaries.forEach((b) => {
          if (!matchWard(b.ward)) return;
          const key = (b.ward || bi('অনির্ধারিত', 'Unassigned')).trim();
          const cur = byWard.get(key) || { reg: 0, approved: 0, dist: 0, amount: 0 };
          cur.reg += 1;
          if (b.status === 'approved' && !b.isSuspended) cur.approved += 1;
          byWard.set(key, cur);
        });
        filteredDistributions.forEach((d) => {
          const ben = benByNid.get(d.nidNumber);
          const key = (d.ward || ben?.ward || bi('অনির্ধারিত', 'Unassigned')).trim();
          const cur = byWard.get(key) || { reg: 0, approved: 0, dist: 0, amount: 0 };
          cur.dist += 1;
          cur.amount += d.totalPrice || 0;
          byWard.set(key, cur);
        });
        const sorted = Array.from(byWard.entries()).sort((a, b) => b[1].dist - a[1].dist);
        const totalDist = sorted.reduce((s, [, v]) => s + v.dist, 0);
        const totalAmt = sorted.reduce((s, [, v]) => s + v.amount, 0);
        return {
          headers: isEn
            ? ['#', 'Area / Ward', 'Registered', 'Approved', 'Distributions', 'Coverage (%)', 'Amount (BDT)']
            : ['#', 'এলাকা / ওয়ার্ড', 'নিবন্ধিত গ্রাহক', 'অনুমোদিত গ্রাহক', 'মোট বিতরণ', 'কভারেজ (%)', 'আদায়কৃত মূল্য (৳)'],
          rows: sorted.map(([w, v], i) => [
            i + 1,
            w,
            v.reg,
            v.approved,
            v.dist,
            v.approved > 0 ? `${Math.round((v.dist / v.approved) * 100)}%` : '0%',
            Math.round(v.amount),
          ]),
          summaryMetrics: [
            { label: bi('মোট এলাকা', 'Areas / Wards'), value: formatLocalizedNumber(sorted.length) },
            { label: bi('মোট বিতরণ', 'Distributions'), value: formatLocalizedNumber(totalDist) },
            { label: bi('মোট আদায়', 'Total Collected'), value: `৳${formatLocalizedNumber(Math.round(totalAmt))}` },
          ],
        };
      }

      case 'beneficiary_limits': {
        const curMonth = new Date().toISOString().slice(0, 7);
        const prodMap = new Map(products.map((p) => [p.id, p]));
        const usageMap = new Map(
          beneficiaryUsage.map((u) => [`${u.nidNumber}_${u.monthKey}`, u])
        );
        const list = beneficiaryLimits.filter((cfg) => {
          if (!matchWard(cfg.ward)) return false;
          if (!matchCustomer(cfg.beneficiaryName, cfg.nidNumber, cfg.cardNumber)) return false;
          if (statusFilter === 'special' && !cfg.hasSpecialQuota) return false;
          return true;
        });
        const rows: Array<Array<string | number>> = [];
        let idx = 1;
        list.forEach((cfg) => {
          const mk = cfg.monthKey || curMonth;
          const usage = usageMap.get(`${cfg.nidNumber}_${mk}`);
          Object.entries(cfg.productLimits || {}).forEach(([pid, ov]) => {
            if (productFilter !== 'all' && pid !== productFilter) return;
            const prod = prodMap.get(pid);
            const received = usage?.receivedByProduct?.[pid] || 0;
            const allowed = (Number(ov.monthlyLimit) || 0) + (Number(ov.specialQuota) || 0);
            const remaining = Math.max(0, allowed - received);
            rows.push([
              idx++,
              cfg.cardNumber || '—',
              cfg.beneficiaryName,
              formatNidCell(cfg.nidNumber),
              cfg.ward || '—',
              prod?.name || pid,
              mk,
              ov.monthlyLimit || 0,
              ov.specialQuota || 0,
              received,
              remaining,
              cfg.specialQuotaReason || ov.note || '—',
            ]);
          });
        });
        const specialCount = list.filter((c) => c.hasSpecialQuota).length;
        return {
          headers: isEn
            ? ['#', 'Card No.', 'Beneficiary', 'NID', 'Ward', 'Product', 'Month', 'Limit', 'Special Quota', 'Received', 'Remaining', 'Reason / Note']
            : ['#', 'কার্ড নম্বর', 'গ্রাহকের নাম', 'NID', 'ওয়ার্ড', 'পণ্য', 'মাস', 'মাসিক সীমা', 'বিশেষ কোটা', 'গৃহীত', 'অবশিষ্ট', 'কারণ / নোট'],
          rows,
          summaryMetrics: [
            { label: bi('কনফিগারকৃত গ্রাহক', 'Configured Users'), value: formatLocalizedNumber(list.length) },
            { label: bi('বিশেষ কোটা', 'Special Quotas'), value: formatLocalizedNumber(specialCount) },
            { label: bi('মোট পণ্য সীমা', 'Limit Rules'), value: formatLocalizedNumber(rows.length) },
          ],
        };
      }

      case 'complaints': {
        const list = supportTickets.filter((t) => {
          if (!matchWard(t.ward)) return false;
          if (!matchCustomer(t.citizenName, t.nidNumber, t.cardNumber, t.contactPhone)) return false;
          if (statusFilter !== 'all' && t.status !== statusFilter) return false;
          if (saLow && (t.assignedToEmail || '').toLowerCase() !== saLow && (t.handledBy || '').toLowerCase() !== saLow) {
            return false;
          }
          const d = getIsoDate(t.createdAt, t.createdAtIso);
          if ((dateFrom || dateTo || exactDate) && !matchesDateRange(d, dateFrom, dateTo, exactDate)) {
            return false;
          }
          return true;
        });
        const resolved = list.filter((t) => t.status === 'resolved' || t.status === 'closed').length;
        const active = list.length - resolved;
        return {
          headers: isEn
            ? ['#', 'Ticket ID', 'Date', 'Citizen', 'NID', 'Ward', 'Category', 'Subject', 'Status', 'Assigned To', 'Resolution Note']
            : ['#', 'টিকেট কোড', 'তারিখ', 'গ্রাহকের নাম', 'NID', 'ওয়ার্ড', 'ক্যাটাগরি', 'বিষয়', 'অবস্থা', 'দায়িত্বপ্রাপ্ত', 'সমাধান নোট'],
          rows: list.map((t, i) => [
            i + 1,
            t.ticketCode || t.id.slice(0, 8).toUpperCase(),
            getIsoDate(t.createdAt, t.createdAtIso) || '—',
            t.citizenName || '—',
            formatNidCell(t.nidNumber),
            t.ward || '—',
            t.category,
            t.subject,
            t.status,
            t.assignedToName || t.assignedToEmail || t.handledBy || '—',
            t.resolutionReport || t.staffReply || '—',
          ]),
          summaryMetrics: [
            { label: bi('মোট অভিযোগ', 'Total Complaints'), value: formatLocalizedNumber(list.length) },
            { label: bi('চলমান / অপেক্ষমাণ', 'Active / Open'), value: formatLocalizedNumber(active) },
            { label: bi('সমাধান / বন্ধ', 'Resolved / Closed'), value: formatLocalizedNumber(resolved) },
          ],
        };
      }

      case 'cancellations': {
        const list = schedules.filter((s) => {
          const isRelevant =
            s.status === 'cancelled' || Boolean(s.rescheduledDate) || Boolean(s.rescheduledFromId);
          if (!isRelevant) return false;
          if (!matchWard(s.ward)) return false;
          if (!matchesDateRange(s.distributionDate || '', dateFrom, dateTo, exactDate)) return false;
          if (q && !s.title.toLowerCase().includes(q) && !(s.cancellationReason || '').toLowerCase().includes(q)) {
            return false;
          }
          return true;
        });
        const cancelled = list.filter((s) => s.status === 'cancelled').length;
        const rescheduled = list.filter((s) => Boolean(s.rescheduledDate || s.rescheduledFromId)).length;
        const released = list.filter((s) => s.reservationReleased).length;
        return {
          headers: isEn
            ? ['#', 'Original Date', 'Schedule Title', 'Ward', 'Status', 'Category', 'Reason', 'New Date', 'Stock Released', 'Cancelled By']
            : ['#', 'মূল তারিখ', 'সময়সূচি', 'ওয়ার্ড', 'অবস্থা', 'কারণের ধরন', 'বাতিলের কারণ', 'নতুন তারিখ', 'স্টক মুক্ত?', 'বাতিলকারী'],
          rows: list.map((s, i) => [
            i + 1,
            s.distributionDate,
            s.title,
            s.ward || bi('সকল ওয়ার্ড', 'All Wards'),
            s.status === 'cancelled' ? bi('বাতিল', 'Cancelled') : bi('পুনর্নির্ধারিত', 'Rescheduled'),
            s.cancellationCategory || '—',
            s.cancellationReason || '—',
            s.rescheduledDate || '—',
            s.reservationReleased ? bi('হ্যাঁ', 'Yes') : bi('প্রযোজ্য নয় / না', 'N/A / No'),
            s.cancelledBy || s.createdBy || '—',
          ]),
          summaryMetrics: [
            { label: bi('মোট রেকর্ড', 'Total Records'), value: formatLocalizedNumber(list.length) },
            { label: bi('বাতিল সময়সূচি', 'Cancelled'), value: formatLocalizedNumber(cancelled) },
            { label: bi('পুনর্নির্ধারিত', 'Rescheduled'), value: formatLocalizedNumber(rescheduled) },
            { label: bi('স্টক রিজার্ভ মুক্ত', 'Stock Released'), value: formatLocalizedNumber(released) },
          ],
        };
      }

      case 'attendance': {
        const list = filteredDistributions;
        const present = list.filter((d) => d.attendanceConfirmed !== false).length;
        const selfCount = list.filter((d) => d.collectedBy !== 'nominee').length;
        const nomCount = list.filter((d) => d.collectedBy === 'nominee').length;
        return {
          headers: isEn
            ? ['#', 'Date', 'Schedule', 'Card No.', 'Beneficiary', 'NID', 'Ward', 'Attendance', 'Collected By', 'Verified By']
            : ['#', 'তারিখ', 'সময়সূচি', 'কার্ড নম্বর', 'গ্রাহকের নাম', 'NID', 'ওয়ার্ড', 'হাজিরা অবস্থা', 'উপস্থিত ব্যক্তি', 'যাচাইকারী'],
          rows: list.map((d, i) => {
            const ben = benByNid.get(d.nidNumber);
            return [
              i + 1,
              d.distributionDate,
              d.scheduleTitle,
              d.cardNumber,
              d.beneficiaryName,
              formatNidCell(d.nidNumber),
              d.ward || ben?.ward || '—',
              d.attendanceConfirmed !== false ? bi('উপস্থিত (যাচাইকৃত)', 'Present (Verified)') : bi('অনিশ্চিত', 'Unconfirmed'),
              d.collectedBy === 'nominee'
                ? `${bi('নমিনি', 'Nominee')}: ${d.collectorName || '—'}`
                : bi('নিজ গ্রাহক', 'Self'),
              d.confirmedByEmail || '—',
            ];
          }),
          summaryMetrics: [
            { label: bi('মোট হাজিরা', 'Verified Attendance'), value: formatLocalizedNumber(present) },
            { label: bi('নিজ উপস্থিতি', 'Self'), value: formatLocalizedNumber(selfCount) },
            { label: bi('নমিনি উপস্থিতি', 'Nominee'), value: formatLocalizedNumber(nomCount) },
          ],
        };
      }

      case 'sub_admin_activity': {
        const list = subAdmins.filter((sa) => {
          if (saLow && sa.email.toLowerCase() !== saLow) return false;
          if (!matchWard(sa.assignedWard)) return false;
          if (q && !sa.name.toLowerCase().includes(q) && !sa.email.toLowerCase().includes(q)) return false;
          return true;
        });
        return {
          headers: isEn
            ? ['#', 'Name', 'Email', 'Assigned Ward', 'Phone', 'Status', 'Users Approved', 'QR Distributions', 'Tickets Handled', 'Audit Actions']
            : ['#', 'সাব-অ্যাডমিনের নাম', 'ইমেইল', 'নির্ধারিত ওয়ার্ড', 'মোবাইল', 'অবস্থা', 'গ্রাহক অনুমোদন', 'QR বিতরণ', 'অভিযোগ নিষ্পত্তি', 'মোট লগ কার্যক্রম'],
          rows: list.map((sa, i) => {
            const em = sa.email.toLowerCase();
            const approvedCnt = beneficiaries.filter((b) => (b.approvedBy || '').toLowerCase() === em).length;
            const distCnt = filteredDistributions.filter((d) => (d.confirmedByEmail || '').toLowerCase() === em).length;
            const tktCnt = supportTickets.filter(
              (t) =>
                (t.handledBy || '').toLowerCase() === em ||
                (t.assignedToEmail || '').toLowerCase() === em
            ).length;
            const logCnt = auditLogs.filter((l) => l.actorEmail.toLowerCase() === em).length;
            return [
              i + 1,
              sa.name,
              sa.email,
              sa.assignedWard || '—',
              sa.phone || '—',
              sa.isSuspended ? bi('স্থগিত', 'Suspended') : bi('সক্রিয়', 'Active'),
              approvedCnt,
              distCnt,
              tktCnt,
              logCnt,
            ];
          }),
          summaryMetrics: [
            { label: bi('মোট সাব-অ্যাডমিন', 'Total Sub-Admins'), value: formatLocalizedNumber(list.length) },
            {
              label: bi('সক্রিয়', 'Active'),
              value: formatLocalizedNumber(list.filter((s) => !s.isSuspended).length),
            },
            {
              label: bi('স্থগিত', 'Suspended'),
              value: formatLocalizedNumber(list.filter((s) => s.isSuspended).length),
            },
          ],
        };
      }

      case 'qr_verification': {
        const list = filteredDistributions;
        return {
          headers: isEn
            ? ['#', 'Record ID', 'Date', 'Card No.', 'Beneficiary', 'NID', 'Ward', 'Collector Type', 'Collector NID', 'Verified By', 'Time']
            : ['#', 'রেকর্ড আইডি', 'তারিখ', 'কার্ড নম্বর', 'গ্রাহকের নাম', 'NID', 'ওয়ার্ড', 'সংগ্রহের ধরন', 'সংগ্রহকারীর NID', 'স্ক্যান ও যাচাইকারী', 'সময়'],
          rows: list.map((d, i) => {
            const ben = benByNid.get(d.nidNumber);
            const timeStr = d.confirmedAt?.toDate
              ? d.confirmedAt.toDate().toLocaleTimeString(isEn ? 'en-GB' : 'bn-BD', {
                  hour: '2-digit',
                  minute: '2-digit',
                })
              : '—';
            return [
              i + 1,
              d.id.slice(0, 18),
              d.distributionDate,
              d.cardNumber,
              d.beneficiaryName,
              formatNidCell(d.nidNumber),
              d.ward || ben?.ward || '—',
              d.collectedBy === 'nominee' ? bi('নমিনি', 'Nominee') : bi('স্বয়ং গ্রাহক', 'Beneficiary'),
              d.collectorNid ? formatNidCell(d.collectorNid) : '—',
              d.confirmedByEmail || '—',
              timeStr,
            ];
          }),
          summaryMetrics: [
            { label: bi('যাচাইকৃত QR স্ক্যান', 'Verified QR Scans'), value: formatLocalizedNumber(list.length) },
            {
              label: bi('নমিনি যাচাই', 'Nominee Verifications'),
              value: formatLocalizedNumber(list.filter((d) => d.collectedBy === 'nominee').length),
            },
          ],
        };
      }

      case 'audit_logs': {
        const list = auditLogs.filter((l) => {
          if (!matchWard(l.area)) return false;
          if (saLow && l.actorEmail.toLowerCase() !== saLow) return false;
          if (statusFilter !== 'all' && (l.result || 'success') !== statusFilter) return false;
          const d = getIsoDate(l.createdAt, l.createdAtIso);
          if ((dateFrom || dateTo || exactDate) && !matchesDateRange(d, dateFrom, dateTo, exactDate)) {
            return false;
          }
          if (
            q &&
            !l.action.toLowerCase().includes(q) &&
            !l.details.toLowerCase().includes(q) &&
            !l.actorEmail.toLowerCase().includes(q) &&
            !(l.logCode || '').toLowerCase().includes(q)
          ) {
            return false;
          }
          return true;
        });
        return {
          headers: isEn
            ? ['#', 'Log Code', 'Date', 'Category', 'Action', 'Actor', 'Role', 'Area', 'Result', 'Prev -> New', 'Details']
            : ['#', 'লগ কোড', 'তারিখ', 'বিভাগ', 'কার্যক্রম', 'সম্পাদনকারী', 'ভূমিকা', 'এলাকা', 'ফলাফল', 'পূর্ব -> নতুন', 'বিস্তারিত (মাস্কড)'],
          rows: list.map((l, i) => [
            i + 1,
            l.logCode || l.id.slice(0, 10),
            getIsoDate(l.createdAt, l.createdAtIso) || '—',
            l.category,
            l.action,
            l.actorEmail,
            l.actorRole,
            l.area || '—',
            l.result || 'success',
            l.previousValue || l.newValue ? `${l.previousValue || '—'} → ${l.newValue || '—'}` : '—',
            l.details,
          ]),
          summaryMetrics: [
            { label: bi('মোট লগ', 'Total Logs'), value: formatLocalizedNumber(list.length) },
            {
              label: bi('সফল', 'Success'),
              value: formatLocalizedNumber(list.filter((l) => (l.result || 'success') === 'success').length),
            },
            {
              label: bi('ব্যর্থ / ব্লকড', 'Failed / Blocked'),
              value: formatLocalizedNumber(list.filter((l) => l.result === 'failure' || l.result === 'blocked').length),
            },
          ],
        };
      }
    }
  }, [
    activeDef.key,
    beneficiaries,
    products,
    schedules,
    distributions,
    stockLogs,
    beneficiaryLimits,
    beneficiaryUsage,
    supportTickets,
    subAdmins,
    auditLogs,
    benByNid,
    effectiveWard,
    dateFrom,
    dateTo,
    exactDate,
    productFilter,
    customerSearch,
    subAdminFilter,
    statusFilter,
    maskNidEnabled,
    isEn,
    bi,
    formatLocalizedNumber,
  ]);

  const buildPayload = (): ExportReportPayload => {
    const dateRangeLabel = exactDate
      ? exactDate
      : dateFrom || dateTo
        ? `${dateFrom || '...'} → ${dateTo || '...'}`
        : bi('সকল তারিখ', 'All Dates');

    const parts: string[] = [];
    parts.push(`${bi('এলাকা', 'Area')}: ${effectiveWard || bi('সকল', 'All')}`);
    if (productFilter !== 'all') {
      const pn = products.find((p) => p.id === productFilter)?.name || productFilter;
      parts.push(`${bi('পণ্য', 'Product')}: ${pn}`);
    }
    if (subAdminFilter !== 'all') parts.push(`${bi('সাব-অ্যাডমিন', 'Sub-Admin')}: ${subAdminFilter}`);
    if (statusFilter !== 'all') parts.push(`${bi('অবস্থা', 'Status')}: ${statusFilter}`);
    if (customerSearch.trim()) parts.push(`${bi('খোঁজ', 'Search')}: "${customerSearch.trim()}"`);

    return {
      fileBaseName: `tcb-${activeDef.key}`,
      sheetName: activeDef.code,
      brandName: settings.brandName || 'জনসেবা ন্যায্যমূল্য কেন্দ্র',
      brandSubtitle: settings.brandSubtitle,
      reportTitle: isEn ? activeDef.en : activeDef.bn,
      reportCode: activeDef.code,
      lang,
      generatedBy: actorEmail,
      generatedByRole: actorRole,
      dateRangeLabel,
      filterSummary: parts.join(' · '),
      totalCountLabel: `${bi('মোট রেকর্ড', 'Total Records')}: ${formatLocalizedNumber(builtReport.rows.length)}`,
      summaryMetrics: builtReport.summaryMetrics,
      headers: builtReport.headers,
      rows: builtReport.rows,
      privacyNote: maskNidEnabled
        ? bi(
            'গোপনীয়তা সুরক্ষা: এই রিপোর্টে গ্রাহকের পূর্ণ NID নম্বর স্বয়ংক্রিয়ভাবে মাস্ক করা হয়েছে।',
            'Privacy Notice: Full beneficiary NID numbers are masked in this export.'
          )
        : bi(
            'সতর্কতা: এই রিপোর্টে পূর্ণ NID রয়েছে — শুধুমাত্র অনুমোদিত সরকারি/প্রশাসনিক কাজে ব্যবহার করুন।',
            'Warning: Unmasked NID export — handle strictly for authorized administrative review.'
          ),
    };
  };

  const handleExport = async (format: 'pdf' | 'xlsx') => {
    if (!canExportReports || exporting) return;
    setExporting(format);
    try {
      const payload = buildPayload();
      if (format === 'xlsx') {
        exportReportToXlsx(payload);
      } else {
        exportReportToPdf(payload);
      }
      await recordAuditLog({
        category: 'report',
        action: `রিপোর্ট এক্সপোর্ট (${format.toUpperCase()} · ${activeDef.code})`,
        details: `${activeDef.bn} · রেকর্ড: ${builtReport.rows.length} · NID মাস্কড: ${maskNidEnabled ? 'হ্যাঁ' : 'না'}`,
        actorEmail,
        actorRole,
        targetId: activeDef.code,
        area: effectiveWard || undefined,
      });
      onNotify?.(
        format === 'xlsx'
          ? bi(
              `${activeDef.bn} Excel (.xlsx) ফাইল ডাউনলোড শুরু হয়েছে।`,
              `${activeDef.en} Excel (.xlsx) download started.`
            )
          : bi(
              `${activeDef.bn} PDF প্রিন্ট/সেভ ডায়ালগ খোলা হয়েছে।`,
              `${activeDef.en} PDF print/save dialog opened.`
            )
      );
    } finally {
      setTimeout(() => setExporting(null), 400);
    }
  };

  if (!canExportReports) {
    return (
      <div className="glass-card-3d rounded-2xl border border-amber-400/30 p-5 text-xs text-amber-200 flex items-center gap-3">
        <Lock className="h-5 w-5 text-amber-300 shrink-0" />
        <div>
          <p className="font-bold text-white">
            {bi('রিপোর্ট এক্সপোর্ট অনুমতি সীমাবদ্ধ', 'Report Export Restricted')}
          </p>
          <p className="text-slate-300 mt-0.5">
            {bi(
              'এই অ্যাকাউন্টের জন্য PDF/Excel রিপোর্ট এক্সপোর্ট অনুমতি চালু নেই। অনুগ্রহ করে সুপার অ্যাডমিনের সাথে যোগাযোগ করুন।',
              'PDF/Excel export permission is disabled for this account. Contact the Super Admin.'
            )}
          </p>
        </div>
      </div>
    );
  }

  const previewRows = builtReport.rows.slice(0, 8);

  return (
    <div className="glass-card-3d rounded-2xl border border-cyan-400/30 p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="orb-3d-blue flex h-10 w-10 items-center justify-center rounded-xl text-white shrink-0">
            <FileSpreadsheet className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-base font-bold text-white">
              {bi(
                'প্রফেশনাল PDF ও Excel (.xlsx) রিপোর্ট এক্সপোর্ট সেন্টার',
                'Professional PDF & Excel (.xlsx) Report Export Center'
              )}
            </h3>
            <p className="text-xs text-slate-300">
              {bi(
                `TCB লোগো, তারিখ সীমা, সারাংশ ও অনুমোদিত স্বাক্ষরের স্থানসহ ${availableReports.length} ধরনের অফিসিয়াল রিপোর্ট`,
                `${availableReports.length} official reports with TCB emblem, date range, KPI summary & signature lines`
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={exporting !== null}
            onClick={() => void handleExport('pdf')}
            className="btn-3d-blue inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold text-white cursor-pointer disabled:opacity-60"
          >
            <FileText className="h-3.5 w-3.5" />
            <span>{exporting === 'pdf' ? bi('তৈরি হচ্ছে...', 'Preparing...') : bi('PDF এক্সপোর্ট', 'Export PDF')}</span>
          </button>
          <button
            type="button"
            disabled={exporting !== null}
            onClick={() => void handleExport('xlsx')}
            className="btn-3d-emerald inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold text-white cursor-pointer disabled:opacity-60"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            <span>{exporting === 'xlsx' ? bi('তৈরি হচ্ছে...', 'Preparing...') : 'Excel (.xlsx)'}</span>
          </button>
        </div>
      </div>

      {!isAdmin && (
        <div className="rounded-xl border border-sky-400/30 bg-sky-950/35 px-3.5 py-2 text-[11px] text-sky-200 flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-sky-300 shrink-0" />
          <span>
            {bi(
              `এলাকাভিত্তিক অনুমতি: আপনি শুধুমাত্র নির্ধারিত ওয়ার্ড (${lockedWard || 'নির্ধারিত এলাকা'})-এর অনুমোদিত রিপোর্ট এক্সপোর্ট করতে পারবেন।`,
              `Area-Scoped RBAC: Exports are strictly limited to your assigned ward (${lockedWard || 'Assigned Area'}).`
            )}
          </span>
        </div>
      )}

      {/* Report Selector Chips + Dropdown */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 items-end">
        <div className="lg:col-span-2">
          <label className="block text-[11px] font-semibold text-slate-300 mb-1">
            {bi('রিপোর্টের ধরন নির্বাচন করুন (মোট ১৬টি অফিসিয়াল রিপোর্ট)', 'Select Official Report Type')}
          </label>
          <select
            value={activeDef.key}
            onChange={(e) => {
              setSelectedKey(e.target.value as OfficialReportKey);
              setStatusFilter('all');
            }}
            className="w-full rounded-xl border border-slate-700 bg-[#071538] px-3 py-2 text-xs font-semibold text-white"
          >
            {availableReports.map((r) => (
              <option key={r.key} value={r.key}>
                {r.code} — {isEn ? r.en : r.bn}
              </option>
            ))}
          </select>
        </div>

        <label className="flex items-center gap-2 rounded-xl border border-emerald-400/30 bg-emerald-950/25 px-3 py-2 text-xs text-emerald-200 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={maskNidEnabled}
            onChange={(e) => setMaskNidEnabled(e.target.checked)}
            className="accent-emerald-400 h-3.5 w-3.5"
          />
          <span className="text-[11px] font-medium">
            {bi('গোপনীয়তা: NID মাস্ক করুন', 'Privacy: Mask NID (1234****89)')}
          </span>
        </label>
      </div>

      {/* Filters Grid */}
      <div className="rounded-xl border border-slate-700/70 bg-[#061435]/80 p-3.5 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-cyan-200">
            <Filter className="h-3.5 w-3.5" />
            {bi('ফিল্টার অপশনসমূহ', 'Report Filters')}
          </span>
          <button
            type="button"
            onClick={resetFilters}
            className="inline-flex items-center gap-1 text-[11px] text-slate-300 hover:text-white cursor-pointer"
          >
            <RotateCcw className="h-3 w-3" />
            <span>{bi('রিসেট', 'Reset')}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
          <div>
            <label className="block text-[10px] text-slate-400 mb-0.5">{bi('শুরুর তারিখ', 'From Date')}</label>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(e.target.value);
                setExactDate('');
              }}
              className="w-full rounded-lg border border-slate-700 bg-[#081840] px-2.5 py-1.5 text-[11px] text-white"
            />
          </div>
          <div>
            <label className="block text-[10px] text-slate-400 mb-0.5">{bi('শেষের তারিখ', 'To Date')}</label>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
                setExactDate('');
              }}
              className="w-full rounded-lg border border-slate-700 bg-[#081840] px-2.5 py-1.5 text-[11px] text-white"
            />
          </div>
          <div>
            <label className="block text-[10px] text-slate-400 mb-0.5">{bi('নির্দিষ্ট বিতরণ তারিখ', 'Specific Date')}</label>
            <input
              type="date"
              value={exactDate}
              onChange={(e) => {
                setExactDate(e.target.value);
                if (e.target.value) {
                  setDateFrom('');
                  setDateTo('');
                }
              }}
              className="w-full rounded-lg border border-slate-700 bg-[#081840] px-2.5 py-1.5 text-[11px] text-white"
            />
          </div>
          <div>
            <label className="block text-[10px] text-slate-400 mb-0.5">{bi('এলাকা / ওয়ার্ড', 'Area / Ward')}</label>
            <select
              value={lockedWard || wardFilter}
              disabled={Boolean(lockedWard)}
              onChange={(e) => setWardFilter(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-[#081840] px-2.5 py-1.5 text-[11px] text-white disabled:opacity-70"
            >
              {!lockedWard && <option value="all">{bi('সকল ওয়ার্ড', 'All Wards')}</option>}
              {wardOptions.map((w) => (
                <option key={w} value={w}>
                  {w}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[10px] text-slate-400 mb-0.5">{bi('পণ্য', 'Product')}</label>
            <select
              value={productFilter}
              onChange={(e) => setProductFilter(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-[#081840] px-2.5 py-1.5 text-[11px] text-white"
            >
              <option value="all">{bi('সকল পণ্য', 'All Products')}</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          {isAdmin && (
            <div>
              <label className="block text-[10px] text-slate-400 mb-0.5">{bi('সাব-অ্যাডমিন / যাচাইকারী', 'Sub-Admin / Staff')}</label>
              <select
                value={subAdminFilter}
                onChange={(e) => setSubAdminFilter(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-[#081840] px-2.5 py-1.5 text-[11px] text-white"
              >
                <option value="all">{bi('সকল স্টাফ', 'All Staff')}</option>
                {subAdmins.map((sa) => (
                  <option key={sa.email} value={sa.email}>
                    {sa.name} ({sa.assignedWard || sa.email})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="block text-[10px] text-slate-400 mb-0.5">{bi('অবস্থা (Status)', 'Status')}</label>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-[#081840] px-2.5 py-1.5 text-[11px] text-white"
            >
              <option value="all">{bi('সকল অবস্থা', 'All Statuses')}</option>
              {activeDef.key === 'total_users' && (
                <>
                  <option value="approved">{bi('অনুমোদিত', 'Approved')}</option>
                  <option value="pending">{bi('অপেক্ষমাণ', 'Pending')}</option>
                  <option value="rejected">{bi('বাতিলকৃত', 'Rejected')}</option>
                  <option value="suspended">{bi('স্থগিত', 'Suspended')}</option>
                </>
              )}
              {activeDef.key === 'product_stock' && (
                <>
                  <option value="low_stock">{bi('কম স্টক', 'Low Stock')}</option>
                  <option value="active">{bi('সক্রিয়', 'Active')}</option>
                  <option value="inactive">{bi('নিষ্ক্রিয়', 'Inactive')}</option>
                </>
              )}
              {activeDef.key === 'beneficiary_limits' && (
                <option value="special">{bi('শুধু বিশেষ কোটা', 'Special Quota Only')}</option>
              )}
              {activeDef.key === 'complaints' && (
                <>
                  <option value="submitted">{bi('জমা', 'Submitted')}</option>
                  <option value="under_review">{bi('পর্যালোচনাধীন', 'Under Review')}</option>
                  <option value="assigned">{bi('দায়িত্ব অর্পিত', 'Assigned')}</option>
                  <option value="in_progress">{bi('চলমান', 'In Progress')}</option>
                  <option value="resolved">{bi('সমাধানকৃত', 'Resolved')}</option>
                  <option value="rejected">{bi('প্রত্যাখ্যাত', 'Rejected')}</option>
                  <option value="closed">{bi('বন্ধ', 'Closed')}</option>
                </>
              )}
              {activeDef.key === 'audit_logs' && (
                <>
                  <option value="success">{bi('সফল', 'Success')}</option>
                  <option value="failure">{bi('ব্যর্থ', 'Failure')}</option>
                  <option value="blocked">{bi('ব্লকড', 'Blocked')}</option>
                </>
              )}
            </select>
          </div>

          <div className={isAdmin ? '' : 'lg:col-span-2'}>
            <label className="block text-[10px] text-slate-400 mb-0.5">
              {bi('গ্রাহক / কোড অনুসন্ধান', 'Search Customer / Code')}
            </label>
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={customerSearch}
                onChange={(e) => setCustomerSearch(e.target.value)}
                placeholder={bi('নাম, NID, কার্ড বা ফোন...', 'Name, NID, card or phone...')}
                className="w-full rounded-lg border border-slate-700 bg-[#081840] pl-8 pr-2.5 py-1.5 text-[11px] text-white placeholder:text-slate-500"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Live KPI Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        {builtReport.summaryMetrics.map((m) => (
          <div
            key={m.label}
            className="rounded-xl border border-slate-700/70 bg-[#061435]/90 px-3 py-2.5"
          >
            <p className="text-[10px] text-slate-400 truncate">{m.label}</p>
            <p className="text-sm font-bold text-white tabular-nums mt-0.5">{m.value}</p>
          </div>
        ))}
      </div>

      {/* Live Preview Table (First 8 rows) */}
      <div className="rounded-xl border border-slate-800 bg-[#050f29]/85 overflow-hidden">
        <div className="flex items-center justify-between px-3.5 py-2 border-b border-slate-800 text-[11px] text-slate-300">
          <span className="font-semibold text-white">
            {activeDef.code} · {isEn ? activeDef.en : activeDef.bn}
          </span>
          <span className="font-mono text-slate-400">
            {bi(
              `প্রিভিউ: ${previewRows.length} / মোট ${builtReport.rows.length} সারি`,
              `Preview: ${previewRows.length} of ${builtReport.rows.length} rows`
            )}
          </span>
        </div>

        {previewRows.length === 0 ? (
          <p className="py-6 text-center text-xs text-slate-400">
            {bi('নির্বাচিত ফিল্টারে কোনো তথ্য পাওয়া যায়নি।', 'No records match the selected filters.')}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[11px] border-collapse">
              <thead>
                <tr className="bg-[#0a1b44] text-cyan-200 border-b border-slate-800">
                  {builtReport.headers.map((h) => (
                    <th key={h} className="px-2.5 py-2 font-semibold whitespace-nowrap">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 text-slate-200">
                {previewRows.map((row, ri) => (
                  <tr key={ri} className="hover:bg-white/[0.03]">
                    {row.map((cell, ci) => (
                      <td key={ci} className="px-2.5 py-1.5 whitespace-nowrap max-w-[220px] truncate">
                        {String(cell ?? '—')}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
