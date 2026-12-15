import * as crypto from 'crypto';

import { BadGatewayException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import axios, { AxiosInstance, AxiosResponse } from 'axios';

import { config } from '@on/config';

export const PAGA_SUCCESS = 0;
export const PAGA_DUPLICATE = 102;

// paga allows about 10 requests at once per API key. 8 is right for one server;
// with more servers sharing the key, set PAGA_MAX_CONCURRENT so they add up to 10 or less
const DEFAULT_MAX_IN_FLIGHT = 8;

export function pagaMaxInFlight(): number {
  const value = Math.floor(Number(config.paga.maxConcurrent));
  return Number.isFinite(value) && value >= 1 ? value : DEFAULT_MAX_IN_FLIGHT;
}
const TOO_MANY_REQUESTS = 429;
// one more try after a "too many requests", then the caller's own retry takes over
const BUSY_RETRIES = 1;
const BUSY_WAIT_MS = 1000;
const BUSY_MAX_WAIT_MS = 5000;
const BUSY_MESSAGE = 'The wallet provider is busy. Please try again shortly.';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Retry-After in seconds if paga sends it, otherwise a second
function busyWait(error: any): number {
  const header = Number(error?.response?.headers?.['retry-after']);
  return Number.isFinite(header) && header > 0 ? Math.min(header * 1000, BUSY_MAX_WAIT_MS) : BUSY_WAIT_MS;
}

// sha512 of the values in order plus the hash key. missing values are just empty
export function pagaHash(values: unknown[], hashKey: string): string {
  const joined = values
    .map((value) =>
      typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? String(value) : '',
    )
    .join('');

  return crypto.createHash('sha512').update(`${joined}${hashKey}`).digest('hex');
}

/**
 * Paga http client.
 * Basic auth with publicKey:secretKey, plus a sha512 hash header on every request.
 *
 * Paga allows about 10 requests at once per API key and answers 429 Too Many Requests above that, so we
 * never have more than PAGA_MAX_CONCURRENT going on this server (the rest wait their turn). A 429 is tried once more, then thrown.
 * Thrown, never returned: a 429 has no paga status code, and callers would read that as "refused"
 * (and e.g. reverse a withdrawal that never failed). Thrown means "try again later, same reference".
 */
@Injectable()
export class PagaService {
  private readonly logger = new Logger(PagaService.name);
  private readonly http: AxiosInstance;
  private readonly business: AxiosInstance;
  private inFlight = 0;
  private readonly maxInFlight = pagaMaxInFlight();
  private readonly waiting: (() => void)[] = [];

  constructor() {
    if (!this.isConfigured()) this.logger.warn('PAGA_PUBLIC_KEY / PAGA_SECRET_KEY / PAGA_HASH_KEY are not set yet');

    this.http = axios.create({ baseURL: config.paga.baseUrl, timeout: 20000 });
    this.business = axios.create({ baseURL: config.paga.businessBaseUrl, timeout: 30000 });
  }

  isConfigured(): boolean {
    return Boolean(config.paga.publicKey && config.paga.secretKey && config.paga.hashKey);
  }

  hash(values: unknown[]): string {
    return pagaHash(values, config.paga.hashKey ?? '');
  }

  async request<T = any>(method: 'GET' | 'POST', path: string, hashValues: unknown[], body?: unknown): Promise<T> {
    if (!this.isConfigured()) throw new ServiceUnavailableException('Wallet provider is not configured yet.');

    const auth = Buffer.from(`${config.paga.publicKey}:${config.paga.secretKey}`).toString('base64');

    try {
      const response = await this.send(`${method} ${path}`, () =>
        this.http.request({
          method,
          url: path,
          data: body,
          headers: {
            Authorization: `Basic ${auth}`,
            hash: this.hash(hashValues),
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
        }),
      );

      return response.data;
    } catch (error: any) {
      if (error?.response?.status === TOO_MANY_REQUESTS) throw new ServiceUnavailableException(BUSY_MESSAGE);
      // paga sends business errors back with a body, let the caller deal with those
      if (error?.response?.data && typeof error.response.data === 'object') return error.response.data;

      this.logger.error(`Paga ${method} ${path} failed: ${error?.message}`);
      throw new BadGatewayException('Unable to reach the wallet provider. Please try again.');
    }
  }

  /**
   * Business API (bank payouts). principal/credentials headers instead of basic auth, same keys.
   */
  async businessRequest<T = any>(path: string, hashValues: unknown[], body: unknown): Promise<T> {
    if (!this.isConfigured()) throw new ServiceUnavailableException('Wallet provider is not configured yet.');

    try {
      const response = await this.send(`business ${path}`, () =>
        this.business.post(`/paga-webservices/business-rest/secured/${path}`, body, {
          headers: {
            principal: config.paga.publicKey,
            credentials: config.paga.secretKey,
            hash: this.hash(hashValues),
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
        }),
      );

      return response.data;
    } catch (error: any) {
      if (error?.response?.status === TOO_MANY_REQUESTS) throw new ServiceUnavailableException(BUSY_MESSAGE);
      if (error?.response?.data && typeof error.response.data === 'object') return error.response.data;

      this.logger.error(`Paga business ${path} failed: ${error?.message}`);
      throw new BadGatewayException('Unable to reach the wallet provider. Please try again.');
    }
  }

  // waits for a free slot, and tries a 429 once more. the wait happens outside the slot so others can go
  private async send(label: string, call: () => Promise<AxiosResponse>): Promise<AxiosResponse> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.slot(call);
      } catch (error: any) {
        if (error?.response?.status !== TOO_MANY_REQUESTS || attempt >= BUSY_RETRIES) throw error;

        const wait = busyWait(error);
        this.logger.warn(`Paga ${label}: too many requests, trying again in ${wait}ms`);
        await sleep(wait);
      }
    }
  }

  private async slot<T>(call: () => Promise<T>): Promise<T> {
    // a finished request hands its slot straight to the next one waiting
    if (this.inFlight >= this.maxInFlight) await new Promise<void>((resolve) => this.waiting.push(resolve));
    else this.inFlight++;

    try {
      return await call();
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.inFlight--;
    }
  }
}
