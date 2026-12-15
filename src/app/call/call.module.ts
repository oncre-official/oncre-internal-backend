import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';

import { CaseModule } from '../case/case.module';
import { LogModule } from '../log/log.module';
import { MessageModule } from '../message/message.module';
import { PaymentModule } from '../payment/payment.module';
import { RoleModule } from '../role/role.module';
import { SharedModule } from '../shared/shared.module';
import { TaskModule } from '../task/task.module';
import { UserModule } from '../user/user.module';

import { CallController } from './call.controller';
import { CallService } from './call.service';
import { CallLog, CallLogSchema } from './model/call-log.model';
import { CallOutcome, CallOutcomeSchema } from './model/call-outcome.model';
import { Call, CallSchema } from './model/call.model';
import { CallLogRepository } from './repository/call-log.repository';
import { CallOutcomeRepository } from './repository/call-outcome.repository copy';
import { CallRepository } from './repository/call.repository';
import { OutcomeUtilsService } from './service/outcome-utils.service';
import { OutcomeService } from './service/outcome.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Call.name, schema: CallSchema },
      { name: CallLog.name, schema: CallLogSchema },
      { name: CallOutcome.name, schema: CallOutcomeSchema },
    ]),
    UserModule,
    LogModule,
    RoleModule,
    SharedModule,
    CaseModule,
    TaskModule,
    PaymentModule,
    MessageModule,
  ],
  controllers: [CallController],
  providers: [
    CallRepository,
    CallService,
    CallRepository,
    CallLogRepository,
    CallOutcomeRepository,
    OutcomeService,
    OutcomeUtilsService,
  ],
  exports: [CallRepository, CallService, CallRepository, CallLogRepository, CallOutcomeRepository, OutcomeService],
})
export class CallModule {}
