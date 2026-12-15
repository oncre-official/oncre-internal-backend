import { ObjectId } from 'mongodb';
import mongoose, { Connection, Model } from 'mongoose';

import { MerchantType } from '@on/app/merchant/types/index.interface';

import { InsufficientFundsException, LedgerService } from './ledger.service';
import { LedgerJournal, LedgerJournalDocument, LedgerJournalSchema } from './model/ledger-journal.model';
import { WalletEntry, WalletEntryDocument, WalletEntrySchema } from './model/wallet-entry.model';
import { Wallet, WalletDocument, WalletSchema } from './model/wallet.model';
import { LedgerJournalRepository } from './repository/ledger-journal.repository';
import { WalletEntryRepository } from './repository/wallet-entry.repository';
import { WalletRepository } from './repository/wallet.repository';
import { EntryDirection, EntryType, IJournal, JournalStatus, WalletKind, WalletStatus } from './types/wallet.interface';

// the ledger's safety comes from MongoDB's atomic updates, so this runs against a real server.
// set LEDGER_TEST_MONGO_URL to a throwaway database (it is dropped), e.g. mongodb://127.0.0.1:27018/ledger_test
// the mongodb driver uses a dynamic import that jest only allows with NODE_OPTIONS=--experimental-vm-modules,
// without it every connection fails with "Missing required sub-document 'driver'"
const url = process.env.LEDGER_TEST_MONGO_URL;
const run = url ? describe : describe.skip;

jest.setTimeout(30_000);

