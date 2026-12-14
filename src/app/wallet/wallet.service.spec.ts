import { MerchantType } from '@on/app/merchant/types/index.interface';
import { NotificationType } from '@on/app/notification/types/notification.interface';
import { AccountTier, BvnStatus, WalletSetupStatus } from '@on/app/onboarding/types/onboarding.interface';
import { chain, id, mockRepo } from '@on/test-utils/mocks';

import { encryptSecret } from './helpers';
import { WalletKind, WalletStatus } from './types/wallet.interface';
import { WalletService } from './wallet.service';

jest.mock('@on/config', () => ({ config: { kyc: { hashSecret: 'test-secret' }, providers: {} } }));

function setup() {
  const userId = id();
  const pendingWallet = {
    _id: id(),
    userId,
    provider: 'paga',
    accountReference: 'ONCRE-MER-00007',
    status: WalletStatus.PENDING,
    setup: {
      firstName: 'CHINEDU',
      lastName: 'OKAFOR',
      phone: '08012345678',
      accountName: 'ONCRE/MAMA AMAKA',
      bvnEncrypted: encryptSecret('22123456789'),
      attempts: 1,
    },
  };

  const walletModel = {
    findOneAndUpdate: jest.fn(() => chain(pendingWallet)),
    find: jest.fn(() => chain([{ _id: pendingWallet._id }])),
  };
  const wallet = mockRepo({ walletModel } as any);
  wallet.findOneAndUpdate.mockResolvedValue(pendingWallet);
  wallet.updateOne.mockImplementation((query: any, update: any) =>
    Promise.resolve({ ...pendingWallet, ...update.$set }),
  );

  const onboarding = mockRepo();
  onboarding.updateOne.mockResolvedValue({ tier: AccountTier.WALLET });

  const providerAdapter = {
    name: 'paga',
    isConfigured: jest.fn().mockReturnValue(true),
    findAccount: jest.fn().mockResolvedValue(null),
    createAccount: jest.fn().mockResolvedValue({
      accountReference: 'ONCRE-MER-00007',
      accountNumber: '2040000007',
      accountName: 'ONCRE/MAMA AMAKA',
      bankName: 'Paga',
    }),
  };
  const provider = { use: jest.fn(() => providerAdapter) };
  const notification = { notify: jest.fn() };

  const service = new WalletService(wallet, mockRepo(), onboarding, provider as any, notification as any);

  return { service, wallet, walletModel, onboarding, providerAdapter, notification, pendingWallet, userId };
}

