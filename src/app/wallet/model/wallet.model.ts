import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ObjectId } from 'mongodb';
import { Document, HydratedDocument, Types } from 'mongoose';

import { MerchantType } from '@on/app/merchant/types/index.interface';
import { WalletProviderName } from '@on/services/wallet/type';

import {
  ILedgerMarker,
  IWallet,
  IWalletSetup,
  SystemWalletCode,
  WalletKind,
  WalletStatus,
} from '../types/wallet.interface';

export type WalletDocument = HydratedDocument<Wallet>;

@Schema({ _id: false })
export class WalletSetup implements IWalletSetup {
  @Prop({ type: String, required: true })
  firstName: string;

  @Prop({ type: String, required: true })
  lastName: string;

  @Prop({ type: String, required: true })
  phone: string;

  @Prop({ type: String })
  email?: string;

  @Prop({ type: String, required: true })
  accountName: string;

  @Prop({ type: String, select: false })
  bvnEncrypted?: string;

  @Prop({ type: Number, default: 0 })
  attempts: number;

  @Prop({ type: Date })
  nextAttemptAt?: Date;

  @Prop({ type: Date })
  claimedUntil?: Date;

  @Prop({ type: String })
  lastError?: string;
}

export const WalletSetupSchema = SchemaFactory.createForClass(WalletSetup);

// one per merchant, plus a few oncre system wallets. balances are in kobo
@Schema({ collection: 'wallets', versionKey: false, timestamps: true })
export class Wallet extends Document implements IWallet {
  @ApiProperty({ enum: WalletKind })
  @Prop({ type: String, enum: WalletKind, required: true })
  kind: WalletKind;

  // set on every merchant wallet, system wallets don't have an owner
  @ApiPropertyOptional({ enum: MerchantType, description: 'Merchant wallets only' })
  @Prop({
    type: String,
    enum: MerchantType,
    required(this: { kind?: WalletKind }) {
      return this.kind === WalletKind.MERCHANT;
    },
  })
  ownerType?: MerchantType;

  @Prop({ type: String, enum: SystemWalletCode })
  systemCode?: SystemWalletCode;

  @ApiPropertyOptional()
  @Prop({ type: Types.ObjectId, ref: 'Merchant' })
  merchantId?: ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User' })
  userId?: ObjectId;

  @Prop({ type: String, enum: WalletProviderName })
  provider?: WalletProviderName;

  // our reference for the account on paga's side
  @Prop({ type: String })
  accountReference?: string;

  @ApiPropertyOptional({ example: '2041234567' })
  @Prop({ type: String })
  accountNumber?: string;

  @ApiPropertyOptional()
  @Prop({ type: String })
  accountName?: string;

  @ApiPropertyOptional({ example: 'Paga' })
  @Prop({ type: String })
  bankName?: string;

  @ApiProperty({ enum: WalletStatus })
  @Prop({ type: String, enum: WalletStatus, required: true, default: WalletStatus.PENDING })
  status: WalletStatus;

  @ApiProperty({ example: 'NGN' })
  @Prop({ type: String, default: 'NGN' })
  currency: string;

  @ApiProperty({ description: 'kobo' })
  @Prop({ type: Number, default: 0 })
  availableBalance: number;

  @ApiProperty({ description: 'kobo' })
  @Prop({ type: Number, default: 0 })
  lockedBalance: number;

  @Prop({ type: WalletSetupSchema })
  setup?: WalletSetup;

  @Prop({ type: Date })
  activatedAt?: Date;

  @Prop({ type: Date })
  lastActivityAt?: Date;

  @Prop({ type: Date })
  lastReconciledAt?: Date;

  @Prop({ type: Boolean, default: false })
  reconcileDue?: boolean;

  @Prop({ type: Date })
  reconcileClaimedUntil?: Date;

  @Prop({ type: String })
  reconcileClaim?: string;

  @ApiProperty()
  @Prop({ type: Boolean, default: false })
  withdrawalsPaused: boolean;

  @ApiProperty({ description: 'Paid SMS alerts for money in and out' })
  @Prop({ type: Boolean, default: false })
  smsAlerts: boolean;

  // journals being posted right now. see LedgerService
  @Prop({ type: [{ journal: String, before: Number, _id: false }], select: false })
  ledgerApplied?: ILedgerMarker[];
}

export const WalletSchema = SchemaFactory.createForClass(Wallet);

// one wallet per merchant
WalletSchema.index({ merchantId: 1 }, { unique: true, partialFilterExpression: { kind: WalletKind.MERCHANT } });
WalletSchema.index({ systemCode: 1 }, { unique: true, partialFilterExpression: { kind: WalletKind.SYSTEM } });
WalletSchema.index({ accountReference: 1 }, { unique: true, sparse: true });
WalletSchema.index({ accountNumber: 1 }, { sparse: true });
// for the crons
WalletSchema.index({ status: 1, 'setup.nextAttemptAt': 1 });
WalletSchema.index({ kind: 1, status: 1, reconcileDue: 1 });
WalletSchema.index({ kind: 1, status: 1, lastReconciledAt: 1 });
