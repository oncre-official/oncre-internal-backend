import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ObjectId } from 'mongodb';

import { NotificationService } from '@on/app/notification/notification.service';
import { NotificationType } from '@on/app/notification/types/notification.interface';
import { payerNameMatches } from '@on/app/onboarding/helpers';
import { OnboardingService } from '@on/app/onboarding/onboarding.service';
import { MerchantKycRepository } from '@on/app/onboarding/repository/merchant-kyc.repository';
import { KycStatus, KycType } from '@on/app/onboarding/types/kyc.interface';
import { User } from '@on/app/user/model/user.model';
import { config } from '@on/config';
import { CodedException } from '@on/handlers/exceptions/coded.exception';
import { paginate } from '@on/helpers/pagination';
import { WalletProviderService } from '@on/services/wallet/service';
import { IBank, IMoneyResult, IPayoutResult, PayoutStatus } from '@on/services/wallet/type';
import { ServiceResponse } from '@on/utils/types';

import {
  CreateWithdrawalDto,
  PageQueryDto,
  ResolveWithdrawalDto,
  StaffWithdrawalQueryDto,
  WithdrawalCheckDto,
} from './dto/wallet.dto';
import { backoffDate, formatNaira, MIN_PAYMENT_KOBO, newReference, toKobo, toNaira } from './helpers';
import { InsufficientFundsException, LedgerService } from './ledger.service';
import { WalletDocument } from './model/wallet.model';
import { WithdrawalDocument } from './model/withdrawal.model';
import { WalletRepository } from './repository/wallet.repository';
import { WithdrawalRepository } from './repository/withdrawal.repository';
import { SmsAlertService } from './sms-alert.service';
import {
  EntryDirection,
  EntryType,
  ReviewOutcome,
  SmsAlertKind,
  SystemWalletCode,
  WalletKind,
  WalletStatus,
  WithdrawalStatus,
} from './types/wallet.interface';

const DUPLICATE_KEY = 11000;
const CLAIM_SECONDS = 120;
const BATCH = 100;
// after this many tries the money stays held and staff check paga
const MAX_ATTEMPTS = 10;
const STATUS_CHECK_EVERY_MS = 5 * 60 * 1000;
// paga's status check only covers the last 48 hours
const STATUS_GIVE_UP_MS = 47 * 60 * 60 * 1000;
const BANKS_CACHE_MS = 7 * 24 * 60 * 60 * 1000;
const FINAL = [WithdrawalStatus.COMPLETED, WithdrawalStatus.REVERSED];

function maskAccount(accountNumber: string): string {
  return `****${accountNumber.slice(-4)}`;
}

/**
 * Merchant withdrawals to their own bank account (PIN + name check).
 * Money is held in the ledger first (merchant -> oncre payouts wallet), then paga moves it:
 * charge the merchant's paga account, then send to the bank. Each step is saved so a retry skips it.
 * lockedBalance covers the gap until the paga charge, so reconciliation still matches.
 */
@Injectable()
export class WithdrawalService {
  private readonly logger = new Logger(WithdrawalService.name);
  private banks?: { list: IBank[]; at: number };

  constructor(
    private readonly wallet: WalletRepository,
    private readonly withdrawal: WithdrawalRepository,
    private readonly ledger: LedgerService,
    private readonly provider: WalletProviderService,
    private readonly kyc: MerchantKycRepository,
    private readonly onboarding: OnboardingService,
    private readonly notification: NotificationService,
    private readonly smsAlerts: SmsAlertService,
  ) {}

  async listBanks(): Promise<ServiceResponse<IBank[]>> {
    return { data: await this.bankList(), message: 'Banks.' };
  }

  /**
   * Name enquiry + bank charge, before they enter the PIN.
   */
  async check(userDoc: User, payload: WithdrawalCheckDto): Promise<ServiceResponse<any>> {
    const wallet = await this.activeWallet(userDoc._id);
    const amount = this.validAmount(payload.amount);
    const { bank, accountName, fee } = await this.checkAccount(userDoc, wallet, payload, amount);
    const smsFee = this.smsAlerts.feeFor(wallet);

    return {
      data: {
        bankName: bank.name,
        accountNumber: payload.accountNumber,
        accountName,
        amount: toNaira(amount),
        fee: toNaira(fee),
        smsAlertFee: toNaira(smsFee),
        total: toNaira(amount + fee + smsFee),
      },
      message: 'Account found.',
    };
  }

