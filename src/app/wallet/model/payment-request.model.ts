import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ObjectId } from 'mongodb';
import { Document, HydratedDocument, Types } from 'mongoose';

import { WalletProviderName } from '@on/services/wallet/type';

import { IPaymentRequest, PaymentPurpose, PaymentRequestStatus } from '../types/wallet.interface';

export type PaymentRequestDocument = HydratedDocument<PaymentRequest>;

// one-time account we generate just before a payment. no caseId means it's a top-up
@Schema({ collection: 'payment_requests', versionKey: false, timestamps: true })
export class PaymentRequest extends Document implements IPaymentRequest {
  // we send this to paga and it comes back in the webhook
  @ApiProperty()
  @Prop({ type: String, required: true })
  reference: string;

  @ApiProperty()
  @Prop({ type: Types.ObjectId, ref: 'Merchant', required: true })
  merchantId: ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  userId: ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Wallet', required: true })
  walletId: ObjectId;

  @ApiPropertyOptional()
  @Prop({ type: Types.ObjectId, ref: 'Case' })
  caseId?: ObjectId;

  @ApiProperty({ enum: PaymentPurpose })
  @Prop({ type: String, enum: PaymentPurpose, required: true })
  purpose: PaymentPurpose;

  @ApiProperty({ description: 'kobo' })
  @Prop({ type: Number, required: true, min: 1 })
  amount: number;

  @Prop({ type: String, enum: WalletProviderName, required: true })
  provider: WalletProviderName;

  @ApiProperty()
  @Prop({ type: String, required: true })
  accountNumber: string;

  @ApiProperty()
  @Prop({ type: String, required: true })
  bankName: string;

  @ApiPropertyOptional()
  @Prop({ type: String })
  accountName?: string;

  @ApiProperty()
  @Prop({ type: Date, required: true })
  expiresAt: Date;

  @ApiProperty({ enum: PaymentRequestStatus })
  @Prop({ type: String, enum: PaymentRequestStatus, required: true, default: PaymentRequestStatus.PENDING })
  status: PaymentRequestStatus;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  createdBy: ObjectId;

  @Prop({ type: String, required: true })
  createdByRole: string;

  @ApiPropertyOptional()
  @Prop({ type: Date })
  paidAt?: Date;

  @Prop({ type: Types.ObjectId, ref: 'IncomingPayment' })
  incomingPaymentId?: ObjectId;

  @Prop({ type: Date })
  statusCheckedAt?: Date;

  @Prop({ type: Date })
  claimedUntil?: Date;
}

export const PaymentRequestSchema = SchemaFactory.createForClass(PaymentRequest);

PaymentRequestSchema.index({ reference: 1 }, { unique: true });
// for the status check cron
PaymentRequestSchema.index({ status: 1, statusCheckedAt: 1 });
PaymentRequestSchema.index({ caseId: 1, createdAt: -1 }, { sparse: true });
PaymentRequestSchema.index({ merchantId: 1, createdAt: -1 });
