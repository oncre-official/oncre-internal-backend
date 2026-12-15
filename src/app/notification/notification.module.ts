import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';

import { PushModule } from '@on/services/push/module';

import { LogModule } from '../log/log.module';
import { MerchantDevice, MerchantDeviceSchema } from '../onboarding/model/merchant-device.model';
import { MerchantDeviceRepository } from '../onboarding/repository/merchant-device.repository';
import { RoleModule } from '../role/role.module';

import { Notification, NotificationSchema } from './model/notification.model';
import { NotificationController } from './notification.controller';
import { NotificationService } from './notification.service';
import { NotificationRepository } from './repository/notification.repository';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Notification.name, schema: NotificationSchema },
      { name: MerchantDevice.name, schema: MerchantDeviceSchema },
    ]),
    PushModule,
    RoleModule,
    LogModule,
  ],
  controllers: [NotificationController],
  providers: [NotificationService, NotificationRepository, MerchantDeviceRepository],
  exports: [NotificationService],
})
export class NotificationModule {}
