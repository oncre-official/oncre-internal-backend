import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ObjectId } from 'mongodb';

import { CaseRepository } from '@on/app/case/repository/case.repository';
import { CaseStatus } from '@on/app/case/types/index.interface';
import { CustomerRepository } from '@on/app/customer/repository/customer.repository';
import { MerchantRepository } from '@on/app/merchant/repository/merchant.repository';
import { NotificationService } from '@on/app/notification/notification.service';
import { NotificationType } from '@on/app/notification/types/notification.interface';
import { payerNameMatches } from '@on/app/onboarding/helpers';
import { MerchantKycRepository } from '@on/app/onboarding/repository/merchant-kyc.repository';
import { KycStatus, KycType } from '@on/app/onboarding/types/kyc.interface';
import { User } from '@on/app/user/model/user.model';
import { config } from '@on/config';
import { CodedException } from '@on/handlers/exceptions/coded.exception';
import { paginate } from '@on/helpers/pagination';
import { WalletProviderService } from '@on/services/wallet/service';
import { IPayer, PaymentRequestProviderStatus, WalletProviderName } from '@on/services/wallet/type';
import { ServiceResponse } from '@on/utils/types';

import { MerchantPaymentAccountDto, StaffIncomingQueryDto, StaffPaymentAccountDto } from './dto/wallet.dto';
import {
  backoffDate,
  commissionFor,
  commissionRateFor,
  formatNaira,
  newReference,
  PAYMENT_ACCOUNT_TTL_MINUTES,
  toKobo,
  toNaira,
} from './helpers';
import { LedgerService } from './ledger.service';
import { IncomingPaymentDocument } from './model/incoming-payment.model';
import { PaymentRequestDocument } from './model/payment-request.model';
import { WalletDocument } from './model/wallet.model';
import { IncomingPaymentRepository } from './repository/incoming-payment.repository';
import { PaymentRequestRepository } from './repository/payment-request.repository';
import { WalletRepository } from './repository/wallet.repository';
import { SmsAlertService } from './sms-alert.service';
import {
  EntryDirection,
  EntryType,
  IncomingSource,
  IncomingStatus,
  PaymentPurpose,
  PaymentRequestStatus,
  SmsAlertKind,
  SystemWalletCode,
  WalletKind,
  WalletStatus,
} from './types/wallet.interface';

const DUPLICATE_KEY = 11000;
const CLAIM_SECONDS = 120;
const BATCH = 100;
// after this many tries we mark it failed and staff take over
const MAX_ATTEMPTS = 10;
// check open accounts every 5 mins, give up an hour after they expire
const STATUS_CHECK_EVERY_MS = 5 * 60 * 1000;
const EXPIRY_GRACE_MS = 60 * 60 * 1000;

interface IRecordIncoming {
  source: IncomingSource;
  provider: WalletProviderName;
  providerTransactionReference: string;
  providerPaymentReference?: string;
  wallet: WalletDocument;
  paymentRequest?: PaymentRequestDocument;
  amount: number;
  fee?: number;
  payer?: IPayer;
  nameMatched?: boolean;
}

/**
 * Money coming in.
 * generated accounts have our reference so we know the case (no case = top-up).
 * direct transfers to the merchant's account are top-ups, we credit them and flag nameMatched.
 * every payment is saved first and done in steps, so a retry skips what's already done
 */
@Injectable()
export class PaymentService {
  private readonly logger = new Logger(PaymentService.name);

  constructor(
    private readonly wallet: WalletRepository,
    private readonly paymentRequest: PaymentRequestRepository,
    private readonly incoming: IncomingPaymentRepository,
    private readonly ledger: LedgerService,
    private readonly provider: WalletProviderService,
    private readonly merchant: MerchantRepository,
    private readonly caseRepo: CaseRepository,
    private readonly customer: CustomerRepository,
    private readonly kyc: MerchantKycRepository,
    private readonly notification: NotificationService,
    private readonly smsAlerts: SmsAlertService,
  ) {}

