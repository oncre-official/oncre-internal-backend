import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ObjectId } from 'mongodb';
import { Document, HydratedDocument, Schema as MongooseSchema } from 'mongoose';
import { Types } from 'mongoose';

import { InstallmentPaymentStatus, PaymentGenerationStatus } from '../types/index.interface';
import { IPaymentInstallment } from '../types/plan.interface';

export type PaymentInstallmentDocument = HydratedDocument<PaymentInstallment>;

@Schema({ collection: 'payment_installments', versionKey: false, timestamps: true })
export class PaymentInstallment extends Document implements IPaymentInstallment {
  @ApiProperty({ description: 'Payment plan ID' })
  @Prop({ type: Types.ObjectId, ref: 'PaymentPlan', required: true })
  planId: ObjectId;

  @ApiProperty({ description: 'Case ID' })
  @Prop({ type: Types.ObjectId, ref: 'Case', required: true })
  caseId: ObjectId;

  @ApiProperty({ type: Number, minimum: 1 })
  @Prop({ type: Number, required: true, min: 1 })
  instalmentNumber: number;

  @ApiProperty({ type: Number, minimum: 0 })
  @Prop({ type: Number, required: true, min: 0 })
  amount: number;

  @ApiProperty({ type: Date })
  @Prop({ type: Date, required: true })
  dueDate: Date;

  @ApiProperty({ enum: InstallmentPaymentStatus })
  @Prop({ type: String, enum: InstallmentPaymentStatus, required: true })
  status: InstallmentPaymentStatus;

  @ApiProperty({ enum: PaymentGenerationStatus })
  @Prop({ type: String, enum: PaymentGenerationStatus, required: true })
  generationStatus: PaymentGenerationStatus;

  @ApiPropertyOptional({ type: String })
  @Prop({ type: String })
  paymentUrl: string;

  @ApiPropertyOptional({ type: String })
  @Prop({ type: String })
  reference: string;

  @ApiPropertyOptional({ type: String })
  @Prop({ type: Types.ObjectId, ref: 'Payment' })
  paymentId: ObjectId;

  @ApiPropertyOptional({ type: Date })
  @Prop({ type: Date })
  paidAt: Date;

  @ApiProperty({ type: Boolean })
  @Prop({ type: Boolean, default: false })
  reminderSent: boolean;

  @ApiPropertyOptional({ type: Date })
  @Prop({ type: Date })
  reminderSentAt: Date;

  @ApiPropertyOptional()
  @Prop({ type: MongooseSchema.Types.Mixed })
  meta?: Record<string, any>;
}

export const PaymentInstallmentSchema = SchemaFactory.createForClass(PaymentInstallment);

PaymentInstallmentSchema.index({ planId: 1 });
PaymentInstallmentSchema.index({ caseId: 1 });
PaymentInstallmentSchema.index({ reference: 1 }, { unique: true, sparse: true });
PaymentInstallmentSchema.index({ status: 1, dueDate: 1 });
PaymentInstallmentSchema.index({ generationStatus: 1 });
PaymentInstallmentSchema.index({ planId: 1, instalmentNumber: 1 }, { unique: true });

PaymentInstallmentSchema.virtual('merchant', {
  ref: 'Merchant',
  localField: 'merchantId',
  foreignField: '_id',
  justOne: true,
});

PaymentInstallmentSchema.virtual('customer', {
  ref: 'Customer',
  localField: 'customerId',
  foreignField: '_id',
  justOne: true,
});

PaymentInstallmentSchema.set('toObject', { virtuals: true });
PaymentInstallmentSchema.set('toJSON', { virtuals: true });
