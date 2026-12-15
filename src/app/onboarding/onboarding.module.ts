import { forwardRef, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';

import { KycModule } from '@on/services/kyc/module';
import { SmsModule } from '@on/services/sms/module';

import { LogModule } from '../log/log.module';
import { MerchantModule } from '../merchant/merchant.module';
import { RoleModule } from '../role/role.module';
import { SharedModule } from '../shared/shared.module';
import { UserModule } from '../user/user.module';

import { MerchantDeviceService } from './device.service';
import { OnboardingGuard } from './guard/onboarding.guard';
import { InstitutionKybService } from './institution-kyb.service';
import { MerchantDevice, MerchantDeviceSchema } from './model/merchant-device.model';
import { MerchantKyc, MerchantKycSchema } from './model/merchant-kyc.model';
import { MerchantOnboarding, MerchantOnboardingSchema } from './model/merchant-onboarding.model';
import {
  MerchantDeviceController,
  MerchantKycController,
  MerchantOnboardingController,
  MerchantSignupController,
} from './onboarding.controller';
import { OnboardingService } from './onboarding.service';
import { OtpService } from './otp.service';
import { MerchantDeviceRepository } from './repository/merchant-device.repository';
import { MerchantKycRepository } from './repository/merchant-kyc.repository';
import { MerchantOnboardingRepository } from './repository/merchant-onboarding.repository';
import { MerchantSessionService } from './session.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: MerchantOnboarding.name, schema: MerchantOnboardingSchema },
      { name: MerchantKyc.name, schema: MerchantKycSchema },
      { name: MerchantDevice.name, schema: MerchantDeviceSchema },
    ]),
    UserModule,
    RoleModule,
    forwardRef(() => MerchantModule),
    SharedModule,
    LogModule,
    SmsModule,
    KycModule,
  ],
  controllers: [
    MerchantSignupController,
    MerchantKycController,
    MerchantOnboardingController,
    MerchantDeviceController,
  ],
  providers: [
    OnboardingService,
    OtpService,
    MerchantSessionService,
    MerchantOnboardingRepository,
    MerchantKycRepository,
    MerchantDeviceRepository,
    MerchantDeviceService,
    OnboardingGuard,
    InstitutionKybService,
  ],
  exports: [
    OnboardingService,
    OtpService,
    MerchantSessionService,
    InstitutionKybService,
    MerchantOnboardingRepository,
    MerchantKycRepository,
    MerchantDeviceRepository,
  ],
})
export class OnboardingModule {}
