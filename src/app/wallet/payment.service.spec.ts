import { UnauthorizedException } from '@nestjs/common';

import { CaseStatus } from '@on/app/case/types/index.interface';
import { NotificationType } from '@on/app/notification/types/notification.interface';
import { PaymentRequestProviderStatus } from '@on/services/wallet/type';
import { bodyOf, chain, errorOf, id, mockRepo } from '@on/test-utils/mocks';

import { PaymentService } from './payment.service';
import {
  EntryDirection,
  EntryType,
  IncomingSource,
  IncomingStatus,
  PaymentPurpose,
  PaymentRequestStatus,
  SmsAlertKind,
  SystemWalletCode,
  WalletStatus,
} from './types/wallet.interface';

jest.mock('@on/config', () => ({
  config: { kyc: { hashSecret: 'test-secret' }, app: { baseUrl: 'https://api.test' }, providers: {} },
}));

const SYSTEM = {
  [SystemWalletCode.EXTERNAL]: id(),
  [SystemWalletCode.CLEARING]: id(),
  [SystemWalletCode.COMMISSION]: id(),
};

function setup() {
  const merchantId = id();
  const userId = id();
  const caseId = id();
  const wallet = {
    _id: id(),
    merchantId,
    userId,
    provider: 'paga',
    accountReference: 'ONCRE-MER-00007',
    accountNumber: '2040000007',
    accountName: 'ONCRE/MAMA AMAKA',
    status: WalletStatus.ACTIVE,
  };
  const caseDoc = {
    _id: caseId,
    merchantId,
    customerId: id(),
    amount: 200000,
    amountPaid: 0,
    debtAge: 120,
    status: CaseStatus.PROMISE_TO_PAY,
  };

  const walletRepo = mockRepo();
  walletRepo.findOne.mockResolvedValue(wallet);
  walletRepo.findById.mockResolvedValue(wallet);

  const paymentRequest = mockRepo({ paymentRequestModel: { find: jest.fn(() => chain([])) } as any });
  let incomingDoc: any;
  const incomingModel = { findOneAndUpdate: jest.fn(() => chain(incomingDoc)), find: jest.fn(() => chain([])) };
  const incoming = mockRepo({ incomingPaymentModel: incomingModel } as any);
  incoming.create.mockImplementation((payload: any) => Promise.resolve({ _id: id(), ...payload }));
  incoming.updateOne.mockResolvedValue({});

  const journals: any[] = [];
  const ledger = {
    post: jest.fn((journal: any) => {
      journals.push(journal);
      return Promise.resolve();
    }),
    systemWalletId: jest.fn((code: SystemWalletCode) => Promise.resolve(SYSTEM[code])),
  };

  const adapter = {
    name: 'paga',
    parseWebhook: jest.fn(),
    createPaymentRequest: jest.fn().mockResolvedValue({
      accountNumber: '9990001111',
      bankName: 'Paga',
      expiresAt: new Date(Date.now() + 30 * 60 * 1000),
    }),
    topUp: jest.fn().mockResolvedValue({ ok: true, duplicate: false }),
    charge: jest.fn().mockResolvedValue({ ok: true, duplicate: false }),
    getPaymentRequestStatus: jest.fn(),
  };
  const provider = { use: jest.fn(() => adapter) };

  const merchant = mockRepo();
  merchant.findOne.mockResolvedValue({ _id: merchantId, userId, name: 'CHINEDU OKAFOR' });
  merchant.findById.mockResolvedValue({ _id: merchantId, userId });
  const caseRepo = mockRepo();
  caseRepo.findById.mockResolvedValue(caseDoc);
  caseRepo.updateOne.mockImplementation((query: any, update: any) =>
    Promise.resolve(update.$inc ? { ...caseDoc, amountPaid: caseDoc.amountPaid + update.$inc.amountPaid } : caseDoc),
  );
  const customer = mockRepo();
  customer.findById.mockResolvedValue({ name: 'CHIDI OKEKE' });
  const kyc = mockRepo();
  kyc.findOne.mockResolvedValue({
    verifiedName: { firstName: 'CHINEDU', lastName: 'OKAFOR', fullName: 'CHINEDU OKAFOR' },
  });
  const notification = { notify: jest.fn() };

  const smsAlerts = {
    feeFor: jest.fn().mockReturnValue(0),
    queue: jest.fn().mockResolvedValue(undefined),
    release: jest.fn().mockResolvedValue(undefined),
    cancel: jest.fn().mockResolvedValue(undefined),
  };

  const service = new PaymentService(
    walletRepo,
    paymentRequest,
    incoming,
    ledger as any,
    provider as any,
    merchant,
    caseRepo,
    customer,
    kyc,
    notification as any,
    smsAlerts as any,
  );

  return {
    service,
    wallet,
    caseDoc,
    walletRepo,
    paymentRequest,
    incoming,
    incomingModel,
    setIncoming: (doc: any) => (incomingDoc = doc),
    smsAlerts,
    journals,
    ledger,
    adapter,
    merchant,
    caseRepo,
    notification,
    userId,
  };
}

