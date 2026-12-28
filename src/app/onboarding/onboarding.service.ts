import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ObjectId } from 'mongodb';

import { Merchant } from '@on/app/merchant/model/merchant.model';
import { MerchantRepository } from '@on/app/merchant/repository/merchant.repository';
import { MerchantChannel, MerchantStatus, MerchantType } from '@on/app/merchant/types/index.interface';
import { RoleRepository } from '@on/app/role/repository/role.repository';
import { SharedService } from '@on/app/shared/shared.service';
import { User } from '@on/app/user/model/user.model';
import { UserRepository } from '@on/app/user/repository/user.repository';
import { UserStatus } from '@on/enum';
import { CodedException } from '@on/handlers/exceptions/coded.exception';
import { compareResource, hashResource } from '@on/helpers/password';
import { KycService } from '@on/services/kyc/service';
import { SmsService } from '@on/services/sms/service';
import { ServiceResponse } from '@on/utils/types';

import { MerchantDeviceService } from './device.service';
import {
  AcceptTermsDto,
  BiometricChallengeDto,
  BiometricSignInDto,
  CreatePinDto,
  EnableBiometricDto,
  ForgotPinDto,
  MerchantSignupDto,
  ResendOtpDto,
  ResetPinDto,
  SetPinDto,
  SignInDto,
  VerifyForgotPinDto,
  VerifyMerchantPhoneDto,
  VerifyNinDto,
} from './dto/onboarding.dto';
import {
  assertNotLocked,
  hashIdNumber,
  INVALID_CODE,
  isStepAtLeast,
  maskIdNumber,
  minutesFromNow,
  namesMatch,
  NIN_LOCK_MINUTES,
  NIN_MAX_FAILED_ATTEMPTS,
  OTP_TTL_SECONDS,
  parseLogin,
  parseMerchantPhone,
  PIN_FIRST_LOCK_AT,
  PIN_LOCK_MINUTES,
  PIN_RESET_TOKEN_TTL_SECONDS,
  PIN_SECOND_LOCK_AT,
} from './helpers';
import { MerchantKycDocument } from './model/merchant-kyc.model';
import { MerchantOnboardingDocument } from './model/merchant-onboarding.model';
import { OtpService } from './otp.service';
import { MerchantDeviceRepository } from './repository/merchant-device.repository';
import { MerchantKycRepository } from './repository/merchant-kyc.repository';
import { MerchantOnboardingRepository } from './repository/merchant-onboarding.repository';
import { MerchantSessionService } from './session.service';
import { KycStatus, KycType } from './types/kyc.interface';
import {
  AccountTier,
  IBiometricChallenge,
  ICodeSent,
  IMerchantSession,
  INinResult,
  IPinResetToken,
  ISignupCompleteResult,
  ISignupResult,
  IStepResult,
  IVerifyPhoneResult,
  IDeclaredName,
  OnboardingNextStep,
  OnboardingStep,
} from './types/onboarding.interface';
import { OtpPurpose } from './types/otp.interface';

const DUPLICATE_KEY = 11000;
const BLOCKED_USER_STATUSES = [UserStatus.INACTIVE, UserStatus.SUSPENDED];
const BLOCKED_MERCHANT_STATUSES = [MerchantStatus.IN_ACTIVE, MerchantStatus.SUSPENDED];
const NO_ACCOUNT = 'No OnCRE account uses these details. Please sign up.';
const NAME_MISMATCH = 'The name you entered does not match your NIN.';

// sign-up order: phone, otp, nin, pin, face id prompt, terms. done = tier 1
const NEXT_STEP: Record<OnboardingStep, OnboardingNextStep> = {
  [OnboardingStep.PHONE_PENDING]: OnboardingNextStep.VERIFY_PHONE,
  [OnboardingStep.PHONE_VERIFIED]: OnboardingNextStep.NIN,
  [OnboardingStep.NIN_VERIFIED]: OnboardingNextStep.PIN,
  [OnboardingStep.NAME_CONFIRMED]: OnboardingNextStep.PIN,
  [OnboardingStep.PROFILE_COMPLETED]: OnboardingNextStep.PIN,
  [OnboardingStep.PIN_SET]: OnboardingNextStep.TERMS,
  [OnboardingStep.IDENTITY_VERIFIED]: OnboardingNextStep.WALLET,
};

