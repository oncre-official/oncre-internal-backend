import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';

import { KycModule } from '@on/services/kyc/module';
import { SmsModule } from '@on/services/sms/module';
import { WalletProviderModule } from '@on/services/wallet/module';

import { CaseModule } from '../case/case.module';
import { CustomerModule } from '../customer/customer.module';
import { LogModule } from '../log/log.module';
import { MerchantModule } from '../merchant/merchant.module';
import { NotificationModule } from '../notification/notification.module';
import { OnboardingModule } from '../onboarding/onboarding.module';
import { RoleModule } from '../role/role.module';
import { UserModule } from '../user/user.module';

import { Tier2Guard } from './guard/tier.guard';
import { LedgerService } from './ledger.service';
import { IncomingPayment, IncomingPaymentSchema } from './model/incoming-payment.model';
import { LedgerJournal, LedgerJournalSchema } from './model/ledger-journal.model';
import { PaymentRequest, PaymentRequestSchema } from './model/payment-request.model';
import { Reconciliation, ReconciliationSchema } from './model/reconciliation.model';
import { SmsAlert, SmsAlertSchema } from './model/sms-alert.model';
import { WalletEntry, WalletEntrySchema } from './model/wallet-entry.model';
import { Wallet, WalletSchema } from './model/wallet.model';
import { Withdrawal, WithdrawalSchema } from './model/withdrawal.model';
import { PaymentService } from './payment.service';
import { ReconciliationService } from './reconciliation.service';
import { IncomingPaymentRepository } from './repository/incoming-payment.repository';
import { LedgerJournalRepository } from './repository/ledger-journal.repository';
import { PaymentRequestRepository } from './repository/payment-request.repository';
import { ReconciliationRepository } from './repository/reconciliation.repository';
import { SmsAlertRepository } from './repository/sms-alert.repository';
import { WalletEntryRepository } from './repository/wallet-entry.repository';
import { WalletRepository } from './repository/wallet.repository';
import { WithdrawalRepository } from './repository/withdrawal.repository';
import { SmsAlertService } from './sms-alert.service';
import { StatementService } from './statement.service';
import { WalletSetupService } from './wallet-setup.service';
import {
  MerchantSettingsController,
  MerchantVerificationController,
  MerchantWalletController,
  StaffWalletController,
  StaffWithdrawalController,
  WalletWebhookController,
} from './wallet.controller';
import { WalletCron } from './wallet.cron';
import { WalletService } from './wallet.service';
import { WithdrawalService } from './withdrawal.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Wallet.name, schema: WalletSchema },
      { name: WalletEntry.name, schema: WalletEntrySchema },
      { name: LedgerJournal.name, schema: LedgerJournalSchema },
      { name: PaymentRequest.name, schema: PaymentRequestSchema },
      { name: IncomingPayment.name, schema: IncomingPaymentSchema },
      { name: Reconciliation.name, schema: ReconciliationSchema },
      { name: Withdrawal.name, schema: WithdrawalSchema },
      { name: SmsAlert.name, schema: SmsAlertSchema },
    ]),
    OnboardingModule,
    NotificationModule,
    MerchantModule,
    CaseModule,
    CustomerModule,
    UserModule,
    RoleModule,
    LogModule,
    KycModule,
    WalletProviderModule,
    SmsModule,
  ],
  controllers: [
    MerchantVerificationController,
    MerchantWalletController,
    MerchantSettingsController,
    StaffWalletController,
    StaffWithdrawalController,
    WalletWebhookController,
  ],
  providers: [
    LedgerService,
    WalletService,
    WalletSetupService,
    PaymentService,
    ReconciliationService,
    StatementService,
    WalletCron,
    Tier2Guard,
    WalletRepository,
    WalletEntryRepository,
    LedgerJournalRepository,
    PaymentRequestRepository,
    IncomingPaymentRepository,
    ReconciliationRepository,
    WithdrawalRepository,
    WithdrawalService,
    SmsAlertService,
    SmsAlertRepository,
  ],
  exports: [WalletService, Tier2Guard],
})
export class WalletModule {}
