import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { ObjectId } from 'mongodb';

import { UserRepository } from '@on/app/user/repository/user.repository';
import { SmsService } from '@on/services/sms/service';
import { WalletProviderService } from '@on/services/wallet/service';
import { ServiceResponse } from '@on/utils/types';

import { backoffDate, toNaira } from './helpers';
import { smsAlertFee, smsAlertMessage, smsLabel } from './helpers/sms-alert';
import { InsufficientFundsException, LedgerService } from './ledger.service';
import { SmsAlertDocument } from './model/sms-alert.model';
import { WalletDocument } from './model/wallet.model';
import { SmsAlertRepository } from './repository/sms-alert.repository';
import { WalletRepository } from './repository/wallet.repository';
import {
  EntryDirection,
  EntryType,
  SmsAlertKind,
  SmsAlertStatus,
  SmsFeeStatus,
  SystemWalletCode,
  WalletKind,
} from './types/wallet.interface';

const DUPLICATE_KEY = 11000;
const CLAIM_SECONDS = 120;
const BATCH = 100;
// after this many tries we give up on the SMS and give the fee back
const MAX_ATTEMPTS = 5;

export interface IQueueSmsAlert {
  // one alert per event, so a retried event doesn't send (or charge) twice
  key: string;
  wallet: WalletDocument;
  kind: SmsAlertKind;
  amount: number;
  label: string;
  // the event isn't final yet (withdrawal at the bank). we take the fee now and send on release()
  waiting?: boolean;
}

export interface ISmsAlertSettings {
  smsAlerts: boolean;
  // naira per alert
  fee: number;
  // false until the merchant has a wallet
  available: boolean;
}

/**
 * Paid SMS alerts for money in and out of a merchant wallet. Off until the merchant turns them on.
 *
 * Each alert costs SMS_ALERT_FEE. The fee goes through the ledger like any other money:
 * merchant -> oncre_fees first (locked until paga moves it), then paga charges the merchant's account.
 * If paga takes its own charge for that, it's recorded as a bank charge so we still match paga.
 * No balance for the fee: the alert still goes out, we just don't charge. SMS never sent: fee given back.
 * Nothing here ever throws into the payment or withdrawal that queued it.
 */
@Injectable()
export class SmsAlertService {
  private readonly logger = new Logger(SmsAlertService.name);

  constructor(
    private readonly alerts: SmsAlertRepository,
    private readonly wallet: WalletRepository,
    private readonly user: UserRepository,
    private readonly ledger: LedgerService,
    private readonly provider: WalletProviderService,
    private readonly sms: SmsService,
  ) {}

  async getSettings(userId: ObjectId): Promise<ServiceResponse<ISmsAlertSettings>> {
    const wallet = await this.merchantWallet(userId);

    return {
      data: { smsAlerts: Boolean(wallet?.smsAlerts), fee: toNaira(smsAlertFee()), available: Boolean(wallet) },
      message: 'Notification settings.',
    };
  }

  async updateSettings(userId: ObjectId, smsAlerts: boolean): Promise<ServiceResponse<ISmsAlertSettings>> {
    const wallet = await this.merchantWallet(userId);
    if (!wallet) throw new ForbiddenException('SMS alerts are available once you have a wallet.');

    await this.wallet.updateOne({ _id: wallet._id }, { $set: { smsAlerts } });

    return {
      data: { smsAlerts, fee: toNaira(smsAlertFee()), available: true },
      message: smsAlerts ? 'SMS alerts turned on.' : 'SMS alerts turned off.',
    };
  }

  // what a withdrawal needs on top for its debit alert, 0 when alerts are off
  feeFor(wallet: WalletDocument): number {
    return wallet.smsAlerts ? smsAlertFee() : 0;
  }

