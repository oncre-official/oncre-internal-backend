import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ObjectId } from 'mongodb';

import { MerchantType } from '@on/app/merchant/types/index.interface';
import { NotificationService } from '@on/app/notification/notification.service';
import { NotificationType } from '@on/app/notification/types/notification.interface';
import { MerchantOnboardingRepository } from '@on/app/onboarding/repository/merchant-onboarding.repository';
import { AccountTier, BvnStatus, WalletSetupStatus } from '@on/app/onboarding/types/onboarding.interface';
import { paginate } from '@on/helpers/pagination';
import { WalletProviderService } from '@on/services/wallet/service';
import { ServiceResponse } from '@on/utils/types';

import { TransactionQueryDto } from './dto/wallet.dto';
import {
  backoffDate,
  decryptSecret,
  encryptSecret,
  newReference,
  toNaira,
  walletAccountName,
  walletAccountReference,
} from './helpers';
import { entryFilter } from './helpers/statement';
import { WalletDocument } from './model/wallet.model';
import { WalletEntryRepository } from './repository/wallet-entry.repository';
import { WalletRepository } from './repository/wallet.repository';
import { WalletKind, WalletStatus } from './types/wallet.interface';

const CLAIM_SECONDS = 120;
const BATCH = 100;
// show the wallet as failed after this many tries, the cron still keeps trying
const SHOW_FAILED_AFTER = 5;

export interface IWalletRequest {
  // standard merchants come through the BVN steps. financial institutions will have their own steps later
  ownerType: MerchantType;
  merchantId: ObjectId;
  merchantCode: string;
  userId: ObjectId;
  businessName: string;
  firstName: string;
  lastName: string;
  // local format like 08012345678
  phone: string;
  email?: string;
  // standard merchants only
  bvn?: string;
}

/**
 * Merchant wallets. We don't wait for paga in the request,
 * the wallet is saved as pending and the cron creates it (and keeps retrying).
 */
@Injectable()
export class WalletService {
  private readonly logger = new Logger(WalletService.name);

  constructor(
    private readonly wallet: WalletRepository,
    private readonly entry: WalletEntryRepository,
    private readonly onboarding: MerchantOnboardingRepository,
    private readonly provider: WalletProviderService,
    private readonly notification: NotificationService,
  ) {}

  /**
   * Called after the BVN is verified. Fine to call it twice, a merchant can only have one wallet.
   */
  async requestCreation(request: IWalletRequest): Promise<void> {
    const provider = this.provider.use().name;

    const wallet = await this.wallet
      .findOneAndUpdate(
        { kind: WalletKind.MERCHANT, merchantId: request.merchantId },
        {
          $setOnInsert: {
            kind: WalletKind.MERCHANT,
            merchantId: request.merchantId,
            ownerType: request.ownerType,
            userId: request.userId,
            provider,
            accountReference: walletAccountReference(request.merchantCode),
            status: WalletStatus.PENDING,
            currency: 'NGN',
            availableBalance: 0,
            lockedBalance: 0,
            withdrawalsPaused: false,
            setup: {
              firstName: request.firstName,
              lastName: request.lastName,
              phone: request.phone,
              ...(request.email ? { email: request.email } : {}),
              accountName: walletAccountName(request.businessName),
              ...(request.bvn ? { bvnEncrypted: encryptSecret(request.bvn) } : {}),
              attempts: 0,
              nextAttemptAt: new Date(),
            },
          },
        },
        { upsert: true },
      )
      .catch(async (error) =>
        error?.code === 11000
          ? await this.wallet.findOne({ kind: WalletKind.MERCHANT, merchantId: request.merchantId })
          : Promise.reject(error),
      );

    if (wallet?.status === WalletStatus.ACTIVE) {
      await this.upgradeToTier2(wallet);
      return;
    }

    await this.onboarding.updateOne(
      { userId: request.userId },
      { $set: { 'verification.wallet': WalletSetupStatus.PENDING } },
    );
    await this.notification.notify({
      userId: request.userId,
      type: NotificationType.WALLET_CREATING,
      title: 'Creating your wallet',
      body: 'Your wallet is being created. Please wait.',
    });

    // try now, the cron will retry if it fails
    if (wallet) void this.processCreation(wallet._id);
  }

  /**
   * Cron: create any pending wallets on paga.
   */
  async processPendingCreations(): Promise<void> {
    const due = await this.wallet.walletModel
      .find(
        {
          kind: WalletKind.MERCHANT,
          status: WalletStatus.PENDING,
          $or: [{ 'setup.nextAttemptAt': { $exists: false } }, { 'setup.nextAttemptAt': { $lte: new Date() } }],
        },
        { _id: 1 },
      )
      .sort({ 'setup.nextAttemptAt': 1 })
      .limit(BATCH)
      .lean()
      .exec();

    for (const { _id } of due) await this.processCreation(_id);
  }

