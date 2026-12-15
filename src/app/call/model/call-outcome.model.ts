import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { ApiHideProperty, ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ObjectId } from 'mongodb';
import { Document, HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

import { Case } from '@on/app/case/model/case.model';
import { RecoveryState } from '@on/app/case/types/index.interface';
import { Customer } from '@on/app/customer/model/customer.model';

import { ConversationOutcome } from '../types/index.interface';
import {
  IAlreadyPaid,
  ICallBackLater,
  ICallOutcome,
  IDebtorDisputes,
  IPartPaymentAgreed,
  IPromiseToPay,
  IRefusedToPay,
} from '../types/outcome.interface';

import { CallLog } from './call-log.model';
import { Call } from './call.model';

export type CallOutcomeDocument = HydratedDocument<CallOutcome>;

@Schema({ collection: 'call_outcomes', versionKey: false, timestamps: true })
export class CallOutcome extends Document implements ICallOutcome {
  @ApiProperty({ description: 'Case ID this outcome belongs to' })
  @Prop({ type: Types.ObjectId, ref: 'Case', required: true, index: true })
  caseId: ObjectId;

  @ApiProperty({ description: 'Call ID this outcome belongs to' })
  @Prop({ type: Types.ObjectId, ref: 'Call', required: true, index: true })
  callId: ObjectId;

  @ApiProperty({ description: 'Call log ID this outcome is linked to' })
  @Prop({ type: Types.ObjectId, ref: 'CallLog', required: true, index: true })
  callLogId: ObjectId;

  @ApiProperty({ description: 'Merchant / recovery client ID' })
  @Prop({ type: Types.ObjectId, ref: 'Merchant', required: true, index: true })
  merchantId: ObjectId;

  @ApiProperty({ description: 'Customer ID' })
  @Prop({ type: Types.ObjectId, ref: 'Customer', required: true, index: true })
  customerId: ObjectId;

  @ApiProperty({ description: 'Staff ID' })
  @Prop({ type: Types.ObjectId, ref: 'Staff', required: true, index: true })
  agentId: ObjectId;

  @ApiProperty({ enum: ConversationOutcome, description: 'Type of the call outcome' })
  @Prop({ type: String, enum: ConversationOutcome, required: true, index: true })
  outcome: ConversationOutcome;

  @ApiProperty({
    description:
      'Outcome-specific payload (shape depends on `type`: promise-to-pay, part payment, already paid, callback later, refused to pay, or debtor disputes)',
  })
  @Prop({ type: MongooseSchema.Types.Mixed, required: true })
  data: IPromiseToPay | IPartPaymentAgreed | IAlreadyPaid | ICallBackLater | IRefusedToPay | IDebtorDisputes;

  @ApiPropertyOptional({ enum: RecoveryState, description: 'Resulting recovery state for the case' })
  @Prop({ type: String, enum: RecoveryState })
  recoveryState: RecoveryState;

  @ApiProperty({ description: 'Whether this outcome has been processed downstream' })
  @Prop({ type: Boolean, default: false, index: true })
  processed: boolean;

  @ApiPropertyOptional({ description: 'When the outcome was processed' })
  @Prop({ type: Date })
  processedAt?: Date;

  @ApiPropertyOptional({ description: 'Free-form metadata (integrations, telephony, etc.)' })
  @Prop({ type: MongooseSchema.Types.Mixed, default: {} })
  meta?: Record<string, any>;

  /**
   * ATTRIBUTES
   */
  @ApiHideProperty()
  case: Case;

  @ApiHideProperty()
  call: Call;

  @ApiHideProperty()
  callLog: CallLog;

  @ApiHideProperty()
  customer: Customer;
}

export const CallOutcomeSchema = SchemaFactory.createForClass(CallOutcome);

CallOutcomeSchema.index({ callId: 1, callLogId: 1 }, { unique: true });
CallOutcomeSchema.index({ caseId: 1, createdAt: -1 });
CallOutcomeSchema.index({ agentId: 1, createdAt: -1 });
CallOutcomeSchema.index({ merchantId: 1, createdAt: -1 });
CallOutcomeSchema.index({ customerId: 1, createdAt: -1 });
CallOutcomeSchema.index({ type: 1, createdAt: -1 });
CallOutcomeSchema.index({ processed: 1, createdAt: -1 });

CallOutcomeSchema.virtual('case', {
  ref: 'Case',
  localField: 'caseId',
  foreignField: '_id',
  justOne: true,
});

CallOutcomeSchema.virtual('call', {
  ref: 'Call',
  localField: 'callId',
  foreignField: '_id',
  justOne: true,
});

CallOutcomeSchema.virtual('callLog', {
  ref: 'CallLog',
  localField: 'callLogId',
  foreignField: '_id',
  justOne: true,
});

CallOutcomeSchema.virtual('customer', {
  ref: 'Customer',
  localField: 'customerId',
  foreignField: '_id',
  justOne: true,
});

CallOutcomeSchema.set('toObject', { virtuals: true });
CallOutcomeSchema.set('toJSON', { virtuals: true });
