import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ObjectId } from 'mongodb';
import { Document, HydratedDocument, Types } from 'mongoose';

import { IReconciliation, ReconciliationRun, ReconciliationStatus } from '../types/wallet.interface';

export type ReconciliationDocument = HydratedDocument<Reconciliation>;

// one paga vs ledger check for a wallet
@Schema({ collection: 'reconciliations', versionKey: false, timestamps: true })
export class Reconciliation extends Document implements IReconciliation {
  @ApiProperty()
  @Prop({ type: Types.ObjectId, ref: 'Wallet', required: true })
  walletId: ObjectId;

  @ApiPropertyOptional()
  @Prop({ type: Types.ObjectId, ref: 'Merchant' })
  merchantId?: ObjectId;

  @ApiProperty({ enum: ReconciliationRun })
  @Prop({ type: String, enum: ReconciliationRun, required: true })
  run: ReconciliationRun;

  @ApiPropertyOptional({ description: 'kobo' })
  @Prop({ type: Number })
  providerBalance?: number;

  @ApiProperty({ description: 'kobo, available + locked' })
  @Prop({ type: Number, required: true })
  ledgerBalance: number;

  @ApiPropertyOptional({ description: 'kobo, provider minus ledger' })
  @Prop({ type: Number })
  difference?: number;

  @ApiProperty({ enum: ReconciliationStatus })
  @Prop({ type: String, enum: ReconciliationStatus, required: true })
  status: ReconciliationStatus;

  @ApiPropertyOptional()
  @Prop({ type: String })
  error?: string;

  @ApiPropertyOptional()
  @Prop({ type: Date })
  resolvedAt?: Date;

  @Prop({ type: Types.ObjectId, ref: 'User' })
  resolvedBy?: ObjectId;
}

export const ReconciliationSchema = SchemaFactory.createForClass(Reconciliation);

ReconciliationSchema.index({ status: 1, createdAt: -1 });
ReconciliationSchema.index({ walletId: 1, createdAt: -1 });
