import { ObjectId } from 'mongodb';

export enum RecoveryClassification {
  MERCHANT = 'MERCHANT',
  FINANCIAL_INSTITUTION = 'FINANCIAL_INSTITUTION',
}

export enum RecoveryMode {
  ESCALATION = 'ESCALATION',
  PAYMENT_PLAN = 'PAYMENT_PLAN',
  COMPLETED = 'COMPLETED',
}

export enum CaseStatus {
  NEW_IMPORTED = 'NEW_IMPORTED',
  READY_FOR_CALLING = 'READY_FOR_CALLING',
  IN_CONTACT_ATTEMPT = 'IN_CONTACT_ATTEMPT',
  CONTACTED = 'CONTACTED',
  PROMISE_TO_PAY = 'PROMISE_TO_PAY',
  PAYMENT_MONITORING = 'PAYMENT_MONITORING',
  PART_PAYMENT_RECEIVED = 'PART_PAYMENT_RECEIVED',
  PLAN_BROKEN = 'PLAN_BROKEN',
  DISPUTE_REVIEW = 'DISPUTE_REVIEW',
  UNREACHABLE = 'UNREACHABLE',
  ESCALATION_REVIEW = 'ESCALATION_REVIEW',
  PAID_IN_FULL_CLOSED = 'PAID_IN_FULL_CLOSED',
  COMPLETED = 'completed',
}

export enum CaseFlag {
  DISPUTED = 'DISPUTED',
  DECEASED = 'DECEASED',
  LEGAL_PROCESS = 'LEGAL_PROCESS',
}

export enum CaseSource {
  MANUAL = 'MANUAL',
  BULK_IMPORT = 'BULK_IMPORT',
}

export interface IDebtorPhone {
  number: string;
  is_valid: boolean;
  is_primary?: boolean;
  data_review_required?: boolean;
}

export interface ICaseLocation {
  state_id: string;
  lga_id: string;
}

export interface ICaseFlags {
  paymentInApproval?: boolean;
  disputeOpen?: boolean;
  callbackOpen?: boolean;
  planApprovalPending?: boolean;
  wrongNumber?: boolean;
  reconciliationOpen?: boolean;
  inContinuationWorkflow?: boolean;
  escalationApproved?: boolean;
}

export interface ICaseGuarantor {
  _id?: ObjectId | string;
  name: string;
  address: string;
  accountNumber?: string;
  bankName?: string;
}

export interface ICaseAssetDetails {
  device_model?: string;
  serial_number?: string;
  lock_status?: string;
  [key: string]: unknown;
}

export interface ExcelCaseRow {
  merchantName?: string;
  merchantPhone?: string;
  customerName?: string;
  customerPhone?: string;
  classification?: string;
  outstandingBalance?: number | string;
  dueDate?: string | number | Date;
  product?: string;
  description?: string;
  paymentAccount?: string;
  comment?: string;
  disputed?: boolean | string;
  deceased?: boolean | string;
  inLegal: boolean | string;
  deviceModel: string;
  serialNumber: string;
}

export interface CaseUploadResult {
  row: number;
  status: 'success' | 'failed';
  message: string;
  caseId?: string;
  data?: Record<string, any>;
  errors?: string[];
}

export enum NigerianZone {
  NORTH_CENTRAL = 'NORTH_CENTRAL',
  NORTH_EAST = 'NORTH_EAST',
  NORTH_WEST = 'NORTH_WEST',
  SOUTH_EAST = 'SOUTH_EAST',
  SOUTH_SOUTH = 'SOUTH_SOUTH',
  SOUTH_WEST = 'SOUTH_WEST',
}

export enum RecoveryScheduleStatus {
  PENDING = 'pending',
  PROCESSING = 'processing',
  SCHEDULED = 'scheduled',
  PARTIALLY_SCHEDULED = 'partially_scheduled',
  FAILED = 'failed',
}

export enum TaskPriority {
  LOW = 'low',
  MEDIUM = 'medium',
  HIGH = 'high',
}

export enum CallOutcome {
  ANSWERED = 'ANSWERED',
  NO_ANSWER = 'NO_ANSWER',
  SWITCHED_OFF = 'SWITCHED_OFF',
  PROMISE_TO_PAY = 'PROMISE_TO_PAY',
  PART_PAYMENT_AGREED = 'PART_PAYMENT_AGREED',
  ALREADY_PAID = 'ALREADY_PAID',
  CALL_BACK_LATER = 'CALL_BACK_LATER',
  REFUSED_TO_PAY = 'REFUSED_TO_PAY',
  DEBTOR_DISPUTES = 'DEBTOR_DISPUTES',
  WRONG_NUMBER = 'WRONG_NUMBER',
}

export interface ICaseRecoverySchedule {
  engine: RecoveryClassification;
  duration: number;
  status: RecoveryScheduleStatus;
  currentDay: number;
  lastProcessedDay: number;
  call: {
    scheduled: boolean;
    scheduledAt?: Date;
    total: number;
  };
  messaging: {
    scheduled: boolean;
    scheduledAt?: Date;
    total: number;
  };
  task: {
    scheduled: boolean;
    scheduledAt?: Date;
    total: number;
  };
  completed: boolean;
  attempts: number;
  lastAttemptAt?: Date;
  scheduledAt?: Date;
  completedAt?: Date;
  lockedAt?: Date;
  lockUntil?: Date;
  lastError?: string;
}

export enum RecoveryState {
  ENGAGED_NO_AGREEMENT = 'ENGAGED_NO_AGREEMENT',
  UNREACHABLE = 'UNREACHABLE',
  CHANNEL_UNREACHABLE = 'CHANNEL_UNREACHABLE',

  PROMISE_PENDING = 'PROMISE_PENDING',
  PAYMENT_IN_APPROVAL = 'PAYMENT_IN_APPROVAL',
  PAID = 'PAID',
  MISSED = 'MISSED',

  PLAN_PENDING = 'PLAN_PENDING',
  PLAN_ACTIVE = 'PLAN_ACTIVE',

  RECONCILIATION_OPEN = 'RECONCILIATION_OPEN',

  CALLBACK_OPEN = 'CALLBACK_OPEN',

  NO_AGREEMENT = 'NO_AGREEMENT',
  REVIEW = 'REVIEW',

  DISPUTE_OPEN = 'DISPUTE_OPEN',
  ADJUSTED = 'ADJUSTED',
  RESOLVED = 'RESOLVED',

  CONTACT_UNVERIFIED = 'CONTACT_UNVERIFIED',

  PARTIAL_RECOVERY = 'PARTIAL_RECOVERY',
}