describe('WalletService', () => {
  it('requestCreation saves one pending wallet per merchant with the BVN encrypted', async () => {
    const t = setup();
    const processSpy = jest.spyOn(t.service, 'processCreation').mockResolvedValue();

    await t.service.requestCreation({
      ownerType: MerchantType.STANDARD,
      merchantId: id(),
      merchantCode: 'MER-00007',
      userId: t.userId,
      businessName: 'Mama Amaka',
      firstName: 'CHINEDU',
      lastName: 'OKAFOR',
      phone: '08012345678',
      bvn: '22123456789',
    });

    const [query, update, options] = t.wallet.findOneAndUpdate.mock.calls[0];
    expect(query.kind).toBe(WalletKind.MERCHANT);
    expect(options).toEqual({ upsert: true });
    expect(update.$setOnInsert).toMatchObject({
      ownerType: MerchantType.STANDARD,
      status: WalletStatus.PENDING,
      accountReference: 'ONCRE-MER-00007',
      setup: { accountName: 'ONCRE/MAMA AMAKA' },
    });
    expect(update.$setOnInsert.setup.bvnEncrypted).not.toContain('22123456789');
    expect(t.onboarding.updateOne).toHaveBeenCalledWith(
      { userId: t.userId },
      { $set: { 'verification.wallet': WalletSetupStatus.PENDING } },
    );
    expect(processSpy).toHaveBeenCalled();
  });

  it('keeps the owner type and needs no BVN, so other merchant types can use the same creation later', async () => {
    const t = setup();
    jest.spyOn(t.service, 'processCreation').mockResolvedValue();

    await t.service.requestCreation({
      ownerType: MerchantType.FINANCIAL_INSTITUTION,
      merchantId: id(),
      merchantCode: 'MER-00008',
      userId: t.userId,
      businessName: 'Acme Finance Limited',
      firstName: 'JOHN',
      lastName: 'BELLO',
      phone: '08030000001',
    });

    const update = t.wallet.findOneAndUpdate.mock.calls[0][1];
    expect(update.$setOnInsert.ownerType).toBe(MerchantType.FINANCIAL_INSTITUTION);
    expect(update.$setOnInsert.setup).not.toHaveProperty('bvnEncrypted');
  });

  it('creates the account at the provider, activates the wallet and upgrades to Tier 2', async () => {
    const t = setup();

    await t.service.processCreation(t.pendingWallet._id);

    expect(t.providerAdapter.createAccount).toHaveBeenCalledWith(
      expect.objectContaining({ accountReference: 'ONCRE-MER-00007', bvn: '22123456789', phoneNumber: '08012345678' }),
    );
    const activate = t.wallet.updateOne.mock.calls[0];
    expect(activate[0]).toEqual({ _id: t.pendingWallet._id, status: WalletStatus.PENDING });
    expect(activate[1].$set).toMatchObject({ status: WalletStatus.ACTIVE, accountNumber: '2040000007' });
    expect(activate[1].$unset).toHaveProperty(['setup.bvnEncrypted']);

    // only upgrades if the BVN is verified
    expect(t.onboarding.updateOne).toHaveBeenCalledWith(
      { userId: t.userId, 'verification.bvn': BvnStatus.VERIFIED, tier: { $ne: AccountTier.WALLET } },
      { $set: { tier: AccountTier.WALLET, 'verification.wallet': WalletSetupStatus.ACTIVE } },
    );
    const types = t.notification.notify.mock.calls.map(([input]) => input.type);
    expect(types).toEqual([NotificationType.WALLET_READY, NotificationType.TIER_UPGRADED]);
  });

  it('after a timeout, reuses the account that already exists instead of creating another', async () => {
    const t = setup();
    t.providerAdapter.findAccount.mockResolvedValue({
      accountReference: 'ONCRE-MER-00007',
      accountNumber: '2040000007',
      accountName: 'ONCRE/MAMA AMAKA',
      bankName: 'Paga',
    });

    await t.service.processCreation(t.pendingWallet._id);

    expect(t.providerAdapter.createAccount).not.toHaveBeenCalled();
  });

  it('provider failure -> wallet stays pending with a retry time; shown as failed after 5 tries', async () => {
    const t = setup();
    t.providerAdapter.createAccount.mockRejectedValue(new Error('Paga down'));
    t.pendingWallet.setup.attempts = 5;

    await t.service.processCreation(t.pendingWallet._id);

    const [, update] = t.wallet.updateOne.mock.calls[0];
    expect(update.$set['setup.lastError']).toBe('Paga down');
    expect(update.$set['setup.nextAttemptAt'].getTime()).toBeGreaterThan(Date.now());
    expect(t.onboarding.updateOne).toHaveBeenCalledWith(
      { userId: t.userId, 'verification.wallet': WalletSetupStatus.PENDING },
      { $set: { 'verification.wallet': WalletSetupStatus.FAILED } },
    );
    expect(t.notification.notify).not.toHaveBeenCalled();
  });

  it('waits when the provider keys are not set yet', async () => {
    const t = setup();
    t.providerAdapter.isConfigured.mockReturnValue(false);

    await t.service.processCreation(t.pendingWallet._id);

    expect(t.providerAdapter.createAccount).not.toHaveBeenCalled();
    expect(t.wallet.updateOne.mock.calls[0][1].$set['setup.lastError']).toContain('not configured');
  });

  it('does nothing when another server already claimed the wallet', async () => {
    const t = setup();
    t.walletModel.findOneAndUpdate.mockReturnValue(chain(null));

    await t.service.processCreation(t.pendingWallet._id);

    expect(t.providerAdapter.createAccount).not.toHaveBeenCalled();
  });
});
