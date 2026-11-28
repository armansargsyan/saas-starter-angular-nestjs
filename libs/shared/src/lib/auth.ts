import type { PlanId } from './plans';

/** Global role, from the `role` Firebase custom claim. */
export type Role = 'user' | 'admin';

/** Response of `GET /api/auth/me`. */
export interface MeResponse {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  role: Role;
  /** Effective plan of the caller's personal workspace. */
  plan: PlanId;
  /** Set when an admin is impersonating this user (read-only session). */
  impersonatedBy: string | null;
}

/**
 * The shared demo account, created by `apps/api/scripts/seed-demo.mts`
 * (`apps/api/src/demo/demo-seed.ts` repeats these: a spec checks they match).
 */
export const DEMO_UID = 'demo-user';
export const DEMO_EMAIL = 'demo@example.com';
export const DEMO_DISPLAY_NAME = 'Demo User';
/** The demo's team workspace (its personal one is `DEMO_UID`). */
export const DEMO_TEAM_ID = 'demo-team';
export const DEMO_WORKSPACE_IDS: readonly string[] = [DEMO_UID, DEMO_TEAM_ID];
/**
 * Hosts demo links may point to (and redirect to). Anyone can use the demo
 * account, so it must not become an open redirector for arbitrary sites.
 */
export const DEMO_TARGET_HOSTS: readonly string[] = [
  'example.com',
  'example.org',
  'example.net',
];

/**
 * Links a demo workspace may hold. The Team plan has no limit, and every
 * visitor shares the account: this caps what a script can pile into it.
 */
export const DEMO_MAX_LINKS = 50;

/** Whether a URL is on a demo target host (or a subdomain of one). */
export function isDemoTarget(url: string): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase().replace(/\.$/, '');
  } catch {
    return false;
  }
  return DEMO_TARGET_HOSTS.some(
    (allowed) => host === allowed || host.endsWith(`.${allowed}`),
  );
}

/** `GET /api/auth/demo`: whether the one-click demo is on. */
export interface DemoStatusResponse {
  enabled: boolean;
}

/** `POST /api/auth/demo`: sign in to the shared demo account with this. */
export interface DemoSignInResponse {
  customToken: string;
}
