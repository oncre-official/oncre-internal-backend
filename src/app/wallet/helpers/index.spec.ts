import {
  AccountTier,
  BusinessStatus,
  BvnStatus,
  FaceStatus,
  ResumeStep,
  WalletSetupStatus,
} from '@on/app/onboarding/types/onboarding.interface';
import { pagaHash } from '@on/services/paga/service';

import { resumeStepFor } from './verification';

import {
  commissionFor,
  commissionRateFor,
  decryptSecret,
  encryptSecret,
  formatNaira,
  toKobo,
  walletAccountReference,
} from './index';

jest.mock('@on/config', () => ({ config: { kyc: { hashSecret: 'test-secret' } } }));

describe('wallet helpers', () => {
  it('picks the commission tier by debt age', () => {
    expect(commissionRateFor(30)).toBe(0.1);
    expect(commissionRateFor(90)).toBe(0.1);
    expect(commissionRateFor(91)).toBe(0.15);
    expect(commissionRateFor(180)).toBe(0.15);
    expect(commissionRateFor(200)).toBe(0.25);
    expect(commissionRateFor(undefined)).toBe(0.1);
  });

  it('charges the case rate on each amount paid (₦100,000 at 15% = ₦15,000)', () => {
    expect(commissionFor(toKobo(100_000), 0.15)).toBe(toKobo(15_000));
    expect(formatNaira(toKobo(15_000))).toBe('₦15,000');
  });

  it('builds a provider account reference of 11-30 characters', () => {
    expect(walletAccountReference('MER-00001')).toBe('ONCRE-MER-00001');
  });

  it('encrypts and decrypts the BVN', () => {
    const encrypted = encryptSecret('22123456789');
    expect(encrypted).not.toContain('22123456789');
    expect(decryptSecret(encrypted)).toBe('22123456789');
    expect(encryptSecret('22123456789')).not.toBe(encrypted);
  });

  it('hashes Paga values in order, with empty strings for missing ones', () => {
    expect(pagaHash(['a', undefined, 1], 'key')).toBe(pagaHash(['a', '', '1'], 'key'));
    expect(pagaHash(['a'], 'key')).not.toBe(pagaHash(['a'], 'other'));
  });
});

describe('resumeStepFor', () => {
  const base = {
    tier: AccountTier.BASIC,
    verification: {
      business: BusinessStatus.NOT_STARTED,
      bvn: BvnStatus.NOT_STARTED,
      face: FaceStatus.NOT_REQUIRED,
      wallet: WalletSetupStatus.NOT_STARTED,
    },
  } as any;

  const at = (verification: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    resumeStepFor({ ...base, ...extra, verification: { ...base.verification, ...verification } });

  it('follows the wallet setup order', () => {
    expect(at({})).toBe(ResumeStep.BUSINESS_DETAILS);
    expect(at({ business: BusinessStatus.COMPLETED })).toBe(ResumeStep.BVN);
    expect(at({ business: BusinessStatus.COMPLETED, bvn: BvnStatus.SUBMITTED, bvnPhoneMasked: '080****4821' })).toBe(
      ResumeStep.BVN_PHONE,
    );
    expect(
      at({
        business: BusinessStatus.COMPLETED,
        bvn: BvnStatus.SUBMITTED,
        bvnPhoneMasked: '080****4821',
        bvnOtpSentAt: new Date(),
      }),
    ).toBe(ResumeStep.BVN_OTP);
    expect(at({ business: BusinessStatus.COMPLETED, bvn: BvnStatus.SUBMITTED })).toBe(ResumeStep.FACE);
    expect(
      at({
        business: BusinessStatus.COMPLETED,
        bvn: BvnStatus.SUBMITTED,
        bvnPhoneMasked: 'x',
        face: FaceStatus.FAILED,
      }),
    ).toBe(ResumeStep.FACE);
    expect(
      at({
        business: BusinessStatus.COMPLETED,
        bvn: BvnStatus.SUBMITTED,
        bvnPhoneMasked: 'x',
        face: FaceStatus.AVAILABLE,
      }),
    ).toBe(ResumeStep.FACE);
    expect(at({ business: BusinessStatus.COMPLETED, bvn: BvnStatus.VERIFIED })).toBe(ResumeStep.WALLET_PENDING);
    expect(at({}, { tier: AccountTier.WALLET })).toBe(ResumeStep.NONE);
  });
});
