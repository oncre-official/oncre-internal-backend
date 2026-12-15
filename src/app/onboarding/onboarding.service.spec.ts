import { HttpStatus } from '@nestjs/common';

import { bodyOf, errorOf, id, mockRepo } from '@on/test-utils/mocks';

import { OnboardingService } from './onboarding.service';
import { AccountTier, OnboardingNextStep, OnboardingStep } from './types/onboarding.interface';

jest.mock('@on/config', () => ({ config: { kyc: { hashSecret: 'test-secret' }, providers: {}, jwt: {} } }));
jest.mock('@on/helpers/password', () => ({
  hashResource: jest.fn((value: string) => Promise.resolve(`hashed:${value}`)),
  compareResource: jest.fn((value: string, hash: string) => Promise.resolve(hash === `hashed:${value}`)),
}));

const userId = id();
const merchantId = id();
const roleId = id();

function setup(progressOverrides: Record<string, unknown> = {}) {
  const progress = {
    _id: id(),
    userId,
    step: OnboardingStep.PHONE_VERIFIED,
    tier: AccountTier.BASIC,
    declaredName: { firstName: 'Chinedu', lastName: 'Okafor' },
    ninFailedAttempts: 0,
    pinFailedAttempts: 0,
    sessionVersion: 0,
    ...progressOverrides,
  };
  const user = { _id: userId, roleId, countryCode: '234', phone: '8012345678', pin: 'hashed:123456' };

  const onboarding = mockRepo();
  onboarding.findOne.mockResolvedValue(progress);
  onboarding.findById.mockResolvedValue(progress);
  onboarding.updateOne.mockResolvedValue(progress);
  // a PIN try is counted first, in one atomic update
  onboarding.findOneAndUpdate.mockImplementation((_query: unknown, update: any) =>
    Promise.resolve(
      update?.$inc?.pinFailedAttempts
        ? { ...progress, pinFailedAttempts: (progress.pinFailedAttempts ?? 0) + 1 }
        : null,
    ),
  );
  const kyc = mockRepo();
  const userRepo = mockRepo();
  userRepo.findOne.mockResolvedValue(user);
  userRepo.findById.mockResolvedValue(user);
  const role = mockRepo();
  role.findOne.mockResolvedValue({ _id: roleId, name: 'merchant' });
  const merchant = mockRepo();
  const merchantDoc = {
    _id: merchantId,
    merchantId: 'MER-00001',
    name: 'CHINEDU OKAFOR',
    type: 'standard',
    status: 'active',
  };
  merchant.findOne.mockImplementation(() =>
    Promise.resolve(progress.step === OnboardingStep.IDENTITY_VERIFIED ? merchantDoc : null),
  );
  merchant.create.mockResolvedValue(merchantDoc);

  const kycProvider = { verifyNin: jest.fn() };
  const sms = { send: jest.fn().mockResolvedValue({}) };
  const otp = { send: jest.fn().mockResolvedValue(600), consume: jest.fn().mockResolvedValue(undefined) };
  const session = {
    issueOnboardingToken: jest.fn().mockResolvedValue('onboarding-token'),
    issueLoginToken: jest.fn().mockResolvedValue('login-token'),
    verifyPinResetToken: jest.fn().mockResolvedValue({ userId: String(userId), sessionVersion: 0 }),
  };
  const device = {
    register: jest.fn().mockResolvedValue('device-1'),
    enableBiometric: jest.fn(),
    signOutOtherDevices: jest.fn(),
    createChallenge: jest.fn(),
    verifyChallenge: jest.fn(),
  };
  const shared = { generateSequentialId: jest.fn().mockResolvedValue('MER-00001') };

  const service = new OnboardingService(
    onboarding,
    kyc,
    mockRepo(),
    userRepo,
    role,
    merchant,
    shared as any,
    kycProvider as any,
    sms as any,
    otp as any,
    session as any,
    device as any,
  );

  return { service, progress, user, onboarding, kyc, userRepo, merchant, kycProvider, otp, session, device };
}

