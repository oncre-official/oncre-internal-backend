import * as crypto from 'crypto';

import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ObjectId } from 'mongodb';

import { paginate } from '@on/helpers/pagination';
import { WalletProviderService } from '@on/services/wallet/service';
import { ServiceResponse } from '@on/utils/types';

import { ReconciliationQueryDto } from './dto/wallet.dto';
import { formatNaira, toNaira } from './helpers';
import { WalletDocument } from './model/wallet.model';
import { ReconciliationRepository } from './repository/reconciliation.repository';
import { WalletRepository } from './repository/wallet.repository';
import { ReconciliationRun, ReconciliationStatus, WalletKind, WalletStatus } from './types/wallet.interface';

const BATCH = 500;
const CLAIM_MINUTES = 30;
// how many paga calls at once, keeps us under their rate limit
const CONCURRENCY = 5;
// weekly run picks up anything not checked in 6 days
const FULL_SWEEP_AFTER_MS = 6 * 24 * 60 * 60 * 1000;

/**
 * Checks paga's balance against ours (available + locked).
 * Nightly only checks wallets that had activity, weekly checks everything.
 * If they don't match we pause withdrawals on that wallet and log it for staff.
 */
@Injectable()
export class ReconciliationService {
  private readonly logger = new Logger(ReconciliationService.name);

  constructor(
    private readonly wallet: WalletRepository,
    private readonly reconciliation: ReconciliationRepository,
    private readonly provider: WalletProviderService,
  ) {}

  async run(run: ReconciliationRun): Promise<void> {
    const filter =
      run === ReconciliationRun.NIGHTLY
        ? { reconcileDue: true }
        : {
            $or: [
              { lastReconciledAt: { $exists: false } },
              { lastReconciledAt: { $lt: new Date(Date.now() - FULL_SWEEP_AFTER_MS) } },
            ],
          };

    let checked = 0;
    let mismatches = 0;

    // grab 500 at a time till we run out. other servers will grab different ones
    for (;;) {
      const batch = await this.claimBatch(filter);
      if (!batch.length) break;

      for (let index = 0; index < batch.length; index += CONCURRENCY) {
        const results = await Promise.all(batch.slice(index, index + CONCURRENCY).map((item) => this.check(item, run)));
        checked += results.length;
        mismatches += results.filter((status) => status === ReconciliationStatus.MISMATCH).length;
      }
    }

    if (checked) this.logger.log(`Reconciliation ${run}: ${checked} wallets checked, ${mismatches} mismatches`);
  }

  async list(query: ReconciliationQueryDto): Promise<ServiceResponse<any>> {
    const { page, limit, skip } = paginate(query);
    const { row, count } = await this.reconciliation.findAndCount(
      { ...(query.status ? { status: query.status } : {}) },
      { sort: { createdAt: -1 }, aggregate: { skip, limit } },
    );

    const items = row.map((item) => ({
      _id: item._id,
      walletId: item.walletId,
      merchantId: item.merchantId,
      run: item.run,
      status: item.status,
      providerBalance: item.providerBalance !== undefined ? toNaira(item.providerBalance) : undefined,
      ledgerBalance: toNaira(item.ledgerBalance),
      difference: item.difference !== undefined ? toNaira(item.difference) : undefined,
      error: item.error,
      resolvedAt: item.resolvedAt,
      createdAt: (item as any).createdAt,
    }));

    return { data: { items, total: count, page, limit }, message: 'Reconciliations.' };
  }

  /**
   * Staff call this once they've fixed a mismatch.
   */
  async resumeWithdrawals(walletId: string, staffId: ObjectId): Promise<ServiceResponse<null>> {
    if (!ObjectId.isValid(walletId)) throw new NotFoundException('Wallet not found.');

    const wallet = await this.wallet.updateOne({ _id: new ObjectId(walletId) }, { $set: { withdrawalsPaused: false } });
    if (!wallet) throw new NotFoundException('Wallet not found.');

    await this.reconciliation.updateMany(
      { walletId: wallet._id, status: ReconciliationStatus.MISMATCH, resolvedAt: { $exists: false } },
      { $set: { resolvedAt: new Date(), resolvedBy: staffId } },
    );
    this.logger.log(`Withdrawals resumed on wallet ${walletId} by ${String(staffId)}`);

    return { data: null, message: 'Withdrawals resumed.' };
  }

  private async claimBatch(filter: Record<string, any>): Promise<WalletDocument[]> {
    const now = new Date();
    const claim = crypto.randomUUID();
    const base = {
      kind: WalletKind.MERCHANT,
      status: WalletStatus.ACTIVE,
      ...filter,
      $and: [{ $or: [{ reconcileClaimedUntil: { $exists: false } }, { reconcileClaimedUntil: { $lt: now } }] }],
    };

    const ids = await this.wallet.walletModel.find(base, { _id: 1 }).limit(BATCH).lean().exec();
    if (!ids.length) return [];

    await this.wallet.updateMany(
      { _id: { $in: ids.map((item) => item._id) }, ...base },
      { $set: { reconcileClaimedUntil: new Date(now.getTime() + CLAIM_MINUTES * 60 * 1000), reconcileClaim: claim } },
    );

    return await this.wallet.find({ reconcileClaim: claim });
  }

  private async check(wallet: WalletDocument, run: ReconciliationRun): Promise<ReconciliationStatus> {
    const ledgerBalance = wallet.availableBalance + wallet.lockedBalance;
    const base = { walletId: wallet._id, merchantId: wallet.merchantId, run, ledgerBalance };

    try {
      const providerBalance = await this.provider.use(wallet.provider).getBalance(wallet.accountReference!);
      const difference = providerBalance - ledgerBalance;
      const status = difference === 0 ? ReconciliationStatus.MATCHED : ReconciliationStatus.MISMATCH;

      await this.reconciliation.create({ ...base, providerBalance, difference, status });
      await this.wallet.updateOne(
        { _id: wallet._id },
        {
          $set: {
            lastReconciledAt: new Date(),
            reconcileDue: false,
            ...(status === ReconciliationStatus.MISMATCH ? { withdrawalsPaused: true } : {}),
          },
          $unset: { reconcileClaimedUntil: 1, reconcileClaim: 1 },
        },
      );

      if (status === ReconciliationStatus.MISMATCH) {
        this.logger.error(
          `MISMATCH wallet ${String(wallet._id)} (${wallet.accountNumber}): provider ${formatNaira(providerBalance)}, ` +
            `ledger ${formatNaira(ledgerBalance)}, difference ${formatNaira(difference)}. Withdrawals paused.`,
        );
      }

      return status;
    } catch (error: any) {
      // reconcileDue stays true so it gets retried next run
      await this.reconciliation.create({
        ...base,
        status: ReconciliationStatus.ERROR,
        error: String(error?.message).slice(0, 300),
      });
      await this.wallet.updateOne({ _id: wallet._id }, { $unset: { reconcileClaimedUntil: 1, reconcileClaim: 1 } });

      return ReconciliationStatus.ERROR;
    }
  }
}
