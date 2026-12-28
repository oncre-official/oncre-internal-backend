import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { AccountTier, OnboardingNextStep } from '../types/onboarding.interface';

// response shapes for swagger only, the services build the real objects

export class StepResultDTO {
  @ApiProperty({ enum: OnboardingNextStep, example: OnboardingNextStep.PIN, description: 'Screen to open next' })
  nextStep: OnboardingNextStep;
}

export class SignupResultDTO extends StepResultDTO {
  @ApiProperty({ example: 600, description: 'How long the OTP lasts' })
  expiresInSeconds: number;
}

export class VerifyPhoneResultDTO extends StepResultDTO {
  @ApiProperty({ description: 'Send as the Bearer token on the rest of the sign-up steps' })
  onboardingToken: string;

  @ApiProperty({ description: 'The deviceId the phone sent' })
  deviceId: string;
}

export class VerifiedNameDTO {
  @ApiProperty({ example: 'Ada' })
  firstName: string;

  @ApiPropertyOptional({ example: 'Ngozi' })
  middleName?: string;

  @ApiProperty({ example: 'Obi' })
  lastName: string;

  @ApiProperty({ example: 'Ada Ngozi Obi' })
  fullName: string;
}

export class NinResultDTO extends StepResultDTO {
  @ApiProperty({ type: VerifiedNameDTO, description: 'Name on the NIN record' })
  verifiedName: VerifiedNameDTO;
}

export class SessionUserDTO {
  @ApiProperty()
  _id: string;

  @ApiProperty({ example: '+234' })
  countryCode: string;

  @ApiProperty({ example: '8031234567' })
  phone: string;

  @ApiPropertyOptional()
  email?: string;
}

export class SessionMerchantDTO {
  @ApiProperty()
  _id: string;

  @ApiProperty({ description: 'OnCRE merchant number' })
  merchantId: string;

  @ApiProperty()
  name: string;

  @ApiPropertyOptional()
  storeName?: string;

  @ApiProperty()
  type: string;
}

export class MerchantSessionDTO {
  @ApiProperty({ description: 'Login token, send it as the Bearer token' })
  token: string;

  @ApiProperty({ description: 'The deviceId the phone sent' })
  deviceId: string;

  @ApiProperty({ enum: [AccountTier.BASIC, AccountTier.WALLET], description: '1 = cases only, 2 = has a wallet' })
  tier: AccountTier;

  @ApiProperty({ type: SessionUserDTO })
  user: SessionUserDTO;

  @ApiProperty({ type: SessionMerchantDTO })
  merchant: SessionMerchantDTO;
}

export class SignupCompleteResultDTO extends MerchantSessionDTO {
  @ApiProperty({ enum: OnboardingNextStep, example: OnboardingNextStep.WALLET })
  nextStep: OnboardingNextStep;
}

export class CodeSentDTO {
  @ApiProperty({ example: 600, description: 'How long the code lasts' })
  expiresInSeconds: number;
}

export class PinResetTokenDTO {
  @ApiProperty({ description: 'Send it with the new PIN to forgot-pin/reset' })
  resetToken: string;

  @ApiProperty({ example: 600 })
  expiresInSeconds: number;
}

export class BiometricChallengeResultDTO {
  @ApiProperty({ description: 'Sign it with the Face ID key on the phone' })
  challenge: string;

  @ApiProperty({ example: 120 })
  expiresInSeconds: number;
}
