import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { ApiHideProperty, ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ObjectId } from 'mongodb';
import { Document, HydratedDocument } from 'mongoose';
import { Types } from 'mongoose';

import { Case } from '@on/app/case/model/case.model';
import { Customer } from '@on/app/customer/model/customer.model';
import { Merchant } from '@on/app/merchant/model/merchant.model';
import { PaymentType } from '@on/utils/types';

import { PaymentStatus } from '../types/index.interface';
import { IPayment } from '../types/payment.interface';

export type PaymentDocument = HydratedDocument<Payment>;

@Schema({ collection: 'payments', versionKey: false, timestamps: true })
export class Payment extends Document implements IPayment {
  @ApiProperty({ description: 'Merchant ID' })
  @Prop({ type: Types.ObjectId, ref: 'Merchant', required: true })
  merchantId: ObjectId;

  @ApiProperty({ description: 'Customer ID' })
  @Prop({ type: Types.ObjectId, ref: 'Customer', required: true })
  customerId: ObjectId;

  @ApiProperty({ description: 'Case ID' })
  @Prop({ type: Types.ObjectId, ref: 'Case', required: true })
  caseId: ObjectId;

  @ApiProperty({ enum: PaymentType })
  @Prop({ type: String, enum: PaymentType, required: true })
  type: PaymentType;

  @ApiProperty({ type: Number, minimum: 0 })
  @Prop({ type: Number, required: true, min: 0 })
  amount: number;

  @ApiProperty({ type: Number, minimum: 0, default: 0 })
  @Prop({ type: Number, required: true, min: 0, default: 0 })
  amountPaid: number;

  @ApiProperty({ enum: PaymentStatus })
  @Prop({ type: String, enum: PaymentStatus, required: true })
  status: PaymentStatus;

  @ApiPropertyOptional({ type: String })
  @Prop({ type: String })
  receiptUrl: string;

  @ApiProperty({ type: String })
  @Prop({ type: String, required: true })
  reference: string;

  @ApiProperty({ type: String })
  @Prop({ type: String, required: true })
  provider: string;

  @ApiPropertyOptional({ type: String })
  @Prop({ type: String })
  paymentUrl: string;

  @ApiPropertyOptional({ type: Date })
  @Prop({ type: Date })
  confirmedAt: Date;

  @ApiPropertyOptional({ type: Date })
  @Prop({ type: Date })
  paidAt: Date;

  @ApiPropertyOptional({ type: ObjectId })
  @Prop({ type: Types.ObjectId })
  verifiedBy?: ObjectId;

  @ApiPropertyOptional({ type: Date })
  @Prop({ type: Date })
  verifiedAt?: Date;

  @ApiPropertyOptional({ type: String })
  @Prop({ type: String })
  rejectionReason?: string;

  /**
   * ATTRIBUTES
   */

  @ApiHideProperty()
  merchant: Merchant;

  @ApiHideProperty()
  customer: Customer;

  @ApiHideProperty()
  case: Case;
}

export const PaymentSchema = SchemaFactory.createForClass(Payment);

PaymentSchema.index({ caseId: 1 });
PaymentSchema.index({ customerId: 1 });
PaymentSchema.index({ merchantId: 1 });
PaymentSchema.index({ reference: 1 }, { unique: true });
PaymentSchema.index({ status: 1 });
PaymentSchema.index({ provider: 1, status: 1 });
PaymentSchema.index({ createdAt: 1 });

PaymentSchema.virtual('merchant', {
  ref: 'Merchant',
  localField: 'merchantId',
  foreignField: '_id',
  justOne: true,
});

PaymentSchema.virtual('customer', {
  ref: 'Customer',
  localField: 'customerId',
  foreignField: '_id',
  justOne: true,
});

PaymentSchema.virtual('case', {
  ref: 'Case',
  localField: 'caseId',
  foreignField: '_id',
  justOne: true,
});

PaymentSchema.set('toObject', { virtuals: true });
PaymentSchema.set('toJSON', { virtuals: true });