  async create(userDoc: User, payload: CreateWithdrawalDto): Promise<ServiceResponse<any>> {
    const wallet = await this.activeWallet(userDoc._id);
    const amount = this.validAmount(payload.amount);

    if (await this.withdrawal.count({ walletId: wallet._id, inProgress: true })) {
      throw new ConflictException('You already have a withdrawal in progress. Please wait for it to finish.');
    }

    await this.onboarding.verifyPin(userDoc._id, payload.pin);

    const { bank, accountName, fee } = await this.checkAccount(userDoc, wallet, payload, amount);
    const total = amount + fee;
    // room for the debit alert too, so it can always be paid for
    const smsFee = this.smsAlerts.feeFor(wallet);
    const needed = `Insufficient balance. You need ${formatNaira(total + smsFee)} including the bank charge${smsFee ? ' and SMS alert' : ''}.`;
    if (wallet.availableBalance < total + smsFee) throw new BadRequestException(needed);

    let item: WithdrawalDocument;
    try {
      item = await this.withdrawal.create({
        reference: newReference('WD'),
        merchantId: wallet.merchantId,
        userId: userDoc._id,
        walletId: wallet._id,
        provider: wallet.provider,
        amount,
        fee,
        total,
        bankId: bank.id,
        bankName: bank.name,
        accountNumber: payload.accountNumber,
        accountName,
        ...(payload.deviceId ? { deviceId: payload.deviceId } : {}),
        status: WithdrawalStatus.PENDING,
        inProgress: true,
        attempts: 0,
        nextAttemptAt: new Date(),
      });
    } catch (error: any) {
      if (error?.code === DUPLICATE_KEY) {
        throw new ConflictException('You already have a withdrawal in progress. Please wait for it to finish.');
      }
      throw error;
    }

    try {
      await this.hold(item, wallet);
    } catch (error) {
      // not sure how far it got, leave it pending and the cron finishes the hold
      if (!(error instanceof InsufficientFundsException)) throw error;

      // nothing moved, close it so they can try again
      await this.withdrawal.updateOne(
        { _id: item._id },
        {
          $set: { status: WithdrawalStatus.REVERSED, failureReason: 'Insufficient balance' },
          $unset: { inProgress: 1, nextAttemptAt: 1 },
        },
      );
      throw new BadRequestException(needed);
    }

    // fee taken now, the SMS goes out once the bank has paid
    await this.smsAlerts.queue({
      key: `${item.reference}-DEBIT`,
      wallet,
      kind: SmsAlertKind.DEBIT,
      amount: total,
      label: `Withdrawal to ${bank.name} ${maskAccount(payload.accountNumber)}`,
      waiting: true,
    });

    void this.process(item._id);

    return { data: this.view(item), message: 'Withdrawal started.' };
  }

  async list(userId: ObjectId, query: PageQueryDto): Promise<ServiceResponse<any>> {
    const { page, limit, skip } = paginate(query);
    const { row, count } = await this.withdrawal.findAndCount(
      { userId },
      { sort: { createdAt: -1 }, aggregate: { skip, limit } },
    );

    return { data: { items: row.map((item) => this.view(item)), total: count, page, limit }, message: 'Withdrawals.' };
  }

  async get(userId: ObjectId, reference: string): Promise<ServiceResponse<any>> {
    const item = await this.withdrawal.findOne({ userId, reference });
    if (!item) throw new NotFoundException('Withdrawal not found.');

    return { data: this.view(item), message: 'Withdrawal.' };
  }

  async listForStaff(query: StaffWithdrawalQueryDto): Promise<ServiceResponse<any>> {
    const { page, limit, skip } = paginate(query);
    const { row, count } = await this.withdrawal.findAndCount(
      { ...(query.status ? { status: query.status } : {}) },
      { sort: { createdAt: -1 }, aggregate: { skip, limit } },
    );

    return {
      data: { items: row.map((item) => this.staffView(item)), total: count, page, limit },
      message: 'Withdrawals.',
    };
  }

