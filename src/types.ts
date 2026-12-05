import type { Timestamp } from 'firebase/firestore';

export type UserRole = 'admin' | 'sub_admin' | 'citizen';

export type BeneficiaryStatus = 'pending' | 'approved' | 'rejected';

export interface ProgramSettings {
  brandName: string;
  brandSubtitle: string;
  monthlyFrequency: number;
  smsGatewayEnabled?: boolean;
  smsProviderName?: string;
  adminOnlyFinalApproval?: boolean;
  updatedBy: string;
  updatedAt?: Timestamp;
}

export interface Product {
  id: string;
  name: string;
  unit: string;
  fairPrice: number;
  marketPrice?: number;
  stockQuantity?: number;
  allocatedQuantity?: number;
  distributedQuantity?: number;
  unitPerBeneficiary?: number;
  imageUrl?: string;
  isActive: boolean;
  updatedAt?: Timestamp;
}

export interface ScheduleItem {
  productId: string;
  name: string;
  unit: string;
  quantity?: number;
  price: number;
}

export type ScheduleStatus = 'scheduled' | 'completed' | 'cancelled';

export interface DistributionSchedule {
  id: string;
  title: string;
  distributionDate: string; // YYYY-MM-DD
  dayName: string;
  timeRange: string;
  location: string;
  ward?: string;
  center?: string;
  items: ScheduleItem[];
  totalPrice: number;
  status?: ScheduleStatus;
  cancellationReason?: string;
  isLocked: boolean;
  notificationSent: boolean;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Beneficiary {
  id: string; // equals nidNumber
  cardNumber: string;
  qrToken: string;
  name: string;
  fatherName: string;
  motherName: string;
  nidNumber: string;
  phone: string;
  phoneVerified?: boolean;
  ownerUid: string;
  ownerEmail: string;
  ward?: string;
  center?: string;
  nomineeName?: string;
  nomineeRelation?: string;
  nomineeNid?: string;
  nomineePhone?: string;
  photoUrl?: string;
  status: BeneficiaryStatus;
  rejectionReason?: string;
  correctionRequested?: boolean;
  correctionNote?: string;
  isSuspended?: boolean;
  suspensionReason?: string;
  registeredBy: 'citizen' | 'admin' | 'sub_admin';
  approvedBy?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface DistributionRecord {
  id: string; // ${scheduleId}_${nidNumber}
  scheduleId: string;
  scheduleTitle: string;
  distributionDate: string;
  nidNumber: string;
  beneficiaryName: string;
  cardNumber: string;
  totalPrice: number;
  collectedBy?: 'beneficiary' | 'nominee';
  collectorName?: string;
  collectorNid?: string;
  attendanceConfirmed?: boolean;
  ownerUid: string;
  ownerEmail: string;
  confirmedByUid: string;
  confirmedByEmail: string;
  confirmedAt?: Timestamp;
}

export type NotificationType =
  | 'distribution_announcement'
  | 'delivery_confirmed'
  | 'account_approved'
  | 'account_rejected'
  | 'price_update'
  | 'schedule_change'
  | 'distribution_cancelled'
  | 'correction_requested'
  | 'account_status';

export interface AppNotification {
  id: string;
  type: NotificationType;
  title: string;
  message: string;
  targetScope: 'all' | 'user';
  targetEmail: string;
  targetWard?: string;
  targetNid?: string;
  scheduleId?: string;
  createdBy: string;
  createdAt?: Timestamp;
}

export interface AdminProfile {
  email: string;
  name: string;
  nidNumber?: string;
  phone?: string;
  altPhone?: string;
  designation?: string;
  fatherName?: string;
  motherName?: string;
  dateOfBirth?: string; // YYYY-MM-DD
  bloodGroup?: string;
  contactEmail?: string;
  officeName?: string;
  address?: string;
  bio?: string;
  photoUrl?: string;
  addedBy?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface SubAdminPermissions {
  canApproveUsers: boolean;
  canRejectUsers: boolean;
  canRequestCorrection: boolean;
  canEditBeneficiary: boolean;
  canScanQr: boolean;
  canSendNotifications: boolean;
  canManageScheduleLock: boolean;
}

export const DEFAULT_SUB_ADMIN_PERMISSIONS: SubAdminPermissions = {
  canApproveUsers: true,
  canRejectUsers: true,
  canRequestCorrection: true,
  canEditBeneficiary: true,
  canScanQr: true,
  canSendNotifications: true,
  canManageScheduleLock: false, // Per rule 2.5: restricted unless Admin grants explicitly
};

export interface SubAdminUser {
  id: string; // email
  email: string;
  name: string;
  nidNumber?: string;
  phone?: string;
  assignedWard: string;
  dealerName?: string;
  beneficiaryQuota?: number;
  stockQuotaNote?: string;
  isSuspended?: boolean;
  permissions?: Partial<SubAdminPermissions>;
  addedBy: string;
  createdAt?: Timestamp;
}

export type AuditActionCategory =
  | 'login'
  | 'logout'
  | 'user_management'
  | 'sub_admin'
  | 'product'
  | 'schedule'
  | 'distribution'
  | 'notification'
  | 'settings'
  | 'backup'
  | 'profile';

export interface AuditLogEntry {
  id: string;
  category: AuditActionCategory;
  action: string;
  details: string;
  actorEmail: string;
  actorRole: UserRole;
  targetId?: string;
  createdAtIso?: string;
  createdAt?: Timestamp;
}

export interface StockLog {
  id: string;
  type: 'stock_in' | 'distribution_deduct' | 'adjustment';
  productId: string;
  productName: string;
  quantity: number;
  ward?: string;
  note?: string;
  createdBy: string;
  createdAt?: Timestamp;
}

export interface SmsLog {
  id: string;
  recipientPhone: string;
  recipientName?: string;
  message: string;
  purpose: 'schedule_alert' | 'delivery_confirmed' | 'otp' | 'manual';
  status: 'sent' | 'queued_gateway_unconfigured' | 'failed';
  provider?: string;
  createdBy: string;
  createdAt?: Timestamp;
}

export interface Expense {
  id: string;
  title: string;
  amount: number;
  category: 'transport' | 'salary' | 'utility' | 'procurement' | 'other';
  expenseDate: string; // YYYY-MM-DD
  note?: string;
  createdBy: string;
  createdAt?: Timestamp;
}

export interface CitizenAccount {
  id: string; // equals ownerEmail
  ownerUid: string;
  ownerEmail: string;
  nidName: string;
  nidNumber: string;
  phone: string;
  passwordHash: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface OfflineQueuedScan {
  recordId: string;
  scheduleId: string;
  scheduleTitle: string;
  distributionDate: string;
  scheduleDayName: string;
  scheduleLocation: string;
  scheduleTotalPrice: number;
  scheduleItems: ScheduleItem[];
  nidNumber: string;
  beneficiaryName: string;
  cardNumber: string;
  phone: string;
  collectedBy: 'beneficiary' | 'nominee';
  collectorName?: string;
  collectorNid?: string;
  ownerUid: string;
  ownerEmail: string;
  confirmedByUid: string;
  confirmedByEmail: string;
  queuedAtIso: string;
}

export const BOOTSTRAPPED_ADMIN_EMAIL = 'ahmadshorif00001@gmail.com';

export const BOOTSTRAPPED_ADMIN_PROFILE = {
  email: BOOTSTRAPPED_ADMIN_EMAIL,
  name: 'MD. HUMAUN KOBIR SHORIF',
  nidNumber: '9550745864',
  phone: '01756447869',
} as const;

// Validation constants synchronized verbatim with firebase-blueprint.json & firestore.rules
export const VALIDATION_RULES = {
  NID_REGEX: /^[0-9]{10,17}$/,
  PHONE_REGEX: /^01[0-9]{9}$/,
  DATE_REGEX: /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/,
  CARD_REGEX: /^[A-Z0-9\-]+$/,
  NAME_MAX: 100,
  LOCATION_MAX: 180,
  WARD_MAX: 80,
  CENTER_MAX: 120,
  RELATION_MAX: 40,
  TITLE_MAX: 120,
  REASON_MAX: 250,
  BRAND_MAX: 80,
  PHOTO_MAX_LENGTH: 100000,
};

export const DEFAULT_SETTINGS: ProgramSettings = {
  brandName: 'জনসেবা ন্যায্যমূল্য কেন্দ্র',
  brandSubtitle: 'স্বচ্ছ ও নিরাপদ স্মার্ট রেশন বিতরণ ব্যবস্থা',
  monthlyFrequency: 2,
  smsGatewayEnabled: false,
  smsProviderName: 'স্থানীয় SMS গেটওয়ে',
  updatedBy: BOOTSTRAPPED_ADMIN_EMAIL,
};