const lines = (journal: any) => journal.lines.map((row: any) => [String(row.walletId), row.direction, row.amount]);

describe('PaymentService', () => {
  describe('generating a payment account', () => {
    it('staff: merchant without a wallet -> refused, merchant told a payment is waiting', async () => {
      const t = setup();
      t.walletRepo.findOne.mockResolvedValue(null);

      const error = await errorOf(
        t.service.createForStaff({ _id: id() } as any, { caseId: String(t.caseDoc._id), amount: 50000 }),
      );

      expect(bodyOf(error)).toMatchObject({ code: 'MERCHANT_WALLET_REQUIRED' });
      expect(t.adapter.createPaymentRequest).not.toHaveBeenCalled();
      expect(t.notification.notify).toHaveBeenCalledWith(
        expect.objectContaining({ userId: t.userId, type: NotificationType.PAYMENT_WAITING, push: true }),
      );
    });

    it('staff: case payment for 30 minutes, debtor as payer, our reference saved with the case', async () => {
      const t = setup();

      const { data } = await t.service.createForStaff({ _id: id() } as any, {
        caseId: String(t.caseDoc._id),
        amount: 100000,
      });

      const request = t.adapter.createPaymentRequest.mock.calls[0][0];
      expect(request).toMatchObject({
        amount: 100000 * 100,
        payerName: 'CHIDI OKEKE',
        payeeName: 'ONCRE/MAMA AMAKA',
        callbackUrl: 'https://api.test/api/v1/webhooks/paga',
      });
      expect((request.expiresAt.getTime() - Date.now()) / 60000).toBeCloseTo(30, 0);
      expect(t.paymentRequest.create).toHaveBeenCalledWith(
        expect.objectContaining({
          reference: request.referenceNumber,
          caseId: t.caseDoc._id,
          purpose: PaymentPurpose.CASE_PAYMENT,
          createdByRole: 'staff',
        }),
      );
      expect(data).toMatchObject({ accountNumber: '9990001111', bankName: 'Paga', amount: 100000 });
    });

    it('refuses more than is owed on the case', async () => {
      const t = setup();

      const error = await errorOf(
        t.service.createForStaff({ _id: id() } as any, { caseId: String(t.caseDoc._id), amount: 250000 }),
      );

      expect(error.message).toContain('more than what is owed');
    });

    it('refuses a fully paid case', async () => {
      const t = setup();
      t.caseRepo.findById.mockResolvedValue({ ...t.caseDoc, status: CaseStatus.PAID_IN_FULL_CLOSED });

      await expect(
        t.service.createForStaff({ _id: id() } as any, { caseId: String(t.caseDoc._id), amount: 1000 }),
      ).rejects.toThrow('already fully paid');
    });

    it('merchant without caseId -> top-up, merchant as payer', async () => {
      const t = setup();

      await t.service.createForMerchant({ _id: t.userId } as any, { amount: 5000 });

      expect(t.adapter.createPaymentRequest.mock.calls[0][0].payerName).toBe('CHINEDU OKAFOR');
      const saved = t.paymentRequest.create.mock.calls[0][0];
      expect(saved.purpose).toBe(PaymentPurpose.TOP_UP);
      expect(saved.caseId).toBeUndefined();
    });

    it("merchant cannot use another merchant's case", async () => {
      const t = setup();
      t.caseRepo.findById.mockResolvedValue({ ...t.caseDoc, merchantId: id() });

      await expect(
        t.service.createForMerchant({ _id: t.userId } as any, { amount: 5000, caseId: String(t.caseDoc._id) }),
      ).rejects.toThrow('Case not found');
    });
  });

  describe('webhooks', () => {
    it('rejects a bad signature', async () => {
      const t = setup();
      t.adapter.parseWebhook.mockReturnValue(null);

      await expect(t.service.handleWebhook({}, {})).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('paid one-time account -> incoming payment saved with the case, request marked paid', async () => {
      const t = setup();
      const processSpy = jest.spyOn(t.service, 'processIncoming').mockResolvedValue();
      t.adapter.parseWebhook.mockReturnValue({
        kind: 'payment_request',
        referenceNumber: 'PAY-1',
        status: PaymentRequestProviderStatus.PAID,
        amount: 100000 * 100,
        providerTransactionReference: 'TX-1',
        payer: { name: 'CHIDI OKEKE' },
      });
      t.paymentRequest.findOne.mockResolvedValue({
        _id: id(),
        reference: 'PAY-1',
        walletId: t.wallet._id,
        caseId: t.caseDoc._id,
        purpose: PaymentPurpose.CASE_PAYMENT,
        amount: 100000 * 100,
        provider: 'paga',
      });

      await t.service.handleWebhook({}, {});

      expect(t.incoming.create).toHaveBeenCalledWith(
        expect.objectContaining({
          source: IncomingSource.PAYMENT_REQUEST,
          providerTransactionReference: 'PAY-1',
          providerPaymentReference: 'TX-1',
          caseId: t.caseDoc._id,
          amount: 100000 * 100,
          payerName: 'CHIDI OKEKE',
        }),
      );
      expect(t.paymentRequest.updateOne.mock.calls[0][1].$set.status).toBe(PaymentRequestStatus.PAID);
      expect(processSpy).toHaveBeenCalled();
    });

    it('a repeated webhook reuses the saved payment', async () => {
      const t = setup();
      jest.spyOn(t.service, 'processIncoming').mockResolvedValue();
      t.adapter.parseWebhook.mockReturnValue({
        kind: 'account_funding',
        accountNumber: '2040000007',
        amount: 1000,
        fee: 0,
        providerTransactionReference: 'TX-9',
      });
      t.incoming.create.mockRejectedValue(Object.assign(new Error('dup'), { code: 11000 }));
      t.incoming.findOne.mockResolvedValue({ _id: id() });

      await t.service.handleWebhook({}, {});

      expect(t.incoming.findOne).toHaveBeenCalledWith({ provider: 'paga', providerTransactionReference: 'TX-9' });
    });

    it.each([
      ['EMEKA OBI', false],
      ['OKAFOR CHINEDU EMEKA', true],
    ])('direct funding from %s -> nameMatched %s (credited either way)', async (payerName, matched) => {
      const t = setup();
      jest.spyOn(t.service, 'processIncoming').mockResolvedValue();
      t.adapter.parseWebhook.mockReturnValue({
        kind: 'account_funding',
        accountNumber: '2040000007',
        amount: 20000 * 100,
        fee: 0,
        providerTransactionReference: `TX-${payerName}`,
        payer: { name: payerName },
      });

      await t.service.handleWebhook({}, {});

      expect(t.incoming.create).toHaveBeenCalledWith(
        expect.objectContaining({
          source: IncomingSource.DIRECT,
          purpose: PaymentPurpose.TOP_UP,
          nameMatched: matched,
        }),
      );
    });

    it('status check first, webhook later: same request, no second payment', async () => {
      const t = setup();
      jest.spyOn(t.service, 'processIncoming').mockResolvedValue();
      const request = {
        _id: id(),
        reference: 'PAY-4',
        walletId: t.wallet._id,
        purpose: PaymentPurpose.TOP_UP,
        amount: 5000,
        provider: 'paga',
        expiresAt: new Date(),
      };

      // status check sees it paid first
      t.paymentRequest.paymentRequestModel.find.mockReturnValue(chain([request]));
      t.adapter.getPaymentRequestStatus.mockResolvedValue({
        status: PaymentRequestProviderStatus.PAID,
        amountPaid: 5000,
      });
      await t.service.checkPendingRequests();

      // then paga's webhook arrives with its own transaction ref
      const saved = { _id: id() };
      t.incoming.create.mockRejectedValueOnce(Object.assign(new Error('dup'), { code: 11000 }));
      t.incoming.findOne.mockResolvedValue(saved);
      t.paymentRequest.findOne.mockResolvedValue(request);
      t.adapter.parseWebhook.mockReturnValue({
        kind: 'payment_request',
        referenceNumber: 'PAY-4',
        status: PaymentRequestProviderStatus.PAID,
        amount: 5000,
        providerTransactionReference: 'TX-4',
      });
      await t.service.handleWebhook({}, {});

      const keys = t.incoming.create.mock.calls.map(([doc]) => doc.providerTransactionReference);
      expect(keys).toEqual(['PAY-4', 'PAY-4']);
      expect(t.incoming.findOne).toHaveBeenCalledWith({ provider: 'paga', providerTransactionReference: 'PAY-4' });
    });

    it('expired one-time account is closed', async () => {
      const t = setup();
      t.adapter.parseWebhook.mockReturnValue({
        kind: 'payment_request',
        referenceNumber: 'PAY-2',
        status: PaymentRequestProviderStatus.EXPIRED,
        providerTransactionReference: 'N-2',
      });
      t.paymentRequest.findOne.mockResolvedValue({ _id: id(), reference: 'PAY-2' });

      await t.service.handleWebhook({}, {});

      expect(t.paymentRequest.updateOne.mock.calls[0][1]).toEqual({ $set: { status: PaymentRequestStatus.EXPIRED } });
      expect(t.incoming.create).not.toHaveBeenCalled();
    });
  });

  describe('processing an incoming payment', () => {
    const casePayment = (t: ReturnType<typeof setup>, extra: Record<string, unknown> = {}) => ({
      _id: id(),
      source: IncomingSource.PAYMENT_REQUEST,
      providerTransactionReference: 'TX-1',
      walletId: t.wallet._id,
      merchantId: t.wallet.merchantId,
      caseId: t.caseDoc._id,
      purpose: PaymentPurpose.CASE_PAYMENT,
      amount: 100000 * 100,
      fee: 0,
      payerName: 'CHIDI OKEKE',
      status: IncomingStatus.RECEIVED,
      attempts: 1,
      ...extra,
    });

    it('case payment: full amount to merchant, 15% commission, case part-paid, merchant notified', async () => {
      const t = setup();
      const payment = casePayment(t);
      t.setIncoming(payment);

      await t.service.processIncoming(payment._id);

      const ref = String(payment._id);
      expect(t.journals.map((journal) => journal.journalId)).toEqual([
        `IN-${ref}-COLLECT`,
        `IN-${ref}-CREDIT`,
        `IN-${ref}-COMM`,
      ]);
      expect(lines(t.journals[0])).toEqual([
        [String(SYSTEM.external), EntryDirection.DEBIT, 10_000_000],
        [String(SYSTEM.oncre_clearing), EntryDirection.CREDIT, 10_000_000],
      ]);
      expect(t.journals[1].type).toBe(EntryType.CASE_PAYMENT);
      expect(lines(t.journals[1])).toEqual([
        [String(SYSTEM.oncre_clearing), EntryDirection.DEBIT, 10_000_000],
        [String(t.wallet._id), EntryDirection.CREDIT, 10_000_000],
      ]);
      expect(lines(t.journals[2])).toEqual([
        [String(t.wallet._id), EntryDirection.DEBIT, 1_500_000],
        [String(SYSTEM.oncre_commission), EntryDirection.CREDIT, 1_500_000],
      ]);

      // only the amount after commission goes to the merchant on paga, nothing is charged back
      expect(t.adapter.topUp).toHaveBeenCalledWith(
        expect.objectContaining({ referenceNumber: `IN-${ref}-TOPUP`, amount: 8_500_000 }),
      );
      expect(t.adapter.charge).not.toHaveBeenCalled();
      expect(t.incoming.updateOne).toHaveBeenCalledWith(
        { _id: payment._id },
        { $set: { commissionRate: 0.15, commissionAmount: 1_500_000, commissionWithheld: true } },
      );

      expect(t.caseRepo.updateOne).toHaveBeenCalledWith({ _id: t.caseDoc._id }, { $inc: { amountPaid: 100000 } });
      expect(t.caseRepo.updateOne).toHaveBeenCalledWith(
        { _id: t.caseDoc._id },
        { $set: { status: CaseStatus.PART_PAYMENT_RECEIVED } },
      );
      expect(t.notification.notify).toHaveBeenCalledWith(
        expect.objectContaining({
          type: NotificationType.PAYMENT_RECEIVED,
          body: '₦100,000 received from CHIDI OKEKE on your case. OnCRE commission: ₦15,000.',
          push: true,
        }),
      );
      expect(t.incoming.updateOne.mock.calls.at(-1)[1].$set).toEqual({ status: IncomingStatus.COMPLETED });
    });

    it('queues a credit SMS alert for what actually landed (after commission)', async () => {
      const t = setup();
      const payment = casePayment(t);
      t.setIncoming(payment);

      await t.service.processIncoming(payment._id);

      expect(t.smsAlerts.queue).toHaveBeenCalledWith({
        key: `IN-${String(payment._id)}`,
        wallet: t.wallet,
        kind: SmsAlertKind.CREDIT,
        amount: 8_500_000,
        label: 'Case payment from CHIDI OKEKE',
      });
    });

    it('top-up SMS alert is the amount less the bank charge', async () => {
      const t = setup();
      const payment = casePayment(t, {
        source: IncomingSource.DIRECT,
        caseId: undefined,
        purpose: PaymentPurpose.TOP_UP,
        amount: 20000 * 100,
        fee: 50 * 100,
      });
      t.setIncoming(payment);

      await t.service.processIncoming(payment._id);

      expect(t.smsAlerts.queue).toHaveBeenCalledWith(
        expect.objectContaining({ kind: SmsAlertKind.CREDIT, amount: 1_995_000, label: 'Wallet top-up' }),
      );
    });

    it('paying the rest closes the case', async () => {
      const t = setup();
      t.caseRepo.updateOne.mockImplementation((query: any, update: any) =>
        Promise.resolve(update.$inc ? { ...t.caseDoc, amountPaid: 200000 } : t.caseDoc),
      );
      const payment = casePayment(t);
      t.setIncoming(payment);

      await t.service.processIncoming(payment._id);

      expect(t.caseRepo.updateOne).toHaveBeenCalledWith(
        { _id: t.caseDoc._id },
        { $set: { status: CaseStatus.PAID_IN_FULL_CLOSED } },
      );
    });

    it('direct funding: credited from outside, bank fee recorded, no commission, no top-up', async () => {
      const t = setup();
      const payment = casePayment(t, {
        source: IncomingSource.DIRECT,
        caseId: undefined,
        purpose: PaymentPurpose.TOP_UP,
        amount: 20000 * 100,
        fee: 50 * 100,
        nameMatched: false,
        payerName: 'EMEKA OBI',
      });
      t.setIncoming(payment);

      await t.service.processIncoming(payment._id);

      expect(t.adapter.topUp).not.toHaveBeenCalled();
      expect(t.adapter.charge).not.toHaveBeenCalled();
      expect(t.journals.map((journal) => journal.type)).toEqual([EntryType.TOP_UP, EntryType.BANK_FEE]);
      expect(t.journals[0].lines[1]).toMatchObject({
        walletId: t.wallet._id,
        direction: EntryDirection.CREDIT,
        nameMatched: false,
      });
      expect(lines(t.journals[1])).toEqual([
        [String(t.wallet._id), EntryDirection.DEBIT, 5000],
        [String(SYSTEM.external), EntryDirection.CREDIT, 5000],
      ]);
      expect(t.notification.notify).toHaveBeenCalledWith(
        expect.objectContaining({ type: NotificationType.WALLET_FUNDED }),
      );
    });

    it('a retry tops up the same amount it worked out the first time', async () => {
      const t = setup();
      const payment = casePayment(t, {
        collectedAt: new Date(),
        commissionRate: 0.1,
        commissionAmount: 1_000_000,
        commissionWithheld: true,
      });
      t.setIncoming(payment);

      await t.service.processIncoming(payment._id);

      expect(t.adapter.topUp).toHaveBeenCalledWith(expect.objectContaining({ amount: 9_000_000 }));
      const comm = t.journals.find((journal) => journal.journalId.endsWith('-COMM'));
      expect(lines(comm)).toEqual([
        [String(t.wallet._id), EntryDirection.DEBIT, 1_000_000],
        [String(SYSTEM.oncre_commission), EntryDirection.CREDIT, 1_000_000],
      ]);
      expect(t.adapter.charge).not.toHaveBeenCalled();
    });

    it('a retry skips the steps already done', async () => {
      const t = setup();
      const payment = casePayment(t, {
        collectedAt: new Date(),
        creditedAt: new Date(),
        commissionTakenAt: new Date(),
      });
      t.setIncoming(payment);

      await t.service.processIncoming(payment._id);

      expect(t.adapter.topUp).not.toHaveBeenCalled();
      expect(t.adapter.charge).not.toHaveBeenCalled();
      expect(t.journals).toHaveLength(0);
      expect(t.caseRepo.updateOne).toHaveBeenCalled();
    });

    it('a failed step is retried later; after 10 tries it is marked failed for staff', async () => {
      const t = setup();
      t.adapter.topUp.mockResolvedValue({
        ok: false,
        duplicate: false,
        failureReason: 'insufficient business balance',
      });
      const payment = casePayment(t, { collectedAt: new Date() });
      t.setIncoming(payment);

      await t.service.processIncoming(payment._id);
      const retry = t.incoming.updateOne.mock.calls.at(-1)[1].$set;
      expect(retry.lastError).toContain('insufficient business balance');
      expect(retry.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());

      t.setIncoming({ ...payment, attempts: 10 });
      await t.service.processIncoming(payment._id);
      expect(t.incoming.updateOne.mock.calls.at(-1)[1].$set.status).toBe(IncomingStatus.FAILED);
    });

    it('staff can send a failed payment through again, steps already done are skipped', async () => {
      const t = setup();
      const payment = casePayment(t, {
        status: IncomingStatus.FAILED,
        collectedAt: new Date(),
        creditedAt: new Date(),
        commissionTakenAt: new Date(),
      });
      t.incoming.updateOne.mockImplementation((query: any) =>
        Promise.resolve(query.status === IncomingStatus.FAILED ? payment : {}),
      );
      t.setIncoming({ ...payment, status: IncomingStatus.RECEIVED });
      const staffId = id();

      await t.service.retryFailed(String(payment._id), staffId);

      expect(t.incoming.updateOne.mock.calls[0]).toEqual([
        { _id: payment._id, status: IncomingStatus.FAILED },
        expect.objectContaining({
          $set: expect.objectContaining({ status: IncomingStatus.RECEIVED, attempts: 0, retriedBy: staffId }),
        }),
      ]);
      expect(t.journals).toHaveLength(0);
      expect(t.caseRepo.updateOne).toHaveBeenCalled();
    });

    it('only a failed payment can be retried', async () => {
      const t = setup();
      t.incoming.updateOne.mockResolvedValue(null);

      await expect(t.service.retryFailed(String(id()), id())).rejects.toThrow('No failed payment');
    });

    it('does nothing when another server claimed it', async () => {
      const t = setup();
      t.setIncoming(null);

      await t.service.processIncoming(id());

      expect(t.journals).toHaveLength(0);
    });
  });

  it('status job: a paid account whose webhook was missed is processed', async () => {
    const t = setup();
    jest.spyOn(t.service, 'processIncoming').mockResolvedValue();
    const request = {
      _id: id(),
      reference: 'PAY-3',
      walletId: t.wallet._id,
      purpose: PaymentPurpose.TOP_UP,
      amount: 5000,
      provider: 'paga',
      expiresAt: new Date(),
    };
    t.paymentRequest.paymentRequestModel.find.mockReturnValue(chain([request]));
    t.adapter.getPaymentRequestStatus.mockResolvedValue({
      status: PaymentRequestProviderStatus.PAID,
      amountPaid: 5000,
    });

    await t.service.checkPendingRequests();

    expect(t.incoming.create).toHaveBeenCalledWith(
      expect.objectContaining({ providerTransactionReference: 'PAY-3', amount: 5000 }),
    );
  });
});
