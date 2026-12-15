import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { MongooseModule } from '@nestjs/mongoose';

import { config } from '@on/config';
import { BrevoService } from '@on/services/brevo/service';
import { DatabaseService } from '@on/services/db';

import { LogModule } from '../log/log.module';
import { Merchant, MerchantSchema } from '../merchant/model/merchant.model';
import { MerchantOnboarding, MerchantOnboardingSchema } from '../onboarding/model/merchant-onboarding.model';
import { MerchantOnboardingRepository } from '../onboarding/repository/merchant-onboarding.repository';
import { RoleModule } from '../role/role.module';
import { UserModule } from '../user/user.module';

import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtStrategy } from './strategy/jwt.strategy';

@Module({
  imports: [
    UserModule,
    RoleModule,
    LogModule,
    MongooseModule.forFeature([
      { name: MerchantOnboarding.name, schema: MerchantOnboardingSchema },
      { name: Merchant.name, schema: MerchantSchema },
    ]),
    JwtModule.register({
      global: true,
      secret: config.jwt.secret,
      signOptions: { expiresIn: Number(config.jwt.expiresIn) },
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, JwtStrategy, DatabaseService, BrevoService, MerchantOnboardingRepository],
  exports: [AuthService],
})
export class AuthModule {}