run('LedgerService on MongoDB', () => {
  let connection: Connection;
  let wallets: Model<WalletDocument>;
  let entries: Model<WalletEntryDocument>;
  let journals: Model<LedgerJournalDocument>;
  let ledger: LedgerService;

  beforeAll(async () => {
    connection = await mongoose.createConnection(url!).asPromise();
    wallets = connection.model<WalletDocument>(Wallet.name, WalletSchema);
    entries = connection.model<WalletEntryDocument>(WalletEntry.name, WalletEntrySchema);
    journals = connection.model<LedgerJournalDocument>(LedgerJournal.name, LedgerJournalSchema);
    await connection.dropDatabase();
    await Promise.all([wallets.init(), entries.init(), journals.init()]);
  });

  afterAll(async () => {
    await connection?.dropDatabase();
    await connection?.close();
  });

  beforeEach(async () => {
    await Promise.all([wallets.deleteMany({}), entries.deleteMany({}), journals.deleteMany({})]);
    ledger = new LedgerService(
      new WalletRepository(wallets),
      new WalletEntryRepository(entries),
      new LedgerJournalRepository(journals),
    );
  });

  async function wallet(kind: WalletKind, balance: number): Promise<ObjectId> {
    const doc = await wallets.create({
      kind,
      ...(kind === WalletKind.MERCHANT ? { merchantId: new ObjectId(), ownerType: MerchantType.STANDARD } : {}),
      status: WalletStatus.ACTIVE,
      currency: 'NGN',
      availableBalance: balance,
      lockedBalance: 0,
      withdrawalsPaused: false,
    });
    return doc._id;
  }

  const balance = async (walletId: ObjectId) => (await wallets.findById(walletId).lean())!.availableBalance;
  const markers = async (walletId: ObjectId) =>
    (await wallets.findById(walletId).select('+ledgerApplied').lean())!.ledgerApplied ?? [];

  function transfer(journalId: string, from: ObjectId, to: ObjectId, amount: number, fee = 0): IJournal {
    return {
      journalId,
      type: EntryType.WITHDRAWAL,
      narration: 'test',
      lines: [
        { walletId: from, direction: EntryDirection.DEBIT, amount },
        ...(fee ? [{ walletId: from, direction: EntryDirection.DEBIT, amount: fee, type: EntryType.BANK_FEE }] : []),
        { walletId: to, direction: EntryDirection.CREDIT, amount: amount + fee },
      ],
    };
  }

  // make a pending journal look like the server stopped a while ago
  const ageJournal = (journalId: string) =>
    journals.collection.updateOne({ journalId }, { $set: { updatedAt: new Date(Date.now() - 10 * 60 * 1000) } });

  it('moves money, records running balances and leaves no markers', async () => {
    const merchant = await wallet(WalletKind.MERCHANT, 10_000);
    const payouts = await wallet(WalletKind.SYSTEM, 0);

    await ledger.post(transfer('W1-HOLD', merchant, payouts, 5_000, 50));

    expect(await balance(merchant)).toBe(4_950);
    expect(await balance(payouts)).toBe(5_050);
    const rows = await entries.find({ journalId: 'W1-HOLD' }).sort({ line: 1 }).lean();
    expect(rows.map((row) => [row.balanceBefore, row.balanceAfter])).toEqual([
      [10_000, 5_000],
      [5_000, 4_950],
      [0, 5_050],
    ]);
    expect((await journals.findOne({ journalId: 'W1-HOLD' }).lean())!.status).toBe(JournalStatus.APPLIED);
    expect(await markers(merchant)).toEqual([]);
    expect(await ledger.isPosted('W1-HOLD')).toBe(true);
  });

  it('posting the same journal again changes nothing', async () => {
    const merchant = await wallet(WalletKind.MERCHANT, 10_000);
    const payouts = await wallet(WalletKind.SYSTEM, 0);

    await ledger.post(transfer('W2', merchant, payouts, 1_000));
    await ledger.post(transfer('W2', merchant, payouts, 1_000));

    expect(await balance(merchant)).toBe(9_000);
    expect(await entries.countDocuments({ journalId: 'W2' })).toBe(2);
  });

  it('the same journal posted at once from many requests moves money once', async () => {
    const merchant = await wallet(WalletKind.MERCHANT, 10_000);
    const payouts = await wallet(WalletKind.SYSTEM, 0);

    await Promise.allSettled(Array.from({ length: 8 }, () => ledger.post(transfer('W3', merchant, payouts, 1_000))));

    expect(await balance(merchant)).toBe(9_000);
    expect(await balance(payouts)).toBe(1_000);
    expect(await entries.countDocuments({ journalId: 'W3' })).toBe(2);
  });

  it('duplicates posted at once without the money all get insufficient funds', async () => {
    const merchant = await wallet(WalletKind.MERCHANT, 500);
    const payouts = await wallet(WalletKind.SYSTEM, 0);

    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () => ledger.post(transfer('W4', merchant, payouts, 1_000))),
    );

    for (const result of results) {
      expect(result.status).toBe('rejected');
      expect((result as PromiseRejectedResult).reason).toBeInstanceOf(InsufficientFundsException);
    }
    expect(await balance(merchant)).toBe(500);
    expect(await balance(payouts)).toBe(0);
  });

  it('the amount and the bank charge together must be there, or nothing moves', async () => {
    const merchant = await wallet(WalletKind.MERCHANT, 5_020);
    const payouts = await wallet(WalletKind.SYSTEM, 0);

    await expect(ledger.post(transfer('W4', merchant, payouts, 5_000, 50))).rejects.toBeInstanceOf(
      InsufficientFundsException,
    );

    expect(await balance(merchant)).toBe(5_020);
    expect(await balance(payouts)).toBe(0);
    expect(await entries.countDocuments({ journalId: 'W4' })).toBe(0);
    expect((await journals.findOne({ journalId: 'W4' }).lean())!.status).toBe(JournalStatus.FAILED);
    expect(await markers(merchant)).toEqual([]);
  });

  it('a refused journal can be posted again once the money is there', async () => {
    const merchant = await wallet(WalletKind.MERCHANT, 100);
    const commission = await wallet(WalletKind.SYSTEM, 0);

    await expect(ledger.post(transfer('C1', merchant, commission, 500))).rejects.toThrow('Insufficient');
    await wallets.updateOne({ _id: merchant }, { $inc: { availableBalance: 1_000 } });
    await ledger.post(transfer('C1', merchant, commission, 500));

    expect(await balance(merchant)).toBe(600);
    expect(await balance(commission)).toBe(500);
  });

  it('many different debits at once never take a merchant below zero', async () => {
    const merchant = await wallet(WalletKind.MERCHANT, 3_000);
    const payouts = await wallet(WalletKind.SYSTEM, 0);

    const results = await Promise.allSettled(
      Array.from({ length: 10 }, (_, index) => ledger.post(transfer(`P${index}`, merchant, payouts, 1_000))),
    );

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(3);
    expect(await balance(merchant)).toBe(0);
    expect(await balance(payouts)).toBe(3_000);
  });

  it('a journal cut off after one wallet moved is finished by the recovery job, not moved twice', async () => {
    const merchant = await wallet(WalletKind.MERCHANT, 10_000);
    const payouts = await wallet(WalletKind.SYSTEM, 0);
    const journal = transfer('CRASH1', merchant, payouts, 2_000);

    // what a crash leaves behind: the journal saved and only the merchant's side moved
    await journals.create({ ...journal, status: JournalStatus.PENDING });
    await (ledger as any).moveBalance('CRASH1', { walletId: merchant, delta: -2_000, needs: 2_000, lines: [0] });
    expect(await balance(merchant)).toBe(8_000);
    expect(await balance(payouts)).toBe(0);
    await ageJournal('CRASH1');

    await ledger.recoverPending();
    // running it again is harmless
    await ledger.recoverPending();

    expect(await balance(merchant)).toBe(8_000);
    expect(await balance(payouts)).toBe(2_000);
    const rows = await entries.find({ journalId: 'CRASH1' }).sort({ line: 1 }).lean();
    expect(rows.map((row) => [row.balanceBefore, row.balanceAfter])).toEqual([
      [10_000, 8_000],
      [0, 2_000],
    ]);
    expect(await markers(merchant)).toEqual([]);
  });

  it('a journal cut off before anything moved is undone by recovery when the money is gone', async () => {
    const merchant = await wallet(WalletKind.MERCHANT, 500);
    const payouts = await wallet(WalletKind.SYSTEM, 0);

    await journals.create({ ...transfer('CRASH2', merchant, payouts, 2_000), status: JournalStatus.PENDING });
    await ageJournal('CRASH2');

    await ledger.recoverPending();

    expect(await balance(merchant)).toBe(500);
    expect(await balance(payouts)).toBe(0);
    expect((await journals.findOne({ journalId: 'CRASH2' }).lean())!.status).toBe(JournalStatus.FAILED);
  });

  it('the caller posting again after a crash finishes it the same way', async () => {
    const merchant = await wallet(WalletKind.MERCHANT, 10_000);
    const payouts = await wallet(WalletKind.SYSTEM, 0);
    const journal = transfer('CRASH3', merchant, payouts, 3_000);

    await journals.create({ ...journal, status: JournalStatus.PENDING });
    await (ledger as any).moveBalance('CRASH3', { walletId: merchant, delta: -3_000, needs: 3_000, lines: [0] });

    await ledger.post(journal);

    expect(await balance(merchant)).toBe(7_000);
    expect(await balance(payouts)).toBe(3_000);
  });

  it('cleans markers left by a journal that was applied but stopped before cleaning', async () => {
    const merchant = await wallet(WalletKind.MERCHANT, 1_000);
    const payouts = await wallet(WalletKind.SYSTEM, 0);

    await ledger.post(transfer('CLEAN1', merchant, payouts, 100));
    await wallets.collection.updateOne({ _id: merchant }, {
      $push: { ledgerApplied: { journal: 'CLEAN1', before: 1_000 } },
    } as never);
    await journals.collection.updateOne({ journalId: 'CLEAN1' }, { $unset: { cleanedAt: 1 } });
    await ageJournal('CLEAN1');

    await ledger.recoverPending();

    expect(await markers(merchant)).toEqual([]);
    expect(await balance(merchant)).toBe(900);
  });

  it('leaves a journal alone while another server still holds its lock', async () => {
    const merchant = await wallet(WalletKind.MERCHANT, 1_000);
    const payouts = await wallet(WalletKind.SYSTEM, 0);

    await journals.create({
      ...transfer('LOCK1', merchant, payouts, 100),
      status: JournalStatus.PENDING,
      lockToken: 'other-server',
      lockedUntil: new Date(Date.now() + 60_000),
    });
    await ageJournal('LOCK1');

    await ledger.recoverPending();
    expect(await balance(payouts)).toBe(0);

    // the lock runs out, so the server holding it is gone
    await journals.collection.updateOne({ journalId: 'LOCK1' }, { $set: { lockedUntil: new Date(Date.now() - 1) } });
    await ledger.recoverPending();
    expect(await balance(payouts)).toBe(100);
    expect(await ledger.isPosted('LOCK1')).toBe(true);
  });

  it('a request that stalled past its lock takes back what it moved after someone else finished', async () => {
    const merchant = await wallet(WalletKind.MERCHANT, 1_000);
    const payouts = await wallet(WalletKind.SYSTEM, 0);

    // the stalled request read the journal while it still held the lock
    const stale = await journals.create({
      ...transfer('LOCK2', merchant, payouts, 100),
      status: JournalStatus.PENDING,
      lockToken: 'stalled',
      lockedUntil: new Date(Date.now() - 1),
    });
    // meanwhile another request took over and finished it
    await ledger.post(transfer('LOCK2', merchant, payouts, 100));
    expect(await balance(merchant)).toBe(900);

    await expect((ledger as any).apply(stale)).rejects.toThrow();

    expect(await balance(merchant)).toBe(900);
    expect(await balance(payouts)).toBe(100);
    expect(await markers(merchant)).toEqual([]);
    expect(await entries.countDocuments({ journalId: 'LOCK2' })).toBe(2);
  });

  it('never returns the markers with a wallet', async () => {
    const merchant = await wallet(WalletKind.MERCHANT, 1_000);
    await wallets.collection.updateOne({ _id: merchant }, { $set: { ledgerApplied: [{ journal: 'X', before: 1 }] } });

    expect((await wallets.findById(merchant).lean())!).not.toHaveProperty('ledgerApplied');
  });
});
