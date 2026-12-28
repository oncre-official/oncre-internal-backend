import { INamedProvider } from '../registry';

export enum KycProviderName {
  QOREID = 'qoreid',
}

export interface IKycPersonName {
  firstName: string;
  middleName?: string;
  lastName: string;
  fullName: string;
}

// no names = lookup, we just want the name on the record
// recordOnly sends the names but we do the name match ourselves
export interface INinCheckRequest {
  nin: string;
  firstName?: string;
  lastName?: string;
  recordOnly?: boolean;
}

export interface INinCheckResult {
  provider: KycProviderName;
  verified: boolean;
  name?: IKycPersonName;
  providerReference?: string;
  failureReason?: string;
}

export interface IBvnCheckRequest {
  bvn: string;
  firstName: string;
  lastName: string;
}

// verified only means the BVN exists. we confirm it's theirs later with the OTP or selfie
export interface IBvnCheckResult {
  provider: KycProviderName;
  verified: boolean;
  name?: IKycPersonName;
  // phone on the BVN, like 08012345678
  phone?: string;
  providerReference?: string;
  failureReason?: string;
}

// selfie vs the BVN photo
export interface IFaceCheckRequest {
  // the merchant taking the selfie, so a passed check is only reused for them
  userId: string;
  bvn: string;
  // base64 without the data: prefix
  selfie: string;
}

export interface IFaceCheckResult {
  provider: KycProviderName;
  verified: boolean;
  score?: number;
  providerReference?: string;
  failureReason?: string;
}

export interface IKycBusiness {
  legalName: string;
  registrationNumber: string;
}

export interface IBusinessCheckRequest {
  regNumber: string;
}

export interface IBusinessCheckResult {
  provider: KycProviderName;
  verified: boolean;
  business?: IKycBusiness;
  providerReference?: string;
  failureReason?: string;
}

export interface IKycProvider extends INamedProvider<KycProviderName> {
  verifyNin(request: INinCheckRequest): Promise<INinCheckResult>;
  verifyBusiness(request: IBusinessCheckRequest): Promise<IBusinessCheckResult>;
  verifyBvn(request: IBvnCheckRequest): Promise<IBvnCheckResult>;
  verifyFace(request: IFaceCheckRequest): Promise<IFaceCheckResult>;
}

export const KYC_ADAPTERS = Symbol('KYC_ADAPTERS');
