import * as crypto from 'crypto';

import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common';

import { TokenType } from '@on/enum';
import { normalizePhoneNumber } from '@on/helpers';
import { compareResource, hashResource } from '@on/helpers/password';
import { TermiiService } from '@on/services/termii/service';
import { ServiceResponse } from '@on/utils/types';

import { RoleRepository } from '../role/repository/role.repository';

import { ChangePasswordDto } from './dto/pin.dto';
import { UserDto } from './dto/user.dto';
import { User } from './model/user.model';
import { TokenRepository } from './repository/token.repository';
import { UserRepository } from './repository/user.repository';

@Injectable()
export class UserService {
  constructor(
    private readonly user: UserRepository,
    private readonly termii: TermiiService,
    private readonly token: TokenRepository,
    private readonly role: RoleRepository,
  ) {}

  public async profile(userDoc: User): Promise<ServiceResponse<User>> {
    const { _id } = userDoc;

    const options = {
      populate: [
        { path: 'staff' },
        { path: 'role', populate: { path: 'permissions', populate: { path: 'permission' } } },
      ],
    };

    const user = await this.user.findById(_id, options);

    return { data: user, message: 'Profile fetched successfully.' };
  }

  public async update(userDoc: User, payload: UserDto): Promise<ServiceResponse<null>> {
    const { _id } = userDoc;
    const { phone } = payload;

    const user = await this.user.findById(_id);

    // only email and phone can change here. role, password, status and the rest have their own routes
    const updatePayload: Record<string, unknown> = {};
    let phoneChanged = false;

    const email = payload.email?.trim().toLowerCase();
    if (email && email !== user.email) {
      const taken = await this.user.count({ email, _id: { $ne: _id } });
      if (taken) throw new ConflictException('User with this email already exists.');

      updatePayload.email = email;
    }

    if (phone && phone !== user.phone) {
      // a merchant resets their PIN through this phone, so a token alone can't change it
      const role = await this.role.findById(user.roleId);
      if (role?.name === 'merchant') {
        throw new ForbiddenException('To change your phone number, please contact OnCRE support.');
      }

      const existing = await this.user.findOne({ phone, _id: { $ne: _id } });
      if (existing) throw new ConflictException('User with this phone number already exists.');

      updatePayload.phone = phone;
      updatePayload.phoneVerified = false;
      phoneChanged = true;
    }

    await this.user.updateById(_id, updatePayload);

    if (phoneChanged) {
      const updatedUser = await this.user.findById(_id);
      await this.createVerificationOtp(updatedUser);
    }

    return {
      data: null,
      message: phoneChanged ? 'Profile updated. OTP sent for verification.' : 'Profile updated successfully.',
    };
  }

  public async updatePassword(userDoc: User, payload: ChangePasswordDto): Promise<ServiceResponse<User>> {
    const { _id } = userDoc;

    const { oldPassword, newPassword } = payload;

    const user = await this.user.findById(_id);

    const isEqual = await compareResource(oldPassword, user.password);
    if (!isEqual) throw new BadRequestException('Old pin incorrect');

    const hash = await hashResource(newPassword);

    await this.user.updateById(userDoc._id, { password: hash });

    return { data: user, message: 'User password change successfully.' };
  }

  /**
   * UTILITY METHOD
   **/

  public async createVerificationOtp(user: User, type: TokenType = TokenType.PHONE_VERIFICATION) {
    const otpCode = crypto.randomInt(100000, 1000000);
    const expires_at = new Date(Date.now() + 10 * 60 * 1000);

    await this.token.deleteMany({ userId: user._id, type });

    const token = String(otpCode);

    await this.token.create({
      userId: user._id,
      token,
      type,
      expires_at,
    });

    const message = `Your Oncre otp code is ${token} valid for 10 minutes`;
    const to = normalizePhoneNumber(user.phone);

    await this.termii.sendMessage(to, message);

    return token;
  }
}
