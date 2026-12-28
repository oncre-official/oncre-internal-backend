import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ObjectId } from 'mongodb';
import { Document, HydratedDocument, Types } from 'mongoose';

import { WalletProviderName } from '@on/services/wallet/type';

import { IIncomingPayment, IncomingSource, IncomingStatus, PaymentPurpose } from '../types/wallet.interface';

export type IncomingPaymentDocument = HydratedDocument<IncomingPayment>;

// every payment that comes in. we save it first and then process it step by step
@Schema({ collection: 'incoming_payments', versionKey: false, timestamps: true })
export class IncomingPayment extends Document implements IIncomingPayment {
  @ApiProperty({ enum: IncomingSource })
  @Prop({ type: String, enum: IncomingSource, required: true })
  source: IncomingSource;

  @Prop({ type: String, enum: WalletProviderName, required: true })
  provider: WalletProviderName;

  // dedupe key, unique with provider. for payment requests it's our request reference so the
  // webhook and the status check can't both create a payment for the same request
  @Prop({ type: String, required: true })
  providerTransactionReference: string;

  // paga's transaction ref, for support. only set for payment requests
  @Prop({ type: String })
  providerPaymentReference?: string;

  @Prop({ type: Types.ObjectId, ref: 'PaymentRequest' })
  paymentRequestId?: ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Wallet', required: true })
  walletId: ObjectId;

  @ApiProperty()
  @Prop({ type: Types.ObjectId, ref: 'Merchant', required: true })
  merchantId: ObjectId;

  @ApiPropertyOptional()
  @Prop({ type: Types.ObjectId, ref: 'Case' })
  caseId?: ObjectId;

  @ApiProperty({ enum: PaymentPurpose })
  @Prop({ type: String, enum: PaymentPurpose, required: true })
  purpose: PaymentPurpose;

  @ApiProperty({ description: 'kobo' })
  @Prop({ type: Number, required: true, min: 1 })
  amount: number;

  @ApiProperty({ description: 'kobo' })
  @Prop({ type: Number, default: 0 })
  fee: number;

  @ApiPropertyOptional()
  @Prop({ type: String })
  payerName?: string;

  @Prop({ type: String })
  payerBankName?: string;

  @Prop({ type: String })
  payerAccountNumber?: string;

  @ApiPropertyOptional()
  @Prop({ type: Boolean })
  nameMatched?: boolean;

  @Prop({ type: Number })
  commissionRate?: number;

  @Prop({ type: Number })
  commissionAmount?: number;

  // kept back in oncre's paga balance instead of topping up the full amount and charging it back
  @Prop({ type: Boolean })
  commissionWithheld?: boolean;

  @ApiProperty({ enum: IncomingStatus })
  @Prop({ type: String, enum: IncomingStatus, required: true, default: IncomingStatus.RECEIVED })
  status: IncomingStatus;

  @Prop({ type: Date })
  collectedAt?: Date;

  @Prop({ type: Date })
  creditedAt?: Date;

  @Prop({ type: Date })
  feeRecordedAt?: Date;

  @Prop({ type: Date })
  commissionTakenAt?: Date;

  @Prop({ type: Date })
  caseUpdatedAt?: Date;

  @Prop({ type: Date })
  notifiedAt?: Date;

  @Prop({ type: Number, default: 0 })
  attempts: number;

  @Prop({ type: Date })
  nextAttemptAt?: Date;

  @Prop({ type: Date })
  claimedUntil?: Date;

  @Prop({ type: String })
  lastError?: string;

  // staff sent a failed payment through again
  @Prop({ type: Types.ObjectId, ref: 'User' })
  retriedBy?: ObjectId;

  @Prop({ type: Date })
  retriedAt?: Date;
}

export const IncomingPaymentSchema = SchemaFactory.createForClass(IncomingPayment);

IncomingPaymentSchema.index({ provider: 1, providerTransactionReference: 1 }, { unique: true });
IncomingPaymentSchema.index({ status: 1, nextAttemptAt: 1 });
IncomingPaymentSchema.index({ merchantId: 1, createdAt: -1 });
