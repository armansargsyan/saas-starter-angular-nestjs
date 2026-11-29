import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import {
  DEMO_EMAIL,
  DEMO_UID,
  type PasswordResetEmailResponse,
  RESET_EMAILS_PER_ADDRESS_PER_DAY,
  VERIFICATION_EMAILS_PER_DAY,
  type VerificationEmailResponse,
} from '@saas-starter/shared';
import { createHmac } from 'node:crypto';
import type { AuthUser } from '../auth/auth-user';
import { Clock } from '../common/clock';
import { AppConfigService } from '../config/app-config.service';
import { EmailQuota } from '../email/email-quota';
import { EmailSender } from '../email/email-sender';
import {
  type EmailActionKind,
  IdentityProvider,
} from '../firebase/identity.provider';
import {
  renderPasswordResetEmail,
  renderVerificationEmail,
} from './account-email.templates';

/**
 * The least time a reset request takes, whether or not the address has an
 * account (only one that does gets a Firestore write and a Resend call), so
 * response times don't reveal which addresses are registered. Known limit:
 * when Resend is unusually slow (beyond the floor, up to its 10 s timeout),
 * a registered address still answers later. Sending after the response
 * isn't an option: Cloud Run throttles CPU once a response is sent.
 */
export const RESET_RESPONSE_FLOOR_MS = Symbol('RESET_RESPONSE_FLOOR_MS');
export const DEFAULT_RESET_RESPONSE_FLOOR_MS = 1500;

/**
 * Verification and password-reset emails, sent by the app so their links
 * open its own /auth/action page (Firebase's hosted page can't be swapped
 * out on this project). Firebase only makes the one-time codes.
 *
 * `disabled` means "the app won't send this one": the web app then asks
 * Firebase to send its own email, so the user always gets one.
 */
@Injectable()
export class AccountEmailsService {
  private readonly logger = new Logger(AccountEmailsService.name);

  constructor(
    private readonly sender: EmailSender,
    private readonly quota: EmailQuota,
    private readonly identity: IdentityProvider,
    private readonly config: AppConfigService,
    private readonly clock: Clock,
    @Inject(RESET_RESPONSE_FLOOR_MS) private readonly resetFloorMs: number,
  ) {}

  /** Sends the signed-in user a link to verify their own email. */
  async sendVerification(user: AuthUser): Promise<VerificationEmailResponse> {
    if (!user.email) {
      throw new BadRequestException('This account has no email address');
    }
    // From the token: a user who verified elsewhere but still holds an
    // older token gets one more email, which is harmless.
    if (user.emailVerified || user.uid === DEMO_UID) {
      return { delivery: 'already_verified' };
    }
    if (!this.sender.enabled) return { delivery: 'disabled' };
    const key = `verify:${user.uid}`;
    try {
      // A cheap check first: no Firebase code when nothing would be sent.
      const room = await this.quota.peek(
        'account',
        key,
        VERIFICATION_EMAILS_PER_DAY,
        this.clock.now(),
      );
      if (room !== 'ok') return toVerificationLimit(room);
      const code = await this.identity.createEmailActionCode(
        'verifyEmail',
        user.email,
      );
      if (!code) return { delivery: 'failed' };
      const quota = await this.quota.reserve(
        'account',
        key,
        VERIFICATION_EMAILS_PER_DAY,
        this.clock.now(),
      );
      if (quota !== 'ok') return toVerificationLimit(quota);
      const sent = await this.sender.send({
        to: user.email,
        ...renderVerificationEmail(
          user.email,
          this.actionLink('verifyEmail', code, '/dashboard'),
        ),
        idempotencyKey: `verify-${this.hash(code)}`,
      });
      return { delivery: sent ? 'sent' : 'failed' };
    } catch {
      this.logger.warn('Verification email failed');
      return { delivery: 'failed' };
    }
  }

  /**
   * Sends a password-reset link if the address has an account. The answer
   * never depends on whether it does: `sent` (or silently nothing), or
   * `disabled` for reasons that apply to every address alike (no provider,
   * the app's allowance used up, Firebase or Firestore failing).
   */
  async sendPasswordReset(email: string): Promise<PasswordResetEmailResponse> {
    const started = Date.now();
    try {
      return await this.reset(email);
    } finally {
      const left = this.resetFloorMs - (Date.now() - started);
      if (left > 0) await new Promise((resolve) => setTimeout(resolve, left));
    }
  }

  private async reset(email: string): Promise<PasswordResetEmailResponse> {
    if (!this.sender.enabled) return { delivery: 'disabled' };
    // Nobody can read the shared demo account's mail (example.com).
    if (email === DEMO_EMAIL) return { delivery: 'sent' };
    let code: string | null;
    try {
      // Checked for every address alike, before the lookup.
      const room = await this.quota.peek('account', '', 1, this.clock.now());
      if (room === 'app_limit') return { delivery: 'disabled' };
      // Unknown addresses stop here, before using any allowance: guessing
      // addresses can't use up the app's emails.
      code = await this.identity.createEmailActionCode('resetPassword', email);
    } catch {
      this.logger.warn('Password-reset email: lookup failed');
      return { delivery: 'disabled' };
    }
    if (!code) return { delivery: 'sent' };
    // From here on the address has an account: every outcome looks alike.
    try {
      const quota = await this.quota.reserve(
        'account',
        // Per address, so one inbox can't be flooded.
        `reset:${this.hash(email)}`,
        RESET_EMAILS_PER_ADDRESS_PER_DAY,
        this.clock.now(),
      );
      if (quota !== 'ok') return { delivery: 'sent' };
      await this.sender.send({
        to: email,
        ...renderPasswordResetEmail(
          email,
          this.actionLink('resetPassword', code, '/login'),
        ),
        idempotencyKey: `reset-${this.hash(code)}`,
      });
    } catch {
      this.logger.warn('Password-reset email failed');
    }
    return { delivery: 'sent' };
  }

  /** The app's own action page; Firebase's link format, our origin. */
  private actionLink(
    mode: EmailActionKind,
    code: string,
    continuePath: string,
  ): string {
    const url = new URL('/auth/action', this.config.appUrl);
    url.searchParams.set('mode', mode);
    url.searchParams.set('oobCode', code);
    url.searchParams.set(
      'continueUrl',
      new URL(continuePath, this.config.appUrl).toString(),
    );
    return url.toString();
  }

  /**
   * Quota and idempotency keys hold a keyed hash, never an address or a
   * code: without the server's secret (the Resend key, set whenever these
   * emails are on), a list of addresses can't be matched against them.
   * Rotating that key mid-day starts each address's and account's daily
   * count over (the app's own totals stay).
   */
  private hash(value: string): string {
    return createHmac('sha256', this.config.email?.resendApiKey ?? '')
      .update(value)
      .digest('hex')
      .slice(0, 32);
  }
}

/**
 * The account's own limit is the user's to know; the app's limit isn't
 * their doing: Firebase sends this one instead.
 */
function toVerificationLimit(
  result: 'key_limit' | 'app_limit',
): VerificationEmailResponse {
  return { delivery: result === 'key_limit' ? 'daily_limit' : 'disabled' };
}
