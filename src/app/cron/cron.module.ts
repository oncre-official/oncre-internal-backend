import { Module } from '@nestjs/common';

import { TermiiService } from '@on/services/termii/service';

import { CallModule } from '../call/call.module';
import { CustomerModule } from '../customer/customer.module';
import { MerchantModule } from '../merchant/merchant.module';
import { MessageModule } from '../message/message.module';
import { TaskModule } from '../task/task.module';

import { CaseModule } from './../case/case.module';
import { MessageHelperService } from './helpers/message';
import { ProcessorService } from './services/processor.service';
import { SchedulerService } from './services/scheduler.service';

@Module({
  imports: [CaseModule, CallModule, MessageModule, TaskModule, MerchantModule, CustomerModule],
  providers: [MessageHelperService, SchedulerService, ProcessorService, TermiiService],
})
export class CronModule {}
