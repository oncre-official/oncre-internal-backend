import { ObjectId } from 'mongodb';

import { MerchantType } from '@on/app/merchant/types/index.interface';
import { WalletProviderName } from '@on/services/wallet/type';
import { IBaseType } from '@on/utils/types';

// all amounts here are in kobo

export enum WalletKind {
  MERCHANT = 'merchant',
  // oncre's own wallets, these can go negative (external always will)
  SYSTEM = 'system',
}

export enum SystemWalletCode {
  // commission earned
  COMMISSION = 'oncre_commission',
  // money sitting in oncre's paga balance before we move it to the merchant
  CLEARING = 'oncre_clearing',
  // withdrawals taken from merchants but not confirmed by the bank yet
  PAYOUTS = 'oncre_payouts',
  // anything outside: debtors, banks, fees
  EXTERNAL = 'external',
  // fees oncre charges merchants, like SMS alerts. kept apart from commission
  FEES = 'oncre_fees',
}

export enum WalletStatus {
  PENDING = 'pending',
  ACTIVE = 'active',
  FAILED = 'failed',
}

export enum EntryDirection {
  CREDIT = 'credit',
  DEBIT = 'debit',
}

export enum EntryType {
  // debtor paying on a case
  CASE_PAYMENT = 'case_payment',
  // merchant topping up
  TOP_UP = 'top_up',
  COMMISSION = 'commission',
  // fee taken by the bank/paga
  BANK_FEE = 'bank_fee',
  // money coming into oncre's clearing wallet
  COLLECTION = 'collection',
  // merchant sending money to their bank
  WITHDRAWAL = 'withdrawal',
  // failed withdrawal, money back in the wallet
  WITHDRAWAL_REVERSAL = 'withdrawal_reversal',
  // what we charge for one SMS alert (a credit line here is a refund of it)
  SMS_CHARGE = 'sms_charge',
}

export enum WithdrawalStatus {
  // money held, not sent to the bank yet
  PENDING = 'pending',
  // paga accepted it, waiting for the bank
  PROCESSING = 'processing',
  COMPLETED = 'completed',
  // bank or paga refused it, money is back in the wallet
  REVERSED = 'reversed',
  // outcome unknown after all retries. money stays held until staff check paga
  NEEDS_REVIEW = 'needs_review',
}

export enum PaymentPurpose {
  CASE_PAYMENT = 'case_payment',
  TOP_UP = 'top_up',
}

export enum PaymentRequestStatus {
  PENDING = 'pending',
  PAID = 'paid',
  EXPIRED = 'expired',
  CANCELLED = 'cancelled',
}

export enum IncomingSource {
  // paid into an account we generated
  PAYMENT_REQUEST = 'payment_request',
  // sent straight to the merchant's account number
  DIRECT = 'direct',
}

export enum IncomingStatus {
  RECEIVED = 'received',
  COMPLETED = 'completed',
  FAILED = 'failed',
}

export enum ReconciliationRun {
  NIGHTLY = 'nightly',
  WEEKLY = 'weekly',
}

export enum ReconciliationStatus {
  MATCHED = 'matched',
  MISMATCH = 'mismatch',
  ERROR = 'error',
}

export interface IWalletSetup {
  firstName: string;
  lastName: string;
  phone: string;
  email?: string;
  accountName: string;
  // encrypted BVN, we delete it once paga has created the account
  bvnEncrypted?: string;
  attempts: number;
  nextAttemptAt?: Date;
  claimedUntil?: Date;
  lastError?: string;
}

export interface IWallet extends IBaseType {
  kind: WalletKind;
  systemCode?: SystemWalletCode;
  merchantId?: ObjectId;
  // set on every merchant wallet, system wallets don't have an owner
  ownerType?: MerchantType;
  userId?: ObjectId;
  provider?: WalletProviderName;
  accountReference?: string;
  accountNumber?: string;
  accountName?: string;
  bankName?: string;
  status: WalletStatus;
  currency: string;
  availableBalance: number;
  lockedBalance: number;
  setup?: IWalletSetup;
  activatedAt?: Date;
  lastActivityAt?: Date;
  lastReconciledAt?: Date;
  // something changed since the last check, nightly run only looks at these
  reconcileDue?: boolean;
  reconcileClaimedUntil?: Date;
  reconcileClaim?: string;
  // set when paga and our ledger don't match. no withdrawals until staff sort it out
  withdrawalsPaused: boolean;
  // merchant turned on paid SMS alerts for money in and out. off by default
  smsAlerts?: boolean;
}