  /**
   * Merchant generating a payment account. with caseId it's for that case, without it's a top-up.
   */
  async createForMerchant(userDoc: User, payload: MerchantPaymentAccountDto): Promise<ServiceResponse<any>> {
    const merchant = await this.merchant.findOne({ userId: userDoc._id });
    if (!merchant) throw new NotFoundException('Merchant not found.');

    const wallet = await this.activeWallet(merchant._id);
    if (!wallet) throw new ForbiddenException('Your wallet is not active yet.');

    const amount = toKobo(payload.amount);
    if (!payload.caseId) {
      const nin = await this.kyc.findOne({ userId: userDoc._id, type: KycType.NIN, status: KycStatus.VERIFIED });
      const data = await this.create({
        wallet,
        purpose: PaymentPurpose.TOP_UP,
        amount,
        payerName: nin?.verifiedName?.fullName ?? merchant.name,
        createdBy: userDoc._id,
        createdByRole: 'merchant',
      });

      return { data, message: 'Payment account generated. Transfer within 30 minutes.' };
    }

    const caseDoc = await this.caseRepo.findById(payload.caseId);
    if (!caseDoc || String(caseDoc.merchantId) !== String(merchant._id)) throw new NotFoundException('Case not found.');

    const data = await this.createForCase(caseDoc, wallet, amount, userDoc._id, 'merchant');
    return { data, message: 'Payment account generated. Share it with the customer; it works for 30 minutes.' };
  }

  /**
   * Staff generating a payment account for a case.
   * If the merchant is still tier 1 we don't create one, we just tell the merchant to verify their BVN.
   */
  async createForStaff(staffUser: User, payload: StaffPaymentAccountDto): Promise<ServiceResponse<any>> {
    const caseDoc = await this.caseRepo.findById(payload.caseId);
    if (!caseDoc) throw new NotFoundException('Case not found.');

    const wallet = await this.activeWallet(caseDoc.merchantId);
    if (!wallet) {
      const merchant = await this.merchant.findById(caseDoc.merchantId);
      if (merchant?.userId) {
        await this.notification.notify({
          userId: merchant.userId,
          type: NotificationType.PAYMENT_WAITING,
          title: 'A payment is waiting',
          body: 'A payment is waiting on your case. Verify your BVN to create your wallet and receive it.',
          data: { caseId: String(caseDoc._id) },
          push: true,
        });
      }

      throw new CodedException({
        message: 'This merchant must create a wallet before payments can be collected.',
        code: 'MERCHANT_WALLET_REQUIRED',
      });
    }

    const data = await this.createForCase(caseDoc, wallet, toKobo(payload.amount), staffUser._id, 'staff');
    return { data, message: 'Payment account generated. It works for 30 minutes.' };
  }

  async getForMerchant(userDoc: User, reference: string): Promise<ServiceResponse<any>> {
    const merchant = await this.merchant.findOne({ userId: userDoc._id });
    const request = merchant ? await this.paymentRequest.findOne({ reference, merchantId: merchant._id }) : null;
    if (!request) throw new NotFoundException('Payment account not found.');

    return { data: this.view(request), message: 'Payment account.' };
  }

  /**
   * Staff: incoming payments, status=failed for the ones that gave up after 10 tries.
   */
  async listForStaff(query: StaffIncomingQueryDto): Promise<ServiceResponse<any>> {
    const { page, limit, skip } = paginate(query);
    const { row, count } = await this.incoming.findAndCount(
      { ...(query.status ? { status: query.status } : {}) },
      { sort: { createdAt: -1 }, aggregate: { skip, limit } },
    );

    return {
      data: { items: row.map((item) => this.incomingView(item)), total: count, page, limit },
      message: 'Payments.',
    };
  }

