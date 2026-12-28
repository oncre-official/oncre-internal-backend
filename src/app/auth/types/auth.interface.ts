import type { MerchantOnboardingDocument } from '@on/app/onboarding/model/merchant-onboarding.model';
import { User, UserDocument } from '@on/app/user/model/user.model';

export interface ISharedAuth {
  value: string;
}

export interface ILogin extends ISharedAuth {
  password: string;
}

export interface IResetPassword extends ISharedAuth {
  otp: string;
  newPassword: string;
}

export interface IVerifyOtp extends ISharedAuth {
  otp: string;
}

export interface IUserToken {
  user: User;
  token: string;
}

// sv and did are only on merchant tokens
export interface IJwtPayload {
  _id: string;
  // session version, a PIN reset bumps it
  sv?: number;
  // device id we gave the phone
  did?: string;
}

// request.user. for merchant tokens JwtStrategy also adds these (not saved on the user)
export type IAuthUser = UserDocument & {
  deviceId?: string;
  merchantOnboarding?: MerchantOnboardingDocument;
};
