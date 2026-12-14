import * as crypto from 'crypto';

import { Injectable, Logger } from '@nestjs/common';
import axios, { AxiosInstance } from 'axios';

import { config } from '@on/config';

import { IPushMessage, IPushProvider, IPushResult, PushProviderName } from '../type';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
// how many firebase calls at once
const CONCURRENCY = 20;

function base64url(value: Buffer | string): string {
  return Buffer.from(value).toString('base64url');
}

/**
 * Firebase push (HTTP v1). Signs in with the service account from the FIREBASE_* env vars, so we don't need the sdk.
 */
@Injectable()
export class FcmPushAdapter implements IPushProvider {
  readonly name = PushProviderName.FCM;

  private readonly logger = new Logger(FcmPushAdapter.name);
  private readonly http: AxiosInstance = axios.create({ timeout: 10000 });

  private accessToken?: string;
  private tokenExpiresAt = 0;
  // so parallel sends share one token request
  private tokenRequest?: Promise<string>;

  isConfigured(): boolean {
    const { projectId, clientEmail, privateKey } = config.firebase;

    return Boolean(projectId && clientEmail && privateKey);
  }

  async send(tokens: string[], message: IPushMessage): Promise<IPushResult[]> {
    const results: IPushResult[] = [];

    for (let index = 0; index < tokens.length; index += CONCURRENCY) {
      const batch = tokens.slice(index, index + CONCURRENCY);
      results.push(...(await Promise.all(batch.map((token) => this.sendOne(token, message)))));
    }

    return results;
  }

  private async sendOne(token: string, message: IPushMessage): Promise<IPushResult> {
    try {
      const accessToken = await this.getAccessToken();

      await this.http.post(
        `https://fcm.googleapis.com/v1/projects/${config.firebase.projectId}/messages:send`,
        {
          message: {
            token,
            notification: { title: message.title, body: message.body },
            ...(message.data ? { data: message.data } : {}),
          },
        },
        { headers: { Authorization: `Bearer ${accessToken}` } },
      );

      return { token, sent: true, invalidToken: false };
    } catch (error: any) {
      const status = error?.response?.status;
      const code = error?.response?.data?.error?.details?.[0]?.errorCode ?? error?.response?.data?.error?.status;
      const invalidToken = status === 404 || code === 'UNREGISTERED' || code === 'INVALID_ARGUMENT';

      return { token, sent: false, invalidToken, error: code ?? error?.message };
    }
  }

  // oauth token from a jwt signed with the service account key, cached for about 55 mins
  private async getAccessToken(): Promise<string> {
    if (this.accessToken && Date.now() < this.tokenExpiresAt) return this.accessToken;

    this.tokenRequest ??= this.fetchAccessToken().finally(() => (this.tokenRequest = undefined));

    return await this.tokenRequest;
  }

  private async fetchAccessToken(): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claims = base64url(
      JSON.stringify({ iss: config.firebase.clientEmail, scope: SCOPE, aud: TOKEN_URL, iat: now, exp: now + 3600 }),
    );
    const signature = crypto.createSign('RSA-SHA256').update(`${header}.${claims}`).sign(config.firebase.privateKey!);
    const assertion = `${header}.${claims}.${base64url(signature)}`;

    const response = await this.http.post(
      TOKEN_URL,
      new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
      { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } },
    );

    this.accessToken = response.data.access_token;
    this.tokenExpiresAt = Date.now() + (Number(response.data.expires_in ?? 3600) - 300) * 1000;
    this.logger.log('Firebase access token refreshed');

    return this.accessToken!;
  }
}
