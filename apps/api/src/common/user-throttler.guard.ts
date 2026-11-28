import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { DEMO_UID } from '@saas-starter/shared';
import type { AuthenticatedRequest } from '../auth/auth-user';

/**
 * Rate limits per signed-in user (set by the global auth guard), else per
 * IP. Everyone shares the demo account: it's counted per IP too, so one
 * visitor can't use up the limits for all the others.
 */
@Injectable()
export class UserThrottlerGuard extends ThrottlerGuard {
  protected override async getTracker(
    req: AuthenticatedRequest & { ip?: string },
  ): Promise<string> {
    const ip = `ip:${req.ip ?? 'unknown'}`;
    if (!req.user) return ip;
    const uid = `uid:${req.user.uid}`;
    return req.user.uid === DEMO_UID ? `${uid}:${ip}` : uid;
  }
}