  async queue(input: IQueueSmsAlert): Promise<void> {
    const { wallet } = input;
    if (!wallet.smsAlerts || !wallet.userId) return;

    try {
      const fee = smsAlertFee();
      const label = smsLabel(input.label);
      let message: string | undefined;

      if (!input.waiting) {
        const fresh = await this.wallet.findById(wallet._id);
        message = smsAlertMessage(
          input.kind,
          input.amount,
          label,
          fresh?.availableBalance ?? wallet.availableBalance,
          new Date(),
        );
      }

      let alert: SmsAlertDocument;
      try {
        alert = await this.alerts.create({
          key: input.key,
          walletId: wallet._id,
          ...(wallet.merchantId ? { merchantId: wallet.merchantId } : {}),
          userId: wallet.userId,
          kind: input.kind,
          amount: input.amount,
          label,
          ...(message ? { message } : {}),
          status: input.waiting ? SmsAlertStatus.WAITING : SmsAlertStatus.PENDING,
          fee,
          feeStatus: fee > 0 ? SmsFeeStatus.PENDING : SmsFeeStatus.FREE,
          attempts: 0,
          nextAttemptAt: new Date(),
        });
      } catch (error: any) {
        // already queued by an earlier try of the same event
        if (error?.code === DUPLICATE_KEY) return;
        throw error;
      }

      // waiting: take the fee while the money is still there, so a withdrawal can't spend it
      if (input.waiting) await this.process(alert._id);
      else void this.process(alert._id);
    } catch (error: any) {
      this.logger.error(`Could not queue SMS alert ${input.key}: ${error?.message}`);
    }
  }

  // the event went through (withdrawal paid), send the alert with the balance as it is now
  async release(key: string): Promise<void> {
    try {
      const alert = await this.alerts.findOne({ key, status: SmsAlertStatus.WAITING });
      if (!alert) return;

      const wallet = await this.wallet.findById(alert.walletId);
      const message = smsAlertMessage(alert.kind, alert.amount, alert.label, wallet?.availableBalance ?? 0, new Date());
      const ready = await this.alerts.updateOne(
        { _id: alert._id, status: SmsAlertStatus.WAITING },
        { $set: { status: SmsAlertStatus.PENDING, message, nextAttemptAt: new Date() } },
      );

      if (ready) void this.process(alert._id);
    } catch (error: any) {
      this.logger.error(`Could not release SMS alert ${key}: ${error?.message}`);
    }
  }

  // the event didn't happen (withdrawal reversed), nothing is sent and the fee goes back
  async cancel(key: string): Promise<void> {
    try {
      const alert = await this.alerts.updateOne(
        { key, status: { $in: [SmsAlertStatus.WAITING, SmsAlertStatus.PENDING] } },
        { $set: { status: SmsAlertStatus.CANCELLED, refundDue: true, nextAttemptAt: new Date() } },
      );

      if (alert) void this.process(alert._id);
    } catch (error: any) {
      this.logger.error(`Could not cancel SMS alert ${key}: ${error?.message}`);
    }
  }

  /**
   * Cron (every minute): alerts to send and fees to give back.
   */
  async processDue(): Promise<void> {
    const now = new Date();
    const due = await this.alerts.smsAlertModel
      .find(
        {
          nextAttemptAt: { $lte: now },
          $or: [{ status: SmsAlertStatus.PENDING }, { refundDue: true }],
        },
        { _id: 1 },
      )
      .sort({ nextAttemptAt: 1 })
      .limit(BATCH)
      .lean()
      .exec();

    for (const { _id } of due) await this.process(_id);
  }

