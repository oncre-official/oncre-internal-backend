import { HttpException, HttpStatus } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { RateLimit, RateLimitGuard } from './rate-limit.guard';

class Routes {
  @RateLimit(2, 60)
  signup() {}

  forgot() {}
}

// plain function references, the guard only reads their metadata
const handlers = Routes.prototype as unknown as Record<'signup' | 'forgot', () => void>;
const signup = handlers.signup;
const forgot = handlers.forgot;

function contextFor(handler: () => void, ip: string, path: string): any {
  const request = { ip, method: 'POST', route: { path }, path };
  return {
    getHandler: () => handler,
    getClass: () => Routes,
    switchToHttp: () => ({ getRequest: () => request }),
  };
}

describe('RateLimitGuard', () => {
  it('lets the limit through, then refuses with 429 until the window ends', () => {
    const guard = new RateLimitGuard(new Reflector());
    const call = () => guard.canActivate(contextFor(signup, '1.1.1.1', '/signup'));

    expect(call()).toBe(true);
    expect(call()).toBe(true);

    let error: unknown;
    try {
      call();
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
  });

  it('counts each IP and each route on its own', () => {
    const guard = new RateLimitGuard(new Reflector());

    guard.canActivate(contextFor(signup, '1.1.1.1', '/signup'));
    guard.canActivate(contextFor(signup, '1.1.1.1', '/signup'));

    expect(guard.canActivate(contextFor(signup, '2.2.2.2', '/signup'))).toBe(true);
    expect(guard.canActivate(contextFor(forgot, '1.1.1.1', '/forgot'))).toBe(true);
  });

  it('routes without their own limit get the default of 30 a minute', () => {
    const guard = new RateLimitGuard(new Reflector());
    const call = () => guard.canActivate(contextFor(forgot, '3.3.3.3', '/forgot'));

    for (let index = 0; index < 30; index += 1) expect(call()).toBe(true);
    expect(call).toThrow('Too many requests');
  });
});
