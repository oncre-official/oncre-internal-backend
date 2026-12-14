import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ObjectId } from 'mongodb';
import { Document, HydratedDocument, Types } from 'mongoose';

import {
  AccountTier,
  BusinessStatus,
  BvnStatus,
  BvnVerifiedBy,
  FaceStatus,
  IAcceptedTerms,
  IBusinessProfile,
  IDeclaredName,
  IMerchantOnboarding,
  IVerificationState,
  OnboardingStep,
  WalletSetupStatus,
} from '../types/onboarding.interface';

export type MerchantOnboardingDocument = HydratedDocument<MerchantOnboarding>;

@Schema({ _id: false })
export class BusinessProfile implements IBusinessProfile {
  @ApiProperty({ example: 'Mama Amaka Provisions' })
  @Prop({ type: String, required: true })
  businessName: string;

  @ApiProperty({ example: 'Wholesale' })
  @Prop({ type: String, required: true })
  businessType: string;

  @ApiProperty({ example: 'Lagos' })
  @Prop({ type: String, required: true })
  state: string;

  @ApiPropertyOptional()
  @Prop({ type: String })
  cacNumber?: string;

  @ApiPropertyOptional()
  @Prop({ type: String })
  agentCode?: string;
}

export const BusinessProfileSchema = SchemaFactory.createForClass(BusinessProfile);

@Schema({ _id: false })
export class AcceptedTerms implements IAcceptedTerms {
  @ApiProperty()
  @Prop({ type: String, required: true })
  termsVersion: string;

  @ApiProperty()
  @Prop({ type: String, required: true })
  privacyVersion: string;

  @ApiProperty()
  @Prop({ type: String, required: true })
  walletTermsVersion: string;

  @ApiProperty()
  @Prop({ type: Date, required: true })
  acceptedAt: Date;
}

export const AcceptedTermsSchema = SchemaFactory.createForClass(AcceptedTerms);

// what they typed on the sign-up screen, we check it against the NIN
@Schema({ _id: false })
export class DeclaredName implements IDeclaredName {
  @ApiProperty({ example: 'Chinedu' })
  @Prop({ type: String, required: true })
  firstName: string;

  @ApiProperty({ example: 'Okafor' })
  @Prop({ type: String, required: true })
  lastName: string;
}

export const DeclaredNameSchema = SchemaFactory.createForClass(DeclaredName);

// status of each step only. attempts and provider responses go in merchant_kyc so this stays small
@Schema({ _id: false })
export class VerificationState implements IVerificationState {
  @ApiProperty({ enum: BusinessStatus })
  @Prop({ type: String, enum: BusinessStatus, default: BusinessStatus.NOT_STARTED })
  business: BusinessStatus;

  @ApiProperty({ enum: BvnStatus })
  @Prop({ type: String, enum: BvnStatus, default: BvnStatus.NOT_STARTED })
  bvn: BvnStatus;

  @ApiPropertyOptional({ enum: BvnVerifiedBy })
  @Prop({ type: String, enum: BvnVerifiedBy })
  bvnVerifiedBy?: BvnVerifiedBy;

  @ApiPropertyOptional({ example: '080****4821' })
  @Prop({ type: String })
  bvnPhoneMasked?: string;

  @Prop({ type: Date })
  bvnOtpSentAt?: Date;

  @ApiProperty({ enum: FaceStatus })
  @Prop({ type: String, enum: FaceStatus, default: FaceStatus.NOT_REQUIRED })
  face: FaceStatus;

  @ApiProperty({ enum: WalletSetupStatus })
  @Prop({ type: String, enum: WalletSetupStatus, default: WalletSetupStatus.NOT_STARTED })
  wallet: WalletSetupStatus;
}

export const VerificationStateSchema = SchemaFactory.createForClass(VerificationState);

@Schema({ collection: 'merchant_onboarding', versionKey: false, timestamps: true })
export class MerchantOnboarding extends Document implements IMerchantOnboarding {
  @ApiProperty()
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, unique: true })
  userId: ObjectId;

  @ApiProperty()
  @Prop({ type: String, required: true })
  countryCode: string;

  @ApiProperty()
  @Prop({ type: String, required: true })
  phone: string;

  @ApiPropertyOptional({ type: () => DeclaredName })
  @Prop({ type: DeclaredNameSchema })
  declaredName?: DeclaredName;

  @ApiProperty({ enum: OnboardingStep })
  @Prop({ type: String, enum: OnboardingStep, required: true, default: OnboardingStep.PHONE_PENDING })
  step: OnboardingStep;

  @ApiProperty({ enum: AccountTier })
  @Prop({ type: Number, enum: AccountTier, default: AccountTier.BASIC })
  tier: AccountTier;

  @ApiProperty({ type: () => VerificationState })
  @Prop({ type: VerificationStateSchema, default: () => ({}) })
  verification: VerificationState;

  @Prop({ type: Number, default: 0 })
  otpSendCount: number;

  @Prop({ type: Date })
  otpWindowStartedAt?: Date;

  @Prop({ type: Date })
  lastOtpSentAt?: Date;

  @Prop({ type: Number, default: 0 })
  otpFailedAttempts: number;

  @Prop({ type: Date })
  otpLockedUntil?: Date;

  @Prop({ type: Number, default: 0 })
  ninFailedAttempts: number;

  @Prop({ type: Date })
  ninLockedUntil?: Date;

  @ApiPropertyOptional({ type: () => BusinessProfile })
  @Prop({ type: BusinessProfileSchema })
  businessProfile?: BusinessProfile;

  @ApiPropertyOptional({ type: () => AcceptedTerms })
  @Prop({ type: AcceptedTermsSchema })
  acceptedTerms?: AcceptedTerms;

  @Prop({ type: Number, default: 0 })
  pinFailedAttempts: number;

  @Prop({ type: Date })
  pinLockedUntil?: Date;

  // set after the 2nd lock. they can't use the PIN again until they change it
  @Prop({ type: Boolean, default: false })
  pinChangeRequired?: boolean;

  @Prop({ type: Number, default: 0 })
  bvnFailedAttempts: number;

  @Prop({ type: Date })
  bvnLockedUntil?: Date;

  @Prop({ type: Number, default: 0 })
  faceFailedAttempts: number;

  @Prop({ type: Date })
  faceLockedUntil?: Date;

  // bumped on PIN reset so older login tokens stop working
  @Prop({ type: Number, default: 0 })
  sessionVersion: number;

  @ApiPropertyOptional()
  @Prop({ type: Types.ObjectId, ref: 'Merchant' })
  merchantId?: ObjectId;

  @ApiPropertyOptional()
  @Prop({ type: Date })
  completedAt?: Date;
}

export const MerchantOnboardingSchema = SchemaFactory.createForClass(MerchantOnboarding);

MerchantOnboardingSchema.index({ countryCode: 1, phone: 1 });
// for admin reports (tier 1 vs tier 2 counts)
MerchantOnboardingSchema.index({ tier: 1, createdAt: -1 });
