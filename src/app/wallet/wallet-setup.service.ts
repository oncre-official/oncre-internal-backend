import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ObjectId } from 'mongodb';

import { MerchantRepository } from '@on/app/merchant/repository/merchant.repository';
import { MerchantType } from '@on/app/merchant/types/index.interface';
import { NotificationService } from '@on/app/notification/notification.service';
import { NotificationType } from '@on/app/notification/types/notification.interface';
import { BusinessProfileDto, FaceCheckDto, SubmitBvnDto, VerifyBvnOtpDto } from '@on/app/onboarding/dto/onboarding.dto';
import {
  assertNotLocked,
  BVN_MAX_FAILED_ATTEMPTS,
  FACE_MAX_FAILED_ATTEMPTS,
  hashIdNumber,
  LOCK_MINUTES,
  maskIdNumber,
  maskPhone,
  minutesFromNow,
  namesMatch,
} from '@on/app/onboarding/helpers';
import { MerchantKycDocument } from '@on/app/onboarding/model/merchant-kyc.model';
import { MerchantOnboardingDocument } from '@on/app/onboarding/model/merchant-onboarding.model';
import { OtpService } from '@on/app/onboarding/otp.service';
import { MerchantKycRepository } from '@on/app/onboarding/repository/merchant-kyc.repository';
import { MerchantOnboardingRepository } from '@on/app/onboarding/repository/merchant-onboarding.repository';
import { KycStatus, KycType } from '@on/app/onboarding/types/kyc.interface';
import {
  AccountTier,
  BusinessStatus,
  BvnStatus,
  BvnVerifiedBy,
  FaceStatus,
  OnboardingStep,
  ResumeStep,
  WalletSetupStatus,
} from '@on/app/onboarding/types/onboarding.interface';
import { OtpPurpose } from '@on/app/onboarding/types/otp.interface';
import { User } from '@on/app/user/model/user.model';
import { UserRepository } from '@on/app/user/repository/user.repository';
import { CodedException } from '@on/handlers/exceptions/coded.exception';
import { KycService } from '@on/services/kyc/service';
import { ServiceResponse } from '@on/utils/types';

import { decryptSecret, encryptSecret } from './helpers';
import { resumeStepFor } from './helpers/verification';
import { WalletService } from './wallet.service';

const DUPLICATE_KEY = 11000;
const TOO_MANY_REQUESTS: number = HttpStatus.TOO_MANY_REQUESTS;
// selfie is only a fallback, never ask for it if the OTP worked
const FACE_OPEN = [FaceStatus.AVAILABLE, FaceStatus.PENDING, FaceStatus.FAILED];

/**
 * Create wallet flow (tier 1 to tier 2): business details, BVN, OTP to the BVN phone
 * (selfie if that fails), then the wallet. Every step is saved so they can pick up where they left off.
 */
@Injectable()
export class WalletSetupService {
  private readonly logger = new Logger(WalletSetupService.name);

  constructor(
    private readonly onboarding: MerchantOnboardingRepository,
    private readonly kyc: MerchantKycRepository,
    private readonly user: UserRepository,
    private readonly merchant: MerchantRepository,
    private readonly otp: OtpService,
    private readonly kycProvider: KycService,
    private readonly walletService: WalletService,
    private readonly notification: NotificationService,
  ) {}

  /**
   * For the account verification screen. status of each step, tier and where to resume.
   */
  async status(userDoc: User): Promise<ServiceResponse<any>> {
    const progress = await this.signedUpProgress(userDoc);
    const state = progress.verification;

    return {
      data: {
        tier: progress.tier ?? AccountTier.BASIC,
        resumeStep: resumeStepFor(progress),
        items: {
          phone: 'verified',
          nin: 'verified',
          pin: userDoc.pin ? 'set' : 'not_set',
          business: state?.business ?? BusinessStatus.NOT_STARTED,
          bvn: state?.bvn ?? BvnStatus.NOT_STARTED,
          bvnVerifiedBy: state?.bvnVerifiedBy,
          bvnPhone: state?.bvnPhoneMasked,
          face: state?.face ?? FaceStatus.NOT_REQUIRED,
          wallet: state?.wallet ?? WalletSetupStatus.NOT_STARTED,
        },
        businessProfile: progress.businessProfile,
        waits: {
          otpUntil: this.future(progress.otpLockedUntil),
          bvnUntil: this.future(progress.bvnLockedUntil),
          faceUntil: this.future(progress.faceLockedUntil),
        },
      },
      message: 'Verification status.',
    };
  }

