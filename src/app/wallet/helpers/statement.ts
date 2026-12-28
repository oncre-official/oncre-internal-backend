import { BadRequestException } from '@nestjs/common';
import { ObjectId } from 'mongodb';

import { TransactionFilterDto } from '../dto/wallet.dto';
import { EntryType } from '../types/wallet.interface';

// statements can cover up to a year
export const MAX_STATEMENT_DAYS = 366;
// beyond this the pdf gets silly, they can use csv
export const MAX_PDF_ROWS = 5000;

const DAY_MS = 24 * 60 * 60 * 1000;

// "2026-11-01" is midnight in Lagos (UTC+1, no daylight saving)
export function lagosDayStart(day: string): Date {
  const date = new Date(`${day}T00:00:00+01:00`);
  if (Number.isNaN(date.getTime())) throw new BadRequestException(`Invalid date: ${day}`);

  return date;
}

// from is inclusive, to is inclusive (so we go up to the start of the next day)
export function dateRange(from?: string, to?: string): { $gte?: Date; $lt?: Date } | undefined {
  if (!from && !to) return undefined;

  const range: { $gte?: Date; $lt?: Date } = {};
  if (from) range.$gte = lagosDayStart(from);
  if (to) range.$lt = new Date(lagosDayStart(to).getTime() + DAY_MS);

  if (range.$gte && range.$lt && range.$gte >= range.$lt) {
    throw new BadRequestException('The start date must be on or before the end date.');
  }

  return range;
}

export function rangeDays(from: string, to: string): number {
  return Math.round((lagosDayStart(to).getTime() - lagosDayStart(from).getTime()) / DAY_MS) + 1;
}

/**
 * Mongo filter for a wallet's entries from the query (dates, types, credit/debit, case).
 */
export function entryFilter(walletId: ObjectId, query: TransactionFilterDto): Record<string, any> {
  const filter: Record<string, any> = { walletId };

  const createdAt = dateRange(query.from, query.to);
  if (createdAt) filter.createdAt = createdAt;

  if (query.type) {
    const types = (query.type.split(',') as EntryType[]).filter((type) => type !== EntryType.COLLECTION);
    filter.type = types.length === 1 ? types[0] : { $in: types };
  }
  if (query.direction) filter.direction = query.direction;
  if (query.caseId) filter.caseId = new ObjectId(query.caseId);

  return filter;
}

// lagos date and time for the statement, like 26 Nov 2026, 09:15
export function lagosDateTime(date: Date): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Lagos',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

export function lagosDate(date: Date): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Lagos',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

// kobo to "100,000.00". no currency sign, the pdf font has no ₦
export function money(kobo: number): string {
  return (kobo / 100).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// quote a csv value if it needs it
export function csvCell(value: unknown): string {
  const text = typeof value === 'string' || typeof value === 'number' ? String(value) : '';

  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const TYPE_LABELS: Record<EntryType, string> = {
  [EntryType.CASE_PAYMENT]: 'Case payment',
  [EntryType.TOP_UP]: 'Top-up',
  [EntryType.COMMISSION]: 'OnCRE commission',
  [EntryType.BANK_FEE]: 'Bank charge',
  [EntryType.COLLECTION]: 'Collection',
  [EntryType.WITHDRAWAL]: 'Withdrawal',
  [EntryType.WITHDRAWAL_REVERSAL]: 'Withdrawal reversed',
  [EntryType.SMS_CHARGE]: 'SMS alert',
};

export function typeLabel(type: EntryType): string {
  return TYPE_LABELS[type] ?? type;
}
