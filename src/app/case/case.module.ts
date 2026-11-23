import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { NestjsFormDataModule } from 'nestjs-form-data';

import { CustomerModule } from '../customer/customer.module';
import { LogModule } from '../log/log.module';
import { MerchantModule } from '../merchant/merchant.module';
import { RoleModule } from '../role/role.module';
import { SharedModule } from '../shared/shared.module';
import { StaffModule } from '../staff/staff.module';
import { UserModule } from '../user/user.module';

import { CaseController } from './case.controller';
import { CaseService } from './case.service';
import { Case, CaseSchema } from './model/case.model';
import { Dispute, DisputeSchema } from './model/dispute.model';
import { CaseRepository } from './repository/case.repository';
import { DisputeRepository } from './repository/dispute.repository';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Case.name, schema: CaseSchema },
      { name: Dispute.name, schema: DisputeSchema },
    ]),
    UserModule,
    RoleModule,
    SharedModule,
    MerchantModule,
    CustomerModule,
    LogModule,
    StaffModule,
    NestjsFormDataModule,
  ],
  controllers: [CaseController],
  providers: [CaseRepository, DisputeRepository, CaseService],
  exports: [CaseService, DisputeRepository, CaseRepository],
})
export class CaseModule {}
