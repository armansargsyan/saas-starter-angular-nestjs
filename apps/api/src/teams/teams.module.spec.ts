import { describe, expect, it } from 'vitest';
import { NoopInviteMailer, ResendInviteMailer } from './invite.mailer';
import { createInviteMailer } from './teams.module';

describe('createInviteMailer', () => {
  it('sends through Resend when email is configured', () => {
    const mailer = createInviteMailer({
      email: { resendApiKey: 're_' + 'dummy', from: 'a@example.com' },
    });
    expect(mailer).toBeInstanceOf(ResendInviteMailer);
    expect(mailer.enabled).toBe(true);
  });

  it('sends nothing without email settings', () => {
    const mailer = createInviteMailer({ email: null });
    expect(mailer).toBeInstanceOf(NoopInviteMailer);
    expect(mailer.enabled).toBe(false);
  });
});
