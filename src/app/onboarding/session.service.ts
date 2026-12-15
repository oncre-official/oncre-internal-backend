import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';

import { User } from '@on/app/user/model/user.model';

import {
  ONBOARDING_TOKEN_SCOPE,
  ONBOARDING_TOKEN_TTL_SECONDS,
  onboardingTokenSecret,
  PIN_RESET_TOKEN_SCOPE,
  PIN_RESET_TOKEN_TTL_SECONDS,
  pinResetTokenSecret,
} from './helpers';

/**
 * Merchant tokens.
 */
@Injectable()
export class MerchantSessionService {
  constructor(private readonly jwt: JwtService) {}

  /**
   * Login token. sv is checked in JwtStrategy so a PIN reset can sign out old sessions.
   * did is the device id we gave the phone.
   */
  async issueLoginToken(user: User, sessionVersion: number, deviceId: string): Promise<string> {
    return await this.jwt.signAsync({ _id: String(user._id), sv: sessionVersion, did: deviceId });
  }

  /**
   * Onboarding token, used for the steps after phone verification. Not valid for JwtAuthGuard.
   */
  async issueOnboardingToken(user: User): Promise<string> {
    return await this.jwt.signAsync(
      { _id: String(user._id), scope: ONBOARDING_TOKEN_SCOPE },
      { secret: onboardingTokenSecret(), expiresIn: ONBOARDING_TOKEN_TTL_SECONDS },
    );
  }

  // sv makes the reset token single use: the reset bumps sessionVersion
  async issuePinResetToken(user: User, sessionVersion: number): Promise<string> {
    return await this.jwt.signAsync(
      { _id: String(user._id), sv: sessionVersion, scope: PIN_RESET_TOKEN_SCOPE },
      { secret: pinResetTokenSecret(), expiresIn: PIN_RESET_TOKEN_TTL_SECONDS },
    );
  }

  async verifyPinResetToken(token: string): Promise<{ userId: string; sessionVersion: number }> {
    let payload: { _id?: string; sv?: number; scope?: string };
    try {
      payload = await this.jwt.verifyAsync(token, { secret: pinResetTokenSecret() });
    } catch {
      throw new UnauthorizedException('Your reset session has expired. Please start again.');
    }

    if (payload.scope !== PIN_RESET_TOKEN_SCOPE || !payload._id || typeof payload.sv !== 'number') {
      throw new UnauthorizedException('Invalid reset token.');
    }

    return { userId: payload._id, sessionVersion: payload.sv };
  }
}