describe('OnboardingService', () => {
  describe('signup', () => {
    it('saves the typed names until the NIN is verified', async () => {
      const t = setup({ step: OnboardingStep.PHONE_PENDING });
      t.onboarding.findOneAndUpdate.mockResolvedValue(t.progress);

      const result = await t.service.signup({ phone: '08012345678', firstName: ' Chinedu ', lastName: 'Okafor' });

      expect(result.data.nextStep).toBe(OnboardingNextStep.VERIFY_PHONE);
      expect(t.onboarding.updateOne).toHaveBeenCalledWith(
        { _id: t.progress._id },
        { $set: { declaredName: { firstName: 'Chinedu', lastName: 'Okafor' } } },
      );
      expect(t.otp.send).toHaveBeenCalled();
    });

    it('tells an existing account to sign in', async () => {
      const t = setup({ step: OnboardingStep.IDENTITY_VERIFIED });
      t.onboarding.findOneAndUpdate.mockResolvedValue(t.progress);

      const error = await errorOf(t.service.signup({ phone: '08012345678', firstName: 'A', lastName: 'B' }));

      expect(bodyOf(error)).toMatchObject({ code: 'ACCOUNT_EXISTS', nextStep: 'sign_in' });
    });
  });

  it("verifyPhone registers the phone's device ID", async () => {
    const t = setup({ step: OnboardingStep.PHONE_PENDING });

    const result = await t.service.verifyPhone({ phone: '08012345678', otp: '123456', deviceId: 'device-1' });

    expect(result.data).toEqual({
      nextStep: OnboardingNextStep.NIN,
      onboardingToken: 'onboarding-token',
      deviceId: 'device-1',
    });
    expect(t.device.register).toHaveBeenCalledWith(userId, expect.objectContaining({ deviceId: 'device-1' }));
  });

  describe('verifyNin', () => {
    const record = { firstName: 'OKAFOR', middleName: 'EMEKA', lastName: 'CHINEDU', fullName: 'OKAFOR EMEKA CHINEDU' };

    it('verifies when the typed names match the NIN (any order, middle name ignored)', async () => {
      const t = setup();
      t.kycProvider.verifyNin.mockResolvedValue({ provider: 'qoreid', verified: true, name: record });

      const result = await t.service.verifyNin(t.user as any, { nin: '12345678901' });

      expect(t.kycProvider.verifyNin).toHaveBeenCalledWith({
        nin: '12345678901',
        firstName: 'Chinedu',
        lastName: 'Okafor',
        recordOnly: true,
      });
      expect(t.kyc.create).toHaveBeenCalledWith(expect.objectContaining({ status: 'verified', verifiedName: record }));
      expect(result.data.nextStep).toBe(OnboardingNextStep.PIN);
    });

    it('refuses a name that does not match and counts the attempt', async () => {
      const t = setup();
      t.kycProvider.verifyNin.mockResolvedValue({
        provider: 'qoreid',
        verified: true,
        name: { firstName: 'BELLO', lastName: 'MUSA', fullName: 'BELLO MUSA' },
      });

      const error = await errorOf(t.service.verifyNin(t.user as any, { nin: '12345678901' }));

      expect(bodyOf(error)).toMatchObject({
        code: 'NAME_MISMATCH',
        message: 'The name you entered does not match your NIN.',
      });
      expect(t.kyc.create).toHaveBeenCalledWith(expect.objectContaining({ status: 'failed' }));
      expect(t.onboarding.updateOne).toHaveBeenCalledWith({ _id: t.progress._id }, { $set: { ninFailedAttempts: 1 } });
    });

    it('starts a 15 minute wait on the 3rd failure', async () => {
      const t = setup({ ninFailedAttempts: 2 });
      t.kycProvider.verifyNin.mockResolvedValue({ provider: 'qoreid', verified: false, failureReason: 'not found' });

      await errorOf(t.service.verifyNin(t.user as any, { nin: '12345678901' }));

      const update = t.onboarding.updateOne.mock.calls.at(-1)[1].$set;
      expect(update.ninFailedAttempts).toBe(0);
      const minutes = (update.ninLockedUntil.getTime() - Date.now()) / 60000;
      expect(minutes).toBeGreaterThan(14);
      expect(minutes).toBeLessThanOrEqual(15);
    });

    it('refuses a NIN linked to another account', async () => {
      const t = setup();
      t.kyc.count.mockResolvedValue(1);

      const error = await errorOf(t.service.verifyNin(t.user as any, { nin: '12345678901' }));

      expect(bodyOf(error)).toMatchObject({ code: 'NIN_IN_USE' });
      expect(t.kycProvider.verifyNin).not.toHaveBeenCalled();
    });

    it('needs the names from the sign-up screen', async () => {
      const t = setup({ declaredName: undefined });

      const error = await errorOf(t.service.verifyNin(t.user as any, { nin: '12345678901' }));

      expect(error.message).toContain('first and last name');
    });
  });

  it('setPin goes to the Face ID prompt next', async () => {
    const t = setup({ step: OnboardingStep.NIN_VERIFIED });

    const result = await t.service.setPin(t.user as any, { pin: '000000' });

    expect(result.data.nextStep).toBe(OnboardingNextStep.BIOMETRIC);
    expect(t.userRepo.updateById).toHaveBeenCalledWith(userId, { pin: 'hashed:000000' });
  });

  it('acceptTerms creates the merchant as Tier 1 and signs in', async () => {
    const t = setup({ step: OnboardingStep.PIN_SET });
    t.kyc.findOne.mockResolvedValue({ _id: id(), verifiedName: { fullName: 'CHINEDU OKAFOR' } });

    const result = await t.service.acceptTerms(t.user as any, {
      termsVersion: '1',
      privacyVersion: '1',
      walletTermsVersion: '1',
      deviceId: 'device-1',
    });

    expect(t.merchant.create).toHaveBeenCalledWith(expect.objectContaining({ name: 'CHINEDU OKAFOR' }));
    const set = t.onboarding.updateOne.mock.calls.at(-1)[1].$set;
    expect(set).toMatchObject({ step: OnboardingStep.IDENTITY_VERIFIED, tier: AccountTier.BASIC });
    expect(result.data).toMatchObject({
      nextStep: OnboardingNextStep.WALLET,
      tier: AccountTier.BASIC,
      deviceId: 'device-1',
    });
  });

  describe('signIn PIN lock rounds', () => {
    const signIn = (t: ReturnType<typeof setup>, pin: string) =>
      t.service.signIn({ login: '08012345678', pin, deviceId: 'device-1' });

    it('someone who left sign-up halfway is sent back to sign-up, not told they have no account', async () => {
      const t = setup({ step: OnboardingStep.NIN_VERIFIED });
      // the merchant is only created at the terms step
      t.merchant.findOne.mockResolvedValue(null);

      const error = await errorOf(signIn(t, '123456'));

      expect(error.getStatus()).toBe(HttpStatus.FORBIDDEN);
      expect(bodyOf(error)).toMatchObject({ code: 'SIGNUP_INCOMPLETE', nextStep: 'signup' });
      expect(t.session.issueLoginToken).not.toHaveBeenCalled();
    });

    it('counts wrong PINs before the first lock', async () => {
      const t = setup({ step: OnboardingStep.IDENTITY_VERIFIED, pinFailedAttempts: 1 });

      const error = await errorOf(signIn(t, '999999'));

      expect(error.message).toBe('Wrong PIN. 1 try left before sign in locks.');
      expect(t.onboarding.findOneAndUpdate.mock.calls[0][1]).toEqual({ $inc: { pinFailedAttempts: 1 } });
    });

    it('a try is counted before the PIN is checked, so a burst of guesses gets no extra tries', async () => {
      const t = setup({ step: OnboardingStep.IDENTITY_VERIFIED, pinFailedAttempts: 2 });
      // another request already used the 3rd try and is still running
      t.onboarding.findOneAndUpdate.mockResolvedValue(null);

      const error = await errorOf(signIn(t, '123456'));

      expect(error.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
      expect(t.session.issueLoginToken).not.toHaveBeenCalled();
      expect(t.onboarding.updateOne.mock.calls.at(-1)[1].$set.pinLockedUntil).toBeInstanceOf(Date);
    });

    it('tries 4 and 5 only open once the first lock has run out', async () => {
      const t = setup({ step: OnboardingStep.IDENTITY_VERIFIED, pinFailedAttempts: 1 });

      await errorOf(signIn(t, '999999'));

      const query = t.onboarding.findOneAndUpdate.mock.calls[0][0];
      expect(query.pinChangeRequired).toEqual({ $ne: true });
      expect(query.$and[1].$or).toContainEqual({ pinFailedAttempts: { $lt: 5 }, pinLockedUntil: { $exists: true } });
      expect(query.$and[1].$or).toContainEqual({ pinFailedAttempts: { $lt: 3 } });
    });

    it('3rd wrong PIN -> 15 minute wait', async () => {
      const t = setup({ step: OnboardingStep.IDENTITY_VERIFIED, pinFailedAttempts: 2 });

      const error = await errorOf(signIn(t, '999999'));

      expect(error.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
      expect(bodyOf(error)).toMatchObject({ code: 'PIN_LOCKED' });
      const set = t.onboarding.updateOne.mock.calls.at(-1)[1].$set;
      expect(set.pinLockedUntil).toBeInstanceOf(Date);
    });

    it('4th wrong PIN -> 1 try left', async () => {
      const t = setup({ step: OnboardingStep.IDENTITY_VERIFIED, pinFailedAttempts: 3 });

      const error = await errorOf(signIn(t, '999999'));

      expect(error.message).toBe('Wrong PIN. 1 try left before sign in locks.');
    });

    it('5th wrong PIN -> another 15 minute wait, then the PIN must be changed', async () => {
      const t = setup({ step: OnboardingStep.IDENTITY_VERIFIED, pinFailedAttempts: 4 });

      const error = await errorOf(signIn(t, '999999'));

      expect(bodyOf(error)).toMatchObject({ code: 'PIN_LOCKED', nextStep: 'forgot_pin' });
      const set = t.onboarding.updateOne.mock.calls.at(-1)[1].$set;
      expect(set).toMatchObject({ pinFailedAttempts: 0, pinChangeRequired: true });
      expect(set.pinLockedUntil).toBeInstanceOf(Date);
    });

    it('during a wait, sign in is refused', async () => {
      const t = setup({ step: OnboardingStep.IDENTITY_VERIFIED, pinLockedUntil: new Date(Date.now() + 60000) });

      const error = await errorOf(signIn(t, '123456'));

      expect(error.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    });

    it('after the second wait, even the right PIN must be changed first', async () => {
      const t = setup({ step: OnboardingStep.IDENTITY_VERIFIED, pinChangeRequired: true });

      const error = await errorOf(signIn(t, '123456'));

      expect(bodyOf(error)).toMatchObject({ code: 'PIN_CHANGE_REQUIRED', nextStep: 'forgot_pin' });
    });

    it('right PIN resets the count and returns the session with device ID and tier', async () => {
      const t = setup({ step: OnboardingStep.IDENTITY_VERIFIED, pinFailedAttempts: 2 });

      const result = await signIn(t, '123456');

      expect(t.onboarding.updateOne).toHaveBeenCalledWith(
        { _id: t.progress._id },
        { $set: { pinFailedAttempts: 0 }, $unset: { pinLockedUntil: 1 } },
      );
      expect(t.session.issueLoginToken).toHaveBeenCalledWith(t.user, 0, 'device-1');
      expect(result.data).toMatchObject({ token: 'login-token', deviceId: 'device-1', tier: AccountTier.BASIC });
    });
  });

  it('Face ID still works while the PIN is locked', async () => {
    const t = setup({ step: OnboardingStep.IDENTITY_VERIFIED, pinLockedUntil: new Date(Date.now() + 60000) });

    const result = await t.service.biometricSignIn({
      login: '08012345678',
      deviceId: 'device-1',
      challenge: 'c',
      signature: 's',
    });

    expect(t.device.verifyChallenge).toHaveBeenCalled();
    expect(result.data.token).toBe('login-token');
  });

  it('resetPin clears the forced change, bumps the session and signs out other phones', async () => {
    const t = setup({ step: OnboardingStep.IDENTITY_VERIFIED, pinChangeRequired: true });
    t.merchant.findOne.mockResolvedValue({ _id: merchantId, merchantId: 'MER-00001', name: 'X', type: 'standard' });

    const result = await t.service.resetPin({ resetToken: 'reset', pin: '654321', deviceId: 'device-1' });

    expect(t.onboarding.updateOne).toHaveBeenCalledWith(
      { _id: t.progress._id },
      { $set: { sessionVersion: 1, pinFailedAttempts: 0, pinChangeRequired: false }, $unset: { pinLockedUntil: 1 } },
    );
    expect(t.device.signOutOtherDevices).toHaveBeenCalledWith(userId, 'device-1');
    expect(t.session.issueLoginToken).toHaveBeenCalledWith(t.user, 1, 'device-1');
    expect(result.data.deviceId).toBe('device-1');
  });
});
