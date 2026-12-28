import { Inject, Injectable } from '@nestjs/common';

import { config } from '@on/config';

import { ProviderRegistry } from '../registry';

import { IPushMessage, IPushProvider, IPushResult, PUSH_ADAPTERS, PushProviderName } from './type';

/**
 * Push notifications. Uses PUSH_PROVIDER by default, or push.use('fcm') for a specific provider.
 */
@Injectable()
export class PushService extends ProviderRegistry<PushProviderName, IPushProvider> {
  constructor(@Inject(PUSH_ADAPTERS) adapters: IPushProvider[]) {
    super('Push', adapters, config.providers.push as PushProviderName);
  }

  isConfigured(): boolean {
    return this.use().isConfigured();
  }

  async send(tokens: string[], message: IPushMessage): Promise<IPushResult[]> {
    return await this.use().send(tokens, message);
  }
}
