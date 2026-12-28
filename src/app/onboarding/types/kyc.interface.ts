import { ObjectId } from 'mongodb';

import { IKycBusiness, IKycPersonName, KycProviderName } from '@on/services/kyc/type';
import { IBaseType } from '@on/utils/types';

export enum KycType {
  NIN = 'nin',
  KYB = 'kyb',
  BVN = 'bvn',
  // selfie vs BVN photo, only used when the BVN OTP route fails
  FACE = 'face',
}

export { KycProviderName as KycProvider };

export enum KycStatus {
  PENDING = 'pending',
  VERIFIED = 'verified',
  FAILED = 'failed',
}

export type IKycVerifiedName = IKycPersonName;

export type IKycVerifiedBusiness = IKycBusiness;

export interface IMerchantKyc extends IBaseType {
  userId: ObjectId;
  merchantId?: ObjectId;
  type: KycType;
  provider: KycProviderName;
  idNumberMasked: string;
  idNumberHash: string;
  verifiedName?: IKycVerifiedName;
  verifiedBusiness?: IKycVerifiedBusiness;
  // BVN only. phone on the BVN, we send the OTP there
  linkedPhone?: string;
  // BVN only. encrypted because paga needs the actual number
  idNumberEncrypted?: string;
  status: KycStatus;
  providerReference?: string;
  failureReason?: string;
  verifiedAt?: Date;
}
