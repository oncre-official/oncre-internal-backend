import { Inject, Injectable } from '@nestjs/common';

import { config } from '@on/config';

import { ProviderRegistry } from '../registry';

import { IWalletProvider, WALLET_ADAPTERS, WalletProviderName } from './type';

/**
 * Wallet provider. Uses WALLET_PROVIDER by default, or walletProvider.use('paga') for a specific one.
 */
@Injectable()
export class WalletProviderService extends ProviderRegistry<WalletProviderName, IWalletProvider> {
  constructor(@Inject(WALLET_ADAPTERS) adapters: IWalletProvider[]) {
    super('Wallet', adapters, config.providers.wallet as WalletProviderName);
  }
}
