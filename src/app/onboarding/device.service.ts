import * as crypto from 'crypto';

import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ObjectId } from 'mongodb';

import { BIOMETRIC_CHALLENGE_TTL_SECONDS, safeEqual, toPublicKey, verifySignature } from './helpers';
import { MerchantDeviceRepository } from './repository/merchant-device.repository';
import { IBiometricChallenge } from './types/onboarding.interface';

const FACE_ID_FAILED = 'Face ID sign in failed. Please use your PIN.';
const UNKNOWN_DEVICE = 'This phone is not registered. Please sign in with your PIN first.';

export interface IDeviceInfo {
  deviceId: string;
  platform?: string;
  deviceName?: string;
}

function hashChallenge(challenge: string): string {
  return crypto.createHash('sha256').update(challenge).digest('hex');
}

/**
 * face id / fingerprint. private key stays on the phone, we only keep the public key
 */
@Injectable()
export class MerchantDeviceService {
  constructor(private readonly device: MerchantDeviceRepository) {}

  /**
   * deviceId is the phone's own id from the app. we save it the first time and update it after.
   * one record per user + phone, so two accounts on the same phone each get their own
   */
  async register(userId: ObjectId, info: IDeviceInfo): Promise<string> {
    await this.device.findOneAndUpdate(
      { userId, deviceId: info.deviceId },
      {
        $set: {
          lastUsedAt: new Date(),
          ...(info.platform ? { platform: info.platform } : {}),
          ...(info.deviceName ? { deviceName: info.deviceName } : {}),
        },
        $setOnInsert: { userId, deviceId: info.deviceId },
        $unset: { signedOutAt: 1 },
      },
      { upsert: true },
    );

    return info.deviceId;
  }

  async enableBiometric(
    userId: ObjectId,
    payload: { deviceId: string; publicKey: string; platform?: string; deviceName?: string },
  ): Promise<void> {
    toPublicKey(payload.publicKey); // throws if the key can't be read

    const updated = await this.device.findOneAndUpdate(
      { userId, deviceId: payload.deviceId },
      {
        $set: {
          biometricPublicKey: payload.publicKey,
          biometricEnabledAt: new Date(),
          ...(payload.platform ? { platform: payload.platform } : {}),
          ...(payload.deviceName ? { deviceName: payload.deviceName } : {}),
        },
        $unset: { challengeHash: 1, challengeExpiresAt: 1 },
      },
    );
    if (!updated) throw new UnauthorizedException(UNKNOWN_DEVICE);
  }

  async setPushToken(userId: ObjectId, deviceId: string, pushToken: string): Promise<void> {
    // same token can't sit on two devices, clear it from the old one
    await this.device.updateMany(
      { pushToken, deviceId: { $ne: deviceId } },
      { $unset: { pushToken: 1, pushTokenUpdatedAt: 1 } },
    );

    const updated = await this.device.findOneAndUpdate(
      { userId, deviceId },
      { $set: { pushToken, pushTokenUpdatedAt: new Date() } },
    );
    if (!updated) throw new UnauthorizedException(UNKNOWN_DEVICE);
  }

  // on sign out we drop the push token so the phone stops getting pushes
  async signOut(userId: ObjectId, deviceId: string): Promise<void> {
    await this.device.updateOne(
      { userId, deviceId },
      { $set: { signedOutAt: new Date() }, $unset: { pushToken: 1, pushTokenUpdatedAt: 1 } },
    );
  }

  // used when the PIN changes. every other phone loses face id and push
  async signOutOtherDevices(userId: ObjectId, keepDeviceId?: string): Promise<void> {
    await this.device.updateMany(
      { userId, ...(keepDeviceId ? { deviceId: { $ne: keepDeviceId } } : {}) },
      {
        $set: { signedOutAt: new Date() },
        $unset: {
          biometricPublicKey: 1,
          biometricEnabledAt: 1,
          challengeHash: 1,
          challengeExpiresAt: 1,
          pushToken: 1,
          pushTokenUpdatedAt: 1,
        },
      },
    );
  }

  async disableBiometric(userId: ObjectId, deviceId: string): Promise<void> {
    await this.device.updateOne(
      { userId, deviceId },
      { $unset: { biometricPublicKey: 1, biometricEnabledAt: 1, challengeHash: 1, challengeExpiresAt: 1 } },
    );
  }

  async createChallenge(userId: ObjectId, deviceId: string): Promise<IBiometricChallenge> {
    const device = await this.device.findOne({ userId, deviceId });
    if (!device?.biometricPublicKey) {
      throw new UnauthorizedException('Face ID is not turned on for this phone. Please use your PIN.');
    }

    const challenge = crypto.randomBytes(32).toString('base64url');
    await this.device.updateOne(
      { _id: device._id },
      {
        $set: {
          challengeHash: hashChallenge(challenge),
          challengeExpiresAt: new Date(Date.now() + BIOMETRIC_CHALLENGE_TTL_SECONDS * 1000),
        },
      },
    );

    return { challenge, expiresInSeconds: BIOMETRIC_CHALLENGE_TTL_SECONDS };
  }

  /**
   * Checks the signed challenge. Each challenge works once.
   */
  async verifyChallenge(userId: ObjectId, deviceId: string, challenge: string, signature: string): Promise<void> {
    const device = await this.device.findOne({ userId, deviceId });
    if (!device?.biometricPublicKey || !device.challengeHash || !device.challengeExpiresAt) {
      throw new UnauthorizedException(FACE_ID_FAILED);
    }

    await this.device.updateOne({ _id: device._id }, { $unset: { challengeHash: 1, challengeExpiresAt: 1 } });

    const valid =
      device.challengeExpiresAt > new Date() &&
      safeEqual(hashChallenge(challenge), device.challengeHash) &&
      verifySignature(device.biometricPublicKey, challenge, signature);

    if (!valid) throw new UnauthorizedException(FACE_ID_FAILED);

    await this.device.updateOne({ _id: device._id }, { $set: { lastUsedAt: new Date() } });
  }
}
