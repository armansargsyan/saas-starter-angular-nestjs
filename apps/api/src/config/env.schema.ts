import { z } from 'zod';

const nonEmpty = z
  .string({ error: 'is required' })
  .trim()
  .min(1, 'is required');

const prefixed = (prefix: string, what: string) =>
  nonEmpty.refine(
    (value) => value.startsWith(prefix) && value.length > prefix.length,
    {
      message: `must be a ${what} (${prefix}…)`,
    },
  );

/**
 * Every environment variable the api reads. Validated once at startup, so a
 * bad deploy fails immediately instead of on the first request that needs it.
 */
export const envSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),

  // Public origin of the app (web + short links), e.g. https://example.web.app.
  // Short URLs are built from it, and links pointing back to it are refused.
  APP_URL: nonEmpty
    .pipe(z.url({ protocol: /^https?$/, error: 'must be an http(s) URL' }))
    .transform((value) => new URL(value).origin),
  // Proxies in front of the api that append to X-Forwarded-For (Cloud Run: 1;
  // Firebase Hosting -> Cloud Run: 2). Used to find the real client IP.
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(1),

  // Firebase Admin. Credentials come from Application Default Credentials
  // (Cloud Run's service account, or GOOGLE_APPLICATION_CREDENTIALS locally);
  // the SDK reads *_EMULATOR_HOST itself when the emulators are running.
  FIREBASE_PROJECT_ID: nonEmpty,

  // One-click sign-in to the shared demo account (POST /api/auth/demo). Seed
  // it first: `npx nx seed-demo api`. Anyone can then use that account.
  DEMO_ENABLED: z
    .enum(['true', 'false'], { error: 'must be true or false' })
    .default('false')
    .transform((value) => value === 'true'),

  // Stripe, test mode only: a live key is rejected outright.
  STRIPE_SECRET_KEY: prefixed('sk_test_', 'test-mode secret key'),
  STRIPE_WEBHOOK_SECRET: prefixed('whsec_', 'webhook signing secret'),
  STRIPE_PRICE_PRO: prefixed('price_', 'Stripe price id'),
  STRIPE_PRICE_TEAM: prefixed('price_', 'Stripe price id'),

  // Invite emails through Resend. Optional: without both, no email is sent
  // and the inviter shares the link. EMAIL_FROM must be on a domain verified
  // in Resend, e.g. `SaaS Starter <invites@example.com>`.
  RESEND_API_KEY: prefixed('re_', 'Resend API key').optional(),
  EMAIL_FROM: nonEmpty
    .refine((value) => !/[\r\n]/.test(value), 'must be a single line')
    .refine(
      (value) =>
        /^[^<>@\s]+@[^<>@\s]+\.[^<>@\s]+$/.test(value) ||
        /^[^<>]+<[^<>@\s]+@[^<>@\s]+\.[^<>@\s]+>$/.test(value),
      'must be an address, or "Name <address>"',
    )
    .optional(),
});

/**
 * The email settings come as a pair. Checked apart from the schema, so it's
 * reported together with any other problem (an object refinement would be
 * skipped while a field is missing).
 */
function emailPairProblem(input: Record<string, unknown>): string | null {
  const key = input['RESEND_API_KEY'] !== undefined;
  const from = input['EMAIL_FROM'] !== undefined;
  if (key === from) return null;
  return `  - ${key ? 'EMAIL_FROM' : 'RESEND_API_KEY'}: is required when the other email setting is set`;
}

export type Env = z.infer<typeof envSchema>;

/**
 * `validate` hook for `ConfigModule.forRoot`. The error names the variables
 * and what is wrong with them, never their values.
 */
export function validateEnv(raw: Record<string, unknown>): Env {
  // Treat `KEY=` (empty, as in .env.example) the same as an unset variable.
  const input = Object.fromEntries(
    Object.entries(raw).filter(([, value]) => value !== ''),
  );
  const result = envSchema.safeParse(input);
  const problems = [
    ...(result.success
      ? []
      : result.error.issues.map(
          (issue) => `  - ${issue.path.join('.')}: ${issue.message}`,
        )),
    emailPairProblem(input),
  ].filter((problem) => problem !== null);
  if (!result.success || problems.length) {
    throw new Error(
      `Invalid environment configuration:\n${problems.join('\n')}`,
    );
  }
  return result.data;
}
