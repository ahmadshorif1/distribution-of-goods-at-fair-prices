import type { Timestamp } from 'firebase/firestore';

export type UserRole = 'admin' | 'sub_admin' | 'citizen';

export type BeneficiaryStatus = 'pending' | 'approved' | 'rejected';

export type AppLanguage = 'bn' | 'en';

export type BackupScheduleFrequency = 'disabled' | 'daily' | 'weekly' | 'monthly';

export interface BackupScheduleConfig {
  frequency: BackupScheduleFrequency;
  retentionDays: number;
  includeStoragePolicy: boolean;
  notifyOnFailure: boolean;
  lastScheduledBackupIso?: string;
  nextScheduledBackupIso?: string;
}

export interface FraudThresholdConfig {
  maxDistributionsPerMonth: number;
  suspiciousStockAdjustmentQty: number;
  sharedPhoneThreshold: number;
  sharedNomineeNidThreshold: number;
  failedVerificationBurstCount: number;
  largeLimitOverrideMultiplier: number;
}

export const DEFAULT_BACKUP_SCHEDULE: BackupScheduleConfig = {
  frequency: 'daily',
  retentionDays: 30,
  includeStoragePolicy: true,
  notifyOnFailure: true,
};

export const DEFAULT_FRAUD_THRESHOLDS: FraudThresholdConfig = {
  maxDistributionsPerMonth: 3,
  suspiciousStockAdjustmentQty: 100,
  sharedPhoneThreshold: 2,
  sharedNomineeNidThreshold: 2,
  failedVerificationBurstCount: 3,
  largeLimitOverrideMultiplier: 2,
};

export interface ProgramSettings {
  brandName: string;
  brandSubtitle: string;
  monthlyFrequency: number;
  smsGatewayEnabled?: boolean;
  smsProviderName?: string;
  adminOnlyFinalApproval?: boolean;
  backupSchedule?: BackupScheduleConfig;
  fraudThresholds?: FraudThresholdConfig;
  updatedBy: string;
  updatedAt?: Timestamp;
}