interface IMerchantAccount {
  user: User;
  progress: MerchantOnboardingDocument;
  merchant: Merchant;
}

@Injectable()
export class OnboardingService {
  private readonly logger = new Logger(OnboardingService.name);

  constructor(
    private readonly onboarding: MerchantOnboardingRepository,
    private readonly kyc: MerchantKycRepository,
    private readonly devices: MerchantDeviceRepository,
    private readonly user: UserRepository,
    private readonly role: RoleRepository,
    private readonly merchant: MerchantRepository,
    private readonly shared: SharedService,
    private readonly kycProvider: KycService,
    private readonly sms: SmsService,
    private readonly otp: OtpService,
    private readonly session: MerchantSessionService,
    private readonly device: MerchantDeviceService,
  ) {}

  /**
   * SIGN-UP
   */

  /**
   * First screen: names + phone, sends the OTP. names get checked at the NIN step
   */
  async signup(payload: MerchantSignupDto): Promise<ServiceResponse<ISignupResult>> {
    const { countryCode, phone } = parseMerchantPhone(payload.phone);

    const user = await this.findOrCreateMerchantUser(countryCode, phone);
    await this.refuseInstitutionSignup(user);
    const progress = await this.findOrCreateOnboarding(user, countryCode, phone);

    if (progress.step === OnboardingStep.IDENTITY_VERIFIED) {
      throw new CodedException(
        {
          message: 'This phone number already has an account. Please sign in.',
          code: 'ACCOUNT_EXISTS',
          nextStep: 'sign_in',
        },
        HttpStatus.CONFLICT,
      );
    }

    // they can still fix their name until the NIN is done
    if (!isStepAtLeast(progress.step, OnboardingStep.NIN_VERIFIED)) {
      const declaredName: IDeclaredName = { firstName: payload.firstName.trim(), lastName: payload.lastName.trim() };
      await this.onboarding.updateOne({ _id: progress._id }, { $set: { declaredName } });
    }

    const expiresInSeconds = await this.otp.send(user, progress, OtpPurpose.SIGNUP);

    return {
      data: { nextStep: OnboardingNextStep.VERIFY_PHONE, expiresInSeconds },
      message: 'OTP sent to your phone number.',
    };
  }

  /**
   * Resend the sign-up OTP, only needs the phone.
   */
  async resendOtp(payload: ResendOtpDto): Promise<ServiceResponse<ISignupResult>> {
    const { countryCode, phone } = parseMerchantPhone(payload.phone);

    const user = await this.user.findOne({ countryCode, phone });
    const progress = user ? await this.onboarding.findOne({ userId: user._id }) : null;
    if (!user || !progress) throw new NotFoundException('Please start sign-up first.');

    if (progress.step === OnboardingStep.IDENTITY_VERIFIED) {
      throw new ConflictException('This phone number already has an account. Please sign in.');
    }

    const expiresInSeconds = await this.otp.send(user, progress, OtpPurpose.SIGNUP);

    return {
      data: { nextStep: OnboardingNextStep.VERIFY_PHONE, expiresInSeconds },
      message: 'OTP sent to your phone number.',
    };
  }

  /**
   * Verify phone OTP, returns the onboarding token. nextStep lets them continue where they stopped
   */
  async verifyPhone(payload: VerifyMerchantPhoneDto): Promise<ServiceResponse<IVerifyPhoneResult>> {
    const { countryCode, phone } = parseMerchantPhone(payload.phone);

    const user = await this.user.findOne({ countryCode, phone });
    if (!user) throw new BadRequestException(INVALID_CODE);

    const progress = await this.onboarding.findOne({ userId: user._id });
    if (!progress) throw new BadRequestException(INVALID_CODE);

    await this.otp.consume(user, progress, payload.otp);
    await this.user.updateById(user._id, { phoneVerified: true });

    const step = progress.step === OnboardingStep.PHONE_PENDING ? OnboardingStep.PHONE_VERIFIED : progress.step;
    if (step !== progress.step) await this.onboarding.updateOne({ _id: progress._id }, { $set: { step } });

    const onboardingToken = await this.session.issueOnboardingToken(user);
    const deviceId = await this.device.register(user._id, payload);

    return { data: { nextStep: NEXT_STEP[step], onboardingToken, deviceId }, message: 'Phone number verified.' };
  }

