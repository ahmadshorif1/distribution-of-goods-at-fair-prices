import React, { useMemo, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  FileCheck2,
  Headphones,
  History,
  RotateCcw,
  Search,
  ShieldCheck,
  UserCheck,
  UserCog,
  X,
  XCircle,
} from 'lucide-react';
import type {
  ProfileChangeRequest,
  SubAdminUser,
  SupportTicket,
  SupportTicketStatus,
} from '../types';
import {
  getTicketStatusBengali,
  isSafeSupportAttachmentUrl,
  normalizeTicketStatus,
  reviewProfileChangeRequest,
  updateSupportTicketStatus,
} from '../services/citizenWorkflowService';
import { recordAuditLog } from '../services/auditService';
import { formatTimestamp } from '../utils/helpers';
import {
  COMPLAINT_CATEGORY_OPTIONS,
  TICKET_CATEGORY_LABEL,
  TICKET_STATUS_META,
} from './CitizenSupportPanel';

interface StaffCitizenRequestsPanelProps {
  actorRole: 'admin' | 'sub_admin';
  staffEmail: string;
  supportTickets: SupportTicket[];
  profileChangeRequests?: ProfileChangeRequest[];
  subAdmins?: SubAdminUser[];
  canManageComplaints?: boolean;
  restrictedWard?: string;
  onChanged: (toastMessage: string) => void;
}

const ADMIN_STATUS_OPTIONS: Array<{ value: SupportTicketStatus; label: string }> = [
  { value: 'submitted', label: 'জমা হয়েছে' },
  { value: 'under_review', label: 'পর্যালোচনাধীন' },
  { value: 'assigned', label: 'দায়িত্ব প্রদান (Assigned)' },
  { value: 'in_progress', label: 'প্রক্রিয়াধীন (In Progress)' },
  { value: 'resolved', label: 'সমাধান হয়েছে' },
  { value: 'rejected', label: 'প্রত্যাখ্যাত' },
  { value: 'closed', label: 'বন্ধ (Closed)' },
];

const SUB_ADMIN_STATUS_OPTIONS: Array<{ value: SupportTicketStatus; label: string }> = [
  { value: 'under_review', label: 'পর্যালোচনাধীন' },
  { value: 'in_progress', label: 'প্রক্রিয়াধীন' },
  { value: 'resolved', label: 'সমাধান হয়েছে' },
  { value: 'rejected', label: 'প্রত্যাখ্যাত' },
];

