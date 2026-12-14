import { ObjectId } from 'mongodb';

import { IBaseType } from '@on/utils/types';

export enum NotificationType {
  WALLET_SETUP_REMINDER = 'wallet_setup_reminder',
  BVN_SUBMITTED = 'bvn_submitted',
  BVN_VERIFIED = 'bvn_verified',
  FACE_VERIFIED = 'face_verified',
  WALLET_CREATING = 'wallet_creating',
  WALLET_READY = 'wallet_ready',
  TIER_UPGRADED = 'tier_upgraded',
  PAYMENT_RECEIVED = 'payment_received',
  WALLET_FUNDED = 'wallet_funded',
  PAYMENT_WAITING = 'payment_waiting',
  WITHDRAWAL_COMPLETED = 'withdrawal_completed',
  WITHDRAWAL_FAILED = 'withdrawal_failed',
}

export enum PushStatus {
  NOT_REQUESTED = 'not_requested',
  PENDING = 'pending',
  SENT = 'sent',
  // no device token, or firebase isn't set up
  SKIPPED = 'skipped',
  FAILED = 'failed',
}

export interface INotificationPush {
  status: PushStatus;
  attempts: number;
  sentAt?: Date;
  claimedUntil?: Date;
  claim?: string;
  lastError?: string;
}

export interface INotification extends IBaseType {
  userId: ObjectId;
  type: NotificationType;
  title: string;
  body: string;
  data?: Record<string, string>;
  readAt?: Date;
  push: INotificationPush;
}

export interface INotifyInput {
  userId: ObjectId | string;
  type: NotificationType;
  title: string;
  body: string;
  data?: Record<string, string>;
  // also push to the phone. only for the important ones (wallet ready, payments etc)
  push?: boolean;
}
