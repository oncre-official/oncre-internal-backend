import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { ApiHideProperty, ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ObjectId } from 'mongodb';
import { Document, HydratedDocument, Schema as MongooseSchema } from 'mongoose';
import { Types } from 'mongoose';

import { Case } from '@on/app/case/model/case.model';
import { Customer } from '@on/app/customer/model/customer.model';
import { Merchant } from '@on/app/merchant/model/merchant.model';

import { PaymentFrequency, PaymentPlanStatus } from '../types/index.interface';
import { IPaymentPlan } from '../types/plan.interface';

import { PaymentInstallment } from './payment-installment.model';

export type PaymentPlanDocument = HydratedDocument<PaymentPlan>;

@Schema({ collection: 'payment_plans', versionKey: false, timestamps: true })
export class PaymentPlan extends Document implements IPaymentPlan {
  @ApiProperty({ description: 'Case ID' })
  @Prop({ type: Types.ObjectId, ref: 'Case', required: true })
  caseId: ObjectId;

  @ApiProperty({ description: 'Call outcome ID' })
  @Prop({ type: Types.ObjectId, ref: 'CallOutcome' })
  outcomeId: ObjectId;

  @ApiProperty({ description: 'Merchant ID' })
  @Prop({ type: Types.ObjectId, ref: 'Merchant', required: true })
  merchantId: ObjectId;

  @ApiProperty({ description: 'Customer ID' })
  @Prop({ type: Types.ObjectId, ref: 'Customer', required: true })
  customerId: ObjectId;

  @ApiProperty({ type: Number, minimum: 1 })
  @Prop({ type: Number, required: true, min: 1 })
  numberOfInstalments: number;

  @ApiProperty({ type: Number, minimum: 0 })
  @Prop({ type: Number, required: true, min: 0 })
  amountPerInstalment: number;

  @ApiProperty({ type: Number, minimum: 0 })
  @Prop({ type: Number, required: true, min: 0 })
  totalAmount: number;

  @ApiProperty({ enum: PaymentFrequency })
  @Prop({ type: String, enum: PaymentFrequency, required: true })
  frequency: PaymentFrequency;

  @ApiProperty({ enum: PaymentPlanStatus })
  @Prop({ type: String, enum: PaymentPlanStatus, required: true })
  status: PaymentPlanStatus;

  @ApiProperty({ type: Date })
  @Prop({ type: Date, required: true })
  firstDueDate: Date;

  @ApiPropertyOptional({ type: Date })
  @Prop({ type: Date })
  approvedAt?: Date;

  @ApiPropertyOptional({ type: String })
  @Prop({ type: Types.ObjectId, ref: 'User' })
  approvedBy?: ObjectId;

  @ApiPropertyOptional({ type: Date })
  @Prop({ type: Date })
  acceptedAt?: Date;

  @ApiPropertyOptional({ type: Date })
  @Prop({ type: Date })
  declinedAt?: Date;

  @ApiPropertyOptional({ type: String })
  @Prop({ type: String })
  declineReason?: string;

  @ApiPropertyOptional()
  @Prop({ type: MongooseSchema.Types.Mixed })
  meta?: Record<string, any>;

  /**
   * ATTRIBUTES
   */
  @ApiHideProperty()
  merchant: Merchant;

  @ApiHideProperty()
  customer: Customer;

  @ApiHideProperty()
  case: Case;

  @ApiHideProperty()
  installments: PaymentInstallment[];
}

export const PaymentPlanSchema = SchemaFactory.createForClass(PaymentPlan);

PaymentPlanSchema.index({ caseId: 1 });
PaymentPlanSchema.index({ customerId: 1 });
PaymentPlanSchema.index({ merchantId: 1 });
PaymentPlanSchema.index({ status: 1 });
PaymentPlanSchema.index({ caseId: 1, status: 1 });
PaymentPlanSchema.index({ firstDueDate: 1, status: 1 });

PaymentPlanSchema.virtual('merchant', {
  ref: 'Merchant',
  localField: 'merchantId',
  foreignField: '_id',
  justOne: true,
});

PaymentPlanSchema.virtual('customer', {
  ref: 'Customer',
  localField: 'customerId',
  foreignField: '_id',
  justOne: true,
});

PaymentPlanSchema.virtual('installments', {
  ref: 'PaymentInstallment',
  localField: '_id',
  foreignField: 'planId',
  justOne: false,
});

PaymentPlanSchema.virtual('case', {
  ref: 'Case',
  localField: 'caseId',
  foreignField: '_id',
  justOne: true,
});

PaymentPlanSchema.set('toObject', { virtuals: true });
PaymentPlanSchema.set('toJSON', { virtuals: true });