export const StaffCitizenRequestsPanel: React.FC<StaffCitizenRequestsPanelProps> = ({
  actorRole,
  staffEmail,
  supportTickets,
  profileChangeRequests = [],
  subAdmins = [],
  canManageComplaints = true,
  restrictedWard,
  onChanged,
}) => {
  const isAdmin = actorRole === 'admin';
  const normStaffEmail = staffEmail.trim().toLowerCase();

  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [resolutionDrafts, setResolutionDrafts] = useState<Record<string, string>>({});
  const [statusDrafts, setStatusDrafts] = useState<Record<string, SupportTicketStatus>>({});
  const [assignDrafts, setAssignDrafts] = useState<Record<string, string>>({});
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);
  const [previewImage, setPreviewImage] = useState<{ url: string; name?: string } | null>(null);

  // Filters
  const [searchText, setSearchText] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [wardFilter, setWardFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');

  const [section, setSection] = useState<'tickets' | 'profile_changes'>(
    isAdmin && profileChangeRequests.some((r) => r.status === 'pending')
      ? 'profile_changes'
      : 'tickets'
  );

  // Scope tickets by role (Sub-Admin sees tickets assigned to them OR unassigned in their ward)
  const scopedTickets = useMemo(() => {
    if (isAdmin) return supportTickets;
    return supportTickets.filter((t) => {
      const assigned = (t.assignedToEmail || '').trim().toLowerCase();
      if (assigned === normStaffEmail) return true;
      if (assigned && assigned !== normStaffEmail) return false;
      if (restrictedWard && t.ward && t.ward.trim() !== restrictedWard.trim()) return false;
      return true;
    });
  }, [supportTickets, isAdmin, normStaffEmail, restrictedWard]);

  const wardOptions = useMemo(() => {
    const set = new Set<string>();
    scopedTickets.forEach((t) => {
      if (t.ward && t.ward.trim()) set.add(t.ward.trim());
    });
    return Array.from(set).sort();
  }, [scopedTickets]);

  const visibleTickets = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return scopedTickets.filter((t) => {
      if (categoryFilter !== 'all' && t.category !== categoryFilter) return false;
      if (wardFilter !== 'all' && (t.ward || '').trim() !== wardFilter) return false;
      if (statusFilter !== 'all' && normalizeTicketStatus(t.status) !== statusFilter) return false;
      if (q) {
        const hay = [
          t.ticketCode,
          t.id,
          t.citizenName,
          t.nidNumber,
          t.cardNumber,
          t.contactPhone,
          t.subject,
          t.description,
          t.ward,
          t.assignedToName,
          t.assignedToEmail,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [scopedTickets, categoryFilter, wardFilter, statusFilter, searchText]);

  const visibleProfileReqs = restrictedWard
    ? profileChangeRequests.filter((r) => !r.ward || r.ward.trim() === restrictedWard.trim())
    : profileChangeRequests;

  const activeTicketCount = scopedTickets.filter((t) => {
    const n = normalizeTicketStatus(t.status);
    return n === 'submitted' || n === 'under_review' || n === 'assigned' || n === 'in_progress';
  }).length;
  const pendingProfileCount = visibleProfileReqs.filter((r) => r.status === 'pending').length;

  const activeSubAdmins = useMemo(
    () => subAdmins.filter((s) => !s.isSuspended),
    [subAdmins]
  );

  const handleUpdateTicket = async (
    ticket: SupportTicket,
    overrideStatus?: SupportTicketStatus,
    actionLabel?: string
  ) => {
    if (!isAdmin && !canManageComplaints) return;
    if (!isAdmin && normalizeTicketStatus(ticket.status) === 'closed') return;

    const chosenStatus =
      overrideStatus ||
      statusDrafts[ticket.id] ||
      normalizeTicketStatus(ticket.status);
    const replyText = (replyDrafts[ticket.id] ?? ticket.staffReply ?? '').trim();
    const resReport = (resolutionDrafts[ticket.id] ?? ticket.resolutionReport ?? '').trim();

    setBusyId(ticket.id);
    try {
      await updateSupportTicketStatus({
        ticket,
        status: chosenStatus,
        staffReply: replyText,
        resolutionReport: resReport || undefined,
        actorRole,
        actionLabel,
        handledBy: staffEmail,
      });
      onChanged(
        `টিকিট ${ticket.ticketCode || ''} আপডেট হয়েছে (${getTicketStatusBengali(chosenStatus)}) এবং গ্রাহককে নোটিফিকেশন পাঠানো হয়েছে।`
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleAssignSubAdmin = async (ticket: SupportTicket) => {
    if (!isAdmin) return;
    const targetEmail = (assignDrafts[ticket.id] || '').trim().toLowerCase();
    if (!targetEmail) return;
    const sub = activeSubAdmins.find((s) => s.email.toLowerCase() === targetEmail);

    setBusyId(ticket.id);
    try {
      await updateSupportTicketStatus({
        ticket,
        status: 'assigned',
        staffReply: (replyDrafts[ticket.id] ?? ticket.staffReply ?? '').trim(),
        assignedToEmail: targetEmail,
        assignedToName: sub?.name || targetEmail,
        actorRole: 'admin',
        actionLabel: `সাব-অ্যাডমিনকে অ্যাসাইন: ${sub?.name || targetEmail}`,
        handledBy: staffEmail,
      });
      onChanged(
        `অভিযোগটি ${sub?.name || targetEmail}-কে দায়িত্ব দেওয়া হয়েছে এবং নোটিফিকেশন পাঠানো হয়েছে।`
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleReviewProfileReq = async (
    req: ProfileChangeRequest,
    decision: 'approved' | 'rejected'
  ) => {
    if (!isAdmin) return;
    setBusyId(req.id);
    try {
      const note = (noteDrafts[req.id] || '').trim();
      await reviewProfileChangeRequest({
        request: req,
        decision,
        reviewNote: note,
        reviewedBy: staffEmail,
      });
      void recordAuditLog({
        category: 'user_management',
        action:
          decision === 'approved'
            ? 'সংবেদনশীল প্রোফাইল পরিবর্তন অনুমোদন'
            : 'সংবেদনশীল প্রোফাইল পরিবর্তন বাতিল',
        details: `${req.currentName} (NID: ${req.nidNumber})`,
        actorEmail: staffEmail,
        actorRole: 'admin',
        targetId: req.nidNumber,
      });
      onChanged(
        decision === 'approved'
          ? `${req.currentName}-এর তথ্য পরিবর্তনের আবেদন অনুমোদন ও আপডেট করা হয়েছে।`
          : `${req.currentName}-এর তথ্য পরিবর্তনের আবেদন বাতিল করা হয়েছে।`
      );
    } catch {
      onChanged('তথ্য আপডেট করতে সমস্যা হয়েছে। অনুগ্রহ করে পুনরায় চেষ্টা করুন।');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="glass-card-3d rounded-2xl p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cyan-400/20 pb-3">
        <div>
          <h3 className="text-sm sm:text-base font-bold text-white flex items-center gap-2">
            <Headphones className="h-4 w-4 text-cyan-300" />
            <span>
              {isAdmin
                ? 'অভিযোগ ব্যবস্থাপনা (Complaint System) ও প্রোফাইল পরিবর্তন'
                : 'অ্যাসাইনকৃত ও এলাকার গ্রাহক অভিযোগ ব্যবস্থাপনা'}
            </span>
          </h3>
          <p className="text-[11px] text-slate-300">
            {isAdmin
              ? 'সকল অভিযোগ অনুসন্ধান, ক্যাটাগরি/এলাকা/স্ট্যাটাস ফিল্টার, সাব-অ্যাডমিন অ্যাসাইন, উত্তর, ক্লোজ ও রিওপেন করুন।'
              : 'আপনাকে দায়িত্ব দেওয়া এবং আপনার ওয়ার্ডের অভিযোগের উত্তর ও সমাধান রিপোর্ট (Resolution Report) জমা দিন।'}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSection('tickets')}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold cursor-pointer ${
              section === 'tickets'
                ? 'btn-3d-blue text-white'
                : 'border border-white/15 bg-[#071535] text-slate-300 hover:text-white'
            }`}
          >
            <Headphones className="h-3.5 w-3.5" />
            <span>অভিযোগ ({scopedTickets.length})</span>
            {activeTicketCount > 0 && (
              <span className="rounded-full bg-rose-600 px-1.5 py-0 text-[10px] font-mono text-white">
                {activeTicketCount}
              </span>
            )}
          </button>
          {isAdmin && (
            <button
              type="button"
              onClick={() => setSection('profile_changes')}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold cursor-pointer ${
                section === 'profile_changes'
                  ? 'btn-3d-emerald text-white'
                  : 'border border-white/15 bg-[#071535] text-slate-300 hover:text-white'
              }`}
            >
              <UserCog className="h-3.5 w-3.5" />
              <span>তথ্য পরিবর্তন</span>
              {pendingProfileCount > 0 && (
                <span className="rounded-full bg-amber-500 px-1.5 py-0 text-[10px] font-mono text-slate-950">
                  {pendingProfileCount}
                </span>
              )}
            </button>
          )}
        </div>
      </div>

      {section === 'tickets' && (
        <div className="space-y-3">
          {/* Search & Filter Bar */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="টিকিট আইডি, নাম, NID বা বিষয়..."
                className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-[#050E24] border border-white/15 text-xs text-white placeholder:text-slate-400 focus:border-cyan-400 focus:outline-none"
              />
            </div>
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-xl bg-[#050E24] border border-white/15 text-xs text-white focus:border-cyan-400 focus:outline-none"
            >
              <option value="all">সকল ক্যাটাগরি (৮+)</option>
              {COMPLAINT_CATEGORY_OPTIONS.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
            <select
              value={wardFilter}
              onChange={(e) => setWardFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-xl bg-[#050E24] border border-white/15 text-xs text-white focus:border-cyan-400 focus:outline-none"
            >
              <option value="all">সকল এলাকা / ওয়ার্ড</option>
              {wardOptions.map((w) => (
                <option key={w} value={w}>
                  {w}
                </option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-xl bg-[#050E24] border border-white/15 text-xs text-white focus:border-cyan-400 focus:outline-none"
            >
              <option value="all">সকল স্ট্যাটাস (৭টি)</option>
              {ADMIN_STATUS_OPTIONS.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>

          {!isAdmin && !canManageComplaints && (
            <div className="rounded-xl border border-amber-400/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
              অ্যাডমিন কর্তৃক আপনার অভিযোগ আপডেট করার অনুমতি সীমিত রাখা হয়েছে (শুধুমাত্র দেখার মোড)।
            </div>
          )}

          <div className="space-y-3 max-h-[600px] overflow-y-auto pr-1">
            {visibleTickets.length === 0 ? (
              <p className="rounded-xl border border-dashed border-slate-700 bg-[#071430] p-6 text-center text-xs text-slate-400">
                নির্বাচিত ফিল্টারে কোনো অভিযোগ পাওয়া যায়নি।
              </p>
            ) : (
              visibleTickets.map((tkt) => {
                const normStatus = normalizeTicketStatus(tkt.status);
                const statusMeta = TICKET_STATUS_META[normStatus] || TICKET_STATUS_META.submitted;
                const isClosed = normStatus === 'closed';
                const isAssignedToMe =
                  !isAdmin && (tkt.assignedToEmail || '').toLowerCase() === normStaffEmail;
                const canEditThis = isAdmin || (canManageComplaints && !isClosed);
                const hasImg = isSafeSupportAttachmentUrl(tkt.attachmentUrl);
                const hist = tkt.history || [];
                const histOpen = expandedHistoryId === tkt.id;

                return (
                  <div
                    key={tkt.id}
                    className={`rounded-xl border bg-[#061332]/90 p-3.5 space-y-2.5 text-xs ${
                      isClosed
                        ? 'border-slate-500/30 opacity-90'
                        : isAssignedToMe
                          ? 'border-indigo-400/45'
                          : 'border-cyan-400/20'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-[10.5px] font-bold px-2 py-0.5 rounded bg-cyan-500/20 text-cyan-200 border border-cyan-400/35">
                            {tkt.ticketCode || `CMP-${tkt.id.slice(-6).toUpperCase()}`}
                          </span>
                          <span className="rounded bg-indigo-500/25 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-200">
                            {TICKET_CATEGORY_LABEL[tkt.category] || 'অভিযোগ'}
                          </span>
                          {isAssignedToMe && (
                            <span className="inline-flex items-center gap-1 rounded bg-indigo-500/30 border border-indigo-300/40 px-1.5 py-0.5 text-[10px] font-bold text-indigo-100">
                              <UserCheck className="w-3 h-3" /> আপনাকে দায়িত্ব দেওয়া হয়েছে
                            </span>
                          )}
                          <span className="text-[11px] font-semibold text-cyan-200">
                            {tkt.citizenName}
                            {tkt.nidNumber ? ` · NID: ${tkt.nidNumber}` : ''}
                            {tkt.contactPhone ? ` · ${tkt.contactPhone}` : ''}
                            {tkt.ward ? ` · ${tkt.ward}` : ''}
                          </span>
                        </div>
                        <p className="font-bold text-white text-[13px]">{tkt.subject}</p>
                      </div>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${statusMeta.badgeClass}`}
                      >
                        {statusMeta.label}
                      </span>
                    </div>

                    <p className="text-slate-200 whitespace-pre-line leading-relaxed">
                      {tkt.description}
                    </p>

                    {hasImg && tkt.attachmentUrl && (
                      <div>
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewImage({
                              url: tkt.attachmentUrl!,
                              name: tkt.attachmentName,
                            })
                          }
                          className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-slate-900/70 p-1.5 pr-3 hover:border-cyan-400/50 cursor-pointer"
                        >
                          <img
                            src={tkt.attachmentUrl}
                            alt="প্রমাণ"
                            className="h-10 w-10 rounded object-cover"
                          />
                          <span className="text-[11px] text-cyan-200">
                            সংযুক্ত ছবি দেখুন {tkt.attachmentName ? `(${tkt.attachmentName})` : ''}
                          </span>
                        </button>
                      </div>
                    )}

                    {/* Assigned Officer Info + Admin Assign Control */}
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-950/50 border border-white/10 px-2.5 py-2">
                      <span className="text-[11px] text-slate-300">
                        দায়িত্বপ্রাপ্ত:{' '}
                        {tkt.assignedToEmail ? (
                          <strong className="text-indigo-200">
                            {tkt.assignedToName || tkt.assignedToEmail} ({tkt.assignedToEmail})
                          </strong>
                        ) : (
                          <span className="text-slate-400">এখনো অ্যাসাইন করা হয়নি</span>
                        )}
                      </span>
                      {isAdmin && activeSubAdmins.length > 0 && !isClosed && (
                        <div className="flex items-center gap-1.5">
                          <select
                            value={assignDrafts[tkt.id] ?? tkt.assignedToEmail ?? ''}
                            onChange={(e) =>
                              setAssignDrafts((prev) => ({ ...prev, [tkt.id]: e.target.value }))
                            }
                            className="px-2 py-1 rounded-lg bg-[#050E24] border border-indigo-400/35 text-[11px] text-white focus:outline-none"
                          >
                            <option value="">সাব-অ্যাডমিন নির্বাচন...</option>
                            {activeSubAdmins.map((sa) => (
                              <option key={sa.email} value={sa.email}>
                                {sa.name} ({sa.assignedWard || 'সাধারণ'})
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            disabled={
                              busyId === tkt.id ||
                              !(assignDrafts[tkt.id] || '').trim() ||
                              assignDrafts[tkt.id]?.toLowerCase() ===
                                (tkt.assignedToEmail || '').toLowerCase()
                            }
                            onClick={() => void handleAssignSubAdmin(tkt)}
                            className="px-2.5 py-1 rounded-lg bg-indigo-500/25 hover:bg-indigo-500/40 border border-indigo-400/45 text-indigo-100 text-[11px] font-semibold disabled:opacity-40 cursor-pointer"
                          >
                            অ্যাসাইন করুন
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Response & Resolution Report Controls */}
                    {canEditThis ? (
                      <div className="space-y-2 pt-1">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[10px] text-slate-400 mb-0.5">
                              গ্রাহকের জন্য উত্তর / মন্তব্য
                            </label>
                            <input
                              type="text"
                              maxLength={600}
                              value={replyDrafts[tkt.id] ?? tkt.staffReply ?? ''}
                              onChange={(e) =>
                                setReplyDrafts((prev) => ({ ...prev, [tkt.id]: e.target.value }))
                              }
                              placeholder="গ্রাহকের জন্য উত্তর লিখুন..."
                              className="w-full min-h-[34px] rounded-lg border border-cyan-400/30 bg-[#050E24] px-3 py-1 text-xs text-white placeholder:text-slate-400 focus:border-cyan-300 focus:outline-none"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] text-slate-400 mb-0.5 flex items-center gap-1">
                              <FileCheck2 className="w-3 h-3 text-emerald-300" />
                              সমাধান রিপোর্ট (Resolution Report)
                            </label>
                            <input
                              type="text"
                              maxLength={800}
                              value={resolutionDrafts[tkt.id] ?? tkt.resolutionReport ?? ''}
                              onChange={(e) =>
                                setResolutionDrafts((prev) => ({
                                  ...prev,
                                  [tkt.id]: e.target.value,
                                }))
                              }
                              placeholder="তদন্ত ও গৃহীত পদক্ষেপের সংক্ষিপ্ত রিপোর্ট..."
                              className="w-full min-h-[34px] rounded-lg border border-emerald-400/30 bg-[#050E24] px-3 py-1 text-xs text-white placeholder:text-slate-400 focus:border-emerald-300 focus:outline-none"
                            />
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <select
                              value={statusDrafts[tkt.id] ?? normStatus}
                              onChange={(e) =>
                                setStatusDrafts((prev) => ({
                                  ...prev,
                                  [tkt.id]: e.target.value as SupportTicketStatus,
                                }))
                              }
                              className="px-2.5 py-1.5 rounded-lg bg-[#050E24] border border-white/15 text-[11px] text-white focus:outline-none"
                            >
                              {(isAdmin ? ADMIN_STATUS_OPTIONS : SUB_ADMIN_STATUS_OPTIONS).map(
                                (opt) => (
                                  <option key={opt.value} value={opt.value}>
                                    {opt.label}
                                  </option>
                                )
                              )}
                            </select>
                            <button
                              type="button"
                              disabled={busyId === tkt.id}
                              onClick={() => void handleUpdateTicket(tkt)}
                              className="rounded-lg bg-cyan-600 hover:bg-cyan-500 px-3 py-1.5 text-[11px] font-bold text-white cursor-pointer disabled:opacity-50"
                            >
                              {busyId === tkt.id ? 'আপডেট হচ্ছে...' : 'আপডেট সংরক্ষণ'}
                            </button>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            {normStatus !== 'resolved' && !isClosed && (
                              <button
                                type="button"
                                disabled={busyId === tkt.id}
                                onClick={() =>
                                  void handleUpdateTicket(
                                    tkt,
                                    'resolved',
                                    'সমাধান রিপোর্টসহ অভিযোগ নিষ্পত্তি'
                                  )
                                }
                                className="rounded-lg bg-emerald-600 hover:bg-emerald-500 px-2.5 py-1.5 text-[11px] font-bold text-white cursor-pointer disabled:opacity-50"
                              >
                                সমাধান চিহ্নিত করুন
                              </button>
                            )}
                            {isAdmin && !isClosed && (
                              <button
                                type="button"
                                disabled={busyId === tkt.id}
                                onClick={() =>
                                  void handleUpdateTicket(tkt, 'closed', 'অভিযোগ বন্ধ করা হয়েছে')
                                }
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-400/40 bg-slate-600/30 hover:bg-slate-600/50 px-2.5 py-1.5 text-[11px] font-bold text-slate-100 cursor-pointer disabled:opacity-50"
                              >
                                <Archive className="w-3 h-3" /> ক্লোজ করুন
                              </button>
                            )}
                            {isAdmin &&
                              (isClosed || normStatus === 'resolved' || normStatus === 'rejected') && (
                                <button
                                  type="button"
                                  disabled={busyId === tkt.id}
                                  onClick={() =>
                                    void handleUpdateTicket(
                                      tkt,
                                      'under_review',
                                      'অভিযোগ পুনরায় চালু (Reopen) করা হয়েছে'
                                    )
                                  }
                                  className="inline-flex items-center gap-1 rounded-lg border border-amber-400/40 bg-amber-500/20 hover:bg-amber-500/30 px-2.5 py-1.5 text-[11px] font-bold text-amber-100 cursor-pointer disabled:opacity-50"
                                >
                                  <RotateCcw className="w-3 h-3" /> রিওপেন করুন
                                </button>
                              )}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-1.5 text-[11px]">
                        {tkt.staffReply && (
                          <p className="text-emerald-200 bg-emerald-500/10 border border-emerald-400/20 rounded-lg px-2.5 py-1.5">
                            <strong>উত্তর:</strong> {tkt.staffReply}
                          </p>
                        )}
                        {tkt.resolutionReport && (
                          <p className="text-cyan-200 bg-cyan-500/10 border border-cyan-400/20 rounded-lg px-2.5 py-1.5">
                            <strong>সমাধান রিপোর্ট:</strong> {tkt.resolutionReport}
                          </p>
                        )}
                        {isClosed && !isAdmin && (
                          <p className="text-slate-400 italic">
                            এই অভিযোগটি অ্যাডমিন কর্তৃক বন্ধ (Closed) করা হয়েছে — পরিবর্তন করা যাবে না।
                          </p>
                        )}
                      </div>
                    )}

                    {/* Footer + History Toggle */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-white/5">
                      <p className="font-mono text-[10px] text-slate-400">
                        {tkt.createdAt
                          ? formatTimestamp(tkt.createdAt)
                          : tkt.createdAtIso
                            ? new Date(tkt.createdAtIso).toLocaleString('bn-BD')
                            : ''}
                        {tkt.handledBy ? ` · সর্বশেষ আপডেট: ${tkt.handledBy}` : ''}
                      </p>
                      {hist.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setExpandedHistoryId(histOpen ? null : tkt.id)}
                          className="inline-flex items-center gap-1 text-[10.5px] text-cyan-300 hover:text-cyan-200 cursor-pointer"
                        >
                          <History className="w-3 h-3" />
                          <span>অ্যাক্টিভিটি ইতিহাস ({hist.length})</span>
                          {histOpen ? (
                            <ChevronUp className="w-3 h-3" />
                          ) : (
                            <ChevronDown className="w-3 h-3" />
                          )}
                        </button>
                      )}
                    </div>

                    {histOpen && hist.length > 0 && (
                      <div className="rounded-lg bg-slate-950/75 border border-white/10 p-2.5 space-y-1.5">
                        {hist.map((h, i) => (
                          <div
                            key={`${h.timestampIso}_${i}`}
                            className="text-[10.5px] border-l-2 border-cyan-400/40 pl-2 space-y-0.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-1">
                              <span className="font-semibold text-white">
                                {h.action}{' '}
                                <span className="text-cyan-300 font-normal">
                                  ({getTicketStatusBengali(h.status)})
                                </span>
                              </span>
                              <span className="text-slate-400 font-mono text-[9.5px]">
                                {new Date(h.timestampIso).toLocaleString('bn-BD')}
                              </span>
                            </div>
                            <div className="text-slate-400 text-[10px]">
                              {h.actorRole === 'admin'
                                ? 'অ্যাডমিন'
                                : h.actorRole === 'sub_admin'
                                  ? 'সাব-অ্যাডমিন'
                                  : 'গ্রাহক'}
                              : {h.actorEmail}
                            </div>
                            {h.note && <p className="text-slate-200">{h.note}</p>}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {section === 'profile_changes' && isAdmin && (
        <div className="space-y-3 max-h-[460px] overflow-y-auto pr-1">
          {visibleProfileReqs.length === 0 ? (
            <p className="rounded-xl border border-dashed border-slate-700 bg-[#071430] p-5 text-center text-xs text-slate-400">
              সংবেদনশীল প্রোফাইল তথ্য পরিবর্তনের কোনো আবেদন নেই।
            </p>
          ) : (
            visibleProfileReqs.map((req) => (
              <div
                key={req.id}
                className="rounded-xl border border-amber-400/25 bg-[#061332]/90 p-3.5 space-y-2 text-xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-bold text-white">
                      {req.currentName}{' '}
                      <span className="font-mono text-[11px] text-cyan-300">
                        (NID: {req.nidNumber} · কার্ড: {req.cardNumber})
                      </span>
                    </p>
                    <p className="text-[11px] text-slate-300">কারণ: {req.reason}</p>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                      req.status === 'approved'
                        ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/40'
                        : req.status === 'rejected'
                          ? 'bg-rose-500/20 text-rose-200 border border-rose-400/40'
                          : 'bg-amber-500/20 text-amber-200 border border-amber-400/40'
                    }`}
                  >
                    {req.status === 'approved' ? (
                      <>
                        <CheckCircle2 className="h-3 w-3" /> অনুমোদিত
                      </>
                    ) : req.status === 'rejected' ? (
                      <>
                        <XCircle className="h-3 w-3" /> বাতিল
                      </>
                    ) : (
                      <>
                        <Clock className="h-3 w-3" /> অপেক্ষমান
                      </>
                    )}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 rounded-lg border border-white/10 bg-[#050E24] p-2.5 text-[11px]">
                  {req.requestedName && (
                    <p className="text-cyan-100">
                      নতুন নাম: <strong className="text-white">{req.requestedName}</strong>
                    </p>
                  )}
                  {req.requestedFatherName && (
                    <p className="text-cyan-100">
                      নতুন পিতার নাম: <strong className="text-white">{req.requestedFatherName}</strong>
                    </p>
                  )}
                  {req.requestedMotherName && (
                    <p className="text-cyan-100">
                      নতুন মাতার নাম: <strong className="text-white">{req.requestedMotherName}</strong>
                    </p>
                  )}
                  {req.requestedPhone && (
                    <p className="text-cyan-100 font-mono">
                      নতুন মোবাইল: <strong className="text-white">{req.requestedPhone}</strong>
                      {req.phoneOtpVerified && (
                        <span className="ml-1 inline-flex items-center gap-0.5 rounded bg-emerald-500/25 px-1 text-[9px] text-emerald-200 font-sans">
                          <ShieldCheck className="h-2.5 w-2.5" /> OTP
                        </span>
                      )}
                    </p>
                  )}
                </div>

                {req.status === 'pending' ? (
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      maxLength={300}
                      value={noteDrafts[req.id] || ''}
                      onChange={(e) =>
                        setNoteDrafts((prev) => ({ ...prev, [req.id]: e.target.value }))
                      }
                      placeholder="মন্তব্য / বাতিলের কারণ (ঐচ্ছিক)"
                      className="flex-1 min-h-[34px] rounded-lg border border-cyan-400/30 bg-[#050E24] px-3 py-1 text-xs text-white placeholder:text-slate-400 focus:border-cyan-300 focus:outline-none"
                    />
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={busyId === req.id}
                        onClick={() => void handleReviewProfileReq(req, 'approved')}
                        className="rounded-lg bg-emerald-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-emerald-500 cursor-pointer disabled:opacity-50"
                      >
                        অনুমোদন ও আপডেট
                      </button>
                      <button
                        type="button"
                        disabled={busyId === req.id}
                        onClick={() => void handleReviewProfileReq(req, 'rejected')}
                        className="rounded-lg border border-rose-400/40 bg-rose-500/20 px-3 py-1.5 text-[11px] font-bold text-rose-100 hover:bg-rose-500/30 cursor-pointer disabled:opacity-50"
                      >
                        বাতিল
                      </button>
                    </div>
                  </div>
                ) : (
                  req.reviewNote && (
                    <p className="text-[11px] text-slate-300">
                      মন্তব্য ({req.reviewedBy || 'অ্যাডমিন'}): {req.reviewNote}
                    </p>
                  )
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* Safe Inline Image Preview Modal */}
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
