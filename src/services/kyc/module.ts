import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';

import { QoreIdService } from '@on/services/qoreid/service';

import { QoreIdKycAdapter } from './adapters/qoreid';
import { KycLookupCache } from './cache';
import { KycLookup, KycLookupSchema } from './model/kyc-lookup.model';
import { KycService } from './service';
import { KYC_ADAPTERS } from './type';

// new provider: add the adapter here and its name to KycProviderName
const ADAPTERS = [QoreIdKycAdapter];

@Module({
  imports: [MongooseModule.forFeature([{ name: KycLookup.name, schema: KycLookupSchema }])],
  providers: [
    KycLookupCache,
    QoreIdService,
    ...ADAPTERS,
    { provide: KYC_ADAPTERS, useFactory: (...adapters) => adapters, inject: ADAPTERS },
    KycService,
  ],
  exports: [KycService],
})
export class KycModule {}