  /**
   * Staff: run a failed payment again once the cause is fixed. Safe because every step
   * that already happened is skipped.
   */
  async retryFailed(id: string, staffId: ObjectId): Promise<ServiceResponse<any>> {
    if (!ObjectId.isValid(id)) throw new NotFoundException('Payment not found.');

    const payment = await this.incoming.updateOne(
      { _id: new ObjectId(id), status: IncomingStatus.FAILED },
      {
        $set: {
          status: IncomingStatus.RECEIVED,
          attempts: 0,
          nextAttemptAt: new Date(),
          retriedBy: staffId,
          retriedAt: new Date(),
        },
        $unset: { claimedUntil: 1 },
      },
    );
    if (!payment) throw new NotFoundException('No failed payment with this id.');

    this.logger.log(`Incoming payment ${id} sent through again by ${String(staffId)}`);
    await this.processIncoming(payment._id);

    const fresh = await this.incoming.findById(payment._id);
    return { data: this.incomingView(fresh ?? payment), message: 'Payment sent through again.' };
  }

  /**
   * Paga webhook. Save it and respond quickly, the processing runs after (and gets retried if it fails).
   */
  async handleWebhook(headers: Record<string, any>, body: any): Promise<void> {
    const providerName = this.provider.use().name;
    const event = this.provider.use().parseWebhook(headers, body);
    if (!event) {
      this.logger.warn('Rejected a wallet webhook with a bad signature');
      throw new UnauthorizedException('Invalid signature.');
    }

    if (event.kind === 'ignored') return;

    if (event.kind === 'payment_request') {
      const request = await this.paymentRequest.findOne({ reference: event.referenceNumber });
      if (!request) {
        this.logger.warn(`Webhook for unknown payment request ${event.referenceNumber}`);
        return;
      }

      if (event.status === PaymentRequestProviderStatus.PAID) {
        await this.markPaid(request, event.providerTransactionReference, event.amount, event.fee, event.payer);
      } else if (event.status !== PaymentRequestProviderStatus.PENDING) {
        await this.closeRequest(request, event.status);
      }
      return;
    }

    // transfer straight to the merchant's account
    const wallet = await this.wallet.findOne({ kind: WalletKind.MERCHANT, accountNumber: event.accountNumber });
    if (!wallet) {
      this.logger.error(`Funding for unknown account ${event.accountNumber} (${event.providerTransactionReference})`);
      return;
    }
    if (event.amount <= 0) return;

    const nin = await this.kyc.findOne({ userId: wallet.userId, type: KycType.NIN, status: KycStatus.VERIFIED });
    const incoming = await this.recordIncoming({
      source: IncomingSource.DIRECT,
      provider: providerName,
      providerTransactionReference: event.providerTransactionReference,
      wallet,
      amount: event.amount,
      fee: event.fee,
      payer: event.payer,
      nameMatched: payerNameMatches(event.payer?.name, nin?.verifiedName),
    });

    void this.processIncoming(incoming._id);
  }

  /**
   * Cron: pick up payments that failed halfway.
   */
  async retryIncoming(): Promise<void> {
    const due = await this.incoming.incomingPaymentModel
      .find({ status: IncomingStatus.RECEIVED, nextAttemptAt: { $lte: new Date() } }, { _id: 1 })
      .sort({ nextAttemptAt: 1 })
      .limit(BATCH)
      .lean()
      .exec();

    for (const { _id } of due) await this.processIncoming(_id);
  }

