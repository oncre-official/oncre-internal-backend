import { BadRequestException, ForbiddenException } from '@nestjs/common';

import { TokenType } from '@on/enum';
import { errorOf, id, mockRepo } from '@on/test-utils/mocks';

import { AuthService } from './auth.service';

jest.mock('@on/helpers/password', () => ({
  hashResource: jest.fn((value: string) => Promise.resolve(`hashed:${value}`)),
  compareResource: jest.fn((value: string, hash: string) => Promise.resolve(hash === `hashed:${value}`)),
}));

function setup(roleName = 'admin') {
  const user = {
    _id: id(),
    email: 'staff@oncre.com',
    password: 'hashed:secret',
    role: { name: roleName },
    toJSON: () => ({ email: 'staff@oncre.com' }),
  };
  const userRepo = mockRepo();
  userRepo.findOne.mockResolvedValue(user);
  const token = mockRepo();
  const jwt = { sign: jest.fn(() => 'jwt') };
  const userService = { createVerificationOtp: jest.fn().mockResolvedValue('482913') };

  const service = new AuthService(jwt as any, userRepo, token, userService as any);

  return { service, user, userRepo, token, jwt, userService };
}

describe('AuthService', () => {
  it('forgot password sends the code by SMS and never returns it', async () => {
    const t = setup();

    const result = await t.service.forgetPassword({ value: 'staff@oncre.com' });

    expect(t.userService.createVerificationOtp).toHaveBeenCalledWith(t.user, TokenType.PASSWORD_RESET);
    expect(JSON.stringify(result)).not.toContain('482913');
  });

  it('merchants cannot use the password login or reset', async () => {
    const t = setup('merchant');

    await expect(t.service.signin({ value: 'staff@oncre.com', password: 'secret' })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(t.service.forgetPassword({ value: 'staff@oncre.com' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(t.userService.createVerificationOtp).not.toHaveBeenCalled();
  });

  it('reset: each guess is counted before it is checked, and only this user’s code counts', async () => {
    const t = setup();
    t.token.findOneAndUpdate.mockResolvedValue({ token: '482913' });

    const error = await errorOf(
      t.service.resetPassword({ value: 'staff@oncre.com', otp: '000000', newPassword: 'new-secret' }),
    );

    expect(error).toBeInstanceOf(BadRequestException);
    const [query, update] = t.token.findOneAndUpdate.mock.calls[0];
    expect(query).toMatchObject({ userId: t.user._id, type: TokenType.PASSWORD_RESET });
    expect(query.$or).toContainEqual({ attempts: { $lt: 5 } });
    expect(update).toEqual({ $inc: { attempts: 1 } });
    expect(t.userRepo.updateById).not.toHaveBeenCalled();
  });

  it('reset: out of tries or expired, the code no longer works', async () => {
    const t = setup();
    t.token.findOneAndUpdate.mockResolvedValue(null);

    const error = await errorOf(
      t.service.resetPassword({ value: 'staff@oncre.com', otp: '482913', newPassword: 'new-secret' }),
    );

    expect(error.message).toContain('request a new one');
    expect(t.userRepo.updateById).not.toHaveBeenCalled();
  });

  it('reset: the right code changes the password and removes the code', async () => {
    const t = setup();
    t.token.findOneAndUpdate.mockResolvedValue({ token: '482913' });

    await t.service.resetPassword({ value: 'staff@oncre.com', otp: '482913', newPassword: 'new-secret' });

    expect(t.userRepo.updateById).toHaveBeenCalledWith(t.user._id, {
      password: 'hashed:new-secret',
      passwordChanged: true,
    });
    expect(t.token.deleteMany).toHaveBeenCalledWith({ userId: t.user._id, type: TokenType.PASSWORD_RESET });
  });
});
