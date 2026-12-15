export enum PaymentType {
  CASE = 'CASE',
  ACTIVATION = 'ACTIVATION',
}

export enum PaymentStatus {
  PENDING = 'pending',
  PAID = 'paid',
  PARTIAL = 'partial',
  CONFIRMED = 'confirmed',
  FLAGGED = 'flagged',
  FOLLOW_UP = 'follow_up',
  CANCELLED = 'cancelled',
}

export enum InstallmentPaymentStatus {
  PENDING = 'pending',
  PAID = 'paid',
  OVERDUE = 'overdue',
  DUE = 'due',
  PAYMENT_IN_APPROVAL = 'payment_in_approval',
  MISSED = 'missed',
}

export enum PaymentGenerationStatus {
  NOT_GENERATED = 'not_generated',
  GENERATED = 'generated',
}

export enum PaymentPlanStatus {
  ACTIVE = 'active',
  DEFAULTED = 'defaulted',
  PENDING = 'pending',
  AWAITING_ACCEPTANCE = 'awaiting_acceptance',
  DECLINED = 'declined',
  COMPLETED = 'completed',
  CANCELLED = 'cancelled',
}

export enum PaymentFrequency {
  WEEKLY = 'weekly',
  BI_WEEKLY = 'bi_weekly',
  CUSTOM = 'custom',
  MONTHLY = 'monthly',
}
