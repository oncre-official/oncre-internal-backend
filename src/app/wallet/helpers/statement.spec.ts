import { ObjectId } from 'mongodb';

import { EntryDirection, EntryType } from '../types/wallet.interface';

import { csvCell, dateRange, entryFilter, lagosDayStart, money, rangeDays } from './statement';

describe('statement helpers', () => {
  it('days start at midnight Lagos time', () => {
    expect(lagosDayStart('2026-11-01').toISOString()).toBe('2026-10-31T23:00:00.000Z');
  });

  it('to includes the whole last day', () => {
    expect(dateRange('2026-11-01', '2026-11-30')).toEqual({
      $gte: new Date('2026-10-31T23:00:00.000Z'),
      $lt: new Date('2026-11-30T23:00:00.000Z'),
    });
    expect(dateRange(undefined, undefined)).toBeUndefined();
    expect(dateRange('2026-11-05')).toEqual({ $gte: new Date('2026-11-04T23:00:00.000Z') });
  });

  it('refuses a start after the end', () => {
    expect(() => dateRange('2026-11-30', '2026-11-01')).toThrow('on or before');
  });

  it('counts days including both ends', () => {
    expect(rangeDays('2026-11-01', '2026-11-30')).toBe(30);
    expect(rangeDays('2026-01-01', '2026-12-31')).toBe(365);
  });

  it('builds the filter from the query', () => {
    const walletId = new ObjectId();
    const caseId = new ObjectId();

    expect(entryFilter(walletId, {})).toEqual({ walletId });
    expect(
      entryFilter(walletId, {
        from: '2026-11-01',
        to: '2026-11-30',
        type: 'case_payment,commission',
        direction: EntryDirection.CREDIT,
        caseId: String(caseId),
      }),
    ).toEqual({
      walletId,
      createdAt: { $gte: lagosDayStart('2026-11-01'), $lt: lagosDayStart('2026-12-01') },
      type: { $in: [EntryType.CASE_PAYMENT, EntryType.COMMISSION] },
      direction: EntryDirection.CREDIT,
      caseId,
    });
    expect(entryFilter(walletId, { type: 'bank_fee' }).type).toBe(EntryType.BANK_FEE);
  });

  it('formats money and csv cells', () => {
    expect(money(10_000_000)).toBe('100,000.00');
    expect(money(5)).toBe('0.05');
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell('Payment received from OKAFOR, CHINEDU')).toBe('"Payment received from OKAFOR, CHINEDU"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell(undefined)).toBe('');
  });
});
