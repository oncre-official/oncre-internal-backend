import { ObjectId } from 'mongodb';

import { IBaseType } from '@on/utils/types';

export interface IMerchantDevice extends IBaseType {
  userId: ObjectId;
  deviceId: string;
  platform?: string;
  deviceName?: string;
  biometricPublicKey?: string;
  biometricEnabledAt?: Date;
  challengeHash?: string;
  challengeExpiresAt?: Date;
  lastUsedAt?: Date;
  // firebase push token, cleared on sign out
  pushToken?: string;
  pushTokenUpdatedAt?: Date;
  signedOutAt?: Date;
}
