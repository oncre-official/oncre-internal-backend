import { config } from '@on/config';

import { SmsAlertKind } from '../types/wallet.interface';

import { toKobo } from './index';

const LABEL_MAX = 40;

// what one SMS alert costs the merchant, in kobo. SMS_ALERT_FEE is in naira, 0 or missing means free
export function smsAlertFee(): number {
  const fee = Number(config.smsAlerts.fee);

  return Number.isFinite(fee) && fee > 0 ? toKobo(fee) : 0;
}

// plain NGN, the ₦ sign doesn't survive every phone
export function smsAmount(kobo: number): string {
  return `NGN${(kobo / 100).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

// keeps the SMS to one page when the payer has a long name
export function smsLabel(label: string): string {
  const clean = label.replace(/\s+/g, ' ').trim();

  return clean.length > LABEL_MAX ? `${clean.slice(0, LABEL_MAX - 1)}…` : clean;
}

// 09-Dec 14:32, Lagos time
function smsTime(at: Date): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Lagos',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(at);
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? '';

  return `${part('day')}-${part('month')} ${part('hour')}:${part('minute')}`;
}

// OnCRE Credit: NGN85,000.00 | Case payment | Bal: NGN120,450.00 | 09-Dec 14:32
export function smsAlertMessage(kind: SmsAlertKind, amount: number, label: string, balance: number, at: Date): string {
  const title = kind === SmsAlertKind.CREDIT ? 'Credit' : 'Debit';

  return `OnCRE ${title}: ${smsAmount(amount)} | ${label} | Bal: ${smsAmount(balance)} | ${smsTime(at)}`;
}
