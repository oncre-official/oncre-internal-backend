import * as crypto from 'crypto';

import { BadRequestException, HttpException, HttpStatus } from '@nestjs/common';

import { config } from '@on/config';
import { formatPhoneWithCode, parsePhone } from '@on/helpers/phone';

import { OnboardingStep } from '../types/onboarding.interface';

export const OTP_TTL_SECONDS = 10 * 60;
export const OTP_RESEND_COOLDOWN_SECONDS = 60;
export const OTP_MAX_SENDS_PER_HOUR = 5;
// all the locks are 15 mins
export const LOCK_MINUTES = 15;
export const OTP_MAX_FAILED_ATTEMPTS = 3;
export const OTP_LOCK_MINUTES = LOCK_MINUTES;
export const NIN_MAX_FAILED_ATTEMPTS = 3;
export const NIN_LOCK_MINUTES = LOCK_MINUTES;
export const BVN_MAX_FAILED_ATTEMPTS = 3;
export const FACE_MAX_FAILED_ATTEMPTS = 3;
// wrong PIN: lock after the 3rd, lock again after the 5th, then they have to change the PIN
export const PIN_FIRST_LOCK_AT = 3;
export const PIN_SECOND_LOCK_AT = 5;
export const PIN_LOCK_MINUTES = LOCK_MINUTES;
export const PIN_RESET_TOKEN_TTL_SECONDS = 10 * 60;
export const PIN_RESET_TOKEN_SCOPE = 'merchant_pin_reset';
export const BIOMETRIC_CHALLENGE_TTL_SECONDS = 2 * 60;
export const ONBOARDING_TOKEN_TTL_SECONDS = 30 * 60;
export const ONBOARDING_TOKEN_SCOPE = 'merchant_onboarding';
export const INVALID_CODE = 'Invalid or expired code.';

// sign-in accepts a phone number or an email
export function parseLogin(value: string): { email: string } | { countryCode: string; phone: string } {
  const trimmed = value.trim();
  if (trimmed.includes('@')) return { email: trimmed.toLowerCase() };

  return parseMerchantPhone(trimmed);
}

export function minutesFromNow(minutes: number): Date {
  return new Date(Date.now() + minutes * 60 * 1000);
}

// 08012344821 becomes 080****4821
export function maskPhone(phone: string): string {
  if (phone.length < 7) return '*'.repeat(phone.length);

  return `${phone.slice(0, 3)}${'*'.repeat(phone.length - 7)}${phone.slice(-4)}`;
}