  /**
   * Step 1, business details.
   */
  async saveBusiness(userDoc: User, payload: BusinessProfileDto): Promise<ServiceResponse<any>> {
    const progress = await this.signedUpProgress(userDoc);

    if (payload.email) {
      const email = payload.email.trim().toLowerCase();
      const taken = await this.user.count({ email, _id: { $ne: userDoc._id } });
      if (taken) throw new ConflictException('This email is already used by another account.');

      await this.user.updateById(userDoc._id, { email });
    }

    const businessProfile = {
      businessName: payload.businessName.trim(),
      businessType: payload.businessType.trim(),
      state: payload.state.trim(),
      ...(payload.cacNumber ? { cacNumber: payload.cacNumber.trim() } : {}),
      ...(payload.agentCode ? { agentCode: payload.agentCode.trim() } : {}),
    };

    const updated = await this.onboarding.updateOne(
      { _id: progress._id },
      { $set: { businessProfile, 'verification.business': BusinessStatus.COMPLETED } },
    );
    if (progress.merchantId) {
      await this.merchant.updateOne(
        { _id: progress.merchantId },
        { $set: { storeName: businessProfile.businessName, location: businessProfile.state } },
      );
    }

    return { data: { nextStep: resumeStepFor(updated!) }, message: 'Business details saved.' };
  }

  /**
   * Step 2, BVN. Checks it's not on another account and the name matches the NIN,
   * then sends back the masked phone number the OTP will go to.
   */
  async submitBvn(userDoc: User, payload: SubmitBvnDto): Promise<ServiceResponse<any>> {
    const progress = await this.signedUpProgress(userDoc);
    if (progress.verification?.business !== BusinessStatus.COMPLETED) {
      throw new CodedException({
        message: 'Please add your business details first.',
        code: 'BUSINESS_DETAILS_REQUIRED',
        nextStep: ResumeStep.BUSINESS_DETAILS,
      });
    }
    if (progress.verification?.bvn === BvnStatus.VERIFIED) {
      throw new ConflictException('Your BVN is already verified.');
    }

    assertNotLocked(progress.bvnLockedUntil, 'Too many failed BVN attempts.');

    const idNumberHash = hashIdNumber(KycType.BVN, payload.bvn);
    const usedElsewhere = await this.kyc.count({
      type: KycType.BVN,
      idNumberHash,
      status: KycStatus.VERIFIED,
      userId: { $ne: userDoc._id },
    });
    if (usedElsewhere) {
      throw new CodedException(
        { message: 'This BVN is already linked to an account.', code: 'BVN_IN_USE', nextStep: 'sign_in' },
        HttpStatus.CONFLICT,
      );
    }

    const nin = await this.verifiedNin(userDoc._id);
    const result = await this.kycProvider.verifyBvn({
      bvn: payload.bvn,
      firstName: nin.verifiedName!.firstName,
      lastName: nin.verifiedName!.lastName,
    });

    const base = {
      userId: userDoc._id,
      merchantId: progress.merchantId,
      type: KycType.BVN,
      provider: result.provider,
      idNumberMasked: maskIdNumber(payload.bvn),
      idNumberHash,
      providerReference: result.providerReference,
    };

    if (!result.verified || !result.name) {
      await this.kyc.create({ ...base, status: KycStatus.FAILED, failureReason: result.failureReason });
      await this.recordFailure(progress, 'bvnFailedAttempts', 'bvnLockedUntil', BVN_MAX_FAILED_ATTEMPTS);
      throw new BadRequestException("We couldn't find this BVN. Please check and try again.");
    }

    // BVN has to be the same person as the NIN
    if (!namesMatch(nin.verifiedName!, result.name)) {
      await this.kyc.create({ ...base, status: KycStatus.FAILED, failureReason: 'BVN name does not match NIN name' });
      await this.recordFailure(progress, 'bvnFailedAttempts', 'bvnLockedUntil', BVN_MAX_FAILED_ATTEMPTS);
      throw new CodedException(
        { message: "This BVN doesn't match your verified name.", code: 'BVN_NAME_MISMATCH' },
        HttpStatus.BAD_REQUEST,
      );
    }

    // only keep the latest BVN they submitted
    await this.kyc.deleteMany({ userId: userDoc._id, type: KycType.BVN, status: KycStatus.PENDING });
    await this.kyc.create({
      ...base,
      status: KycStatus.PENDING,
      verifiedName: result.name,
      idNumberEncrypted: encryptSecret(payload.bvn),
      ...(result.phone ? { linkedPhone: result.phone } : {}),
    });

    const phoneMasked = result.phone ? maskPhone(result.phone) : undefined;
    await this.onboarding.updateOne(
      { _id: progress._id },
      {
        $set: {
          'verification.bvn': BvnStatus.SUBMITTED,
          // no phone on the BVN, so go straight to the selfie
          'verification.face': phoneMasked ? FaceStatus.NOT_REQUIRED : FaceStatus.AVAILABLE,
          bvnFailedAttempts: 0,
          ...(phoneMasked ? { 'verification.bvnPhoneMasked': phoneMasked } : {}),
        },
        $unset: {
          bvnLockedUntil: 1,
          'verification.bvnOtpSentAt': 1,
          ...(phoneMasked ? {} : { 'verification.bvnPhoneMasked': 1 }),
        },
      },
    );

    await this.notification.notify({
      userId: userDoc._id,
      type: NotificationType.BVN_SUBMITTED,
      title: 'BVN received',
      body: 'Your BVN details are being verified.',
    });

    return {
      data: { bvnPhone: phoneMasked, nextStep: phoneMasked ? ResumeStep.BVN_PHONE : ResumeStep.FACE },
      message: phoneMasked
        ? 'BVN details retrieved successfully. An OTP will be sent to the phone number linked to your BVN.'
        : "There's no phone number on your BVN. Please verify with a selfie instead.",
    };
  }

