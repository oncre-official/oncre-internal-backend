import { MerchantOnboardingDocument } from '@on/app/onboarding/model/merchant-onboarding.model';
import {
  AccountTier,
  BusinessStatus,
  BvnStatus,
  FaceStatus,
  ResumeStep,
  WalletSetupStatus,
} from '@on/app/onboarding/types/onboarding.interface';

/**
 * Works out which screen to resume on from the saved statuses,
 * so it's the same no matter which phone they use.
 */
export function resumeStepFor(
  progress: Pick<MerchantOnboardingDocument, 'tier' | 'verification' | 'otpLockedUntil'>,
): ResumeStep {
  const state = progress.verification;

  if (progress.tier === AccountTier.WALLET || state?.wallet === WalletSetupStatus.ACTIVE) return ResumeStep.NONE;
  if (!state || state.business !== BusinessStatus.COMPLETED) return ResumeStep.BUSINESS_DETAILS;
  if (state.bvn === BvnStatus.VERIFIED) return ResumeStep.WALLET_PENDING;
  if (state.bvn !== BvnStatus.SUBMITTED) return ResumeStep.BVN;

  // BVN submitted but not verified yet. if the selfie was opened we go there,
  // they can still go back and retry the code from that screen
  if ([FaceStatus.AVAILABLE, FaceStatus.PENDING, FaceStatus.FAILED].includes(state.face)) return ResumeStep.FACE;
  if (!state.bvnPhoneMasked) return ResumeStep.FACE;
  if (state.bvnOtpSentAt) return ResumeStep.BVN_OTP;

  return ResumeStep.BVN_PHONE;
}
