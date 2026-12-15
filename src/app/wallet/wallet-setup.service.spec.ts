import { HttpException, HttpStatus } from '@nestjs/common';

import { NotificationType } from '@on/app/notification/types/notification.interface';
import {
  AccountTier,
  BusinessStatus,
  BvnStatus,
  BvnVerifiedBy,
  FaceStatus,
  OnboardingStep,
  ResumeStep,
  WalletSetupStatus,
} from '@on/app/onboarding/types/onboarding.interface';
import { bodyOf, chain, errorOf, id, mockRepo } from '@on/test-utils/mocks';

import { encryptSecret } from './helpers';
import { WalletSetupService } from './wallet-setup.service';

jest.mock('@on/config', () => ({ config: { kyc: { hashSecret: 'test-secret' }, providers: {} } }));

const ninName = { firstName: 'CHINEDU', lastName: 'OKAFOR', fullName: 'CHINEDU OKAFOR' };

function setup(verification: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
  const userId = id();
  const merchantId = id();
  const user = { _id: userId, phone: '8012345678', email: 'a@b.com', pin: 'x' };
  const progress = {
    _id: id(),
    userId,
    merchantId,
    step: OnboardingStep.IDENTITY_VERIFIED,
    tier: AccountTier.BASIC,
    businessProfile: { businessName: 'Mama Amaka Stores' },
    verification: {
      business: BusinessStatus.COMPLETED,
      bvn: BvnStatus.NOT_STARTED,
      face: FaceStatus.NOT_REQUIRED,
      wallet: WalletSetupStatus.NOT_STARTED,
      ...verification,
    },
    bvnFailedAttempts: 0,
    faceFailedAttempts: 0,
    ...extra,
  };

  const onboarding = mockRepo();
  onboarding.findOne.mockResolvedValue(progress);
  onboarding.findById.mockResolvedValue(progress);
  onboarding.updateOne.mockResolvedValue(progress);

  const pendingBvn = {
    _id: id(),
    idNumberMasked: '*******6789',
    idNumberEncrypted: encryptSecret('22123456789'),
    linkedPhone: '08099998888',
  };
  const kyc = mockRepo({ merchantKycModel: { findOne: jest.fn(() => chain(pendingBvn)) } as any });
  kyc.findOne.mockResolvedValue({ verifiedName: ninName });

  const merchant = mockRepo();
  merchant.findById.mockResolvedValue({ _id: merchantId, merchantId: 'MER-00007', name: 'CHINEDU OKAFOR' });
  const otp = { send: jest.fn().mockResolvedValue(600), consume: jest.fn().mockResolvedValue(undefined) };
  const kycProvider = { verifyBvn: jest.fn(), verifyFace: jest.fn() };
  const walletService = { requestCreation: jest.fn().mockResolvedValue(undefined) };
  const notification = { notify: jest.fn() };

  const service = new WalletSetupService(
    onboarding,
    kyc,
    mockRepo(),
    merchant,
    otp as any,
    kycProvider as any,
    walletService as any,
    notification as any,
  );

  return {
    service,
    user,
    progress,
    onboarding,
    kyc,
    pendingBvn,
    merchant,
    otp,
    kycProvider,
    walletService,
    notification,
  };
}

const lastSet = (repo: any) => repo.updateOne.mock.calls.at(-1)[1].$set;

