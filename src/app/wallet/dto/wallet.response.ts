import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import {
  AccountTier,
  BusinessStatus,
  BvnStatus,
  BvnVerifiedBy,
  FaceStatus,
  ResumeStep,
  WalletSetupStatus,
} from '@on/app/onboarding/types/onboarding.interface';

import {
  EntryDirection,
  EntryType,
  IncomingSource,
  IncomingStatus,
  PaymentPurpose,
  PaymentRequestStatus,
  ReconciliationRun,
  ReconciliationStatus,
  ReviewOutcome,
  WalletStatus,
  WithdrawalStatus,
} from '../types/wallet.interface';

// response shapes for swagger only. all amounts are in naira

class PageDTO {
  @ApiProperty({ example: 42 })
  total: number;

  @ApiProperty({ example: 1 })
  page: number;

  @ApiProperty({ example: 20 })
  limit: number;
}

// ---- verification ----

export class ResumeStepDTO {
  @ApiProperty({ enum: ResumeStep, description: 'Screen to open next' })
  nextStep: ResumeStep;
}

export class VerificationItemsDTO {
  @ApiProperty({ example: 'verified' })
  phone: string;

  @ApiProperty({ example: 'verified' })
  nin: string;

  @ApiProperty({ enum: ['set', 'not_set'] })
  pin: string;

  @ApiProperty({ enum: BusinessStatus })
  business: BusinessStatus;

  @ApiProperty({ enum: BvnStatus })
  bvn: BvnStatus;

  @ApiPropertyOptional({ enum: BvnVerifiedBy })
  bvnVerifiedBy?: BvnVerifiedBy;

  @ApiPropertyOptional({ example: '0803****567', description: 'Masked phone on the BVN' })
  bvnPhone?: string;

  @ApiProperty({ enum: FaceStatus })
  face: FaceStatus;

  @ApiProperty({ enum: WalletSetupStatus })
  wallet: WalletSetupStatus;
}

export class BusinessProfileDTO {
  @ApiProperty()
  businessName: string;

  @ApiProperty()
  businessType: string;

  @ApiProperty()
  state: string;

  @ApiPropertyOptional()
  cacNumber?: string;

  @ApiPropertyOptional()
  agentCode?: string;
}

export class VerificationWaitsDTO {
  @ApiPropertyOptional({ description: 'BVN OTP locked until this time' })
  otpUntil?: Date;

  @ApiPropertyOptional({ description: 'BVN entry locked until this time' })
  bvnUntil?: Date;

  @ApiPropertyOptional({ description: 'Selfie locked until this time' })
  faceUntil?: Date;
}

export class VerificationStatusDTO {
  @ApiProperty({ enum: [AccountTier.BASIC, AccountTier.WALLET], description: '1 = cases only, 2 = has a wallet' })
  tier: AccountTier;

  @ApiProperty({ enum: ResumeStep, description: 'Screen the app should open' })
  resumeStep: ResumeStep;

  @ApiProperty({ type: VerificationItemsDTO })
  items: VerificationItemsDTO;

  @ApiPropertyOptional({ type: BusinessProfileDTO })
  businessProfile?: BusinessProfileDTO;

  @ApiProperty({ type: VerificationWaitsDTO, description: 'Only the waits still running are set' })
  waits: VerificationWaitsDTO;
}

export class BvnSubmittedDTO extends ResumeStepDTO {
  @ApiPropertyOptional({ example: '0803****567', description: 'Not set when the BVN has no phone (go to the selfie)' })
  bvnPhone?: string;
}

export class BvnOtpSentDTO extends ResumeStepDTO {
  @ApiProperty({ example: '0803****567' })
  bvnPhone: string;

  @ApiProperty({ example: 600 })
  expiresInSeconds: number;
}

// ---- wallet ----

export class WalletDTO {
  @ApiProperty({ enum: WalletStatus })
  status: WalletStatus;

  @ApiProperty({ example: '1234567890' })
  accountNumber: string;

  @ApiProperty()
  accountName: string;

  @ApiProperty()
  bankName: string;

  @ApiProperty({ example: 'NGN' })
  currency: string;

