import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  BadgeDollarSign,
  Bell,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  CreditCard,
  Headphones,
  HelpCircle,
  History,
  ImagePlus,
  PackageX,
  Scale,
  Send,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import {
  VALIDATION_RULES,
  type Beneficiary,
  type SupportTicket,
  type SupportTicketCategory,
  type SupportTicketStatus,
} from '../types';
import {
  compressSupportImage,
  createSupportTicket,
  getTicketStatusBengali,
  isSafeSupportAttachmentUrl,
  normalizeTicketStatus,
} from '../services/citizenWorkflowService';
import { formatTimestamp, normalizeBdPhone } from '../utils/helpers';
import { SupportOfficerIllustration } from './SubAdmin3DIllustrations';

interface CitizenSupportPanelProps {
  userUid: string;
  userEmail: string;
  citizenName: string;
  beneficiary: Beneficiary | null;
  tickets: SupportTicket[];
  isAdminPreview?: boolean;
  onTicketCreated: (message: string) => void;
  onNavigateCard: () => void;
  onNavigateSchedule: () => void;
}

export const COMPLAINT_CATEGORY_OPTIONS: Array<{
  id: SupportTicketCategory;
  label: string;
  hint: string;
  icon: React.ComponentType<{ className?: string }>;
  accent: string;
}> = [
  {
    id: 'registration_problem',
    label: 'নিবন্ধন সমস্যা',
    hint: 'আবেদন যাচাই, অনুমোদন বা তথ্য সংশোধন',
    icon: UserPlus,
    accent: 'text-indigo-300 border-indigo-400/35 bg-indigo-500/10',
  },
  {
    id: 'id_card_problem',
    label: 'আইডি কার্ড সমস্যা',
    hint: 'ডাউনলোড, QR কোড, ছবি বা হারানো কার্ড',
    icon: CreditCard,
    accent: 'text-cyan-300 border-cyan-400/35 bg-cyan-500/10',
  },
  {
    id: 'product_distribution_problem',
    label: 'পণ্য বিতরণ সমস্যা',
    hint: 'সময়সূচি, কেন্দ্র, লাইন বা প্রতিনিধি গ্রহণ',
    icon: CalendarDays,
    accent: 'text-emerald-300 border-emerald-400/35 bg-emerald-500/10',
  },
  {
    id: 'product_quantity_problem',
    label: 'পণ্যের পরিমাণ / ওজন',
    hint: 'কম ওজন বা নির্ধারিত কোটার চেয়ে কম পণ্য',
    icon: Scale,
    accent: 'text-amber-300 border-amber-400/35 bg-amber-500/10',
  },
  {
    id: 'product_quality_problem',
    label: 'পণ্যের মান সমস্যা',
    hint: 'মেয়াদোত্তীর্ণ, নষ্ট বা নিম্নমানের পণ্য',
    icon: PackageX,
    accent: 'text-orange-300 border-orange-400/35 bg-orange-500/10',
  },
  {
    id: 'staff_behaviour',
    label: 'কর্মী / ডিলারের আচরণ',
    hint: 'অসদাচরণ বা সেবা প্রদানে অবহেলা',
    icon: Users,
    accent: 'text-rose-300 border-rose-400/35 bg-rose-500/10',
  },
  {
    id: 'payment_price_problem',
    label: 'মূল্য / পেমেন্ট সমস্যা',
    hint: 'অতিরিক্ত দাম দাবি বা রশিদ সংক্রান্ত',
    icon: BadgeDollarSign,
    accent: 'text-fuchsia-300 border-fuchsia-400/35 bg-fuchsia-500/10',
  },
  {
    id: 'other_issues',
    label: 'অন্যান্য সমস্যা',
    hint: 'অ্যাপ বা যেকোনো সাধারণ অভিযোগ/সহায়তা',
    icon: HelpCircle,
    accent: 'text-slate-200 border-slate-400/35 bg-slate-500/15',
  },
];

