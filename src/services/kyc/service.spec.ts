import { KycLookupCache } from './cache';
import { KycLookupType } from './model/kyc-lookup.model';
import { KycService } from './service';
import { KycProviderName } from './type';

describe('KycService lookup cache', () => {
  const found = {
    provider: KycProviderName.QOREID,
    verified: true,
    name: { firstName: 'ADA', lastName: 'OBI', fullName: 'ADA OBI' },
  };

  let adapter: {
    name: KycProviderName;
    verifyNin: jest.Mock;
    verifyBvn: jest.Mock;
    verifyBusiness: jest.Mock;
    verifyFace: jest.Mock;
  };
  let cache: { get: jest.Mock; set: jest.Mock };
  let kyc: KycService;

  beforeEach(() => {
    adapter = {
      name: KycProviderName.QOREID,
      verifyNin: jest.fn().mockResolvedValue(found),
      verifyBvn: jest.fn().mockResolvedValue({ ...found, phone: '08012345678' }),
      verifyBusiness: jest.fn(),
      verifyFace: jest.fn().mockResolvedValue({ provider: KycProviderName.QOREID, verified: true }),
    };
    cache = { get: jest.fn().mockResolvedValue(null), set: jest.fn().mockResolvedValue(undefined) };
    kyc = new KycService([adapter], cache as unknown as KycLookupCache);
    jest.spyOn(kyc, 'use').mockReturnValue(adapter);
  });

  it('answers from the cache without calling the provider', async () => {
    cache.get.mockResolvedValue(found);

    await expect(kyc.verifyNin({ nin: '12345678901', recordOnly: true })).resolves.toEqual(found);
    expect(adapter.verifyNin).not.toHaveBeenCalled();
  });

  it('calls the provider on a miss and keeps a found record', async () => {
    await kyc.verifyBvn({ bvn: '22222222222', firstName: 'Ada', lastName: 'Obi' });

    expect(adapter.verifyBvn).toHaveBeenCalledTimes(1);
    expect(cache.set).toHaveBeenCalledWith(
      KycLookupType.BVN,
      '22222222222',
      KycProviderName.QOREID,
      expect.objectContaining({ phone: '08012345678' }),
    );
  });

  it('does not keep a record that was not found, so a typo is asked again', async () => {
    adapter.verifyNin.mockResolvedValue({
      provider: KycProviderName.QOREID,
      verified: false,
      failureReason: 'NIN record not found',
    });

    await kyc.verifyNin({ nin: '12345678901', recordOnly: true });

    expect(cache.set).not.toHaveBeenCalled();
  });

  it('skips the cache when the provider does the name match, the answer depends on the names', async () => {
    await kyc.verifyNin({ nin: '12345678901', firstName: 'Ada', lastName: 'Obi' });

    expect(cache.get).not.toHaveBeenCalled();
    expect(cache.set).not.toHaveBeenCalled();
  });

  it('caches CAC checks only when the company is verified', async () => {
    adapter.verifyBusiness.mockResolvedValue({
      provider: KycProviderName.QOREID,
      verified: false,
      failureReason: 'Business is INACTIVE on CAC',
    });

    await kyc.verifyBusiness({ regNumber: 'RC123456' });

    expect(cache.get).toHaveBeenCalledWith(KycLookupType.CAC, 'RC123456');
    expect(cache.set).not.toHaveBeenCalled();
  });

  it('caches a passed face check per merchant and BVN', async () => {
    await kyc.verifyFace({ userId: 'user-1', bvn: '22222222222', selfie: 'abc' });

    expect(cache.get).toHaveBeenCalledWith(KycLookupType.FACE, 'user-1:22222222222');
    expect(cache.set).toHaveBeenCalledWith(KycLookupType.FACE, 'user-1:22222222222', KycProviderName.QOREID, {
      provider: KycProviderName.QOREID,
      verified: true,
    });
  });

  it('does not cache a failed face check', async () => {
    adapter.verifyFace.mockResolvedValueOnce({ provider: KycProviderName.QOREID, verified: false });

    await kyc.verifyFace({ userId: 'user-1', bvn: '22222222222', selfie: 'abc' });

    expect(cache.set).not.toHaveBeenCalled();
  });
});