export interface IJournalLine {
  walletId: ObjectId;
  direction: EntryDirection;
  amount: number;
  merchantId?: ObjectId;
  caseId?: ObjectId;
  paymentRequestId?: ObjectId;
  incomingPaymentId?: ObjectId;
  counterpartyName?: string;
  nameMatched?: boolean;
  providerReference?: string;
  withdrawalId?: ObjectId;
  // override the journal's type/narration for this line, e.g. the bank charge inside a withdrawal
  type?: EntryType;
  narration?: string;
}

export interface IJournal {
  // has to be unique per event, like IN-<id>-COMM
  journalId: string;
  type: EntryType;
  narration: string;
  lines: IJournalLine[];
}

export enum JournalStatus {
  // saved, balances may be partly moved. the recovery job finishes or undoes these
  PENDING = 'pending',
  APPLIED = 'applied',
  // refused (not enough money). nothing moved
  FAILED = 'failed',
}

export interface ILedgerJournal extends IJournal {
  status: JournalStatus;
  error?: string;
  appliedAt?: Date;
  cleanedAt?: Date;
  // only the request holding the lock moves money for this journal
  lockToken?: string;
  lockedUntil?: Date;
}

// marker left on a wallet while a journal is being posted, with the balance it had before
export interface ILedgerMarker {
  journal: string;
  before: number;
}

export interface IWalletEntry extends IBaseType {
  journalId: string;
  line: number;
  walletId: ObjectId;
  merchantId?: ObjectId;
  type: EntryType;
  direction: EntryDirection;
  amount: number;
  balanceBefore: number;
  balanceAfter: number;
  narration: string;
  caseId?: ObjectId;
  paymentRequestId?: ObjectId;
  incomingPaymentId?: ObjectId;
  counterpartyName?: string;
  // top-ups only, true if the sender's name matched the merchant
  nameMatched?: boolean;
  providerReference?: string;
  withdrawalId?: ObjectId;
}

export interface IPaymentRequest extends IBaseType {
  reference: string;
  merchantId: ObjectId;
  userId: ObjectId;
  walletId: ObjectId;
  caseId?: ObjectId;
  purpose: PaymentPurpose;
  amount: number;
  provider: WalletProviderName;
  accountNumber: string;
  bankName: string;
  accountName?: string;
  expiresAt: Date;
  status: PaymentRequestStatus;
  createdBy: ObjectId;
  createdByRole: string;
  paidAt?: Date;
  incomingPaymentId?: ObjectId;
  statusCheckedAt?: Date;
  claimedUntil?: Date;
}

export interface IIncomingPayment extends IBaseType {
  source: IncomingSource;
  provider: WalletProviderName;
  // dedupe key. paga's transaction ref for direct funding, our request reference for payment requests
  providerTransactionReference: string;
  // paga's own transaction ref when the key above is our reference
  providerPaymentReference?: string;
  paymentRequestId?: ObjectId;
  walletId: ObjectId;
  merchantId: ObjectId;
  caseId?: ObjectId;
  purpose: PaymentPurpose;
  amount: number;
  fee: number;
  payerName?: string;
  payerBankName?: string;
  payerAccountNumber?: string;
  nameMatched?: boolean;
  commissionRate?: number;
  commissionAmount?: number;
  commissionWithheld?: boolean;
  retriedBy?: ObjectId;
  retriedAt?: Date;
  status: IncomingStatus;
  // so a retry knows what's already done
  collectedAt?: Date;
  creditedAt?: Date;
  feeRecordedAt?: Date;
  commissionTakenAt?: Date;
  caseUpdatedAt?: Date;
  notifiedAt?: Date;
  attempts: number;
  nextAttemptAt?: Date;
  claimedUntil?: Date;
  lastError?: string;
}