  /**
   * Staff checked paga and tell us what happened to a needs_review withdrawal.
   * If a step fails it stays in review and they can send the same thing again.
   */
  async resolve(reference: string, staffId: ObjectId, payload: ResolveWithdrawalDto): Promise<ServiceResponse<any>> {
    const found = await this.withdrawal.findOne({ reference });
    if (!found) throw new NotFoundException('Withdrawal not found.');
    if (found.status !== WithdrawalStatus.NEEDS_REVIEW) {
      throw new ConflictException(`This withdrawal is not in review, it is ${found.status}.`);
    }

    const paid = payload.outcome === ReviewOutcome.PAID;
    await this.checkOutcome(found, paid);

    const now = new Date();
    const item = await this.withdrawal.withdrawalModel
      .findOneAndUpdate(
        {
          _id: found._id,
          status: WithdrawalStatus.NEEDS_REVIEW,
          // paid may have been half done already, so it can't be switched to failed
          ...(paid ? {} : { reviewOutcome: { $ne: ReviewOutcome.PAID } }),
          $or: [{ claimedUntil: { $exists: false } }, { claimedUntil: { $lt: now } }],
        },
        {
          $set: {
            claimedUntil: new Date(now.getTime() + CLAIM_SECONDS * 1000),
            reviewOutcome: payload.outcome,
            reviewNote: payload.note,
            reviewedBy: staffId,
            reviewedAt: now,
          },
        },
        { returnDocument: 'after' },
      )
      .exec();
    if (!item) {
      throw new ConflictException('This withdrawal is being resolved, or was already marked as paid. Please refresh.');
    }

    try {
      if (paid) await this.resolvePaid(item);
      else await this.resolveFailed(item);
    } catch (error: any) {
      const message = String(error?.message ?? error).slice(0, 300);
      await this.withdrawal.updateOne({ _id: item._id }, { $set: { lastError: message }, $unset: { claimedUntil: 1 } });
      this.logger.error(`Could not resolve withdrawal ${reference} as ${payload.outcome}: ${message}`);
      throw new BadRequestException(`Not resolved yet, please try again. ${message}`);
    }

    this.logger.log(`Withdrawal ${reference} resolved as ${payload.outcome} by ${String(staffId)}`);

    const resolved = await this.withdrawal.findOne({ reference });
    return {
      data: this.staffView(resolved ?? item),
      message: paid ? 'Withdrawal marked as paid.' : "Money returned to the merchant's wallet.",
    };
  }

  /**
   * Paga's payout callback.
   */
  async handleWebhook(headers: Record<string, any>, body: any): Promise<void> {
    const event = this.provider.use().parsePayoutWebhook(headers, body);
    if (!event) {
      this.logger.warn('Rejected a payout webhook with a bad signature');
      throw new UnauthorizedException('Invalid signature.');
    }

    const item = await this.withdrawal.findOne({ reference: event.referenceNumber });
    if (!item) {
      this.logger.warn(`Payout webhook for unknown withdrawal ${event.referenceNumber}`);
      return;
    }

    await this.settle(item, event);
  }

  /**
   * Cron: withdrawals that haven't reached paga yet (new, or a step failed).
   */
  async retryPending(): Promise<void> {
    const due = await this.withdrawal.withdrawalModel
      .find({ status: WithdrawalStatus.PENDING, nextAttemptAt: { $lte: new Date() } }, { _id: 1 })
      .sort({ nextAttemptAt: 1 })
      .limit(BATCH)
      .lean()
      .exec();

    for (const { _id } of due) await this.process(_id);
  }

  /**
   * Cron (every 5 mins): ask paga about payouts still at the bank, in case we missed the webhook.
   */
  async checkProcessing(): Promise<void> {
    const now = Date.now();
    const due = await this.withdrawal.withdrawalModel
      .find({
        status: WithdrawalStatus.PROCESSING,
        $or: [
          { statusCheckedAt: { $exists: false } },
          { statusCheckedAt: { $lt: new Date(now - STATUS_CHECK_EVERY_MS) } },
        ],
      })
      .sort({ statusCheckedAt: 1 })
      .limit(BATCH)
      .exec();

    for (const item of due) {
      try {
        await this.withdrawal.updateOne({ _id: item._id }, { $set: { statusCheckedAt: new Date() } });
        const result = await this.provider.use(item.provider).getPayoutStatus(item.reference);

        if (result.status === PayoutStatus.COMPLETED || result.status === PayoutStatus.FAILED) {
          await this.settle(item, result);
        } else if (item.sentAt && item.sentAt.getTime() + STATUS_GIVE_UP_MS < now) {
          await this.needsReview(item, `no final status from the bank after 48 hours (${result.status})`);
        }
      } catch (error: any) {
        this.logger.warn(`Payout status check failed for ${item.reference}: ${error?.message}`);
      }
    }
  }

