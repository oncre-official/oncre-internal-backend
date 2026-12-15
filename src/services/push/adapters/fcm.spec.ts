import axios from 'axios';

import { FcmPushAdapter } from './fcm';

import type * as crypto from 'crypto';

jest.mock('@on/config', () => ({
  config: {
    firebase: {
      projectId: 'oncre-test',
      clientEmail: 'push@oncre-test.iam.gserviceaccount.com',
      // jest.mock gets hoisted, so the key has to be made in here
      privateKey: jest
        .requireActual<typeof crypto>('crypto')
        .generateKeyPairSync('rsa', { modulusLength: 2048 })
        .privateKey.export({ format: 'pem', type: 'pkcs8' })
        .toString(),
    },
  },
}));
jest.mock('axios');

describe('FcmPushAdapter', () => {
  const post = jest.fn();

  beforeEach(() => {
    post.mockReset();
    (axios.create as jest.Mock).mockReturnValue({ post });
  });

  it('signs in with the service account once and sends to each token', async () => {
    post.mockImplementation((url: string) =>
      url.includes('oauth2')
        ? Promise.resolve({ data: { access_token: 'access-1', expires_in: 3600 } })
        : Promise.resolve({ data: { name: 'msg' } }),
    );
    const adapter = new FcmPushAdapter();

    const results = await adapter.send(['t1', 't2'], {
      title: 'Ready',
      body: 'Your wallet is ready',
      data: { a: '1' },
    });

    expect(results).toEqual([
      { token: 't1', sent: true, invalidToken: false },
      { token: 't2', sent: true, invalidToken: false },
    ]);
    expect(post.mock.calls.filter(([url]) => url.includes('oauth2'))).toHaveLength(1);
    const [url, body, options] = post.mock.calls.find(([target]) => target.includes('messages:send'));
    expect(url).toBe('https://fcm.googleapis.com/v1/projects/oncre-test/messages:send');
    expect(body.message).toMatchObject({
      token: expect.any(String),
      notification: { title: 'Ready' },
      data: { a: '1' },
    });
    expect(options.headers.Authorization).toBe('Bearer access-1');
  });

  it('marks uninstalled-app tokens as invalid', async () => {
    post.mockImplementation((url: string) =>
      url.includes('oauth2')
        ? Promise.resolve({ data: { access_token: 'access-1' } })
        : Promise.reject({ response: { status: 404, data: { error: { status: 'NOT_FOUND' } } } }),
    );

    const [result] = await new FcmPushAdapter().send(['dead'], { title: 't', body: 'b' });

    expect(result).toMatchObject({ token: 'dead', sent: false, invalidToken: true });
  });

  it('is configured only with all three Firebase values', () => {
    expect(new FcmPushAdapter().isConfigured()).toBe(true);
  });
});