describe('WalletSetupService', () => {
  it('status shows every step, the tier and where to resume', async () => {
    const t = setup({ bvn: BvnStatus.SUBMITTED, bvnPhoneMasked: '080****8888' });

    const { data } = await t.service.status(t.user as any);

    expect(data).toMatchObject({
      tier: AccountTier.BASIC,
      resumeStep: ResumeStep.BVN_PHONE,
      items: { business: 'completed', bvn: 'submitted', bvnPhone: '080****8888', wallet: 'not_started' },
    });
  });

  it('business details complete the first step and update the merchant', async () => {
    const t = setup({ business: BusinessStatus.NOT_STARTED });

    await t.service.saveBusiness(t.user as any, {
      businessName: ' Mama Amaka ',
      businessType: 'Retail',
      state: 'Lagos',
    });

    expect(t.onboarding.updateOne).toHaveBeenCalledWith(
      { _id: t.progress._id },
      {
        $set: {
          businessProfile: { businessName: 'Mama Amaka', businessType: 'Retail', state: 'Lagos' },
          'verification.business': BusinessStatus.COMPLETED,
        },
      },
    );
    expect(t.merchant.updateOne).toHaveBeenCalledWith(
      { _id: t.progress.merchantId },
      { $set: { storeName: 'Mama Amaka', location: 'Lagos' } },
    );
  });

  describe('submitBvn', () => {
    const payload = { bvn: '22123456789', consent: true };

    it('needs business details first', async () => {
      const t = setup({ business: BusinessStatus.NOT_STARTED });

      const error = await errorOf(t.service.submitBvn(t.user as any, payload));

      expect(bodyOf(error)).toMatchObject({ code: 'BUSINESS_DETAILS_REQUIRED', nextStep: ResumeStep.BUSINESS_DETAILS });
    });

    it('refuses a BVN linked to another account', async () => {
      const t = setup();
      t.kyc.count.mockResolvedValue(1);

      const error = await errorOf(t.service.submitBvn(t.user as any, payload));

      expect(bodyOf(error)).toMatchObject({ code: 'BVN_IN_USE' });
      expect(t.kycProvider.verifyBvn).not.toHaveBeenCalled();
    });

    it('looks up the BVN with the NIN names', async () => {
      const t = setup();
      t.kycProvider.verifyBvn.mockResolvedValue({ provider: 'qoreid', verified: false, failureReason: 'not found' });

      const error = await errorOf(t.service.submitBvn(t.user as any, payload));

      expect(t.kycProvider.verifyBvn).toHaveBeenCalledWith({
        bvn: '22123456789',
        firstName: 'CHINEDU',
        lastName: 'OKAFOR',
      });
      expect(error.message).toBe("We couldn't find this BVN. Please check and try again.");
      expect(lastSet(t.onboarding)).toEqual({ bvnFailedAttempts: 1 });
    });

    it('refuses a BVN whose name does not match the NIN', async () => {
      const t = setup();
      t.kycProvider.verifyBvn.mockResolvedValue({
        provider: 'qoreid',
        verified: true,
        name: { firstName: 'BELLO', lastName: 'MUSA', fullName: 'BELLO MUSA' },
        phone: '08099998888',
      });

      const error = await errorOf(t.service.submitBvn(t.user as any, payload));

      expect(bodyOf(error)).toMatchObject({
        code: 'BVN_NAME_MISMATCH',
        message: "This BVN doesn't match your verified name.",
      });
    });

    it('3rd failure starts a 15 minute wait', async () => {
      const t = setup({}, { bvnFailedAttempts: 2 });
      t.kycProvider.verifyBvn.mockResolvedValue({ provider: 'qoreid', verified: false });

      await errorOf(t.service.submitBvn(t.user as any, payload));

      const set = lastSet(t.onboarding);
      expect(set.bvnFailedAttempts).toBe(0);
      expect(set.bvnLockedUntil).toBeInstanceOf(Date);
    });

    it('matching BVN: saves it encrypted, shows the masked BVN phone, OTP next', async () => {
      const t = setup();
      t.kycProvider.verifyBvn.mockResolvedValue({
        provider: 'qoreid',
        verified: true,
        name: { firstName: 'OKAFOR', middleName: 'EMEKA', lastName: 'CHINEDU', fullName: 'OKAFOR EMEKA CHINEDU' },
        phone: '08099998888',
      });

      const { data } = await t.service.submitBvn(t.user as any, payload);

      expect(data).toEqual({ bvnPhone: '080****8888', nextStep: ResumeStep.BVN_PHONE });
      const saved = t.kyc.create.mock.calls.at(-1)[0];
      expect(saved).toMatchObject({ type: 'bvn', status: 'pending', linkedPhone: '08099998888' });
      expect(saved.idNumberEncrypted).not.toContain('22123456789');
      expect(lastSet(t.onboarding)).toMatchObject({
        'verification.bvn': BvnStatus.SUBMITTED,
        'verification.face': FaceStatus.NOT_REQUIRED,
        'verification.bvnPhoneMasked': '080****8888',
      });
    });

    it('BVN with no phone goes straight to the selfie', async () => {
      const t = setup();
      t.kycProvider.verifyBvn.mockResolvedValue({ provider: 'qoreid', verified: true, name: ninName });

      const { data } = await t.service.submitBvn(t.user as any, payload);

      expect(data.nextStep).toBe(ResumeStep.FACE);
      expect(lastSet(t.onboarding)['verification.face']).toBe(FaceStatus.AVAILABLE);
    });
  });

  describe('BVN phone OTP', () => {
    it('sends the code to the BVN phone, not the sign-up phone', async () => {
      const t = setup({ bvn: BvnStatus.SUBMITTED, bvnPhoneMasked: '080****8888' });

      const { data } = await t.service.sendBvnOtp(t.user as any);

      expect(t.otp.send).toHaveBeenCalledWith(t.user, t.progress, 'bvn_phone', '2348099998888');
      expect(data.nextStep).toBe(ResumeStep.BVN_OTP);
    });

    it('SMS not delivered -> selfie offered', async () => {
      const t = setup({ bvn: BvnStatus.SUBMITTED });
      t.otp.send.mockRejectedValue(new Error('termii down'));

      const error = await errorOf(t.service.sendBvnOtp(t.user as any));

      expect(bodyOf(error)).toMatchObject({ code: 'OTP_DELIVERY_FAILED', nextStep: ResumeStep.FACE });
      expect(lastSet(t.onboarding)).toEqual({ 'verification.face': FaceStatus.AVAILABLE });
    });

    it('3 wrong codes -> 15 minute wait and the selfie becomes available', async () => {
      const t = setup({ bvn: BvnStatus.SUBMITTED });
      t.otp.consume.mockRejectedValue(new HttpException('Too many', HttpStatus.TOO_MANY_REQUESTS));

      const error = await errorOf(t.service.verifyBvnOtp(t.user as any, { otp: '000000' }));

      expect(bodyOf(error)).toMatchObject({ code: 'BVN_OTP_LOCKED', nextStep: ResumeStep.FACE });
      expect(lastSet(t.onboarding)).toEqual({ 'verification.face': FaceStatus.AVAILABLE });
    });

    it('right code -> BVN verified by OTP (no selfie) -> wallet requested', async () => {
      const t = setup({ bvn: BvnStatus.SUBMITTED });

      const { data } = await t.service.verifyBvnOtp(t.user as any, { otp: '482913' });

      expect(data.nextStep).toBe(ResumeStep.WALLET_PENDING);
      expect(t.otp.consume).toHaveBeenCalledWith(t.user, t.progress, '482913', 'bvn_phone');
      expect(t.onboarding.updateOne).toHaveBeenCalledWith(
        { _id: t.progress._id },
        expect.objectContaining({
          $set: expect.objectContaining({
            'verification.bvn': BvnStatus.VERIFIED,
            'verification.bvnVerifiedBy': BvnVerifiedBy.OTP,
            'verification.face': FaceStatus.NOT_REQUIRED,
            'verification.wallet': WalletSetupStatus.PENDING,
          }),
        }),
      );
      expect(t.walletService.requestCreation).toHaveBeenCalledWith(
        expect.objectContaining({
          merchantCode: 'MER-00007',
          businessName: 'Mama Amaka Stores',
          firstName: 'CHINEDU',
          lastName: 'OKAFOR',
          phone: '08012345678',
          bvn: '22123456789',
        }),
      );
      expect(t.notification.notify).toHaveBeenCalledWith(
        expect.objectContaining({ type: NotificationType.BVN_VERIFIED }),
      );
    });

    it('needs a submitted BVN', async () => {
      const t = setup();

      const error = await errorOf(t.service.sendBvnOtp(t.user as any));

      expect(bodyOf(error)).toMatchObject({ code: 'BVN_REQUIRED' });
    });
  });

  describe('selfie fallback', () => {
    const selfie = 'A'.repeat(2000);

    it('is not offered while the OTP route is still open', async () => {
      const t = setup({ bvn: BvnStatus.SUBMITTED, face: FaceStatus.NOT_REQUIRED });

      const error = await errorOf(t.service.verifyFace(t.user as any, { selfie }));

      expect(error.getStatus()).toBe(403);
      expect(t.kycProvider.verifyFace).not.toHaveBeenCalled();
    });

    it('"can\'t access this phone" opens it', async () => {
      const t = setup({ bvn: BvnStatus.SUBMITTED });

      const { data } = await t.service.startFace(t.user as any);

      expect(data.nextStep).toBe(ResumeStep.FACE);
      expect(lastSet(t.onboarding)).toEqual({ 'verification.face': FaceStatus.AVAILABLE });
    });

    it('face does not match -> FACE_MISMATCH, attempt counted', async () => {
      const t = setup({ bvn: BvnStatus.SUBMITTED, face: FaceStatus.AVAILABLE });
      t.kycProvider.verifyFace.mockResolvedValue({ provider: 'qoreid', verified: false, failureReason: 'no match' });

      const error = await errorOf(t.service.verifyFace(t.user as any, { selfie: `data:image/jpeg;base64,${selfie}` }));

      expect(t.kycProvider.verifyFace).toHaveBeenCalledWith({ userId: String(t.user._id), bvn: '22123456789', selfie });
      expect(bodyOf(error)).toMatchObject({ code: 'FACE_MISMATCH' });
      expect(lastSet(t.onboarding)).toEqual({ faceFailedAttempts: 1 });
    });

    it('face matches -> BVN verified by face, no OTP needed -> wallet requested', async () => {
      const t = setup({ bvn: BvnStatus.SUBMITTED, face: FaceStatus.AVAILABLE });
      t.kycProvider.verifyFace.mockResolvedValue({ provider: 'qoreid', verified: true });

      await t.service.verifyFace(t.user as any, { selfie });

      expect(t.onboarding.updateOne).toHaveBeenCalledWith(
        { _id: t.progress._id },
        expect.objectContaining({
          $set: expect.objectContaining({
            'verification.bvnVerifiedBy': BvnVerifiedBy.FACE,
            'verification.face': FaceStatus.VERIFIED,
          }),
        }),
      );
      expect(t.walletService.requestCreation).toHaveBeenCalled();
    });

    it('rejects something that is not an image', async () => {
      const t = setup({ bvn: BvnStatus.SUBMITTED, face: FaceStatus.AVAILABLE });

      const error = await errorOf(t.service.verifyFace(t.user as any, { selfie: 'short' }));

      expect(error.message).toContain('clear selfie');
    });
  });
});
