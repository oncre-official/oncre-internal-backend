import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';

import { BaseRepository } from '@on/repository/base.repository';

import { Notification, NotificationDocument } from '../model/notification.model';
import { PushStatus } from '../types/notification.interface';

export class NotificationRepository extends BaseRepository<NotificationDocument> {
  constructor(@InjectModel(Notification.name) private notificationModel: Model<NotificationDocument>) {
    super(notificationModel);
  }

  // oldest pending pushes that no other run has picked
  async findPushCandidates(now: Date, limit: number): Promise<NotificationDocument['_id'][]> {
    const rows = await this.notificationModel
      .find(
        {
          'push.status': PushStatus.PENDING,
          $or: [{ 'push.claimedUntil': { $exists: false } }, { 'push.claimedUntil': { $lt: now } }],
        },
        { _id: 1 },
      )
      .sort({ createdAt: 1 })
      .limit(limit)
      .lean()
      .exec();

    return rows.map((row) => row._id);
  }
}
