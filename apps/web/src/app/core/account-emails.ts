import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
  PasswordResetEmailResponse,
  VerificationEmailResponse,
} from '@saas-starter/shared';
import { apiResult } from './api-result';
import { AuthService } from './auth.service';

/** Same `code` shape as Firebase errors, for authErrorMessage. */
const authLikeError = (code: string, message: string) =>
  Object.assign(new Error(message), { code });

/**
 * Verification and password-reset emails. The api sends them (from the
 * app's domain, linking to its own /auth/action page); when it can't (no
 * provider configured, a provider failure, the api unreachable), Firebase
 * sends its own instead, so the user always gets an email.
 */
@Injectable({ providedIn: 'root' })
export class AccountEmails {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);

  /**
   * Emails the signed-in user a verification link. Throws an auth-style
   * error for what the user should see (rate or daily limit, read-only).
   */
  async sendVerification(): Promise<void> {
    // Refused as the user, before asking anyone (the api would too).
    if (this.auth.impersonatedBy()) {
      throw authLikeError(
        'app/impersonation-read-only',
        'Impersonated sessions are read-only',
      );
    }
    const result = await apiResult(
      this.http.post<VerificationEmailResponse>(
        '/api/auth/verification-email',
        {},
      ),
    );
    if (result.ok) {
      switch (result.value.delivery) {
        case 'sent':
        case 'already_verified':
          return;
        case 'daily_limit':
          throw authLikeError('app/email-daily-limit', 'Daily email limit');
        default: // disabled, failed
          return this.auth.resendVerification();
      }
    }
    if (result.error.status === 429) {
      throw authLikeError('auth/too-many-requests', 'Too many requests');
    }
    if (result.error.code === 'impersonation_read_only') {
      throw authLikeError('app/impersonation-read-only', result.error.message);
    }
    // Unreachable or failed: Firebase sends one instead. (If the api had
    // sent it just before failing, e.g. a proxy timeout, the user gets two
    // valid links: harmless.)
    return this.auth.resendVerification();
  }

  /**
   * Emails a password-reset link if the address has an account. Resolves the
   * same way either way, like Firebase's own reset.
   */
  async requestPasswordReset(email: string): Promise<void> {
    const result = await apiResult(
      this.http.post<PasswordResetEmailResponse>(
        '/api/auth/password-reset-email',
        { email },
      ),
    );
    if (result.ok) {
      if (result.value.delivery === 'disabled') {
        return this.auth.sendPasswordReset(email);
      }
      return;
    }
    if (result.error.status === 429) {
      throw authLikeError('auth/too-many-requests', 'Too many requests');
    }
    if (result.error.status === 400) {
      throw authLikeError('auth/invalid-email', 'Invalid email');
    }
    // Unreachable or failed: Firebase sends one instead (possibly a second,
    // harmless email if the api sent one just before failing).
    return this.auth.sendPasswordReset(email);
  }
}
