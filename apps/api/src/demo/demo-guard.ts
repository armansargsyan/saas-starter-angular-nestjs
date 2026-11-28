import { ForbiddenException } from '@nestjs/common';
import {
  type ApiErrorBody,
  DEMO_MAX_LINKS,
  DEMO_UID,
  DEMO_WORKSPACE_IDS,
  isDemoTarget,
} from '@saas-starter/shared';
import type { AuthUser } from '../auth/auth-user';

/**
 * Everyone shares the demo account, so it can't do what would outlive a
 * re-seed or reach real people and money: change or delete itself, pay,
 * create teams, invite or join. `what` completes "…in the demo".
 */
export function refuseForDemo(user: AuthUser, what: string): void {
  if (user.uid !== DEMO_UID) return;
  const body: ApiErrorBody<'demo_account'> = {
    statusCode: 403,
    code: 'demo_account',
    message: `${what} isn’t possible in the shared demo account. Sign up to try it with your own account.`,
  };
  throw new ForbiddenException(body);
}

/**
 * Links in the demo's workspaces may only point to example domains, or
 * anyone could use the demo as an open redirector (phishing, spam).
 */
export function assertDemoTarget(workspaceId: string, targetUrl: string): void {
  if (!DEMO_WORKSPACE_IDS.includes(workspaceId) || isDemoTarget(targetUrl)) {
    return;
  }
  const body: ApiErrorBody<'demo_account'> = {
    statusCode: 403,
    code: 'demo_account',
    message:
      'Links in the shared demo account can only point to example.com, example.org or example.net.',
  };
  throw new ForbiddenException(body);
}

/** Refuses a new link once a demo workspace holds DEMO_MAX_LINKS. */
export async function assertDemoRoom(
  workspaceId: string,
  count: () => Promise<number>,
): Promise<void> {
  if (!DEMO_WORKSPACE_IDS.includes(workspaceId)) return;
  if ((await count()) < DEMO_MAX_LINKS) return;
  const body: ApiErrorBody<'demo_account'> = {
    statusCode: 403,
    code: 'demo_account',
    message: `The shared demo account holds at most ${DEMO_MAX_LINKS} links per workspace. Delete one, or sign up for your own account.`,
  };
  throw new ForbiddenException(body);
}