  /**
   * Moves one withdrawal forward. Safe to run again, done steps are skipped.
   */
  async process(withdrawalId: ObjectId): Promise<void> {
    const now = new Date();
    const item = await this.withdrawal.withdrawalModel
      .findOneAndUpdate(
        {
          _id: withdrawalId,
          status: WithdrawalStatus.PENDING,
          $or: [{ claimedUntil: { $exists: false } }, { claimedUntil: { $lt: now } }],
        },
        { $set: { claimedUntil: new Date(now.getTime() + CLAIM_SECONDS * 1000) }, $inc: { attempts: 1 } },
        { returnDocument: 'after' },
      )
      .exec();
    if (!item) return;

    try {
      const wallet = await this.wallet.findById(item.walletId);
      if (!wallet?.accountReference) throw new Error('wallet not found');

      await this.hold(item, wallet);

      // a reversal started earlier (e.g. the refund failed), finish it. never send again
      if (item.reverseRequestedAt) {
        await this.reverse(item, item.failureReason ?? 'Withdrawal failed');
        return;
      }

      if (!item.chargedAt) {
        const charged = await this.charge(item, wallet.accountReference);
        if (!charged.ok) {
          await this.reverse(item, charged.failureReason ?? 'The wallet provider refused the withdrawal');
          return;
        }
      }
      // outside the if, in case we stopped right after the charge last time
      await this.unlock(item);

      if (!item.sentAt) {
        const provider = this.provider.use(item.provider);
        const isRetry = Boolean(item.sendStartedAt);
        if (!isRetry) {
          item.sendStartedAt = new Date();
          await this.withdrawal.updateOne({ _id: item._id }, { $set: { sendStartedAt: item.sendStartedAt } });
        }

        // sent before: only send again if paga has no record of it
        let result: IPayoutResult = isRetry
          ? await provider.getPayoutStatus(item.reference)
          : { status: PayoutStatus.NOT_FOUND };

        if (result.status === PayoutStatus.NOT_FOUND) {
          result = await provider.payout({
            referenceNumber: item.reference,
            amount: item.amount,
            bankId: item.bankId,
            accountNumber: item.accountNumber,
            recipientName: item.accountName,
            narration: 'OnCRE wallet withdrawal',
            callbackUrl: `${config.app.baseUrl}/api/v1/webhooks/paga/payout`,
          });

          // a resend can be refused even if the first one went through, so don't refund on that alone
          if (isRetry && result.status === PayoutStatus.FAILED) {
            throw new Error(`resend refused, not refunding yet: ${result.failureReason ?? ''}`);
          }
          if (result.status === PayoutStatus.UNKNOWN) result = await provider.getPayoutStatus(item.reference);
        }

        if (result.status === PayoutStatus.FAILED) {
          await this.reverse(item, result.failureReason ?? 'The bank refused the transfer');
          return;
        }
        if (result.status === PayoutStatus.COMPLETED) {
          await this.complete(item, result);
          return;
        }
        if (result.status !== PayoutStatus.PENDING) {
          // still unknown or not found, try again later with the same reference
          throw new Error(`payout status ${result.status}: ${result.failureReason ?? ''}`);
        }

        item.sentAt = new Date();
        await this.withdrawal.updateOne(
          { _id: item._id, status: WithdrawalStatus.PENDING },
          {
            $set: {
              sentAt: item.sentAt,
              status: WithdrawalStatus.PROCESSING,
              statusCheckedAt: item.sentAt,
              ...(result.providerReference ? { providerReference: result.providerReference } : {}),
            },
            $unset: { claimedUntil: 1, nextAttemptAt: 1, lastError: 1 },
          },
        );
      }
    } catch (error: any) {
      const message = String(error?.message ?? error).slice(0, 300);

      if (item.attempts >= MAX_ATTEMPTS) {
        await this.needsReview(item, message);
        return;
      }

      await this.withdrawal.updateOne(
        { _id: item._id },
        { $set: { lastError: message, nextAttemptAt: backoffDate(item.attempts) }, $unset: { claimedUntil: 1 } },
      );
      this.logger.warn(`Withdrawal ${item.reference} step failed (try ${item.attempts}): ${message}`);
    }
  }

  /**
   * PRIVATE METHODS
   */

  // stop staff from picking an outcome we can already see is wrong
  private async checkOutcome(item: WithdrawalDocument, paid: boolean): Promise<void> {
    if (paid && !item.sendStartedAt) {
      throw new ConflictException('This withdrawal was never sent to the bank, so it cannot be marked as paid.');
    }

    const returned = await this.ledger.isPosted(`${item.reference}-REVERSE`);
    if (paid && returned && !item.paidAfterReversal) {
      throw new ConflictException("The money is already back in the merchant's wallet. Mark it as failed to close it.");
    }
    if (!paid && (await this.ledger.isPosted(`${item.reference}-PAID`))) {
      throw new ConflictException('This withdrawal is already recorded as paid.');
    }
    if (!item.sendStartedAt || (returned && !item.paidAfterReversal)) return;

    let status: PayoutStatus;
    try {
      ({ status } = await this.provider.use(item.provider).getPayoutStatus(item.reference));
    } catch (error: any) {
      // paga only keeps 48 hours here, staff already checked so go with what they say
      this.logger.warn(`Payout status check failed for ${item.reference}: ${error?.message}`);
      return;
    }

    if (!paid && status === PayoutStatus.COMPLETED) {
      throw new ConflictException('Paga says this withdrawal was paid, so it cannot be marked as failed.');
    }
    if (paid && status === PayoutStatus.FAILED) {
      throw new ConflictException('Paga says this withdrawal failed, so it cannot be marked as paid.');
    }
  }

