import * as crypto from 'crypto';

import { errorOf, id, mockRepo } from '@on/test-utils/mocks';

import { MerchantDeviceService } from './device.service';

const publicKey = crypto
  .generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  .publicKey.export({ format: 'der', type: 'spki' })
  .toString('base64');

describe('MerchantDeviceService', () => {
  const userId = id();

  it("saves the phone's own device ID, one record per user + phone", async () => {
    const repo = mockRepo();

    await expect(
      new MerchantDeviceService(repo).register(userId, { deviceId: 'a3f9c2e1b7d04e55', platform: 'android' }),
    ).resolves.toBe('a3f9c2e1b7d04e55');

    const [query, update, options] = repo.findOneAndUpdate.mock.calls[0];
    expect(query).toEqual({ userId, deviceId: 'a3f9c2e1b7d04e55' });
    expect(update.$setOnInsert).toEqual({ userId, deviceId: 'a3f9c2e1b7d04e55' });
    expect(update.$set).toMatchObject({ platform: 'android' });
    expect(options).toEqual({ upsert: true });
    expect(repo.create).not.toHaveBeenCalled();
  });

  it('turns on Face ID only for a registered phone', async () => {
    const repo = mockRepo();
    const service = new MerchantDeviceService(repo);

    const error = await errorOf(service.enableBiometric(userId, { deviceId: 'unknown', publicKey }));
    expect(error.message).toContain('not registered');

    repo.findOneAndUpdate.mockResolvedValue({ deviceId: 'device-1' });
    await expect(service.enableBiometric(userId, { deviceId: 'device-1', publicKey })).resolves.toBeUndefined();
  });

  it('moves a push token to the phone that sent it', async () => {
    const repo = mockRepo();
    repo.findOneAndUpdate.mockResolvedValue({ deviceId: 'device-1' });

    await new MerchantDeviceService(repo).setPushToken(userId, 'device-1', 'token-abc');

    expect(repo.updateMany).toHaveBeenCalledWith(
      { pushToken: 'token-abc', deviceId: { $ne: 'device-1' } },
      { $unset: { pushToken: 1, pushTokenUpdatedAt: 1 } },
    );
  });

  it('sign-out of other phones removes Face ID and push from them', async () => {
    const repo = mockRepo();

    await new MerchantDeviceService(repo).signOutOtherDevices(userId, 'device-1');

    const [query, update] = repo.updateMany.mock.calls[0];
    expect(query).toEqual({ userId, deviceId: { $ne: 'device-1' } });
    expect(update.$unset).toMatchObject({ biometricPublicKey: 1, pushToken: 1 });
    expect(update.$set.signedOutAt).toBeInstanceOf(Date);
  });
});