export interface IReconciliation extends IBaseType {
  walletId: ObjectId;
  merchantId?: ObjectId;
  run: ReconciliationRun;
  providerBalance?: number;
  ledgerBalance: number;
  difference?: number;
  status: ReconciliationStatus;
  error?: string;
  resolvedAt?: Date;
  resolvedBy?: ObjectId;
}

// what staff found out from paga about a withdrawal in review
export enum ReviewOutcome {
  PAID = 'paid',
  FAILED = 'failed',
}

export interface IWithdrawal extends IBaseType {
  // also the payout reference at the provider
  reference: string;
  merchantId: ObjectId;
  userId: ObjectId;
  walletId: ObjectId;
  provider: WalletProviderName;
  amount: number;
  // bank charge we took from the merchant (fee + vat from the name check)
  fee: number;
  total: number;
  bankId: string;
  bankName: string;
  accountNumber: string;
  accountName: string;
  deviceId?: string;
  status: WithdrawalStatus;
  inProgress?: boolean;
  // so a retry knows what's already done
  heldAt?: Date;
  lockedAt?: Date;
  chargedAt?: Date;
  unlockedAt?: Date;
  sendStartedAt?: Date;
  sentAt?: Date;
  completedAt?: Date;
  reverseRequestedAt?: Date;
  refundedAt?: Date;
  reversedAt?: Date;
  notifiedAt?: Date;
  providerReference?: string;
  // what paga actually charged oncre, can differ a little from fee
  providerFee?: number;
  failureReason?: string;
  attempts: number;
  nextAttemptAt?: Date;
  claimedUntil?: Date;
  statusCheckedAt?: Date;
  lastError?: string;
  // staff decision on a needs_review withdrawal. the note is internal
  reviewOutcome?: ReviewOutcome;
  // the bank paid it after the money had already gone back to the merchant
  paidAfterReversal?: boolean;
  reviewNote?: string;
  reviewedBy?: ObjectId;
  reviewedAt?: Date;
}

export enum SmsAlertKind {
  CREDIT = 'credit',
  DEBIT = 'debit',
}

export enum SmsAlertStatus {
  // the event isn't final yet (a withdrawal still at the bank). the fee may already be taken
  WAITING = 'waiting',
  PENDING = 'pending',
  SENT = 'sent',
  // couldn't send after all tries, the fee is given back
  FAILED = 'failed',
  // the event didn't happen (withdrawal reversed), the fee is given back
  CANCELLED = 'cancelled',
}

export enum SmsFeeStatus {
  // SMS_ALERT_FEE is 0
  FREE = 'free',
  PENDING = 'pending',
  CHARGED = 'charged',
  // not enough balance, or paga refused the charge. the alert still goes out
  SKIPPED = 'skipped',
  REFUNDED = 'refunded',
}

export interface ISmsAlert extends IBaseType {
  // one alert per event, like IN-<paymentId> or <withdrawalRef>-DEBIT
  key: string;
  walletId: ObjectId;
  merchantId?: ObjectId;
  userId: ObjectId;
  kind: SmsAlertKind;
  amount: number;
  // what happened, e.g. "Case payment" or "Withdrawal to GTB ****1234"
  label: string;
  // set when the alert is ready to go out
  message?: string;
  status: SmsAlertStatus;
  fee: number;
  feeStatus: SmsFeeStatus;
  // so a retry knows what's already done
  feePostedAt?: Date;
  feeLockedAt?: Date;
  feeChargeTriedAt?: Date;
  feeChargedAt?: Date;
  feeUnlockedAt?: Date;
  // what paga took for moving the fee, recorded as a bank charge
  providerFee?: number;
  providerFeePostedAt?: Date;
  refundDue?: boolean;
  refundToppedUpAt?: Date;
  refundPostedAt?: Date;
  sentAt?: Date;
  messageId?: string;
  attempts: number;
  nextAttemptAt?: Date;
  claimedUntil?: Date;
  lastError?: string;
}