  /**
   * One alert: take the fee, then send. Or give the fee back. Each step is saved so a retry skips it.
   */
  async process(alertId: ObjectId): Promise<void> {
    let alert: SmsAlertDocument | null = null;

    try {
      const now = new Date();
      alert = await this.alerts.smsAlertModel
        .findOneAndUpdate(
          {
            _id: alertId,
            $and: [
              {
                $or: [{ status: { $in: [SmsAlertStatus.PENDING, SmsAlertStatus.WAITING] } }, { refundDue: true }],
              },
              { $or: [{ claimedUntil: { $exists: false } }, { claimedUntil: { $lt: now } }] },
            ],
          },
          { $set: { claimedUntil: new Date(now.getTime() + CLAIM_SECONDS * 1000) } },
          { returnDocument: 'after' },
        )
        .exec();
      if (!alert) return;

      const wallet = await this.wallet.findById(alert.walletId);
      if (!wallet?.accountReference) throw new Error('wallet not found');

      if (alert.refundDue) {
        await this.refundFee(alert, wallet);
        await this.alerts.updateOne(
          { _id: alert._id },
          { $unset: { refundDue: 1, claimedUntil: 1, nextAttemptAt: 1, lastError: 1 } },
        );
        return;
      }

      if (alert.feeStatus === SmsFeeStatus.PENDING) await this.chargeFee(alert, wallet);

      if (alert.status === SmsAlertStatus.WAITING) {
        await this.alerts.updateOne({ _id: alert._id }, { $unset: { claimedUntil: 1 } });
        return;
      }

      await this.send(alert);
    } catch (error: any) {
      if (alert) await this.failed(alert, String(error?.message ?? error).slice(0, 300));
      else this.logger.error(`SMS alert ${String(alertId)} failed: ${error?.message}`);
    }
  }

  /**
   * PRIVATE METHODS
   */

  private async failed(alert: SmsAlertDocument, message: string): Promise<void> {
    // the fee is taken again on release, nothing to count yet
    if (alert.status === SmsAlertStatus.WAITING && !alert.refundDue) {
      await this.alerts.updateOne({ _id: alert._id }, { $set: { lastError: message }, $unset: { claimedUntil: 1 } });
      this.logger.warn(`SMS alert ${alert.key}: couldn't take the fee yet: ${message}`);
      return;
    }

    const attempts = (alert.attempts ?? 0) + 1;

    // giving the fee back must finish, keep trying
    if (alert.refundDue) {
      await this.alerts.updateOne(
        { _id: alert._id },
        { $set: { attempts, lastError: message, nextAttemptAt: backoffDate(attempts) }, $unset: { claimedUntil: 1 } },
      );
      this.logger.error(`SMS alert ${alert.key}: fee refund failed (try ${attempts}): ${message}`);
      return;
    }

    const gaveUp = attempts >= MAX_ATTEMPTS;
    await this.alerts.updateOne(
      { _id: alert._id },
      {
        $set: {
          attempts,
          lastError: message,
          nextAttemptAt: gaveUp ? new Date() : backoffDate(attempts),
          ...(gaveUp ? { status: SmsAlertStatus.FAILED, refundDue: true } : {}),
        },
        $unset: { claimedUntil: 1 },
      },
    );

    const log = `SMS alert ${alert.key} failed (try ${attempts}): ${message}`;
    if (gaveUp) this.logger.error(`${log}. Not sending it, the fee goes back.`);
    else this.logger.warn(log);
  }

  private async send(alert: SmsAlertDocument): Promise<void> {
    const user = await this.user.findById(alert.userId);
    if (!user?.phone) throw new Error('merchant has no phone number');

    const result = await this.sms.send(`${user.countryCode}${user.phone}`, alert.message!);

    await this.alerts.updateOne(
      { _id: alert._id },
      {
        $set: {
          status: SmsAlertStatus.SENT,
          sentAt: new Date(),
          attempts: (alert.attempts ?? 0) + 1,
          ...(result.messageId ? { messageId: result.messageId } : {}),
        },
        $unset: { claimedUntil: 1, nextAttemptAt: 1, lastError: 1 },
      },
    );
  }