  private async resolvePaid(item: WithdrawalDocument): Promise<void> {
    if (item.paidAfterReversal) {
      await this.takeBackRefund(item);
      return;
    }

    // we had started refunding the paga account. finish that, then take it back,
    // because we can't tell if a refund that timed out went through
    if (item.reverseRequestedAt) {
      const wallet = await this.wallet.findById(item.walletId);
      if (!wallet?.accountReference) throw new Error('wallet not found');

      await this.refundProvider(item, wallet.accountReference);
      const charged = await this.provider.use(item.provider).charge({
        referenceNumber: `${item.reference}-RECHARGE`,
        accountReference: wallet.accountReference,
        amount: item.total,
        narration: 'Withdrawal refund taken back',
      });
      if (!charged.ok) throw new Error(`could not take the refund back: ${charged.failureReason}`);
    }

    await this.complete(item, { status: PayoutStatus.COMPLETED, providerReference: item.providerReference });
  }

  // the merchant got the money back and the bank paid as well. take the refund back out of the wallet,
  // then close it as paid. if they've already spent it, staff have to recover it from them directly
  private async takeBackRefund(item: WithdrawalDocument): Promise<void> {
    const wallet = await this.wallet.findById(item.walletId);
    if (!wallet?.accountReference) throw new Error('wallet not found');

    const payouts = await this.ledger.systemWalletId(SystemWalletCode.PAYOUTS);
    const meta = { merchantId: item.merchantId, withdrawalId: item._id };
    const to = `${item.bankName} ${maskAccount(item.accountNumber)}`;

    try {
      await this.ledger.post({
        journalId: `${item.reference}-RECOVER`,
        type: EntryType.WITHDRAWAL,
        narration: `Withdrawal to ${to} went through, refund taken back`,
        lines: [
          { walletId: wallet._id, direction: EntryDirection.DEBIT, amount: item.total, ...meta },
          { walletId: payouts, direction: EntryDirection.CREDIT, amount: item.total, ...meta },
        ],
      });
    } catch (error) {
      if (!(error instanceof InsufficientFundsException)) throw error;
      throw new Error(
        `the merchant no longer has ${formatNaira(item.total)} in the wallet, recover it from them directly`,
      );
    }

    const charged = await this.provider.use(item.provider).charge({
      referenceNumber: `${item.reference}-RECOVER`,
      accountReference: wallet.accountReference,
      amount: item.total,
      narration: 'Withdrawal refund taken back',
    });
    if (charged.uncertain || !charged.ok) throw new Error(`could not take the refund back: ${charged.failureReason}`);

    await this.complete(item, { status: PayoutStatus.COMPLETED, providerReference: item.providerReference });

    // the "failed" message already went out, so this one is sent directly
    await this.notification.notify({
      userId: item.userId,
      type: NotificationType.WITHDRAWAL_COMPLETED,
      title: 'Withdrawal went through',
      body: `Your withdrawal of ${formatNaira(item.amount)} to ${to} reached your bank after all, so the refund of ${formatNaira(item.total)} was taken back from your wallet.`,
      data: { reference: item.reference },
      push: true,
    });
  }

  private async resolveFailed(item: WithdrawalDocument): Promise<void> {
    const wallet = await this.wallet.findById(item.walletId);
    if (!wallet?.accountReference) throw new Error('wallet not found');

    // the hold can be in the ledger without heldAt if we stopped in between
    if (item.heldAt || (await this.ledger.isPosted(`${item.reference}-HOLD`))) {
      await this.hold(item, wallet);

      // never got a clear answer on the charge. same reference, so paga tells us if it went through
      if (!item.chargedAt && !item.reverseRequestedAt) {
        const charged = await this.charge(item, wallet.accountReference);
        if (charged.ok) await this.unlock(item);
      }
    }

    await this.reverse(item, item.failureReason ?? 'The transfer did not go through');
  }

