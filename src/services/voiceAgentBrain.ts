import type {
  Beneficiary,
  DistributionRecord,
  DistributionSchedule,
  Product,
  SupportTicket,
} from '../types';
import { formatCurrency, normalizeBdPhone, normalizeDigits } from '../utils/helpers';
import { matchAndRankBeneficiaries } from '../utils/beneficiarySearch';

export type AgentRole = 'admin' | 'sub_admin' | 'citizen';

export type AgentStatusFilter =
  | 'all'
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'suspended'
  | 'correction';

export type AgentSubView = 'stock' | 'limits' | 'catalog' | 'list';

export type AgentReportKind =
  | 'beneficiaries'
  | 'pending'
  | 'approved'
  | 'distributions'
  | 'monthly_distributions'
  | 'stock'
  | 'low_stock'
  | 'complaints'
  | 'schedules';

export interface AgentBeneficiaryDraftFields {
  name?: string;
  fatherName?: string;
  motherName?: string;
  nidNumber?: string;
  phone?: string;
  ward?: string;
  center?: string;
}

export interface AgentAction {
  type:
    | 'navigate'
    | 'search_beneficiary'
    | 'filter_status'
    | 'filter_ward'
    | 'reset_filters'
    | 'open_subview'
    | 'toggle_mute'
    | 'turn_off'
    // Phase 2 actions (confirmation-gated mutations + safe form prefill + report export)
    | 'send_notice'
    | 'update_stock'
    | 'approve_beneficiary'
    | 'reject_beneficiary'
    | 'fill_beneficiary_form'
    | 'fill_notice_form'
    | 'export_report';
  tabId?: string;
  targetLabel?: string;
  query?: string;
  statusFilter?: AgentStatusFilter;
  ward?: string;
  subView?: AgentSubView;
  muted?: boolean;
  // Notice fields
  noticeTitle?: string;
  noticeMessage?: string;
  noticeAudience?: 'all' | 'ward';
  // Stock update fields
  productId?: string;
  productName?: string;
  productUnit?: string;
  stockMode?: 'add' | 'deduct' | 'set';
  stockQty?: number;
  stockCurrent?: number;
  stockNew?: number;
  stockNote?: string;
  // Beneficiary approval/rejection
  beneficiary?: Beneficiary;
  rejectionReason?: string;
  // Voice form prefill
  draftFields?: AgentBeneficiaryDraftFields;
  // Report download
  reportKind?: AgentReportKind;
  reportFormat?: 'xlsx' | 'pdf';
  reportLabel?: string;
}

export interface AgentConfirmationSpec {
  id: string;
  title: string;
  tone: 'emerald' | 'amber' | 'rose' | 'cyan';
  details: Array<{ label: string; value: string }>;
  confirmLabel: string;
  action: AgentAction;
}

export interface AgentQuickOption {
  label: string;
  command: string;
}

export interface AgentCapabilities {
  canApprove?: boolean;
  canReject?: boolean;
  canSendNotice?: boolean;
  canUpdateStock?: boolean;
  canExportReports?: boolean;
  canFillForms?: boolean;
}

type PendingSlot =
  | { kind: 'notice_message'; audience: 'all' | 'ward'; ward?: string; draftOnly?: boolean }
  | { kind: 'reject_reason'; beneficiary: Beneficiary }
  | { kind: 'stock_product'; mode: 'add' | 'deduct' | 'set'; qty?: number }
  | { kind: 'stock_qty'; product: Product; mode: 'add' | 'deduct' | 'set' }
  | { kind: 'action_disambiguate'; verb: 'approve' | 'reject'; candidates: Beneficiary[]; reason?: string }
  | { kind: 'report_choice'; format?: 'xlsx' | 'pdf' };

export interface VoiceAgentMemory {
  pendingDisambiguation?: Beneficiary[];
  pendingOffer?: {
    action: AgentAction;
    confirmText: string;
  };
  pendingConfirmation?: AgentConfirmationSpec;
  pendingSlot?: PendingSlot;
  lastReply?: string;
}

export interface VoiceAgentContext {
  role: AgentRole;
  userName?: string;
  brandName: string;
  assignedWard?: string;
  activeTab: string;
  beneficiaries: Beneficiary[];
  products: Product[];
  schedules: DistributionSchedule[];
  distributions: DistributionRecord[];
  supportTickets: SupportTicket[];
  unreadNotifications: number;
  capabilities?: AgentCapabilities;
  adminOnlyFinalApproval?: boolean;
  // Admin-only aggregates (never populated for sub_admin or citizen)
  subAdminsCount?: number;
  openFraudAlertsCount?: number;
  totalRevenue?: number;
  totalExpenses?: number;
  netProfit?: number;
}

export interface VoiceAgentResponse {
  reply: string;
  spokenReply?: string;
  action?: AgentAction;
  confirmation?: AgentConfirmationSpec;
  confirmedActionId?: string;
  cancelledActionId?: string;
  options?: AgentQuickOption[];
  memory: VoiceAgentMemory;
}

export function toBnDigits(input: string | number): string {
  const map: Record<string, string> = {
    '0': '০',
    '1': '১',
    '2': '২',
    '3': '৩',
    '4': '৪',
    '5': '৫',
    '6': '৬',
    '7': '৭',
    '8': '৮',
    '9': '৯',
  };
  return String(input).replace(/[0-9]/g, (d) => map[d] || d);
}

