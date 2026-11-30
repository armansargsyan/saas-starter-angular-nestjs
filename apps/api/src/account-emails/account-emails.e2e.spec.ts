import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { Global, type INestApplication, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage, ThrottlerStorageService } from '@nestjs/throttler';
import {
  DEMO_EMAIL,
  RESET_EMAILS_PER_ADDRESS_PER_DAY,
  VERIFICATION_EMAILS_PER_DAY,
} from '@saas-starter/shared';
import { configureApp } from '../app/configure-app';
import { FirebaseAuthGuard } from '../auth/firebase-auth.guard';
import { Clock } from '../common/clock';
import { AppConfigService } from '../config/app-config.service';
import {
  CATEGORY_EMAILS_PER_DAY,
  EMAILS_PER_DAY,
  EmailQuota,
  FakeEmailQuota,
} from '../email/email-quota';
import { EmailSender } from '../email/email-sender';
import type { OutgoingEmail } from '../email/resend';
import { IdentityProvider } from '../firebase/identity.provider';
import { AccountEmailsModule } from './account-emails.module';
import { RESET_RESPONSE_FLOOR_MS } from './account-emails.service';

// Token "<uid>" is <uid>@example.com, verified unless "<uid>:unverified";
// "<uid>:no-email" has no address; "<uid>:impersonated" is an admin's view.
const identity = {
  verifyIdToken: vi.fn(async (token: string) => {
    const [uid, flag] = token.split(':');
    return {
      uid,
      email: flag === 'no-email' ? undefined : `${uid}@example.com`,
      emailVerified: flag === undefined,
      issuedAt: new Date(),
      authTime: new Date(),
      impersonatedBy: flag === 'impersonated' ? 'admin1' : null,
      impersonatedAt: flag === 'impersonated' ? new Date() : null,
      signInProvider: flag === 'impersonated' ? 'custom' : 'password',
    };
  }),
  createEmailActionCode: vi.fn(
    async (kind: string, email: string): Promise<string | null> =>
      email.startsWith('nobody') ? null : `${kind}-code`,
  ),
};
const sender = {
  enabled: true,
  send: vi.fn<(email: OutgoingEmail) => Promise<boolean>>(async () => true),
};

@Global()
@Module({
  providers: [
    { provide: IdentityProvider, useValue: identity },
    {
      provide: AppConfigService,
      useValue: {
        appUrl: 'https://app.example.com',
        email: { resendApiKey: 're_' + 'dummy', from: 'a@example.com' },
      },
    },
  ],
  exports: [IdentityProvider, AppConfigService],
})
class FakeGlobalsModule {}

