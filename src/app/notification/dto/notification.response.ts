import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { NotificationType } from '../types/notification.interface';

// response shapes for swagger only

export class NotificationDTO {
  @ApiProperty()
  _id: string;

  @ApiProperty()
  userId: string;

  @ApiProperty({ enum: NotificationType })
  type: NotificationType;

  @ApiProperty({ example: 'Your wallet is ready' })
  title: string;

  @ApiProperty()
  body: string;

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: true,
    description: 'Extra ids, e.g. caseId or reference',
  })
  data?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'Not set while unread' })
  readAt?: Date;

  @ApiProperty()
  createdAt: Date;
}

export class NotificationPageDTO {
  @ApiProperty({ type: [NotificationDTO] })
  notifications: NotificationDTO[];

  @ApiProperty({ example: 12 })
  total: number;

  @ApiProperty({ example: 3 })
  unread: number;

  @ApiProperty({ example: 1 })
  page: number;

  @ApiProperty({ example: 20 })
  limit: number;
}