  // saves chargedAt when it goes through. throws if we can't tell
  private async charge(item: WithdrawalDocument, accountReference: string): Promise<IMoneyResult> {
    const charged = await this.provider.use(item.provider).charge({
      referenceNumber: `${item.reference}-CHARGE`,
      accountReference,
      amount: item.total,
      narration: `Withdrawal to ${item.bankName} ${maskAccount(item.accountNumber)}`,
    });
    if (charged.uncertain) throw new Error(`charge not confirmed: ${charged.failureReason}`);

    if (charged.ok) {
      item.chargedAt = new Date();
      await this.withdrawal.updateOne({ _id: item._id }, { $set: { chargedAt: item.chargedAt } });
    }

    return charged;
  }

  // oncre balance back to the merchant's paga account
  private async refundProvider(item: WithdrawalDocument, accountReference: string): Promise<void> {
    if (!item.chargedAt || item.refundedAt) return;

    const refunded = await this.provider.use(item.provider).topUp({
      referenceNumber: `${item.reference}-REFUND`,
      accountReference,
      amount: item.total,
      narration: 'Withdrawal reversed',
    });
    if (!refunded.ok) throw new Error(`refund refused: ${refunded.failureReason}`);

    item.refundedAt = new Date();
    await this.withdrawal.updateOne({ _id: item._id }, { $set: { refundedAt: item.refundedAt } });
  }

  // final result from the webhook or the status check
  private async settle(item: WithdrawalDocument, result: IPayoutResult): Promise<void> {
    // money is back with the merchant and the bank paid too. needs staff to take the refund back
    if (result.status === PayoutStatus.COMPLETED && item.status === WithdrawalStatus.REVERSED) {
      const flagged = await this.withdrawal.updateOne(
        { _id: item._id, status: WithdrawalStatus.REVERSED },
        {
          $set: {
            status: WithdrawalStatus.NEEDS_REVIEW,
            paidAfterReversal: true,
            lastError: 'bank paid it after the money went back to the merchant',
          },
        },
      );
      if (flagged) this.logger.error(`Withdrawal ${item.reference} was paid after we reversed it. Check with Paga.`);
      return;
    }
    // staff already decided, a late callback must not move the money the other way
    if (item.reviewOutcome) {
      this.logger.error(`Payout result ${result.status} for ${item.reference}, staff marked it ${item.reviewOutcome}`);
      return;
    }
    if (result.status === PayoutStatus.COMPLETED && item.reverseRequestedAt) {
      await this.needsReview(item, 'bank says paid but we already started refunding');
      return;
    }
    if (FINAL.includes(item.status)) return;

    if (result.status === PayoutStatus.COMPLETED) await this.complete(item, result);
    else if (result.status === PayoutStatus.FAILED) {
      await this.reverse(item, result.failureReason ?? 'The bank refused the transfer');
    }
  }

  // ledger: merchant -> payouts wallet, then lock the same amount so reconciliation still matches paga
  private async hold(item: WithdrawalDocument, wallet: WalletDocument): Promise<void> {
    if (!item.heldAt) {
      const payouts = await this.ledger.systemWalletId(SystemWalletCode.PAYOUTS);
      const to = `${item.bankName} ${maskAccount(item.accountNumber)}`;
      const meta = { merchantId: wallet.merchantId, withdrawalId: item._id, counterpartyName: item.accountName };

      await this.ledger.post({
        journalId: `${item.reference}-HOLD`,
        type: EntryType.WITHDRAWAL,
        narration: `Withdrawal to ${to}`,
        lines: [
          { walletId: wallet._id, direction: EntryDirection.DEBIT, amount: item.amount, ...meta },
          ...(item.fee > 0
            ? [
                {
                  walletId: wallet._id,
                  direction: EntryDirection.DEBIT,
                  amount: item.fee,
                  type: EntryType.BANK_FEE,
                  narration: `Bank charge, withdrawal to ${to}`,
                  ...meta,
                },
              ]
            : []),
          { walletId: payouts, direction: EntryDirection.CREDIT, amount: item.total, ...meta },
        ],
      });

      item.heldAt = new Date();
      await this.withdrawal.updateOne({ _id: item._id }, { $set: { heldAt: item.heldAt } });
    }

    if (!item.lockedAt) {
      const marked = await this.withdrawal.updateOne(
        { _id: item._id, lockedAt: { $exists: false } },
        { $set: { lockedAt: new Date() } },
      );
      item.lockedAt = new Date();
      if (marked) await this.wallet.updateOne({ _id: item.walletId }, { $inc: { lockedBalance: item.total } });
    }
  }

