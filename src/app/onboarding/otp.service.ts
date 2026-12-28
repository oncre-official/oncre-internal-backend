import { BadRequestException, HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { ObjectId } from 'mongodb';

import { User } from '@on/app/user/model/user.model';
import { TokenRepository } from '@on/app/user/repository/token.repository';
import { TokenType } from '@on/enum';
import { SmsService } from '@on/services/sms/service';

import {
  assertNotLocked,
  generateOtp,
  hashOtp,
  INVALID_CODE,
  minutesFromNow,
  OTP_LOCK_MINUTES,
  OTP_MAX_FAILED_ATTEMPTS,
  OTP_MAX_SENDS_PER_HOUR,
  OTP_RESEND_COOLDOWN_SECONDS,
  OTP_TTL_SECONDS,
  safeEqual,
} from './helpers';
import { MerchantOnboardingDocument } from './model/merchant-onboarding.model';
import { MerchantOnboardingRepository } from './repository/merchant-onboarding.repository';
import { OtpPurpose } from './types/otp.interface';

const MESSAGES: Record<OtpPurpose, (otp: string, minutes: number) => string> = {
  [OtpPurpose.SIGNUP]: (otp, minutes) =>
    `Your OnCRE verification code is ${otp}. It expires in ${minutes} minutes. Do not share it with anyone.`,
  [OtpPurpose.CREATE_PIN]: (otp, minutes) =>
    `Your OnCRE code to create your PIN is ${otp}. It expires in ${minutes} minutes. Do not share it with anyone.`,
  [OtpPurpose.RESET_PIN]: (otp, minutes) =>
    `Your OnCRE PIN reset code is ${otp}. It expires in ${minutes} minutes. Do not share it with anyone.`,
  [OtpPurpose.BVN_PHONE]: (otp, minutes) =>
    `Your OnCRE code to verify your BVN is ${otp}. It expires in ${minutes} minutes. Do not share it with anyone.`,
};

// separate token type for BVN so a sign-up code can't be used there
function tokenTypeFor(purpose: OtpPurpose): TokenType {
  return purpose === OtpPurpose.BVN_PHONE ? TokenType.BVN_VERIFICATION : TokenType.PHONE_VERIFICATION;
}

/**
 * Sends and checks OTPs (sign-up, PIN reset, BVN phone).
 * 60s between sends, max 5 an hour, 3 wrong codes locks it for 15 mins.
 */
@Injectable()
export class OtpService {
  constructor(
    private readonly onboarding: MerchantOnboardingRepository,
    private readonly token: TokenRepository,
    private readonly sms: SmsService,
  ) {}

  // toPhone is for the BVN phone (with country code). otherwise it goes to the user's phone
  async send(user: User, progress: MerchantOnboardingDocument, purpose: OtpPurpose, toPhone?: string): Promise<number> {
    const now = new Date();
    const type = tokenTypeFor(purpose);

    assertNotLocked(progress.otpLockedUntil, 'Too many wrong codes.');

    if (progress.lastOtpSentAt) {
      const waitSeconds = Math.ceil(
        OTP_RESEND_COOLDOWN_SECONDS - (now.getTime() - progress.lastOtpSentAt.getTime()) / 1000,
      );
      if (waitSeconds > 0) {
        throw new HttpException(
          `Please wait ${waitSeconds} seconds before requesting a new code.`,
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    }

    const windowExpired =
      !progress.otpWindowStartedAt || now.getTime() - progress.otpWindowStartedAt.getTime() > 60 * 60 * 1000;
    const sendCount = windowExpired ? 0 : progress.otpSendCount;

    if (sendCount >= OTP_MAX_SENDS_PER_HOUR) {
      throw new HttpException('Too many codes requested. Please try again in an hour.', HttpStatus.TOO_MANY_REQUESTS);
    }

    const otp = generateOtp();

    await this.token.deleteMany({ userId: user._id, type });
    await this.token.create({
      userId: user._id,
      type,
      token: hashOtp(otp),
      expiresAt: new Date(now.getTime() + OTP_TTL_SECONDS * 1000),
    });

    await this.sms.send(toPhone ?? `${user.countryCode}${user.phone}`, MESSAGES[purpose](otp, OTP_TTL_SECONDS / 60));

    await this.onboarding.updateOne(
      { _id: progress._id },
      {
        $set: {
          lastOtpSentAt: now,
          otpSendCount: sendCount + 1,
          ...(windowExpired ? { otpWindowStartedAt: now } : {}),
        },
      },
    );

    return OTP_TTL_SECONDS;
  }

  /**
   * Verify the OTP. The code is deleted once used.
   */
  async consume(
    user: User,
    progress: MerchantOnboardingDocument,
    otp: string,
    purpose: OtpPurpose = OtpPurpose.SIGNUP,
  ): Promise<void> {
    assertNotLocked(progress.otpLockedUntil, 'Too many wrong codes.');

    // count the try before checking the code, so a burst of guesses still only gets 3
    const now = new Date();
    const reserved = await this.onboarding.findOneAndUpdate(
      {
        _id: progress._id,
        $and: [
          { $or: [{ otpLockedUntil: { $exists: false } }, { otpLockedUntil: { $lte: now } }] },
          { $or: [{ otpFailedAttempts: { $exists: false } }, { otpFailedAttempts: { $lt: OTP_MAX_FAILED_ATTEMPTS } }] },
        ],
      },
      { $inc: { otpFailedAttempts: 1 } },
    );
    if (!reserved) await this.refuseTry(progress._id);

    const type = tokenTypeFor(purpose);
    const token = await this.token.findOne({ userId: user._id, type });
    const isValid = Boolean(token) && token.expiresAt > new Date() && safeEqual(hashOtp(otp), token.token);

    if (!isValid) {
      if ((reserved!.otpFailedAttempts ?? 1) >= OTP_MAX_FAILED_ATTEMPTS) {
        await this.lock(user, progress._id, type);
        throw new HttpException(
          `Too many wrong codes. Please try again in ${OTP_LOCK_MINUTES} minutes.`,
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      throw new BadRequestException(INVALID_CODE);
    }

    await this.token.deleteMany({ userId: user._id, type });
    await this.onboarding.updateOne(
      { _id: progress._id },
      { $set: { otpFailedAttempts: 0 }, $unset: { otpLockedUntil: 1 } },
    );
  }

  // 3rd wrong code: the code is thrown away and they wait 15 mins
  private async lock(user: User, progressId: ObjectId, type: TokenType): Promise<void> {
    await this.token.deleteMany({ userId: user._id, type });
    await this.onboarding.updateOne(
      { _id: progressId },
      { $set: { otpFailedAttempts: 0, otpLockedUntil: minutesFromNow(OTP_LOCK_MINUTES) } },
    );
  }

  // no try left right now. if another request is still on the 3rd try, lock it here so this can't hang
  private async refuseTry(progressId: ObjectId): Promise<never> {
    const fresh = await this.onboarding.findById(progressId);

    let lockedUntil = fresh?.otpLockedUntil;
    if (!lockedUntil || lockedUntil <= new Date()) {
      lockedUntil = minutesFromNow(OTP_LOCK_MINUTES);
      await this.onboarding.updateOne(
        { _id: progressId },
        { $set: { otpFailedAttempts: 0, otpLockedUntil: lockedUntil } },
      );
    }

    assertNotLocked(lockedUntil, 'Too many wrong codes.');
    throw new HttpException('Too many wrong codes. Please try again later.', HttpStatus.TOO_MANY_REQUESTS);
  }
}
