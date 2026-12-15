import { CanActivate, ExecutionContext, HttpException, HttpStatus, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import type { Request } from 'express';

interface IRateLimit {
  limit: number;
  windowSeconds: number;
}

const RATE_LIMIT_KEY = 'rateLimit';
const DEFAULT_LIMIT: IRateLimit = { limit: 30, windowSeconds: 60 };
const SWEEP_EVERY_MS = 60 * 1000;

// requests per IP address in a window, for one route. e.g. @RateLimit(20, 600) is 20 every 10 mins
export const RateLimit = (limit: number, windowSeconds: number) =>
  SetMetadata(RATE_LIMIT_KEY, { limit, windowSeconds } satisfies IRateLimit);

/**
 * Per IP limit on public routes (sign in, OTP, PIN reset). Counts are kept in memory on each server,
 * so with several servers the real limit is a bit higher. the per phone limits still apply on top.
 * Limits are loose on purpose: lots of Nigerian mobile users share one IP.
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();
  private lastSweep = Date.now();

  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const rule =
      this.reflector.getAllAndOverride<IRateLimit>(RATE_LIMIT_KEY, [context.getHandler(), context.getClass()]) ??
      DEFAULT_LIMIT;
    const request = context.switchToHttp().getRequest<Request>();
    const now = Date.now();
    this.sweep(now);

    const route = `${request.method} ${(request.route as { path?: string } | undefined)?.path ?? request.path}`;
    const key = `${request.ip ?? 'unknown'}|${route}`;

    let entry = this.hits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + rule.windowSeconds * 1000 };
      this.hits.set(key, entry);
    }
    entry.count += 1;

    if (entry.count > rule.limit) {
      const seconds = Math.ceil((entry.resetAt - now) / 1000);
      throw new HttpException(
        `Too many requests. Please try again in ${seconds} seconds.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    return true;
  }

  // drop old windows so the map doesn't keep growing
  private sweep(now: number): void {
    if (now - this.lastSweep < SWEEP_EVERY_MS) return;

    this.lastSweep = now;
    for (const [key, entry] of this.hits) if (entry.resetAt <= now) this.hits.delete(key);
  }
}
