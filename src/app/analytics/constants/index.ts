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
