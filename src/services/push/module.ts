import { Module } from '@nestjs/common';

import { FcmPushAdapter } from './adapters/fcm';
import { PushService } from './service';
import { PUSH_ADAPTERS } from './type';

// new provider: add the adapter here and its name to PushProviderName
const ADAPTERS = [FcmPushAdapter];

@Module({
  providers: [
    ...ADAPTERS,
    { provide: PUSH_ADAPTERS, useFactory: (...adapters) => adapters, inject: ADAPTERS },
    PushService,
  ],
  exports: [PushService],
})
export class PushModule {}
