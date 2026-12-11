import { ObjectId } from 'mongodb';

import { AnalyticsQueryDto } from '../dto/query.dto';

const isDateOnly = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);

/** { createdAt: { $gte, $lte } } or {} when no dates were given. endDate is inclusive. */
export const buildDateFilter = (query: AnalyticsQueryDto = {}, field = 'createdAt'): Record<string, any> => {
  const range: Record<string, Date> = {};

  if (query.startDate) range.$gte = new Date(query.startDate);

  if (query.endDate) {
    const end = new Date(query.endDate);
    if (isDateOnly(query.endDate)) end.setUTCHours(23, 59, 59, 999);
    range.$lte = end;
  }

  return Object.keys(range).length ? { [field]: range } : {};
};

/** Date range + optional merchant, with real ObjectIds so it is safe inside $match. */
export const buildScopedFilter = (query: AnalyticsQueryDto = {}): Record<string, any> => ({
  ...buildDateFilter(query),
  ...(query.merchantId ? { merchantId: new ObjectId(query.merchantId) } : {}),
});

export const round2 = (value: number) => Math.round((value || 0) * 100) / 100;

export const percentage = (part: number, whole: number) => (whole > 0 ? round2((part / whole) * 100) : 0);

/** Turns [{ _id, count }] into a full list covering every enum value (zeros included). */
export const fillCounts = (rows: { _id: any; count: number }[], keys: string[]) => {
  const map = new Map(rows.map((row) => [String(row._id), row.count]));
  const known = keys.map((key) => ({ key, count: map.get(key) || 0 }));

  // keep values that exist in the data but not in the enum (legacy values, null, ...)
  const extras = rows
    .filter((row) => !keys.includes(String(row._id)))
    .map((row) => ({ key: row._id == null ? 'unknown' : String(row._id), count: row.count }));

  return [...known, ...extras];
};
