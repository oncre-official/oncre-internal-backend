import * as crypto from 'crypto';

import { BadGatewayException, BadRequestException, Injectable, Logger } from '@nestjs/common';

import { config } from '@on/config';
import { PAGA_DUPLICATE, PAGA_SUCCESS, PagaService, pagaHash } from '@on/services/paga/service';

import {
  IBank,
  IBankAccountCheck,
  ICreateAccountRequest,
  ICreatePaymentRequest,
  IMoneyRequest,
  IMoneyResult,
  IPayer,
  IPayoutEvent,
  IPayoutRequest,
  IPayoutResult,
  IPaymentRequestAccount,
  IPaymentRequestStatus,
  IProviderAccount,
  IWalletProvider,
  IWalletWebhookEvent,
  PaymentRequestProviderStatus,
  PayoutStatus,
  WalletProviderName,
} from '../type';

/**
 * All the paths and hash orders are here.
 * TODO: paga's docs contradict themselves in a few places, check these on the sandbox once we have keys
 */
const PAGA = {
  createAccount: { path: '/subsidiary-accounts' },
  account: (id: string) => `/subsidiary-accounts/${encodeURIComponent(id)}`,
  balance: (id: string) => `/subsidiary-accounts/${encodeURIComponent(id)}/balance`,
  charge: (id: string) => `/subsidiary-accounts/${encodeURIComponent(id)}/charge`,
  topUp: (id: string) => `/subsidiary-accounts/${encodeURIComponent(id)}/top-up`,
  paymentRequest: '/paymentRequest',
  status: '/status',
  // funding webhooks list their hash fields in x-paga-hash-v3-parameters, this is just the fallback
  fundingHashFields: ['transactionReference', 'transactionDate', 'amount', 'accountNumber', 'timestamp'],
  // charge/top-up confirmations, hash is in the body
  operationHashFields: ['externalReferenceNumber', 'transactionDate', 'amount', 'accountNumber'],
};

// paga formats this with 2 decimals for the callback hash, and leaves it out when it's null
function hashMoney(value: unknown): string {
  if (value === null || value === undefined || value === '') return '';

  const amount = Number(value);
  return Number.isFinite(amount) ? amount.toFixed(2) : '';
}

// paga wants UTC with no ms and no Z, like 2026-11-10T15:35:00
function pagaDate(date: Date): string {
  return date.toISOString().slice(0, 19);
}

function sameHash(given: unknown, expected: string): boolean {
  const value = typeof given === 'string' ? given.toLowerCase() : '';

  return value.length === expected.length && crypto.timingSafeEqual(Buffer.from(value), Buffer.from(expected));
}

// business API response codes, from paga's error codes page.
// 0 is success, 3 pending. -1/105 mean we don't know, 135 means paga has no record yet.
// TODO: check these on the sandbox, the docs don't say a failed code means no money moved
const PAYOUT_FAILED = new Set([
  -9, -8, -4, -3, -2, 2, 4, 101, 103, 104, 106, 107, 108, 109, 110, 111, 112, 113, 114, 115, 116, 117, 118, 119, 120,
  121, 122, 123, 124, 125, 126, 127, 128, 129, 130, 131, 132, 133, 134, 136, 137, 138, 139, 140,
]);
// on a status check the other failed codes can be about the lookup itself (auth, service down),
// so only these mean the transfer failed
const PAYOUT_FAILED_ON_STATUS = new Set([4, 101, 103, 107, 114, 115, 133, 136, 137, 138, 139]);
// paga wallet "bank" for paga account numbers
const PAGA_WALLET_BANK = 'AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA';

// 0 on depositToBank only means accepted, the transfer finishes later
function payoutStatusFor(code: number, zeroMeansDone: boolean): PayoutStatus {
  if (code === 0) return zeroMeansDone ? PayoutStatus.COMPLETED : PayoutStatus.PENDING;
  if (code === 3) return PayoutStatus.PENDING;
  if (code === 135) return PayoutStatus.NOT_FOUND;
  if (PAYOUT_FAILED.has(code)) return PayoutStatus.FAILED;

  return PayoutStatus.UNKNOWN;
}

// business API wants amounts as a string like "5000.00", the hash uses the same string
function nairaString(kobo: number): string {
  return (Math.round(kobo) / 100).toFixed(2);
}

function responseCode(reply: any): number {
  const code = reply?.responseCode;

  return code === undefined || code === null || code === '' ? -1 : Number(code);
}

