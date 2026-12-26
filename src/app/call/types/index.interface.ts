import { Case } from '@on/app/case/model/case.model';

import { OutcomeTemplateId } from '../helpers/outcome-template';
import { CallLog } from '../model/call-log.model';
import { Call } from '../model/call.model';

export enum CallScheduleStatus {
  PENDING = 'PENDING',
  PROCESSING = 'PROCESSING',
  AVAILABLE = 'AVAILABLE',
  COMPLETED = 'COMPLETED',
  FAILED = 'FAILED',
  CANCELLED = 'CANCELLED',
}

export enum CallDisposition {
  ANSWERED = 'answered',
  NO_ANSWER = 'no_answer',
  SWITCHED_OFF = 'switched_off',
  WRONG_NUMBER = 'wrong_number',
}

export enum InstalmentFrequency {
  DAILY = 'daily',
  WEEKLY = 'weekly',
  BI_WEEKLY = 'bi_weekly',
  MONTHLY = 'monthly',
}

export enum InstalmentStatus {
  PENDING = 'pending',
  PAID = 'paid',
  PARTIALLY_PAID = 'partially_paid',
  OVERDUE = 'overdue',
  MISSED = 'missed',
  CANCELLED = 'cancelled',
}

export enum CallbackTimeWindow {
  MORNING = 'morning',
  AFTERNOON = 'afternoon',
  EVENING = 'evening',
  ANYTIME = 'anytime',
  SPECIFIC_TIME = 'specific_time',
}

export enum ConversationOutcome {
  PROMISE_TO_PAY = 'promise_to_pay',
  PART_PAYMENT_AGREED = 'part_payment_agreed',
  ALREADY_PAID = 'already_paid',
  CALL_BACK_LATER = 'call_back_later',
  REFUSED_TO_PAY = 'refused_to_pay',
  DEBTOR_DISPUTES = 'debtor_disputes',
  ENGAGED_NO_AGREEMENT = 'engaged_no_agreement',
}

export enum PromiseStatus {
  PENDING = 'pending',
  FULFILLED = 'fulfilled',
  BROKEN = 'broken',
  CANCELLED = 'cancelled',
  EXPIRED = 'expired',
}

export enum PaymentChannel {
  BANK_TRANSFER = 'bank_transfer',
  USSD = 'ussd',
  MOBILE_APP = 'mobile_app',
  BANK_DEPOSIT = 'bank_deposit',
  POS = 'pos',
  CASH = 'cash',
  OTHER = 'other',
}

export enum RefusalReason {
  FINANCIAL_DIFFICULTY = 'financial_difficulty',
  UNEMPLOYED = 'unemployed',
  UNWILLING_TO_PAY = 'unwilling_to_pay',
  SERVICE_DISSATISFACTION = 'service_dissatisfaction',
  WAITING_FOR_FUNDS = 'waiting_for_funds',
  OTHER = 'other',
}

export enum DisputeReason {
  AMOUNT_INCORRECT = 'amount_incorrect',
  LOAN_NOT_RECOGNISED = 'loan_not_recognised',
  ALREADY_SETTLED = 'already_settled',
  DUPLICATE_CHARGE = 'duplicate_charge',
  INTEREST_OR_CHARGES_DISPUTED = 'interest_or_charges_disputed',
  IDENTITY_MISMATCH = 'identity_mismatch',
  OTHER = 'other',
}

export interface IPromiseToPayOutcome {
  type: ConversationOutcome.PROMISE_TO_PAY;
  promisedDate: Date;
  promisedAmount: number;
  paymentType: 'single' | 'instalments';
  paymentRoute?: string;
}

export enum WrongNumberRespondent {
  UNKNOWN_PERSON = 'unknown_person',
  FAMILY_MEMBER = 'family_member',
  FRIEND = 'friend',
  COLLEAGUE = 'colleague',
  BUSINESS_CONTACT = 'business_contact',
  NUMBER_UNASSIGNED = 'number_unassigned',
  OTHER = 'other',
}

export enum PaymentType {
  SINGLE = 'single',
  INSTALMENTS = 'instalments',
}

export enum ProofSubmissionMethod {
  WHATSAPP = 'whatsapp',
  EMAIL = 'email',
  SMS = 'sms',
  UPLOAD = 'upload',
  OTHER = 'other',
}

export enum CallPurpose {
  PROGRAMME = 'PROGRAMME',
  RETRY = 'RETRY',
  FOLLOW_UP = 'FOLLOW_UP',
  CALLBACK = 'CALLBACK',
}

export interface IPartPaymentOutcome {
  type: ConversationOutcome.PART_PAYMENT_AGREED;
  numberOfInstalments: number;
  amountPerInstalment: number;
  frequency: 'weekly' | 'fortnightly' | 'monthly';
  firstDueDate: Date;
}

export interface IAlreadyPaidOutcome {
  type: ConversationOutcome.ALREADY_PAID;
  paymentDate: Date;
  amount: number;
  channel: 'bank_transfer' | 'card' | 'cash' | 'other';
  reference?: string;
  proofAvailable: boolean;
  proofSubmissionMethod?: string;
}

export interface ICallbackOutcome {
  type: ConversationOutcome.CALL_BACK_LATER;
  callbackDate: Date;
  timeWindow: 'morning' | 'afternoon' | 'specific';
  specificTime?: string;
  preferredNumber: string;
}

export interface IRefusedOutcome {
  type: ConversationOutcome.REFUSED_TO_PAY;
  reason: 'cannot_afford' | 'debt_dispute' | 'contact_complaint' | 'institution_issue' | 'other';
  isDispute: boolean;
  canPaySmallerAmount?: boolean;
}

export interface IDebtorDisputeOutcome {
  type: ConversationOutcome.DEBTOR_DISPUTES;
  disputedAmount: number;
  reason: 'not_my_loan' | 'incorrect_amount' | 'identity_used_without_consent' | 'service_issue' | 'other';
  supportingDocuments?: string[];
  debtorStatement?: string;
}

export interface IHandleOutcome {
  call: Call;
  case: Case;
  log: CallLog;
  disposition: CallDisposition;
  outcome?: ConversationOutcome | any;
  payload?: Record<string, any>;
}

export interface IScheduleCallResultMessages {
  callCase: Case | any;
  log: CallLog;
  disposition: CallDisposition;
  outcome?: ConversationOutcome;
  data?: Record<string, any>;
}

export type DispatchDecision =
  { send: true; templateId: OutcomeTemplateId; subject: string; body: string } | { send: false; reason: string };

export interface ScheduledOutcomeMessage {
  callCase: Case;
  log: CallLog | undefined;
  templateId: OutcomeTemplateId;
  dedupeKey: string;
  data?: Record<string, any>;
}
