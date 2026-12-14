import { INamedProvider } from '../registry';

export enum WalletProviderName {
  PAGA = 'paga',
}

// amounts are in kobo

export interface ICreateAccountRequest {
  // has to be new every call
  referenceNumber: string;
  // our fixed id for the account, 11 to 30 chars
  accountReference: string;
  accountName: string;
  firstName: string;
  lastName: string;
  phoneNumber: string;
  email?: string;
  bvn?: string;
}

export interface IProviderAccount {
  accountReference: string;
  accountNumber: string;
  accountName: string;
  bankName: string;
}

// moving money between oncre's paga balance and a merchant account
export interface IMoneyRequest {
  referenceNumber: string;
  accountReference: string;
  amount: number;
  narration: string;
}

export interface IMoneyResult {
  // false if paga refused it
  ok: boolean;
  // reference was used before, so it already went through
  duplicate: boolean;
  // not ok, but it might still have gone through. retry with the same reference
  uncertain?: boolean;
  providerReference?: string;
  failureReason?: string;
  // what paga took for this move, kobo. only when paga tells us
  fee?: number;
}

// one-time account for one payment
export interface ICreatePaymentRequest {
  referenceNumber: string;
  amount: number;
  expiresAt: Date;
  payerName: string;
  payerPhone?: string;
  payeeName: string;
  callbackUrl: string;
}

export interface IPaymentRequestAccount {
  accountNumber: string;
  bankName: string;
  accountName?: string;
  expiresAt: Date;
}

export enum PaymentRequestProviderStatus {
  PENDING = 'pending',
  PAID = 'paid',
  EXPIRED = 'expired',
  CANCELLED = 'cancelled',
}

export interface IPayer {
  name?: string;
  bankName?: string;
  accountNumber?: string;
}

export interface IPaymentRequestStatus {
  status: PaymentRequestProviderStatus;
  amountPaid?: number;
  providerTransactionReference?: string;
  payer?: IPayer;
}

export type IWalletWebhookEvent =
  | {
      kind: 'payment_request';
      referenceNumber: string;
      status: PaymentRequestProviderStatus;
      amount?: number;
      fee?: number;
      providerTransactionReference: string;
      payer?: IPayer;
    }
  | {
      // transfer straight to the merchant's account
      kind: 'account_funding';
      accountNumber: string;
      amount: number;
      fee: number;
      providerTransactionReference: string;
      payer?: IPayer;
      narration?: string;
    }
  // valid but nothing to do, like a confirmation of our own charge
  | { kind: 'ignored' };

export interface IBank {
  id: string;
  name: string;
}

export interface IBankAccountCheck {
  // name on the account at the bank
  accountName: string;
  // bank charge for sending this amount, fee + vat, in kobo
  fee: number;
}

export interface IPayoutRequest {
  // same one on every retry, the provider uses it to stop double payouts
  referenceNumber: string;
  amount: number;
  bankId: string;
  accountNumber: string;
  recipientName: string;
  narration: string;
  callbackUrl: string;
}

export enum PayoutStatus {
  // accepted or still going, wait for the webhook or check again
  PENDING = 'pending',
  COMPLETED = 'completed',
  // the provider says it failed, safe to give the money back
  FAILED = 'failed',
  // timeout, duplicate or unknown code. check the status before doing anything else
  UNKNOWN = 'unknown',
  // provider has no record of it, resend with the same reference
  NOT_FOUND = 'not_found',
}

export interface IPayoutResult {
  status: PayoutStatus;
  providerReference?: string;
  // actual fee + vat the provider took, kobo
  fee?: number;
  failureReason?: string;
}

export interface IPayoutEvent extends IPayoutResult {
  referenceNumber: string;
}

export interface IWalletProvider extends INamedProvider<WalletProviderName> {
  isConfigured(): boolean;
  createAccount(request: ICreateAccountRequest): Promise<IProviderAccount>;
  // null if there's no account with this reference. used after a timeout
  findAccount(accountReference: string): Promise<IProviderAccount | null>;
  getBalance(accountReference: string): Promise<number>;
  // oncre balance to merchant
  topUp(request: IMoneyRequest): Promise<IMoneyResult>;
  // merchant to oncre balance (commission)
  charge(request: IMoneyRequest): Promise<IMoneyResult>;
  createPaymentRequest(request: ICreatePaymentRequest): Promise<IPaymentRequestAccount>;
  getPaymentRequestStatus(referenceNumber: string): Promise<IPaymentRequestStatus>;
  // null if the signature is wrong
  parseWebhook(headers: Record<string, any>, body: any): IWalletWebhookEvent | null;
  listBanks(): Promise<IBank[]>;
  // name enquiry + fee. throws if the account can't be found
  checkBankAccount(bankId: string, accountNumber: string, amount: number): Promise<IBankAccountCheck>;
  // oncre balance to a bank account
  payout(request: IPayoutRequest): Promise<IPayoutResult>;
  getPayoutStatus(referenceNumber: string): Promise<IPayoutResult>;
  // null if the signature is wrong
  parsePayoutWebhook(headers: Record<string, any>, body: any): IPayoutEvent | null;
}

export const WALLET_ADAPTERS = Symbol('WALLET_ADAPTERS');
