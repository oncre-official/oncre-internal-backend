import { ObjectId } from 'mongodb';

import { IBaseType } from '@on/utils/types';

import { IKycVerifiedName } from './kyc.interface';

// sign-up steps in order. IDENTITY_VERIFIED means sign-up is done (tier 1)
// NAME_CONFIRMED and PROFILE_COMPLETED aren't used anymore, left here for old records
export enum OnboardingStep {
  PHONE_PENDING = 'phone_pending',
  PHONE_VERIFIED = 'phone_verified',
  NIN_VERIFIED = 'nin_verified',
  NAME_CONFIRMED = 'name_confirmed',
  PROFILE_COMPLETED = 'profile_completed',
  PIN_SET = 'pin_set',
  IDENTITY_VERIFIED = 'identity_verified',
}

export enum OnboardingNextStep {
  VERIFY_PHONE = 'verify_phone',
  NIN = 'nin',
  PIN = 'pin',
  BIOMETRIC = 'biometric',
  TERMS = 'terms',
  WALLET = 'wallet',
}

// tier 1 can only do cases. tier 2 has BVN verified and a wallet
export enum AccountTier {
  BASIC = 1,
  WALLET = 2,
}

export enum BusinessStatus {
  NOT_STARTED = 'not_started',
  COMPLETED = 'completed',
}

export enum BvnStatus {
  NOT_STARTED = 'not_started',
  SUBMITTED = 'submitted',
  VERIFIED = 'verified',
  FAILED = 'failed',
}

export enum BvnVerifiedBy {
  OTP = 'otp',
  FACE = 'face',
}

export enum FaceStatus {
  NOT_REQUIRED = 'not_required',
  AVAILABLE = 'available',
  PENDING = 'pending',
  VERIFIED = 'verified',
  FAILED = 'failed',
}

export enum WalletSetupStatus {
  NOT_STARTED = 'not_started',
  PENDING = 'pending',
  ACTIVE = 'active',
  FAILED = 'failed',
}

// which screen the app should open next
export enum ResumeStep {
  BUSINESS_DETAILS = 'business_details',
  BVN = 'bvn',
  BVN_PHONE = 'bvn_phone',
  BVN_OTP = 'bvn_otp',
  FACE = 'face',
  WALLET_PENDING = 'wallet_pending',
  NONE = 'none',
}

export interface IVerificationState {
  business: BusinessStatus;
  bvn: BvnStatus;
  bvnVerifiedBy?: BvnVerifiedBy;
  bvnPhoneMasked?: string;
  bvnOtpSentAt?: Date;
  face: FaceStatus;
  wallet: WalletSetupStatus;
}

export interface IDeclaredName {
  firstName: string;
  lastName: string;
}

export interface IBusinessProfile {
  businessName: string;
  businessType: string;
  state: string;
  cacNumber?: string;
  agentCode?: string;
}

export interface IAcceptedTerms {
  termsVersion: string;
  privacyVersion: string;
  walletTermsVersion: string;
  acceptedAt: Date;
}

export interface IMerchantOnboarding extends IBaseType {
  userId: ObjectId;
  countryCode: string;
  phone: string;
  declaredName?: IDeclaredName;
  step: OnboardingStep;
  tier: AccountTier;
  verification: IVerificationState;
  otpSendCount: number;
  otpWindowStartedAt?: Date;
  lastOtpSentAt?: Date;
  otpFailedAttempts: number;
  otpLockedUntil?: Date;
  ninFailedAttempts: number;
  ninLockedUntil?: Date;
  businessProfile?: IBusinessProfile;
  acceptedTerms?: IAcceptedTerms;
  pinFailedAttempts: number;
  pinLockedUntil?: Date;
  pinChangeRequired?: boolean;
  bvnFailedAttempts: number;
  bvnLockedUntil?: Date;
  faceFailedAttempts: number;
  faceLockedUntil?: Date;
  sessionVersion: number;
  merchantId?: ObjectId;
  completedAt?: Date;
}

export interface ISignupResult {
  nextStep: OnboardingNextStep;
  expiresInSeconds: number;
}

export interface IVerifyPhoneResult {
  nextStep: OnboardingNextStep;
  onboardingToken: string;
  deviceId: string;
}

export interface INinResult {
  nextStep: OnboardingNextStep;
  verifiedName: IKycVerifiedName;
}

export interface IStepResult {
  nextStep: OnboardingNextStep;
}

export interface IMerchantSession {
  token: string;
  deviceId: string;
  tier: AccountTier;
  user: { _id: ObjectId; countryCode: string; phone: string; email?: string };
  merchant: { _id: ObjectId; merchantId: string; name: string; storeName?: string; type: string };
}

export interface ISignupCompleteResult extends IMerchantSession {
  nextStep: OnboardingNextStep;
}

export interface ICodeSent {
  expiresInSeconds: number;
}

export interface IPinResetToken {
  resetToken: string;
  expiresInSeconds: number;
}

export interface IBiometricChallenge {
  challenge: string;
  expiresInSeconds: number;
}