export const TICKET_CATEGORY_LABEL: Record<SupportTicketCategory, string> = {
  // 8 standard categories (Feature 03)
  registration_problem: 'নিবন্ধন সমস্যা',
  id_card_problem: 'আইডি কার্ড সমস্যা',
  product_distribution_problem: 'পণ্য বিতরণ সমস্যা',
  product_quantity_problem: 'পণ্যের পরিমাণ / ওজন',
  product_quality_problem: 'পণ্যের মান সমস্যা',
  staff_behaviour: 'কর্মী / ডিলারের আচরণ',
  payment_price_problem: 'মূল্য / পেমেন্ট সমস্যা',
  other_issues: 'অন্যান্য সমস্যা',
  // Legacy keys preserved for older records
  complaint: 'অভিযোগ',
  problem_report: 'সমস্যা রিপোর্ট',
  id_card_help: 'আইডি কার্ড সহায়তা',
  registration_help: 'নিবন্ধন সহায়তা',
  distribution_help: 'বিতরণ সহায়তা',
};

export const TICKET_STATUS_META: Record<
  SupportTicketStatus,
  { label: string; badgeClass: string }
> = {
  submitted: {
    label: 'জমা হয়েছে',
    badgeClass: 'border-amber-400/45 bg-amber-500/20 text-amber-200',
  },
  under_review: {
    label: 'পর্যালোচনাধীন',
    badgeClass: 'border-cyan-400/45 bg-cyan-500/20 text-cyan-200',
  },
  assigned: {
    label: 'দায়িত্ব প্রদান',
    badgeClass: 'border-indigo-400/45 bg-indigo-500/20 text-indigo-200',
  },
  in_progress: {
    label: 'প্রক্রিয়াধীন',
    badgeClass: 'border-sky-400/45 bg-sky-500/20 text-sky-200',
  },
  resolved: {
    label: 'সমাধান হয়েছে',
    badgeClass: 'border-emerald-400/45 bg-emerald-500/20 text-emerald-200',
  },
  rejected: {
    label: 'প্রত্যাখ্যাত',
    badgeClass: 'border-rose-400/45 bg-rose-500/20 text-rose-200',
  },
  closed: {
    label: 'বন্ধ (Closed)',
    badgeClass: 'border-slate-400/45 bg-slate-500/25 text-slate-200',
  },
  // Legacy aliases
  open: {
    label: 'জমা হয়েছে',
    badgeClass: 'border-amber-400/45 bg-amber-500/20 text-amber-200',
  },
  in_review: {
    label: 'পর্যালোচনাধীন',
    badgeClass: 'border-cyan-400/45 bg-cyan-500/20 text-cyan-200',
  },
};