  /**
   * app only sends the NIN, the names come from the sign-up screen
   */
  async verifyNin(userDoc: User, payload: VerifyNinDto): Promise<ServiceResponse<INinResult>> {
    const { progress, existingMerchant } = await this.findOnboardingInProgress(userDoc, OnboardingStep.PHONE_VERIFIED);
    if (existingMerchant?.type === MerchantType.FINANCIAL_INSTITUTION) {
      throw new BadRequestException('Financial institutions are verified with KYB, not NIN.');
    }
    if (isStepAtLeast(progress.step, OnboardingStep.NIN_VERIFIED)) {
      throw new ConflictException('Your NIN has already been verified.');
    }
    if (!progress.declaredName) {
      throw new BadRequestException('Please enter your first and last name on the sign-up screen first.');
    }

    assertNotLocked(progress.ninLockedUntil, 'Too many failed NIN attempts.');

    const idNumberHash = hashIdNumber(KycType.NIN, payload.nin);

    const usedElsewhere = await this.kyc.count({
      type: KycType.NIN,
      idNumberHash,
      status: KycStatus.VERIFIED,
      userId: { $ne: userDoc._id },
    });
    if (usedElsewhere) {
      throw new CodedException(
        { message: 'This NIN is already linked to another OnCRE account.', code: 'NIN_IN_USE', nextStep: 'sign_in' },
        HttpStatus.CONFLICT,
      );
    }

    let record = await this.kyc.findOne({ userId: userDoc._id, type: KycType.NIN, status: KycStatus.VERIFIED });
    if (!record)
      record = await this.checkNinWithProvider(userDoc, progress, payload, idNumberHash, progress.declaredName);
    if (!record.verifiedName) throw new BadRequestException('Verified NIN has no name on record.');

    await this.onboarding.updateOne(
      { _id: progress._id },
      { $set: { step: OnboardingStep.NIN_VERIFIED, ninFailedAttempts: 0 }, $unset: { ninLockedUntil: 1 } },
    );

    return {
      data: { nextStep: OnboardingNextStep.PIN, verifiedName: record.verifiedName },
      message: 'NIN verified.',
    };
  }

  /**
   * Any 6 digits is fine. After this the app asks if they want face id, then terms.
   */
  async setPin(userDoc: User, payload: SetPinDto): Promise<ServiceResponse<IStepResult>> {
    const { progress } = await this.findOnboardingInProgress(userDoc, OnboardingStep.NIN_VERIFIED);

    await this.user.updateById(userDoc._id, { pin: await hashResource(payload.pin) });

    const step = this.laterStep(progress.step, OnboardingStep.PIN_SET);
    await this.onboarding.updateOne({ _id: progress._id }, { $set: { step } });

    return { data: { nextStep: OnboardingNextStep.BIOMETRIC }, message: 'PIN created.' };
  }

  /**
   * Called when they say yes to face id. If they skip, the app just goes to terms.
   */
  async enableBiometricOnSignup(userDoc: User, payload: EnableBiometricDto): Promise<ServiceResponse<IStepResult>> {
    await this.findOnboardingInProgress(userDoc, OnboardingStep.PIN_SET);

    await this.device.enableBiometric(userDoc._id, payload);

    return { data: { nextStep: OnboardingNextStep.TERMS }, message: 'Face ID turned on.' };
  }

