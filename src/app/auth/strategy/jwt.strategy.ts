import { Injectable, UnauthorizedException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { PassportStrategy } from '@nestjs/passport';
import { Model } from 'mongoose';
import { ExtractJwt, Strategy } from 'passport-jwt';

import { Merchant, MerchantDocument } from '@on/app/merchant/model/merchant.model';
import { MerchantStatus } from '@on/app/merchant/types/index.interface';
import { MerchantOnboardingRepository } from '@on/app/onboarding/repository/merchant-onboarding.repository';
import { RoleRepository } from '@on/app/role/repository/role.repository';
import { UserRepository } from '@on/app/user/repository/user.repository';
import { config } from '@on/config';
import { UserStatus } from '@on/enum';

import { IAuthUser, IJwtPayload } from '../types/auth.interface';

const BLOCKED_USER_STATUSES = [UserStatus.INACTIVE, UserStatus.SUSPENDED];
const BLOCKED_MERCHANT_STATUSES = [MerchantStatus.IN_ACTIVE, MerchantStatus.SUSPENDED];

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  private merchantRoleId?: string;

  constructor(
    private readonly user: UserRepository,
    private readonly merchantOnboarding: MerchantOnboardingRepository,
    private readonly role: RoleRepository,
    @InjectModel(Merchant.name) private readonly merchant: Model<MerchantDocument>,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: config.jwt.secret,
    });
  }

  async validate(payload: IJwtPayload): Promise<IAuthUser> {
    const options = {
      populate: [{ path: 'role' }, { path: 'staff' }],
    };

    const user: IAuthUser = await this.user.findById(payload._id, options);
    if (!user) throw new UnauthorizedException('User no longer exists.');

    // merchants only sign in with the PIN (token has sv). a token from the password login doesn't count for them
    if (typeof payload.sv !== 'number') {
      if (String(user.roleId) === (await this.merchantRole())) {
        throw new UnauthorizedException('Please sign in on the OnCRE app.');
      }
      return user;
    }

    // merchant tokens: PIN reset bumps sv so the old tokens stop working
    const progress = await this.merchantOnboarding.findOne({ userId: user._id });
    if ((progress?.sessionVersion ?? 0) !== payload.sv) {
      throw new UnauthorizedException('Your session has ended. Please sign in again.');
    }

    // deactivated or suspended by staff: stop now, not when the token runs out
    const merchant = await this.merchant.findOne({ userId: user._id }, { status: 1 }).lean().exec();
    if (
      BLOCKED_USER_STATUSES.includes(user.status) ||
      (merchant && BLOCKED_MERCHANT_STATUSES.includes(merchant.status))
    ) {
      throw new UnauthorizedException('Your account is not active. Please contact OnCRE support.');
    }

    // on request.user so the tier guard and controllers (@User()) don't fetch them again
    user.merchantOnboarding = progress ?? undefined;
    user.deviceId = payload.did;

    return user;
  }

  private async merchantRole(): Promise<string | undefined> {
    if (!this.merchantRoleId) {
      const role = await this.role.findOne({ name: 'merchant' });
      this.merchantRoleId = role ? String(role._id) : undefined;
    }

    return this.merchantRoleId;
  }
}