  /**
   * Cron (every 5 mins): check open payment accounts with paga in case we missed a webhook.
   */
  async checkPendingRequests(): Promise<void> {
    const now = Date.now();
    const due = await this.paymentRequest.paymentRequestModel
      .find({
        status: PaymentRequestStatus.PENDING,
        $or: [
          { statusCheckedAt: { $exists: false } },
          { statusCheckedAt: { $lt: new Date(now - STATUS_CHECK_EVERY_MS) } },
        ],
      })
      .sort({ statusCheckedAt: 1 })
      .limit(BATCH)
      .exec();

    for (const request of due) {
      try {
        await this.paymentRequest.updateOne({ _id: request._id }, { $set: { statusCheckedAt: new Date() } });
        const status = await this.provider.use(request.provider).getPaymentRequestStatus(request.reference);

        if (status.status === PaymentRequestProviderStatus.PAID) {
          await this.markPaid(
            request,
            status.providerTransactionReference ?? request.reference,
            status.amountPaid,
            undefined,
            status.payer,
          );
        } else if (status.status !== PaymentRequestProviderStatus.PENDING) {
          await this.closeRequest(request, status.status);
        } else if (request.expiresAt.getTime() + EXPIRY_GRACE_MS < now) {
          await this.closeRequest(request, PaymentRequestProviderStatus.EXPIRED);
        }
      } catch (error: any) {
        this.logger.warn(`Status check failed for ${request.reference}: ${error?.message}`);
      }
    }
  }

  /**
   * Processes one payment. Each step is saved so running it again skips what's already done.
   */
  async processIncoming(incomingId: ObjectId): Promise<void> {
    const now = new Date();
    const payment = await this.incoming.incomingPaymentModel
      .findOneAndUpdate(
        {
          _id: incomingId,
          status: IncomingStatus.RECEIVED,
          $or: [{ claimedUntil: { $exists: false } }, { claimedUntil: { $lt: now } }],
        },
        { $set: { claimedUntil: new Date(now.getTime() + CLAIM_SECONDS * 1000) }, $inc: { attempts: 1 } },
        { returnDocument: 'after' },
      )
      .exec();
    if (!payment) return;

    try {
      const wallet = await this.wallet.findById(payment.walletId);
      if (!wallet?.accountReference) throw new Error('wallet not found');

      await this.collectAndCredit(payment, wallet);
      await this.recordFee(payment, wallet);
      await this.takeCommission(payment, wallet);
      await this.updateCase(payment);
      await this.notifyMerchant(payment, wallet);
      await this.queueSmsAlert(payment, wallet);

      await this.incoming.updateOne(
        { _id: payment._id },
        { $set: { status: IncomingStatus.COMPLETED }, $unset: { claimedUntil: 1, nextAttemptAt: 1, lastError: 1 } },
      );
    } catch (error: any) {
      const message = String(error?.message ?? error).slice(0, 300);
      const failed = payment.attempts >= MAX_ATTEMPTS;

      await this.incoming.updateOne(
        { _id: payment._id },
        {
          $set: {
            lastError: message,
            ...(failed ? { status: IncomingStatus.FAILED } : { nextAttemptAt: backoffDate(payment.attempts) }),
          },
          $unset: { claimedUntil: 1 },
        },
      );

      const log = `Incoming payment ${String(payment._id)} step failed (try ${payment.attempts}): ${message}`;
      if (failed) this.logger.error(`${log}. Marked FAILED, needs staff.`);
      else this.logger.warn(log);
    }
  }

  /**
   * PRIVATE METHODS
   */

  private async createForCase(
    caseDoc: any,
    wallet: WalletDocument,
    amount: number,
    createdBy: ObjectId,
    createdByRole: string,
  ): Promise<any> {
    if (caseDoc.status === CaseStatus.PAID_IN_FULL_CLOSED)
      throw new BadRequestException('This case is already fully paid.');

    const outstanding = toKobo(Math.max((caseDoc.amount ?? 0) - (caseDoc.amountPaid ?? 0), 0));
    if (outstanding > 0 && amount > outstanding) {
      throw new BadRequestException(`The amount is more than what is owed on this case (${formatNaira(outstanding)}).`);
    }

    const customer = caseDoc.customerId ? await this.customer.findById(caseDoc.customerId) : null;

    return await this.create({
      wallet,
      caseId: caseDoc._id,
      purpose: PaymentPurpose.CASE_PAYMENT,
      amount,
      payerName: customer?.name ?? 'Customer',
      createdBy,
      createdByRole,
    });
  }