describe('account emails api', () => {
  let app: INestApplication;
  let baseUrl: string;
  let quota = new FakeEmailQuota();
  let throttles = new ThrottlerStorageService();
  const now = new Date('2026-06-01T12:00:00Z');

  const post = async (path: string, as?: string, body?: unknown) => {
    const res = await fetch(`${baseUrl}/api/auth/${path}`, {
      method: 'POST',
      headers: {
        ...(as && { Authorization: `Bearer ${as}` }),
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return {
      status: res.status,
      body: (text ? JSON.parse(text) : null) as Record<string, unknown>,
    };
  };
  const verification = (as = 'ann:unverified') =>
    post('verification-email', as);
  const reset = (email: string) =>
    post('password-reset-email', undefined, { email });
  const sentEmail = () => sender.send.mock.calls[0]?.[0] as OutgoingEmail;
  const linkIn = (email: OutgoingEmail) =>
    new URL(
      /(https:\/\/app\.example\.com\/auth\/action\?\S+)/.exec(
        email.text,
      )?.[1] ?? '',
    );

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [FakeGlobalsModule, AccountEmailsModule],
      providers: [{ provide: APP_GUARD, useClass: FirebaseAuthGuard }],
    })
      .overrideProvider(EmailSender)
      .useValue(sender)
      .overrideProvider(EmailQuota)
      .useValue({
        reserve: (...args: Parameters<FakeEmailQuota['reserve']>) =>
          quota.reserve(...args),
        peek: (...args: Parameters<FakeEmailQuota['peek']>) =>
          quota.peek(...args),
      })
      // Timing is tested on the service with a small floor of its own.
      .overrideProvider(RESET_RESPONSE_FLOOR_MS)
      .useValue(0)
      .overrideProvider(Clock)
      .useValue({ now: () => now })
      .overrideProvider(ThrottlerStorage)
      .useValue({
        increment: (
          ...args: Parameters<ThrottlerStorageService['increment']>
        ) => throttles.increment(...args),
      })
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureApp(app, { trustProxyHops: 1 });
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
  });

  afterAll(async () => {
    throttles.onApplicationShutdown();
    await app.close();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    sender.enabled = true;
    sender.send.mockResolvedValue(true);
    quota = new FakeEmailQuota();
    throttles.onApplicationShutdown();
    throttles = new ThrottlerStorageService();
  });

  describe('POST /api/auth/verification-email', () => {
    it('emails a link to the app’s own action page', async () => {
      const res = await verification();

      expect(res).toEqual({ status: 200, body: { delivery: 'sent' } });
      expect(identity.createEmailActionCode).toHaveBeenCalledWith(
        'verifyEmail',
        'ann@example.com',
      );
      const email = sentEmail();
      expect(email.to).toBe('ann@example.com');
      expect(email.subject).toBe('Verify your email for SaaS Starter');
      const link = linkIn(email);
      expect(link.pathname).toBe('/auth/action');
      expect(link.searchParams.get('mode')).toBe('verifyEmail');
      expect(link.searchParams.get('oobCode')).toBe('verifyEmail-code');
      expect(link.searchParams.get('continueUrl')).toBe(
        'https://app.example.com/dashboard',
      );
      expect(email.idempotencyKey).toMatch(/^verify-[0-9a-f]{32}$/);
    });

    it('needs a signed-in user', async () => {
      expect((await post('verification-email')).status).toBe(401);
      expect(sender.send).not.toHaveBeenCalled();
    });

    it('does nothing for a verified account', async () => {
      expect((await verification('ann')).body).toEqual({
        delivery: 'already_verified',
      });
      expect(identity.createEmailActionCode).not.toHaveBeenCalled();
    });

    it('says disabled without a provider (the web app then uses Firebase)', async () => {
      sender.enabled = false;

      expect((await verification()).body).toEqual({ delivery: 'disabled' });
      expect(identity.createEmailActionCode).not.toHaveBeenCalled();
    });

    it(`allows ${VERIFICATION_EMAILS_PER_DAY} a day per account`, async () => {
      quota.counts.set('2026-06-01:verify:ann', VERIFICATION_EMAILS_PER_DAY);

      expect((await verification()).body).toEqual({ delivery: 'daily_limit' });
      expect(sender.send).not.toHaveBeenCalled();
      // Checked before asking Firebase for a code.
      expect(identity.createEmailActionCode).not.toHaveBeenCalled();
    });

    it('lets Firebase send it when the app’s allowance is used up', async () => {
      quota.counts.set('2026-06-01:account', CATEGORY_EMAILS_PER_DAY.account);

      expect((await verification()).body).toEqual({ delivery: 'disabled' });
      expect(sender.send).not.toHaveBeenCalled();
    });

    it('uses no allowance when there is no code to send', async () => {
      identity.createEmailActionCode.mockResolvedValueOnce(null);

      expect((await verification()).body).toEqual({ delivery: 'failed' });
      expect(quota.counts.size).toBe(0);
    });

    it('refuses an account without an email address', async () => {
      expect((await verification('ann:no-email')).status).toBe(400);
    });

    it('refuses an admin viewing as the user (read-only)', async () => {
      const res = await verification('ann:impersonated');

      expect(res.status).toBe(403);
      expect(res.body['code']).toBe('impersonation_read_only');
      expect(sender.send).not.toHaveBeenCalled();
    });

    it('reports a failure (provider, Firebase or quota) as failed', async () => {
      sender.send.mockResolvedValueOnce(false);
      expect((await verification()).body).toEqual({ delivery: 'failed' });

      identity.createEmailActionCode.mockRejectedValueOnce(new Error('down'));
      expect((await verification()).body).toEqual({ delivery: 'failed' });

      quota.reserve = async () => {
        throw new Error('contention');
      };
      expect((await verification()).body).toEqual({ delivery: 'failed' });
    });

    it('rate-limits per user', async () => {
      const statuses = [];
      for (let i = 0; i < 6; i++) statuses.push((await verification()).status);

      expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
    });
  });

  describe('POST /api/auth/password-reset-email', () => {
    it('emails a reset link to an account’s address', async () => {
      const res = await reset(' Ann@Example.com ');

      expect(res).toEqual({ status: 200, body: { delivery: 'sent' } });
      expect(identity.createEmailActionCode).toHaveBeenCalledWith(
        'resetPassword',
        'ann@example.com',
      );
      const email = sentEmail();
      expect(email.to).toBe('ann@example.com');
      expect(email.subject).toBe('Reset your SaaS Starter password');
      const link = linkIn(email);
      expect(link.searchParams.get('mode')).toBe('resetPassword');
      expect(link.searchParams.get('oobCode')).toBe('resetPassword-code');
      expect(link.searchParams.get('continueUrl')).toBe(
        'https://app.example.com/login',
      );
    });

    it('answers the same for an unknown address, using no allowance', async () => {
      const res = await reset('nobody@example.com');

      expect(res.body).toEqual({ delivery: 'sent' });
      expect(sender.send).not.toHaveBeenCalled();
      expect(quota.counts.size).toBe(0);
    });

    it(`sends at most ${RESET_EMAILS_PER_ADDRESS_PER_DAY} a day to one address, answering the same`, async () => {
      for (let i = 0; i < RESET_EMAILS_PER_ADDRESS_PER_DAY + 1; i++) {
        expect((await reset('ann@example.com')).body).toEqual({
          delivery: 'sent',
        });
      }
      expect(sender.send).toHaveBeenCalledTimes(
        RESET_EMAILS_PER_ADDRESS_PER_DAY,
      );
      // No address in the quota keys.
      expect([...quota.counts.keys()].join()).not.toContain('ann');
      expect([...quota.counts.keys()].join()).not.toContain('example');
    });

    it('hands over to Firebase for everyone when the app’s allowance is used up', async () => {
      quota.counts.set('2026-06-01', EMAILS_PER_DAY);

      // The same answer for a known and an unknown address, before any lookup.
      expect((await reset('ann@example.com')).body).toEqual({
        delivery: 'disabled',
      });
      expect((await reset('nobody@example.com')).body).toEqual({
        delivery: 'disabled',
      });
      expect(identity.createEmailActionCode).not.toHaveBeenCalled();
    });

    it('hands over to Firebase when the lookup fails (for any address)', async () => {
      identity.createEmailActionCode.mockRejectedValueOnce(new Error('down'));

      expect((await reset('ann@example.com')).body).toEqual({
        delivery: 'disabled',
      });
    });

    it('hides what happens after the lookup (a send failure)', async () => {
      sender.send.mockResolvedValueOnce(false);

      expect((await reset('ann@example.com')).body).toEqual({
        delivery: 'sent',
      });
    });

    it('never emails the shared demo account', async () => {
      expect((await reset(DEMO_EMAIL)).body).toEqual({ delivery: 'sent' });
      expect(identity.createEmailActionCode).not.toHaveBeenCalled();
    });

    it('says disabled without a provider', async () => {
      sender.enabled = false;

      expect((await reset('ann@example.com')).body).toEqual({
        delivery: 'disabled',
      });
      expect(identity.createEmailActionCode).not.toHaveBeenCalled();
    });

    it('validates the body', async () => {
      expect((await reset('not-an-email')).status).toBe(400);
      expect(
        (
          await post('password-reset-email', undefined, {
            email: 'a@b.co',
            x: 1,
          })
        ).status,
      ).toBe(400);
    });

    it('rate-limits per IP', async () => {
      const statuses = [];
      for (let i = 0; i < 6; i++) {
        statuses.push((await reset(`u${i}@example.com`)).status);
      }

      expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
    });
  });
});
