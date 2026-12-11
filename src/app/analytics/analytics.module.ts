import { Module } from '@nestjs/common';

import { CallModule } from '../call/call.module';
import { CaseModule } from '../case/case.module';
import { LogModule } from '../log/log.module';
import { MerchantModule } from '../merchant/merchant.module';
import { MessageModule } from '../message/message.module';
import { RoleModule } from '../role/role.module';
import { SharedModule } from '../shared/shared.module';
import { StaffModule } from '../staff/staff.module';
import { TaskModule } from '../task/task.module';
import { UserModule } from '../user/user.module';

import { AnalyticsController } from './analytics.controller';
import { AnalyticsService } from './analytics.service';

@Module({
  imports: [
    UserModule,
    RoleModule,
    LogModule,
    SharedModule,
    StaffModule,
    CaseModule,
    CallModule,
    MerchantModule,
    TaskModule,
    MessageModule,
  ],
  controllers: [AnalyticsController],
  providers: [AnalyticsService],
  exports: [AnalyticsService],
})
export class AnalyticsModule {}
