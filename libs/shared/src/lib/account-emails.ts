import { z } from 'zod';

/**
 * Verification and password-reset emails, sent by the api (through Resend)
 * instead of Firebase, so their links open the app's own /auth/action page.
 * When the api can't send (`disabled`, or `failed` for verification), the
 * web app falls back to Firebase's own emails.
 */

/** Verification emails one account can request per UTC day. */
export const VERIFICATION_EMAILS_PER_DAY = 5;
/** Password-reset emails one address can receive per UTC day. */
export const RESET_EMAILS_PER_ADDRESS_PER_DAY = 3;

/**
 * - `sent`: handed to the email provider
 * - `disabled`: no provider configured (use Firebase's email)
 * - `already_verified`: nothing to do
 * - `daily_limit`: today's allowance is used up
 * - `failed`: the provider refused or didn't answer (use Firebase's email)
 */
export type VerificationEmailDelivery =
  'sent' | 'disabled' | 'already_verified' | 'daily_limit' | 'failed';

/** Response of `POST /api/auth/verification-email`. */
export interface VerificationEmailResponse {
  delivery: VerificationEmailDelivery;
}

/**
 * Response of `POST /api/auth/password-reset-email`. Never says whether the
 * address has an account (or hit a limit): only whether the app sends these
 * emails at all.
 */
export interface PasswordResetEmailResponse {
  delivery: 'sent' | 'disabled';
}

/** Body of `POST /api/auth/password-reset-email`. */
export const passwordResetEmailSchema = z.strictObject({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .max(254, 'must be at most 254 characters')
    .pipe(z.email({ error: 'must be an email address' })),
});
