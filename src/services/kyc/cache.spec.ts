import { KycLookupCache } from './cache';
import { KYC_LOOKUP_TTL_DAYS, KycLookupType } from './model/kyc-lookup.model';

jest.mock('@on/config', () => {
  const actual = jest.requireActual('@on/config');
  return { ...actual, config: { ...actual.config, kyc: { ...actual.config.kyc, hashSecret: 'test-secret' } } };
});

describe('KycLookupCache', () => {
  let stored: Record<string, unknown> | null;
  let model: { findOne: jest.Mock; updateOne: jest.Mock };
  let cache: KycLookupCache;

  beforeEach(() => {
    stored = null;
    model = {
      findOne: jest.fn(() => ({ lean: () => ({ exec: () => Promise.resolve(stored) }) })),
      updateOne: jest.fn((_filter, update: { $set: Record<string, unknown> }) => {
        stored = update.$set;
        return { exec: () => Promise.resolve({}) };
      }),
    };
    cache = new KycLookupCache(model as never);
  });

  it('saves the record encrypted and reads it back', async () => {
    const result = { verified: true, name: { firstName: 'ADA', lastName: 'OBI' }, phone: '08012345678' };

    await cache.set(KycLookupType.BVN, '22222222222', 'qoreid', result);

    expect(JSON.stringify(stored)).not.toContain('08012345678');
    expect(JSON.stringify(stored)).not.toContain('22222222222');
    await expect(cache.get(KycLookupType.BVN, '22222222222')).resolves.toEqual(result);
  });

  it('keeps it for 30 days', async () => {
    const before = Date.now();
    await cache.set(KycLookupType.NIN, '12345678901', 'qoreid', { verified: true });

    const expiresAt = (stored!.expiresAt as Date).getTime();
    const days = (expiresAt - before) / (24 * 60 * 60 * 1000);
    expect(Math.round(days)).toBe(KYC_LOOKUP_TTL_DAYS);
  });

  it('only returns entries that have not expired yet', async () => {
    await cache.get(KycLookupType.NIN, '12345678901');

    expect(model.findOne.mock.calls[0][0].expiresAt.$gt).toBeInstanceOf(Date);
  });

  it('a different id type never shares an entry', async () => {
    await cache.get(KycLookupType.NIN, '12345678901');
    await cache.get(KycLookupType.BVN, '12345678901');

    const [nin, bvn] = model.findOne.mock.calls.map((call) => call[0].idNumberHash);
    expect(nin).not.toBe(bvn);
  });

  it('a broken database never blocks the check, it just misses', async () => {
    model.findOne.mockImplementation(() => {
      throw new Error('db down');
    });
    model.updateOne.mockImplementation(() => {
      throw new Error('db down');
    });

    await expect(cache.get(KycLookupType.NIN, '12345678901')).resolves.toBeNull();
    await expect(cache.set(KycLookupType.NIN, '12345678901', 'qoreid', {})).resolves.toBeUndefined();
  });
});