function nameWords(value: string | undefined): string[] {
  return (
    (value ?? '')
      .toUpperCase()
      // O'KAFOR should match OKAFOR, and OKAFOR-BELLO is two words
      .replace(/['’.]/g, '')
      .replace(/[^A-Z\s]/g, ' ')
      .split(/\s+/)
      .filter(Boolean)
  );
}

// first and last name both have to be on the record. case, order and middle names don't matter
// so "chinedu OKAFOR" matches "OKAFOR Chinedu Emeka"
export function namesMatch(
  typed: { firstName: string; lastName: string },
  verified: { firstName: string; middleName?: string; lastName: string },
): boolean {
  const recordWords = new Set([
    ...nameWords(verified.firstName),
    ...nameWords(verified.middleName),
    ...nameWords(verified.lastName),
  ]);
  const first = nameWords(typed.firstName);
  const last = nameWords(typed.lastName);

  return first.length > 0 && last.length > 0 && [...first, ...last].every((word) => recordWords.has(word));
}

// is the sender the merchant? their verified first and last name both have to be in the bank name
export function payerNameMatches(
  payerName: string | undefined,
  verified: { firstName: string; lastName: string } | undefined,
): boolean {
  if (!payerName || !verified) return false;

  const payerWords = new Set(nameWords(payerName));
  const needed = [...nameWords(verified.firstName), ...nameWords(verified.lastName)];

  return needed.length > 0 && needed.every((word) => payerWords.has(word));
}

const STEP_ORDER = [
  OnboardingStep.PHONE_PENDING,
  OnboardingStep.PHONE_VERIFIED,
  OnboardingStep.NIN_VERIFIED,
  OnboardingStep.NAME_CONFIRMED,
  OnboardingStep.PROFILE_COMPLETED,
  OnboardingStep.PIN_SET,
  OnboardingStep.IDENTITY_VERIFIED,
];

export function isStepAtLeast(current: OnboardingStep, target: OnboardingStep): boolean {
  return STEP_ORDER.indexOf(current) >= STEP_ORDER.indexOf(target);
}

export function parseMerchantPhone(value: string): { countryCode: string; phone: string } {
  const { code, phone } = parsePhone(formatPhoneWithCode(value));
  if (!/^\d{7,12}$/.test(phone)) throw new BadRequestException('Invalid phone number.');

  return { countryCode: code, phone };
}

// RC123456 -> 123456
export function normalizeRegNumber(value: string): string {
  const cleaned = value.toUpperCase().replace(/[\s-]/g, '');

  return cleaned.startsWith('RC') ? cleaned.slice(2) : cleaned;
}

// ignores case, punctuation and LTD/LIMITED/PLC
export function sameBusinessName(a: string, b: string): boolean {
  const clean = (name: string) =>
    name
      .toUpperCase()
      .replace(/[^A-Z0-9 ]/g, ' ')
      .split(/\s+/)
      .filter((word) => word && !['LTD', 'LIMITED', 'PLC'].includes(word))
      .join(' ');

  return clean(a) === clean(b);
}

// public key from the app: PEM, or base64 DER (SPKI, or PKCS#1 RSA from iOS)
export function toPublicKey(raw: string): crypto.KeyObject {
  try {
    if (raw.includes('BEGIN')) return crypto.createPublicKey(raw);

    const der = Buffer.from(raw, 'base64');
    try {
      return crypto.createPublicKey({ key: der, format: 'der', type: 'spki' });
    } catch {
      return crypto.createPublicKey({ key: der, format: 'der', type: 'pkcs1' });
    }
  } catch {
    throw new BadRequestException('Invalid public key.');
  }
}

export function verifySignature(publicKey: string, data: string, signature: string): boolean {
  try {
    return crypto.verify('sha256', Buffer.from(data), toPublicKey(publicKey), Buffer.from(signature, 'base64'));
  } catch {
    return false;
  }
}

export function assertNotLocked(lockedUntil: Date | undefined, reason: string): void {
  if (!lockedUntil || lockedUntil <= new Date()) return;

  const minutes = Math.ceil((lockedUntil.getTime() - Date.now()) / 60000);
  throw new HttpException(`${reason} Please try again in ${minutes} minute(s).`, HttpStatus.TOO_MANY_REQUESTS);
}

// NOTE: don't change KYC_HASH_SECRET, the saved NIN hashes depend on it
function secret(purpose: string): string {
  const base = config.kyc.hashSecret;
  if (!base) throw new Error('KYC_HASH_SECRET must be configured');

  return crypto.createHmac('sha256', base).update(purpose).digest('hex');
}

export function generateOtp(): string {
  return String(crypto.randomInt(100000, 1000000));
}

export function hashOtp(otp: string): string {
  return crypto.createHmac('sha256', secret('otp')).update(otp).digest('hex');
}

export function hashIdNumber(type: string, idNumber: string): string {
  return crypto.createHmac('sha256', secret('kyc-id')).update(`${type}:${idNumber}`).digest('hex');
}

export function maskIdNumber(idNumber: string): string {
  return `${'*'.repeat(Math.max(idNumber.length - 4, 0))}${idNumber.slice(-4)}`;
}

export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);

  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

// separate secret so onboarding tokens can't be used as login tokens
export function onboardingTokenSecret(): string {
  return secret('merchant-onboarding-token');
}

export function pinResetTokenSecret(): string {
  return secret('merchant-pin-reset-token');
}
