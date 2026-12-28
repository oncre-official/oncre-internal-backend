import * as crypto from 'crypto';

import { config } from '@on/config';

// paga closes the payment account after this
export const PAYMENT_ACCOUNT_TTL_MINUTES = 30;
export const MIN_PAYMENT_KOBO = 100 * 100;
export const MAX_PAYMENT_KOBO = 100_000_000 * 100;

/**
 * Commission based on how old the debt was when the case came in.
 * case.debtAge is only set on create so the rate doesn't change later.
 * TODO: confirm with client the rate for 365+ days (using 25% for now) and the exact cut off days
 */
export const COMMISSION_TIERS: { maxDays: number; rate: number }[] = [
  { maxDays: 90, rate: 0.1 },
  { maxDays: 180, rate: 0.15 },
  { maxDays: Number.POSITIVE_INFINITY, rate: 0.25 },
];

export function commissionRateFor(debtAgeDays: number | undefined): number {
  const age = Math.max(Number(debtAgeDays) || 0, 0);

  return COMMISSION_TIERS.find((tier) => age <= tier.maxDays)!.rate;
}

// ₦100,000 at 15% gives ₦15,000. everything is in kobo
export function commissionFor(amountKobo: number, rate: number): number {
  return Math.round(amountKobo * rate);
}

export function toKobo(naira: number): number {
  return Math.round(Number(naira) * 100);
}

export function toNaira(kobo: number): number {
  return Math.round(kobo) / 100;
}

export function formatNaira(kobo: number): string {
  return `₦${toNaira(kobo).toLocaleString('en-NG', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

// MER-00001 becomes ONCRE-MER-00001. paga wants 11 to 30 chars
export function walletAccountReference(merchantCode: string): string {
  return `ONCRE-${merchantCode}`.slice(0, 30).padEnd(11, '0');
}

// name people see when they transfer to the account.
// TODO: client still has to pick the format, using ONCRE/BUSINESS NAME for now
export function walletAccountName(businessName: string): string {
  return `ONCRE/${businessName}`.toUpperCase().replace(/\s+/g, ' ').trim().slice(0, 60);
}

export function newReference(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`.toUpperCase();
}

// wait 2, 4, 8 mins and so on before retrying, max 1 hour
export function backoffDate(attempts: number): Date {
  const minutes = Math.min(2 ** Math.max(attempts, 1), 60);

  return new Date(Date.now() + minutes * 60 * 1000);
}

// NOTE: don't change KYC_HASH_SECRET, the encrypted BVNs depend on it
function encryptionKey(): Buffer {
  if (!config.kyc.hashSecret) throw new Error('KYC_HASH_SECRET must be configured');

  return crypto.createHmac('sha256', config.kyc.hashSecret).update('wallet-setup-encryption').digest();
}

// aes-256-gcm, stored as iv.tag.data
export function encryptSecret(value: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);

  return [iv, cipher.getAuthTag(), data].map((part) => part.toString('base64url')).join('.');
}

export function decryptSecret(value: string): string {
  const [iv, tag, data] = value.split('.').map((part) => Buffer.from(part, 'base64url'));
  const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey(), iv);
  decipher.setAuthTag(tag);

  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}