  // the money has left the merchant's paga account, so it's no longer locked there
  private async unlock(item: WithdrawalDocument): Promise<void> {
    if (!item.lockedAt || item.unlockedAt) return;

    const marked = await this.withdrawal.updateOne(
      { _id: item._id, unlockedAt: { $exists: false } },
      { $set: { unlockedAt: new Date() } },
    );
    item.unlockedAt = new Date();
    if (marked) {
      await this.wallet.updateOne(
        { _id: item.walletId },
        { $inc: { lockedBalance: -item.total }, $set: { reconcileDue: true } },
      );
    }
  }

  private async complete(item: WithdrawalDocument, result: IPayoutResult): Promise<void> {
    const payouts = await this.ledger.systemWalletId(SystemWalletCode.PAYOUTS);
    const external = await this.ledger.systemWalletId(SystemWalletCode.EXTERNAL);
    const meta = { merchantId: item.merchantId, withdrawalId: item._id, providerReference: result.providerReference };

    await this.ledger.post({
      journalId: `${item.reference}-PAID`,
      type: EntryType.WITHDRAWAL,
      narration: `Sent to ${item.bankName} ${maskAccount(item.accountNumber)}`,
      lines: [
        { walletId: payouts, direction: EntryDirection.DEBIT, amount: item.total, ...meta },
        { walletId: external, direction: EntryDirection.CREDIT, amount: item.total, ...meta },
      ],
    });

    const done = await this.withdrawal.updateOne(
      { _id: item._id, status: { $nin: FINAL } },
      {
        $set: {
          status: WithdrawalStatus.COMPLETED,
          completedAt: new Date(),
          ...(result.providerReference ? { providerReference: result.providerReference } : {}),
          ...(result.fee !== undefined ? { providerFee: result.fee } : {}),
        },
        $unset: { inProgress: 1, claimedUntil: 1, nextAttemptAt: 1, lastError: 1 },
      },
    );

    if (done) {
      await this.smsAlerts.release(`${item.reference}-DEBIT`);
      await this.notify(
        item,
        NotificationType.WITHDRAWAL_COMPLETED,
        'Withdrawal sent',
        `${formatNaira(item.amount)} was sent to ${item.bankName} ${maskAccount(item.accountNumber)}.`,
      );
    }
  }

  // money goes back: refund paga if we already charged, then undo the hold in the ledger
  private async reverse(item: WithdrawalDocument, reason: string): Promise<void> {
    if (!item.reverseRequestedAt) {
      item.reverseRequestedAt = new Date();
      await this.withdrawal.updateOne(
        { _id: item._id },
        { $set: { reverseRequestedAt: item.reverseRequestedAt, failureReason: reason.slice(0, 300) } },
      );
    }

    const wallet = await this.wallet.findById(item.walletId);
    if (!wallet?.accountReference) throw new Error('wallet not found');

    // can't give it back in the ledger until paga has it back, throws and we retry later
    await this.refundProvider(item, wallet.accountReference);

    if (item.heldAt) {
      const payouts = await this.ledger.systemWalletId(SystemWalletCode.PAYOUTS);
      const meta = { merchantId: item.merchantId, withdrawalId: item._id };

      await this.ledger.post({
        journalId: `${item.reference}-REVERSE`,
        type: EntryType.WITHDRAWAL_REVERSAL,
        narration: `Withdrawal to ${item.bankName} ${maskAccount(item.accountNumber)} reversed`,
        lines: [
          { walletId: payouts, direction: EntryDirection.DEBIT, amount: item.total, ...meta },
          { walletId: wallet._id, direction: EntryDirection.CREDIT, amount: item.total, ...meta },
        ],
      });
    }

    // never charged at paga, so it's still locked
    await this.unlock(item);

    const done = await this.withdrawal.updateOne(
      { _id: item._id, status: { $nin: FINAL } },
      {
        $set: { status: WithdrawalStatus.REVERSED, reversedAt: new Date(), failureReason: reason.slice(0, 300) },
        $unset: { inProgress: 1, claimedUntil: 1, nextAttemptAt: 1 },
      },
    );

    if (done) {
      this.logger.warn(`Withdrawal ${item.reference} reversed: ${reason}`);

      // no debit alert, its fee goes back. the money coming back gets its own credit alert
      await this.smsAlerts.cancel(`${item.reference}-DEBIT`);
      if (item.heldAt) {
        await this.smsAlerts.queue({
          key: `${item.reference}-REVERSAL`,
          wallet,
          kind: SmsAlertKind.CREDIT,
          amount: item.total,
          label: 'Withdrawal reversed',
        });
      }

      await this.notify(
        item,
        NotificationType.WITHDRAWAL_FAILED,
        'Withdrawal failed',
        `Your withdrawal of ${formatNaira(item.amount)} to ${item.bankName} ${maskAccount(item.accountNumber)} didn't go through. The money is back in your wallet.`,
      );
    }
  }

