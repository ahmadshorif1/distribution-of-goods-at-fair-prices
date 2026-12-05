import {
  collection,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { db } from '../firebase';
import { recordAuditLog } from './auditService';
import type {
  AppNotification,
  Beneficiary,
  ComplaintHistoryEntry,
  DistributionRecord,
  DistributionSchedule,
  Product,
  ProfileChangeRequest,
  ProfileChangeRequestStatus,
  SupportTicket,
  SupportTicketCategory,
  SupportTicketStatus,
  UserRole,
} from '../types';

const LOCAL_TICKETS_KEY = 'tcb_support_tickets_v1';
const LOCAL_PROFILE_REQS_KEY = 'tcb_profile_change_requests_v1';
const MAX_LOCAL_ITEMS = 150;
const ALLOWED_ATTACHMENT_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);
const SAFE_DATA_IMAGE_REGEX = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

function readLocalList<T>(key: string): T[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function writeLocalList<T>(key: string, items: T[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(items.slice(0, MAX_LOCAL_ITEMS)));
  } catch {
    // ignore storage quota errors
  }
}

function randomSafeId(prefix: string): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${Date.now()}_${hex}`;
}

export function generateComplaintTicketCode(): string {
  const now = new Date();
  const ym = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
  const bytes = new Uint8Array(2);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
  return `CMP-${ym}-${hex}`;
}

export function normalizeTicketStatus(status: SupportTicketStatus): SupportTicketStatus {
  if (status === 'open') return 'submitted';
  if (status === 'in_review') return 'under_review';
  return status;
}

export function getTicketStatusBengali(status: SupportTicketStatus): string {
  const norm = normalizeTicketStatus(status);
  switch (norm) {
    case 'submitted':
      return 'জমা হয়েছে';
    case 'under_review':
      return 'পর্যালোচনাধীন';
    case 'assigned':
      return 'দায়িত্ব প্রদান করা হয়েছে';
    case 'in_progress':
      return 'প্রক্রিয়াধীন';
    case 'resolved':
      return 'সমাধান হয়েছে';
    case 'rejected':
      return 'প্রত্যাখ্যাত';
    case 'closed':
      return 'বন্ধ করা হয়েছে';
    default:
      return 'জমা হয়েছে';
  }
}

function toLegacyTicketCategory(
  category: SupportTicketCategory
): 'complaint' | 'problem_report' | 'id_card_help' | 'registration_help' | 'distribution_help' {
  switch (category) {
    case 'registration_problem':
    case 'registration_help':
      return 'registration_help';
    case 'id_card_problem':
    case 'id_card_help':
      return 'id_card_help';
    case 'product_distribution_problem':
    case 'product_quantity_problem':
    case 'distribution_help':
      return 'distribution_help';
    case 'product_quality_problem':
    case 'payment_price_problem':
    case 'other_issues':
    case 'problem_report':
      return 'problem_report';
    case 'staff_behaviour':
    case 'complaint':
    default:
      return 'complaint';
  }
}

function toLegacyTicketStatus(
  status: SupportTicketStatus
): 'open' | 'in_review' | 'resolved' | 'rejected' {
  switch (status) {
    case 'resolved':
    case 'closed':
      return 'resolved';
    case 'rejected':
      return 'rejected';
    case 'under_review':
    case 'assigned':
    case 'in_progress':
    case 'in_review':
      return 'in_review';
    case 'submitted':
    case 'open':
    default:
      return 'open';
  }
}

/**
 * Strictly validates and re-encodes an uploaded supporting image via HTML5 Canvas
 * (only JPEG, PNG, WebP accepted — SVG/HTML/JS/PDF scripts strictly blocked).
 */
export async function compressSupportImage(
  file: File
): Promise<{ dataUrl: string; fileName: string }> {
  if (!ALLOWED_ATTACHMENT_MIME.has(file.type)) {
    throw new Error('শুধুমাত্র JPG, PNG অথবা WebP ছবি আপলোড করা যাবে।');
  }
  if (file.size > 10 * 1024 * 1024) {
    throw new Error('ছবির ফাইল সাইজ ১০ MB-এর কম হতে হবে।');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('ছবিটি পড়া যায়নি। অনুগ্রহ করে বৈধ ছবি দিন।'));
      image.src = objectUrl;
    });

    const maxSide = 720;
    const scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('ছবি প্রসেস করা যায়নি।');

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    const qualities = [0.76, 0.62, 0.48, 0.36];
    let dataUrl = '';
    for (const q of qualities) {
      const candidate = canvas.toDataURL('image/jpeg', q);
      if (candidate.length <= 95000) {
        dataUrl = candidate;
        break;
      }
    }

    if (!dataUrl || dataUrl.length > 98000 || !SAFE_DATA_IMAGE_REGEX.test(dataUrl)) {
      throw new Error('ছবিটি সংকুচিত করার পরও অনেক বড়। অনুগ্রহ করে ছোট ছবি নির্বাচন করুন।');
    }

    const safeName = file.name.replace(/[^\w.\-\u0980-\u09FF ]+/g, '_').slice(0, 80) || 'evidence.jpg';
    return { dataUrl, fileName: safeName };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function isSafeSupportAttachmentUrl(url?: string): boolean {
  if (!url) return false;
  return url.length <= 100000 && SAFE_DATA_IMAGE_REGEX.test(url);
}

export function readLocalSupportTickets(): SupportTicket[] {
  return readLocalList<SupportTicket>(LOCAL_TICKETS_KEY);
}

export function mergeSupportTickets(
  remote: SupportTicket[],
  local: SupportTicket[]
): SupportTicket[] {
  const map = new Map<string, SupportTicket>();
  local.forEach((t) => map.set(t.id, t));
  remote.forEach((r) => {
    const existing = map.get(r.id);
    if (existing) {
      map.set(r.id, {
        ...existing,
        ...r,
        ticketCode: r.ticketCode || existing.ticketCode,
        attachmentUrl: r.attachmentUrl || existing.attachmentUrl,
        attachmentName: r.attachmentName || existing.attachmentName,
        assignedToEmail: r.assignedToEmail ?? existing.assignedToEmail,
        assignedToName: r.assignedToName ?? existing.assignedToName,
        resolutionReport: r.resolutionReport ?? existing.resolutionReport,
        history:
          r.history && r.history.length >= (existing.history?.length || 0)
            ? r.history
            : existing.history,
      });
    } else {
      map.set(r.id, r);
    }
  });
  return Array.from(map.values()).sort((a, b) => {
    const ta = a.createdAt?.toMillis?.() || Date.parse(a.createdAtIso || '') || 0;
    const tb = b.createdAt?.toMillis?.() || Date.parse(b.createdAtIso || '') || 0;
    return tb - ta;
  });
}

export async function createSupportTicket(params: {
  category: SupportTicketCategory;
  subject: string;
  description: string;
  contactPhone?: string;
  nidNumber?: string;
  cardNumber?: string;
  citizenName: string;
  ward?: string;
  attachmentUrl?: string;
  attachmentName?: string;
  ownerUid: string;
  ownerEmail: string;
}): Promise<{ ok: boolean; ticket: SupportTicket; syncedToCloud: boolean }> {
  const id = randomSafeId('tkt');
  const ticketCode = generateComplaintTicketCode();
  const nowIso = new Date().toISOString();
  const cleanPhone = (params.contactPhone || '').trim();
  const cleanNid = (params.nidNumber || '').trim();
  const cleanCard = (params.cardNumber || '').trim();
  const cleanWard = (params.ward || '').trim();
  const cleanEmail = params.ownerEmail.trim().toLowerCase();
  const validAttachment = isSafeSupportAttachmentUrl(params.attachmentUrl)
    ? params.attachmentUrl
    : undefined;
  const cleanAttachName = validAttachment
    ? (params.attachmentName || 'evidence.jpg').trim().slice(0, 80)
    : undefined;

  const initialHistory: ComplaintHistoryEntry[] = [
    {
      status: 'submitted',
      action: 'নতুন অভিযোগ জমা হয়েছে',
      note: params.subject.trim().slice(0, 140),
      actorEmail: cleanEmail,
      actorRole: 'citizen',
      timestampIso: nowIso,
    },
  ];

  const localTicket: SupportTicket = {
    id,
    ticketCode,
    category: params.category,
    subject: params.subject.trim().slice(0, 140),
    description: params.description.trim().slice(0, 1000),
    ...(cleanPhone ? { contactPhone: cleanPhone } : {}),
    ...(cleanNid ? { nidNumber: cleanNid } : {}),
    ...(cleanCard ? { cardNumber: cleanCard } : {}),
    citizenName: params.citizenName.trim().slice(0, 100) || 'গ্রাহক',
    ...(cleanWard ? { ward: cleanWard } : {}),
    ...(validAttachment ? { attachmentUrl: validAttachment } : {}),
    ...(cleanAttachName ? { attachmentName: cleanAttachName } : {}),
    ownerUid: params.ownerUid,
    ownerEmail: cleanEmail,
    status: 'submitted',
    history: initialHistory,
    createdAtIso: nowIso,
    updatedAtIso: nowIso,
  };

  let syncedToCloud = false;
  try {
    await setDoc(doc(db, 'supportTickets', id), {
      ticketCode,
      category: localTicket.category,
      subject: localTicket.subject,
      description: localTicket.description,
      ...(cleanPhone ? { contactPhone: cleanPhone } : {}),
      ...(cleanNid ? { nidNumber: cleanNid } : {}),
      ...(cleanCard ? { cardNumber: cleanCard } : {}),
      citizenName: localTicket.citizenName,
      ...(cleanWard ? { ward: cleanWard } : {}),
      ...(validAttachment ? { attachmentUrl: validAttachment } : {}),
      ...(cleanAttachName ? { attachmentName: cleanAttachName } : {}),
      ownerUid: localTicket.ownerUid,
      ownerEmail: localTicket.ownerEmail,
      status: 'submitted',
      history: initialHistory,
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    syncedToCloud = true;
  } catch {
    // Fallback to legacy schema if external Firestore rules are not yet published
    try {
      await setDoc(doc(db, 'supportTickets', id), {
        category: toLegacyTicketCategory(localTicket.category),
        subject: `[${ticketCode}] ${localTicket.subject}`.slice(0, 140),
        description: localTicket.description,
        ...(cleanPhone ? { contactPhone: cleanPhone } : {}),
        ...(cleanNid ? { nidNumber: cleanNid } : {}),
        ...(cleanCard ? { cardNumber: cleanCard } : {}),
        citizenName: localTicket.citizenName,
        ...(cleanWard ? { ward: cleanWard } : {}),
        ownerUid: localTicket.ownerUid,
        ownerEmail: localTicket.ownerEmail,
        status: 'open',
        createdAtIso: nowIso,
        updatedAtIso: nowIso,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      syncedToCloud = true;
    } catch {
      // remains mirrored in localStorage
    }
  }

  const prev = readLocalSupportTickets().filter((t) => t.id !== id);
  writeLocalList(LOCAL_TICKETS_KEY, [localTicket, ...prev]);

  return { ok: true, ticket: localTicket, syncedToCloud };
}

export async function updateSupportTicketStatus(params: {
  ticket: SupportTicket;
  status: SupportTicketStatus;
  staffReply: string;
  resolutionReport?: string;
  assignedToEmail?: string;
  assignedToName?: string;
  actorRole?: UserRole;
  actionLabel?: string;
  handledBy: string;
}): Promise<{ syncedToCloud: boolean; updatedTicket: SupportTicket }> {
  const nowIso = new Date().toISOString();
  const cleanReply = params.staffReply.trim().slice(0, 600);
  const cleanResolution =
    params.resolutionReport !== undefined
      ? params.resolutionReport.trim().slice(0, 800)
      : params.ticket.resolutionReport;
  const cleanAssignedEmail =
    params.assignedToEmail !== undefined
      ? params.assignedToEmail.trim().toLowerCase()
      : params.ticket.assignedToEmail || '';
  const cleanAssignedName =
    params.assignedToName !== undefined
      ? params.assignedToName.trim().slice(0, 100)
      : params.ticket.assignedToName || '';
  const role: UserRole = params.actorRole || 'admin';
  const cleanHandler = params.handledBy.trim().toLowerCase();

  const statusBn = getTicketStatusBengali(params.status);
  const assignedChanged =
    Boolean(cleanAssignedEmail) &&
    cleanAssignedEmail !== (params.ticket.assignedToEmail || '').toLowerCase();

  const historyEntry: ComplaintHistoryEntry = {
    status: params.status,
    action:
      params.actionLabel ||
      (assignedChanged
        ? `সাব-অ্যাডমিনকে দায়িত্ব প্রদান (${cleanAssignedName || cleanAssignedEmail})`
        : `অবস্থা পরিবর্তন: ${statusBn}`),
    ...(cleanReply || cleanResolution
      ? { note: (cleanResolution && params.resolutionReport ? cleanResolution : cleanReply).slice(0, 260) }
      : {}),
    actorEmail: cleanHandler,
    actorRole: role,
    timestampIso: nowIso,
  };

  const nextHistory = [...(params.ticket.history || []), historyEntry].slice(-25);

  const cloudUpdate: Record<string, unknown> = {
    status: params.status,
    staffReply: cleanReply,
    handledBy: cleanHandler,
    history: nextHistory,
    updatedAtIso: nowIso,
    updatedAt: serverTimestamp(),
  };
  if (cleanResolution !== undefined && cleanResolution !== '') {
    cloudUpdate.resolutionReport = cleanResolution;
  }
  if (cleanAssignedEmail) {
    cloudUpdate.assignedToEmail = cleanAssignedEmail;
    if (cleanAssignedName) cloudUpdate.assignedToName = cleanAssignedName;
  }

  let syncedToCloud = false;
  try {
    await updateDoc(doc(db, 'supportTickets', params.ticket.id), cloudUpdate);
    syncedToCloud = true;
  } catch {
    // Fallback to legacy core fields if external Firestore rules are not yet published
    try {
      await updateDoc(doc(db, 'supportTickets', params.ticket.id), {
        status: toLegacyTicketStatus(params.status),
        staffReply: cleanReply || cleanResolution || statusBn,
        handledBy: cleanHandler,
        updatedAtIso: nowIso,
        updatedAt: serverTimestamp(),
      });
      syncedToCloud = true;
    } catch {
      // remains mirrored in localStorage
    }
  }

  const updatedTicket: SupportTicket = {
    ...params.ticket,
    status: params.status,
    staffReply: cleanReply,
    ...(cleanResolution ? { resolutionReport: cleanResolution } : {}),
    ...(cleanAssignedEmail ? { assignedToEmail: cleanAssignedEmail } : {}),
    ...(cleanAssignedName ? { assignedToName: cleanAssignedName } : {}),
    handledBy: cleanHandler,
    history: nextHistory,
    updatedAtIso: nowIso,
  };
  const prev = readLocalSupportTickets().filter((t) => t.id !== params.ticket.id);
  writeLocalList(LOCAL_TICKETS_KEY, [updatedTicket, ...prev]);

  const codePrefix = params.ticket.ticketCode ? `[${params.ticket.ticketCode}] ` : '';

  // Send citizen personal notification with legacy type fallback
  const notifBase = {
    title: `অভিযোগ আপডেট ${codePrefix}${params.ticket.subject}`.slice(0, 120),
    message: `আপনার অভিযোগের বর্তমান অবস্থা: ${statusBn}।${cleanReply ? ` কর্তৃপক্ষের উত্তর: ${cleanReply}` : ''}${cleanResolution && params.resolutionReport ? ` সমাধান রিপোর্ট: ${cleanResolution}` : ''}`.slice(0, 600),
    targetScope: 'user' as const,
    targetEmail: params.ticket.ownerEmail,
    ...(params.ticket.nidNumber ? { targetNid: params.ticket.nidNumber } : {}),
    createdBy: cleanHandler,
    createdAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(collection(db, 'notifications')), {
      ...notifBase,
      type: 'support_reply',
    });
  } catch {
    try {
      await setDoc(doc(collection(db, 'notifications')), {
        ...notifBase,
        type: 'distribution_announcement',
      });
    } catch {
      // non-fatal
    }
  }

  // If newly assigned to a Sub-Admin, send personal assignment notification
  if (assignedChanged && cleanAssignedEmail) {
    const subNotifBase = {
      title: `নতুন অভিযোগ অ্যাসাইন ${codePrefix}`.trim().slice(0, 120),
      message: `${params.ticket.citizenName} (${params.ticket.ward || 'সাধারণ ওয়ার্ড'})-এর "${params.ticket.subject}" অভিযোগটি যাচাই ও সমাধানের জন্য আপনাকে দায়িত্ব দেওয়া হয়েছে।`.slice(0, 600),
      targetScope: 'user' as const,
      targetEmail: cleanAssignedEmail,
      ...(params.ticket.ward ? { targetWard: params.ticket.ward } : {}),
      createdBy: cleanHandler,
      createdAt: serverTimestamp(),
    };
    try {
      await setDoc(doc(collection(db, 'notifications')), {
        ...subNotifBase,
        type: 'complaint_assigned',
      });
    } catch {
      try {
        await setDoc(doc(collection(db, 'notifications')), {
          ...subNotifBase,
          type: 'distribution_announcement',
        });
      } catch {
        // non-fatal
      }
    }
  }

  await recordAuditLog({
    category: 'complaint',
    action: `${codePrefix}${historyEntry.action}`.slice(0, 120),
    details: `গ্রাহক: ${params.ticket.citizenName} · অবস্থা: ${statusBn}${cleanAssignedEmail ? ` · দায়িত্বপ্রাপ্ত: ${cleanAssignedEmail}` : ''}`.slice(0, 400),
    actorEmail: cleanHandler,
    actorRole: role,
    targetId: params.ticket.id,
  });

  return { syncedToCloud, updatedTicket };
}

export function readLocalProfileChangeRequests(): ProfileChangeRequest[] {
  return readLocalList<ProfileChangeRequest>(LOCAL_PROFILE_REQS_KEY);
}

export function mergeProfileChangeRequests(
  remote: ProfileChangeRequest[],
  local: ProfileChangeRequest[]
): ProfileChangeRequest[] {
  const map = new Map<string, ProfileChangeRequest>();
  local.forEach((r) => map.set(r.id, r));
  remote.forEach((r) => map.set(r.id, r));
  return Array.from(map.values()).sort((a, b) => {
    const ta = a.createdAt?.toMillis?.() || Date.parse(a.createdAtIso || '') || 0;
    const tb = b.createdAt?.toMillis?.() || Date.parse(b.createdAtIso || '') || 0;
    return tb - ta;
  });
}

export async function createProfileChangeRequest(params: {
  nidNumber: string;
  cardNumber: string;
  currentName: string;
  requestedName?: string;
  requestedFatherName?: string;
  requestedMotherName?: string;
  requestedPhone?: string;
  phoneOtpVerified?: boolean;
  reason: string;
  ward?: string;
  ownerUid: string;
  ownerEmail: string;
}): Promise<{ ok: boolean; request: ProfileChangeRequest; syncedToCloud: boolean }> {
  const id = randomSafeId('pcr');
  const nowIso = new Date().toISOString();
  const reqName = (params.requestedName || '').trim().slice(0, 100);
  const reqFather = (params.requestedFatherName || '').trim().slice(0, 100);
  const reqMother = (params.requestedMotherName || '').trim().slice(0, 100);
  const reqPhone = (params.requestedPhone || '').trim();
  const cleanWard = (params.ward || '').trim();

  const localReq: ProfileChangeRequest = {
    id,
    nidNumber: params.nidNumber,
    cardNumber: params.cardNumber,
    currentName: params.currentName.trim().slice(0, 100),
    ...(reqName ? { requestedName: reqName } : {}),
    ...(reqFather ? { requestedFatherName: reqFather } : {}),
    ...(reqMother ? { requestedMotherName: reqMother } : {}),
    ...(reqPhone ? { requestedPhone: reqPhone } : {}),
    ...(params.phoneOtpVerified ? { phoneOtpVerified: true } : {}),
    reason: params.reason.trim().slice(0, 400),
    ...(cleanWard ? { ward: cleanWard } : {}),
    ownerUid: params.ownerUid,
    ownerEmail: params.ownerEmail.trim().toLowerCase(),
    status: 'pending',
    createdAtIso: nowIso,
    updatedAtIso: nowIso,
  };

  let syncedToCloud = false;
  try {
    await setDoc(doc(db, 'profileChangeRequests', id), {
      nidNumber: localReq.nidNumber,
      cardNumber: localReq.cardNumber,
      currentName: localReq.currentName,
      ...(reqName ? { requestedName: reqName } : {}),
      ...(reqFather ? { requestedFatherName: reqFather } : {}),
      ...(reqMother ? { requestedMotherName: reqMother } : {}),
      ...(reqPhone ? { requestedPhone: reqPhone } : {}),
      ...(params.phoneOtpVerified ? { phoneOtpVerified: true } : {}),
      reason: localReq.reason,
      ...(cleanWard ? { ward: cleanWard } : {}),
      ownerUid: localReq.ownerUid,
      ownerEmail: localReq.ownerEmail,
      status: 'pending',
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    syncedToCloud = true;
  } catch {
    // Fallback to localStorage before external Firestore rules publish
  }

  const prev = readLocalProfileChangeRequests().filter((r) => r.id !== id);
  writeLocalList(LOCAL_PROFILE_REQS_KEY, [localReq, ...prev]);

  return { ok: true, request: localReq, syncedToCloud };
}

export async function reviewProfileChangeRequest(params: {
  request: ProfileChangeRequest;
  decision: Extract<ProfileChangeRequestStatus, 'approved' | 'rejected'>;
  reviewNote: string;
  reviewedBy: string;
}): Promise<{ syncedToCloud: boolean }> {
  const nowIso = new Date().toISOString();
  const cleanNote = params.reviewNote.trim().slice(0, 300);

  if (params.decision === 'approved') {
    const benUpdate: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (params.request.requestedName) benUpdate.name = params.request.requestedName;
    if (params.request.requestedFatherName) benUpdate.fatherName = params.request.requestedFatherName;
    if (params.request.requestedMotherName) benUpdate.motherName = params.request.requestedMotherName;
    if (params.request.requestedPhone) {
      benUpdate.phone = params.request.requestedPhone;
      if (params.request.phoneOtpVerified) {
        benUpdate.phoneVerified = true;
      }
    }
    await updateDoc(doc(db, 'beneficiaries', params.request.nidNumber), benUpdate);

    // Also keep linked citizenAccounts name/phone synchronized so Name+Phone+Password login stays in sync
    if (params.request.ownerEmail && (params.request.requestedName || params.request.requestedPhone)) {
      const accUpdate: Record<string, unknown> = { updatedAt: serverTimestamp() };
      if (params.request.requestedName) accUpdate.nidName = params.request.requestedName;
      if (params.request.requestedPhone) accUpdate.phone = params.request.requestedPhone;
      try {
        await updateDoc(doc(db, 'citizenAccounts', params.request.ownerEmail), accUpdate);
      } catch {
        // non-fatal if citizenAccounts doc doesn't exist yet
      }
    }
  }

  let syncedToCloud = false;
  try {
    await updateDoc(doc(db, 'profileChangeRequests', params.request.id), {
      status: params.decision,
      reviewNote: cleanNote,
      reviewedBy: params.reviewedBy,
      updatedAtIso: nowIso,
      updatedAt: serverTimestamp(),
    });
    syncedToCloud = true;
  } catch {
    // Fallback to localStorage
  }

  const updated: ProfileChangeRequest = {
    ...params.request,
    status: params.decision,
    reviewNote: cleanNote,
    reviewedBy: params.reviewedBy,
    updatedAtIso: nowIso,
  };
  const prev = readLocalProfileChangeRequests().filter((r) => r.id !== params.request.id);
  writeLocalList(LOCAL_PROFILE_REQS_KEY, [updated, ...prev]);

  const notifBase = {
    title:
      params.decision === 'approved'
        ? 'প্রোফাইল তথ্য পরিবর্তন অনুমোদিত হয়েছে'
        : 'প্রোফাইল তথ্য পরিবর্তনের আবেদন বাতিল হয়েছে',
    message:
      params.decision === 'approved'
        ? `আপনার সংবেদনশীল তথ্য পরিবর্তনের আবেদন যাচাই করে অনুমোদন ও আপডেট করা হয়েছে।${cleanNote ? ` মন্তব্য: ${cleanNote}` : ''}`
        : `আপনার তথ্য পরিবর্তনের আবেদনটি অনুমোদন করা যায়নি।${cleanNote ? ` কারণ: ${cleanNote}` : ''}`,
    targetScope: 'user' as const,
    targetEmail: params.request.ownerEmail,
    targetNid: params.request.nidNumber,
    createdBy: params.reviewedBy,
    createdAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(collection(db, 'notifications')), {
      ...notifBase,
      type: 'profile_change_status',
    });
  } catch {
    try {
      await setDoc(doc(collection(db, 'notifications')), {
        ...notifBase,
        type: params.decision === 'approved' ? 'account_approved' : 'account_rejected',
      });
    } catch {
      // non-fatal
    }
  }

  return { syncedToCloud };
}

// ------------------------------------------------------------------
// Citizen Offline Display Cache (for PWA Offline Support — NO secrets)
// ------------------------------------------------------------------
export interface CitizenOfflineSnapshot {
  beneficiary: Beneficiary | null;
  products: Product[];
  schedules: DistributionSchedule[];
  distributions: DistributionRecord[];
  notifications: AppNotification[];
  savedAtIso: string;
}

export function saveCitizenOfflineSnapshot(
  email: string,
  snapshot: Omit<CitizenOfflineSnapshot, 'savedAtIso'>
): void {
  if (!email) return;
  try {
    const key = `tcb_citizen_offline_${email.toLowerCase()}`;
    const safePayload: CitizenOfflineSnapshot = {
      beneficiary: snapshot.beneficiary,
      products: snapshot.products.slice(0, 60),
      schedules: snapshot.schedules.slice(0, 40),
      distributions: snapshot.distributions.slice(0, 60),
      notifications: snapshot.notifications.slice(0, 40),
      savedAtIso: new Date().toISOString(),
    };
    localStorage.setItem(key, JSON.stringify(safePayload));
  } catch {
    // ignore storage quota limits
  }
}

export function readCitizenOfflineSnapshot(email: string): CitizenOfflineSnapshot | null {
  if (!email) return null;
  try {
    const raw = localStorage.getItem(`tcb_citizen_offline_${email.toLowerCase()}`);
    if (!raw) return null;
    return JSON.parse(raw) as CitizenOfflineSnapshot;
  } catch {
    return null;
  }
}