  private async create(params: {
    wallet: WalletDocument;
    caseId?: ObjectId;
    purpose: PaymentPurpose;
    amount: number;
    payerName: string;
    createdBy: ObjectId;
    createdByRole: string;
  }): Promise<any> {
    const { wallet } = params;
    const reference = newReference('PAY');
    const expiresAt = new Date(Date.now() + PAYMENT_ACCOUNT_TTL_MINUTES * 60 * 1000);
    const provider = this.provider.use(wallet.provider);

    const account = await provider.createPaymentRequest({
      referenceNumber: reference,
      amount: params.amount,
      expiresAt,
      payerName: params.payerName,
      payeeName: wallet.accountName ?? 'OnCRE',
      callbackUrl: `${config.app.baseUrl}/api/v1/webhooks/paga`,
    });

    const request = await this.paymentRequest.create({
      reference,
      merchantId: wallet.merchantId,
      userId: wallet.userId,
      walletId: wallet._id,
      ...(params.caseId ? { caseId: params.caseId } : {}),
      purpose: params.purpose,
      amount: params.amount,
      provider: wallet.provider,
      accountNumber: account.accountNumber,
      bankName: account.bankName,
      ...(account.accountName ? { accountName: account.accountName } : {}),
      expiresAt: account.expiresAt,
      status: PaymentRequestStatus.PENDING,
      createdBy: params.createdBy,
      createdByRole: params.createdByRole,
    });

    return this.view(request);
  }

  private incomingView(item: IncomingPaymentDocument) {
    return {
      _id: item._id,
      status: item.status,
      source: item.source,
      purpose: item.purpose,
      merchantId: item.merchantId,
      walletId: item.walletId,
      caseId: item.caseId,
      amount: toNaira(item.amount),
      fee: toNaira(item.fee ?? 0),
      commissionAmount: item.commissionAmount !== undefined ? toNaira(item.commissionAmount) : undefined,
      payerName: item.payerName,
      payerBankName: item.payerBankName,
      nameMatched: item.nameMatched,
      providerTransactionReference: item.providerTransactionReference,
      attempts: item.attempts,
      lastError: item.lastError,
      retriedAt: item.retriedAt,
      createdAt: (item as unknown as { createdAt?: Date }).createdAt,
    };
  }

  private view(request: PaymentRequestDocument): any {
    return {
      reference: request.reference,
      purpose: request.purpose,
      caseId: request.caseId,
      amount: toNaira(request.amount),
      accountNumber: request.accountNumber,
      bankName: request.bankName,
      accountName: request.accountName,
      expiresAt: request.expiresAt,
      status: request.status,
      paidAt: request.paidAt,
    };
  }

  private async activeWallet(merchantId: ObjectId): Promise<WalletDocument | null> {
    return await this.wallet.findOne({ kind: WalletKind.MERCHANT, merchantId, status: WalletStatus.ACTIVE });
  }

  private async markPaid(
    request: PaymentRequestDocument,
    providerTransactionReference: string,
    amount: number | undefined,
    fee: number | undefined,
    payer: IPayer | undefined,
  ): Promise<void> {
    const wallet = await this.wallet.findById(request.walletId);
    if (!wallet) return;

    // one payment per request (no part or over payments), so the request reference is the key.
    // the webhook and the status check both land here and must not create two payments
    const incoming = await this.recordIncoming({
      source: IncomingSource.PAYMENT_REQUEST,
      provider: request.provider,
      providerTransactionReference: request.reference,
      ...(providerTransactionReference !== request.reference
        ? { providerPaymentReference: providerTransactionReference }
        : {}),
      wallet,
      paymentRequest: request,
      amount: amount && amount > 0 ? amount : request.amount,
      fee,
      payer,
    });

    await this.paymentRequest.updateOne(
      { _id: request._id, status: { $ne: PaymentRequestStatus.PAID } },
      { $set: { status: PaymentRequestStatus.PAID, paidAt: new Date(), incomingPaymentId: incoming._id } },
    );

    void this.processIncoming(incoming._id);
  }

