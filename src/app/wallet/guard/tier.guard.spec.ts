import {
  AccountTier,
  BusinessStatus,
  BvnStatus,
  FaceStatus,
  WalletSetupStatus,
} from '@on/app/onboarding/types/onboarding.interface';
import { bodyOf } from '@on/test-utils/mocks';

import { Tier2Guard } from './tier.guard';

const contextWith = (merchantOnboarding: unknown): any => ({
  switchToHttp: () => ({ getRequest: () => ({ user: { merchantOnboarding } }) }),
});

const verification = {
  business: BusinessStatus.COMPLETED,
  bvn: BvnStatus.NOT_STARTED,
  face: FaceStatus.NOT_REQUIRED,
  wallet: WalletSetupStatus.NOT_STARTED,
};

describe('Tier2Guard', () => {
  const guard = new Tier2Guard();

  it('lets Tier 2 through', () => {
    expect(guard.canActivate(contextWith({ tier: AccountTier.WALLET, verification }))).toBe(true);
  });

  it('blocks Tier 1 with WALLET_RESTRICTED and where to continue', () => {
    let error: any;
    try {
      guard.canActivate(contextWith({ tier: AccountTier.BASIC, verification }));
    } catch (caught) {
      error = caught;
    }

    expect(error.getStatus()).toBe(403);
    expect(bodyOf(error)).toMatchObject({ code: 'WALLET_RESTRICTED', nextStep: 'bvn' });
  });

  it('says WALLET_PENDING while the wallet is being created', () => {
    expect(() =>
      guard.canActivate(
        contextWith({ tier: AccountTier.BASIC, verification: { ...verification, wallet: WalletSetupStatus.PENDING } }),
      ),
    ).toThrow("Your wallet is being created. We'll notify you once it is ready.");
  });
});
