import { chain, id, mockRepo } from '@on/test-utils/mocks';

import { ReconciliationService } from './reconciliation.service';
import { ReconciliationRun, ReconciliationStatus } from './types/wallet.interface';

function setup(wallets: any[], providerBalances: (number | Error)[]) {
  const walletModel = { find: jest.fn() };
  walletModel.find.mockReturnValueOnce(chain(wallets.map((item) => ({ _id: item._id })))).mockReturnValue(chain([]));
  const wallet = mockRepo({ walletModel } as any);
  wallet.find.mockResolvedValue(wallets);
  wallet.updateOne.mockResolvedValue({ _id: wallets[0]?._id });

  const reconciliation = mockRepo();
  const adapter = { getBalance: jest.fn() };
  for (const balance of providerBalances) {
    if (balance instanceof Error) adapter.getBalance.mockRejectedValueOnce(balance);
    else adapter.getBalance.mockResolvedValueOnce(balance);
  }

  return {
    service: new ReconciliationService(wallet, reconciliation, { use: () => adapter } as any),
    wallet,
    walletModel,
    reconciliation,
  };
}

const walletWith = (available: number, locked = 0) => ({
  _id: id(),
  merchantId: id(),
  provider: 'paga',
  accountReference: 'ONCRE-X',
  accountNumber: '2040000001',
  availableBalance: available,
  lockedBalance: locked,
});

describe('ReconciliationService', () => {
  it('Paga = available + locked -> matched, wallet marked checked', async () => {
    const wallet = walletWith(80_000_00, 20_000_00);
    const t = setup([wallet], [100_000_00]);

    await t.service.run(ReconciliationRun.NIGHTLY);

    expect(t.reconciliation.create).toHaveBeenCalledWith(
      expect.objectContaining({
        status: ReconciliationStatus.MATCHED,
        providerBalance: 100_000_00,
        ledgerBalance: 100_000_00,
        difference: 0,
      }),
    );
    const set = t.wallet.updateOne.mock.calls[0][1].$set;
    expect(set).toMatchObject({ reconcileDue: false });
    expect(set.withdrawalsPaused).toBeUndefined();
  });

  it('mismatch -> withdrawals paused and the difference recorded', async () => {
    const wallet = walletWith(100_000_00);
    const t = setup([wallet], [150_000_00]);

    await t.service.run(ReconciliationRun.NIGHTLY);

    expect(t.reconciliation.create).toHaveBeenCalledWith(
      expect.objectContaining({ status: ReconciliationStatus.MISMATCH, difference: 50_000_00 }),
    );
    expect(t.wallet.updateOne.mock.calls[0][1].$set.withdrawalsPaused).toBe(true);
  });

  it('provider error -> recorded, wallet stays due for the next run', async () => {
    const wallet = walletWith(100);
    const t = setup([wallet], [new Error('Paga timeout')]);

    await t.service.run(ReconciliationRun.NIGHTLY);

    expect(t.reconciliation.create).toHaveBeenCalledWith(
      expect.objectContaining({ status: ReconciliationStatus.ERROR, error: 'Paga timeout' }),
    );
    expect(t.wallet.updateOne.mock.calls[0][1].$set).toBeUndefined();
  });

  it('nightly checks only wallets with activity; weekly checks any not checked for 6 days', async () => {
    const nightly = setup([], []);
    await nightly.service.run(ReconciliationRun.NIGHTLY);
    expect(nightly.walletModel.find.mock.calls[0][0]).toMatchObject({ reconcileDue: true });

    const weekly = setup([], []);
    await weekly.service.run(ReconciliationRun.WEEKLY);
    expect(weekly.walletModel.find.mock.calls[0][0].$or[0]).toEqual({ lastReconciledAt: { $exists: false } });
  });

  it('staff can resume withdrawals after fixing a mismatch', async () => {
    const wallet = walletWith(0);
    const t = setup([wallet], []);
    const staffId = id();

    await t.service.resumeWithdrawals(String(wallet._id), staffId);

    expect(t.wallet.updateOne.mock.calls[0][1]).toEqual({ $set: { withdrawalsPaused: false } });
    expect(t.reconciliation.updateMany.mock.calls[0][1].$set.resolvedBy).toBe(staffId);
  });
});
