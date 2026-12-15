import * as crypto from 'crypto';

import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { ObjectId } from 'mongodb';

import { MerchantDeviceRepository } from '@on/app/onboarding/repository/merchant-device.repository';
import { paginate } from '@on/helpers/pagination';
import { PushService } from '@on/services/push/service';
import { ServiceResponse } from '@on/utils/types';

import { NotificationQueryDto } from './dto/notification.dto';
import { NotificationDocument } from './model/notification.model';
import { NotificationRepository } from './repository/notification.repository';
import { INotifyInput, PushStatus } from './types/notification.interface';

const PUSH_BATCH = 500;
const PUSH_MAX_ATTEMPTS = 3;
const PUSH_CLAIM_SECONDS = 120;

/**
 * In-app notifications and push.
 * notify() just saves the record, the cron below does the actual push.
 */
@Injectable()
export class NotificationService {
  private readonly logger = new Logger(NotificationService.name);
  private warnedNotConfigured = false;

  constructor(
    private readonly notification: NotificationRepository,
    private readonly devices: MerchantDeviceRepository,
    private readonly push: PushService,
  ) {}

  // swallow errors here, a failed notification shouldn't fail the request
  async notify(input: INotifyInput): Promise<void> {
    try {
      await this.notification.create({
        userId: new ObjectId(String(input.userId)),
        type: input.type,
        title: input.title,
        body: input.body,
        ...(input.data ? { data: input.data } : {}),
        push: { status: input.push ? PushStatus.PENDING : PushStatus.NOT_REQUESTED, attempts: 0 },
      });
    } catch (error: any) {
      this.logger.error(`Could not save notification ${input.type} for ${String(input.userId)}: ${error?.message}`);
    }
  }

  async list(userId: ObjectId, query: NotificationQueryDto): Promise<ServiceResponse<any>> {
    const { page, limit, skip } = paginate(query);

    const [{ row, count }, unread] = await Promise.all([
      this.notification.findAndCount(
        { userId },
        { sort: { createdAt: -1 }, aggregate: { skip, limit }, select: ['-push'] },
      ),
      this.notification.count({ userId, readAt: { $exists: false } }),
    ]);

    return { data: { notifications: row, total: count, unread, page, limit }, message: 'Notifications.' };
  }

  async markRead(userId: ObjectId, id: string): Promise<ServiceResponse<null>> {
    if (!ObjectId.isValid(id)) throw new NotFoundException('Notification not found.');

    const updated = await this.notification.updateOne(
      { _id: new ObjectId(id), userId },
      { $set: { readAt: new Date() } },
    );
    if (!updated) throw new NotFoundException('Notification not found.');

    return { data: null, message: 'Marked as read.' };
  }

  async markAllRead(userId: ObjectId): Promise<ServiceResponse<null>> {
    await this.notification.updateMany({ userId, readAt: { $exists: false } }, { $set: { readAt: new Date() } });

    return { data: null, message: 'All marked as read.' };
  }

  /**
   * Runs every minute. We claim a batch first so two servers don't send the same push.
   */
  @Cron(CronExpression.EVERY_MINUTE)
  async sendPendingPushes(): Promise<void> {
    if (!this.push.isConfigured()) {
      if (!this.warnedNotConfigured) {
        this.logger.warn('Push provider is not configured (FIREBASE_*); pushes are skipped, in-app list still works');
        this.warnedNotConfigured = true;
      }
      await this.notification.updateMany(
        { 'push.status': PushStatus.PENDING },
        { $set: { 'push.status': PushStatus.SKIPPED, 'push.lastError': 'push not configured' } },
      );
      return;
    }

    const now = new Date();
    const claim = crypto.randomUUID();
    const ids = await this.notification.findPushCandidates(now, PUSH_BATCH);
    if (!ids.length) return;

    await this.notification.updateMany(
      {
        _id: { $in: ids },
        'push.status': PushStatus.PENDING,
        $or: [{ 'push.claimedUntil': { $exists: false } }, { 'push.claimedUntil': { $lt: now } }],
      },
      {
        $set: { 'push.claimedUntil': new Date(now.getTime() + PUSH_CLAIM_SECONDS * 1000), 'push.claim': claim },
        $inc: { 'push.attempts': 1 },
      },
    );

    const claimed = await this.notification.find({ _id: { $in: ids }, 'push.claim': claim });
    for (const item of claimed) await this.deliver(item);
  }

  private async deliver(item: NotificationDocument): Promise<void> {
    const devices = await this.devices.find({ userId: item.userId, pushToken: { $exists: true } });
    const tokens = devices.map((device) => device.pushToken).filter(Boolean) as string[];

    if (!tokens.length) {
      await this.setPushStatus(item, PushStatus.SKIPPED, 'no phone with a push token');
      return;
    }

    const results = await this.push.send(tokens, {
      title: item.title,
      body: item.body,
      data: { type: item.type, notificationId: String(item._id), ...(item.data ?? {}) },
    });

    const dead = results.filter((result) => result.invalidToken).map((result) => result.token);
    if (dead.length) {
      await this.devices.updateMany({ pushToken: { $in: dead } }, { $unset: { pushToken: 1, pushTokenUpdatedAt: 1 } });
    }

    if (results.some((result) => result.sent)) {
      await this.setPushStatus(item, PushStatus.SENT);
      return;
    }

    const error = results
      .map((result) => result.error)
      .filter(Boolean)
      .join(', ');
    const retry = (item.push?.attempts ?? 1) < PUSH_MAX_ATTEMPTS && dead.length < tokens.length;
    await this.setPushStatus(item, retry ? PushStatus.PENDING : PushStatus.FAILED, error);
  }

  private async setPushStatus(item: NotificationDocument, status: PushStatus, lastError?: string): Promise<void> {
    await this.notification.updateOne(
      { _id: item._id },
      {
        $set: {
          'push.status': status,
          ...(status === PushStatus.SENT ? { 'push.sentAt': new Date() } : {}),
          ...(lastError ? { 'push.lastError': lastError.slice(0, 300) } : {}),
        },
        $unset: { 'push.claimedUntil': 1, 'push.claim': 1 },
      },
    );
  }
}
