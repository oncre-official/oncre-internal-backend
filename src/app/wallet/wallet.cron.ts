import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';

import { LedgerService } from './ledger.service';
import { PaymentService } from './payment.service';
import { ReconciliationService } from './reconciliation.service';
import { SmsAlertService } from './sms-alert.service';
import { ReconciliationRun } from './types/wallet.interface';
import { WalletService } from './wallet.service';
import { WithdrawalService } from './withdrawal.service';

const TIMEZONE = 'Africa/Lagos';

/**
 * Wallet crons. Safe to run on more than one server since each record is claimed before it's processed.
 * The running set just stops a job overlapping itself on the same server.
 */
@Injectable()
export class WalletCron {
  private readonly logger = new Logger(WalletCron.name);
  private readonly running = new Set<string>();

  constructor(
    private readonly walletService: WalletService,
    private readonly paymentService: PaymentService,
    private readonly reconciliation: ReconciliationService,
    private readonly withdrawalService: WithdrawalService,
    private readonly ledger: LedgerService,
    private readonly smsAlerts: SmsAlertService,
  ) {}

  // wallets still pending and payments that failed halfway
  @Cron(CronExpression.EVERY_MINUTE)
  async everyMinute(): Promise<void> {
    // first, so balances are whole before anything else reads them
    await this.once('ledger-recovery', () => this.ledger.recoverPending());
    await this.once('wallet-creation', () => this.walletService.processPendingCreations());
    await this.once('incoming-retry', () => this.paymentService.retryIncoming());
    await this.once('withdrawal-retry', () => this.withdrawalService.retryPending());
    await this.once('sms-alerts', () => this.smsAlerts.processDue());
  }

  // in case we missed a webhook
  @Cron(CronExpression.EVERY_5_MINUTES)
  async everyFiveMinutes(): Promise<void> {
    await this.once('payment-status', () => this.paymentService.checkPendingRequests());
    await this.once('withdrawal-status', () => this.withdrawalService.checkProcessing());
  }

  @Cron('0 1 * * *', { timeZone: TIMEZONE })
  async nightlyReconciliation(): Promise<void> {
    await this.once('reconcile-nightly', () => this.reconciliation.run(ReconciliationRun.NIGHTLY));
  }

  @Cron('0 2 * * 0', { timeZone: TIMEZONE })
  async weeklyReconciliation(): Promise<void> {
    await this.once('reconcile-weekly', () => this.reconciliation.run(ReconciliationRun.WEEKLY));
  }

  private async once(name: string, job: () => Promise<void>): Promise<void> {
    if (this.running.has(name)) return;

    this.running.add(name);
    try {
      await job();
    } catch (error: any) {
      this.logger.error(`Job ${name} failed: ${error?.message}`);
    } finally {
      this.running.delete(name);
    }
  }
}