  private async closeRequest(request: PaymentRequestDocument, status: PaymentRequestProviderStatus): Promise<void> {
    await this.paymentRequest.updateOne(
      { _id: request._id, status: PaymentRequestStatus.PENDING },
      {
        $set: {
          status:
            status === PaymentRequestProviderStatus.CANCELLED
              ? PaymentRequestStatus.CANCELLED
              : PaymentRequestStatus.EXPIRED,
        },
      },
    );
  }

  // one record per paga transaction, a repeat webhook just gets the existing one
  private async recordIncoming(params: IRecordIncoming): Promise<IncomingPaymentDocument> {
    const { wallet, paymentRequest } = params;

    try {
      return await this.incoming.create({
        source: params.source,
        provider: params.provider,
        providerTransactionReference: params.providerTransactionReference,
        ...(params.providerPaymentReference ? { providerPaymentReference: params.providerPaymentReference } : {}),
        ...(paymentRequest ? { paymentRequestId: paymentRequest._id } : {}),
        walletId: wallet._id,
        merchantId: wallet.merchantId,
        ...(paymentRequest?.caseId ? { caseId: paymentRequest.caseId } : {}),
        purpose: paymentRequest?.purpose ?? PaymentPurpose.TOP_UP,
        amount: params.amount,
        fee: params.fee ?? 0,
        ...(params.payer?.name ? { payerName: params.payer.name } : {}),
        ...(params.payer?.bankName ? { payerBankName: params.payer.bankName } : {}),
        ...(params.payer?.accountNumber ? { payerAccountNumber: params.payer.accountNumber } : {}),
        ...(params.nameMatched !== undefined ? { nameMatched: params.nameMatched } : {}),
        status: IncomingStatus.RECEIVED,
        attempts: 0,
        nextAttemptAt: new Date(),
      });
    } catch (error: any) {
      if (error?.code !== DUPLICATE_KEY) throw error;

      return await this.incoming.findOne({
        provider: params.provider,
        providerTransactionReference: params.providerTransactionReference,
      });
    }
  }

  // money from a generated account lands in oncre's paga balance so we move it to the merchant.
  // direct transfers are already in their account, we just record them
  private async collectAndCredit(payment: IncomingPaymentDocument, wallet: WalletDocument): Promise<void> {
    if (payment.creditedAt) return;

    const id = String(payment._id);
    const external = await this.ledger.systemWalletId(SystemWalletCode.EXTERNAL);
    const clearing = await this.ledger.systemWalletId(SystemWalletCode.CLEARING);
    const type = payment.caseId ? EntryType.CASE_PAYMENT : EntryType.TOP_UP;
    const narration = payment.caseId
      ? `Payment received${payment.payerName ? ` from ${payment.payerName}` : ''}`
      : `Wallet funded${payment.payerName ? ` by ${payment.payerName}` : ''}`;
    const meta = {
      merchantId: payment.merchantId,
      caseId: payment.caseId,
      paymentRequestId: payment.paymentRequestId,
      incomingPaymentId: payment._id,
      counterpartyName: payment.payerName,
      providerReference: payment.providerPaymentReference ?? payment.providerTransactionReference,
    };

    if (payment.source === IncomingSource.PAYMENT_REQUEST) {
      if (!payment.collectedAt) {
        await this.ledger.post({
          journalId: `IN-${id}-COLLECT`,
          type: EntryType.COLLECTION,
          narration: `Collected for ${wallet.accountName ?? 'merchant'}`,
          lines: [
            { walletId: external, direction: EntryDirection.DEBIT, amount: payment.amount, ...meta },
            { walletId: clearing, direction: EntryDirection.CREDIT, amount: payment.amount, ...meta },
          ],
        });
        await this.incoming.updateOne({ _id: payment._id }, { $set: { collectedAt: new Date() } });
      }

      // the commission stays in oncre's balance, so the merchant never holds money they could withdraw
      // before we take it. the ledger still shows the full payment and the commission as two lines
      const commission = await this.commissionToWithhold(payment);
      if (payment.amount > commission) {
        const moved = await this.provider.use(wallet.provider).topUp({
          referenceNumber: `IN-${id}-TOPUP`,
          accountReference: wallet.accountReference!,
          amount: payment.amount - commission,
          narration,
        });
        if (!moved.ok) throw new Error(`top-up refused: ${moved.failureReason}`);
      }

      await this.ledger.post({
        journalId: `IN-${id}-CREDIT`,
        type,
        narration,
        lines: [
          { walletId: clearing, direction: EntryDirection.DEBIT, amount: payment.amount, ...meta },
          { walletId: wallet._id, direction: EntryDirection.CREDIT, amount: payment.amount, ...meta },
        ],
      });
    } else {
      await this.ledger.post({
        journalId: `IN-${id}-CREDIT`,
        type,
        narration,
        lines: [
          { walletId: external, direction: EntryDirection.DEBIT, amount: payment.amount, ...meta },
          {
            walletId: wallet._id,
            direction: EntryDirection.CREDIT,
            amount: payment.amount,
            ...meta,
            nameMatched: payment.nameMatched,
          },
        ],
      });
    }

    payment.creditedAt = new Date();
    await this.incoming.updateOne({ _id: payment._id }, { $set: { creditedAt: payment.creditedAt } });
  }

