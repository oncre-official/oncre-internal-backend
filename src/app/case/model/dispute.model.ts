import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { ApiHideProperty, ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ObjectId } from 'mongodb';
import { Document, HydratedDocument } from 'mongoose';
import { Types } from 'mongoose';

import { Customer } from '@on/app/customer/model/customer.model';
import { Merchant } from '@on/app/merchant/model/merchant.model';

import { DisputeStatus, IDispute } from '../types/dispute.interface';

import { Case } from './case.model';

export type DisputeDocument = HydratedDocument<Dispute>;

@Schema({ collection: 'disputes', versionKey: false, timestamps: true })
export class Dispute extends Document implements IDispute {
  @ApiProperty({ description: 'Case ID' })
  @Prop({ type: Types.ObjectId, ref: 'Case', required: true })
  caseId: ObjectId;

  @ApiProperty({ description: 'Call ID' })
  @Prop({ type: Types.ObjectId, ref: 'Call', required: true })
  callId: ObjectId;

  @ApiProperty({ description: 'Merchant ID' })
  @Prop({ type: Types.ObjectId, ref: 'Merchant', required: true })
  merchantId: ObjectId;

  @ApiProperty({ description: 'Customer ID' })
  @Prop({ type: Types.ObjectId, ref: 'Customer', required: true })
  customerId: ObjectId;

  @ApiProperty({ description: 'Call outcome ID' })
  @Prop({ type: Types.ObjectId, ref: 'CallOutcome', required: true })
  outcomeId: ObjectId;

  @ApiProperty({ type: String })
  @Prop({ type: String, required: true })
  note: string;

  @ApiProperty({ type: Number, minimum: 0 })
  @Prop({ type: Number })
  disputedAmount: number;

  @ApiProperty({ enum: DisputeStatus })
  @Prop({ type: String, enum: DisputeStatus, required: true })
  status: DisputeStatus;

  @ApiPropertyOptional({ type: Date })
  @Prop({ type: Date })
  resolvedAt: Date;

  @ApiPropertyOptional({ type: Date })
  @Prop({ type: Date })
  escalatedAt: Date;

  @ApiPropertyOptional({ type: String })
  @Prop({ type: Types.ObjectId, ref: 'User' })
  resolvedBy: ObjectId;

  @ApiPropertyOptional({ type: String })
  @Prop({ type: Types.ObjectId, ref: 'User' })
  escalatedBy: ObjectId;

  /**
   * ATTRIBUTES
   */
  @ApiHideProperty()
  case: Case;

  @ApiHideProperty()
  merchant: Merchant;

  @ApiHideProperty()
  customer: Customer;
}

export const DisputeSchema = SchemaFactory.createForClass(Dispute);

DisputeSchema.index({ caseId: 1 });
DisputeSchema.index({ callId: 1 });
DisputeSchema.index({ merchantId: 1 });
DisputeSchema.index({ customerId: 1 });
DisputeSchema.index({ outcomeId: 1 });
DisputeSchema.index({ status: 1 });
DisputeSchema.index({ caseId: 1, status: 1 });
DisputeSchema.index({ status: 1, escalatedAt: 1 });
DisputeSchema.index({ status: 1, resolvedAt: 1 });

DisputeSchema.virtual('case', {
  ref: 'Case',
  localField: 'caseId',
  foreignField: '_id',
  justOne: true,
});

DisputeSchema.virtual('merchant', {
  ref: 'Merchant',
  localField: 'merchantId',
  foreignField: '_id',
  justOne: true,
});

DisputeSchema.virtual('customer', {
  ref: 'Customer',
  localField: 'customerId',
  foreignField: '_id',
  justOne: true,
});

DisputeSchema.set('toObject', { virtuals: true });
DisputeSchema.set('toJSON', { virtuals: true });