export interface Product {
  id: string;
  name: string;
  unit: string;
  fairPrice: number;
  marketPrice?: number;
  /** Remaining available warehouse stock (Total Received - Total Distributed + Valid Adjustments) */
  stockQuantity?: number;
  /** Total stock received / purchased cumulatively */
  allocatedQuantity?: number;
  /** Total stock distributed cumulatively */
  distributedQuantity?: number;
  /** Cumulative net manual adjustments (+/-) */
  adjustmentQuantity?: number;
  /** Stock currently reserved for active/scheduled distributions */
  reservedQuantity?: number;
  /** Minimum stock threshold that triggers Low Stock alerts */
  minStockAlert?: number;
  /** Default quantity per beneficiary per single distribution */
  unitPerBeneficiary?: number;
  /** Default monthly maximum allowed quantity per beneficiary (Feature 02) */
  monthlyLimit?: number;
  /** Optional area/ward stock breakdown note or allocation map */
  wardStock?: Record<string, number>;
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

export interface ScheduleStockReservation {
  productId: string;
  productName: string;
  reservedQty: number;
}

export type ScheduleStatus = 'scheduled' | 'completed' | 'cancelled';

export type CancellationReasonCategory =
  | 'weather'
  | 'supply_delay'
  | 'administrative'
  | 'venue_issue'
  | 'public_holiday'
  | 'security'
  | 'other';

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
  cancellationCategory?: CancellationReasonCategory;
  cancellationReason?: string;
  cancellationDetails?: string;
  cancelledBy?: string;
  cancelledAtIso?: string;
  rescheduledDate?: string; // YYYY-MM-DD
  rescheduledTimeRange?: string;
  rescheduledLocation?: string;
  rescheduledScheduleId?: string;
  rescheduledFromId?: string;
  expectedBeneficiaries?: number;
  reservedStock?: ScheduleStockReservation[];
  reservationReleased?: boolean;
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

export interface DeliveredItemEntry {
  productId: string;
  productName: string;
  unit: string;
  quantity: number;
  price: number;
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
  ward?: string;
  deliveredItems?: DeliveredItemEntry[];
  stockDeductedRef?: string;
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
  | 'schedule_time_update'
  | 'schedule_location_update'
  | 'distribution_cancelled'
  | 'distribution_rescheduled'
  | 'correction_requested'
  | 'account_status'
  | 'support_reply'
  | 'complaint_assigned'
  | 'low_stock_alert'
  | 'security_alert'
  | 'backup_alert'
  | 'profile_change_status';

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
  canManageComplaints?: boolean;
  canExportReports?: boolean;
  canViewSecurityAlerts?: boolean;
}

export const DEFAULT_SUB_ADMIN_PERMISSIONS: SubAdminPermissions = {
  canApproveUsers: true,
  canRejectUsers: true,
  canRequestCorrection: true,
  canEditBeneficiary: true,
  canScanQr: true,
  canSendNotifications: true,
  canManageScheduleLock: false, // Per rule 2.5: restricted unless Admin grants explicitly
  canManageComplaints: true,
  canExportReports: true,
  canViewSecurityAlerts: true,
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
  | 'stock'
  | 'limit'
  | 'complaint'
  | 'schedule'
  | 'distribution'
  | 'notification'
  | 'settings'
  | 'backup'
  | 'fraud'
  | 'offline_sync'
  | 'report'
  | 'profile';

export type AuditActionResult = 'success' | 'failure' | 'blocked';

export interface AuditLogEntry {
  id: string;
  logCode?: string;
  category: AuditActionCategory;
  action: string;
  details: string;
  actorUid?: string;
  actorEmail: string;
  actorRole: UserRole;
  targetId?: string;
  previousValue?: string;
  newValue?: string;
  area?: string;
  result?: AuditActionResult;
  requestId?: string;
  createdAtIso?: string;
  createdAt?: Timestamp;
}

export type StockMovementType =
  | 'stock_in'
  | 'purchase'
  | 'distribution_deduct'
  | 'adjustment'
  | 'reservation'
  | 'reservation_release';

export interface StockLog {
  id: string;
  referenceId?: string;
  type: StockMovementType;
  productId: string;
  productName: string;
  quantity: number;
  balanceAfter?: number;
  scheduleId?: string;
  scheduleTitle?: string;
  distributionRecordId?: string;
  supplierOrSource?: string;
  ward?: string;
  note?: string;
  createdBy: string;
  createdAtIso?: string;
  createdAt?: Timestamp;
}

export interface ProductLimitOverride {
  monthlyLimit: number;
  perDistributionLimit?: number;
  specialQuota?: number;
  note?: string;
}

export interface BeneficiaryLimitConfig {
  id: string; // nidNumber
  nidNumber: string;
  beneficiaryName: string;
  cardNumber?: string;
  ownerUid?: string;
  ownerEmail?: string;
  ward?: string;
  /** Optional YYYY-MM when override is month-specific; empty/omitted means ongoing */
  monthKey?: string;
  /** Special quota flag & reason */
  hasSpecialQuota?: boolean;
  specialQuotaReason?: string;
  /** Map keyed by productId */
  productLimits: Record<string, ProductLimitOverride>;
  updatedBy: string;
  updatedAtIso?: string;
  updatedAt?: Timestamp;
}

export interface BeneficiaryMonthlyUsage {
  id: string; // ${nidNumber}_${YYYY-MM}
  nidNumber: string;
  monthKey: string; // YYYY-MM
  ownerUid?: string;
  ownerEmail?: string;
  /** Map keyed by productId -> cumulative received qty in monthKey */
  receivedByProduct: Record<string, number>;
  updatedAtIso?: string;
  updatedAt?: Timestamp;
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
  id: string; // equals ownerEmail (or synthetic phone key for Phone Auth users)
  ownerUid: string;
  ownerEmail: string;
  nidName: string;
  nidNumber: string;
  phone: string;
  phoneVerified?: boolean;
  passwordHash: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type SupportTicketCategory =
  // Feature 03: 8 standard complaint categories
  | 'registration_problem'
  | 'id_card_problem'
  | 'product_distribution_problem'
  | 'product_quantity_problem'
  | 'product_quality_problem'
  | 'staff_behaviour'
  | 'payment_price_problem'
  | 'other_issues'
  // Backward-compatible legacy keys
  | 'complaint'
  | 'problem_report'
  | 'id_card_help'
  | 'registration_help'
  | 'distribution_help';

export type SupportTicketStatus =
  // Feature 03: 7 standard statuses
  | 'submitted'
  | 'under_review'
  | 'assigned'
  | 'in_progress'
  | 'resolved'
  | 'rejected'
  | 'closed'
  // Backward-compatible legacy statuses
  | 'open'
  | 'in_review';

export interface ComplaintHistoryEntry {
  status: SupportTicketStatus;
  action: string;
  note?: string;
  actorEmail: string;
  actorRole: UserRole;
  timestampIso: string;
}

export interface SupportTicket {
  id: string;
  /** Human-readable unique ticket ID (e.g. CMP-202612-A9F2) */
  ticketCode?: string;
  category: SupportTicketCategory;
  subject: string;
  description: string;
  contactPhone?: string;
  nidNumber?: string;
  cardNumber?: string;
  citizenName: string;
  ward?: string;
  /** Optional compressed supporting image data URL (strictly image/jpeg|png|webp <= 100KB) */
  attachmentUrl?: string;
  attachmentName?: string;
  ownerUid: string;
  ownerEmail: string;
  status: SupportTicketStatus;
  assignedToEmail?: string;
  assignedToName?: string;
  staffReply?: string;
  resolutionReport?: string;
  handledBy?: string;
  history?: ComplaintHistoryEntry[];
  createdAtIso?: string;
  updatedAtIso?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type ProfileChangeRequestStatus = 'pending' | 'approved' | 'rejected';

export interface ProfileChangeRequest {
  id: string;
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
  status: ProfileChangeRequestStatus;
  reviewNote?: string;
  reviewedBy?: string;
  createdAtIso?: string;
  updatedAtIso?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface OfflineQueuedScan {
  recordId: string;
  /** Unique per-action idempotency key to prevent duplicate synchronization */
  idempotencyKey?: string;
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
  ward?: string;
  collectedBy: 'beneficiary' | 'nominee';
  collectorName?: string;
  collectorNid?: string;
  ownerUid: string;
  ownerEmail: string;
  confirmedByUid: string;
  confirmedByEmail: string;
  queuedAtIso: string;
  /** Pending operation status — NEVER treated as finalized distribution before server verification */
  queueStatus?: 'pending' | 'failed';
  retryCount?: number;
  lastError?: string;
  lastAttemptIso?: string;
}

export type OfflineSyncOutcome =
  | 'synced'
  | 'duplicate_blocked'
  | 'cancelled_blocked'
  | 'locked_blocked'
  | 'limit_blocked'
  | 'out_of_stock'
  | 'failed';

export interface OfflineSyncRecord {
  id: string;
  idempotencyKey: string;
  recordId: string;
  scheduleId: string;
  scheduleTitle: string;
  distributionDate: string;
  maskedNid: string;
  cardNumber: string;
  beneficiaryName: string;
  ward?: string;
  outcome: OfflineSyncOutcome;
  reason?: string;
  serverVerified: boolean;
  actorEmail: string;
  queuedAtIso: string;
  syncedAtIso: string;
  createdAt?: Timestamp;
}

export type BackupHistoryKind =
  | 'manual'
  | 'scheduled_daily'
  | 'scheduled_weekly'
  | 'scheduled_monthly'
  | 'pre_restore_snapshot'
  | 'restore'
  | 'recovery_test';

export interface BackupHistoryEntry {
  id: string;
  backupCode: string;
  kind: BackupHistoryKind;
  status: 'success' | 'failed' | 'verified';
  counts: {
    beneficiaries: number;
    products: number;
    schedules: number;
    distributions: number;
    expenses: number;
    subAdmins: number;
    supportTickets?: number;
    beneficiaryLimits?: number;
  };
  sizeBytes?: number;
  checksumSha256?: string;
  storagePolicyNote?: string;
  errorMessage?: string;
  restoredCount?: number;
  skippedCount?: number;
  actorEmail: string;
  createdAtIso: string;
  createdAt?: Timestamp;
}

export type FraudAlertType =
  | 'duplicate_qr_scan'
  | 'repeated_distribution_attempt'
  | 'invalid_qr_code'
  | 'suspended_user_access'
  | 'multiple_registration_attempts'
  | 'unusual_login_attempts'
  | 'abnormal_distribution_frequency'
  | 'unauthorized_area_access'
  | 'suspicious_stock_adjustment'
  | 'unusual_limit_change'
  | 'repeated_failed_verification'
  | 'shared_account_info';

export type FraudAlertSeverity = 'low' | 'medium' | 'high' | 'critical';

export type FraudAlertStatus =
  | 'open'
  | 'under_review'
  | 'escalated'
  | 'resolved'
  | 'false_positive';

export interface FraudInvestigationNote {
  note: string;
  actorEmail: string;
  actorRole: UserRole;
  timestampIso: string;
  statusAfter?: FraudAlertStatus;
}

export interface FraudAlert {
  id: string;
  alertCode: string;
  type: FraudAlertType;
  severity: FraudAlertSeverity;
  status: FraudAlertStatus;
  title: string;
  description: string;
  /** Masked NID for privacy in summaries (e.g. 9550****64) */
  maskedNid?: string;
  targetNid?: string;
  targetCardNumber?: string;
  targetName?: string;
  targetOwnerEmail?: string;
  scheduleId?: string;
  ward?: string;
  source: 'auto_qr' | 'auto_scan' | 'sub_admin_report' | 'admin_manual';
  reportedByEmail: string;
  reportedByRole: UserRole;
  reviewedByEmail?: string;
  customerNotified?: boolean;
  accountSuspendedAction?: boolean;
  notes?: FraudInvestigationNote[];
  fingerprint?: string;
  createdAtIso: string;
  updatedAtIso?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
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
  MONTH_REGEX: /^[0-9]{4}-[0-9]{2}$/,
  CARD_REGEX: /^[A-Z0-9\-]+$/,
  NAME_MAX: 100,
  LOCATION_MAX: 180,
  WARD_MAX: 80,
  CENTER_MAX: 120,
  RELATION_MAX: 40,
  TITLE_MAX: 120,
  REASON_MAX: 300,
  BRAND_MAX: 80,
  PHOTO_MAX_LENGTH: 100000,
  ATTACHMENT_MAX_LENGTH: 100000,
};

export const DEFAULT_SETTINGS: ProgramSettings = {
  brandName: 'জনসেবা ন্যায্যমূল্য কেন্দ্র',
  brandSubtitle: 'স্বচ্ছ ও নিরাপদ স্মার্ট রেশন বিতরণ ব্যবস্থা',
  monthlyFrequency: 2,
  smsGatewayEnabled: false,
  smsProviderName: 'স্থানীয় SMS গেটওয়ে',
  updatedBy: BOOTSTRAPPED_ADMIN_EMAIL,
};
