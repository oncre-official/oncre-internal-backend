import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';

import { IAuthUser } from '@on/app/auth/types/auth.interface';
import { AccountTier, ResumeStep, WalletSetupStatus } from '@on/app/onboarding/types/onboarding.interface';
import { CodedException } from '@on/handlers/exceptions/coded.exception';

import { resumeStepFor } from '../helpers/verification';

/**
 * Blocks wallet routes for anyone not on tier 2.
 * Reads the onboarding record jwt.strategy already put on request.user, so no extra db call.
 * Has to come after JwtAuthGuard.
 */
@Injectable()
export class Tier2Guard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const progress = context.switchToHttp().getRequest<{ user?: IAuthUser }>().user?.merchantOnboarding;

    if (progress?.tier === AccountTier.WALLET) return true;

    if (progress?.verification?.wallet === WalletSetupStatus.PENDING) {
      throw new CodedException({
        message: "Your wallet is being created. We'll notify you once it is ready.",
        code: 'WALLET_PENDING',
        nextStep: ResumeStep.WALLET_PENDING,
      });
    }

    throw new CodedException({
      message: 'Your wallet is restricted. Complete your BVN verification to create your wallet and unlock payments.',
      code: 'WALLET_RESTRICTED',
      nextStep: progress ? resumeStepFor(progress) : ResumeStep.BUSINESS_DETAILS,
    });
  }
}
