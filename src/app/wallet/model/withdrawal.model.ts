import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ObjectId } from 'mongodb';
import { Document, HydratedDocument, Types } from 'mongoose';

import { WalletProviderName } from '@on/services/wallet/type';

import { IWithdrawal, ReviewOutcome, WithdrawalStatus } from '../types/wallet.interface';

export type WithdrawalDocument = HydratedDocument<Withdrawal>;

// merchant sending money from their wallet to their own bank account. amounts in kobo
@Schema({ collection: 'withdrawals', versionKey: false, timestamps: true })
export class Withdrawal extends Document implements IWithdrawal {
  @ApiProperty({ example: 'WD-1764590000000-a1b2c3' })
  @Prop({ type: String, required: true })
  reference: string;

  @Prop({ type: Types.ObjectId, ref: 'Merchant', required: true })
  merchantId: ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  userId: ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Wallet', required: true })
  walletId: ObjectId;

  @Prop({ type: String, enum: WalletProviderName, required: true })
  provider: WalletProviderName;

  @ApiProperty({ description: 'kobo' })
  @Prop({ type: Number, required: true })
  amount: number;

  @ApiProperty({ description: 'kobo' })
  @Prop({ type: Number, required: true, default: 0 })
  fee: number;

  @ApiProperty({ description: 'kobo, amount + fee' })
  @Prop({ type: Number, required: true })
  total: number;

  @Prop({ type: String, required: true })
  bankId: string;

  @ApiProperty({ example: 'Access Bank' })
  @Prop({ type: String, required: true })
  bankName: string;

  @ApiProperty({ example: '0123456789' })
  @Prop({ type: String, required: true })
  accountNumber: string;

  @ApiProperty({ example: 'OKAFOR CHINEDU EMEKA' })
  @Prop({ type: String, required: true })
  accountName: string;

  @Prop({ type: String })
  deviceId?: string;

  @ApiProperty({ enum: WithdrawalStatus })
  @Prop({ type: String, enum: WithdrawalStatus, required: true, default: WithdrawalStatus.PENDING })
  status: WithdrawalStatus;

  // set while the money is held (pending, processing, needs review). one per wallet
  @Prop({ type: Boolean })
  inProgress?: boolean;

  @Prop({ type: Date })
  heldAt?: Date;

  @Prop({ type: Date })
  lockedAt?: Date;

  @Prop({ type: Date })
  chargedAt?: Date;

  @Prop({ type: Date })
  unlockedAt?: Date;

  // set just before the first send. after this we check the status before sending again
  @Prop({ type: Date })
  sendStartedAt?: Date;

  @Prop({ type: Date })
  sentAt?: Date;

  @ApiPropertyOptional()
  @Prop({ type: Date })
  completedAt?: Date;

  // once set we only ever finish the reversal, never send again
  @Prop({ type: Date })
  reverseRequestedAt?: Date;

  @Prop({ type: Date })
  refundedAt?: Date;

  @Prop({ type: Date })
  reversedAt?: Date;

  @Prop({ type: Date })
  notifiedAt?: Date;

  @Prop({ type: String })
  providerReference?: string;

  @Prop({ type: Number })
  providerFee?: number;

  @ApiPropertyOptional()
  @Prop({ type: String })
  failureReason?: string;

  @Prop({ type: Number, default: 0 })
  attempts: number;

  @Prop({ type: Date })
  nextAttemptAt?: Date;

  @Prop({ type: Date })
  claimedUntil?: Date;

  @Prop({ type: Date })
  statusCheckedAt?: Date;

  @Prop({ type: String })
  lastError?: string;

  @Prop({ type: String, enum: ReviewOutcome })
  reviewOutcome?: ReviewOutcome;

  @Prop({ type: Boolean })
  paidAfterReversal?: boolean;

  // internal, the merchant never sees it
  @Prop({ type: String })
  reviewNote?: string;

  @Prop({ type: Types.ObjectId, ref: 'User' })
  reviewedBy?: ObjectId;

  @Prop({ type: Date })
  reviewedAt?: Date;

  // set by timestamps
  @ApiPropertyOptional()
  createdAt?: Date;
}

export const WithdrawalSchema = SchemaFactory.createForClass(Withdrawal);

WithdrawalSchema.index({ reference: 1 }, { unique: true });
// merchant's list, newest first
WithdrawalSchema.index({ merchantId: 1, createdAt: -1 });
// only one withdrawal in progress per wallet
WithdrawalSchema.index({ walletId: 1 }, { unique: true, partialFilterExpression: { inProgress: true } });
// for the crons
WithdrawalSchema.index({ status: 1, nextAttemptAt: 1 });
WithdrawalSchema.index({ status: 1, statusCheckedAt: 1 });