  // we don't know if the bank got it, so we keep the money held until staff check paga
  private async needsReview(item: WithdrawalDocument, reason: string): Promise<void> {
    await this.withdrawal.updateOne(
      { _id: item._id, status: { $nin: FINAL } },
      { $set: { status: WithdrawalStatus.NEEDS_REVIEW, lastError: reason.slice(0, 300) }, $unset: { claimedUntil: 1 } },
    );
    this.logger.error(`Withdrawal ${item.reference} needs review: ${reason}. Money is still held, check Paga.`);
  }

  private async notify(item: WithdrawalDocument, type: NotificationType, title: string, body: string): Promise<void> {
    if (item.notifiedAt) return;

    await this.notification.notify({
      userId: item.userId,
      type,
      title,
      body,
      data: { reference: item.reference },
      push: true,
    });
    await this.withdrawal.updateOne({ _id: item._id }, { $set: { notifiedAt: new Date() } });
  }

  private async activeWallet(userId: ObjectId): Promise<WalletDocument> {
    const wallet = await this.wallet.findOne({ kind: WalletKind.MERCHANT, userId, status: WalletStatus.ACTIVE });
    if (!wallet?.accountReference) throw new NotFoundException('Wallet not found.');

    if (wallet.withdrawalsPaused) {
      throw new CodedException({
        message: 'Withdrawals are paused on your wallet while we check your balance. Please contact OnCRE support.',
        code: 'WITHDRAWALS_PAUSED',
      });
    }

    return wallet;
  }

  private validAmount(naira: number): number {
    const amount = toKobo(naira);
    if (amount < MIN_PAYMENT_KOBO)
      throw new BadRequestException(`The minimum withdrawal is ${formatNaira(MIN_PAYMENT_KOBO)}.`);

    return amount;
  }

  // the account has to be in their own name (their NIN name)
  private async checkAccount(
    userDoc: User,
    wallet: WalletDocument,
    payload: WithdrawalCheckDto,
    amount: number,
  ): Promise<{ bank: IBank; accountName: string; fee: number }> {
    const bank = (await this.bankList()).find((item) => item.id === payload.bankId);
    if (!bank) throw new BadRequestException('Unknown bank. Please pick one from the list.');

    const { accountName, fee } = await this.provider
      .use(wallet.provider)
      .checkBankAccount(bank.id, payload.accountNumber, amount);

    const nin = await this.kyc.findOne({ userId: userDoc._id, type: KycType.NIN, status: KycStatus.VERIFIED });
    if (!payerNameMatches(accountName, nin?.verifiedName)) {
      throw new CodedException({
        message: `This account is in the name ${accountName}. You can only withdraw to an account in your own name.`,
        code: 'ACCOUNT_NAME_MISMATCH',
      });
    }

    return { bank, accountName, fee };
  }

  private async bankList(): Promise<IBank[]> {
    if (this.banks && Date.now() - this.banks.at < BANKS_CACHE_MS) return this.banks.list;

    const list = (await this.provider.use().listBanks()).sort((a, b) => a.name.localeCompare(b.name));
    this.banks = { list, at: Date.now() };

    return list;
  }

  private view(item: WithdrawalDocument) {
    return {
      reference: item.reference,
      status: item.status,
      amount: toNaira(item.amount),
      fee: toNaira(item.fee),
      total: toNaira(item.total),
      bankName: item.bankName,
      accountNumber: maskAccount(item.accountNumber),
      accountName: item.accountName,
      failureReason: item.status === WithdrawalStatus.REVERSED ? item.failureReason : undefined,
      createdAt: item.createdAt,
      completedAt: item.completedAt,
    };
  }

  // full account number and the internal bits, staff need them to check with paga
  private staffView(item: WithdrawalDocument) {
    return {
      ...this.view(item),
      accountNumber: item.accountNumber,
      merchantId: item.merchantId,
      walletId: item.walletId,
      providerReference: item.providerReference,
      sentToBank: Boolean(item.sendStartedAt),
      failureReason: item.failureReason,
      lastError: item.lastError,
      reversedAt: item.reversedAt,
      reviewOutcome: item.reviewOutcome,
      paidAfterReversal: item.paidAfterReversal,
      reviewNote: item.reviewNote,
      reviewedBy: item.reviewedBy,
      reviewedAt: item.reviewedAt,
    };
  }
}
