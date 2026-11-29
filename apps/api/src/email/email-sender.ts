import type { AppConfigService } from '../config/app-config.service';
import { type OutgoingEmail, ResendSender } from './resend';

/**
 * Sends the app's account emails (verification, password reset). Off when
 * Resend isn't configured: the web app then uses Firebase's own emails.
 */
export abstract class EmailSender {
  abstract readonly enabled: boolean;
  /** True when the provider accepted the email. Never throws. */
  abstract send(email: OutgoingEmail): Promise<boolean>;
}

export class NoopEmailSender extends EmailSender {
  readonly enabled = false;

  async send(): Promise<boolean> {
    return false;
  }
}

export class ResendEmailSender extends EmailSender {
  readonly enabled = true;

  constructor(private readonly sender: ResendSender) {
    super();
  }

  send(email: OutgoingEmail): Promise<boolean> {
    return this.sender.send(email);
  }
}

/** Resend when both email settings are configured, else no emails. */
export function createEmailSender(
  config: Pick<AppConfigService, 'email'>,
): EmailSender {
  const email = config.email;
  return email
    ? new ResendEmailSender(new ResendSender(email, 'Account email'))
    : new NoopEmailSender();
}