  @ApiProperty({ example: 15000.5, description: 'Money they can use' })
  availableBalance: number;

  @ApiProperty({ example: 0, description: 'Held for a withdrawal that is still going through' })
  lockedBalance: number;

  @ApiPropertyOptional({ description: 'True while we check a balance mismatch' })
  withdrawalsPaused?: boolean;
}

export class TransactionDTO {
  @ApiProperty()
  _id: string;

  @ApiProperty({ enum: EntryType })
  type: EntryType;

  @ApiProperty({ enum: EntryDirection, description: 'credit = money in, debit = money out' })
  direction: EntryDirection;

  @ApiProperty({ example: 5000 })
  amount: number;

  @ApiProperty()
  balanceBefore: number;

  @ApiProperty()
  balanceAfter: number;

  @ApiProperty()
  narration: string;

  @ApiPropertyOptional()
  caseId?: string;

  @ApiPropertyOptional({ description: 'Payer or the bank account name' })
  counterpartyName?: string;

  @ApiProperty()
  createdAt: Date;
}

export class TransactionFiltersDTO {
  @ApiPropertyOptional()
  from?: string;

  @ApiPropertyOptional()
  to?: string;

  @ApiPropertyOptional()
  type?: string;

  @ApiPropertyOptional({ enum: EntryDirection })
  direction?: EntryDirection;

  @ApiPropertyOptional()
  caseId?: string;
}

export class TransactionPageDTO extends PageDTO {
  @ApiProperty({ type: [TransactionDTO] })
  transactions: TransactionDTO[];

  @ApiProperty({ type: TransactionFiltersDTO, description: 'The filters that were applied' })
  filters: TransactionFiltersDTO;
}

export class PaymentAccountDTO {
  @ApiProperty()
  reference: string;

  @ApiProperty({ enum: PaymentPurpose })
  purpose: PaymentPurpose;

  @ApiPropertyOptional({ description: 'Set for case payments' })
  caseId?: string;

  @ApiPropertyOptional({ description: 'Expected amount, if one was given' })
  amount?: number;

  @ApiProperty({ example: '1234567890' })
  accountNumber: string;

  @ApiProperty()
  bankName: string;

  @ApiProperty()
  accountName: string;

  @ApiProperty({ description: 'The account stops taking money after this' })
  expiresAt: Date;

  @ApiProperty({ enum: PaymentRequestStatus })
  status: PaymentRequestStatus;

  @ApiPropertyOptional()
  paidAt?: Date;
}

export class BankDTO {
  @ApiProperty({ description: 'Send it as bankId' })
  id: string;

  @ApiProperty({ example: 'Access Bank' })
  name: string;
}

export class WithdrawalCheckDTO {
  @ApiProperty()
  bankName: string;

  @ApiProperty()
  accountNumber: string;

  @ApiProperty({ description: 'Name on the account at the bank' })
  accountName: string;

  @ApiProperty({ example: 10000 })
  amount: number;

  @ApiProperty({ example: 50, description: 'Bank charge' })
  fee: number;

  @ApiProperty({ example: 6, description: 'SMS alert for this withdrawal, 0 when SMS alerts are off' })
  smsAlertFee: number;

  @ApiProperty({ example: 10056, description: 'Taken from the wallet' })
  total: number;
}

export class NotificationSettingsDTO {
  @ApiProperty({ description: 'Paid SMS alerts for money in and out. Off by default' })
  smsAlerts: boolean;

  @ApiProperty({ example: 6, description: 'Naira charged per SMS alert' })
  fee: number;

  @ApiProperty({ description: 'False until the merchant has a wallet, the switch can only be turned on after' })
  available: boolean;
}

export class WithdrawalDTO {
  @ApiProperty()
  reference: string;

  @ApiProperty({ enum: WithdrawalStatus })
  status: WithdrawalStatus;

  @ApiProperty({ example: 10000 })
  amount: number;

  @ApiProperty({ example: 50 })
  fee: number;

  @ApiProperty({ example: 10050 })
  total: number;

  @ApiProperty()
  bankName: string;

