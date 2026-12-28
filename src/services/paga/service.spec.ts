import { ServiceUnavailableException } from '@nestjs/common';
import axios from 'axios';

import { errorOf } from '@on/test-utils/mocks';

import { PagaService } from './service';

jest.mock('@on/config', () => ({
  config: {
    paga: {
      baseUrl: 'https://collect.test',
      businessBaseUrl: 'https://business.test',
      publicKey: 'public',
      secretKey: 'secret',
      hashKey: 'hash',
      maxConcurrent: 3,
    },
  },
}));

jest.mock('axios', () => ({ __esModule: true, default: { create: jest.fn() } }));

const tooMany = (retryAfter?: string) =>
  Object.assign(new Error('Request failed with status code 429'), {
    response: {
      status: 429,
      data: { message: 'Too Many Requests' },
      headers: retryAfter ? { 'retry-after': retryAfter } : {},
    },
  });

function setup() {
  const http = { request: jest.fn() };
  const business = { post: jest.fn() };
  (axios.create as jest.Mock).mockReturnValueOnce(http).mockReturnValueOnce(business);

  return { service: new PagaService(), http, business };
}

describe('PagaService', () => {
  afterEach(() => jest.useRealTimers());

  it('returns the body of a normal reply', async () => {
    const t = setup();
    t.http.request.mockResolvedValue({ data: { statusCode: '0' } });

    await expect(t.service.request('POST', '/charge', [])).resolves.toEqual({ statusCode: '0' });
  });

  it('still hands paga business errors back to the caller', async () => {
    const t = setup();
    t.http.request.mockRejectedValue({ response: { status: 400, data: { statusCode: '5', statusMessage: 'no' } } });

    await expect(t.service.request('POST', '/charge', [])).resolves.toEqual({ statusCode: '5', statusMessage: 'no' });
  });

  it('too many requests: waits, tries once more, and uses that answer', async () => {
    jest.useFakeTimers();
    const t = setup();
    t.http.request.mockRejectedValueOnce(tooMany()).mockResolvedValueOnce({ data: { statusCode: '0' } });

    const result = t.service.request('POST', '/charge', []);
    await jest.advanceTimersByTimeAsync(1000);

    await expect(result).resolves.toEqual({ statusCode: '0' });
    expect(t.http.request).toHaveBeenCalledTimes(2);
  });

  it('too many requests twice: throws, so the caller retries later instead of reading it as refused', async () => {
    jest.useFakeTimers();
    const t = setup();
    t.http.request.mockRejectedValue(tooMany('2'));

    const result = errorOf(t.service.request('POST', '/charge', []));
    await jest.advanceTimersByTimeAsync(2000);
    const error = await result;

    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect(t.http.request).toHaveBeenCalledTimes(2);
  });

  it('same for the business API (payouts)', async () => {
    jest.useFakeTimers();
    const t = setup();
    t.business.post.mockRejectedValue(tooMany());

    const result = errorOf(t.service.businessRequest('depositToBank', [], {}));
    await jest.advanceTimersByTimeAsync(1000);

    expect(await result).toBeInstanceOf(ServiceUnavailableException);
  });

  it('never has more than PAGA_MAX_CONCURRENT requests going at once, the rest wait their turn', async () => {
    const t = setup();
    let running = 0;
    let most = 0;
    const finish: (() => void)[] = [];
    t.http.request.mockImplementation(() => {
      running++;
      most = Math.max(most, running);
      return new Promise((resolve) =>
        finish.push(() => {
          running--;
          resolve({ data: { statusCode: '0' } });
        }),
      );
    });

    const calls = Array.from({ length: 20 }, () => t.service.request('GET', '/balance', []));
    await Promise.resolve();
    expect(t.http.request).toHaveBeenCalledTimes(3);

    while (finish.length) {
      finish.shift()!();
      await new Promise((resolve) => setImmediate(resolve));
    }

    await expect(Promise.all(calls)).resolves.toHaveLength(20);
    expect(t.http.request).toHaveBeenCalledTimes(20);
    expect(most).toBe(3);
  });
});
