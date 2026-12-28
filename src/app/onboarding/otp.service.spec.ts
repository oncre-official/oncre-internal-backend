import { HttpStatus } from '@nestjs/common';

import { TokenType } from '@on/enum';
import { errorOf, id, mockRepo } from '@on/test-utils/mocks';

import { hashOtp } from './helpers';
import { OtpService } from './otp.service';
import { OtpPurpose } from './types/otp.interface';

jest.mock('@on/config', () => ({ config: { kyc: { hashSecret: 'test-secret' } } }));

function setup(progressOverrides: Record<string, unknown> = {}) {
  const user = { _id: id(), countryCode: '234', phone: '8012345678' };
  const progress = { _id: id(), otpFailedAttempts: 0, otpSendCount: 0, ...progressOverrides };
  const onboarding = mockRepo();
  // the try is counted first, in one atomic update
  onboarding.findOneAndUpdate.mockImplementation(() =>
    Promise.resolve({ ...progress, otpFailedAttempts: (progress.otpFailedAttempts ?? 0) + 1 }),
  );
  const token = mockRepo();
  const sms = { send: jest.fn().mockResolvedValue({}) };

  return { service: new OtpService(onboarding, token, sms as any), user, progress, onboarding, token, sms };
}

describe('OtpService', () => {
  it('sends the sign-up code to the user phone', async () => {
    const t = setup();

    await t.service.send(t.user as any, t.progress as any, OtpPurpose.SIGNUP);

    expect(t.sms.send).toHaveBeenCalledWith('2348012345678', expect.stringContaining('verification code'));
    expect(t.token.create).toHaveBeenCalledWith(expect.objectContaining({ type: TokenType.PHONE_VERIFICATION }));
  });

  it('sends the BVN code to the BVN phone, kept apart from sign-up codes', async () => {
    const t = setup();

    await t.service.send(t.user as any, t.progress as any, OtpPurpose.BVN_PHONE, '2348099998888');

    expect(t.sms.send).toHaveBeenCalledWith('2348099998888', expect.stringContaining('verify your BVN'));
    expect(t.token.create).toHaveBeenCalledWith(expect.objectContaining({ type: TokenType.BVN_VERIFICATION }));
  });

  it('waits 60 seconds between codes', async () => {
    const t = setup({ lastOtpSentAt: new Date(Date.now() - 10_000) });

    const error = await errorOf(t.service.send(t.user as any, t.progress as any, OtpPurpose.SIGNUP));

    expect(error.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    expect(t.sms.send).not.toHaveBeenCalled();
  });

  it('accepts the right code once and resets the counter', async () => {
    const t = setup({ otpFailedAttempts: 2 });
    t.token.findOne.mockResolvedValue({ token: hashOtp('482913'), expiresAt: new Date(Date.now() + 60_000) });

    await t.service.consume(t.user as any, t.progress as any, '482913', OtpPurpose.BVN_PHONE);

    expect(t.token.findOne).toHaveBeenCalledWith({ userId: t.user._id, type: TokenType.BVN_VERIFICATION });
    expect(t.token.deleteMany).toHaveBeenCalledWith({ userId: t.user._id, type: TokenType.BVN_VERIFICATION });
    expect(t.onboarding.updateOne).toHaveBeenCalledWith(
      { _id: t.progress._id },
      { $set: { otpFailedAttempts: 0 }, $unset: { otpLockedUntil: 1 } },
    );
  });

  it('a wrong code counts; the 3rd starts a 15 minute wait', async () => {
    const t = setup({ otpFailedAttempts: 1 });
    t.token.findOne.mockResolvedValue({ token: hashOtp('482913'), expiresAt: new Date(Date.now() + 60_000) });

    const second = await errorOf(t.service.consume(t.user as any, t.progress as any, '000000'));
    expect(second.message).toBe('Invalid or expired code.');
    expect(t.onboarding.findOneAndUpdate.mock.calls[0][1]).toEqual({ $inc: { otpFailedAttempts: 1 } });

    t.onboarding.findOneAndUpdate.mockResolvedValue({ ...t.progress, otpFailedAttempts: 3 });
    const third = await errorOf(t.service.consume(t.user as any, t.progress as any, '000000'));
    expect(third.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    expect(third.message).toContain('15 minutes');
    const lock = t.onboarding.updateOne.mock.calls.at(-1)[1].$set.otpLockedUntil;
    expect((lock.getTime() - Date.now()) / 60000).toBeGreaterThan(14);
  });

  it('a burst of guesses: once the 3 tries are taken the rest are refused without checking', async () => {
    const t = setup({ otpFailedAttempts: 2 });
    t.onboarding.findOneAndUpdate.mockResolvedValue(null);
    t.onboarding.findById.mockResolvedValue({ ...t.progress, otpFailedAttempts: 3 });

    const error = await errorOf(t.service.consume(t.user as any, t.progress as any, '482913'));

    expect(error.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    expect(t.token.findOne).not.toHaveBeenCalled();
    expect(t.onboarding.updateOne.mock.calls.at(-1)[1].$set.otpLockedUntil).toBeInstanceOf(Date);
  });

  it('refuses while waiting', async () => {
    const t = setup({ otpLockedUntil: new Date(Date.now() + 60_000) });

    const error = await errorOf(t.service.consume(t.user as any, t.progress as any, '482913'));

    expect(error.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    expect(t.token.findOne).not.toHaveBeenCalled();
  });
});
