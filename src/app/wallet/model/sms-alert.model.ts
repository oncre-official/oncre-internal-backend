import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { ObjectId } from 'mongodb';
import { Document, HydratedDocument, Types } from 'mongoose';

import { ISmsAlert, SmsAlertKind, SmsAlertStatus, SmsFeeStatus } from '../types/wallet.interface';

export type SmsAlertDocument = HydratedDocument<SmsAlert>;

// one paid SMS alert for money in or out of a merchant wallet. amounts in kobo
@Schema({ collection: 'sms_alerts', versionKey: false, timestamps: true })
export class SmsAlert extends Document implements ISmsAlert {
  @Prop({ type: String, required: true })
  key: string;

  @Prop({ type: Types.ObjectId, ref: 'Wallet', required: true })
  walletId: ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Merchant' })
  merchantId?: ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  userId: ObjectId;

  @Prop({ type: String, enum: SmsAlertKind, required: true })
  kind: SmsAlertKind;

  @Prop({ type: Number, required: true })
  amount: number;

  @Prop({ type: String, required: true })
  label: string;

  @Prop({ type: String })
  message?: string;

  @Prop({ type: String, enum: SmsAlertStatus, required: true })
  status: SmsAlertStatus;

  @Prop({ type: Number, required: true, default: 0 })
  fee: number;

  @Prop({ type: String, enum: SmsFeeStatus, required: true })
  feeStatus: SmsFeeStatus;

  @Prop({ type: Date })
  feePostedAt?: Date;

  @Prop({ type: Date })
  feeLockedAt?: Date;

  @Prop({ type: Date })
  feeChargeTriedAt?: Date;

  @Prop({ type: Date })
  feeChargedAt?: Date;

  @Prop({ type: Date })
  feeUnlockedAt?: Date;

  @Prop({ type: Number })
  providerFee?: number;

  @Prop({ type: Date })
  providerFeePostedAt?: Date;

  @Prop({ type: Boolean })
  refundDue?: boolean;

  @Prop({ type: Date })
  refundToppedUpAt?: Date;

  @Prop({ type: Date })
  refundPostedAt?: Date;

  @Prop({ type: Date })
  sentAt?: Date;

  @Prop({ type: String })
  messageId?: string;

  @Prop({ type: Number, required: true, default: 0 })
  attempts: number;

  @Prop({ type: Date })
  nextAttemptAt?: Date;

  @Prop({ type: Date })
  claimedUntil?: Date;

  @Prop({ type: String })
  lastError?: string;
}

export const SmsAlertSchema = SchemaFactory.createForClass(SmsAlert);

// a retried event finds the alert it already made
SmsAlertSchema.index({ key: 1 }, { unique: true });
// the sender job
SmsAlertSchema.index({ status: 1, nextAttemptAt: 1 });
SmsAlertSchema.index({ refundDue: 1 }, { partialFilterExpression: { refundDue: true } });
