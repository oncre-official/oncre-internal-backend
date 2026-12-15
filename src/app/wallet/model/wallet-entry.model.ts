import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ObjectId } from 'mongodb';
import { Document, HydratedDocument, Types } from 'mongoose';

import { EntryDirection, EntryType, IWalletEntry } from '../types/wallet.interface';

export type WalletEntryDocument = HydratedDocument<WalletEntry>;

// ledger lines. never update or delete these
@Schema({ collection: 'wallet_entries', versionKey: false, timestamps: { createdAt: true, updatedAt: false } })
export class WalletEntry extends Document implements IWalletEntry {
  @ApiProperty()
  @Prop({ type: String, required: true })
  journalId: string;

  @Prop({ type: Number, required: true })
  line: number;

  @ApiProperty()
  @Prop({ type: Types.ObjectId, ref: 'Wallet', required: true })
  walletId: ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Merchant' })
  merchantId?: ObjectId;

  @ApiProperty({ enum: EntryType })
  @Prop({ type: String, enum: EntryType, required: true })
  type: EntryType;

  @ApiProperty({ enum: EntryDirection })
  @Prop({ type: String, enum: EntryDirection, required: true })
  direction: EntryDirection;

  @ApiProperty({ description: 'kobo' })
  @Prop({ type: Number, required: true, min: 1 })
  amount: number;

  @ApiProperty({ description: 'kobo' })
  @Prop({ type: Number, required: true })
  balanceBefore: number;

  @ApiProperty({ description: 'kobo' })
  @Prop({ type: Number, required: true })
  balanceAfter: number;

  @ApiProperty()
  @Prop({ type: String, required: true })
  narration: string;

  @ApiPropertyOptional()
  @Prop({ type: Types.ObjectId, ref: 'Case' })
  caseId?: ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'PaymentRequest' })
  paymentRequestId?: ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'IncomingPayment' })
  incomingPaymentId?: ObjectId;

  @ApiPropertyOptional()
  @Prop({ type: String })
  counterpartyName?: string;

  @ApiPropertyOptional()
  @Prop({ type: Boolean })
  nameMatched?: boolean;

  @Prop({ type: String })
  providerReference?: string;

  @Prop({ type: Types.ObjectId, ref: 'Withdrawal' })
  withdrawalId?: ObjectId;
}

export const WalletEntrySchema = SchemaFactory.createForClass(WalletEntry);

// stops the same journal being posted twice
WalletEntrySchema.index({ journalId: 1, line: 1 }, { unique: true });
// wallet history, newest first
WalletEntrySchema.index({ walletId: 1, createdAt: -1 });
// history filtered by type
WalletEntrySchema.index({ walletId: 1, type: 1, createdAt: -1 });
WalletEntrySchema.index({ caseId: 1 }, { sparse: true });
