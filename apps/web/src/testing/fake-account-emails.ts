import type { AccountEmails } from '../app/core/account-emails';

/** Stand-in for AccountEmails (no HTTP in page tests): the calls are spies. */
export class FakeAccountEmails implements Pick<
  AccountEmails,
  'sendVerification' | 'requestPasswordReset'
> {
  readonly sendVerification = vi.fn<() => Promise<void>>(async () => undefined);
  readonly requestPasswordReset = vi.fn<(email: string) => Promise<void>>(
    async () => undefined,
  );
}