  // ledger first and locked, so a withdrawal can't spend it before paga moves it
  private async chargeFee(alert: SmsAlertDocument, wallet: WalletDocument): Promise<void> {
    const id = String(alert._id);

    if (!alert.feePostedAt) {
      const fees = await this.ledger.systemWalletId(SystemWalletCode.FEES);
      const meta = { merchantId: alert.merchantId };

      try {
        await this.ledger.post({
          journalId: `SMS-${id}-FEE`,
          type: EntryType.SMS_CHARGE,
          narration: `SMS alert: ${alert.label}`,
          lines: [
            { walletId: wallet._id, direction: EntryDirection.DEBIT, amount: alert.fee, ...meta },
            { walletId: fees, direction: EntryDirection.CREDIT, amount: alert.fee, ...meta },
          ],
        });
      } catch (error) {
        if (!(error instanceof InsufficientFundsException)) throw error;

        await this.setFee(alert, SmsFeeStatus.SKIPPED, 'not enough balance for the SMS fee');
        return;
      }

      await this.mark(alert, { feePostedAt: new Date() });
    }

    await this.lockFee(alert);

    if (!alert.feeChargedAt) {
      if (!alert.feeChargeTriedAt) await this.mark(alert, { feeChargeTriedAt: new Date() });

      const charged = await this.provider.use(wallet.provider).charge({
        referenceNumber: `SMS-${id}-FEE`,
        accountReference: wallet.accountReference!,
        amount: alert.fee,
        narration: 'OnCRE SMS alert',
      });
      if (charged.uncertain) throw new Error(`SMS fee charge not confirmed: ${charged.failureReason}`);

      if (!charged.ok) {
        // paga said no. undo it in the ledger, the alert still goes out
        await this.giveBackInLedger(alert, wallet);
        await this.unlockFee(alert);
        await this.setFee(alert, SmsFeeStatus.SKIPPED, `paga refused the SMS fee: ${charged.failureReason}`);
        return;
      }

      await this.mark(alert, { feeChargedAt: new Date(), ...(charged.fee ? { providerFee: charged.fee } : {}) });
    }

    await this.unlockFee(alert);
    await this.recordProviderFee(alert, wallet);
    await this.setFee(alert, SmsFeeStatus.CHARGED);
  }

  private async refundFee(alert: SmsAlertDocument, wallet: WalletDocument): Promise<void> {
    if ([SmsFeeStatus.FREE, SmsFeeStatus.SKIPPED, SmsFeeStatus.REFUNDED].includes(alert.feeStatus)) return;

    const id = String(alert._id);
    const provider = this.provider.use(wallet.provider);

    // asked paga but never heard back. same reference, so paga tells us if it went through
    if (alert.feeChargeTriedAt && !alert.feeChargedAt) {
      const charged = await provider.charge({
        referenceNumber: `SMS-${id}-FEE`,
        accountReference: wallet.accountReference!,
        amount: alert.fee,
        narration: 'OnCRE SMS alert',
      });
      if (charged.uncertain) throw new Error(`SMS fee charge not confirmed: ${charged.failureReason}`);
      if (charged.ok) {
        await this.mark(alert, { feeChargedAt: new Date(), ...(charged.fee ? { providerFee: charged.fee } : {}) });
      }
    }

    if (alert.feeChargedAt && !alert.refundToppedUpAt) {
      const back = await provider.topUp({
        referenceNumber: `SMS-${id}-REFUND`,
        accountReference: wallet.accountReference!,
        amount: alert.fee,
        narration: 'OnCRE SMS alert fee refunded',
      });
      if (!back.ok) throw new Error(`SMS fee refund refused: ${back.failureReason}`);

      await this.mark(alert, { refundToppedUpAt: new Date() });
    }

    if (alert.feePostedAt) await this.giveBackInLedger(alert, wallet);
    await this.unlockFee(alert);
    // paga's own charge for moving the fee isn't given back, it's gone
    await this.recordProviderFee(alert, wallet);
    await this.setFee(alert, alert.feePostedAt ? SmsFeeStatus.REFUNDED : SmsFeeStatus.SKIPPED);
  }