function normalizeQueryText(raw: string): string {
  return normalizeDigits(raw)
    .toLowerCase()
    .replace(/[।,?!.;:'"()[\]{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function includesAny(text: string, keywords: string[]): boolean {
  return keywords.some((kw) => text.includes(kw));
}

function isAffirmative(text: string): boolean {
  return (
    /^(হ্যাঁ|হ্যা|হাঁ|জি|জী|হুম|ওকে|আচ্ছা|অবশ্যই|নিশ্চিত|কনফার্ম|পাঠাও|পাঠান|করো|করুন|খোলো|খুলুন|দেখাও|দেখান|যাও|চলো|ডাউনলোড|yes|yeah|ok|okay|sure|confirm|confirmed|approve|send|ha|ji|open|show|done)$/i.test(
      text
    ) ||
    includesAny(text, [
      'হ্যাঁ খোলো',
      'হ্যাঁ দেখাও',
      'হ্যাঁ পাঠাও',
      'হ্যাঁ করো',
      'হ্যাঁ নিশ্চিত',
      'জি খোলো',
      'জি পাঠাও',
      'জি নিশ্চিত',
      'কনফার্ম করো',
      'নিশ্চিত করছি',
      'নিশ্চিত করুন',
      'খুলে দাও',
      'সম্পন্ন করো',
    ])
  );
}

function isNegative(text: string): boolean {
  return (
    /^(না|নাহ|থাক|বাতিল|দরকার নেই|লাগবে না|বাদ দাও|ক্যানসেল|no|nope|cancel|abort|stop|na)$/i.test(
      text
    ) || includesAny(text, ['না বাতিল', 'বাতিল করো', 'বাতিল করুন', 'বাদ দিন', 'পাঠাবে না', 'করবে না'])
  );
}

function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getCurrentMonthPrefix(): string {
  return getTodayIso().slice(0, 7);
}

function statusLabelBn(b: Beneficiary): string {
  if (b.isSuspended) return 'স্থগিত';
  if (b.correctionRequested) return 'সংশোধন প্রয়োজন';
  if (b.status === 'approved') return 'অনুমোদিত';
  if (b.status === 'rejected') return 'বাতিল';
  return 'অপেক্ষমাণ (পেন্ডিং)';
}

function getUpcomingSchedule(schedules: DistributionSchedule[]): DistributionSchedule | null {
  const today = getTodayIso();
  const active = schedules
    .filter((s) => s.status !== 'cancelled')
    .sort((a, b) => a.distributionDate.localeCompare(b.distributionDate));
  return active.find((s) => s.distributionDate >= today) || active[active.length - 1] || null;
}

function extractSelectionIndex(text: string): number | null {
  if (includesAny(text, ['প্রথম', '১ম', 'first', 'one', 'এক নম্বর', '1 নম্বর', '1st'])) return 0;
  if (includesAny(text, ['দ্বিতীয়', 'দ্বিতীয়', '২য়', 'second', 'two', 'দুই নম্বর', '2 নম্বর', '2nd'])) return 1;
  if (includesAny(text, ['তৃতীয়', 'তৃতীয়', '৩য়', 'third', 'three', 'তিন নম্বর', '3 নম্বর', '3rd'])) return 2;
  if (includesAny(text, ['চতুর্থ', '৪র্থ', 'fourth', 'four', 'চার নম্বর', '4 নম্বর', '4th'])) return 3;
  if (includesAny(text, ['পঞ্চম', '৫ম', 'fifth', 'five', 'পাঁচ নম্বর', '5 নম্বর', '5th'])) return 4;
  if (includesAny(text, ['ষষ্ঠ', '৬ষ্ঠ', 'sixth', 'six', 'ছয় নম্বর', '6 নম্বর', '6th'])) return 5;
  const exactNum = text.match(/^(?:নম্বর\s*)?([1-6])(?:\s*নম্বর)?$/);
  if (exactNum) return Number(exactNum[1]) - 1;
  return null;
}

function makeConfId(): string {
  return `conf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

function isClearlyOffTopicQuery(text: string): boolean {
  return includesAny(text, [
    'আবহাওয়া',
    'আবহাওয়া',
    'বৃষ্টি',
    'তাপমাত্রা',
    'weather',
    'temperature',
    'কবিতা',
    'গল্প',
    'গান',
    'কৌতুক',
    'জোকস',
    'সিনেমা',
    'নাটক',
    'poem',
    'story',
    'song',
    'joke',
    'movie',
    'ক্রিকেট',
    'ফুটবল',
    'খেলার স্কোর',
    'cricket',
    'football',
    'রাজনীতি',
    'প্রধানমন্ত্রী',
    'রাষ্ট্রপতি',
    'নির্বাচন',
    'সংবাদ',
    'খবর',
    'রাজধানী',
    'politics',
    'prime minister',
    'president',
    'capital of',
    'রান্না',
    'রেসিপি',
    'recipe',
    'ডাক্তার',
    'ওষুধ',
    'চিকিৎসা',
    'হাসপাতাল',
    'doctor',
    'medicine',
    'অনুবাদ',
    'translate',
    'অংক',
    'অঙ্ক',
    'ইতিহাস বলো',
    'বিজ্ঞান',
    'চাকরি',
    'ভিসা',
    'পাসপোর্ট',
    'ট্রেনের সময়',
    'বাসের টিকিট',
    'ফ্লাইট',
  ]);
}

function buildOutOfScopeReply(
  role: AgentRole,
  brandName: string
): { reply: string; spokenReply: string } {
  const appLabel = (brandName || '').trim() || 'জনসেবা রেশন';

  if (role === 'citizen') {
    return {
      reply: `দুঃখিত, আপনার উল্লেখিত বিষয়টি ${appLabel} অ্যাপের নির্ধারিত সেবা বা অপশনের অন্তর্ভুক্ত নয়, তাই আমি এ বিষয়ে সঠিক উত্তর দিতে সক্ষম নই।\n\nআমি আপনাকে আপনার স্মার্ট কার্ড, বিতরণের সময়সূচি, পণ্যের মূল্য, গ্রহণের ইতিহাস, নোটিফিকেশন, প্রোফাইল ও অভিযোগ সংক্রান্ত বিষয়ে সহায়তা করতে পারি। অনুগ্রহ করে সংশ্লিষ্ট কোনো প্রশ্ন করুন বা নিচের অপশন থেকে বেছে নিন।`,
      spokenReply: `দুঃখিত, আপনার উল্লেখিত বিষয়টি এই অ্যাপের নির্ধারিত সেবার বাইরে হওয়ায় আমি এ বিষয়ে উত্তর দিতে সক্ষম নই। আপনি স্মার্ট কার্ড, বিতরণের সময়সূচি, পণ্যের মূল্য, গ্রহণের ইতিহাস, নোটিফিকেশন বা অভিযোগ বিষয়ে প্রশ্ন করতে পারেন।`,
    };
  }

  if (role === 'sub_admin') {
    return {
      reply: `দুঃখিত, আপনার উল্লেখিত বিষয়টি এই প্যানেলের নির্ধারিত অংশ বা অনুমোদিত অপশনের সাথে মিলছে না, তাই আমি এ বিষয়ে উত্তর দিতে বা কাজ করতে সক্ষম নই।\n\nআমি আপনার নির্ধারিত এলাকার গ্রাহক খোঁজা, আবেদন যাচাই/অনুমোদন/বাতিল (কনফার্মেশনসহ), বিতরণ তথ্য, ফর্ম পূরণ, নোটিশ পাঠানো ও রিপোর্ট ডাউনলোডে সহায়তা করতে পারি। অনুগ্রহ করে সংশ্লিষ্ট কোনো অর্ডার দিন বা নিচের অপশন থেকে বেছে নিন।`,
      spokenReply: `দুঃখিত, আপনার উল্লেখিত বিষয়টি আপনার প্যানেলের নির্ধারিত অপশনের সাথে মিলছে না, তাই আমি এ বিষয়ে উত্তর দিতে সক্ষম নই। আপনি আপনার এলাকার গ্রাহক, আবেদন, বিতরণ তথ্য, ফর্ম পূরণ, নোটিশ বা রিপোর্ট বিষয়ে অর্ডার করতে পারেন।`,
    };
  }

  return {
    reply: `দুঃখিত, আপনার উল্লেখিত বিষয়টি ${appLabel} অ্যাডমিন প্যানেলের নির্ধারিত অংশ বা অপশনের অন্তর্ভুক্ত নয়, তাই আমি এ বিষয়ে সঠিক উত্তর দিতে সক্ষম নই।\n\nআমি আপনাকে গ্রাহক ও আবেদন ব্যবস্থাপনা, অনুমোদন/বাতিল, পণ্যের স্টক আপডেট, নোটিশ পাঠানো, ফর্ম পূরণ, রিপোর্ট ডাউনলোড, হিসাব ও যেকোনো মেনু খুলে দিতে সহায়তা করতে পারি। অনুগ্রহ করে অ্যাপ-সংশ্লিষ্ট প্রশ্ন করুন বা নিচের অপশন থেকে বেছে নিন।`,
    spokenReply: `দুঃখিত, আপনার উল্লেখিত বিষয়টি অ্যাডমিন প্যানেলের নির্ধারিত অপশনের বাইরে হওয়ায় আমি এ বিষয়ে উত্তর দিতে সক্ষম নই। আপনি গ্রাহক, আবেদন, স্টক আপডেট, নোটিশ, ফর্ম পূরণ, রিপোর্ট বা হিসাব বিষয়ে অর্ডার করতে পারেন।`,
  };
}

function findMatchedProduct(products: Product[], text: string): Product | undefined {
  // Prefer longest product name match first
  const sorted = [...products].sort((a, b) => b.name.length - a.name.length);
  for (const p of sorted) {
    const pName = p.name.toLowerCase().trim();
    if (pName && text.includes(pName)) return p;
  }
  // Common Bengali stem aliases (e.g., "চালের" -> "চাল", "তেলের" -> "তেল", "ডালের" -> "ডাল")
  for (const p of sorted) {
    const pName = p.name.toLowerCase().trim();
    const words = pName.split(/\s+/).filter((w) => w.length >= 2);
    if (words.some((w) => text.includes(w))) return p;
  }
  const aliasMap: Array<{ tokens: string[]; match: string[] }> = [
    { tokens: ['চাল', 'চালের', 'rice', 'chal'], match: ['চাল', 'rice'] },
    { tokens: ['ডাল', 'ডালের', 'মসুর', 'dal', 'lentil'], match: ['ডাল', 'মসুর', 'dal'] },
    { tokens: ['তেল', 'তেলের', 'সয়াবিন', 'সয়াবিন', 'oil', 'tel'], match: ['তেল', 'সয়াবিন', 'সয়াবিন', 'oil'] },
    { tokens: ['চিনি', 'চিনির', 'sugar', 'chini'], match: ['চিনি', 'sugar'] },
    { tokens: ['পেঁয়াজ', 'পেয়াজ', 'পিঁয়াজ', 'onion', 'peyaj'], match: ['পেঁয়াজ', 'পেয়াজ', 'onion'] },
    { tokens: ['আটা', 'আটার', 'ময়দা', 'flour', 'ata'], match: ['আটা', 'ময়দা', 'flour'] },
    { tokens: ['লবণ', 'লবন', 'salt', 'lobon'], match: ['লবণ', 'লবন', 'salt'] },
    { tokens: ['আলু', 'আলুর', 'potato', 'alu'], match: ['আলু', 'potato'] },
    { tokens: ['ছোলা', 'chola'], match: ['ছোলা', 'chola'] },
    { tokens: ['খেজুর', 'dates'], match: ['খেজুর', 'dates'] },
  ];
  for (const entry of aliasMap) {
    if (includesAny(text, entry.tokens)) {
      const found = sorted.find((p) => includesAny(p.name.toLowerCase(), entry.match));
      if (found) return found;
    }
  }
  return undefined;
}

function extractPositiveNumber(raw: string): number | null {
  const norm = normalizeDigits(raw);
  const match = norm.match(/(\d+(?:\.\d+)?)/);
  if (!match) return null;
  const val = Number(match[1]);
  return Number.isFinite(val) && val > 0 ? Math.round(val * 100) / 100 : null;
}

function extractSearchTerm(raw: string): string {
  const normalized = normalizeDigits(raw).trim();
  const cleaned = normalized
    .replace(
      /(?:গ্রাহক|ইউজার|ব্যবহারকারী|কার্ডধারী|আবেদনকারী|আবেদনটি|আবেদন|কার্ড\s*নম্বর|কার্ড|আইডি\s*নম্বর|আইডি|এনআইডি|nid|ফোন\s*নম্বর|মোবাইল\s*নম্বর|ফোন|নাম)\s*(?:হলো|হচ্ছে|:)?\s*/gi,
      ' '
    )
    .replace(
      /(?:অনুমোদন\s*করে\s*দাও|অনুমোদন\s*করো|অনুমোদন\s*করুন|অনুমোদন|এপ্রুভ\s*করো|এপ্রুভ\s*করুন|এপ্রুভ|approve|বাতিল\s*করে\s*দাও|বাতিল\s*করো|বাতিল\s*করুন|বাতিল|রিজেক্ট\s*করো|রিজেক্ট\s*করুন|রিজেক্ট|reject|খুঁজে\s*দাও|খুজে\s*দাও|খুঁজো|খুজো|খোঁজো|খোজো|খুঁজে\s*দেখাও|খুঁজুন|সার্চ\s*করো|সার্চ\s*করুন|সার্চ|দেখাও|দেখান|বের\s*করো|বের\s*করুন|কোথায়|তথ্য\s*দাও|এর\s*তথ্য|এর\s*কার্ড|এর|কে|পেন্ডিং\s*থেকে|search\s*for|search|find|lookup|show\s*me|show|khojo|khuje\s*dao|dekhao)/gi,
      ' '
    )
    .replace(/[।,?!.;:'"()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.replace(/(?:কে|এর)$/u, '').trim();
}

function parseBeneficiaryDraftFields(raw: string): AgentBeneficiaryDraftFields {
  const norm = normalizeDigits(raw).replace(/[।,]/g, ' ').replace(/\s+/g, ' ').trim();
  const fields: AgentBeneficiaryDraftFields = {};

  // Extract 10-17 digit NID (not starting with 01 of length 11 when labeled phone)
  const phoneLabeled = norm.match(/(?:ফোন|মোবাইল|নম্বর|phone|mobile)\s*(?:নম্বর|হলো|:)?\s*(01[0-9]{9})/i);
  if (phoneLabeled) {
    fields.phone = normalizeBdPhone(phoneLabeled[1]);
  }
  const nidLabeled = norm.match(/(?:এনআইডি|nid|আইডি)\s*(?:নম্বর|হলো|:)?\s*([0-9]{10,17})/i);
  if (nidLabeled) {
    fields.nidNumber = nidLabeled[1];
  } else {
    const allNums = norm.match(/[0-9]{10,17}/g) || [];
    for (const num of allNums) {
      if (!fields.phone && /^01[0-9]{9}$/.test(num)) {
        fields.phone = num;
      } else if (!fields.nidNumber && num !== fields.phone) {
        fields.nidNumber = num;
      }
    }
  }

  const captureSegment = (labels: string): string | undefined => {
    const stopLookahead =
      '(?=\\s+(?:নাম|পিতা|পিতার|বাবা|বাবার|মাতা|মাতার|মা|মায়ের|মায়ের|এনআইডি|nid|ফোন|মোবাইল|phone|mobile|ওয়ার্ড|ওয়ার্ড|ward|কেন্দ্র|center|সেন্টার)(?:\\s|$|:)|$)';
    const regex = new RegExp(`(?:${labels})\\s*(?:নাম|হলো|হচ্ছে|:)?\\s*(.+?)${stopLookahead}`, 'i');
    const m = norm.match(regex);
    if (!m || !m[1]) return undefined;
    const val = m[1].trim().replace(/^[:\-–]+|[:\-–]+$/g, '').trim();
    return val.length >= 1 ? val : undefined;
  };

  const name = captureSegment('নাম|name');
  const father = captureSegment('পিতার\\s*নাম|পিতা|বাবার\\s*নাম|বাবা|father');
  const mother = captureSegment('মাতার\\s*নাম|মাতা|মায়ের\\s*নাম|মায়ের\\s*নাম|মা|mother');
  const ward = captureSegment('ওয়ার্ড|ওয়ার্ড|ward');
  const center = captureSegment('কেন্দ্র|সেন্টার|center');

  if (name) fields.name = name.slice(0, 100);
  if (father) fields.fatherName = father.slice(0, 100);
  if (mother) fields.motherName = mother.slice(0, 100);
  if (ward) fields.ward = ward.replace(/^(?:নং|নম্বর)\s*/i, '').slice(0, 80);
  if (center) fields.center = center.slice(0, 120);

  return fields;
}

function buildStockConfirmation(
  product: Product,
  mode: 'add' | 'deduct' | 'set',
  qty: number
): VoiceAgentResponse {
  const curStock = typeof product.stockQuantity === 'number' ? product.stockQuantity : 0;
  const newStock =
    mode === 'add'
      ? Math.round((curStock + qty) * 100) / 100
      : mode === 'deduct'
        ? Math.max(0, Math.round((curStock - qty) * 100) / 100)
        : Math.round(qty * 100) / 100;

  if (mode === 'deduct' && qty > curStock) {
    const reply = `${product.name}-এর বর্তমান মজুদ মাত্র ${toBnDigits(curStock)} ${product.unit}, তাই ${toBnDigits(qty)} ${product.unit} কমানো যাবে না। সঠিক পরিমাণ বলুন।`;
    return { reply, memory: { lastReply: reply } };
  }

  const modeLabel =
    mode === 'add'
      ? `+${toBnDigits(qty)} ${product.unit} যোগ`
      : mode === 'deduct'
        ? `-${toBnDigits(qty)} ${product.unit} হ্রাস`
        : `${toBnDigits(qty)} ${product.unit} নির্ধারণ`;

  const action: AgentAction = {
    type: 'update_stock',
    tabId: 'products',
    subView: 'stock',
    targetLabel: 'পণ্য ও স্টক',
    productId: product.id,
    productName: product.name,
    productUnit: product.unit,
    stockMode: mode,
    stockQty: qty,
    stockCurrent: curStock,
    stockNew: newStock,
    stockNote: `ভয়েস সহায়ক মাধ্যমে স্টক আপডেট (${modeLabel})`,
  };

  const confirmation: AgentConfirmationSpec = {
    id: makeConfId(),
    title: 'স্টক আপডেট কনফার্মেশন',
    tone: mode === 'deduct' ? 'amber' : 'emerald',
    details: [
      { label: 'পণ্য', value: product.name },
      { label: 'পরিবর্তন', value: modeLabel },
      { label: 'বর্তমান → নতুন', value: `${toBnDigits(curStock)} → ${toBnDigits(newStock)} ${product.unit}` },
    ],
    confirmLabel: 'স্টক আপডেট নিশ্চিত করুন',
    action,
  };

  const reply = `${product.name}-এর স্টক ${toBnDigits(curStock)} থেকে ${toBnDigits(newStock)} ${product.unit} (${modeLabel}) করা হবে। আপনি কি নিশ্চিত?`;
  return {
    reply,
    confirmation,
    memory: { lastReply: reply, pendingConfirmation: confirmation },
  };
}

function buildNoticeConfirmation(
  message: string,
  audience: 'all' | 'ward',
  ward?: string
): VoiceAgentResponse {
  const cleanMsg = message.trim().slice(0, 1100);
  const autoTitle =
    cleanMsg.length <= 48 ? cleanMsg : `${cleanMsg.slice(0, 45).trim()}...`;
  const title = audience === 'ward' && ward ? `জরুরি নোটিশ (${ward})` : `জরুরি ঘোষণা · ${autoTitle.slice(0, 42)}`;
  const targetDesc = audience === 'ward' && ward ? `ওয়ার্ড / এলাকা: ${ward}` : 'সকল নিবন্ধিত গ্রাহক';

  const action: AgentAction = {
    type: 'send_notice',
    tabId: 'notifications',
    targetLabel: 'নোটিফিকেশন',
    noticeTitle: title.slice(0, 140),
    noticeMessage: cleanMsg,
    noticeAudience: audience,
    ward,
  };

  const confirmation: AgentConfirmationSpec = {
    id: makeConfId(),
    title: 'নোটিশ পাঠানোর কনফার্মেশন',
    tone: 'cyan',
    details: [
      { label: 'প্রাপক', value: targetDesc },
      { label: 'শিরোনাম', value: title.slice(0, 80) },
      { label: 'বার্তা', value: cleanMsg.slice(0, 180) },
    ],
    confirmLabel: 'হ্যাঁ, নোটিশ পাঠান',
    action,
  };

  const reply = `${targetDesc}-এর কাছে নোটিশটি পাঠানো হবে: “${cleanMsg.slice(0, 100)}”। আপনি কি নিশ্চিত?`;
  return {
    reply,
    confirmation,
    memory: { lastReply: reply, pendingConfirmation: confirmation },
  };
}

function buildApproveConfirmation(b: Beneficiary): VoiceAgentResponse {
  const action: AgentAction = {
    type: 'approve_beneficiary',
    tabId: b.status === 'pending' ? 'requests' : 'beneficiaries',
    targetLabel: b.status === 'pending' ? 'নিবন্ধন অনুরোধ' : 'সকল গ্রাহক ও কার্ড',
    beneficiary: b,
  };
  const confirmation: AgentConfirmationSpec = {
    id: makeConfId(),
    title: 'আবেদন অনুমোদন কনফার্মেশন',
    tone: 'emerald',
    details: [
      { label: 'গ্রাহকের নাম', value: b.name },
      { label: 'NID / কার্ড', value: `${b.nidNumber} · ${b.cardNumber || '—'}` },
      { label: 'ফোন / ওয়ার্ড', value: `${b.phone}${b.ward ? ` · ${b.ward}` : ''}` },
    ],
    confirmLabel: 'হ্যাঁ, অনুমোদন করুন',
    action,
  };
  const reply = `${b.name} (NID: ${b.nidNumber})-এর আবেদনটি অনুমোদন করা হবে এবং গ্রাহককে নোটিফিকেশন পাঠানো হবে। আপনি কি নিশ্চিত?`;
  return {
    reply,
    confirmation,
    memory: { lastReply: reply, pendingConfirmation: confirmation },
  };
}

function buildRejectConfirmation(b: Beneficiary, reason: string): VoiceAgentResponse {
  const cleanReason = reason.trim().slice(0, 240) || 'NID তথ্যে অসঙ্গতি রয়েছে।';
  const action: AgentAction = {
    type: 'reject_beneficiary',
    tabId: b.status === 'pending' ? 'requests' : 'beneficiaries',
    targetLabel: b.status === 'pending' ? 'নিবন্ধন অনুরোধ' : 'সকল গ্রাহক ও কার্ড',
    beneficiary: b,
    rejectionReason: cleanReason,
  };
  const confirmation: AgentConfirmationSpec = {
    id: makeConfId(),
    title: 'আবেদন বাতিল কনফার্মেশন',
    tone: 'rose',
    details: [
      { label: 'গ্রাহকের নাম', value: b.name },
      { label: 'NID / কার্ড', value: `${b.nidNumber} · ${b.cardNumber || '—'}` },
      { label: 'বাতিলের কারণ', value: cleanReason },
    ],
    confirmLabel: 'হ্যাঁ, বাতিল করুন',
    action,
  };
  const reply = `${b.name}-এর আবেদনটি “${cleanReason}” কারণে বাতিল করা হবে। আপনি কি নিশ্চিত?`;
  return {
    reply,
    confirmation,
    memory: { lastReply: reply, pendingConfirmation: confirmation },
  };
}

const REPORT_CATALOG: Array<{
  kind: AgentReportKind;
  label: string;
  keys: string[];
}> = [
  { kind: 'pending', label: 'পেন্ডিং আবেদন রিপোর্ট', keys: ['পেন্ডিং', 'অপেক্ষমাণ', 'pending', 'request'] },
  { kind: 'approved', label: 'অনুমোদিত গ্রাহক রিপোর্ট', keys: ['অনুমোদিত', 'approved'] },
  { kind: 'low_stock', label: 'কম স্টক সতর্কতা রিপোর্ট', keys: ['কম স্টক', 'স্টক কম', 'low stock'] },
  { kind: 'stock', label: 'পণ্য ও স্টক রিপোর্ট', keys: ['স্টক', 'পণ্য', 'মজুদ', 'ইনভেন্টরি', 'stock', 'inventory', 'product'] },
  { kind: 'monthly_distributions', label: 'চলতি মাসের বিতরণ রিপোর্ট', keys: ['মাসিক', 'এই মাস', 'চলতি মাস', 'monthly'] },
  { kind: 'distributions', label: 'সম্পূর্ণ বিতরণ রিপোর্ট', keys: ['বিতরণ', 'ডিস্ট্রিবিউশন', 'উপস্থিতি', 'distribution', 'delivery'] },
  { kind: 'complaints', label: 'অভিযোগ ও সাপোর্ট রিপোর্ট', keys: ['অভিযোগ', 'টিকেট', 'সাপোর্ট', 'complaint', 'ticket'] },
  { kind: 'schedules', label: 'বিতরণ সময়সূচি রিপোর্ট', keys: ['সময়সূচি', 'শিডিউল', 'schedule'] },
  { kind: 'beneficiaries', label: 'সকল গ্রাহক তালিকা রিপোর্ট', keys: ['গ্রাহক', 'ইউজার', 'কার্ড', 'beneficiary', 'user'] },
];

function buildReportConfirmation(
  kind: AgentReportKind,
  label: string,
  format: 'xlsx' | 'pdf',
  role: AgentRole,
  assignedWard?: string
): VoiceAgentResponse {
  const fmtLabel = format === 'pdf' ? 'PDF (প্রিন্ট-রেডি)' : 'Excel (.xlsx)';
  const tabId = role === 'sub_admin' ? 'history' : 'reports';
  const targetLabel = role === 'sub_admin' ? 'রিপোর্ট ও ইতিহাস' : 'রিপোর্ট ও অ্যানালিটিক্স';
  const action: AgentAction = {
    type: 'export_report',
    tabId,
    targetLabel,
    reportKind: kind,
    reportFormat: format,
    reportLabel: label,
  };
  const confirmation: AgentConfirmationSpec = {
    id: makeConfId(),
    title: 'রিপোর্ট ডাউনলোড কনফার্মেশন',
    tone: 'cyan',
    details: [
      { label: 'রিপোর্ট', value: label },
      { label: 'ফরম্যাট', value: fmtLabel },
      { label: 'আওতা', value: role === 'sub_admin' && assignedWard ? assignedWard : 'সম্পূর্ণ সিস্টেম' },
    ],
    confirmLabel: `${format === 'pdf' ? 'PDF' : 'Excel'} ডাউনলোড করুন`,
    action,
  };
  const reply = `“${label}” (${fmtLabel}) ডাউনলোড করতে প্রস্তুত। শুরু করব কি?`;
  return {
    reply,
    confirmation,
    memory: { lastReply: reply, pendingConfirmation: confirmation },
  };
}

export function getStarterCommandsForRole(role: AgentRole): AgentQuickOption[] {
  if (role === 'admin') {
    return [
      { label: 'পেন্ডিং আবেদন কয়টি?', command: 'পেন্ডিং আবেদন কতজন আছে?' },
      { label: 'সবাইকে নোটিশ পাঠাও', command: 'নোটিশ পাঠাও' },
      { label: 'স্টক আপডেট করো', command: 'স্টক যোগ করো' },
      { label: 'রিপোর্ট ডাউনলোড করো', command: 'রিপোর্ট ডাউনলোড করো' },
      { label: 'QR স্ক্যানার খোলো', command: 'QR স্ক্যানার খোলো' },
    ];
  }
  if (role === 'sub_admin') {
    return [
      { label: 'আমার এলাকার পেন্ডিং', command: 'পেন্ডিং আবেদন কতজন আছে?' },
      { label: 'এলাকায় নোটিশ পাঠাও', command: 'নোটিশ পাঠাও' },
      { label: 'রিপোর্ট ডাউনলোড করো', command: 'রিপোর্ট ডাউনলোড করো' },
      { label: 'QR স্ক্যানার খোলো', command: 'QR স্ক্যানার খোলো' },
    ];
  }
  return [
    { label: 'আমার কার্ডের অবস্থা', command: 'আমার কার্ডের অবস্থা কী?' },
    { label: 'স্মার্ট কার্ড খোলো', command: 'আমার স্মার্ট কার্ড দেখাও' },
    { label: 'পরবর্তী বিতরণ কবে?', command: 'পরবর্তী বিতরণ কবে?' },
    { label: 'পণ্যের ন্যায্য মূল্য', command: 'পণ্যের দাম দেখাও' },
  ];
}

/**
 * 100% Free, Zero-API-Cost Bilingual Voice Agent Brain (Phase 1 + Phase 2 Confirmation-Gated Actions).
 * Strictly enforces role-based data isolation & human confirmation before every database mutation.
 */
export function processVoiceCommand(
  rawInput: string,
  ctx: VoiceAgentContext,
  prevMemory: VoiceAgentMemory = {}
): VoiceAgentResponse {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return {
      reply: 'কিছু শুনতে পাইনি। আবার স্পষ্ট করে বলুন অথবা নিচে টাইপ করুন।',
      memory: prevMemory,
    };
  }

  const text = normalizeQueryText(trimmed);
  const caps: Required<AgentCapabilities> = {
    canApprove: ctx.capabilities?.canApprove ?? ctx.role === 'admin',
    canReject: ctx.capabilities?.canReject ?? ctx.role === 'admin',
    canSendNotice: ctx.capabilities?.canSendNotice ?? ctx.role === 'admin',
    canUpdateStock: ctx.capabilities?.canUpdateStock ?? ctx.role === 'admin',
    canExportReports: ctx.capabilities?.canExportReports ?? ctx.role !== 'citizen',
    canFillForms: ctx.capabilities?.canFillForms ?? ctx.role !== 'citizen',
  };

  // 1. Repeat last answer
  if (includesAny(text, ['আবার বলো', 'আবার বলুন', 'পুনরায় বলো', 'repeat', 'abar bolo']) && prevMemory.lastReply) {
    return { reply: prevMemory.lastReply, memory: prevMemory };
  }

  // 2. Turn Off / Mute / Unmute agent
  if (
    includesAny(text, [
      'এজেন্ট বন্ধ',
      'এজেন্ট অফ',
      'সহায়ক বন্ধ',
      'নিজে বন্ধ',
      'ম্যানুয়াল মোড',
      'turn off agent',
      'agent off',
      'বন্ধ হও',
      'অফ হও',
    ])
  ) {
    const reply = 'ঠিক আছে, ভয়েস সহায়ক বন্ধ করছি। আপনি এখন ম্যানুয়ালি কাজ করতে পারবেন।';
    return { reply, action: { type: 'turn_off' }, memory: { lastReply: reply } };
  }

  if (includesAny(text, ['চুপ করো', 'চুপ থাকো', 'মিউট', 'ভয়েস বন্ধ', 'সাউন্ড বন্ধ', 'mute', 'quiet'])) {
    const reply = 'ভয়েস সাউন্ড মিউট করা হয়েছে। আমি এখন শুধু লিখে উত্তর দেব।';
    return { reply, spokenReply: '', action: { type: 'toggle_mute', muted: true }, memory: { lastReply: reply } };
  }

  if (includesAny(text, ['আনমিউট', 'ভয়েস চালু', 'সাউন্ড চালু', 'কথা বলো', 'unmute'])) {
    const reply = 'ভয়েস সাউন্ড আবার চালু করা হয়েছে। বলুন, কীভাবে সাহায্য করতে পারি?';
    return { reply, action: { type: 'toggle_mute', muted: false }, memory: { lastReply: reply } };
  }

  // 3. Handle Pending Confirmation (Phase 2 Human-in-the-Loop!)
  if (prevMemory.pendingConfirmation) {
    const pending = prevMemory.pendingConfirmation;
    if (isAffirmative(text)) {
      const reply = `নিশ্চিত করা হয়েছে — ${pending.title} সম্পন্ন করছি...`;
      return {
        reply,
        action: pending.action,
        confirmedActionId: pending.id,
        memory: { lastReply: reply },
      };
    }
    if (isNegative(text)) {
      const reply = 'ঠিক আছে, কাজটি বাতিল করা হলো। কোনো পরিবর্তন করা হয়নি।';
      return {
        reply,
        cancelledActionId: pending.id,
        memory: { lastReply: reply },
      };
    }
  }

  // 4. Handle Pending Multi-Turn Slot Filling (Phase 2 interactive conversation)
  if (prevMemory.pendingSlot && ctx.role !== 'citizen') {
    const slot = prevMemory.pendingSlot;
    if (isNegative(text)) {
      const reply = 'ঠিক আছে, ধাপটি বাতিল করা হলো। অন্য কোনো অর্ডার থাকলে বলুন।';
      return { reply, memory: { lastReply: reply } };
    }

    if (slot.kind === 'notice_message') {
      if (trimmed.length < 3) {
        const reply = 'নোটিশের বার্তাটি একটু বড় ও স্পষ্ট করে বলুন (কমপক্ষে ৩ অক্ষর)।';
        return { reply, memory: prevMemory };
      }
      if (slot.draftOnly) {
        const title = slot.ward ? `জরুরি নোটিশ (${slot.ward})` : 'জরুরি ঘোষণা';
        const reply = 'নোটিশ ফর্ম খুলে বার্তাটি বসিয়ে দিয়েছি। যাচাই করে পাঠান বাটনে ক্লিক করুন।';
        return {
          reply,
          action: {
            type: 'fill_notice_form',
            tabId: 'notifications',
            targetLabel: 'নোটিফিকেশন',
            noticeTitle: title,
            noticeMessage: trimmed,
            noticeAudience: slot.audience,
            ward: slot.ward,
          },
          memory: { lastReply: reply },
        };
      }
      return buildNoticeConfirmation(trimmed, slot.audience, slot.ward);
    }

    if (slot.kind === 'reject_reason') {
      return buildRejectConfirmation(slot.beneficiary, trimmed);
    }

    if (slot.kind === 'stock_product') {
      const p = findMatchedProduct(ctx.products, text);
      if (p) {
        const inlineQty = extractPositiveNumber(trimmed) ?? slot.qty;
        if (inlineQty) {
          return buildStockConfirmation(p, slot.mode, inlineQty);
        }
        const verbBn = slot.mode === 'add' ? 'যোগ' : slot.mode === 'deduct' ? 'বিয়োগ' : 'নির্ধারণ';
        const reply = `${p.name}-এর বর্তমান মজুদ ${toBnDigits(Number(p.stockQuantity ?? 0))} ${p.unit}। কত ${p.unit} ${verbBn} করবেন?`;
        return {
          reply,
          options: [
            { label: `১০ ${p.unit}`, command: '10' },
            { label: `২৫ ${p.unit}`, command: '25' },
            { label: `৫০ ${p.unit}`, command: '50' },
            { label: `১০০ ${p.unit}`, command: '100' },
          ],
          memory: { lastReply: reply, pendingSlot: { kind: 'stock_qty', product: p, mode: slot.mode } },
        };
      }
    }

    if (slot.kind === 'stock_qty') {
      const qty = extractPositiveNumber(trimmed);
      if (qty) {
        return buildStockConfirmation(slot.product, slot.mode, qty);
      }
      const reply = `সঠিক সংখ্যা বুঝতে পারিনি। অনুগ্রহ করে সংখ্যায় বলুন (যেমন: ৫০)।`;
      return { reply, memory: prevMemory };
    }

    if (slot.kind === 'action_disambiguate') {
      const idx = extractSelectionIndex(text);
      let chosen: Beneficiary | undefined = idx !== null ? slot.candidates[idx] : undefined;
      if (!chosen) {
        const narrowed = matchAndRankBeneficiaries(slot.candidates, trimmed);
        if (narrowed.length === 1) chosen = narrowed[0];
      }
      if (chosen) {
        if (slot.verb === 'approve') {
          return buildApproveConfirmation(chosen);
        }
        if (slot.reason) {
          return buildRejectConfirmation(chosen, slot.reason);
        }
        const reply = `${chosen.name}-এর আবেদন বাতিলের কারণ বলুন অথবা নিচে থেকে বেছে নিন।`;
        return {
          reply,
          options: [
            { label: 'NID তথ্যে অসঙ্গতি', command: 'NID তথ্যে অসঙ্গতি রয়েছে' },
            { label: 'তথ্য অসম্পূর্ণ', command: 'আবেদনের তথ্য অসম্পূর্ণ' },
            { label: 'ভুল মোবাইল নম্বর', command: 'মোবাইল নম্বর সঠিক নয়' },
            { label: 'ডুপ্লিকেট আবেদন', command: 'ডুপ্লিকেট আবেদন পাওয়া গেছে' },
          ],
          memory: { lastReply: reply, pendingSlot: { kind: 'reject_reason', beneficiary: chosen } },
        };
      }
    }

    if (slot.kind === 'report_choice') {
      const fmt: 'xlsx' | 'pdf' = includesAny(text, ['পিডিএফ', 'pdf', 'প্রিন্ট'])
        ? 'pdf'
        : slot.format || 'xlsx';
      const found = REPORT_CATALOG.find((r) => includesAny(text, r.keys));
      if (found) {
        return buildReportConfirmation(found.kind, found.label, fmt, ctx.role, ctx.assignedWard);
      }
    }
  }

  // 5. Follow-up handling: Phase 1 Beneficiary Search Disambiguation
  if (prevMemory.pendingDisambiguation && prevMemory.pendingDisambiguation.length > 0 && ctx.role !== 'citizen') {
    const candidates = prevMemory.pendingDisambiguation;
    const idx = extractSelectionIndex(text);
    let chosen: Beneficiary | undefined = idx !== null ? candidates[idx] : undefined;
    if (!chosen) {
      const narrowed = matchAndRankBeneficiaries(candidates, trimmed);
      if (narrowed.length === 1) chosen = narrowed[0];
    }
    if (chosen) {
      const reply = `${chosen.name} (কার্ড: ${chosen.cardNumber || 'নেই'}, NID: ${chosen.nidNumber}, ওয়ার্ড: ${chosen.ward || 'অনির্ধারিত'}, অবস্থা: ${statusLabelBn(chosen)})—তালিকায় খুলে দেখাচ্ছি।`;
      return {
        reply,
        action: {
          type: 'search_beneficiary',
          tabId: 'beneficiaries',
          targetLabel: 'সকল গ্রাহক ও কার্ড',
          query: chosen.nidNumber,
        },
        memory: { lastReply: reply },
      };
    }
    if (isNegative(text)) {
      const reply = 'ঠিক আছে, বাছাই বাতিল করা হলো।';
      return { reply, memory: { lastReply: reply } };
    }
  }

  // 6. Follow-up handling: Pending Yes/No offer (Phase 1)
  if (prevMemory.pendingOffer) {
    if (isAffirmative(text)) {
      const offer = prevMemory.pendingOffer;
      return {
        reply: offer.confirmText,
        action: offer.action,
        memory: { lastReply: offer.confirmText },
      };
    }
    if (isNegative(text)) {
      const reply = 'ঠিক আছে। আর কোনো তথ্য বা কাজ লাগলে বলুন।';
      return { reply, memory: { lastReply: reply } };
    }
  }

  // 7. Greetings / Thanks / Help
  if (
    includesAny(text, ['আসসালামু আলাইকুম', 'সালাম', 'হ্যালো', 'হাই', 'নমস্কার', 'hello', 'hi', 'hey', 'good morning', 'good evening', 'salam']) &&
    text.length <= 32
  ) {
    const greetingName = ctx.userName ? ` ${ctx.userName}` : '';
    const roleHint =
      ctx.role === 'admin'
        ? 'তথ্য জানা, ট্যাব খোলা, গ্রাহক খোঁজা ছাড়াও কনফার্মেশনসহ নোটিশ পাঠানো, স্টক আপডেট, আবেদন অনুমোদন/বাতিল, ফর্ম পূরণ ও রিপোর্ট ডাউনলোড করতে পারবেন।'
        : ctx.role === 'sub_admin'
          ? `আপনার এলাকার${ctx.assignedWard ? ` (${ctx.assignedWard})` : ''} তথ্য, সার্চ, কনফার্মেশনসহ নোটিশ, আবেদন যাচাই, ফর্ম পূরণ ও রিপোর্ট ডাউনলোডে আমি সাহায্য করতে পারি।`
          : 'আপনার স্মার্ট কার্ড, পরবর্তী বিতরণের তারিখ, পণ্যের মূল্য বা ইতিহাস জানতে আমাকে জিজ্ঞেস করুন।';
    const reply = `ওয়ালাইকুম আসসালাম${greetingName}! আমি ${ctx.brandName} ভয়েস সহায়ক। ${roleHint}`;
    return {
      reply,
      options: getStarterCommandsForRole(ctx.role),
      memory: { lastReply: reply },
    };
  }

  if (includesAny(text, ['ধন্যবাদ', 'থ্যাংকস', 'থ্যাংক ইউ', 'thanks', 'thank you', 'shukriya'])) {
    const reply = 'আপনাকেও অসংখ্য ধন্যবাদ! যেকোনো প্রয়োজনে আবার বলবেন।';
    return { reply, memory: { lastReply: reply } };
  }

  if (
    includesAny(text, [
      'কী করতে পারো',
      'কি করতে পারো',
      'কী কী করতে পারো',
      'কিভাবে ব্যবহার',
      'সাহায্য',
      'হেল্প',
      'help',
      'what can you do',
      'কমান্ড',
    ])
  ) {
    const reply =
      ctx.role === 'citizen'
        ? 'আমি সম্পূর্ণ ফ্রিতে বাংলায় কথা শুনে উত্তর দিতে ও পেজ খুলে দিতে পারি। বলুন: “আমার কার্ড দেখাও”, “পরবর্তী বিতরণ কবে?”, “পণ্যের দাম বলো”, অথবা “নোটিফিকেশন খোলো”।'
        : 'আমি ১০০% ফ্রিতে লাইভ তথ্য ও ক্লিক নেভিগেশনের পাশাপাশি কনফার্মেশনসহ কাজও করতে পারি। যেমন: “নোটিশ পাঠাও আগামীকাল রেশন দেওয়া হবে”, “চালের স্টক ৫০ কেজি যোগ করো”, “রহিমের আবেদন অনুমোদন করো”, “নতুন গ্রাহক ফর্ম পূরণ করো নাম করিম ফোন ০১৭...”, অথবা “বিতরণ রিপোর্ট এক্সেল ডাউনলোড করো”।';
    return {
      reply,
      options: getStarterCommandsForRole(ctx.role),
      memory: { lastReply: reply },
    };
  }

  // ========================================================
  // PHASE 2 SAFETY GUARD: Irreversible hard-delete stays manual
  // ========================================================
  if (
    ctx.role !== 'citizen' &&
    includesAny(text, ['ডিলিট কর', 'মুছে ফেল', 'রিমুভ কর', 'স্থায়ীভাবে বাদ', 'delete user', 'remove user'])
  ) {
    const reply = 'নিরাপত্তার কারণে গ্রাহক বা রেকর্ড স্থায়ীভাবে ডিলিট করার কাজটি শুধু ম্যানুয়ালি করা যাবে। গ্রাহক তালিকা খুলে দেব কি?';
    return {
      reply,
      options: [
        { label: 'গ্রাহক তালিকা খোলো', command: 'হ্যাঁ' },
        { label: 'না', command: 'না' },
      ],
      memory: {
        lastReply: reply,
        pendingOffer: {
          action: { type: 'navigate', tabId: 'beneficiaries', targetLabel: 'সকল গ্রাহক ও কার্ড' },
          confirmText: 'সকল গ্রাহক ও কার্ড পেজ খুলে দিচ্ছি।',
        },
      },
    };
  }

  // ========================================================
  // CITIZEN PORTAL — STRICTLY PERSONAL SCOPE (ZERO ADMIN ACCESS)
  // ========================================================
  if (ctx.role === 'citizen') {
    if (
      includesAny(text, [
        'নোটিশ পাঠা',
        'স্টক যোগ',
        'স্টক কমা',
        'অনুমোদন কর',
        'এপ্রুভ কর',
        'রিজেক্ট কর',
        'লাভ',
        'প্রফিট',
        'ব্যাকআপ',
        'অডিট',
        'ফ্রড',
        'সাব অ্যাডমিন',
        'রিপোর্ট ডাউনলোড',
      ])
    ) {
      const reply = 'দুঃখিত, এই প্রশাসনিক সুবিধা শুধুমাত্র অ্যাডমিন বা অনুমোদিত কর্মকর্তাদের জন্য। আপনি নিজের কার্ড, সময়সূচি, পণ্যের মূল্য বা অভিযোগ বিষয়ে প্রশ্ন করতে পারেন।';
      return { reply, memory: { lastReply: reply } };
    }

    const myCard = ctx.beneficiaries[0] || null;
    const isQuestion = includesAny(text, ['কত', 'কবে', 'কী', 'কি', 'কয়', 'কোন', 'কেমন', 'আছে', 'status', 'when', 'how', 'price']);

    if (includesAny(text, ['কার্ডের অবস্থা', 'আবেদনের অবস্থা', 'অনুমোদন হয়েছে', 'এপ্রুভ হয়েছে', 'আমার স্ট্যাটাস', 'card status'])) {
      if (!myCard) {
        const reply = 'আপনার এখনো কোনো রেশন কার্ড নিবন্ধন পাওয়া যায়নি। হোম পেজ থেকে নিবন্ধন ফরম পূরণ করতে পারবেন—হোম পেজে নিয়ে যাব কি?';
        return {
          reply,
          options: [{ label: 'হ্যাঁ, হোম খোলো', command: 'হ্যাঁ' }, { label: 'না', command: 'না' }],
          memory: {
            lastReply: reply,
            pendingOffer: {
              action: { type: 'navigate', tabId: 'home', targetLabel: 'হোম' },
              confirmText: 'হোম পেজ খুলে দিচ্ছি।',
            },
          },
        };
      }
      const reply = `আপনার কার্ড নম্বর ${myCard.cardNumber || 'প্রস্তুত হচ্ছে'}। বর্তমান অবস্থা: ${statusLabelBn(myCard)}।${myCard.ward ? ` ওয়ার্ড: ${myCard.ward}।` : ''} স্মার্ট কার্ডটি কি খুলে দেখাব?`;
      return {
        reply,
        options: [{ label: 'স্মার্ট কার্ড খোলো', command: 'হ্যাঁ' }, { label: 'থাক', command: 'না' }],
        memory: {
          lastReply: reply,
          pendingOffer: {
            action: { type: 'navigate', tabId: 'card', targetLabel: 'স্মার্ট কার্ড' },
            confirmText: 'আপনার ডিজিটাল স্মার্ট কার্ডটি খুলে দিচ্ছি।',
          },
        },
      };
    }

    if (isQuestion && includesAny(text, ['বিতরণ', 'সময়সূচি', 'শিডিউল', 'তারিখ', 'কবে দিবে', 'কবে পাব', 'schedule', 'next'])) {
      const next = getUpcomingSchedule(ctx.schedules);
      if (!next) {
        const reply = 'বর্তমানে কোনো নতুন বিতরণের সময়সূচি নির্ধারিত নেই। নোটিফিকেশন চালু রাখলে তারিখ ঘোষণার সাথে সাথেই জানতে পারবেন।';
        return { reply, memory: { lastReply: reply } };
      }
      const reply = `পরবর্তী বিতরণ “${next.title}” — তারিখ: ${next.distributionDate} (${next.dayName}), সময়: ${next.timeRange}, স্থান: ${next.location}। মোট প্যাকেজ মূল্য ${formatCurrency(next.totalPrice)}। সময়সূচি পেজ খুলে দেব?`;
      return {
        reply,
        options: [{ label: 'হ্যাঁ, সময়সূচি খোলো', command: 'হ্যাঁ' }, { label: 'না', command: 'না' }],
        memory: {
          lastReply: reply,
          pendingOffer: {
            action: { type: 'navigate', tabId: 'schedule', targetLabel: 'সময়সূচি' },
            confirmText: 'বিতরণের সময়সূচি পেজ খুলে দিচ্ছি।',
          },
        },
      };
    }

    const matchedProd = findMatchedProduct(ctx.products, text);
    if (matchedProd) {
      const reply = `${matchedProd.name}-এর ন্যায্য মূল্য প্রতি ${matchedProd.unit} ${formatCurrency(matchedProd.fairPrice)}${matchedProd.marketPrice ? ` (বাজার মূল্য ${formatCurrency(matchedProd.marketPrice)})` : ''}।`;
      return { reply, memory: { lastReply: reply } };
    }

    if (isQuestion && includesAny(text, ['ইতিহাস', 'কয়বার', 'কতবার', 'রশিদ', 'পণ্য পেয়েছি', 'নিয়েছি', 'history'])) {
      const count = ctx.distributions.length;
      const latest = ctx.distributions[0];
      const reply =
        count === 0
          ? 'আপনার এখনো কোনো পণ্য গ্রহণের ইতিহাস নেই।'
          : `আপনি মোট ${toBnDigits(count)} বার রেশন পণ্য গ্রহণ করেছেন। সর্বশেষ ${latest.distributionDate} তারিখে ${formatCurrency(latest.totalPrice)} মূল্যের পণ্য নিয়েছেন। ইতিহাস পেজ খুলে দেব?`;
      return {
        reply,
        options: count > 0 ? [{ label: 'ইতিহাস খোলো', command: 'হ্যাঁ' }] : undefined,
        memory: {
          lastReply: reply,
          pendingOffer:
            count > 0
              ? {
                  action: { type: 'navigate', tabId: 'history', targetLabel: 'গ্রহণের ইতিহাস' },
                  confirmText: 'আপনার পণ্য গ্রহণের ইতিহাস খুলে দিচ্ছি।',
                }
              : undefined,
        },
      };
    }

    if (isQuestion && includesAny(text, ['নোটিফিকেশন', 'নোটিশ', 'বার্তা', 'মেসেজ', 'notification'])) {
      const reply =
        ctx.unreadNotifications > 0
          ? `আপনার ${toBnDigits(ctx.unreadNotifications)}টি অপঠিত নোটিফিকেশন রয়েছে। খুলে দেব কি?`
          : 'আপনার কোনো নতুন অপঠিত নোটিফিকেশন নেই। সব নোটিশ দেখতে চান?';
      return {
        reply,
        options: [{ label: 'নোটিফিকেশন খোলো', command: 'হ্যাঁ' }],
        memory: {
          lastReply: reply,
          pendingOffer: {
            action: { type: 'navigate', tabId: 'notifications', targetLabel: 'নোটিফিকেশন' },
            confirmText: 'নোটিফিকেশন পেজ খুলে দিচ্ছি।',
          },
        },
      };
    }

    const citizenNavMap: Array<{ tabId: string; label: string; keys: string[] }> = [
      { tabId: 'card', label: 'স্মার্ট কার্ড', keys: ['স্মার্ট কার্ড', 'আইডি কার্ড', 'কিউআর', 'qr', 'কার্ড', 'card'] },
      { tabId: 'schedule', label: 'সময়সূচি', keys: ['সময়সূচি', 'শিডিউল', 'তারিখ', 'বিতরণ', 'schedule'] },
      { tabId: 'products', label: 'পণ্য ও মূল্য', keys: ['পণ্য', 'দাম', 'মূল্য', 'তালিকা', 'product', 'price'] },
      { tabId: 'history', label: 'গ্রহণের ইতিহাস', keys: ['ইতিহাস', 'রশিদ', 'রিসিট', 'history', 'receipt'] },
      { tabId: 'notifications', label: 'নোটিফিকেশন', keys: ['নোটিফিকেশন', 'নোটিশ', 'বার্তা', 'notification', 'notice'] },
      { tabId: 'support', label: 'অভিযোগ ও সাপোর্ট', keys: ['অভিযোগ', 'সাপোর্ট', 'সহায়তা', 'সমস্যা', 'টিকেট', 'support', 'complaint'] },
      { tabId: 'profile', label: 'প্রোফাইল', keys: ['প্রোফাইল', 'আমার তথ্য', 'ব্যক্তিগত তথ্য', 'নিজের তথ্য', 'নমিনি', 'পাসওয়ার্ড', 'profile'] },
      { tabId: 'home', label: 'হোম ড্যাশবোর্ড', keys: ['হোম', 'ড্যাশবোর্ড', 'শুরু', 'home', 'dashboard'] },
    ];
    if (!isClearlyOffTopicQuery(text)) {
      for (const item of citizenNavMap) {
        if (includesAny(text, item.keys)) {
          const reply = `ঠিক আছে, “${item.label}” অপশনে গিয়ে ক্লিক করছি।`;
          return {
            reply,
            action: { type: 'navigate', tabId: item.tabId, targetLabel: item.label },
            memory: { lastReply: reply },
          };
        }
      }
    }

    const outOfScope = buildOutOfScopeReply('citizen', ctx.brandName);
    return {
      reply: outOfScope.reply,
      spokenReply: outOfScope.spokenReply,
      options: getStarterCommandsForRole('citizen'),
      memory: { lastReply: outOfScope.reply },
    };
  }

  // ========================================================
  // PHASE 2 STAFF DIRECT ACTIONS (ALWAYS CONFIRMATION-GATED!)
  // ========================================================

  // P2-A. Send Notice / Broadcast (or Fill Notice Form Draft)
  const isNoticeDraft = includesAny(text, [
    'নোটিশ ফর্ম',
    'নোটিশ ফর্মে',
    'নোটিশ লেখ',
    'নোটিশ লিখ',
    'ড্রাফট কর',
    'draft notice',
    'fill notice',
  ]);
  const isSendNotice =
    isNoticeDraft ||
    includesAny(text, [
      'নোটিশ পাঠা',
      'নোটিফিকেশন পাঠা',
      'বার্তা পাঠা',
      'ঘোষণা পাঠা',
      'ঘোষণা দাও',
      'মেসেজ পাঠা',
      'সবাইকে জানাও',
      'send notice',
      'send notification',
      'broadcast',
    ]);

  if (isSendNotice) {
    if (!caps.canSendNotice) {
      const reply = 'দুঃখিত, আপনার অ্যাকাউন্টে নোটিফিকেশন পাঠানোর অনুমতি দেওয়া নেই।';
      return { reply, memory: { lastReply: reply } };
    }
    const wardMatch = normalizeDigits(trimmed).match(/(?:ওয়ার্ড|ওয়ার্ড|ward)\s*[-:]?\s*([^\s,।]+?)(?:[\s-]*(?:এ|তে|এর))?(?:\s|$)/i);
    const explicitWard = wardMatch?.[1]?.trim();
    const audience: 'all' | 'ward' =
      ctx.role === 'sub_admin' && ctx.assignedWard
        ? 'ward'
        : explicitWard
          ? 'ward'
          : 'all';
    const targetWard =
      ctx.role === 'sub_admin' && ctx.assignedWard ? ctx.assignedWard : explicitWard;

    const extractedMsg = trimmed
      .replace(
        /^(?:সবাইকে|সকল\s*গ্রাহককে|এলাকায়|এলাকায়|ওয়ার্ড\s*[^\s]+\s*(?:এ|তে)?|ওয়ার্ড\s*[^\s]+\s*(?:এ|তে)?)?\s*(?:একটি\s*)?(?:নোটিশ|নোটিফিকেশন|বার্তা|ঘোষণা|মেসেজ|notice|notification)\s*(?:ফর্মে|ফর্ম\s*পূরণ\s*করো|পাঠাও|পাঠান|পাঠিয়ে\s*দাও|পাঠিয়ে\s*দাও|দাও|দিন|লেখো|লিখো|লিখুন|ড্রাফট\s*করো)?\s*(?:যে|:|—|-)?\s*/i,
        ''
      )
      .replace(/^(?:send\s+(?:notice|notification)|broadcast|সবাইকে\s*জানাও)\s*(?:যে|:)?\s*/i, '')
      .trim();

    if (extractedMsg.length >= 4) {
      if (isNoticeDraft) {
        const title = targetWard ? `জরুরি নোটিশ (${targetWard})` : 'জরুরি ঘোষণা';
        const reply = 'নোটিশ ফর্ম খুলে বার্তাটি বসিয়ে দিয়েছি। যাচাই করে পাঠাতে পারবেন।';
        return {
          reply,
          action: {
            type: 'fill_notice_form',
            tabId: 'notifications',
            targetLabel: 'নোটিফিকেশন',
            noticeTitle: title,
            noticeMessage: extractedMsg,
            noticeAudience: audience,
            ward: targetWard,
          },
          memory: { lastReply: reply },
        };
      }
      return buildNoticeConfirmation(extractedMsg, audience, targetWard);
    }

    const scopeLabel = audience === 'ward' && targetWard ? `“${targetWard}” এলাকায়` : 'সকল গ্রাহকের কাছে';
    const reply = `${scopeLabel} কী বার্তা পাঠাতে চান? এখন বলুন বা নিচে টাইপ করুন।`;
    return {
      reply,
      options: [
        { label: 'আগামীকাল সকাল ৯টায় বিতরণ', command: 'আগামীকাল সকাল ৯টা থেকে ন্যায্য মূল্যে পণ্য বিতরণ শুরু হবে। স্মার্ট কার্ড সাথে নিয়ে আসবেন।' },
        { label: 'আজ বিতরণ বন্ধ থাকবে', command: 'অনিবার্য কারণে আজকের পণ্য বিতরণ স্থগিত করা হয়েছে। পরবর্তী তারিখ শীঘ্রই জানানো হবে।' },
        { label: 'বাতিল করুন', command: 'না' },
      ],
      memory: {
        lastReply: reply,
        pendingSlot: { kind: 'notice_message', audience, ward: targetWard, draftOnly: isNoticeDraft },
      },
    };
  }

  // P2-B. Stock Update (Add / Deduct / Set) — Admin ONLY
  const isStockAdd = includesAny(text, ['স্টক যোগ', 'স্টক বাড়া', 'স্টক বাড়া', 'স্টক এন্ট্রি', 'স্টক জমা', 'add stock', 'stock in', 'যোগ কর', 'যুক্ত কর', 'বাড়াও', 'বাড়াও']);
  const isStockDeduct = includesAny(text, ['স্টক কমা', 'স্টক বাদ', 'স্টক বিয়োগ', 'স্টক বিয়োগ', 'deduct stock', 'reduce stock', 'কমাও', 'কমান', 'বিয়োগ কর']);
  const isStockSet = includesAny(text, ['স্টক সেট', 'স্টক আপডেট', 'স্টক পরিবর্তন', 'set stock', 'update stock']);
  const mentionsStockOrProduct = includesAny(text, ['স্টক', 'মজুদ', 'কেজি', 'লিটার', 'প্যাকেট', 'stock']) || Boolean(findMatchedProduct(ctx.products, text));

  if ((isStockAdd || isStockDeduct || isStockSet) && mentionsStockOrProduct) {
    if (ctx.role !== 'admin' || !caps.canUpdateStock) {
      const reply = 'দুঃখিত, পণ্যের স্টক সরাসরি আপডেট করার ক্ষমতা শুধুমাত্র অ্যাডমিনের জন্য সংরক্ষিত।';
      return { reply, memory: { lastReply: reply } };
    }
    if (ctx.products.length === 0) {
      const reply = 'বর্তমানে কোনো পণ্য তালিকাভুক্ত নেই। আগে “পণ্য তালিকা ও মূল্য” পেজ থেকে পণ্য যুক্ত করুন।';
      return { reply, memory: { lastReply: reply } };
    }
    const mode: 'add' | 'deduct' | 'set' = isStockDeduct
      ? 'deduct'
      : isStockSet && !isStockAdd
        ? 'set'
        : 'add';
    const prod = findMatchedProduct(ctx.products, text);
    const qty = extractPositiveNumber(trimmed);

    if (prod && qty) {
      return buildStockConfirmation(prod, mode, qty);
    }
    if (prod && !qty) {
      const verbBn = mode === 'add' ? 'যোগ' : mode === 'deduct' ? 'বিয়োগ' : 'নির্ধারণ';
      const reply = `${prod.name}-এর বর্তমান মজুদ ${toBnDigits(Number(prod.stockQuantity ?? 0))} ${prod.unit}। কত ${prod.unit} ${verbBn} করবেন?`;
      return {
        reply,
        options: [
          { label: `১০ ${prod.unit}`, command: '10' },
          { label: `২৫ ${prod.unit}`, command: '25' },
          { label: `৫০ ${prod.unit}`, command: '50' },
          { label: `১০০ ${prod.unit}`, command: '100' },
        ],
        memory: { lastReply: reply, pendingSlot: { kind: 'stock_qty', product: prod, mode } },
      };
    }

    const modeTitle = mode === 'add' ? 'যোগ' : mode === 'deduct' ? 'বিয়োগ' : 'আপডেট';
    const reply = `কোন পণ্যের স্টক ${modeTitle} করবেন? নাম বলুন অথবা নিচে চাপুন।`;
    return {
      reply,
      options: ctx.products.slice(0, 6).map((p) => ({
        label: `${p.name} (${toBnDigits(Number(p.stockQuantity ?? 0))} ${p.unit})`,
        command: qty ? `${p.name} ${qty}` : p.name,
      })),
      memory: { lastReply: reply, pendingSlot: { kind: 'stock_product', mode, qty: qty ?? undefined } },
    };
  }

  // P2-C. Approve / Reject Application (with disambiguation + rejection reason slot!)
  const isApproveCmd =
    includesAny(text, ['অনুমোদন কর', 'অনুমোদন দাও', 'অনুমোদন দিন', 'এপ্রুভ কর', 'এপ্রুভ দাও', 'approve']) &&
    !includesAny(text, ['অনুমোদিত গ্রাহক', 'কতজন অনুমোদিত']);
  const isRejectCmd =
    includesAny(text, ['বাতিল কর', 'রিজেক্ট কর', 'প্রত্যাখ্যান কর', 'reject']) &&
    !includesAny(text, ['শিডিউল', 'সময়সূচি', 'বাতিল আবেদন দেখাও', 'বাতিল গ্রাহক', 'কাজটি বাতিল']);

  if (isApproveCmd || isRejectCmd) {
    const verb: 'approve' | 'reject' = isApproveCmd ? 'approve' : 'reject';
    if (verb === 'approve' && !caps.canApprove) {
      const reply = ctx.adminOnlyFinalApproval
        ? 'বর্তমানে “শুধুমাত্র অ্যাডমিন চূড়ান্ত অনুমোদন” নীতি চালু আছে, তাই সাব-অ্যাডমিন অনুমোদন দিতে পারবেন না।'
        : 'দুঃখিত, আপনার অ্যাকাউন্টে আবেদন অনুমোদনের অনুমতি নেই।';
      return { reply, memory: { lastReply: reply } };
    }
    if (verb === 'reject' && !caps.canReject) {
      const reply = 'দুঃখিত, আপনার অ্যাকাউন্টে আবেদন বাতিলের অনুমতি নেই।';
      return { reply, memory: { lastReply: reply } };
    }

    // Extract optional reason for rejection ("কারণ ...")
    let inlineReason: string | undefined;
    let targetPhrase = trimmed;
    if (verb === 'reject') {
      const rMatch = trimmed.match(/(?:কারণ|কারন|reason)\s*(?:হলো|:|-)?\s*(.+)$/i);
      if (rMatch && rMatch[1]) {
        inlineReason = rMatch[1].trim();
        targetPhrase = trimmed.slice(0, rMatch.index).trim();
      }
    }

    const searchKey = extractSearchTerm(targetPhrase);
    const pendingPool = ctx.beneficiaries.filter((b) => b.status === 'pending');

    if (searchKey.length < 2) {
      if (pendingPool.length === 0) {
        const reply = 'বর্তমানে কোনো পেন্ডিং আবেদন নেই। নির্দিষ্ট কারও নাম বা NID বলুন।';
        return { reply, memory: { lastReply: reply } };
      }
      const top = pendingPool.slice(0, 5);
      const actionBn = verb === 'approve' ? 'অনুমোদন' : 'বাতিল';
      const reply = `কোন পেন্ডিং আবেদনটি ${actionBn} করবেন? নম্বর বলুন বা নিচে চাপুন।`;
      return {
        reply,
        options: top.map((b, i) => ({
          label: `${toBnDigits(i + 1)}. ${b.name} (${b.nidNumber.slice(-4)})`,
          command: `${i + 1} নম্বর`,
        })),
        memory: {
          lastReply: reply,
          pendingSlot: { kind: 'action_disambiguate', verb, candidates: top, reason: inlineReason },
        },
      };
    }

    // Prefer pending matches first, then fall back to all matching beneficiaries
    const pendingMatches = matchAndRankBeneficiaries(pendingPool, searchKey);
    const matches =
      pendingMatches.length > 0
        ? pendingMatches
        : matchAndRankBeneficiaries(ctx.beneficiaries, searchKey);

    if (matches.length === 0) {
      const reply = `“${searchKey}” নামে কোনো আবেদনকারী পাওয়া যায়নি। সঠিক নাম, NID বা ফোন নম্বর বলুন।`;
      return { reply, memory: { lastReply: reply } };
    }

    if (matches.length === 1) {
      const target = matches[0];
      if (verb === 'approve') {
        if (target.status === 'approved' && !target.correctionRequested) {
          const reply = `${target.name} ইতিমধ্যেই অনুমোদিত গ্রাহক (কার্ড: ${target.cardNumber || '—'})।`;
          return { reply, memory: { lastReply: reply } };
        }
        return buildApproveConfirmation(target);
      }
      if (inlineReason) {
        return buildRejectConfirmation(target, inlineReason);
      }
      const reply = `${target.name}-এর আবেদন বাতিলের কারণ কী? বলুন বা নিচে থেকে বেছে নিন।`;
      return {
        reply,
        options: [
          { label: 'NID তথ্যে অসঙ্গতি', command: 'NID তথ্যে অসঙ্গতি রয়েছে' },
          { label: 'তথ্য অসম্পূর্ণ', command: 'আবেদনের তথ্য অসম্পূর্ণ' },
          { label: 'ভুল মোবাইল নম্বর', command: 'মোবাইল নম্বর সঠিক নয়' },
          { label: 'ডুপ্লিকেট আবেদন', command: 'ডুপ্লিকেট আবেদন পাওয়া গেছে' },
        ],
        memory: { lastReply: reply, pendingSlot: { kind: 'reject_reason', beneficiary: target } },
      };
    }

    const top = matches.slice(0, 6);
    const actionBn = verb === 'approve' ? 'অনুমোদন' : 'বাতিল';
    const preview = top.map((b, i) => `${toBnDigits(i + 1)}. ${b.name}${b.ward ? ` (${b.ward})` : ''}`).join(', ');
    const reply = `“${searchKey}” দিয়ে ${toBnDigits(top.length)} জন মিলেছে: ${preview}। কোনটিকে ${actionBn} করবেন? নম্বর বলুন।`;
    return {
      reply,
      options: top.map((b, i) => ({
        label: `${toBnDigits(i + 1)}. ${b.name} (${statusLabelBn(b)})`,
        command: `${i + 1} নম্বর`,
      })),
      memory: {
        lastReply: reply,
        pendingSlot: { kind: 'action_disambiguate', verb, candidates: top, reason: inlineReason },
      },
    };
  }

  // P2-D. Voice Form Auto-Fill (Add New Beneficiary Form — safe prefill, staff clicks Save!)
  if (
    includesAny(text, [
      'ফর্ম পূরণ',
      'ফরম পূরণ',
      'নতুন গ্রাহক যোগ',
      'নতুন গ্রাহক নিবন্ধন',
      'নতুন গ্রাহক ফর্ম',
      'নতুন গ্রাহক ফরম',
      'গ্রাহক যুক্ত কর',
      'add beneficiary',
      'fill form',
      'new user form',
    ])
  ) {
    if (!caps.canFillForms) {
      const reply = 'দুঃখিত, ফর্ম পূরণের অনুমতি নেই।';
      return { reply, memory: { lastReply: reply } };
    }
    const fields = parseBeneficiaryDraftFields(trimmed);
    const filledKeys: string[] = [];
    if (fields.name) filledKeys.push(`নাম: ${fields.name}`);
    if (fields.fatherName) filledKeys.push(`পিতা: ${fields.fatherName}`);
    if (fields.motherName) filledKeys.push(`মাতা: ${fields.motherName}`);
    if (fields.nidNumber) filledKeys.push(`NID: ${fields.nidNumber}`);
    if (fields.phone) filledKeys.push(`ফোন: ${fields.phone}`);
    if (fields.ward) filledKeys.push(`ওয়ার্ড: ${fields.ward}`);
    if (fields.center) filledKeys.push(`কেন্দ্র: ${fields.center}`);

    const reply =
      filledKeys.length > 0
        ? `নতুন গ্রাহক ফর্ম খুলে ${filledKeys.join(', ')} পূরণ করে দিয়েছি। অনুগ্রহ করে তথ্য যাচাই করে “গ্রাহক সংরক্ষণ করুন” বাটনে ক্লিক করুন।`
        : 'নতুন গ্রাহক নিবন্ধন ফর্মটি খুলে দিয়েছি। চাইলে এভাবেও বলতে পারেন: “ফর্ম পূরণ করো নাম করিম উদ্দিন পিতা আব্দুর রহিম NID ১২৩৪৫৬৭৮৯০ ফোন ০১৭১২৩৪৫৬৭৮ ওয়ার্ড ৩”।';

    return {
      reply,
      action: {
        type: 'fill_beneficiary_form',
        tabId: 'beneficiaries',
        targetLabel: 'নতুন গ্রাহক ফর্ম',
        draftFields: fields,
      },
      memory: { lastReply: reply },
    };
  }

  // P2-E. Report Download (Excel .xlsx / PDF) — 100% Free Local Export
  if (
    includesAny(text, [
      'ডাউনলোড',
      'এক্সপোর্ট কর',
      'এক্সেল নামা',
      'পিডিএফ নামা',
      'এক্সেল ডাউনলোড',
      'পিডিএফ ডাউনলোড',
      'download report',
      'export report',
      'export excel',
      'export pdf',
      'excel download',
      'pdf download',
    ]) ||
    (includesAny(text, ['রিপোর্ট', 'তালিকা']) && includesAny(text, ['এক্সেল', 'পিডিএফ', 'excel', 'xlsx', 'pdf']))
  ) {
    if (!caps.canExportReports) {
      const reply = 'দুঃখিত, আপনার অ্যাকাউন্টে রিপোর্ট ডাউনলোডের অনুমতি দেওয়া নেই।';
      return { reply, memory: { lastReply: reply } };
    }
    const format: 'xlsx' | 'pdf' = includesAny(text, ['পিডিএফ', 'pdf', 'প্রিন্ট']) ? 'pdf' : 'xlsx';
    const explicitFormat = includesAny(text, ['পিডিএফ', 'pdf', 'এক্সেল', 'excel', 'xlsx']);
    const matchedReport = REPORT_CATALOG.find((r) => includesAny(text, r.keys));

    if (matchedReport) {
      return buildReportConfirmation(matchedReport.kind, matchedReport.label, format, ctx.role, ctx.assignedWard);
    }

    const reply = 'কোন রিপোর্টটি ডাউনলোড করতে চান? বলুন অথবা নিচে থেকে বেছে নিন (সম্পূর্ণ ফ্রি Excel ও PDF)।';
    return {
      reply,
      options: [
        { label: 'সকল গ্রাহক (Excel)', command: 'গ্রাহক তালিকা এক্সেল ডাউনলোড করো' },
        { label: 'বিতরণ রিপোর্ট (Excel)', command: 'বিতরণ রিপোর্ট এক্সেল ডাউনলোড করো' },
        { label: 'চলতি মাসের বিতরণ (PDF)', command: 'মাসিক বিতরণ রিপোর্ট পিডিএফ ডাউনলোড করো' },
        { label: 'পণ্য ও স্টক (Excel)', command: 'স্টক রিপোর্ট এক্সেল ডাউনলোড করো' },
        { label: 'পেন্ডিং আবেদন (PDF)', command: 'পেন্ডিং রিপোর্ট পিডিএফ ডাউনলোড করো' },
      ],
      memory: {
        lastReply: reply,
        pendingSlot: { kind: 'report_choice', format: explicitFormat ? format : undefined },
      },
    };
  }

  // ========================================================
  // PHASE 1: LIVE DATA Q&A + NAVIGATION + SEARCH (UNCHANGED)
  // ========================================================

  if (
    includesAny(text, ['ফিল্টার রিসেট', 'সার্চ মুছো', 'সার্চ ক্লিয়ার', 'রিসেট করো', 'সব গ্রাহক দেখাও', 'clear search', 'reset filter'])
  ) {
    const reply = 'সার্চ ও ফিল্টার রিসেট করে সকল গ্রাহকের তালিকা দেখাচ্ছি।';
    return {
      reply,
      action: { type: 'reset_filters', tabId: 'beneficiaries', targetLabel: 'সকল গ্রাহক ও কার্ড' },
      memory: { lastReply: reply },
    };
  }

  if (
    ctx.role !== 'admin' &&
    includesAny(text, ['লাভ', 'প্রফিট', 'আয় ব্যয়', 'আয় ব্যয়', 'খরচ', 'ইনভেস্ট', 'ব্যাকআপ', 'অডিট লগ', 'ফ্রড', 'সাব অ্যাডমিন তালিকা', 'profit', 'revenue', 'expense', 'backup'])
  ) {
    const reply = 'দুঃখিত, এই প্রশাসনিক তথ্য শুধুমাত্র অ্যাডমিন প্যানেলের জন্য সংরক্ষিত। আপনার অনুমোদিত তথ্য জানতে অন্য প্রশ্ন করুন।';
    return { reply, memory: { lastReply: reply } };
  }

  const totalUsers = ctx.beneficiaries.length;
  const approvedUsers = ctx.beneficiaries.filter((b) => b.status === 'approved' && !b.isSuspended).length;
  const pendingUsers = ctx.beneficiaries.filter((b) => b.status === 'pending').length;
  const rejectedUsers = ctx.beneficiaries.filter((b) => b.status === 'rejected').length;
  const suspendedUsers = ctx.beneficiaries.filter((b) => b.isSuspended === true).length;
  const correctionUsers = ctx.beneficiaries.filter((b) => b.correctionRequested === true).length;
  const todayIso = getTodayIso();
  const monthPrefix = getCurrentMonthPrefix();
  const todayDists = ctx.distributions.filter((d) => d.distributionDate === todayIso);
  const monthDists = ctx.distributions.filter((d) => d.distributionDate.startsWith(monthPrefix));
  const lowStockProducts = ctx.products.filter((p) => {
    const qty = Number(p.stockQuantity ?? 0);
    const min = Number(p.minStockAlert ?? 10);
    return p.isActive && qty <= min;
  });
  const openTickets = ctx.supportTickets.filter(
    (t) => !['resolved', 'rejected', 'closed'].includes(t.status)
  ).length;

  const isQuestion = includesAny(text, [
    'কত',
    'কয়টি',
    'কয়টি',
    'কয়জন',
    'কয়জন',
    'কবে',
    'কোন',
    'কী অবস্থা',
    'কি অবস্থা',
    'আছে কি',
    'বাকি আছে',
    'মোট',
    'সারসংক্ষেপ',
    'হিসাব বলো',
    'বলো',
    'বলুন',
    'জানাও',
    'how many',
    'count',
    'summary',
    'status',
    'koto',
    'koyjon',
    'kobe',
  ]);

  const isOpenCommand = includesAny(text, [
    'খোলো',
    'খুলুন',
    'খুলে দাও',
    'যাও',
    'যান',
    'নিয়ে যাও',
    'চলো',
    'চালু কর',
    'ওপেন',
    'open',
    'go to',
    'kholo',
    'jao',
    'chalu',
  ]);

  const matchedProduct = findMatchedProduct(ctx.products, text);
  if (matchedProduct && (isQuestion || includesAny(text, ['স্টক', 'দাম', 'মূল্য', 'মজুদ', 'কেজি', 'লিটার', 'stock', 'price']))) {
    const qty = Number(matchedProduct.stockQuantity ?? 0);
    const min = Number(matchedProduct.minStockAlert ?? 0);
    const warn = min > 0 && qty <= min ? ' সতর্কতা: এই পণ্যের স্টক কম!' : '';
    const reply = `${matchedProduct.name}: বর্তমান মজুদ ${toBnDigits(qty)} ${matchedProduct.unit}, ন্যায্য মূল্য ${formatCurrency(matchedProduct.fairPrice)}/${matchedProduct.unit}।${warn} স্টক ম্যানেজমেন্ট খুলে দেব কি?`;
    return {
      reply,
      options: [
        { label: 'স্টক ম্যানেজমেন্ট খোলো', command: 'হ্যাঁ' },
        ...(ctx.role === 'admin'
          ? [{ label: `+৫০ ${matchedProduct.unit} যোগ করুন`, command: `${matchedProduct.name} ৫০ যোগ করো` }]
          : []),
      ],
      memory: {
        lastReply: reply,
        pendingOffer: {
          action: { type: 'open_subview', tabId: 'products', subView: 'stock', targetLabel: 'পণ্য ও স্টক' },
          confirmText: 'পণ্য ও স্টক ম্যানেজমেন্ট খুলে দিচ্ছি।',
        },
      },
    };
  }

  if (includesAny(text, ['স্টক কম', 'কম স্টক', 'ফুরিয়ে', 'শেষ হয়ে', 'low stock', 'kom stock'])) {
    if (lowStockProducts.length === 0) {
      const reply = 'দারুণ খবর! বর্তমানে কোনো সক্রিয় পণ্যের স্টক বিপদসীমার নিচে নেই।';
      return { reply, memory: { lastReply: reply } };
    }
    const listText = lowStockProducts
      .slice(0, 5)
      .map((p) => `${p.name} (${toBnDigits(Number(p.stockQuantity ?? 0))} ${p.unit})`)
      .join(', ');
    const reply = `মোট ${toBnDigits(lowStockProducts.length)}টি পণ্যের স্টক কম রয়েছে: ${listText}। স্টক পেজটি খুলে দেব কি?`;
    return {
      reply,
      options: [
        { label: 'হ্যাঁ, স্টক খোলো', command: 'হ্যাঁ' },
        { label: 'কম স্টক Excel ডাউনলোড', command: 'কম স্টক রিপোর্ট এক্সেল ডাউনলোড করো' },
      ],
      memory: {
        lastReply: reply,
        pendingOffer: {
          action: { type: 'open_subview', tabId: 'products', subView: 'stock', targetLabel: 'পণ্য ও স্টক' },
          confirmText: 'স্টক ম্যানেজমেন্ট পেজ খুলে দিচ্ছি।',
        },
      },
    };
  }

  if (
    ctx.role === 'admin' &&
    isQuestion &&
    includesAny(text, ['লাভ', 'প্রফিট', 'আয়', 'আয়', 'ব্যয়', 'ব্যয়', 'খরচ', 'ইনভেস্ট', 'টাকা', 'profit', 'revenue', 'expense'])
  ) {
    const rev = formatCurrency(ctx.totalRevenue ?? 0);
    const exp = formatCurrency(ctx.totalExpenses ?? 0);
    const net = formatCurrency(ctx.netProfit ?? 0);
    const reply = `আর্থিক সারসংক্ষেপ — মোট বিক্রয় আয়: ${rev}, মোট খরচ: ${exp}, নিট লাভ/ব্যালেন্স: ${net}। বিস্তারিত হিসাব পেজ খুলে দেব কি?`;
    return {
      reply,
      options: [{ label: 'হিসাব পেজ খোলো', command: 'হ্যাঁ' }, { label: 'না', command: 'না' }],
      memory: {
        lastReply: reply,
        pendingOffer: {
          action: { type: 'navigate', tabId: 'financials', targetLabel: 'ইনভেস্ট ও প্রফিট হিসাব' },
          confirmText: 'ইনভেস্ট ও প্রফিট হিসাব পেজ খুলে দিচ্ছি।',
        },
      },
    };
  }

  if (
    includesAny(text, ['সারসংক্ষেপ', 'আজকের বিতরণ', 'মাসিক বিতরণ', 'কতজন পেয়েছে', 'রিপোর্ট বলো', 'overview summary', 'ajker bitoron', 'today distribution']) ||
    (isQuestion && includesAny(text, ['বিতরণ', 'রেশন পেয়েছে', 'distribution']) && !includesAny(text, ['কবে', 'তারিখ', 'পরবর্তী', 'সময়সূচি', 'শিডিউল']))
  ) {
    const scopeNote = ctx.role === 'sub_admin' && ctx.assignedWard ? ` (${ctx.assignedWard})` : '';
    const todaySum = todayDists.reduce((s, d) => s + (Number(d.totalPrice) || 0), 0);
    const reply = `লাইভ সারসংক্ষেপ${scopeNote}: মোট গ্রাহক ${toBnDigits(totalUsers)} জন (অনুমোদিত ${toBnDigits(approvedUsers)}, পেন্ডিং ${toBnDigits(pendingUsers)})। আজ বিতরণ হয়েছে ${toBnDigits(todayDists.length)} জনকে (${formatCurrency(todaySum)}), চলতি মাসে ${toBnDigits(monthDists.length)} জনকে এবং সর্বমোট ${toBnDigits(ctx.distributions.length)}টি বিতরণ সম্পন্ন হয়েছে।`;
    return { reply, memory: { lastReply: reply } };
  }

  if (isQuestion && !isOpenCommand && includesAny(text, ['পেন্ডিং', 'অপেক্ষমাণ', 'নিবন্ধন অনুরোধ', 'নতুন আবেদন', 'pending'])) {
    const reply =
      pendingUsers === 0
        ? 'বর্তমানে কোনো পেন্ডিং নিবন্ধন আবেদন নেই।'
        : `বর্তমানে ${toBnDigits(pendingUsers)}টি পেন্ডিং নিবন্ধন আবেদন অপেক্ষমাণ আছে। নিবন্ধন অনুরোধ পেজটি কি খুলে দেব?`;
    return {
      reply,
      options: pendingUsers > 0 ? [{ label: 'হ্যাঁ, পেন্ডিং দেখাও', command: 'হ্যাঁ' }, { label: 'পেন্ডিং অনুমোদন করো', command: 'আবেদন অনুমোদন করো' }] : undefined,
      memory: {
        lastReply: reply,
        pendingOffer:
          pendingUsers > 0
            ? {
                action: { type: 'filter_status', tabId: 'requests', statusFilter: 'pending', targetLabel: 'নিবন্ধন অনুরোধ' },
                confirmText: 'নিবন্ধন অনুরোধ পেজে গিয়ে ক্লিক করছি।',
              }
            : undefined,
      },
    };
  }

  if (isQuestion && !isOpenCommand && includesAny(text, ['মোট গ্রাহক', 'কতজন গ্রাহক', 'কত গ্রাহক', 'অনুমোদিত গ্রাহক', 'বাতিল গ্রাহক', 'স্থগিত গ্রাহক', 'সাসপেন্ড', 'total user', 'approved user'])) {
    const reply = `মোট গ্রাহক ${toBnDigits(totalUsers)} জন — অনুমোদিত ${toBnDigits(approvedUsers)} জন, পেন্ডিং ${toBnDigits(pendingUsers)} জন, বাতিল ${toBnDigits(rejectedUsers)} জন, স্থগিত ${toBnDigits(suspendedUsers)} জন এবং সংশোধন অনুরোধ ${toBnDigits(correctionUsers)}টি।`;
    return { reply, memory: { lastReply: reply } };
  }

  if (isQuestion && !isOpenCommand && includesAny(text, ['সময়সূচি', 'শিডিউল', 'পরবর্তী বিতরণ', 'কবে', 'schedule', 'next distribution', 'kobe'])) {
    const next = getUpcomingSchedule(ctx.schedules);
    const cancelledCount = ctx.schedules.filter((s) => s.status === 'cancelled').length;
    if (!next) {
      const reply = `কোনো সক্রিয় সময়সূচি পাওয়া যায়নি${cancelledCount > 0 ? ` (বাতিলকৃত ${toBnDigits(cancelledCount)}টি)` : ''}। সময়সূচি পেজ খুলে দেব?`;
      return {
        reply,
        options: [{ label: 'সময়সূচি খোলো', command: 'হ্যাঁ' }],
        memory: {
          lastReply: reply,
          pendingOffer: {
            action: { type: 'navigate', tabId: 'schedules', targetLabel: 'সময়সূচি' },
            confirmText: 'সময়সূচি পেজ খুলে দিচ্ছি।',
          },
        },
      };
    }
    const lockNote = next.isLocked ? 'বর্তমানে লক করা' : 'স্ক্যানের জন্য আনলক করা';
    const reply = `পরবর্তী বিতরণ “${next.title}” — তারিখ ${next.distributionDate} (${next.dayName}), সময় ${next.timeRange}, স্থান ${next.location}, প্যাকেজ ${formatCurrency(next.totalPrice)} (${lockNote})।`;
    return { reply, memory: { lastReply: reply } };
  }

  if (isQuestion && !isOpenCommand && includesAny(text, ['অভিযোগ', 'টিকেট', 'সাপোর্ট', 'complaint', 'ticket'])) {
    const targetTab = ctx.role === 'admin' ? 'reports' : 'support';
    const reply = `বর্তমানে ${toBnDigits(openTickets)}টি চলমান/অনিষ্পন্ন অভিযোগ রয়েছে। পেজটি খুলে দেখাব কি?`;
    return {
      reply,
      options: [{ label: 'হ্যাঁ, দেখাও', command: 'হ্যাঁ' }, { label: 'না', command: 'না' }],
      memory: {
        lastReply: reply,
        pendingOffer: {
          action: { type: 'navigate', tabId: targetTab, targetLabel: ctx.role === 'admin' ? 'রিপোর্ট ও অভিযোগ' : 'সহায়তা ও সাপোর্ট' },
          confirmText: 'অভিযোগ ও সহায়তা পেজ খুলে দিচ্ছি।',
        },
      },
    };
  }

  if (ctx.role === 'admin' && isQuestion && includesAny(text, ['ফ্রড', 'সন্দেহজনক', 'fraud', 'alert'])) {
    const cnt = ctx.openFraudAlertsCount ?? 0;
    const reply =
      cnt === 0
        ? 'বর্তমানে কোনো অনিষ্পন্ন সন্দেহজনক বা ফ্রড অ্যালার্ট নেই।'
        : `বর্তমানে ${toBnDigits(cnt)}টি সন্দেহজনক বা ফ্রড অ্যালার্ট পর্যালোচনার অপেক্ষায় আছে। রিপোর্ট পেজ খুলে দেব?`;
    return {
      reply,
      options: cnt > 0 ? [{ label: 'রিপোর্ট খোলো', command: 'হ্যাঁ' }] : undefined,
      memory: {
        lastReply: reply,
        pendingOffer:
          cnt > 0
            ? {
                action: { type: 'navigate', tabId: 'reports', targetLabel: 'রিপোর্ট ও অ্যানালিটিক্স' },
                confirmText: 'রিপোর্ট ও অ্যানালিটিক্স পেজ খুলে দিচ্ছি।',
              }
            : undefined,
      },
    };
  }

  if (ctx.role === 'admin' && isQuestion && includesAny(text, ['সাব অ্যাডমিন', 'সাব-অ্যাডমিন', 'sub admin', 'dealer', 'ডিলার'])) {
    const cnt = ctx.subAdminsCount ?? 0;
    const reply = `বর্তমানে মোট ${toBnDigits(cnt)} জন সাব-অ্যাডমিন নিবন্ধিত আছেন। সেটিংস পেজে দেখতে চান কি?`;
    return {
      reply,
      options: [{ label: 'সেটিংস খোলো', command: 'হ্যাঁ' }],
      memory: {
        lastReply: reply,
        pendingOffer: {
          action: { type: 'navigate', tabId: 'settings', targetLabel: 'সেটিংস ও গাইডলাইন' },
          confirmText: 'সেটিংস পেজ খুলে দিচ্ছি।',
        },
      },
    };
  }

  if (includesAny(text, ['পেন্ডিং', 'অপেক্ষমাণ', 'নিবন্ধন অনুরোধ', 'pending', 'request'])) {
    const reply = `নিবন্ধন অনুরোধে ক্লিক করছি — ${toBnDigits(pendingUsers)}টি পেন্ডিং আবেদন দেখাচ্ছি।`;
    return {
      reply,
      action: { type: 'filter_status', tabId: 'requests', statusFilter: 'pending', targetLabel: 'নিবন্ধন অনুরোধ' },
      memory: { lastReply: reply },
    };
  }
  if (includesAny(text, ['অনুমোদিত গ্রাহক', 'এপ্রুভড গ্রাহক', 'approved user', 'approved dekhao'])) {
    const reply = `অনুমোদিত ${toBnDigits(approvedUsers)} জন গ্রাহকের তালিকা দেখাচ্ছি।`;
    return {
      reply,
      action: { type: 'filter_status', tabId: 'beneficiaries', statusFilter: 'approved', targetLabel: 'সকল গ্রাহক ও কার্ড' },
      memory: { lastReply: reply },
    };
  }
  if (includesAny(text, ['বাতিল আবেদন', 'বাতিল গ্রাহক', 'রিজেক্টেড', 'rejected'])) {
    const reply = `বাতিলকৃত ${toBnDigits(rejectedUsers)}টি আবেদন দেখাচ্ছি।`;
    return {
      reply,
      action: { type: 'filter_status', tabId: 'beneficiaries', statusFilter: 'rejected', targetLabel: 'সকল গ্রাহক ও কার্ড' },
      memory: { lastReply: reply },
    };
  }
  if (includesAny(text, ['স্থগিত', 'সাসপেন্ড', 'suspended'])) {
    const reply = `স্থগিতকৃত ${toBnDigits(suspendedUsers)} জন গ্রাহককে দেখাচ্ছি।`;
    return {
      reply,
      action: { type: 'filter_status', tabId: 'beneficiaries', statusFilter: 'suspended', targetLabel: 'সকল গ্রাহক ও কার্ড' },
      memory: { lastReply: reply },
    };
  }
  if (includesAny(text, ['সংশোধন অনুরোধ', 'কারেকশন', 'correction'])) {
    const reply = `সংশোধন অনুরোধ থাকা ${toBnDigits(correctionUsers)} জন গ্রাহককে দেখাচ্ছি।`;
    return {
      reply,
      action: { type: 'filter_status', tabId: 'beneficiaries', statusFilter: 'correction', targetLabel: 'সকল গ্রাহক ও কার্ড' },
      memory: { lastReply: reply },
    };
  }

  if (includesAny(text, ['স্টক', 'ইনভেন্টরি', 'মজুদ', 'stock', 'inventory'])) {
    const reply = 'পণ্য ও স্টক ম্যানেজমেন্ট অপশনে গিয়ে ক্লিক করছি।';
    return {
      reply,
      action: { type: 'open_subview', tabId: 'products', subView: 'stock', targetLabel: 'পণ্য ও স্টক' },
      memory: { lastReply: reply },
    };
  }
  if (includesAny(text, ['লিমিট', 'কোটা', 'limit', 'quota'])) {
    const reply = 'গ্রাহকের মাসিক পণ্য লিমিট ও কোটা পেজটি খুলে দিচ্ছি।';
    return {
      reply,
      action: { type: 'open_subview', tabId: 'beneficiaries', subView: 'limits', targetLabel: 'গ্রাহক লিমিট ও কোটা' },
      memory: { lastReply: reply },
    };
  }

  const staffNavMap: Array<{ tabId: string; label: string; keys: string[]; adminOnly?: boolean; subOnly?: boolean }> = [
    { tabId: 'scanner', label: 'QR স্ক্যান ও যাচাই', keys: ['স্ক্যানার', 'স্ক্যান', 'কিউআর', 'ক্যামেরা', 'উপস্থিতি', 'scanner', 'scan', 'qr'] },
    { tabId: 'schedules', label: 'সময়সূচি ও লক/আনলক', keys: ['সময়সূচি', 'শিডিউল', 'তারিখ', 'লক', 'schedule', 'calendar'] },
    { tabId: 'products', label: 'পণ্য তালিকা ও মূল্য', keys: ['পণ্য', 'প্রোডাক্ট', 'দাম', 'মূল্য', 'ক্যাটালগ', 'product', 'catalog'] },
    { tabId: 'notifications', label: 'নোটিফিকেশন', keys: ['নোটিফিকেশন', 'নোটিশ', 'বার্তা', 'এসএমএস', 'notification', 'notice', 'sms'] },
    { tabId: 'financials', label: 'ইনভেস্ট ও প্রফিট হিসাব', keys: ['হিসাব', 'ইনভেস্ট', 'প্রফিট', 'লাভ', 'খরচ', 'আয় ব্যয়', 'financial', 'profit'], adminOnly: true },
    { tabId: 'settings', label: 'সেটিংস ও গাইডলাইন', keys: ['সেটিংস', 'সেটিং', 'সাব অ্যাডমিন', 'ব্যাকআপ', 'অডিট', 'নিরাপত্তা', 'settings', 'backup', 'audit'], adminOnly: true },
    { tabId: 'reports', label: 'রিপোর্ট ও অ্যানালিটিক্স', keys: ['রিপোর্ট', 'এক্সপোর্ট', 'অ্যানালিটিক্স', 'অভিযোগ', 'ফ্রড', 'report', 'export'], adminOnly: false },
    { tabId: 'idcard', label: 'আইডি কার্ড ও প্রিন্ট', keys: ['আইডি কার্ড', 'স্মার্ট কার্ড', 'প্রিন্ট', 'id card', 'print'], subOnly: true },
    { tabId: 'history', label: 'রিপোর্ট ও ইতিহাস', keys: ['ইতিহাস', 'রিপোর্ট', 'এক্সপোর্ট', 'history', 'report'], subOnly: true },
    { tabId: 'support', label: 'সহায়তা ও গাইডলাইন', keys: ['সাপোর্ট', 'অভিযোগ', 'সহায়তা', 'গাইডলাইন', 'support', 'complaint'], subOnly: true },
    { tabId: 'overview', label: 'ড্যাশবোর্ড', keys: ['ড্যাশবোর্ড', 'হোম', 'মূল পেজ', 'ওভারভিউ', 'dashboard', 'home', 'overview'] },
  ];

  const wantsSearch =
    includesAny(text, ['খুঁজ', 'খুজ', 'খোঁজ', 'খোজ', 'সার্চ', 'বের কর', 'search', 'find', 'khojo', 'nid', 'এনআইডি', 'ফোন']) ||
    /\d{4,}/.test(text) ||
    /fp[-\s]?\d+/i.test(text);

  if (!wantsSearch) {
    for (const item of staffNavMap) {
      if (item.adminOnly && ctx.role !== 'admin') continue;
      if (item.subOnly && ctx.role !== 'sub_admin') continue;
      if (item.tabId === 'reports' && ctx.role === 'sub_admin') continue;
      if (includesAny(text, item.keys)) {
        const reply = `ঠিক আছে, “${item.label}” মেনুতে গিয়ে ক্লিক করছি।`;
        return {
          reply,
          action: { type: 'navigate', tabId: item.tabId, targetLabel: item.label },
          memory: { lastReply: reply },
        };
      }
    }
    if (includesAny(text, ['সকল গ্রাহক', 'গ্রাহক তালিকা', 'গ্রাহক পেজ', 'ইউজার তালিকা', 'all users', 'beneficiaries', 'গ্রাহক দেখাও', 'কার্ড তালিকা'])) {
      const reply = `ঠিক আছে, “সকল গ্রাহক ও কার্ড” (${toBnDigits(totalUsers)} জন) পেজে গিয়ে ক্লিক করছি।`;
      return {
        reply,
        action: { type: 'navigate', tabId: 'beneficiaries', targetLabel: 'সকল গ্রাহক ও কার্ড' },
        memory: { lastReply: reply },
      };
    }
  }

  const wardMatch = text.match(/(?:ওয়ার্ড|ওয়ার্ড|ward)\s*[-:]?\s*([^\s]+)/i);
  if (wardMatch && wardMatch[1]) {
    const wardQuery = wardMatch[1].trim();
    const wardMatches = matchAndRankBeneficiaries(ctx.beneficiaries, wardQuery);
    const reply =
      wardMatches.length > 0
        ? `ওয়ার্ড “${wardQuery}” দিয়ে ${toBnDigits(wardMatches.length)} জন গ্রাহক পাওয়া গেছে। তালিকা খুলে দেখাচ্ছি।`
        : `ওয়ার্ড “${wardQuery}” দিয়ে কোনো গ্রাহক পাওয়া যায়নি। তবুও গ্রাহক তালিকায় সার্চ করছি।`;
    return {
      reply,
      action: { type: 'search_beneficiary', tabId: 'beneficiaries', targetLabel: 'সকল গ্রাহক ও কার্ড', query: wardQuery },
      memory: { lastReply: reply },
    };
  }

  const candidateTerm = extractSearchTerm(trimmed);
  if (candidateTerm.length >= 2 && (wantsSearch || !isClearlyOffTopicQuery(text))) {
    const matches = matchAndRankBeneficiaries(ctx.beneficiaries, candidateTerm);
    if (matches.length === 1) {
      const b = matches[0];
      const reply = `পাওয়া গেছে! ${b.name} — কার্ড: ${b.cardNumber || 'নেই'}, NID: ${b.nidNumber}, ফোন: ${b.phone}, অবস্থা: ${statusLabelBn(b)}। তালিকায় দেখিয়ে দিচ্ছি।`;
      return {
        reply,
        action: { type: 'search_beneficiary', tabId: 'beneficiaries', targetLabel: 'সকল গ্রাহক ও কার্ড', query: b.nidNumber },
        options:
          b.status === 'pending' && (caps.canApprove || caps.canReject)
            ? [
                ...(caps.canApprove ? [{ label: 'অনুমোদন করুন', command: `${b.nidNumber} অনুমোদন করো` }] : []),
                ...(caps.canReject ? [{ label: 'বাতিল করুন', command: `${b.nidNumber} বাতিল করো` }] : []),
              ]
            : undefined,
        memory: { lastReply: reply },
      };
    }
    if (matches.length > 1 && matches.length <= 6) {
      const top = matches.slice(0, 6);
      const previewList = top.map((b, i) => `${toBnDigits(i + 1)}. ${b.name}${b.ward ? ` (ওয়ার্ড ${b.ward})` : ''}`).join(', ');
      const reply = `“${candidateTerm}” নামে ${toBnDigits(top.length)} জন গ্রাহক পাওয়া গেছে: ${previewList}। আপনি কোনটিকে দেখতে চান?`;
      return {
        reply,
        options: top.map((b, i) => ({
          label: `${toBnDigits(i + 1)}. ${b.name} (${b.cardNumber || b.nidNumber.slice(-4)})`,
          command: `${i + 1} নম্বর`,
        })),
        memory: { lastReply: reply, pendingDisambiguation: top },
      };
    }
    if (matches.length > 6) {
      const reply = `“${candidateTerm}” দিয়ে ${toBnDigits(matches.length)} জন গ্রাহক মিলেছে। সবাইকে গ্রাহক তালিকায় দেখাচ্ছি।`;
      return {
        reply,
        action: { type: 'search_beneficiary', tabId: 'beneficiaries', targetLabel: 'সকল গ্রাহক ও কার্ড', query: candidateTerm },
        memory: { lastReply: reply },
      };
    }
    if (wantsSearch) {
      const reply = `“${candidateTerm}” দিয়ে ${ctx.role === 'sub_admin' ? 'আপনার এলাকায় ' : ''}কোনো গ্রাহক পাওয়া যায়নি। সঠিক নাম, কার্ড নম্বর, NID বা ফোন নম্বর আবার বলুন।`;
      return { reply, memory: { lastReply: reply } };
    }
  }

  const outOfScope = buildOutOfScopeReply(ctx.role, ctx.brandName);
  return {
    reply: outOfScope.reply,
    spokenReply: outOfScope.spokenReply,
    options: getStarterCommandsForRole(ctx.role),
    memory: { lastReply: outOfScope.reply },
  };
}