  // worked out once and saved before the top-up, so a retry tops up the same amount
  private async commissionToWithhold(payment: IncomingPaymentDocument): Promise<number> {
    if (!payment.caseId) return 0;
    if (payment.commissionWithheld && payment.commissionAmount !== undefined) return payment.commissionAmount;

    const caseDoc = await this.caseRepo.findById(payment.caseId);
    const rate = payment.commissionRate ?? commissionRateFor(caseDoc?.debtAge);
    const commission = commissionFor(payment.amount, rate);

    payment.commissionRate = rate;
    payment.commissionAmount = commission;
    payment.commissionWithheld = true;
    await this.incoming.updateOne(
      { _id: payment._id },
      { $set: { commissionRate: rate, commissionAmount: commission, commissionWithheld: true } },
    );

    return commission;
  }

  // record the bank fee so our balance matches paga's
  private async recordFee(payment: IncomingPaymentDocument, wallet: WalletDocument): Promise<void> {
    if (payment.feeRecordedAt || payment.source !== IncomingSource.DIRECT || !payment.fee) return;

    const external = await this.ledger.systemWalletId(SystemWalletCode.EXTERNAL);
    await this.ledger.post({
      journalId: `IN-${String(payment._id)}-FEE`,
      type: EntryType.BANK_FEE,
      narration: 'Bank charge',
      lines: [
        {
          walletId: wallet._id,
          direction: EntryDirection.DEBIT,
          amount: payment.fee,
          incomingPaymentId: payment._id,
        },
        {
          walletId: external,
          direction: EntryDirection.CREDIT,
          amount: payment.fee,
          incomingPaymentId: payment._id,
        },
      ],
    });
    await this.incoming.updateOne({ _id: payment._id }, { $set: { feeRecordedAt: new Date() } });
  }