  private async giveBackInLedger(alert: SmsAlertDocument, wallet: WalletDocument): Promise<void> {
    if (!alert.feePostedAt || alert.refundPostedAt) return;

    const fees = await this.ledger.systemWalletId(SystemWalletCode.FEES);
    const meta = { merchantId: alert.merchantId };

    await this.ledger.post({
      journalId: `SMS-${String(alert._id)}-REFUND`,
      type: EntryType.SMS_CHARGE,
      narration: `SMS alert fee refunded: ${alert.label}`,
      lines: [
        { walletId: fees, direction: EntryDirection.DEBIT, amount: alert.fee, ...meta },
        { walletId: wallet._id, direction: EntryDirection.CREDIT, amount: alert.fee, ...meta },
      ],
    });

    await this.mark(alert, { refundPostedAt: new Date() });
  }

  // paga's charge for moving the fee came out of the merchant's account, so it goes in our ledger too
  private async recordProviderFee(alert: SmsAlertDocument, wallet: WalletDocument): Promise<void> {
    if (!alert.providerFee || alert.providerFeePostedAt) return;

    const external = await this.ledger.systemWalletId(SystemWalletCode.EXTERNAL);
    const meta = { merchantId: alert.merchantId };

    try {
      await this.ledger.post({
        journalId: `SMS-${String(alert._id)}-PAGAFEE`,
        type: EntryType.BANK_FEE,
        narration: 'Paga charge, SMS alert',
        lines: [
          { walletId: wallet._id, direction: EntryDirection.DEBIT, amount: alert.providerFee, ...meta },
          { walletId: external, direction: EntryDirection.CREDIT, amount: alert.providerFee, ...meta },
        ],
      });
    } catch (error) {
      if (!(error instanceof InsufficientFundsException)) throw error;

      // paga already took it, so the nightly check will flag this wallet for staff
      this.logger.error(`SMS alert ${alert.key}: no balance to record paga's charge of ${alert.providerFee} kobo`);
    }

    await this.mark(alert, { providerFeePostedAt: new Date() });
  }

  private async lockFee(alert: SmsAlertDocument): Promise<void> {
    if (alert.feeLockedAt) return;

    const marked = await this.alerts.updateOne(
      { _id: alert._id, feeLockedAt: { $exists: false } },
      { $set: { feeLockedAt: new Date() } },
    );
    alert.feeLockedAt = new Date();
    if (marked) await this.wallet.updateOne({ _id: alert.walletId }, { $inc: { lockedBalance: alert.fee } });
  }

  private async unlockFee(alert: SmsAlertDocument): Promise<void> {
    if (!alert.feeLockedAt || alert.feeUnlockedAt) return;

    const marked = await this.alerts.updateOne(
      { _id: alert._id, feeUnlockedAt: { $exists: false } },
      { $set: { feeUnlockedAt: new Date() } },
    );
    alert.feeUnlockedAt = new Date();
    if (marked) {
      await this.wallet.updateOne(
        { _id: alert.walletId },
        { $inc: { lockedBalance: -alert.fee }, $set: { reconcileDue: true } },
      );
    }
  }

  private async setFee(alert: SmsAlertDocument, feeStatus: SmsFeeStatus, note?: string): Promise<void> {
    alert.feeStatus = feeStatus;
    await this.alerts.updateOne({ _id: alert._id }, { $set: { feeStatus } });
    if (note) this.logger.warn(`SMS alert ${alert.key}: ${note}`);
  }

  private async mark(alert: SmsAlertDocument, fields: Partial<SmsAlertDocument>): Promise<void> {
    Object.assign(alert, fields);
    await this.alerts.updateOne({ _id: alert._id }, { $set: fields });
  }

  private async merchantWallet(userId: ObjectId): Promise<WalletDocument | null> {
    return await this.wallet.findOne({ kind: WalletKind.MERCHANT, userId });
  }
}