  /**
   * Last step of sign-up. Saves the terms, creates the merchant as tier 1 and logs them in.
   * Wallet is a separate flow later on.
   */
  async acceptTerms(userDoc: User, payload: AcceptTermsDto): Promise<ServiceResponse<ISignupCompleteResult>> {
    const { progress, existingMerchant } = await this.findOnboardingInProgress(userDoc, OnboardingStep.PIN_SET);

    const record = await this.kyc.findOne({ userId: userDoc._id, type: KycType.NIN, status: KycStatus.VERIFIED });
    if (!record?.verifiedName) {
      throw new BadRequestException('Please complete the earlier signup steps first.');
    }

    const merchant = existingMerchant ?? (await this.createStandardMerchant(userDoc, record.verifiedName.fullName));

    await this.kyc.updateOne({ _id: record._id }, { $set: { merchantId: merchant._id } });
    await this.user.updateById(userDoc._id, { status: UserStatus.ACTIVE, lastLogin: new Date() });
    await this.onboarding.updateOne(
      { _id: progress._id },
      {
        $set: {
          step: OnboardingStep.IDENTITY_VERIFIED,
          tier: AccountTier.BASIC,
          merchantId: merchant._id,
          completedAt: new Date(),
          acceptedTerms: {
            termsVersion: payload.termsVersion,
            privacyVersion: payload.privacyVersion,
            walletTermsVersion: payload.walletTermsVersion,
            acceptedAt: new Date(),
          },
        },
      },
    );

    const user = await this.user.findById(userDoc._id);
    const deviceId = await this.device.register(user._id, { deviceId: payload.deviceId });
    const session = await this.buildSession(user, merchant, progress.sessionVersion ?? 0, deviceId, AccountTier.BASIC);

    return {
      data: { nextStep: OnboardingNextStep.WALLET, ...session },
      message: 'Your merchant account is ready.',
    };
  }

  /**
   * SIGN-IN
   */

  /**
   * Phone or email + PIN.
   * 3 wrong PINs locks it for 15 mins, 2 more locks it again, after that they have to reset the PIN.
   */
  async signIn(payload: SignInDto): Promise<ServiceResponse<IMerchantSession>> {
    const { user, progress, merchant } = await this.findMerchantAccount(payload.login);

    await this.checkPin(user, progress, payload.pin);

    const deviceId = await this.device.register(user._id, payload);

    return { data: await this.signedIn(user, merchant, progress, deviceId), message: 'Sign in successful.' };
  }

  /**
   * PIN check for money actions (withdrawals). same counter and locks as sign in.
   */
  async verifyPin(userId: ObjectId, pin: string): Promise<void> {
    const user = await this.user.findById(userId);
    const progress = await this.onboarding.findOne({ userId });
    if (!user || !progress) throw new ForbiddenException('Account not found.');

    await this.checkPin(user, progress, pin);
  }

  private async checkPin(user: User, progress: MerchantOnboardingDocument, pin: string): Promise<void> {
    assertNotLocked(progress.pinLockedUntil, 'Sign in is locked.');
    if (progress.pinChangeRequired) {
      throw new CodedException({
        message: 'For your security, please change your PIN to continue.',
        code: 'PIN_CHANGE_REQUIRED',
        nextStep: 'forgot_pin',
      });
    }
    if (!user.pin) {
      throw new ForbiddenException("You haven't created a PIN yet. Please create one to sign in.");
    }

    // count the try before checking the PIN. otherwise lots of requests sent at once all get checked
    // before any of them is counted. tries 4 and 5 only open up after the first lock has run out
    const now = new Date();
    const reserved = await this.onboarding.findOneAndUpdate(
      {
        _id: progress._id,
        pinChangeRequired: { $ne: true },
        $and: [
          { $or: [{ pinLockedUntil: { $exists: false } }, { pinLockedUntil: { $lte: now } }] },
          {
            $or: [
              { pinFailedAttempts: { $exists: false } },
              { pinFailedAttempts: { $lt: PIN_FIRST_LOCK_AT } },
              { pinFailedAttempts: { $lt: PIN_SECOND_LOCK_AT }, pinLockedUntil: { $exists: true } },
            ],
          },
        ],
      },
      { $inc: { pinFailedAttempts: 1 } },
    );
    if (!reserved) await this.refusePinTry(progress._id);

    const valid = await compareResource(pin, user.pin);
    if (!valid) await this.recordWrongPin(progress._id, reserved!.pinFailedAttempts ?? 1);

    await this.onboarding.updateOne(
      { _id: progress._id },
      { $set: { pinFailedAttempts: 0 }, $unset: { pinLockedUntil: 1 } },
    );
  }