  // case rate on the amount paid, so ₦100,000 at 15% is ₦15,000. no commission on top-ups
  private async takeCommission(payment: IncomingPaymentDocument, wallet: WalletDocument): Promise<void> {
    if (payment.commissionTakenAt || !payment.caseId) return;

    const rate = payment.commissionRate ?? commissionRateFor((await this.caseRepo.findById(payment.caseId))?.debtAge);
    const commission = payment.commissionWithheld
      ? (payment.commissionAmount ?? 0)
      : commissionFor(payment.amount, rate);
    const id = String(payment._id);

    if (commission > 0) {
      // withheld already never reached the merchant's paga account, only the ledger needs it
      if (!payment.commissionWithheld) {
        const taken = await this.provider.use(wallet.provider).charge({
          referenceNumber: `IN-${id}-COMM`,
          accountReference: wallet.accountReference!,
          amount: commission,
          narration: `OnCRE commission (${Math.round(rate * 100)}%)`,
        });
        if (!taken.ok) throw new Error(`commission charge refused: ${taken.failureReason}`);
      }

      const commissionWallet = await this.ledger.systemWalletId(SystemWalletCode.COMMISSION);
      const meta = { caseId: payment.caseId, incomingPaymentId: payment._id };
      await this.ledger.post({
        journalId: `IN-${id}-COMM`,
        type: EntryType.COMMISSION,
        narration: `OnCRE commission (${Math.round(rate * 100)}%)`,
        lines: [
          { walletId: wallet._id, direction: EntryDirection.DEBIT, amount: commission, ...meta },
          { walletId: commissionWallet, direction: EntryDirection.CREDIT, amount: commission, ...meta },
        ],
      });
    }

    payment.commissionRate = rate;
    payment.commissionAmount = commission;
    await this.incoming.updateOne(
      { _id: payment._id },
      { $set: { commissionTakenAt: new Date(), commissionRate: rate, commissionAmount: commission } },
    );
  }

  private async updateCase(payment: IncomingPaymentDocument): Promise<void> {
    if (payment.caseUpdatedAt || !payment.caseId) return;

    // mark the step first so we never add to the case twice
    const claimed = await this.incoming.updateOne(
      { _id: payment._id, caseUpdatedAt: { $exists: false } },
      { $set: { caseUpdatedAt: new Date() } },
    );
    if (!claimed) return;

    const updated = await this.caseRepo.updateOne(
      { _id: payment.caseId },
      { $inc: { amountPaid: toNaira(payment.amount) } },
    );
    if (!updated) return;

    const paidInFull = (updated.amountPaid ?? 0) >= (updated.amount ?? 0) && (updated.amount ?? 0) > 0;
    await this.caseRepo.updateOne(
      { _id: payment.caseId },
      { $set: { status: paidInFull ? CaseStatus.PAID_IN_FULL_CLOSED : CaseStatus.PART_PAYMENT_RECEIVED } },
    );
  }

  private async notifyMerchant(payment: IncomingPaymentDocument, wallet: WalletDocument): Promise<void> {
    if (payment.notifiedAt || !wallet.userId) return;

    const amount = formatNaira(payment.amount);
    const commission = payment.commissionAmount ? ` OnCRE commission: ${formatNaira(payment.commissionAmount)}.` : '';

    await this.notification.notify(
      payment.caseId
        ? {
            userId: wallet.userId,
            type: NotificationType.PAYMENT_RECEIVED,
            title: 'Payment received',
            body: `${amount} received${payment.payerName ? ` from ${payment.payerName}` : ''} on your case.${commission}`,
            data: { caseId: String(payment.caseId) },
            push: true,
          }
        : {
            userId: wallet.userId,
            type: NotificationType.WALLET_FUNDED,
            title: 'Wallet funded',
            body: `Your wallet was funded with ${amount}.`,
            push: true,
          },
    );
    await this.incoming.updateOne({ _id: payment._id }, { $set: { notifiedAt: new Date() } });
  }

  // only if they turned SMS alerts on. the amount is what actually landed, after commission and bank charge
  private async queueSmsAlert(payment: IncomingPaymentDocument, wallet: WalletDocument): Promise<void> {
    const fee = payment.source === IncomingSource.DIRECT ? (payment.fee ?? 0) : 0;
    const credited = payment.amount - (payment.commissionAmount ?? 0) - fee;
    if (credited <= 0) return;

    await this.smsAlerts.queue({
      key: `IN-${String(payment._id)}`,
      wallet,
      kind: SmsAlertKind.CREDIT,
      amount: credited,
      label: payment.caseId ? `Case payment${payment.payerName ? ` from ${payment.payerName}` : ''}` : 'Wallet top-up',
    });
  }
}
