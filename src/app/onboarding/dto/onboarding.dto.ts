import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Equals, IsBoolean, IsEmail, IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

const NAME_RULE = /^[A-Za-z][A-Za-z' -]*$/;

// the phone's own id, e.g. getUniqueId() from react-native-device-info
const DEVICE_ID_HELP = "The phone's device ID (getUniqueId() from react-native-device-info)";
const DEVICE_ID_EXAMPLE = 'a3f9c2e1b7d04e55';

export class ResendOtpDto {
  @ApiProperty({ description: 'Phone number of the merchant', example: '08012345678' })
  @IsString()
  @IsNotEmpty()
  @Matches(/^\+?[0-9\s-]{10,16}$/, { message: 'phone must be a valid phone number' })
  phone: string;
}

export class MerchantSignupDto extends ResendOtpDto {
  @ApiProperty({ description: 'As written on the NIN', example: 'Chinedu' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  @Matches(NAME_RULE, { message: 'firstName can only contain letters' })
  firstName: string;

  @ApiProperty({ description: 'As written on the NIN', example: 'Okafor' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  @Matches(NAME_RULE, { message: 'lastName can only contain letters' })
  lastName: string;
}

export class VerifyMerchantPhoneDto extends ResendOtpDto {
  @ApiProperty({ description: 'Six-digit code sent by SMS', example: '482913' })
  @IsString()
  @Matches(/^\d{6}$/, { message: 'otp must be 6 digits' })
  otp: string;

  @ApiProperty({ description: DEVICE_ID_HELP, example: DEVICE_ID_EXAMPLE })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  deviceId: string;

  @ApiPropertyOptional({ example: 'ios' })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  platform?: string;

  @ApiPropertyOptional({ example: 'iPhone 14' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  deviceName?: string;
}

export class VerifyNinDto {
  @ApiProperty({ description: 'National Identification Number (11 digits)', example: '12345678901' })
  @IsString()
  @Matches(/^\d{11}$/, { message: 'nin must be 11 digits' })
  nin: string;
}

const PIN_RULE = /^\d{6}$/;
const PHONE_RULE = /^\+?[0-9\s-]{10,16}$/;

export class BusinessProfileDto {
  @ApiProperty({ example: 'Mama Amaka Provisions' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  businessName: string;

  @ApiProperty({ example: 'Wholesale' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  businessType: string;

  @ApiProperty({ example: 'Lagos' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  state: string;

  @ApiPropertyOptional({ description: 'Only if the business is registered', example: 'RC123456' })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  cacNumber?: string;

  @ApiPropertyOptional({ description: 'OnCRE agent code', example: 'AGT-001' })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  agentCode?: string;

  @ApiPropertyOptional({ description: 'Can be used to sign in', example: 'amaka@mail.com' })
  @IsOptional()
  @IsEmail()
  email?: string;
}

export class SetPinDto {
  @ApiProperty({ description: '6-digit PIN', example: '482913' })
  @IsString()
  @Matches(PIN_RULE, { message: 'pin must be 6 digits' })
  pin: string;
}

export class AcceptTermsDto {
  @ApiProperty({ example: '1.0' })
  @IsString()
  @IsNotEmpty()
  termsVersion: string;

  @ApiProperty({ example: '1.0' })
  @IsString()
  @IsNotEmpty()
  privacyVersion: string;

  @ApiProperty({ example: '1.0' })
  @IsString()
  @IsNotEmpty()
  walletTermsVersion: string;

  @ApiProperty({ description: DEVICE_ID_HELP, example: DEVICE_ID_EXAMPLE })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  deviceId: string;
}

export class EnableBiometricDto {
  @ApiProperty({ description: DEVICE_ID_HELP, example: DEVICE_ID_EXAMPLE })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  deviceId: string;

  @ApiProperty({ description: 'Public key from the phone (PEM or base64 DER)' })
  @IsString()
  @IsNotEmpty()
  publicKey: string;

  @ApiPropertyOptional({ example: 'ios' })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  platform?: string;

  @ApiPropertyOptional({ example: 'iPhone 14' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  deviceName?: string;
}

export class SignInDto {
  @ApiProperty({ description: 'Phone number or email', example: '08012345678' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  login: string;

  @ApiProperty({ example: '482913' })
  @IsString()
  @Matches(PIN_RULE, { message: 'pin must be 6 digits' })
  pin: string;

  @ApiProperty({ description: DEVICE_ID_HELP, example: DEVICE_ID_EXAMPLE })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  deviceId: string;

  @ApiPropertyOptional({ example: 'ios' })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  platform?: string;

  @ApiPropertyOptional({ example: 'iPhone 14' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  deviceName?: string;
}

export class BiometricChallengeDto {
  @ApiProperty({ description: 'Phone number or email', example: '08012345678' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  login: string;

  @ApiProperty({ description: DEVICE_ID_HELP, example: DEVICE_ID_EXAMPLE })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  deviceId: string;
}

export class BiometricSignInDto extends BiometricChallengeDto {
  @ApiProperty({ description: 'The challenge from /signin/challenge' })
  @IsString()
  @IsNotEmpty()
  challenge: string;

  @ApiProperty({ description: 'Challenge signed with the private key on the phone (base64)' })
  @IsString()
  @IsNotEmpty()
  signature: string;
}

export class ForgotPinDto {
  @ApiProperty({ description: 'Phone number on the OnCRE account', example: '08012345678' })
  @IsString()
  @IsNotEmpty()
  @Matches(PHONE_RULE, { message: 'phone must be a valid phone number' })
  phone: string;
}

export class VerifyForgotPinDto extends ForgotPinDto {
  @ApiProperty({ example: '482913' })
  @IsString()
  @Matches(/^\d{6}$/, { message: 'otp must be 6 digits' })
  otp: string;
}

export class ResetPinDto {
  @ApiProperty({ description: 'resetToken from /forgot-pin/verify' })
  @IsString()
  @IsNotEmpty()
  resetToken: string;

  @ApiProperty({ example: '482913' })
  @IsString()
  @Matches(PIN_RULE, { message: 'pin must be 6 digits' })
  pin: string;

  @ApiProperty({ description: DEVICE_ID_HELP, example: DEVICE_ID_EXAMPLE })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  deviceId: string;
}

export class CreatePinDto extends VerifyForgotPinDto {
  @ApiProperty({ example: '482913' })
  @IsString()
  @Matches(PIN_RULE, { message: 'pin must be 6 digits' })
  pin: string;

  @ApiProperty({ description: DEVICE_ID_HELP, example: DEVICE_ID_EXAMPLE })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  deviceId: string;
}

export class SubmitBvnDto {
  @ApiProperty({ description: 'Bank Verification Number (11 digits)', example: '22123456789' })
  @IsString()
  @Matches(/^\d{11}$/, { message: 'Enter a valid 11-digit BVN.' })
  bvn: string;

  @ApiProperty({ description: 'Merchant agreed that OnCRE can verify the BVN', example: true })
  @IsBoolean()
  @Equals(true, { message: 'Please agree to the BVN check to continue.' })
  consent: boolean;
}

export class VerifyBvnOtpDto {
  @ApiProperty({ description: 'Code sent to the phone registered on the BVN', example: '482913' })
  @IsString()
  @Matches(/^\d{6}$/, { message: 'otp must be 6 digits' })
  otp: string;
}

export class FaceCheckDto {
  @ApiProperty({ description: 'Selfie as base64 (JPEG/PNG, no data: prefix, max ~5MB)' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(7_000_000)
  selfie: string;
}

export class PushTokenDto {
  @ApiProperty({ description: DEVICE_ID_HELP, example: DEVICE_ID_EXAMPLE })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  deviceId: string;

  @ApiProperty({ description: 'Firebase push token from the phone' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(4096)
  pushToken: string;
}

export class SignOutDto {
  @ApiProperty({ description: DEVICE_ID_HELP, example: DEVICE_ID_EXAMPLE })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  deviceId: string;
}
