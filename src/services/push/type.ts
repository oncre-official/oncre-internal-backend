import { INamedProvider } from '../registry';

export enum PushProviderName {
  FCM = 'fcm',
}

export interface IPushMessage {
  title: string;
  body: string;
  // fcm only takes strings here
  data?: Record<string, string>;
}

export interface IPushResult {
  token: string;
  sent: boolean;
  // app was uninstalled or the token expired, remove it
  invalidToken: boolean;
  error?: string;
}

export interface IPushProvider extends INamedProvider<PushProviderName> {
  // false when the firebase keys aren't set, pushes get skipped
  isConfigured(): boolean;
  send(tokens: string[], message: IPushMessage): Promise<IPushResult[]>;
}

export const PUSH_ADAPTERS = Symbol('PUSH_ADAPTERS');
