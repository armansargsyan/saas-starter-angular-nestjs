import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { FakeAuth } from '../../testing/fake-auth';
import { settle } from '../../testing/settle';
import { AccountEmails } from './account-emails';
import { AuthService } from './auth.service';

const VERIFY = '/api/auth/verification-email';
const RESET = '/api/auth/password-reset-email';

describe('AccountEmails', () => {
  let auth: FakeAuth;
  let emails: AccountEmails;
  let http: HttpTestingController;

  beforeEach(() => {
    auth = new FakeAuth();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: auth },
      ],
    });
    emails = TestBed.inject(AccountEmails);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  /** Starts the call, answers the request, and returns the outcome. */
  const run = async (
    call: () => Promise<void>,
    url: string,
    reply: (req: ReturnType<HttpTestingController['expectOne']>) => void,
  ) => {
    const done = call().then(
      () => 'ok' as const,
      (err: { code?: string }) => err.code ?? 'error',
    );
    await settle();
    reply(http.expectOne(url));
    return done;
  };

  describe('sendVerification', () => {
    it.each(['sent', 'already_verified'])(
      'is done when the api says %s',
      async (delivery) => {
        const outcome = await run(
          () => emails.sendVerification(),
          VERIFY,
          (req) => req.flush({ delivery }),
        );

        expect(outcome).toBe('ok');
        expect(auth.resendVerification).not.toHaveBeenCalled();
      },
    );

    it.each(['disabled', 'failed'])(
      'falls back to Firebase when the api says %s',
      async (delivery) => {
        await run(
          () => emails.sendVerification(),
          VERIFY,
          (req) => req.flush({ delivery }),
        );

        expect(auth.resendVerification).toHaveBeenCalledTimes(1);
      },
    );

    it('falls back to Firebase when the api is unreachable or fails', async () => {
      await run(
        () => emails.sendVerification(),
        VERIFY,
        (req) => req.error(new ProgressEvent('error')),
      );
      await run(
        () => emails.sendVerification(),
        VERIFY,
        (req) => req.flush({}, { status: 500, statusText: 'Error' }),
      );

      expect(auth.resendVerification).toHaveBeenCalledTimes(2);
    });

    it('reports limits instead of falling back', async () => {
      expect(
        await run(
          () => emails.sendVerification(),
          VERIFY,
          (req) => req.flush({ delivery: 'daily_limit' }),
        ),
      ).toBe('app/email-daily-limit');
      expect(
        await run(
          () => emails.sendVerification(),
          VERIFY,
          (req) => req.flush({}, { status: 429, statusText: 'Too Many' }),
        ),
      ).toBe('auth/too-many-requests');
      expect(auth.resendVerification).not.toHaveBeenCalled();
    });

    it('reports the api’s read-only refusal, but falls back on any other 403', async () => {
      expect(
        await run(
          () => emails.sendVerification(),
          VERIFY,
          (req) =>
            req.flush(
              {
                statusCode: 403,
                code: 'impersonation_read_only',
                message: 'Impersonated sessions are read-only',
              },
              { status: 403, statusText: 'Forbidden' },
            ),
        ),
      ).toBe('app/impersonation-read-only');
      expect(auth.resendVerification).not.toHaveBeenCalled();

      await run(
        () => emails.sendVerification(),
        VERIFY,
        (req) => req.flush({}, { status: 403, statusText: 'Forbidden' }),
      );
      expect(auth.resendVerification).toHaveBeenCalledTimes(1);
    });

    it('refuses while impersonating, asking no one', async () => {
      auth.impersonatedBy.set('admin1');

      await expect(emails.sendVerification()).rejects.toMatchObject({
        code: 'app/impersonation-read-only',
      });
      http.expectNone(VERIFY);
      expect(auth.resendVerification).not.toHaveBeenCalled();
    });
  });

  describe('requestPasswordReset', () => {
    it('sends the address to the api, and is done', async () => {
      const outcome = await run(
        () => emails.requestPasswordReset('ann@example.com'),
        RESET,
        (req) => {
          expect(req.request.body).toEqual({ email: 'ann@example.com' });
          req.flush({ delivery: 'sent' });
        },
      );

      expect(outcome).toBe('ok');
      expect(auth.sendPasswordReset).not.toHaveBeenCalled();
    });

    it('falls back to Firebase when disabled or the api fails', async () => {
      await run(
        () => emails.requestPasswordReset('ann@example.com'),
        RESET,
        (req) => req.flush({ delivery: 'disabled' }),
      );
      await run(
        () => emails.requestPasswordReset('ann@example.com'),
        RESET,
        (req) => req.error(new ProgressEvent('error')),
      );

      expect(auth.sendPasswordReset).toHaveBeenCalledTimes(2);
      expect(auth.sendPasswordReset).toHaveBeenCalledWith('ann@example.com');
    });

    it('reports a rate limit or an invalid address', async () => {
      expect(
        await run(
          () => emails.requestPasswordReset('ann@example.com'),
          RESET,
          (req) => req.flush({}, { status: 429, statusText: 'Too Many' }),
        ),
      ).toBe('auth/too-many-requests');
      expect(
        await run(
          () => emails.requestPasswordReset('x'),
          RESET,
          (req) =>
            req.flush(
              { issues: [{ path: 'email', message: 'must be an email' }] },
              { status: 400, statusText: 'Bad Request' },
            ),
        ),
      ).toBe('auth/invalid-email');
      expect(auth.sendPasswordReset).not.toHaveBeenCalled();
    });
  });
});
