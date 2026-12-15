import { id, mockRepo } from '@on/test-utils/mocks';

import { LedgerService } from './ledger.service';
import { EntryDirection, EntryType } from './types/wallet.interface';

// the checks that need no database. money movement is tested against a real MongoDB in ledger.service.mongo.spec.ts
function setup() {
  const wallet = mockRepo();
  const journal = mockRepo();
  return { ledger: new LedgerService(wallet, mockRepo(), journal), wallet, journal };
}

const line = (direction: EntryDirection, amount: number) => ({ walletId: id(), direction, amount });

describe('LedgerService', () => {
  it('refuses an unbalanced journal before saving anything', async () => {
    const t = setup();

    await expect(
      t.ledger.post({
        journalId: 'J2',
        type: EntryType.TOP_UP,
        narration: 'x',
        lines: [line(EntryDirection.DEBIT, 100), line(EntryDirection.CREDIT, 90)],
      }),
    ).rejects.toThrow('not balanced');
    expect(t.journal.create).not.toHaveBeenCalled();
  });

  it('refuses amounts that are not whole kobo above zero', async () => {
    const t = setup();

    await expect(
      t.ledger.post({
        journalId: 'J3',
        type: EntryType.TOP_UP,
        narration: 'x',
        lines: [line(EntryDirection.DEBIT, 10.5), line(EntryDirection.CREDIT, 10.5)],
      }),
    ).rejects.toThrow('whole kobo');
  });

  it('creates each OnCRE system wallet once and caches it', async () => {
    const t = setup();
    const systemId = id();
    t.wallet.findOneAndUpdate.mockResolvedValue({ _id: systemId });

    await t.ledger.systemWalletId('oncre_commission' as any);
    await expect(t.ledger.systemWalletId('oncre_commission' as any)).resolves.toBe(systemId);
    expect(t.wallet.findOneAndUpdate).toHaveBeenCalledTimes(1);
  });
});