  @ApiProperty({ example: '******7890', description: 'Masked for the merchant, in full for staff' })
  accountNumber: string;

  @ApiProperty()
  accountName: string;

  @ApiPropertyOptional({ description: 'Why it was reversed' })
  failureReason?: string;

  @ApiProperty()
  createdAt: Date;

  @ApiPropertyOptional()
  completedAt?: Date;
}

export class WithdrawalPageDTO extends PageDTO {
  @ApiProperty({ type: [WithdrawalDTO] })
  items: WithdrawalDTO[];
}

// ---- staff ----

export class StaffWithdrawalDTO extends WithdrawalDTO {
  @ApiProperty()
  merchantId: string;

  @ApiProperty()
  walletId: string;

  @ApiPropertyOptional({ description: "Paga's reference, use it when checking with Paga" })
  providerReference?: string;

  @ApiPropertyOptional({ description: 'We asked Paga to send it at least once' })
  sentToBank?: boolean;

  @ApiPropertyOptional()
  lastError?: string;

  @ApiPropertyOptional()
  reversedAt?: Date;

  @ApiPropertyOptional({ enum: ReviewOutcome })
  reviewOutcome?: ReviewOutcome;

  @ApiPropertyOptional({ description: 'The bank paid it after the money had gone back to the merchant' })
  paidAfterReversal?: boolean;

  @ApiPropertyOptional()
  reviewNote?: string;

  @ApiPropertyOptional()
  reviewedBy?: string;

  @ApiPropertyOptional()
  reviewedAt?: Date;
}

export class StaffWithdrawalPageDTO extends PageDTO {
  @ApiProperty({ type: [StaffWithdrawalDTO] })
  items: StaffWithdrawalDTO[];
}

export class IncomingPaymentDTO {
  @ApiProperty()
  _id: string;

  @ApiProperty({ enum: IncomingStatus })
  status: IncomingStatus;

  @ApiProperty({ enum: IncomingSource })
  source: IncomingSource;

  @ApiPropertyOptional({ enum: PaymentPurpose })
  purpose?: PaymentPurpose;

  @ApiPropertyOptional()
  merchantId?: string;

  @ApiPropertyOptional()
  walletId?: string;

  @ApiPropertyOptional()
  caseId?: string;

  @ApiProperty({ example: 5000 })
  amount: number;

  @ApiProperty({ example: 0 })
  fee: number;

  @ApiPropertyOptional()
  commissionAmount?: number;

  @ApiPropertyOptional()
  payerName?: string;

  @ApiPropertyOptional()
  payerBankName?: string;

  @ApiPropertyOptional({ description: 'Payer name matched the debtor' })
  nameMatched?: boolean;

  @ApiPropertyOptional()
  providerTransactionReference?: string;

  @ApiProperty()
  attempts: number;

  @ApiPropertyOptional({ description: 'Why the last try failed' })
  lastError?: string;

  @ApiPropertyOptional()
  retriedAt?: Date;

  @ApiProperty()
  createdAt: Date;
}

export class IncomingPaymentPageDTO extends PageDTO {
  @ApiProperty({ type: [IncomingPaymentDTO] })
  items: IncomingPaymentDTO[];
}

export class ReconciliationDTO {
  @ApiProperty()
  _id: string;

  @ApiProperty()
  walletId: string;

  @ApiPropertyOptional()
  merchantId?: string;

  @ApiProperty({ enum: ReconciliationRun })
  run: ReconciliationRun;

  @ApiProperty({ enum: ReconciliationStatus })
  status: ReconciliationStatus;

  @ApiPropertyOptional({ description: 'Balance at Paga' })
  providerBalance?: number;

  @ApiProperty({ description: 'Balance in our ledger' })
  ledgerBalance: number;

  @ApiPropertyOptional()
  difference?: number;

  @ApiPropertyOptional()
  error?: string;

  @ApiPropertyOptional()
  resolvedAt?: Date;

  @ApiProperty()
  createdAt: Date;
}

export class ReconciliationPageDTO extends PageDTO {
  @ApiProperty({ type: [ReconciliationDTO] })
  items: ReconciliationDTO[];
}