  // no try left right now. say why, and lock it if another request is still in the middle of its 3rd try
  private async refusePinTry(progressId: ObjectId): Promise<never> {
    const fresh = await this.onboarding.findById(progressId);

    if (fresh?.pinChangeRequired) {
      throw new CodedException({
        message: 'For your security, please change your PIN to continue.',
        code: 'PIN_CHANGE_REQUIRED',
        nextStep: 'forgot_pin',
      });
    }

    let lockedUntil = fresh?.pinLockedUntil;
    if (!lockedUntil || lockedUntil <= new Date()) {
      lockedUntil = minutesFromNow(PIN_LOCK_MINUTES);
      await this.onboarding.updateOne({ _id: progressId }, { $set: { pinLockedUntil: lockedUntil } });
    }

    assertNotLocked(lockedUntil, 'Sign in is locked.');
    throw new ForbiddenException('Sign in is locked. Please try again later.');
  }

  // face id isn't affected by the PIN lock
  async biometricChallenge(payload: BiometricChallengeDto): Promise<ServiceResponse<IBiometricChallenge>> {
    const { user } = await this.findMerchantAccount(payload.login);

    const data = await this.device.createChallenge(user._id, payload.deviceId);

    return { data, message: 'Sign this challenge with Face ID.' };
  }

  async biometricSignIn(payload: BiometricSignInDto): Promise<ServiceResponse<IMerchantSession>> {
    const { user, progress, merchant } = await this.findMerchantAccount(payload.login);

    await this.device.verifyChallenge(user._id, payload.deviceId, payload.challenge, payload.signature);
    const deviceId = await this.device.register(user._id, { deviceId: payload.deviceId });

    return { data: await this.signedIn(user, merchant, progress, deviceId), message: 'Sign in successful.' };
  }

  async signOut(userDoc: User, deviceId: string): Promise<ServiceResponse<null>> {
    await this.device.signOut(userDoc._id, deviceId);

    return { data: null, message: 'Signed out.' };
  }

  async setPushToken(userDoc: User, deviceId: string, pushToken: string): Promise<ServiceResponse<null>> {
    await this.device.setPushToken(userDoc._id, deviceId, pushToken);

    return { data: null, message: 'Push notifications turned on for this phone.' };
  }

  /**
   * Face ID on/off from Security settings (login token).
   */
  async enableBiometric(userDoc: User, payload: EnableBiometricDto): Promise<ServiceResponse<null>> {
    await this.device.enableBiometric(userDoc._id, payload);

    return { data: null, message: 'Face ID turned on.' };
  }

  async disableBiometric(userDoc: User, deviceId: string): Promise<ServiceResponse<null>> {
    await this.device.disableBiometric(userDoc._id, deviceId);

    return { data: null, message: 'Face ID turned off.' };
  }

  /**
   * CREATE PIN (accounts made before PIN sign-in)
   */

  async createPinCode(payload: ForgotPinDto): Promise<ServiceResponse<ICodeSent>> {
    const { user, progress } = await this.findMerchantAccount(payload.phone);
    if (user.pin) throw new ConflictException('You already have a PIN. Please sign in.');

    const expiresInSeconds = await this.otp.send(user, progress, OtpPurpose.CREATE_PIN);

    return { data: { expiresInSeconds }, message: 'OTP sent to your phone number.' };
  }

  /**
   * Checks the code, saves the PIN and signs the merchant in.
   */
  async createPin(payload: CreatePinDto): Promise<ServiceResponse<IMerchantSession>> {
    const account = await this.findMerchantAccount(payload.phone).catch(() => null);
    if (!account) throw new BadRequestException(INVALID_CODE);

    const { user, progress, merchant } = account;
    if (user.pin) throw new ConflictException('You already have a PIN. Please sign in.');

    await this.otp.consume(user, progress, payload.otp);
    await this.user.updateById(user._id, { pin: await hashResource(payload.pin) });
    await this.onboarding.updateOne(
      { _id: progress._id },
      { $set: { pinFailedAttempts: 0, pinChangeRequired: false }, $unset: { pinLockedUntil: 1 } },
    );

    const deviceId = await this.device.register(user._id, { deviceId: payload.deviceId });

    return { data: await this.signedIn(user, merchant, progress, deviceId), message: 'PIN created.' };
  }

  /**
   * FORGOT PIN
   */

  /**
   * same reply even if the number has no account, so we don't leak who's registered
   */
  async forgotPin(payload: ForgotPinDto): Promise<ServiceResponse<ICodeSent>> {
    const account = await this.findMerchantAccount(payload.phone).catch(() => null);
    if (account) await this.otp.send(account.user, account.progress, OtpPurpose.RESET_PIN);

    return {
      data: { expiresInSeconds: OTP_TTL_SECONDS },
      message: 'If this number has an OnCRE account, we have sent a code to it.',
    };
  }

