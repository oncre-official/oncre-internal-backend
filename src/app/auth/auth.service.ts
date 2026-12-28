import * as crypto from 'crypto';

import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';

import { TokenType } from '@on/enum';
import { compareResource, hashResource } from '@on/helpers/password';
import { buildUserLookupQuery } from '@on/helpers/user';
import { ServiceResponse } from '@on/utils/types';

import { User } from '../user/model/user.model';
import { TokenRepository } from '../user/repository/token.repository';
import { UserRepository } from '../user/repository/user.repository';

import { UserService } from './../user/user.service';
import { LoginDto, ResetPasswordDto, SharedAuthDto } from './dto/auth.dto';
import { IUserToken } from './types/auth.interface';

const MAX_RESET_ATTEMPTS = 5;

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly jwt: JwtService,
    private readonly user: UserRepository,
    private readonly token: TokenRepository,
    private readonly userService: UserService,
  ) {}

  public async signin(payload: LoginDto): Promise<ServiceResponse<IUserToken>> {
    const { value, password } = payload;

    const userLookup = buildUserLookupQuery(value);
    const conditions = [userLookup];

    const options = {
      populate: [{ path: 'role' }, { path: 'staff' }],
    };

    const user = await this.user.findOne({ $or: conditions }, options);
    if (!user) throw new NotFoundException('User with this phone number or email does not exist.');
    this.refuseMerchant(user);

    const isValidPassword: boolean = await compareResource(password, user.password);
    if (!isValidPassword) throw new BadRequestException('Incorrect password provided');

    const jwt = this.jwt.sign({ ...user.toJSON() });
    this.logger.log('A user has logged in');

    const data = {
      user,
      token: jwt,
    };

    return { data, message: 'User login successfully.' };
  }

  public async forgetPassword(payload: SharedAuthDto): Promise<ServiceResponse<any>> {
    const { value } = payload;

    const userLookup = buildUserLookupQuery(value);
    const conditions = [userLookup];

    const user = await this.user.findOne({ $or: conditions }, { populate: [{ path: 'role' }] });
    if (!user) throw new NotFoundException('User with this phone number or email does not exist.');
    this.refuseMerchant(user);

    // the code only goes out by SMS, never in the response
    await this.userService.createVerificationOtp(user, TokenType.PASSWORD_RESET);

    const data = { userId: user._id };

    return { data, message: 'OTP sent for Password reset.' };
  }

  public async resetPassword(payload: ResetPasswordDto): Promise<ServiceResponse<IUserToken>> {
    const { newPassword, otp, value } = payload;

    const userLookup = buildUserLookupQuery(value);
    const conditions = [userLookup];

    const user = await this.user.findOne({ $or: conditions }, { populate: [{ path: 'role' }] });
    if (!user) throw new NotFoundException('User with this phone number or email does not exist.');
    this.refuseMerchant(user);

    // count the guess before checking it, so sending lots at once still only gets 5 tries
    const token = await this.token.findOneAndUpdate(
      {
        userId: user._id,
        type: TokenType.PASSWORD_RESET,
        expiresAt: { $gt: new Date() },
        $or: [{ attempts: { $exists: false } }, { attempts: { $lt: MAX_RESET_ATTEMPTS } }],
      },
      { $inc: { attempts: 1 } },
    );
    if (!token) throw new BadRequestException('Invalid or expired OTP. Please request a new one.');

    const given = Buffer.from(String(otp));
    const expected = Buffer.from(String(token.token));
    if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
      throw new BadRequestException('Invalid OTP code.');
    }

    const hash = await hashResource(newPassword);

    await this.user.updateById(user._id, { password: hash, passwordChanged: true });
    await this.token.deleteMany({ userId: user._id, type: TokenType.PASSWORD_RESET });

    const jwt = this.jwt.sign(user.toJSON());

    const data = {
      user,
      token: jwt,
    };

    return { data, message: 'Password reset successfully.' };
  }

  // merchants sign in on the app with their PIN, never with a password
  private refuseMerchant(user: User): void {
    if (user.role?.name === 'merchant') {
      throw new ForbiddenException('Merchants sign in on the OnCRE app with their PIN.');
    }
  }
}
