import { CallDisposition, ConversationOutcome } from '@on/app/call/types/index.interface';
import { CaseStatus } from '@on/app/case/types/index.interface';
import { MerchantType } from '@on/app/merchant/types/index.interface';

/**
 * Adjust these to match your enums. Everything business-specific the analytics
 * module relies on lives here so the pipelines don't need to change.
 */

// Merchant type that represents a financial institution (recovery merchant)
export const FINANCIAL_INSTITUTION_TYPE = MerchantType.FINANCIAL_INSTITUTION;

// Case statuses that count as an "active recovery case"
export const ACTIVE_CASE_STATUSES: CaseStatus[] = [
  CaseStatus.NEW_IMPORTED,
  CaseStatus.READY_FOR_CALLING,
  CaseStatus.IN_CONTACT_ATTEMPT,
  CaseStatus.CONTACTED,
  CaseStatus.PROMISE_TO_PAY,
  CaseStatus.PAYMENT_MONITORING,
  CaseStatus.PART_PAYMENT_RECEIVED,
  CaseStatus.PLAN_BROKEN,
  CaseStatus.DISPUTE_REVIEW,
  CaseStatus.UNREACHABLE,
  CaseStatus.ESCALATION_REVIEW,
];

// How many months the recovered-vs-outstanding chart shows when no startDate is given
export const DEFAULT_TREND_MONTHS = 12;

export const STAFF_COLLECTION = 'staffs';

// Label used when a case has no zone set
export const UNASSIGNED_ZONE = 'unassigned';

/**
 * Debt aging buckets for the pie chart. `min` is the first day (inclusive) of the bucket.
 * The last bucket is open-ended (everything from `min` upward).
 */
export const DEBT_AGE_BUCKETS = [
  { key: '0-30', label: '0 - 30 days', min: 0 },
  { key: '31-60', label: '31 - 60 days', min: 31 },
  { key: '61-90', label: '61 - 90 days', min: 61 },
  { key: '91-180', label: '91 - 180 days', min: 91 },
  { key: '180+', label: 'Over 180 days', min: 181 },
] as const;

export const DAY_IN_MS = 24 * 60 * 60 * 1000;

/**
 * Business rules for the call analytics. Check the enum members below against your
 * real CallDisposition / ConversationOutcome enums — a wrong name fails at compile time.
 */

// Call-log dispositions that count as "unanswered / switched off"
export const UNANSWERED_DISPOSITIONS: CallDisposition[] = [CallDisposition.NO_ANSWER, CallDisposition.SWITCHED_OFF];

// Outcomes whose `data` carries an amount the debtor committed to pay
export const PROMISE_OUTCOMES: ConversationOutcome[] = [
  ConversationOutcome.PROMISE_TO_PAY,
  ConversationOutcome.PART_PAYMENT_AGREED,
];

// Outcomes whose `data` carries an amount the debtor says is already settled
export const SETTLEMENT_OUTCOMES: ConversationOutcome[] = [ConversationOutcome.ALREADY_PAID];

// Outcomes counted under "dispute / refusal"
export const DISPUTE_REFUSAL_OUTCOMES: ConversationOutcome[] = [
  ConversationOutcome.DEBTOR_DISPUTES,
  ConversationOutcome.REFUSED_TO_PAY,
];

// Where the promised / settled amount lives on a call outcome document
export const OUTCOME_AMOUNT_FIELD = '$data.amount';

export type OutcomeCategory = 'answered' | 'pending' | 'dispute' | 'noAnswer';

// Pie chart slices. `noAnswer` is filled from call logs (UNANSWERED_DISPOSITIONS), the rest from call outcomes.
export const OUTCOME_CATEGORIES: { key: OutcomeCategory; label: string }[] = [
  { key: 'answered', label: 'Answered' },
  { key: 'pending', label: 'Pending' },
  { key: 'dispute', label: 'Dispute / Refusal' },
  { key: 'noAnswer', label: 'No answer / Switched off' },
];

// Label, description (for the outcome table) and pie category for each conversation outcome
export const OUTCOME_META: Record<string, { label: string; description: string; category: OutcomeCategory }> | any = {
  [ConversationOutcome.PROMISE_TO_PAY]: {
    label: 'Promise to pay',
    description: 'Debtor committed to pay the balance by an agreed date',
    category: 'answered',
  },
  [ConversationOutcome.PART_PAYMENT_AGREED]: {
    label: 'Part payment agreed',
    description: 'Debtor agreed to pay part of the balance or pay in instalments',
    category: 'answered',
  },
  [ConversationOutcome.ALREADY_PAID]: {
    label: 'Already paid',
    description: 'Debtor claims the debt has already been settled',
    category: 'answered',
  },
  [ConversationOutcome.CALL_BACK_LATER]: {
    label: 'Callback requested',
    description: 'Debtor asked to be called back at a later time',
    category: 'pending',
  },
  [ConversationOutcome.REFUSED_TO_PAY]: {
    label: 'Refused to pay',
    description: 'Debtor acknowledged the debt but refused to pay',
    category: 'dispute',
  },
  [ConversationOutcome.DEBTOR_DISPUTES]: {
    label: 'Disputed',
    description: 'Debtor disputes the debt or the amount owed',
    category: 'dispute',
  },
};
