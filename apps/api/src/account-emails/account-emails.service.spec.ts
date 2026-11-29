import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Clock } from '../common/clock';
import type { AppConfigService } from '../config/app-config.service';
import { FakeEmailQuota } from '../email/email-quota';
import type { EmailSender } from '../email/email-sender';
import type { IdentityProvider } from '../firebase/identity.provider';
import { AccountEmailsService } from './account-emails.service';

const FLOOR_MS = 1500;

function service(knows: boolean) {
  const sender = {
    enabled: true,
    // A registered address also waits for Resend.
    send: vi.fn(
      () => new Promise<boolean>((r) => setTimeout(() => r(true), 300)),
    ),
  };
  return new AccountEmailsService(
    sender as unknown as EmailSender,
    new FakeEmailQuota(),
    {
      createEmailActionCode: vi.fn(async () => (knows ? 'code' : null)),
    } as unknown as IdentityProvider,
    {
      appUrl: 'https://app.example.com',
      email: { resendApiKey: 're_' + 'dummy', from: 'a@example.com' },
    } as unknown as AppConfigService,
    { now: () => new Date('2026-06-01T12:00:00Z') } as Clock,
    FLOOR_MS,
  );
}

/** Milliseconds (on the fake clock) until the reset answers. */
async function answerTime(knows: boolean): Promise<number> {
  let done = false;
  void service(knows)
    .sendPasswordReset('ann@example.com')
    .then(() => (done = true));
  let elapsed = 0;
  while (!done && elapsed < 20_000) {
    await vi.advanceTimersByTimeAsync(10);
    elapsed += 10;
  }
  return elapsed;
}

describe('AccountEmailsService password reset timing', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('answers after the same floor for registered and unknown addresses', async () => {
    const known = await answerTime(true);
    const unknown = await answerTime(false);

    expect(known).toBe(FLOOR_MS);
    expect(unknown).toBe(FLOOR_MS);
  });
});
