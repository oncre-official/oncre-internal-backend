import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';

import { CaseModule } from '../case/case.module';
import { LogModule } from '../log/log.module';
import { MessageModule } from '../message/message.module';
import { RoleModule } from '../role/role.module';
import { SharedModule } from '../shared/shared.module';
import { TaskModule } from '../task/task.module';
import { UserModule } from '../user/user.module';

import { CallController } from './call.controller';
import { CallService } from './call.service';
import { CallLog, CallLogSchema } from './model/call-log.model';
import { Call, CallSchema } from './model/call.model';
import { CallLogRepository } from './repository/call-log.repository';
import { CallRepository } from './repository/call.repository';
import { OutcomeService } from './service/outcome.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Call.name, schema: CallSchema },
      { name: CallLog.name, schema: CallLogSchema },
    ]),
    UserModule,
    LogModule,
    RoleModule,
    SharedModule,
    CaseModule,
    MessageModule,
    TaskModule,
  ],
  controllers: [CallController],
  providers: [CallRepository, CallService, CallRepository, CallLogRepository, OutcomeService],
  exports: [CallRepository, CallService, CallRepository, CallLogRepository, OutcomeService],
})
export class CallModule {}
