import { Body, Controller, Delete, Param, Post, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { ApiErrorCodes, ApiErrors, ApiOkData } from '@on/decorators/api-response.decorator';
import { Roles } from '@on/decorators/roles.decorator';
import { User } from '@on/decorators/user.decorator';
import { ErrorResponse, JsonResponse } from '@on/handlers/responses';
import { ResponseDTO } from '@on/utils/types';

import { JwtAuthGuard } from '../auth/guard/auth.guard';
import { RateLimit, RateLimitGuard } from '../auth/guard/rate-limit.guard';
import { RoleGuard } from '../auth/guard/role.guard';

import {
  AcceptTermsDto,
  BiometricChallengeDto,
  BiometricSignInDto,
  CreatePinDto,
  EnableBiometricDto,
  ForgotPinDto,
  MerchantSignupDto,
  PushTokenDto,
  ResendOtpDto,
  ResetPinDto,
  SetPinDto,
  SignInDto,
  SignOutDto,
  VerifyForgotPinDto,
  VerifyMerchantPhoneDto,
  VerifyNinDto,
} from './dto/onboarding.dto';
import {
  BiometricChallengeResultDTO,
  CodeSentDTO,
  MerchantSessionDTO,
  NinResultDTO,
  PinResetTokenDTO,
  SignupCompleteResultDTO,
  SignupResultDTO,
  StepResultDTO,
  VerifyPhoneResultDTO,
} from './dto/onboarding.response';
import { OnboardingGuard } from './guard/onboarding.guard';
import { OnboardingService } from './onboarding.service';

import type { UserDocument } from '../user/model/user.model';
import type { Request, Response } from 'express';

@ApiTags('Merchant Onboarding')
@ApiErrors({ rateLimited: true })
@UseGuards(RateLimitGuard)
@Controller('auth/merchant')
export class MerchantSignupController {
  constructor(private readonly onboardingService: OnboardingService) {}

  @ApiOperation({
    summary: 'Merchant sign-up',
    description:
      'First name, last name and phone. Sends an OTP. The names are checked against the NIN later. Limit: 20 every 10 minutes per IP address.',
  })
  @ApiOkData(SignupResultDTO, 'OTP sent')
  @ApiErrorCodes({
    ACCOUNT_EXISTS: 'phone already has an account, nextStep sign_in',
  })
  @RateLimit(20, 600)
  @Post('signup')
  async signup(@Body() payload: MerchantSignupDto, @Res() res: Response, @Req() req: Request): Promise<ResponseDTO> {
    try {
      return JsonResponse(res, await this.onboardingService.signup(payload));
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiOperation({
    summary: 'Resend sign-up OTP',
    description: 'One a minute, five an hour. Limit: 20 every 10 minutes per IP address.',
  })
  @ApiOkData(SignupResultDTO, 'OTP sent')
  @RateLimit(20, 600)
  @Post('resend-otp')
  async resendOtp(@Body() payload: ResendOtpDto, @Res() res: Response, @Req() req: Request): Promise<ResponseDTO> {
    try {
      return JsonResponse(res, await this.onboardingService.resendOtp(payload));
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiOperation({
    summary: 'Verify merchant phone',
    description:
      "Check the OTP (3 wrong codes -> 15 minute wait). Send the phone's own deviceId. Returns the onboarding " +
      'token (Bearer token for the sign-up steps) and the next step.',
  })
  @ApiOkData(VerifyPhoneResultDTO, 'Phone verified')
  @Post('verify-phone')
  async verifyPhone(
    @Body() payload: VerifyMerchantPhoneDto,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<ResponseDTO> {
    try {
      return JsonResponse(res, await this.onboardingService.verifyPhone(payload));
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiOperation({
    summary: 'Sign in with PIN',
    description:
      "Phone number or email + PIN + the phone's deviceId. " +
      '3rd wrong PIN -> 15 min wait, 5th -> 15 min wait, then the PIN must be changed (forgot PIN).',
  })
  @ApiOkData(MerchantSessionDTO, 'Signed in')
  @ApiErrorCodes({
    PIN_LOCKED: 'too many wrong PINs, wait (nextStep forgot_pin after the 5th)',
    PIN_CHANGE_REQUIRED: 'PIN must be changed through forgot PIN, nextStep forgot_pin',
    SIGNUP_INCOMPLETE: 'sign-up was not finished, nextStep signup (the OTP there resumes at the step they stopped)',
  })
  @Post('signin')
  async signIn(@Body() payload: SignInDto, @Res() res: Response, @Req() req: Request): Promise<ResponseDTO> {
    try {
      return JsonResponse(res, await this.onboardingService.signIn(payload));
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiOperation({ summary: 'Face ID challenge', description: 'Returns a one-time challenge for the phone to sign.' })
  @ApiOkData(BiometricChallengeResultDTO, 'Challenge created')
  @Post('signin/challenge')
  async biometricChallenge(
    @Body() payload: BiometricChallengeDto,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<ResponseDTO> {
    try {
      return JsonResponse(res, await this.onboardingService.biometricChallenge(payload));
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiOperation({ summary: 'Sign in with Face ID', description: 'Send the challenge signed by the phone.' })
  @ApiOkData(MerchantSessionDTO, 'Signed in')
  @Post('signin/biometric')
  async biometricSignIn(
    @Body() payload: BiometricSignInDto,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<ResponseDTO> {
    try {
      return JsonResponse(res, await this.onboardingService.biometricSignIn(payload));
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiOperation({
    summary: 'Create PIN',
    description:
      'For accounts made before PIN sign-in. Sends a code to the phone. Limit: 20 every 10 minutes per IP address.',
  })
  @ApiOkData(CodeSentDTO, 'Code sent')
  @RateLimit(20, 600)
  @Post('create-pin')
  async createPinCode(@Body() payload: ForgotPinDto, @Res() res: Response, @Req() req: Request): Promise<ResponseDTO> {
    try {
      return JsonResponse(res, await this.onboardingService.createPinCode(payload));
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiOperation({ summary: 'Verify code and create PIN', description: 'Saves the PIN and signs the merchant in.' })
  @ApiOkData(MerchantSessionDTO, 'PIN created and signed in')
  @Post('create-pin/verify')
  async createPin(@Body() payload: CreatePinDto, @Res() res: Response, @Req() req: Request): Promise<ResponseDTO> {
    try {
      return JsonResponse(res, await this.onboardingService.createPin(payload));
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiOperation({
    summary: 'Forgot PIN',
    description:
      'Sends a reset code. Same reply whether or not the number has an account. Limit: 20 every 10 minutes per IP address.',
  })
  @ApiOkData(CodeSentDTO, 'Code sent')
  @RateLimit(20, 600)
  @Post('forgot-pin')
  async forgotPin(@Body() payload: ForgotPinDto, @Res() res: Response, @Req() req: Request): Promise<ResponseDTO> {
    try {
      return JsonResponse(res, await this.onboardingService.forgotPin(payload));
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiOperation({ summary: 'Verify forgot PIN code', description: 'Returns a reset token (10 minutes).' })
  @ApiOkData(PinResetTokenDTO, 'Code verified')
  @Post('forgot-pin/verify')
  async verifyForgotPin(
    @Body() payload: VerifyForgotPinDto,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<ResponseDTO> {
    try {
      return JsonResponse(res, await this.onboardingService.verifyForgotPin(payload));
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiOperation({
    summary: 'Reset PIN',
    description: 'Sets the new PIN, signs out other sessions and turns off Face ID on other phones.',
  })
  @ApiOkData(MerchantSessionDTO, 'PIN changed and signed in')
  @Post('forgot-pin/reset')
  async resetPin(@Body() payload: ResetPinDto, @Res() res: Response, @Req() req: Request): Promise<ResponseDTO> {
    try {
      return JsonResponse(res, await this.onboardingService.resetPin(payload));
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }
}

@ApiTags('Merchant Onboarding')
@ApiErrors({ auth: true })
@ApiBearerAuth()
@UseGuards(OnboardingGuard)
@Controller('merchant/kyc')
export class MerchantKycController {
  constructor(private readonly onboardingService: OnboardingService) {}

  @ApiOperation({
    summary: 'Verify NIN',
    description:
      'NIN only; the names from sign-up are added by the server. Name must match the NIN or it is refused ' +
      '(code NAME_MISMATCH). 3 failures -> 15 minute wait. Needs the onboarding token.',
  })
  @ApiOkData(NinResultDTO, 'NIN verified')
  @ApiErrorCodes({
    NAME_MISMATCH: 'sign-up names do not match the NIN, nextStep signup',
    NIN_IN_USE: 'NIN is on another account, nextStep sign_in',
  })
  @Post('nin')
  async verifyNin(
    @Body() payload: VerifyNinDto,
    @User() user: UserDocument,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<ResponseDTO> {
    try {
      return JsonResponse(res, await this.onboardingService.verifyNin(user, payload));
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }
}

@ApiTags('Merchant Onboarding')
@ApiErrors({ auth: true })
@ApiBearerAuth()
@UseGuards(OnboardingGuard)
@Controller('merchant/onboarding')
export class MerchantOnboardingController {
  constructor(private readonly onboardingService: OnboardingService) {}

  @ApiOperation({ summary: 'Create PIN', description: 'Any 6 digits. The confirm entry is checked on the phone.' })
  @ApiOkData(StepResultDTO, 'PIN created')
  @Post('pin')
  async setPin(
    @Body() payload: SetPinDto,
    @User() user: UserDocument,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<ResponseDTO> {
    try {
      return JsonResponse(res, await this.onboardingService.setPin(user, payload));
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiOperation({
    summary: 'Turn on Face ID',
    description: '"Do you want to set up Face ID?" Yes -> this call. Not now -> go to terms. Needs the deviceId.',
  })
  @ApiOkData(StepResultDTO, 'Face ID on')
  @Post('biometric')
  async enableBiometric(
    @Body() payload: EnableBiometricDto,
    @User() user: UserDocument,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<ResponseDTO> {
    try {
      return JsonResponse(res, await this.onboardingService.enableBiometricOnSignup(user, payload));
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiOperation({
    summary: 'Accept terms',
    description: 'Last step. Creates the merchant (Tier 1) and returns the login token. The wallet comes later.',
  })
  @ApiOkData(SignupCompleteResultDTO, 'Sign-up complete')
  @Post('terms')
  async acceptTerms(
    @Body() payload: AcceptTermsDto,
    @User() user: UserDocument,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<ResponseDTO> {
    try {
      return JsonResponse(res, await this.onboardingService.acceptTerms(user, payload));
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }
}

@ApiTags('Merchant Onboarding')
@ApiErrors({ auth: true, forbidden: 'Not a merchant account.' })
@ApiBearerAuth()
@Roles('merchant')
@UseGuards(JwtAuthGuard, RoleGuard)
@Controller('merchant/devices')
export class MerchantDeviceController {
  constructor(private readonly onboardingService: OnboardingService) {}

  @ApiOperation({ summary: 'Turn on Face ID', description: 'From Security settings. Needs the login token.' })
  @ApiOkData(null, 'Face ID on')
  @Post('biometric')
  async enableBiometric(
    @Body() payload: EnableBiometricDto,
    @User() user: UserDocument,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<ResponseDTO> {
    try {
      return JsonResponse(res, await this.onboardingService.enableBiometric(user, payload));
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiOperation({
    summary: 'Save push token',
    description: 'Firebase token for this phone. Send again when it changes.',
  })
  @ApiOkData(null, 'Saved')
  @Post('push-token')
  async setPushToken(
    @Body() payload: PushTokenDto,
    @User() user: UserDocument,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<ResponseDTO> {
    try {
      return JsonResponse(res, await this.onboardingService.setPushToken(user, payload.deviceId, payload.pushToken));
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiOperation({ summary: 'Sign out', description: 'This phone stops getting push notifications.' })
  @ApiOkData(null, 'Signed out')
  @Post('signout')
  async signOut(
    @Body() payload: SignOutDto,
    @User() user: UserDocument,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<ResponseDTO> {
    try {
      return JsonResponse(res, await this.onboardingService.signOut(user, payload.deviceId));
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiOperation({ summary: 'Turn off Face ID', description: 'For this phone.' })
  @ApiOkData(null, 'Face ID off')
  @Delete('biometric/:deviceId')
  async disableBiometric(
    @Param('deviceId') deviceId: string,
    @User() user: UserDocument,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<ResponseDTO> {
    try {
      return JsonResponse(res, await this.onboardingService.disableBiometric(user, deviceId));
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }
}
