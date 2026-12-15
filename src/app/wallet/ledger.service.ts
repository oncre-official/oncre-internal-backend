import { randomUUID } from 'crypto';

import { BadRequestException, Injectable, Logger, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { ObjectId } from 'mongodb';

import { LedgerJournalDocument } from './model/ledger-journal.model';
import { LedgerJournalRepository } from './repository/ledger-journal.repository';
import { WalletEntryRepository } from './repository/wallet-entry.repository';
import { WalletRepository } from './repository/wallet.repository';
import {
  EntryDirection,
  IJournal,
  IJournalLine,
  ILedgerMarker,
  JournalStatus,
  SystemWalletCode,
  WalletKind,
  WalletStatus,
} from './types/wallet.interface';

export type { IJournal, IJournalLine };

// a journal still pending after this long was cut off (crash, deploy), the recovery job takes it over
const RECOVER_AFTER_MS = 2 * 60 * 1000;
const RECOVER_BATCH = 50;
// how long one request may hold a journal. posting takes milliseconds, this only matters if it stalls
const LOCK_MS = 60 * 1000;
// a duplicate request waits this long for the one already posting
const WAIT_FOR_OTHER_MS = 10 * 1000;
const WAIT_POLL_MS = 100;
const INSUFFICIENT = 'Insufficient balance.';

export class InsufficientFundsException extends BadRequestException {
  constructor() {
    super(INSUFFICIENT);
  }
}

// this request no longer holds the journal, whoever took over decides the outcome
class LockLostError extends Error {}

interface IWalletChange {
  walletId: ObjectId;
  // net kobo change for this wallet in this journal
  delta: number;
  // merchant wallets can't go below zero, so a net debit needs this much available
  needs: number;
  // positions in journal.lines, in order
  lines: number[];
}

/**
 * Double entry ledger. debits have to equal credits on every journal, and a journal is all or nothing.
 *
 * Works without MongoDB transactions:
 * 1. the journal is saved as pending before any money moves, and one request at a time locks it to post it
 * 2. each wallet's net change is one atomic update that also leaves a marker (journal id + balance before).
 *    the marker stops the same journal moving a wallet twice, so any step can safely run again
 * 3. entries are written, the journal is marked applied, then the markers are removed
 * If the server stops halfway, recoverPending() finishes the journal (or undoes it if the money isn't there).
 * Posting the same journalId again does nothing once it's applied.
 */
@Injectable()
export class LedgerService implements OnModuleInit {
  private readonly logger = new Logger(LedgerService.name);
  private readonly systemWalletIds = new Map<SystemWalletCode, ObjectId>();

  constructor(
    private readonly wallet: WalletRepository,
    private readonly entry: WalletEntryRepository,
    private readonly journal: LedgerJournalRepository,
  ) {}

  async onModuleInit(): Promise<void> {
    for (const code of Object.values(SystemWalletCode)) await this.systemWalletId(code);
  }

  // oncre's own wallets, created the first time we need them
  async systemWalletId(code: SystemWalletCode): Promise<ObjectId> {
    const cached = this.systemWalletIds.get(code);
    if (cached) return cached;

    const query = { kind: WalletKind.SYSTEM, systemCode: code };
    const wallet = await this.wallet
      .findOneAndUpdate(
        query,
        {
          $setOnInsert: {
            kind: WalletKind.SYSTEM,
            systemCode: code,
            status: WalletStatus.ACTIVE,
            currency: 'NGN',
            availableBalance: 0,
            lockedBalance: 0,
            withdrawalsPaused: false,
          },
        },
        { upsert: true },
      )
      // another server created it at the same time
      .catch(async (error) => (error?.code === 11000 ? await this.wallet.findOne(query) : Promise.reject(error)));

    this.systemWalletIds.set(code, wallet!._id);
    return wallet!._id;
  }

  async isPosted(journalId: string): Promise<boolean> {
    return (await this.journal.count({ journalId, status: JournalStatus.APPLIED })) > 0;
  }

  async post(journal: IJournal): Promise<void> {
    this.validate(journal);

    const saved = await this.save(journal);
    await this.settle(saved._id);
  }

  /**
   * Cron: finish journals that were cut off halfway.
   */
  async recoverPending(): Promise<void> {
    const now = new Date();
    const cutoff = new Date(now.getTime() - RECOVER_AFTER_MS);
    const stuck = await this.journal.ledgerJournalModel
      .find({
        $or: [
          {
            status: JournalStatus.PENDING,
            updatedAt: { $lt: cutoff },
            $or: [{ lockedUntil: { $exists: false } }, { lockedUntil: { $lte: now } }],
          },
          { status: JournalStatus.APPLIED, cleanedAt: { $exists: false }, updatedAt: { $lt: cutoff } },
        ],
      })
      .limit(RECOVER_BATCH)
      .exec();

    for (const journal of stuck) {
      try {
        if (journal.status === JournalStatus.APPLIED) await this.clean(journal);
        else {
          const claimed = await this.claim(journal._id);
          // someone else picked it up in the meantime
          if (!claimed) continue;
          await this.apply(claimed);
        }
        this.logger.warn(`Recovered ledger journal ${journal.journalId} (${journal.status})`);
      } catch (error: any) {
        // not enough money is a normal outcome, apply() has already undone it
        if (error instanceof InsufficientFundsException || error instanceof LockLostError) continue;
        this.logger.error(`Could not recover ledger journal ${journal.journalId}: ${error?.message}`);
      }
    }
  }

  /**
   * Take the journal and post it, or wait for whoever already has it to finish.
   * Resolves once it's applied, throws when it failed.
   */
  private async settle(id: ObjectId): Promise<void> {
    const giveUpAt = Date.now() + WAIT_FOR_OTHER_MS;

    for (;;) {
      const journal = await this.journal.ledgerJournalModel.findById(id).orFail().exec();

      if (journal.status === JournalStatus.APPLIED) {
        if (!journal.cleanedAt) await this.clean(journal);
        return;
      }
      if (journal.status === JournalStatus.FAILED) {
        if (journal.error === INSUFFICIENT) throw new InsufficientFundsException();
        throw new BadRequestException(journal.error ?? 'Transaction failed.');
      }

      const claimed = await this.claim(id);
      if (claimed) {
        try {
          return await this.apply(claimed);
        } catch (error) {
          // the lock ran out while we were working and someone else took over. their result is the result
          if (!(error instanceof LockLostError)) throw error;
        }
      }

      if (Date.now() > giveUpAt) {
        throw new ServiceUnavailableException('This transaction is still being processed. Try again shortly.');
      }
      await new Promise((resolve) => setTimeout(resolve, WAIT_POLL_MS));
    }
  }

  // only one request at a time moves money for a journal. the lock expires so a crashed server doesn't hold it forever
  private async claim(id: ObjectId): Promise<LedgerJournalDocument | null> {
    const now = new Date();

    return await this.journal.ledgerJournalModel
      .findOneAndUpdate(
        {
          _id: id,
          status: JournalStatus.PENDING,
          $or: [{ lockedUntil: { $exists: false } }, { lockedUntil: { $lte: now } }],
        },
        { $set: { lockToken: randomUUID(), lockedUntil: new Date(now.getTime() + LOCK_MS) } },
        { returnDocument: 'after' },
      )
      .exec();
  }

  private async stillHolds(journal: LedgerJournalDocument): Promise<boolean> {
    const count = await this.journal.count({
      _id: journal._id,
      status: JournalStatus.PENDING,
      lockToken: journal.lockToken,
    });
    return count > 0;
  }

  // save the journal before touching any balance. a failed one can be tried again with the same id
  private async save(journal: IJournal): Promise<LedgerJournalDocument> {
    const fields = { type: journal.type, narration: journal.narration, lines: journal.lines };

    const existing = await this.journal.ledgerJournalModel.findOne({ journalId: journal.journalId }).exec();
    if (existing?.status === JournalStatus.FAILED) {
      const retried = await this.journal.ledgerJournalModel
        .findOneAndUpdate(
          { _id: existing._id, status: JournalStatus.FAILED },
          { $set: { ...fields, status: JournalStatus.PENDING }, $unset: { error: 1, lockToken: 1, lockedUntil: 1 } },
          { returnDocument: 'after' },
        )
        .exec();
      return retried ?? (await this.journal.ledgerJournalModel.findById(existing._id).orFail().exec());
    }
    if (existing) return existing;

    try {
      return await this.journal.ledgerJournalModel.create({
        journalId: journal.journalId,
        ...fields,
        status: JournalStatus.PENDING,
      });
    } catch (error: any) {
      // another request saved it at the same moment
      if (error?.code !== 11000) throw error;
      return await this.journal.ledgerJournalModel.findOne({ journalId: journal.journalId }).orFail().exec();
    }
  }

  // runs only while holding the journal's lock
  private async apply(journal: LedgerJournalDocument): Promise<void> {
    const changes = this.changesFor(journal.lines);
    const found = await this.wallet.find({ _id: { $in: changes.map((change) => change.walletId) } });
    if (found.length !== changes.length) {
      await this.fail(journal, 'A wallet on this journal does not exist.');
      throw new BadRequestException('Wallet not found.');
    }

    const kinds = new Map(found.map((wallet) => [String(wallet._id), wallet.kind]));
    for (const change of changes) {
      if (kinds.get(String(change.walletId)) !== WalletKind.MERCHANT || change.delta >= 0) change.needs = 0;
    }
    // wallets that can run out go first, so a refusal happens before anything else moves
    changes.sort((a, b) => b.needs - a.needs);

    const before = new Map<string, number>();
    for (const change of changes) {
      const moved = await this.moveBalance(journal.journalId, change);
      if (moved === null) {
        await this.undo(journal, changes, before);
        throw new InsufficientFundsException();
      }

      // we were too slow, the lock expired and someone else may have finished and cleaned up already.
      // take back what we just moved, if this marker is ours the money must not move twice
      if (moved.now && !(await this.stillHolds(journal))) {
        await this.undoOne(journal.journalId, change);
        throw new LockLostError();
      }
      before.set(String(change.walletId), moved.before);
    }

    await this.writeEntries(journal, changes, before);
    const applied = await this.journal.ledgerJournalModel
      .updateOne(
        { _id: journal._id, status: JournalStatus.PENDING, lockToken: journal.lockToken },
        { $set: { status: JournalStatus.APPLIED, appliedAt: new Date() }, $unset: { lockToken: 1, lockedUntil: 1 } },
      )
      .exec();
    // the new holder sees every wallet already moved and finishes it the same way
    if (!applied.modifiedCount) throw new LockLostError();

    await this.clean(journal);
  }

  /**
   * One atomic update per wallet: move the balance and leave a marker with the balance before.
   * Returns the balance before this journal (and whether this call moved it), or null when a merchant wallet
   * doesn't have the money.
   */
  private async moveBalance(
    journalId: string,
    change: IWalletChange,
  ): Promise<{ before: number; now: boolean } | null> {
    const wallets = this.wallet.walletModel.collection;

    const moved = await wallets.findOneAndUpdate(
      {
        _id: change.walletId,
        'ledgerApplied.journal': { $ne: journalId },
        ...(change.needs > 0 ? { availableBalance: { $gte: change.needs } } : {}),
      },
      [
        {
          $set: {
            ledgerApplied: {
              $concatArrays: [
                { $ifNull: ['$ledgerApplied', []] },
                [{ journal: journalId, before: '$availableBalance' }],
              ],
            },
            availableBalance: { $add: ['$availableBalance', change.delta] },
            lastActivityAt: '$$NOW',
            reconcileDue: true,
          },
        },
      ],
      { returnDocument: 'after', projection: { ledgerApplied: 1 } },
    );
    if (moved)
      return { before: this.markerOf(moved.ledgerApplied as ILedgerMarker[] | undefined, journalId), now: true };

    // already moved by an earlier try of this journal
    const done = await wallets.findOne(
      { _id: change.walletId, 'ledgerApplied.journal': journalId },
      { projection: { ledgerApplied: 1 } },
    );
    if (done)
      return { before: this.markerOf(done.ledgerApplied as ILedgerMarker[] | undefined, journalId), now: false };

    return null;
  }

  private markerOf(markers: ILedgerMarker[] | undefined, journalId: string): number {
    const marker = markers?.find((item) => item.journal === journalId);
    if (!marker) throw new Error(`Ledger marker for ${journalId} is missing.`);
    return marker.before;
  }

  // put back whatever this journal already moved, then mark it failed
  private async undo(
    journal: LedgerJournalDocument,
    changes: IWalletChange[],
    moved: Map<string, number>,
  ): Promise<void> {
    for (const change of changes) {
      if (moved.has(String(change.walletId))) await this.undoOne(journal.journalId, change);
    }

    await this.fail(journal, INSUFFICIENT);
  }

  // the marker is the proof the money moved, so the reversal and its removal happen together
  private async undoOne(journalId: string, change: IWalletChange): Promise<void> {
    await this.wallet.walletModel.collection.updateOne({ _id: change.walletId, 'ledgerApplied.journal': journalId }, [
      {
        $set: {
          availableBalance: { $subtract: ['$availableBalance', change.delta] },
          ledgerApplied: {
            $filter: { input: '$ledgerApplied', cond: { $ne: ['$$this.journal', journalId] } },
          },
        },
      },
    ]);
  }

  private async fail(journal: LedgerJournalDocument, reason: string): Promise<void> {
    await this.journal.ledgerJournalModel
      .updateOne(
        { _id: journal._id, status: JournalStatus.PENDING, lockToken: journal.lockToken },
        { $set: { status: JournalStatus.FAILED, error: reason }, $unset: { lockToken: 1, lockedUntil: 1 } },
      )
      .exec();
  }

  // one entry per line, with the running balance of its wallet. safe to run twice
  private async writeEntries(
    journal: LedgerJournalDocument,
    changes: IWalletChange[],
    before: Map<string, number>,
  ): Promise<void> {
    for (const change of changes) {
      let balance = before.get(String(change.walletId))!;

      for (const index of change.lines) {
        const line = journal.lines[index];
        const isDebit = line.direction === EntryDirection.DEBIT;
        const balanceAfter = balance + (isDebit ? -line.amount : line.amount);

        await this.entry.walletEntryModel
          .updateOne(
            { journalId: journal.journalId, line: index },
            {
              $setOnInsert: {
                walletId: line.walletId,
                merchantId: line.merchantId,
                type: line.type ?? journal.type,
                direction: line.direction,
                amount: line.amount,
                balanceBefore: balance,
                balanceAfter,
                narration: line.narration ?? journal.narration,
                ...(line.caseId ? { caseId: line.caseId } : {}),
                ...(line.paymentRequestId ? { paymentRequestId: line.paymentRequestId } : {}),
                ...(line.incomingPaymentId ? { incomingPaymentId: line.incomingPaymentId } : {}),
                ...(line.counterpartyName ? { counterpartyName: line.counterpartyName } : {}),
                ...(line.nameMatched !== undefined ? { nameMatched: line.nameMatched } : {}),
                ...(line.providerReference ? { providerReference: line.providerReference } : {}),
                ...(line.withdrawalId ? { withdrawalId: line.withdrawalId } : {}),
              },
            },
            { upsert: true },
          )
          .exec()
          // two servers writing the same entry, one wins
          .catch((error: any) => (error?.code === 11000 ? undefined : Promise.reject(error)));

        balance = balanceAfter;
      }
    }
  }

  // the journal is done, so its markers on the wallets aren't needed any more
  private async clean(journal: LedgerJournalDocument): Promise<void> {
    const walletIds = [...new Set(journal.lines.map((line) => String(line.walletId)))].map((id) => new ObjectId(id));

    await this.wallet.walletModel
      .updateMany({ _id: { $in: walletIds } }, { $pull: { ledgerApplied: { journal: journal.journalId } } })
      .exec();
    await this.journal.ledgerJournalModel.updateOne({ _id: journal._id }, { $set: { cleanedAt: new Date() } }).exec();
  }

  // group the lines by wallet so each wallet moves once
  private changesFor(lines: IJournalLine[]): IWalletChange[] {
    const byWallet = new Map<string, IWalletChange>();

    lines.forEach((line, index) => {
      const key = String(line.walletId);
      const change = byWallet.get(key) ?? {
        walletId: new ObjectId(key),
        delta: 0,
        needs: 0,
        lines: [],
      };
      const amount = line.direction === EntryDirection.DEBIT ? -line.amount : line.amount;

      change.delta += amount;
      change.lines.push(index);
      byWallet.set(key, change);
    });

    for (const change of byWallet.values()) change.needs = change.delta < 0 ? -change.delta : 0;
    return [...byWallet.values()];
  }

  private validate(journal: IJournal): void {
    if (!journal.lines.length) throw new BadRequestException('Journal has no lines.');

    let debits = 0;
    let credits = 0;
    for (const line of journal.lines) {
      if (!Number.isInteger(line.amount) || line.amount <= 0) {
        throw new BadRequestException('Ledger amounts must be whole kobo above zero.');
      }
      if (line.direction === EntryDirection.DEBIT) debits += line.amount;
      else credits += line.amount;
    }

    if (debits !== credits) throw new BadRequestException(`Journal ${journal.journalId} is not balanced.`);
  }
}