function toKobo(value: unknown): number {
  const amount = Number(value);

  return Number.isFinite(amount) ? Math.round(amount * 100) : 0;
}

function toNaira(kobo: number): number {
  return Math.round(kobo) / 100;
}

function statusCode(reply: any): number {
  const code = reply?.statusCode ?? reply?.data?.statusCode;

  return code === undefined || code === null ? -1 : Number(code);
}

function newReference(prefix: string): string {
  return `${prefix}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
}

function readAccount(reply: any, fallbackReference: string): IProviderAccount | null {
  const record = reply?.data ?? reply;
  const accountNumber = record?.accountNumber;
  if (!accountNumber) return null;

  return {
    accountReference: record.accountReference ?? fallbackReference,
    accountNumber: String(accountNumber),
    accountName: record.accountName ?? '',
    bankName: record.bankName ?? 'Paga',
  };
}

// the docs say transactionReference can be null. without a reference every such payment would look
// like the same one and only the first gets credited, so fall back to the signed fields
function fundingReference(body: any): string {
  const reference = [body.fundingTransactionReference, body.transactionReference, body.fundingPaymentReference].find(
    (value) => value !== undefined && value !== null && String(value).trim() !== '',
  );
  if (reference !== undefined) return String(reference);

  return `FUND-${String(body.accountNumber)}-${String(body.transactionDate)}-${String(body.amount)}`;
}

function readPayer(details: any): IPayer | undefined {
  if (!details) return undefined;

  return {
    name: details.payerName ?? details.name,
    bankName: details.payerBankName ?? details.bankName,
    accountNumber: details.payerBankAccountNumber ?? details.payerAccountNumber ?? details.accountNumber,
  };
}

// callback event, state, or a status code, whichever paga gives us
const STATE: Record<string, PaymentRequestProviderStatus> = {
  PAYMENT_COMPLETE: PaymentRequestProviderStatus.PAID,
  CONSUMED: PaymentRequestProviderStatus.PAID,
  CHARGEABLE: PaymentRequestProviderStatus.PAID,
  PAYMENT_REQUEST_EXPIRED: PaymentRequestProviderStatus.EXPIRED,
  EXPIRED: PaymentRequestProviderStatus.EXPIRED,
  CANCELLED: PaymentRequestProviderStatus.CANCELLED,
};

// /status puts the payment's own state in data.statusCode
const STATUS_CODE: Record<string, PaymentRequestProviderStatus> = {
  '0': PaymentRequestProviderStatus.PAID,
  '-2': PaymentRequestProviderStatus.EXPIRED,
  '-3': PaymentRequestProviderStatus.CANCELLED,
};

function callbackStatus(body: any): PaymentRequestProviderStatus {
  return (
    STATE[String(body.event ?? '').toUpperCase()] ??
    STATE[String(body.state ?? '').toUpperCase()] ??
    (String(body.statusCode) === '-2' || String(body.statusCode) === '-3'
      ? STATUS_CODE[String(body.statusCode)]
      : PaymentRequestProviderStatus.PENDING)
  );
}

@Injectable()
export class PagaWalletAdapter implements IWalletProvider {
  readonly name = WalletProviderName.PAGA;

  private readonly logger = new Logger(PagaWalletAdapter.name);

  constructor(private readonly paga: PagaService) {}

  isConfigured(): boolean {
    return this.paga.isConfigured();
  }

  // subsidiary account with its own balance, so no autoSweep
  async createAccount(request: ICreateAccountRequest): Promise<IProviderAccount> {
    const body = {
      referenceNumber: request.referenceNumber,
      accountReference: request.accountReference,
      accountName: request.accountName,
      firstName: request.firstName,
      lastName: request.lastName,
      phoneNumber: request.phoneNumber,
      ...(request.email ? { email: request.email } : {}),
      ...(request.bvn ? { iifiNumber: request.bvn } : {}),
    };

    const reply = await this.paga.request(
      'POST',
      PAGA.createAccount.path,
      [
        request.referenceNumber,
        request.accountReference,
        request.bvn,
        '', // autoSweep.bankPublicId
        '', // autoSweep.destination
        '', // autoSweep.accountNumber
        '', // callbackUrl (global callback set on the Paga dashboard)
      ],
      body,
    );

    const account = statusCode(reply) === PAGA_SUCCESS ? readAccount(reply, request.accountReference) : null;
    if (!account) {
      throw new BadGatewayException(
        `Paga could not create the account: ${reply?.statusMessage ?? reply?.message ?? 'unknown error'}`,
      );
    }

    return account;
  }

  async findAccount(accountReference: string): Promise<IProviderAccount | null> {
    const referenceNumber = newReference('ACC');
    const reply = await this.paga.request(
      'GET',
      `${PAGA.account(accountReference)}?referenceNumber=${referenceNumber}`,
      [referenceNumber, accountReference],
    );

    return statusCode(reply) === PAGA_SUCCESS ? readAccount(reply, accountReference) : null;
  }

  async getBalance(accountReference: string): Promise<number> {
    const referenceNumber = newReference('BAL');
    const reply = await this.paga.request(
      'GET',
      `${PAGA.balance(accountReference)}?referenceNumber=${referenceNumber}`,
      [referenceNumber, accountReference],
    );

    if (statusCode(reply) !== PAGA_SUCCESS) {
      throw new BadGatewayException(`Paga balance check failed: ${reply?.statusMessage ?? 'unknown error'}`);
    }

    const record = reply?.data ?? reply;
    return toKobo(record?.availableBalance ?? record?.balance ?? record?.totalBalance);
  }

  async topUp(request: IMoneyRequest): Promise<IMoneyResult> {
    return await this.move(PAGA.topUp(request.accountReference), request);
  }

  async charge(request: IMoneyRequest): Promise<IMoneyResult> {
    return await this.move(PAGA.charge(request.accountReference), request);
  }

  async createPaymentRequest(request: ICreatePaymentRequest): Promise<IPaymentRequestAccount> {
    const amount = toNaira(request.amount);
    const payerShare = Math.min(Math.max(config.paga.payerFeeShare, 0), 1);
    const body = {
      referenceNumber: request.referenceNumber,
      amount,
      currency: 'NGN',
      payer: { name: request.payerName, ...(request.payerPhone ? { phoneNumber: request.payerPhone } : {}) },
      payee: { name: request.payeeName },
      expiryDateTimeUTC: pagaDate(request.expiresAt),
      isSuppressMessages: true,
      payerCollectionFeeShare: payerShare,
      payeeCollectionFeeShare: Number((1 - payerShare).toFixed(2)),
      isAllowPartialPayments: false,
      isAllowOverPayments: false,
      callBackUrl: request.callbackUrl,
      paymentMethods: ['BANK_TRANSFER'],
    };

    const reply = await this.paga.request(
      'POST',
      PAGA.paymentRequest,
      [
        request.referenceNumber,
        amount,
        'NGN',
        request.payerPhone,
        '', // payer.email
        '', // payee.accountNumber
        '', // payee.phoneNumber
        '', // payee.bankId
        '', // payee.bankAccountNumber
      ],
      body,
    );

    const methods: any[] = reply?.paymentMethods ?? reply?.data?.paymentMethods ?? [];
    const transfer = methods.find((method) => method?.name === 'BANK_TRANSFER' || method?.properties?.AccountNumber);
    const accountNumber = transfer?.properties?.AccountNumber ?? transfer?.properties?.accountNumber;

    if (statusCode(reply) !== PAGA_SUCCESS || !accountNumber) {
      this.logger.error(`Paga payment request failed for ${request.referenceNumber}: ${reply?.statusMessage}`);
      throw new BadGatewayException('Unable to generate a payment account right now. Please try again.');
    }

    return {
      accountNumber: String(accountNumber),
      bankName: transfer?.properties?.bankName ?? transfer?.properties?.BankName ?? reply?.bankName ?? 'Paga',
      accountName: transfer?.properties?.AccountName ?? transfer?.properties?.accountName,
      expiresAt: reply?.expiryDateTimeUTC
        ? new Date(`${String(reply.expiryDateTimeUTC).replace(/Z$/, '')}Z`)
        : request.expiresAt,
    };
  }

  async getPaymentRequestStatus(referenceNumber: string): Promise<IPaymentRequestStatus> {
    const reply = await this.paga.request('POST', PAGA.status, [referenceNumber], { referenceNumber });

    // outer statusCode only says the lookup worked, the payment's own code is in data.statusCode
    if (statusCode(reply) !== PAGA_SUCCESS) {
      throw new BadGatewayException(`Paga status check failed: ${reply?.statusMessage ?? 'unknown error'}`);
    }
    const data = reply?.data ?? {};

    return {
      status: STATUS_CODE[String(data.statusCode)] ?? PaymentRequestProviderStatus.PENDING,
      amountPaid: data.totalPaymentAmount !== undefined ? toKobo(data.totalPaymentAmount) : undefined,
      providerTransactionReference: data.transactionReference ?? data.referenceNumber ?? referenceNumber,
      payer: readPayer(data.fundingDetails ?? data.payerDetails),
    };
  }

  parseWebhook(headers: Record<string, any>, body: any): IWalletWebhookEvent | null {
    // if there's no hash key we can't verify anything, so reject
    const hashKey = config.paga.hashKey;
    if (!hashKey || !body || typeof body !== 'object') return null;

    // confirmation of our own charge/top-up. nothing to do, the ledger already has it
    if (String(body.event ?? '').startsWith('SUBSIDIARY_ACCOUNT_')) {
      const expected = pagaHash(
        PAGA.operationHashFields.map((field) => body[field]),
        hashKey,
      );

      return sameHash(body.hash, expected) ? { kind: 'ignored' } : null;
    }

    // webhook for a generated account
    if (body.externalReferenceNumber !== undefined && body.notificationId !== undefined) {
      const expected = pagaHash(
        [
          body.notificationId,
          body.statusCode,
          body.externalReferenceNumber,
          body.state,
          hashMoney(body.outstandingBalance),
        ],
        hashKey,
      );
      if (!sameHash(body.hash ?? headers['hash'], expected)) return null;

      const amount = body.paymentAmount ?? body.cumulativePaymentAmount ?? body.amount;
      const fee = body.collectionFee ?? body.fee;

      return {
        kind: 'payment_request',
        referenceNumber: String(body.externalReferenceNumber),
        status: callbackStatus(body),
        amount: amount !== undefined && amount !== null ? toKobo(amount) : undefined,
        fee: fee !== undefined && fee !== null ? toKobo(fee) : undefined,
        providerTransactionReference: String(body.transactionReference ?? body.notificationId),
        payer: readPayer(body.fundingDetails ?? body.payerDetails),
      };
    }

    // webhook for a merchant's own account
    const listed = String(headers['x-paga-hash-v3-parameters'] ?? '')
      .split(',')
      .map((field) => field.trim())
      .filter(Boolean);
    const fields = listed.length ? listed : PAGA.fundingHashFields;
    const expected = pagaHash(
      fields.map((field) => body[field]),
      hashKey,
    );
    if (!sameHash(headers['x-paga-hash-v3'], expected)) return null;

    // confirmations for our own charge/top-up have externalReferenceNumber, skip them
    if (body.externalReferenceNumber !== undefined || Number(body.statusCode) !== PAGA_SUCCESS || !body.accountNumber) {
      return { kind: 'ignored' };
    }

    return {
      kind: 'account_funding',
      accountNumber: String(body.accountNumber),
      amount: toKobo(body.amount),
      fee: toKobo(body.clearingFeeAmount ?? 0),
      providerTransactionReference: fundingReference(body),
      payer: readPayer(body.payerDetails),
      narration: body.narration,
    };
  }

  private async move(path: string, request: IMoneyRequest): Promise<IMoneyResult> {
    const amount = toNaira(request.amount);
    const reply = await this.paga.request('POST', path, [request.referenceNumber, amount, 'NGN', request.narration], {
      referenceNumber: request.referenceNumber,
      amount,
      currency: 'NGN',
      narration: request.narration,
    });

    const code = statusCode(reply);
    if (code === PAGA_SUCCESS || code === PAGA_DUPLICATE) {
      // paga's docs don't show a fee on these, so only use one if it's actually there
      const fee = Number(reply?.fee ?? reply?.data?.fee ?? reply?.transactionFee ?? 0);

      return {
        ok: true,
        duplicate: code === PAGA_DUPLICATE,
        providerReference: reply?.transactionId ?? reply?.transactionReference ?? reply?.data?.transactionId,
        ...(fee > 0 ? { fee: toKobo(fee) } : {}),
      };
    }

    return {
      ok: false,
      duplicate: false,
      // -1 is a system error (or no code at all), 1 is still in process
      ...(code === -1 || code === 1 ? { uncertain: true } : {}),
      failureReason: reply?.statusMessage ?? reply?.message ?? `status ${code}`,
    };
  }

  async listBanks(): Promise<IBank[]> {
    const referenceNumber = newReference('BANKS');
    const reply = await this.paga.businessRequest('getBanks', [referenceNumber], { referenceNumber });

    if (responseCode(reply) !== 0 || !Array.isArray(reply?.banks)) {
      throw new BadGatewayException(`Paga bank list failed: ${reply?.message ?? 'unknown error'}`);
    }

    return reply.banks
      .filter((bank: any) => bank?.uuid && bank?.name && bank.uuid !== PAGA_WALLET_BANK)
      .map((bank: any) => ({ id: String(bank.uuid), name: String(bank.name) }));
  }

  async checkBankAccount(bankId: string, accountNumber: string, amount: number): Promise<IBankAccountCheck> {
    const referenceNumber = newReference('NAME');
    const value = nairaString(amount);
    const reply = await this.paga.businessRequest(
      'validateDepositToBank',
      [referenceNumber, value, bankId, accountNumber],
      {
        referenceNumber,
        amount: value,
        currency: 'NGN',
        destinationBankUUID: bankId,
        destinationBankAccountNumber: accountNumber,
      },
    );

    const accountName = reply?.destinationAccountHolderNameAtBank;
    if (responseCode(reply) !== 0 || !accountName) {
      throw new BadRequestException("We couldn't find this bank account. Check the bank and account number.");
    }

    return { accountName: String(accountName).trim(), fee: toKobo(reply.fee ?? 0) + toKobo(reply.vat ?? 0) };
  }

  async payout(request: IPayoutRequest): Promise<IPayoutResult> {
    const value = nairaString(request.amount);
    const reply = await this.paga.businessRequest(
      'depositToBank',
      [request.referenceNumber, value, request.bankId, request.accountNumber],
      {
        referenceNumber: request.referenceNumber,
        amount: value,
        currency: 'NGN',
        destinationBankUUID: request.bankId,
        destinationBankAccountNumber: request.accountNumber,
        recipientName: request.recipientName,
        remarks: request.narration,
        statusCallbackUrl: request.callbackUrl,
        suppressRecipientMessage: true,
      },
    );

    const code = responseCode(reply);

    return {
      status: payoutStatusFor(code, false),
      providerReference: reply?.transactionId ? String(reply.transactionId) : undefined,
      ...(reply?.fee !== undefined ? { fee: toKobo(reply.fee ?? 0) + toKobo(reply.vat ?? 0) } : {}),
      ...(code !== 0 ? { failureReason: reply?.message ?? `code ${code}` } : {}),
    };
  }

  async getPayoutStatus(referenceNumber: string): Promise<IPayoutResult> {
    const reply = await this.paga.businessRequest('transactionStatus', [referenceNumber], { referenceNumber });
    const code = responseCode(reply);
    const status = payoutStatusFor(code, true);

    return {
      status: status === PayoutStatus.FAILED && !PAYOUT_FAILED_ON_STATUS.has(code) ? PayoutStatus.UNKNOWN : status,
      providerReference: reply?.transactionId ? String(reply.transactionId) : undefined,
      ...(reply?.fee !== undefined && reply?.fee !== null ? { fee: toKobo(reply.fee) } : {}),
      ...(code !== 0 ? { failureReason: reply?.message ?? `code ${code}` } : {}),
    };
  }

  // values are hashed exactly as paga sent them
  parsePayoutWebhook(headers: Record<string, any>, body: any): IPayoutEvent | null {
    const hashKey = config.paga.hashKey;
    if (!hashKey || !body || typeof body !== 'object' || !body.referenceNumber) return null;

    const listed = String(headers['x-paga-hash-parameters'] ?? '')
      .split(',')
      .map((field) => field.trim())
      .filter((field) => field && field !== 'hashKey');
    const fields = listed.length
      ? listed
      : ['referenceNumber', 'transactionDate', 'transactionId', 'amount', 'sessionId'];
    const expected = pagaHash(
      fields.map((field) => body[field]),
      hashKey,
    );
    if (!sameHash(headers['x-paga-hash'], expected)) return null;

    const code = responseCode(body);

    return {
      referenceNumber: String(body.referenceNumber),
      status: payoutStatusFor(code, true),
      providerReference: body.transactionId ? String(body.transactionId) : undefined,
      fee: toKobo(body.fee ?? 0) + toKobo(body.vat ?? 0),
      ...(code !== 0 ? { failureReason: body.message ?? `code ${code}` } : {}),
    };
  }
}