  /**
   * Step 3, send the OTP to the BVN phone (not the sign-up number).
   */
  async sendBvnOtp(userDoc: User): Promise<ServiceResponse<any>> {
    const progress = await this.submittedProgress(userDoc);
    const record = await this.pendingBvn(userDoc._id);
    if (!record.linkedPhone) {
      throw new CodedException({
        message: "There's no phone number on your BVN. Please verify with a selfie instead.",
        code: 'BVN_NO_PHONE',
        nextStep: ResumeStep.FACE,
      });
    }

    let expiresInSeconds: number;
    try {
      expiresInSeconds = await this.otp.send(
        userDoc,
        progress,
        OtpPurpose.BVN_PHONE,
        `234${record.linkedPhone.slice(1)}`,
      );
    } catch (error) {
      if (error instanceof HttpException && error.getStatus() === TOO_MANY_REQUESTS) throw error;

      // couldn't send the SMS, let them use the selfie
      await this.openFaceFallback(progress);
      throw new CodedException({
        message: "We couldn't send your verification code. Please try again or use alternative verification.",
        code: 'OTP_DELIVERY_FAILED',
        nextStep: ResumeStep.FACE,
      });
    }

    await this.onboarding.updateOne({ _id: progress._id }, { $set: { 'verification.bvnOtpSentAt': new Date() } });

    return {
      data: { bvnPhone: progress.verification?.bvnPhoneMasked, expiresInSeconds, nextStep: ResumeStep.BVN_OTP },
      message: "We've sent an OTP to your BVN-linked phone number.",
    };
  }