  async verifyForgotPin(payload: VerifyForgotPinDto): Promise<ServiceResponse<IPinResetToken>> {
    const account = await this.findMerchantAccount(payload.phone).catch(() => null);
    if (!account) throw new BadRequestException(INVALID_CODE);

    await this.otp.consume(account.user, account.progress, payload.otp);

    const resetToken = await this.session.issuePinResetToken(account.user, account.progress.sessionVersion ?? 0);

    return { data: { resetToken, expiresInSeconds: PIN_RESET_TOKEN_TTL_SECONDS }, message: 'Code verified.' };
  }

  /**
   * New PIN, from forgot PIN or when we forced them to change it.
   * Logs out every other phone (old tokens die, face id and push removed).
   */
  async resetPin(payload: ResetPinDto): Promise<ServiceResponse<IMerchantSession>> {
    const { userId, sessionVersion } = await this.session.verifyPinResetToken(payload.resetToken);

    const progress = await this.onboarding.findOne({ userId });
    const user = await this.user.findById(userId);
    const merchant = await this.merchant.findOne({ userId });
    if (!progress || !user || !merchant || (progress.sessionVersion ?? 0) !== sessionVersion) {
      throw new UnauthorizedException('Your reset session has expired. Please start again.');
    }

    const nextVersion = sessionVersion + 1;
    await this.user.updateById(user._id, { pin: await hashResource(payload.pin) });
    await this.onboarding.updateOne(
      { _id: progress._id },
      {
        $set: { sessionVersion: nextVersion, pinFailedAttempts: 0, pinChangeRequired: false },
        $unset: { pinLockedUntil: 1 },
      },
    );
    const deviceId = await this.device.register(user._id, { deviceId: payload.deviceId });
    await this.device.signOutOtherDevices(user._id, deviceId);

    await this.sms
      .send(
        `${user.countryCode}${user.phone}`,
        'Your OnCRE PIN was just changed and your other phones were signed out. If this was not you, contact OnCRE support now.',
      )
      .catch((error) => this.logger.warn(`PIN change SMS failed for ${String(user._id)}: ${error?.message}`));

    const session = await this.buildSession(user, merchant, nextVersion, deviceId, progress.tier ?? AccountTier.BASIC);

    return { data: session, message: 'Your PIN is changed.' };
  }

  /**
   * PRIVATE METHODS
   */

  // a merchant who finished signup and is not blocked, found by phone or email
  private async findMerchantAccount(login: string): Promise<IMerchantAccount> {
    const lookup = parseLogin(login);

    const role = await this.role.findOne({ name: 'merchant' });
    const user = await this.user.findOne(lookup);
    if (!user || !role || String(user.roleId) !== String(role._id)) throw new NotFoundException(NO_ACCOUNT);

    const progress = await this.onboarding.findOne({ userId: user._id });
    if (!progress) throw new NotFoundException(NO_ACCOUNT);

    // left sign-up halfway (the merchant is only created at the terms step).
    // the app sends them back to sign-up, the OTP there takes them to the step they stopped at
    if (progress.step !== OnboardingStep.IDENTITY_VERIFIED) {
      throw new CodedException(
        {
          message: "You haven't finished signing up. Continue where you stopped.",
          code: 'SIGNUP_INCOMPLETE',
          nextStep: 'signup',
        },
        HttpStatus.FORBIDDEN,
      );
    }

    const merchant = await this.merchant.findOne({ userId: user._id });
    if (!merchant) throw new NotFoundException(NO_ACCOUNT);

    if (BLOCKED_USER_STATUSES.includes(user.status) || BLOCKED_MERCHANT_STATUSES.includes(merchant.status)) {
      throw new ForbiddenException('Your account is not active. Please contact OnCRE support.');
    }

    return { user, progress, merchant };
  }

