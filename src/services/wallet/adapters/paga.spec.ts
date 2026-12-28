import { pagaHash } from '@on/services/paga/service';

import { PaymentRequestProviderStatus, PayoutStatus } from '../type';

import { PagaWalletAdapter } from './paga';

jest.mock('@on/config', () => ({ config: { paga: { hashKey: 'hash-key', payerFeeShare: 0 } } }));

function setup(reply: unknown = {}) {
  const paga = {
    isConfigured: () => true,
    request: jest.fn().mockResolvedValue(reply),
    businessRequest: jest.fn().mockResolvedValue(reply),
  };

  return { adapter: new PagaWalletAdapter(paga as any), paga };
}

describe('PagaWalletAdapter', () => {
  describe('webhooks', () => {
    // shape from paga's "handle the callback" docs
    const paymentNotice = {
      event: 'PAYMENT_COMPLETE',
      notificationId: 'N1',
      statusCode: '0',
      externalReferenceNumber: 'PAY-1',
      state: 'CONSUMED',
      outstandingBalance: 0,
      paymentAmount: 100000,
      collectionFee: 0,
      transactionReference: 'TX-1',
      fundingDetails: { payerName: 'CHIDI OKEKE', payerAccountNumber: '0123456789' },
    };

    it('accepts a correctly signed payment notice (outstandingBalance hashed with 2 decimals)', () => {
      const { adapter } = setup();
      const hash = pagaHash(['N1', '0', 'PAY-1', 'CONSUMED', '0.00'], 'hash-key');

      expect(adapter.parseWebhook({}, { ...paymentNotice, hash })).toEqual({
        kind: 'payment_request',
        referenceNumber: 'PAY-1',
        status: PaymentRequestProviderStatus.PAID,
        amount: 10_000_000,
        fee: 0,
        providerTransactionReference: 'TX-1',
        payer: { name: 'CHIDI OKEKE', bankName: undefined, accountNumber: '0123456789' },
      });
    });

    it('reads an expired payment request', () => {
      const { adapter } = setup();
      const body = {
        ...paymentNotice,
        event: 'PAYMENT_REQUEST_EXPIRED',
        statusCode: '-2',
        state: 'EXPIRED',
        outstandingBalance: null,
      };
      const hash = pagaHash(['N1', '-2', 'PAY-1', 'EXPIRED', ''], 'hash-key');

      expect(adapter.parseWebhook({}, { ...body, hash })).toMatchObject({
        status: PaymentRequestProviderStatus.EXPIRED,
      });
    });

    it('verifies and ignores subsidiary charge/top-up callbacks', () => {
      const { adapter } = setup();
      const body = {
        event: 'SUBSIDIARY_ACCOUNT_CHARGE_COMPLETE',
        notificationId: 'N9',
        externalReferenceNumber: 'IN-1-COMM',
        transactionDate: '2026-11-25T10:00:00Z',
        amount: '1,000.00',
        accountNumber: '2040000007',
      };
      const hash = pagaHash(['IN-1-COMM', '2026-11-25T10:00:00Z', '1,000.00', '2040000007'], 'hash-key');

      expect(adapter.parseWebhook({}, { ...body, hash })).toEqual({ kind: 'ignored' });
      expect(adapter.parseWebhook({}, { ...body, hash: 'abc' })).toBeNull();
    });

    it('rejects a wrong or missing signature', () => {
      const { adapter } = setup();

      expect(adapter.parseWebhook({}, { ...paymentNotice, hash: 'abc' })).toBeNull();
      expect(adapter.parseWebhook({}, paymentNotice)).toBeNull();
      expect(adapter.parseWebhook({ 'x-paga-hash-v3': 'abc' }, { accountNumber: '1', amount: 1 })).toBeNull();
    });

    it('reads funding of a permanent account, using the fields Paga lists in the header', () => {
      const { adapter } = setup();
      const body = {
        statusCode: '0',
        transactionReference: 'TX-2',
        fundingTransactionReference: 'F-2',
        transactionDate: '2026-11-25T10:00:00Z',
        accountNumber: '2040000007',
        amount: '20000.00',
        clearingFeeAmount: '50.00',
        payerDetails: { payerName: 'EMEKA OBI', payerBankName: 'GTBank', payerBankAccountNumber: '0011223344' },
      };
      const fields = ['transactionReference', 'transactionDate', 'amount', 'accountNumber'];
      const headers = {
        'x-paga-hash-v3': pagaHash(
          fields.map((field) => (body as any)[field]),
          'hash-key',
        ),
        'x-paga-hash-v3-parameters': fields.join(','),
      };

      expect(adapter.parseWebhook(headers, body)).toEqual({
        kind: 'account_funding',
        accountNumber: '2040000007',
        amount: 2_000_000,
        fee: 5000,
        providerTransactionReference: 'F-2',
        payer: { name: 'EMEKA OBI', bankName: 'GTBank', accountNumber: '0011223344' },
        narration: undefined,
      });
    });

    it('funding with no reference still gets its own id (transactionReference can be null)', () => {
      const { adapter } = setup();
      const body = {
        statusCode: '0',
        transactionReference: null,
        fundingTransactionReference: null,
        transactionDate: '2026-12-08T10:00:00.000',
        accountNumber: '2040000007',
        amount: 5000,
      };
      const fields = ['transactionReference', 'transactionDate', 'amount', 'accountNumber'];
      const signed = (payload: Record<string, unknown>) => ({
        'x-paga-hash-v3': pagaHash(
          fields.map((field) => payload[field]),
          'hash-key',
        ),
        'x-paga-hash-v3-parameters': fields.join(','),
      });
      const second = { ...body, transactionDate: '2026-12-08T10:05:00.000' };

      const first = adapter.parseWebhook(signed(body), body) as any;
      const other = adapter.parseWebhook(signed(second), second) as any;

      expect(first.providerTransactionReference).toBe('FUND-2040000007-2026-12-08T10:00:00.000-5000');
      expect(first.providerTransactionReference).not.toBe(other.providerTransactionReference);
      expect(first.providerTransactionReference).not.toContain('undefined');
    });

    it('trusts nothing while PAGA_HASH_KEY is not set', () => {
      const { config } = jest.requireMock('@on/config');
      const { adapter } = setup();
      const hash = pagaHash(['N1', '0', 'PAY-1', 'PAYMENT_COMPLETE', '0'], '');

      config.paga.hashKey = undefined;
      try {
        expect(adapter.parseWebhook({}, { ...paymentNotice, hash })).toBeNull();
      } finally {
        config.paga.hashKey = 'hash-key';
      }
    });

    it('ignores confirmations of our own charge/top-up', () => {
      const { adapter } = setup();
      const body = {
        externalReferenceNumber: 'IN-1-COMM',
        transactionDate: 'd',
        amount: '1',
        accountNumber: '2040000007',
      };
      const fields = ['externalReferenceNumber', 'transactionDate', 'amount', 'accountNumber'];
      const headers = {
        'x-paga-hash-v3': pagaHash(
          fields.map((field) => (body as any)[field]),
          'hash-key',
        ),
        'x-paga-hash-v3-parameters': fields.join(','),
      };

      expect(adapter.parseWebhook(headers, body)).toEqual({ kind: 'ignored' });
    });
  });

  it('createAccount sends the BVN and returns the account number', async () => {
    const { adapter, paga } = setup({ statusCode: 0, accountNumber: '2040000007', accountName: 'ONCRE/MAMA AMAKA' });

    const account = await adapter.createAccount({
      referenceNumber: 'R1',
      accountReference: 'ONCRE-MER-00007',
      accountName: 'ONCRE/MAMA AMAKA',
      firstName: 'CHINEDU',
      lastName: 'OKAFOR',
      phoneNumber: '08012345678',
      bvn: '22123456789',
    });

    expect(account).toEqual({
      accountReference: 'ONCRE-MER-00007',
      accountNumber: '2040000007',
      accountName: 'ONCRE/MAMA AMAKA',
      bankName: 'Paga',
    });
    const [method, path, hashValues, body] = paga.request.mock.calls[0];
    expect([method, path]).toEqual(['POST', '/subsidiary-accounts']);
    expect(hashValues.slice(0, 3)).toEqual(['R1', 'ONCRE-MER-00007', '22123456789']);
    expect(body.iifiNumber).toBe('22123456789');
  });

  it('createAccount failure throws', async () => {
    const { adapter } = setup({ statusCode: 1, statusMessage: 'Invalid BVN' });

    await expect(
      adapter.createAccount({
        referenceNumber: 'R1',
        accountReference: 'ONCRE-X-000001',
        accountName: 'X',
        firstName: 'A',
        lastName: 'B',
        phoneNumber: '0801',
      }),
    ).rejects.toThrow('Invalid BVN');
  });

  it('a reused reference (102) means the money already moved: ok, no double move', async () => {
    const { adapter } = setup({ statusCode: 102 });

    await expect(
      adapter.charge({ referenceNumber: 'IN-1-COMM', accountReference: 'ONCRE-X', amount: 1_500_000, narration: 'c' }),
    ).resolves.toEqual({ ok: true, duplicate: true, providerReference: undefined });
  });

  it('top-up sends naira, not kobo', async () => {
    const { adapter, paga } = setup({ statusCode: 0 });

    await adapter.topUp({
      referenceNumber: 'IN-1-TOPUP',
      accountReference: 'ONCRE-X',
      amount: 10_000_000,
      narration: 'n',
    });

    expect(paga.request.mock.calls[0][3]).toMatchObject({ amount: 100000, currency: 'NGN' });
    expect(paga.request.mock.calls[0][1]).toBe('/subsidiary-accounts/ONCRE-X/top-up');
  });

  it('payment request: 30-minute expiry, no part/over payments, silent, account number read back', async () => {
    const { adapter, paga } = setup({
      statusCode: 0,
      paymentMethods: [{ name: 'BANK_TRANSFER', properties: { AccountNumber: '9990001111', BankName: 'Paga' } }],
    });
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000);

    const account = await adapter.createPaymentRequest({
      referenceNumber: 'PAY-1',
      amount: 10_000_000,
      expiresAt,
      payerName: 'CHIDI OKEKE',
      payeeName: 'ONCRE/MAMA AMAKA',
      callbackUrl: 'https://api.test/api/v1/webhooks/paga',
    });

    const body = paga.request.mock.calls[0][3];
    expect(body).toMatchObject({
      amount: 100000,
      expiryDateTimeUTC: expiresAt.toISOString().slice(0, 19),
      isAllowPartialPayments: false,
      isAllowOverPayments: false,
      isSuppressMessages: true,
      payerCollectionFeeShare: 0,
      payeeCollectionFeeShare: 1,
      paymentMethods: ['BANK_TRANSFER'],
    });
    expect(account).toMatchObject({ accountNumber: '9990001111', bankName: 'Paga' });
  });

  it('balance is returned in kobo', async () => {
    const { adapter } = setup({ statusCode: 0, data: { availableBalance: 85000.5 } });

    await expect(adapter.getBalance('ONCRE-X')).resolves.toBe(8_500_050);
  });

  it('status reads data.statusCode (0 paid, -2 expired), not the outer status code', async () => {
    await expect(
      setup({ statusCode: '0', data: { statusCode: '0', totalPaymentAmount: 500 } }).adapter.getPaymentRequestStatus(
        'PAY-1',
      ),
    ).resolves.toMatchObject({ status: PaymentRequestProviderStatus.PAID, amountPaid: 50_000 });
    await expect(
      setup({ statusCode: '0', data: { statusCode: '-2' } }).adapter.getPaymentRequestStatus('PAY-1'),
    ).resolves.toMatchObject({ status: PaymentRequestProviderStatus.EXPIRED });
    await expect(
      setup({ statusCode: '0', data: { statusCode: '1' } }).adapter.getPaymentRequestStatus('PAY-1'),
    ).resolves.toMatchObject({ status: PaymentRequestProviderStatus.PENDING });
  });

  it('charge and top-up hash referenceNumber + amount + currency + narration', async () => {
    const { adapter, paga } = setup({ statusCode: '0', transactionId: 'T-9' });

    await expect(
      adapter.charge({ referenceNumber: 'IN-1-COMM', accountReference: 'ONCRE-X', amount: 1_500_000, narration: 'c' }),
    ).resolves.toMatchObject({ ok: true, providerReference: 'T-9' });
    expect(paga.request.mock.calls[0][2]).toEqual(['IN-1-COMM', 15000, 'NGN', 'c']);
  });

  describe('payouts (business API)', () => {
    it('bank account check: name and fee + vat in kobo', async () => {
      const { adapter, paga } = setup({
        responseCode: 0,
        destinationAccountHolderNameAtBank: ' OKAFOR CHINEDU ',
        fee: 50,
        vat: 3.75,
      });

      await expect(adapter.checkBankAccount('bank-1', '0123456789', 5_000_000)).resolves.toEqual({
        accountName: 'OKAFOR CHINEDU',
        fee: 5375,
      });
      const [path, hashValues, body] = paga.businessRequest.mock.calls[0];
      expect(path).toBe('validateDepositToBank');
      expect(hashValues.slice(1)).toEqual(['50000.00', 'bank-1', '0123456789']);
      expect(body).toMatchObject({ amount: '50000.00', destinationBankUUID: 'bank-1' });
    });

    it('bank account check: unknown account is a clear error', async () => {
      const { adapter } = setup({ responseCode: 4, message: 'Invalid account' });

      await expect(adapter.checkBankAccount('bank-1', '0123456789', 100)).rejects.toThrow(
        "couldn't find this bank account",
      );
    });

    it('payout hashes referenceNumber + amount + bank + account, 0 only means accepted', async () => {
      const { adapter, paga } = setup({ responseCode: 0, transactionId: 'RP658' });

      await expect(
        adapter.payout({
          referenceNumber: 'WD-1',
          amount: 5_000_000,
          bankId: 'bank-1',
          accountNumber: '0123456789',
          recipientName: 'OKAFOR CHINEDU',
          narration: 'x',
          callbackUrl: 'https://api.test/cb',
        }),
      ).resolves.toMatchObject({ status: PayoutStatus.PENDING, providerReference: 'RP658' });
      expect(paga.businessRequest.mock.calls[0][0]).toBe('depositToBank');
      expect(paga.businessRequest.mock.calls[0][1]).toEqual(['WD-1', '50000.00', 'bank-1', '0123456789']);
      expect(paga.businessRequest.mock.calls[0][2]).toMatchObject({ statusCallbackUrl: 'https://api.test/cb' });
    });

    it.each([
      [0, PayoutStatus.COMPLETED],
      [3, PayoutStatus.PENDING],
      [135, PayoutStatus.NOT_FOUND],
      [105, PayoutStatus.UNKNOWN],
      [-1, PayoutStatus.UNKNOWN],
      [999, PayoutStatus.UNKNOWN],
      [139, PayoutStatus.FAILED],
      [107, PayoutStatus.FAILED],
      // about the lookup, not the transfer
      [106, PayoutStatus.UNKNOWN],
      [-2, PayoutStatus.UNKNOWN],
    ])('status code %s -> %s', async (code, status) => {
      const { adapter } = setup({ responseCode: code });

      await expect(adapter.getPayoutStatus('WD-1')).resolves.toMatchObject({ status });
    });

    it('payout callback: verified with x-paga-hash using the values exactly as sent', () => {
      const { adapter } = setup();
      const body = {
        responseCode: 0,
        referenceNumber: 'WD-1',
        transactionId: 'RP658',
        transactionDate: '2026-11-03 11:02:25.56',
        amount: '5000.0',
        sessionId: '100002261103110226001406467019',
        fee: 53.75,
        vat: 3.75,
      };
      const hash = pagaHash(
        ['WD-1', '2026-11-03 11:02:25.56', 'RP658', '5000.0', '100002261103110226001406467019'],
        'hash-key',
      );

      expect(adapter.parsePayoutWebhook({ 'x-paga-hash': hash }, body)).toEqual({
        referenceNumber: 'WD-1',
        status: PayoutStatus.COMPLETED,
        providerReference: 'RP658',
        fee: 5750,
      });
      expect(adapter.parsePayoutWebhook({ 'x-paga-hash': 'abc' }, body)).toBeNull();
    });
  });
});
