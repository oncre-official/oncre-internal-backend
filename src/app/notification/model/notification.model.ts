import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ObjectId } from 'mongodb';
import { Document, HydratedDocument, Types } from 'mongoose';

import { INotification, INotificationPush, NotificationType, PushStatus } from '../types/notification.interface';

export type NotificationDocument = HydratedDocument<Notification>;

@Schema({ _id: false })
export class NotificationPush implements INotificationPush {
  @ApiProperty({ enum: PushStatus })
  @Prop({ type: String, enum: PushStatus, default: PushStatus.NOT_REQUESTED })
  status: PushStatus;

  @Prop({ type: Number, default: 0 })
  attempts: number;

  @Prop({ type: Date })
  sentAt?: Date;

  @Prop({ type: Date })
  claimedUntil?: Date;

  // id of the cron run that picked this up
  @Prop({ type: String })
  claim?: string;

  @Prop({ type: String })
  lastError?: string;
}

export const NotificationPushSchema = SchemaFactory.createForClass(NotificationPush);

// in-app notifications. don't put BVN or full phone numbers in here
@Schema({ collection: 'notifications', versionKey: false, timestamps: true })
export class Notification extends Document implements INotification {
  @ApiProperty()
  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  userId: ObjectId;

  @ApiProperty({ enum: NotificationType })
  @Prop({ type: String, enum: NotificationType, required: true })
  type: NotificationType;

  @ApiProperty()
  @Prop({ type: String, required: true })
  title: string;

  @ApiProperty()
  @Prop({ type: String, required: true })
  body: string;

  @ApiPropertyOptional()
  @Prop({ type: Object })
  data?: Record<string, string>;

  @ApiPropertyOptional()
  @Prop({ type: Date })
  readAt?: Date;

  @Prop({ type: NotificationPushSchema, default: () => ({}) })
  push: NotificationPush;
}

export const NotificationSchema = SchemaFactory.createForClass(Notification);

// merchant's list, newest first
NotificationSchema.index({ userId: 1, createdAt: -1 });
NotificationSchema.index({ userId: 1, readAt: 1 });
// used by the push cron
NotificationSchema.index({ 'push.status': 1, createdAt: 1 });