export const CitizenSupportPanel: React.FC<CitizenSupportPanelProps> = ({
  userUid,
  userEmail,
  citizenName,
  beneficiary,
  tickets,
  isAdminPreview = false,
  onTicketCreated,
  onNavigateCard,
  onNavigateSchedule,
}) => {
  const [category, setCategory] = useState<SupportTicketCategory>('product_distribution_problem');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [contactPhone, setContactPhone] = useState(beneficiary?.phone || '');
  const [attachmentUrl, setAttachmentUrl] = useState<string>('');
  const [attachmentName, setAttachmentName] = useState<string>('');
  const [uploadingImage, setUploadingImage] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | SupportTicketStatus>('all');
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);
  const [previewImage, setPreviewImage] = useState<{ url: string; name?: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const filteredTickets = useMemo(() => {
    if (statusFilter === 'all') return tickets;
    return tickets.filter((t) => normalizeTicketStatus(t.status) === statusFilter);
  }, [tickets, statusFilter]);

  const handleImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setUploadingImage(true);
    try {
      const compressed = await compressSupportImage(file);
      setAttachmentUrl(compressed.dataUrl);
      setAttachmentName(compressed.fileName);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ছবি আপলোড করা যায়নি।');
    } finally {
      setUploadingImage(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (isAdminPreview) {
      setError('প্রিভিউ মোডে নতুন অভিযোগ জমা দেওয়া যাবে না। সাধারণ গ্রাহক অ্যাকাউন্ট থেকে জমা দিন।');
      return;
    }

    const cleanSub = subject.trim();
    const cleanDesc = description.trim();
    const cleanPhone = contactPhone.trim() ? normalizeBdPhone(contactPhone) : '';

    if (cleanSub.length < 2 || cleanSub.length > 140) {
      setError('বিষয় ২ থেকে ১৪০ অক্ষরের মধ্যে লিখুন।');
      return;
    }
    if (cleanDesc.length < 5 || cleanDesc.length > 1000) {
      setError('বিস্তারিত বিবরণ কমপক্ষে ৫ অক্ষর এবং সর্বোচ্চ ১০০০ অক্ষরের মধ্যে লিখুন।');
      return;
    }
    if (cleanPhone && !VALIDATION_RULES.PHONE_REGEX.test(cleanPhone)) {
      setError('সঠিক ১১ ডিজিটের মোবাইল নম্বর দিন (অথবা ঘরটি ফাঁকা রাখুন)।');
      return;
    }

    setSubmitting(true);
    try {
      const res = await createSupportTicket({
        category,
        subject: cleanSub,
        description: cleanDesc,
        contactPhone: cleanPhone || undefined,
        nidNumber: beneficiary?.nidNumber,
        cardNumber: beneficiary?.cardNumber,
        citizenName: beneficiary?.name || citizenName || 'গ্রাহক',
        ward: beneficiary?.ward,
        attachmentUrl: attachmentUrl || undefined,
        attachmentName: attachmentName || undefined,
        ownerUid: userUid,
        ownerEmail: userEmail,
      });
      setSubject('');
      setDescription('');
      setAttachmentUrl('');
      setAttachmentName('');
      onTicketCreated(
        `আপনার অভিযোগ সফলভাবে জমা হয়েছে! টিকিট আইডি: ${res.ticket.ticketCode || res.ticket.id.slice(-8)}। নিচে লাইভ স্ট্যাটাস দেখতে পারবেন।`
      );
    } finally {
      setSubmitting(false);
    }
  };

  const renderStatusBadge = (status: SupportTicket['status']) => {
    const norm = normalizeTicketStatus(status);
    const meta = TICKET_STATUS_META[norm] || TICKET_STATUS_META.submitted;
    return (
      <span
        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10.5px] font-bold ${meta.badgeClass}`}
      >
        {norm === 'resolved' ? (
          <CheckCircle2 className="h-3 w-3" />
        ) : norm === 'rejected' ? (
          <XCircle className="h-3 w-3" />
        ) : norm === 'closed' ? (
          <Archive className="h-3 w-3" />
        ) : norm === 'in_progress' ? (
          <Wrench className="h-3 w-3" />
        ) : norm === 'assigned' ? (
          <UserCheck className="h-3 w-3" />
        ) : (
          <Clock className="h-3 w-3" />
        )}
        {meta.label}
      </span>
    );
  };

  return (
    <div className="mx-auto max-w-5xl space-y-4 pb-6">
      {/* Hero Banner */}
      <div className="glass-card-cyan rounded-2xl p-5 flex flex-col sm:flex-row items-center gap-5">
        <SupportOfficerIllustration className="h-24 w-24 shrink-0" />
        <div className="space-y-2 text-center sm:text-left flex-1">
          <div className="inline-flex items-center gap-1.5 text-cyan-200 text-xs font-bold">
            <Headphones className="h-4 w-4" />
            <span>অভিযোগ ও সহায়তা ব্যবস্থাপনা কেন্দ্র (Complaint Management)</span>
          </div>
          <h2 className="text-lg font-bold text-white">সহায়তা, প্রমাণসহ অভিযোগ ও লাইভ ট্র্যাকিং</h2>
          <p className="text-xs leading-relaxed text-slate-200">
            ৮টি নির্দিষ্ট ক্যাটাগরিতে প্রয়োজনীয় ছবিসহ অভিযোগ জমা দিন। প্রতিটি অভিযোগের জন্য ইউনিক টিকিট আইডি তৈরি হয় এবং প্রতিটি ধাপের নোটিফিকেশন পাবেন।
          </p>
          <div className="flex flex-wrap justify-center sm:justify-start gap-2 pt-1">
            <button
              type="button"
              onClick={onNavigateCard}
              className="btn-3d-emerald rounded-xl px-3.5 py-1.5 text-xs font-bold text-white cursor-pointer"
            >
              আমার স্মার্ট কার্ড দেখুন
            </button>
            <button
              type="button"
              onClick={onNavigateSchedule}
              className="btn-3d-blue rounded-xl px-3.5 py-1.5 text-xs font-bold text-white cursor-pointer"
            >
              বিতরণ সময়সূচি দেখুন
            </button>
          </div>
        </div>
      </div>

      {/* 8-Category Selector */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        {COMPLAINT_CATEGORY_OPTIONS.map((opt) => {
          const Icon = opt.icon;
          const active = category === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => setCategory(opt.id)}
              className={`rounded-2xl border p-3 text-left transition-all cursor-pointer ${
                active
                  ? 'border-cyan-300 bg-cyan-500/20 shadow-[0_0_20px_rgba(34,211,238,0.28)]'
                  : 'border-white/10 bg-[#071535]/80 hover:border-cyan-400/40'
              }`}
            >
              <div
                className={`inline-flex h-8 w-8 items-center justify-center rounded-xl border mb-1.5 ${opt.accent}`}
              >
                <Icon className="h-4 w-4" />
              </div>
              <p className="text-xs font-bold text-white leading-tight">{opt.label}</p>
              <p className="mt-0.5 text-[10px] text-slate-300 line-clamp-2">{opt.hint}</p>
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Submit Complaint Form */}
        <form
          onSubmit={handleSubmit}
          className="glass-card-3d lg:col-span-5 rounded-2xl p-4 sm:p-5 space-y-3"
        >
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-emerald-300" />
            <span>{TICKET_CATEGORY_LABEL[category]} — অভিযোগ জমা দিন</span>
          </h3>

          {error && (
            <div className="rounded-xl border border-rose-400/50 bg-rose-500/20 px-3 py-2 text-xs text-rose-100">
              {error}
            </div>
          )}

          <div>
            <label htmlFor="ticket-cat" className="block text-[11px] font-semibold text-cyan-200 mb-1">
              অভিযোগের ক্যাটাগরি
            </label>
            <select
              id="ticket-cat"
              value={category}
              onChange={(e) => setCategory(e.target.value as SupportTicketCategory)}
              className="w-full min-h-[38px] rounded-xl border border-cyan-400/35 bg-[#06122E]/95 px-3 py-1.5 text-xs text-white focus:border-cyan-300 focus:outline-none"
            >
              {COMPLAINT_CATEGORY_OPTIONS.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="ticket-subject"
              className="block text-[11px] font-semibold text-cyan-200 mb-1"
            >
              বিষয় <span className="text-rose-400">*</span>
            </label>
            <input
              id="ticket-subject"
              type="text"
              required
              maxLength={140}
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="সংক্ষেপে বিষয় লিখুন (যেমন: চালের ওজন ৫০০ গ্রাম কম)"
              className="w-full min-h-[38px] rounded-xl border border-cyan-400/35 bg-[#06122E]/95 px-3 py-1.5 text-xs text-white placeholder:text-slate-400 focus:border-cyan-300 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="ticket-desc" className="block text-[11px] font-semibold text-cyan-200 mb-1">
              বিস্তারিত বিবরণ <span className="text-rose-400">*</span>
            </label>
            <textarea
              id="ticket-desc"
              rows={4}
              required
              maxLength={1000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="ঘটনার তারিখ, কেন্দ্র, সময় ও বিস্তারিত তথ্য লিখুন..."
              className="w-full rounded-xl border border-cyan-400/35 bg-[#06122E]/95 px-3 py-2 text-xs text-white placeholder:text-slate-400 focus:border-cyan-300 focus:outline-none resize-y"
            />
          </div>

          {/* Supporting Image Upload */}
          <div>
            <label className="block text-[11px] font-semibold text-cyan-200 mb-1">
              সহায়ক ছবি / ডকুমেন্ট (ঐচ্ছিক · JPG/PNG/WebP)
            </label>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={handleImagePick}
              className="hidden"
            />
            {!attachmentUrl ? (
              <button
                type="button"
                disabled={uploadingImage}
                onClick={() => fileInputRef.current?.click()}
                className="w-full flex items-center justify-center gap-2 rounded-xl border border-dashed border-cyan-400/40 bg-[#06122E]/70 hover:bg-cyan-500/10 py-2.5 text-xs text-cyan-200 transition cursor-pointer"
              >
                <ImagePlus className="h-4 w-4" />
                <span>{uploadingImage ? 'ছবি প্রসেস হচ্ছে...' : 'প্রমাণ হিসেবে ছবি সংযুক্ত করুন'}</span>
              </button>
            ) : (
              <div className="flex items-center gap-2.5 rounded-xl border border-emerald-400/35 bg-emerald-500/10 p-2">
                <img
                  src={attachmentUrl}
                  alt="সংযুক্ত ছবি"
                  className="h-12 w-12 rounded-lg object-cover border border-white/15 cursor-pointer"
                  onClick={() => setPreviewImage({ url: attachmentUrl, name: attachmentName })}
                />
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] font-semibold text-emerald-200 truncate">
                    {attachmentName || 'evidence.jpg'}
                  </p>
                  <p className="text-[10px] text-slate-300">নিরাপদভাবে সংকুচিত হয়েছে ✓</p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setAttachmentUrl('');
                    setAttachmentName('');
                  }}
                  className="p-1.5 rounded-lg bg-rose-500/20 text-rose-200 hover:bg-rose-500/30"
                  title="ছবি সরান"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>

          <div>
            <label
              htmlFor="ticket-phone"
              className="block text-[11px] font-semibold text-cyan-200 mb-1"
            >
              যোগাযোগের মোবাইল নম্বর (ঐচ্ছিক)
            </label>
            <input
              id="ticket-phone"
              type="tel"
              maxLength={14}
              value={contactPhone}
              onChange={(e) => setContactPhone(e.target.value)}
              placeholder="01XXXXXXXXX"
              className="w-full min-h-[38px] rounded-xl border border-cyan-400/35 bg-[#06122E]/95 px-3 py-1.5 font-mono text-xs text-white placeholder:text-slate-400 focus:border-cyan-300 focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={submitting || uploadingImage}
            className="btn-3d-emerald w-full inline-flex min-h-[40px] items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-bold text-white cursor-pointer disabled:opacity-60"
          >
            <Send className="h-3.5 w-3.5" />
            <span>{submitting ? 'জমা হচ্ছে...' : 'অভিযোগ পাঠান (টিকিট তৈরি)'}</span>
          </button>
        </form>

        {/* Complaint / Ticket Status History */}
        <div className="glass-card-3d lg:col-span-7 rounded-2xl p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-white">
              আমার অভিযোগের তালিকা ও স্ট্যাটাস ({tickets.length})
            </h3>
            <div className="flex flex-wrap gap-1">
              {(
                [
                  { id: 'all', label: 'সব' },
                  { id: 'submitted', label: 'জমা' },
                  { id: 'under_review', label: 'পর্যালোচনা' },
                  { id: 'assigned', label: 'অ্যাসাইন' },
                  { id: 'in_progress', label: 'চলমান' },
                  { id: 'resolved', label: 'সমাধান' },
                  { id: 'rejected', label: 'প্রত্যাখ্যাত' },
                  { id: 'closed', label: 'বন্ধ' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setStatusFilter(f.id)}
                  className={`rounded-lg px-2 py-1 text-[10px] font-semibold cursor-pointer ${
                    statusFilter === f.id
                      ? 'bg-cyan-500/30 text-cyan-100 border border-cyan-300/60'
                      : 'bg-[#071535] text-slate-300 border border-white/10 hover:text-white'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {filteredTickets.length === 0 ? (
            <div className="rounded-xl border border-dashed border-cyan-400/25 bg-[#061332]/70 p-6 text-center text-xs text-slate-300">
              {tickets.length === 0
                ? 'আপনি এখনো কোনো অভিযোগ বা সহায়তা আবেদন করেননি।'
                : 'নির্বাচিত স্ট্যাটাসে কোনো অভিযোগ পাওয়া যায়নি।'}
            </div>
          ) : (
            <div className="space-y-3 max-h-[540px] overflow-y-auto pr-1">
              {filteredTickets.map((tkt) => {
                const hasImg = isSafeSupportAttachmentUrl(tkt.attachmentUrl);
                const hist = tkt.history || [];
                const histOpen = expandedHistoryId === tkt.id;
                return (
                  <div
                    key={tkt.id}
                    className="rounded-xl border border-white/10 bg-[#061332]/85 p-3.5 space-y-2 text-xs"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-[10.5px] font-bold px-2 py-0.5 rounded bg-cyan-500/20 text-cyan-200 border border-cyan-400/35">
                            {tkt.ticketCode || `CMP-${tkt.id.slice(-6).toUpperCase()}`}
                          </span>
                          <span className="rounded bg-indigo-500/25 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-200">
                            {TICKET_CATEGORY_LABEL[tkt.category] || 'অভিযোগ'}
                          </span>
                        </div>
                        <p className="font-bold text-white">{tkt.subject}</p>
                      </div>
                      {renderStatusBadge(tkt.status)}
                    </div>

                    <p className="text-slate-200 leading-relaxed whitespace-pre-line">
                      {tkt.description}
                    </p>

                    {hasImg && tkt.attachmentUrl && (
                      <div className="pt-0.5">
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewImage({
                              url: tkt.attachmentUrl!,
                              name: tkt.attachmentName,
                            })
                          }
                          className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-slate-900/70 p-1.5 pr-3 hover:border-cyan-400/50 transition cursor-pointer"
                        >
                          <img
                            src={tkt.attachmentUrl}
                            alt="সংযুক্ত প্রমাণ"
                            className="h-10 w-10 rounded object-cover"
                          />
                          <span className="text-[11px] text-cyan-200">
                            সংযুক্ত ছবি দেখুন {tkt.attachmentName ? `(${tkt.attachmentName})` : ''}
                          </span>
                        </button>
                      </div>
                    )}

                    {tkt.assignedToEmail && (
                      <p className="text-[11px] text-indigo-200/90">
                        দায়িত্বপ্রাপ্ত কর্মকর্তা:{' '}
                        <strong>{tkt.assignedToName || tkt.assignedToEmail}</strong>
                      </p>
                    )}

                    {tkt.staffReply && (
                      <div className="rounded-lg border border-emerald-400/35 bg-emerald-500/10 p-2.5 text-[11px] text-emerald-100">
                        <span className="font-bold text-emerald-300 block mb-0.5">
                          কর্তৃপক্ষের উত্তর{tkt.handledBy ? ` (${tkt.handledBy})` : ''}:
                        </span>
                        {tkt.staffReply}
                      </div>
                    )}

                    {tkt.resolutionReport && (
                      <div className="rounded-lg border border-cyan-400/35 bg-cyan-500/10 p-2.5 text-[11px] text-cyan-100">
                        <span className="font-bold text-cyan-300 block mb-0.5">
                          সমাধান রিপোর্ট (Resolution Report):
                        </span>
                        {tkt.resolutionReport}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-white/5">
                      <p className="font-mono text-[10px] text-slate-400">
                        জমা:{' '}
                        {tkt.createdAt
                          ? formatTimestamp(tkt.createdAt)
                          : tkt.createdAtIso
                            ? new Date(tkt.createdAtIso).toLocaleString('bn-BD')
                            : 'এখনই'}
                      </p>
                      {hist.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setExpandedHistoryId(histOpen ? null : tkt.id)}
                          className="inline-flex items-center gap-1 text-[10.5px] text-cyan-300 hover:text-cyan-200 cursor-pointer"
                        >
                          <History className="h-3 w-3" />
                          <span>ইতিহাস ({hist.length})</span>
                          {histOpen ? (
                            <ChevronUp className="h-3 w-3" />
                          ) : (
                            <ChevronDown className="h-3 w-3" />
                          )}
                        </button>
                      )}
                    </div>

                    {histOpen && hist.length > 0 && (
                      <div className="rounded-lg bg-slate-950/70 border border-white/10 p-2.5 space-y-1.5">
                        {hist.map((h, i) => (
                          <div
                            key={`${h.timestampIso}_${i}`}
                            className="text-[10.5px] border-l-2 border-cyan-400/40 pl-2 space-y-0.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-1">
                              <span className="font-semibold text-white">
                                {h.action} ({getTicketStatusBengali(h.status)})
                              </span>
                              <span className="text-slate-400 font-mono text-[9.5px]">
                                {new Date(h.timestampIso).toLocaleString('bn-BD')}
                              </span>
                            </div>
                            {h.note && <p className="text-slate-300">{h.note}</p>}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Helpful Guidance Cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="glass-card-3d rounded-2xl p-4 space-y-1.5">
          <UserCheck className="h-5 w-5 text-emerald-300" />
          <h3 className="text-xs font-bold text-white">১. ইউনিক টিকিট আইডি</h3>
          <p className="text-[11px] text-slate-300">
            প্রতিটি অভিযোগে CMP কোডযুক্ত ইউনিক টিকিট নম্বর তৈরি হয় যাতে সহজেই ফলো-আপ করা যায়।
          </p>
        </div>
        <div className="glass-card-3d rounded-2xl p-4 space-y-1.5">
          <ShieldCheck className="h-5 w-5 text-cyan-300" />
          <h3 className="text-xs font-bold text-white">২. দায়িত্ব বণ্টন ও তদন্ত</h3>
          <p className="text-[11px] text-slate-300">
            অ্যাডমিন আপনার অভিযোগ সরাসরি সংশ্লিষ্ট এলাকার সাব-অ্যাডমিনকে যাচাইয়ের জন্য অ্যাসাইন করেন।
          </p>
        </div>
        <div className="glass-card-3d rounded-2xl p-4 space-y-1.5">
          <Bell className="h-5 w-5 text-amber-300" />
          <h3 className="text-xs font-bold text-white">৩. তাৎক্ষণিক স্ট্যাটাস বার্তা</h3>
          <p className="text-[11px] text-slate-300">
            অভিযোগের উত্তর, সমাধান রিপোর্ট বা অবস্থা পরিবর্তন হলেই নোটিফিকেশন পাবেন।
          </p>
        </div>
      </div>

      {/* Safe Inline Image Zoom Modal (never uses window.open) */}
      {previewImage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 backdrop-blur-sm p-4"
          onClick={() => setPreviewImage(null)}
        >
          <div
            className="max-w-2xl w-full rounded-2xl bg-slate-900 border border-white/15 p-3 space-y-2"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between text-xs text-slate-200 px-1">
              <span className="truncate font-semibold">{previewImage.name || 'সংযুক্ত প্রমাণ'}</span>
              <button
                type="button"
                onClick={() => setPreviewImage(null)}
                className="p-1 rounded-lg hover:bg-white/10 text-slate-300"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <img
              src={previewImage.url}
              alt={previewImage.name || 'সংযুক্ত ছবি'}
              className="w-full max-h-[75vh] object-contain rounded-xl bg-black/40"
            />
          </div>
        </div>
      )}
    </div>
  );
};