  // lock on the 3rd and 5th wrong PIN. after the 5th they must change it.
  // attempts is this try's number, already counted
  private async recordWrongPin(progressId: ObjectId, attempts: number): Promise<never> {
    if (attempts >= PIN_SECOND_LOCK_AT) {
      await this.onboarding.updateOne(
        { _id: progressId },
        { $set: { pinFailedAttempts: 0, pinChangeRequired: true, pinLockedUntil: minutesFromNow(PIN_LOCK_MINUTES) } },
      );

      throw new CodedException(
        {
          message: `Sign in is locked. Try again in ${PIN_LOCK_MINUTES} minutes. After that you will need to change your PIN.`,
          code: 'PIN_LOCKED',
          nextStep: 'forgot_pin',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    if (attempts === PIN_FIRST_LOCK_AT) {
      await this.onboarding.updateOne(
        { _id: progressId },
        { $set: { pinLockedUntil: minutesFromNow(PIN_LOCK_MINUTES) } },
      );

      throw new CodedException(
        { message: `Too many wrong PINs. Try again in ${PIN_LOCK_MINUTES} minutes.`, code: 'PIN_LOCKED' },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const left = (attempts < PIN_FIRST_LOCK_AT ? PIN_FIRST_LOCK_AT : PIN_SECOND_LOCK_AT) - attempts;
    throw new UnauthorizedException(`Wrong PIN. ${left} ${left === 1 ? 'try' : 'tries'} left before sign in locks.`);
  }

  private async signedIn(
    user: User,
    merchant: Merchant,
    progress: MerchantOnboardingDocument,
    deviceId: string,
  ): Promise<IMerchantSession> {
    await this.user.updateById(user._id, { lastLogin: new Date() });
    this.logger.log(`Merchant ${merchant.merchantId} signed in`);

    return await this.buildSession(
      user,
      merchant,
      progress.sessionVersion ?? 0,
      deviceId,
      progress.tier ?? AccountTier.BASIC,
    );
  }

  private async buildSession(
    user: User,
    merchant: Merchant,
    sessionVersion: number,
    deviceId: string,
    tier: AccountTier,
  ): Promise<IMerchantSession> {
    const token = await this.session.issueLoginToken(user, sessionVersion, deviceId);

    return {
      token,
      deviceId,
      tier,
      user: { _id: user._id, countryCode: user.countryCode, phone: user.phone, email: user.email },
      merchant: {
        _id: merchant._id,
        merchantId: merchant.merchantId,
        name: merchant.name,
        storeName: merchant.storeName,
        type: merchant.type,
      },
    };
  }

  // signup in progress and at least at minStep
  private async findOnboardingInProgress(
    user: User,
    minStep: OnboardingStep,
  ): Promise<{ progress: MerchantOnboardingDocument; existingMerchant: Merchant | null }> {
    const progress = await this.onboarding.findOne({ userId: user._id });
    if (!progress || progress.step === OnboardingStep.PHONE_PENDING) {
      throw new ForbiddenException('Verify your phone number first.');
    }

    if (progress.step === OnboardingStep.IDENTITY_VERIFIED) {
      throw new ConflictException('Your signup is already complete. Please sign in.');
    }

    if (!isStepAtLeast(progress.step, minStep)) {
      throw new ForbiddenException(
        `Please complete the earlier signup steps first (next: ${NEXT_STEP[progress.step]}).`,
      );
    }

    const existingMerchant = await this.merchant.findOne({ userId: user._id });

    return { progress, existingMerchant };
  }

  // don't move the step back if they go back and edit an earlier step
  private laterStep(current: OnboardingStep, target: OnboardingStep): OnboardingStep {
    return isStepAtLeast(current, target) ? current : target;
  }

  private async findOrCreateMerchantUser(countryCode: string, phone: string): Promise<User> {
    const role = await this.role.findOne({ name: 'merchant' });
    if (!role) throw new NotFoundException('Merchant role not found');

    const existing = await this.user.findOne({ countryCode, phone });
    if (existing) {
      if (String(existing.roleId) !== String(role._id)) {
        throw new ConflictException('This phone number already has an account. Please sign in.');
      }

      return existing;
    }

    try {
      return await this.user.create({
        countryCode,
        phone,
        roleId: role._id,
        phoneVerified: false,
        status: UserStatus.PENDING,
      });
    } catch (error: any) {
      if (error?.code !== DUPLICATE_KEY) throw error;

      return await this.user.findOne({ countryCode, phone });
    }
  }

  private async findOrCreateOnboarding(
    user: User,
    countryCode: string,
    phone: string,
  ): Promise<MerchantOnboardingDocument> {
    // link the merchant if staff already created one
    const existingMerchant = await this.merchant.findOne({ userId: user._id });

    let progress: MerchantOnboardingDocument | null;
    try {
      progress = await this.onboarding.findOneAndUpdate(
        { userId: user._id },
        {
          $setOnInsert: { userId: user._id, countryCode, phone, step: OnboardingStep.PHONE_PENDING },
          ...(existingMerchant ? { $set: { merchantId: existingMerchant._id } } : {}),
        },
        { upsert: true },
      );
    } catch (error: any) {
      if (error?.code !== DUPLICATE_KEY) throw error;

      progress = await this.onboarding.findOne({ userId: user._id });
    }

    if (!progress) throw new NotFoundException('Unable to start sign-up. Please try again.');

    return progress;
  }

  private async refuseInstitutionSignup(user: User): Promise<void> {
    const merchant = await this.merchant.findOne({ userId: user._id });
    if (merchant?.type !== MerchantType.FINANCIAL_INSTITUTION) return;

    const progress = await this.onboarding.findOne({ userId: user._id });
    if (progress?.step === OnboardingStep.IDENTITY_VERIFIED) {
      throw new ConflictException('This phone number already has an account. Please sign in.');
    }

    throw new ForbiddenException('Institutions are set up by OnCRE staff. Please contact OnCRE support.');
  }

  private async checkNinWithProvider(
    user: User,
    progress: MerchantOnboardingDocument,
    payload: VerifyNinDto,
    idNumberHash: string,
    declaredName: IDeclaredName,
  ): Promise<MerchantKycDocument> {
    const result = await this.kycProvider.verifyNin({
      nin: payload.nin,
      firstName: declaredName.firstName,
      lastName: declaredName.lastName,
      recordOnly: true,
    });

    const base = {
      userId: user._id,
      type: KycType.NIN,
      provider: result.provider,
      idNumberMasked: maskIdNumber(payload.nin),
      idNumberHash,
      providerReference: result.providerReference,
    };

    const nameMatches = result.verified && result.name ? namesMatch(declaredName, result.name) : false;

    if (!result.verified || !nameMatches) {
      const failureReason = result.verified ? NAME_MISMATCH : result.failureReason;
      await this.kyc.create({ ...base, status: KycStatus.FAILED, failureReason });
      await this.recordFailedNin(progress);

      this.logger.warn(`NIN check failed for user ${String(user._id)}: ${failureReason}`);

      if (result.verified) {
        throw new CodedException(
          { message: NAME_MISMATCH, code: 'NAME_MISMATCH', nextStep: 'signup' },
          HttpStatus.BAD_REQUEST,
        );
      }
      throw new BadRequestException('We could not verify this NIN. Check the 11 digits and try again.');
    }

    try {
      return await this.kyc.create({
        ...base,
        status: KycStatus.VERIFIED,
        verifiedName: result.name,
        verifiedAt: new Date(),
      });
    } catch (error: any) {
      if (error?.code === DUPLICATE_KEY) {
        throw new ConflictException('This NIN is already linked to another OnCRE account.');
      }
      throw error;
    }
  }

  // lock for 15 mins after 3 failed NIN checks
  private async recordFailedNin(progress: MerchantOnboardingDocument): Promise<void> {
    const attempts = (progress.ninFailedAttempts ?? 0) + 1;
    const locked = attempts >= NIN_MAX_FAILED_ATTEMPTS;

    await this.onboarding.updateOne(
      { _id: progress._id },
      {
        $set: locked
          ? { ninFailedAttempts: 0, ninLockedUntil: minutesFromNow(NIN_LOCK_MINUTES) }
          : { ninFailedAttempts: attempts },
      },
    );
  }

  // business name and state come in later from the business details step
  private async createStandardMerchant(user: User, name: string): Promise<Merchant> {
    const merchantId = await this.shared.generateSequentialId('merchantId', 'MER', 5);

    return await this.merchant.create({
      userId: user._id,
      createdBy: user._id,
      merchantId,
      name,
      phone: user.phone,
      type: MerchantType.STANDARD,
      channel: MerchantChannel.MERCHANT_PORTAL,
      status: MerchantStatus.ACTIVE,
      activatedAt: new Date(),
    });
  }
}