  async processCreation(walletId: ObjectId): Promise<void> {
    const now = new Date();
    const wallet = await this.wallet.walletModel
      .findOneAndUpdate(
        {
          _id: walletId,
          status: WalletStatus.PENDING,
          $or: [{ 'setup.claimedUntil': { $exists: false } }, { 'setup.claimedUntil': { $lt: now } }],
        },
        {
          $set: { 'setup.claimedUntil': new Date(now.getTime() + CLAIM_SECONDS * 1000) },
          $inc: { 'setup.attempts': 1 },
        },
        { returnDocument: 'after' },
      )
      .select('+setup.bvnEncrypted')
      .exec();
    if (!wallet?.setup || !wallet.accountReference) return;

    const provider = this.provider.use(wallet.provider);

    try {
      if (!provider.isConfigured()) throw new Error('wallet provider is not configured yet');

      // if the last call timed out the account might already exist, check first
      const existing = await provider.findAccount(wallet.accountReference).catch(() => null);
      const account =
        existing ??
        (await provider.createAccount({
          referenceNumber: newReference('ACCT'),
          accountReference: wallet.accountReference,
          accountName: wallet.setup.accountName,
          firstName: wallet.setup.firstName,
          lastName: wallet.setup.lastName,
          phoneNumber: wallet.setup.phone,
          email: wallet.setup.email,
          bvn: wallet.setup.bvnEncrypted ? decryptSecret(wallet.setup.bvnEncrypted) : undefined,
        }));

      const active = await this.wallet.updateOne(
        { _id: wallet._id, status: WalletStatus.PENDING },
        {
          $set: {
            status: WalletStatus.ACTIVE,
            accountNumber: account.accountNumber,
            accountName: account.accountName || wallet.setup.accountName,
            bankName: account.bankName,
            activatedAt: new Date(),
          },
          $unset: { 'setup.bvnEncrypted': 1, 'setup.claimedUntil': 1, 'setup.lastError': 1, 'setup.nextAttemptAt': 1 },
        },
      );

      this.logger.log(`Wallet ${String(wallet._id)} created at ${wallet.provider}`);
      if (active) await this.upgradeToTier2(active);
    } catch (error: any) {
      const attempts = wallet.setup.attempts ?? 1;
      const message = String(error?.message ?? error).slice(0, 300);

      await this.wallet.updateOne(
        { _id: wallet._id },
        {
          $set: { 'setup.lastError': message, 'setup.nextAttemptAt': backoffDate(attempts) },
          $unset: { 'setup.claimedUntil': 1 },
        },
      );
      if (attempts >= SHOW_FAILED_AFTER) {
        await this.onboarding.updateOne(
          { userId: wallet.userId, 'verification.wallet': WalletSetupStatus.PENDING },
          { $set: { 'verification.wallet': WalletSetupStatus.FAILED } },
        );
      }

      this.logger.warn(`Wallet ${String(wallet._id)} creation failed (try ${attempts}): ${message}`);
    }
  }

  /**
   * Moves them to tier 2, but only if the BVN is verified and the wallet is active.
   */
  private async upgradeToTier2(wallet: WalletDocument): Promise<void> {
    const upgraded = await this.onboarding.updateOne(
      { userId: wallet.userId, 'verification.bvn': BvnStatus.VERIFIED, tier: { $ne: AccountTier.WALLET } },
      { $set: { tier: AccountTier.WALLET, 'verification.wallet': WalletSetupStatus.ACTIVE } },
    );
    if (!upgraded) return;

    await this.notification.notify({
      userId: wallet.userId!,
      type: NotificationType.WALLET_READY,
      title: 'Your wallet is ready',
      body: 'Your wallet is ready. You now have full access to wallet activities.',
      push: true,
    });
    await this.notification.notify({
      userId: wallet.userId!,
      type: NotificationType.TIER_UPGRADED,
      title: 'Account upgraded',
      body: 'Congratulations! Your account has been upgraded to Tier 2.',
      push: true,
    });
  }

  async findActiveByMerchant(merchantId: ObjectId): Promise<WalletDocument | null> {
    return await this.wallet.findOne({ kind: WalletKind.MERCHANT, merchantId, status: WalletStatus.ACTIVE });
  }

  async getMyWallet(userId: ObjectId): Promise<ServiceResponse<any>> {
    const wallet = await this.wallet.findOne({ kind: WalletKind.MERCHANT, userId });
    if (!wallet) throw new NotFoundException('Wallet not found.');

    return {
      data: {
        status: wallet.status,
        accountNumber: wallet.accountNumber,
        accountName: wallet.accountName,
        bankName: wallet.bankName,
        currency: wallet.currency,
        availableBalance: toNaira(wallet.availableBalance),
        lockedBalance: toNaira(wallet.lockedBalance),
        withdrawalsPaused: wallet.withdrawalsPaused,
      },
      message: 'Wallet.',
    };
  }

  async getMyTransactions(userId: ObjectId, query: TransactionQueryDto): Promise<ServiceResponse<any>> {
    const wallet = await this.wallet.findOne({ kind: WalletKind.MERCHANT, userId });
    if (!wallet) throw new NotFoundException('Wallet not found.');

    const { page, limit, skip } = paginate(query);
    const { row, count } = await this.entry.findAndCount(entryFilter(wallet._id, query), {
      sort: { createdAt: -1, _id: -1 },
      aggregate: { skip, limit },
    });

    const transactions = row.map((entry) => ({
      _id: entry._id,
      type: entry.type,
      direction: entry.direction,
      amount: toNaira(entry.amount),
      balanceBefore: toNaira(entry.balanceBefore),
      balanceAfter: toNaira(entry.balanceAfter),
      narration: entry.narration,
      caseId: entry.caseId,
      counterpartyName: entry.counterpartyName,
      createdAt: (entry as any).createdAt,
    }));

    const filters = {
      ...(query.from ? { from: query.from } : {}),
      ...(query.to ? { to: query.to } : {}),
      ...(query.type ? { type: query.type } : {}),
      ...(query.direction ? { direction: query.direction } : {}),
      ...(query.caseId ? { caseId: query.caseId } : {}),
    };

    return { data: { transactions, total: count, page, limit, filters }, message: 'Transactions.' };
  }
}
