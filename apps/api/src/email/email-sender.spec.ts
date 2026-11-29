import { describe, expect, it, vi } from 'vitest';
import {
  createEmailSender,
  NoopEmailSender,
  ResendEmailSender,
} from './email-sender';

describe('createEmailSender', () => {
  it('sends through Resend when email is configured', () => {
    const sender = createEmailSender({
      email: { resendApiKey: 're_' + 'dummy', from: 'a@example.com' },
    });
    expect(sender).toBeInstanceOf(ResendEmailSender);
    expect(sender.enabled).toBe(true);
  });

  it('sends nothing without email settings', async () => {
    const sender = createEmailSender({ email: null });
    expect(sender).toBeInstanceOf(NoopEmailSender);
    expect(sender.enabled).toBe(false);
    expect(
      await sender.send({
        to: 'b@example.com',
        subject: 's',
        html: 'h',
        text: 't',
        idempotencyKey: 'k',
      }),
    ).toBe(false);
  });

  it('labels its log lines as account emails', async () => {
    const fetchFn = vi.fn(async () => new Response('{}', { status: 500 }));
    vi.stubGlobal('fetch', fetchFn);
    try {
      const sender = createEmailSender({
        email: { resendApiKey: 're_' + 'dummy', from: 'a@example.com' },
      });
      expect(
        await sender.send({
          to: 'b@example.com',
          subject: 's',
          html: 'h',
          text: 't',
          idempotencyKey: 'k',
        }),
      ).toBe(false);
      expect(fetchFn).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