  /**
   * Step 4, check the code. If it's right the BVN is verified and we create the wallet.
   * 3 wrong codes locks it for 15 mins and opens up the selfie option.
   */
  async verifyBvnOtp(userDoc: User, payload: VerifyBvnOtpDto): Promise<ServiceResponse<any>> {
    const progress = await this.submittedProgress(userDoc);

    try {
      await this.otp.consume(userDoc, progress, payload.otp, OtpPurpose.BVN_PHONE);
    } catch (error) {
      if (error instanceof HttpException && error.getStatus() === TOO_MANY_REQUESTS) {
        await this.openFaceFallback(progress);
        throw new CodedException(
          {
            message: `We couldn't verify your BVN using OTP. Try again in ${LOCK_MINUTES} minutes, or use alternative verification.`,
            code: 'BVN_OTP_LOCKED',
            nextStep: ResumeStep.FACE,
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      throw error;
    }

    return await this.markBvnVerified(userDoc, progress, BvnVerifiedBy.OTP);
  }

  /**
   * "Can't access this phone number?" switches them to the selfie.
   */
  async startFace(userDoc: User): Promise<ServiceResponse<any>> {
    const progress = await this.submittedProgress(userDoc);
    await this.openFaceFallback(progress);

    return {
      data: { nextStep: ResumeStep.FACE },
      message: 'You can complete verification using a selfie instead.',
    };
  }

  /**
   * Selfie fallback, compared with the BVN photo. 3 fails locks it for 15 mins.
   */
  async verifyFace(userDoc: User, payload: FaceCheckDto): Promise<ServiceResponse<any>> {
    const progress = await this.submittedProgress(userDoc);
    if (!FACE_OPEN.includes(progress.verification?.face)) {
      throw new ForbiddenException('Please verify with the code sent to your BVN-linked phone number first.');
    }

    assertNotLocked(progress.faceLockedUntil, 'Too many failed selfie attempts.');

    const selfie = payload.selfie.replace(/^data:image\/[a-z]+;base64,/i, '').trim();
    if (!/^[A-Za-z0-9+/=\s]+$/.test(selfie) || selfie.length < 1000) {
      throw new BadRequestException('Please take a clear selfie and try again.');
    }

    await this.onboarding.updateOne({ _id: progress._id }, { $set: { 'verification.face': FaceStatus.PENDING } });

    const record = await this.pendingBvn(userDoc._id);
    const bvn = decryptSecret(record.idNumberEncrypted!);
    const result = await this.kycProvider.verifyFace({ userId: String(userDoc._id), bvn, selfie });

    await this.kyc.create({
      userId: userDoc._id,
      merchantId: progress.merchantId,
      type: KycType.FACE,
      provider: result.provider,
      idNumberMasked: record.idNumberMasked,
      // different hash per attempt, otherwise the unique index blocks retries
      idNumberHash: hashIdNumber(KycType.FACE, `${bvn}:${Date.now()}`),
      providerReference: result.providerReference,
      status: result.verified ? KycStatus.VERIFIED : KycStatus.FAILED,
      ...(result.verified ? { verifiedAt: new Date() } : { failureReason: result.failureReason }),
    });

    if (!result.verified) {
      await this.onboarding.updateOne({ _id: progress._id }, { $set: { 'verification.face': FaceStatus.FAILED } });
      await this.recordFailure(progress, 'faceFailedAttempts', 'faceLockedUntil', FACE_MAX_FAILED_ATTEMPTS);
      throw new CodedException(
        {
          message: "Face doesn't match BVN records. Please try again.",
          code: 'FACE_MISMATCH',
          nextStep: ResumeStep.FACE,
        },
        HttpStatus.BAD_REQUEST,
      );
    }

    return await this.markBvnVerified(userDoc, progress, BvnVerifiedBy.FACE);
  }

  /**
   * PRIVATE METHODS
   */

  // BVN is verified, save it and kick off the wallet
  private async markBvnVerified(
    userDoc: User,
    progress: MerchantOnboardingDocument,
    method: BvnVerifiedBy,
  ): Promise<ServiceResponse<any>> {
    const record = await this.pendingBvn(userDoc._id);

    try {
      await this.kyc.updateOne(
        { _id: record._id },
        { $set: { status: KycStatus.VERIFIED, verifiedAt: new Date(), merchantId: progress.merchantId } },
      );
    } catch (error: any) {
      if (error?.code === DUPLICATE_KEY) throw new ConflictException('This BVN is already linked to an account.');
      throw error;
    }

    await this.onboarding.updateOne(
      { _id: progress._id },
      {
        $set: {
          'verification.bvn': BvnStatus.VERIFIED,
          'verification.bvnVerifiedBy': method,
          'verification.face': method === BvnVerifiedBy.FACE ? FaceStatus.VERIFIED : FaceStatus.NOT_REQUIRED,
          'verification.wallet': WalletSetupStatus.PENDING,
          faceFailedAttempts: 0,
        },
        $unset: { faceLockedUntil: 1 },
      },
    );

    await this.notification.notify({
      userId: userDoc._id,
      type: method === BvnVerifiedBy.FACE ? NotificationType.FACE_VERIFIED : NotificationType.BVN_VERIFIED,
      title: 'BVN verified',
      body:
        method === BvnVerifiedBy.FACE
          ? 'Your identity has been successfully verified.'
          : 'Your BVN has been successfully verified.',
    });

    const merchant = await this.merchant.findById(progress.merchantId!);
    const nin = await this.verifiedNin(userDoc._id);
    await this.walletService.requestCreation({
      ownerType: MerchantType.STANDARD,
      merchantId: merchant._id,
      merchantCode: merchant.merchantId,
      userId: userDoc._id,
      businessName: progress.businessProfile?.businessName ?? merchant.name,
      firstName: nin.verifiedName!.firstName,
      lastName: nin.verifiedName!.lastName,
      phone: `0${userDoc.phone}`,
      email: userDoc.email,
      bvn: decryptSecret(record.idNumberEncrypted!),
    });

    return {
      data: { nextStep: ResumeStep.WALLET_PENDING },
      message: "Your identity has been verified. We're creating your OnCRE wallet.",
    };
  }

  private async openFaceFallback(progress: MerchantOnboardingDocument): Promise<void> {
    if (FACE_OPEN.includes(progress.verification?.face)) return;

    await this.onboarding.updateOne({ _id: progress._id }, { $set: { 'verification.face': FaceStatus.AVAILABLE } });
  }

  private async recordFailure(
    progress: MerchantOnboardingDocument,
    counter: 'bvnFailedAttempts' | 'faceFailedAttempts',
    lockField: 'bvnLockedUntil' | 'faceLockedUntil',
    max: number,
  ): Promise<void> {
    const fresh = await this.onboarding.findById(progress._id);
    const attempts = (fresh?.[counter] ?? 0) + 1;

    await this.onboarding.updateOne(
      { _id: progress._id },
      { $set: attempts >= max ? { [counter]: 0, [lockField]: minutesFromNow(LOCK_MINUTES) } : { [counter]: attempts } },
    );
  }

  // has to have finished sign-up
  private async signedUpProgress(userDoc: User): Promise<MerchantOnboardingDocument> {
    const progress = await this.onboarding.findOne({ userId: userDoc._id });
    if (!progress || progress.step !== OnboardingStep.IDENTITY_VERIFIED || !progress.merchantId) {
      throw new ForbiddenException('Please finish signing up first.');
    }

    return progress;
  }

  private async submittedProgress(userDoc: User): Promise<MerchantOnboardingDocument> {
    const progress = await this.signedUpProgress(userDoc);
    const bvn = progress.verification?.bvn;

    if (bvn === BvnStatus.VERIFIED) throw new ConflictException('Your BVN is already verified.');
    if (bvn !== BvnStatus.SUBMITTED) {
      throw new CodedException({
        message: 'Please enter your BVN first.',
        code: 'BVN_REQUIRED',
        nextStep: ResumeStep.BVN,
      });
    }

    return progress;
  }

  private async pendingBvn(userId: ObjectId): Promise<MerchantKycDocument> {
    const record = await this.kyc.merchantKycModel
      .findOne({ userId, type: KycType.BVN, status: KycStatus.PENDING })
      .select('+linkedPhone +idNumberEncrypted')
      .exec();
    if (!record?.idNumberEncrypted) {
      throw new CodedException({
        message: 'Please enter your BVN again.',
        code: 'BVN_REQUIRED',
        nextStep: ResumeStep.BVN,
      });
    }

    return record;
  }

  private async verifiedNin(userId: ObjectId): Promise<MerchantKycDocument> {
    const record = await this.kyc.findOne({ userId, type: KycType.NIN, status: KycStatus.VERIFIED });
    if (!record?.verifiedName) throw new NotFoundException('Verified NIN not found. Please contact OnCRE support.');

    return record;
  }

  private future(date?: Date): Date | undefined {
    return date && date > new Date() ? date : undefined;
  }
}
