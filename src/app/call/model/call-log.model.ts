import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { ApiHideProperty, ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ObjectId } from 'mongodb';
import { Document, HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

import { Case } from '@on/app/case/model/case.model';
import { Customer } from '@on/app/customer/model/customer.model';

import { CallDisposition } from '../types/index.interface';
import { ICallLog } from '../types/log.interface';

import { CallOutcome } from './call-outcome.model';
import { Call } from './call.model';

import type { ISwitchedOffDetails, IWrongNumberDetails } from '../types/log.interface';

export type CallLogDocument = HydratedDocument<CallLog>;

@Schema({ collection: 'call_logs', versionKey: false, timestamps: true })
export class CallLog extends Document implements ICallLog {
  @ApiProperty({ description: 'Case ID this call belongs to' })
  @Prop({ type: Types.ObjectId, ref: 'Case', required: true, index: true })
  caseId: ObjectId;

  @ApiProperty({ description: 'Call ID this call belongs to' })
  @Prop({ type: Types.ObjectId, ref: 'Call', required: true, index: true })
  callId: ObjectId;

  @ApiProperty({ description: 'Merchant / recovery client ID' })
  @Prop({ type: Types.ObjectId, ref: 'Merchant', required: true, index: true })
  merchantId: ObjectId;

  @ApiProperty({ description: 'Customer ID' })
  @Prop({ type: Types.ObjectId, ref: 'Customer', required: true, index: true })
  customerId: ObjectId;

  @ApiProperty({ description: 'Staff ID' })
  @Prop({ type: Types.ObjectId, ref: 'Staff', required: true, index: true })
  agentId: ObjectId;

  @ApiProperty()
  @Prop({ type: Number, required: false })
  attemptNumber: number;

  @ApiProperty({ description: 'Recovery day number (e.g. 1, 3, 7, 14...)' })
  @Prop({ type: Number, required: false, min: 0 })
  day: number;

  @ApiPropertyOptional({ enum: CallDisposition, description: 'Outcome of the call (if completed)' })
  @Prop({ type: String, enum: CallDisposition })
  disposition: CallDisposition;

  @ApiPropertyOptional({ description: 'Whether the customer identity was confirmed' })
  @Prop({ type: Boolean })
  identityConfirmed: boolean;

  @ApiPropertyOptional({ description: 'Reason nothing was agreed' })
  @Prop({ type: String, trim: true })
  reasonNothingAgreed: string;

  @ApiPropertyOptional({ description: 'Details when the phone is switched off' })
  @Prop({ type: MongooseSchema.Types.Mixed })
  switchedOffDetails: ISwitchedOffDetails;

  @ApiPropertyOptional({ description: 'Details when the number is incorrect' })
  @Prop({ type: MongooseSchema.Types.Mixed })
  wrongNumberDetails: IWrongNumberDetails;

  @ApiPropertyOptional({ description: 'Agent notes' })
  @Prop({ type: String, trim: true })
  note: string;

  @ApiPropertyOptional({ description: 'When the call log was attempted' })
  @Prop({ type: Date })
  attemptedAt: Date;

  @ApiPropertyOptional({ description: 'Free-form metadata (telephony, disposition, etc.)' })
  @Prop({ type: MongooseSchema.Types.Mixed, default: {} })
  meta: Record<string, any>;

  /**
   * ATTRIBUTES
   */
  @ApiHideProperty()
  case: Case;

  @ApiHideProperty()
  call: Call;

  @ApiHideProperty()
  customer: Customer;

  @ApiHideProperty()
  outcome: CallOutcome;
}

export const CallLogSchema = SchemaFactory.createForClass(CallLog);

CallLogSchema.index({ caseId: 1, createdAt: -1 });
CallLogSchema.index({ agentId: 1, createdAt: -1 });
CallLogSchema.index({ merchantId: 1, createdAt: -1 });

CallLogSchema.virtual('case', {
  ref: 'Case',
  localField: 'caseId',
  foreignField: '_id',
  justOne: true,
});

CallLogSchema.virtual('call', {
  ref: 'Call',
  localField: 'callId',
  foreignField: '_id',
  justOne: true,
});

CallLogSchema.virtual('customer', {
  ref: 'Customer',
  localField: 'customerId',
  foreignField: '_id',
  justOne: true,
});

CallLogSchema.virtual('outcome', {
  ref: 'CallOutcome',
  localField: '_id',
  foreignField: 'callLogId',
  justOne: true,
});

CallLogSchema.set('toObject', { virtuals: true });
CallLogSchema.set('toJSON', { virtuals: true });
