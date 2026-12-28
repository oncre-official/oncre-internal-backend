import { Module } from '@nestjs/common';

import { PagaService } from '@on/services/paga/service';

import { PagaWalletAdapter } from './adapters/paga';
import { WalletProviderService } from './service';
import { WALLET_ADAPTERS } from './type';

// new provider: add the adapter here and its name to WalletProviderName
const ADAPTERS = [PagaWalletAdapter];

@Module({
  providers: [
    PagaService,
    ...ADAPTERS,
    { provide: WALLET_ADAPTERS, useFactory: (...adapters) => adapters, inject: ADAPTERS },
    WalletProviderService,
  ],
  exports: [WalletProviderService],
})
export class WalletProviderModule {}
