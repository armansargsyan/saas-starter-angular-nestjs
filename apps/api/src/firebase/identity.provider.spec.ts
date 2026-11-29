import { describe, expect, it, vi } from 'vitest';
import type { Auth } from 'firebase-admin/auth';
import { FirebaseIdentityProvider } from './identity.provider';

function provider(auth: Partial<Record<keyof Auth, unknown>>) {
  return new FirebaseIdentityProvider(auth as unknown as Auth);
}

describe('FirebaseIdentityProvider', () => {
  describe('verifyIdToken', () => {
    it('checks revocation and maps the claims it needs', async () => {
      const verifyIdToken = vi.fn().mockResolvedValue({
        uid: 'u1',
        email: 'a@example.com',
        email_verified: true,
        iat: 1_780_000_000,
        auth_time: 1_779_999_000,
        role: 'admin',
        firebase: { sign_in_provider: 'password' },
      });

      const token = await provider({ verifyIdToken }).verifyIdToken('tok');

      expect(verifyIdToken).toHaveBeenCalledWith('tok', true);
      expect(token).toEqual({
        uid: 'u1',
        email: 'a@example.com',
        emailVerified: true,
        issuedAt: new Date(1_780_000_000 * 1000),
        authTime: new Date(1_779_999_000 * 1000),
        impersonatedBy: null,
        impersonatedAt: null,
        role: 'admin',
        signInProvider: 'password',
      });
    });

    it('carries the impersonating admin from the custom-token claim', async () => {
      const verifyIdToken = vi.fn().mockResolvedValue({
        uid: 'u1',
        iat: 0,
        auth_time: 0,
        impersonatedBy: 'admin-1',
        impersonatedAt: '1780000000000',
      });
      const token = await provider({ verifyIdToken }).verifyIdToken('tok');
      expect(token.impersonatedBy).toBe('admin-1');
      expect(token.impersonatedAt).toEqual(new Date(1_780_000_000_000));
    });

    it.each([undefined, false, 'true'])(
      'treats email_verified=%j as unverified',
      async (emailVerified) => {
        const verifyIdToken = vi.fn().mockResolvedValue({
          uid: 'u1',
          iat: 0,
          email_verified: emailVerified,
        });

        const token = await provider({ verifyIdToken }).verifyIdToken('tok');

        expect(token.emailVerified).toBe(false);
      },
    );
  });

  describe('getUser', () => {
    it('maps the user record', async () => {
      const getUser = vi
        .fn()
        .mockResolvedValue({ uid: 'u1', email: 'a@example.com' });

      expect(await provider({ getUser }).getUser('u1')).toEqual({
        uid: 'u1',
        email: 'a@example.com',
        displayName: null,
        photoURL: null,
        disabled: false,
        role: 'user',
      });
    });

    it('returns null when the user does not exist', async () => {
      const getUser = vi
        .fn()
        .mockRejectedValue(
          Object.assign(new Error('gone'), { code: 'auth/user-not-found' }),
        );

      expect(await provider({ getUser }).getUser('u1')).toBeNull();
    });

    it('rethrows any other error', async () => {
      const getUser = vi
        .fn()
        .mockRejectedValue(
          Object.assign(new Error('down'), { code: 'auth/internal-error' }),
        );

      await expect(provider({ getUser }).getUser('u1')).rejects.toThrow('down');
    });
  });
});

describe('admin operations', () => {
  it('bans, revokes sessions and mints impersonation tokens through the Admin SDK', async () => {
    const auth = {
      updateUser: vi.fn().mockResolvedValue({}),
      revokeRefreshTokens: vi.fn().mockResolvedValue(undefined),
      createCustomToken: vi.fn().mockResolvedValue('custom-token'),
      getUser: vi.fn().mockResolvedValue({
        uid: 'u1',
        disabled: true,
        customClaims: { role: 'admin' },
      }),
    };
    const p = provider(auth);

    await p.setDisabled('u1', true);
    await p.revokeSessions('u1');
    expect(await p.createCustomToken('u1', { impersonatedBy: 'a1' })).toBe(
      'custom-token',
    );
    expect(await p.getUser('u1')).toMatchObject({
      disabled: true,
      role: 'admin',
    });

    expect(auth.updateUser).toHaveBeenCalledWith('u1', { disabled: true });
    expect(auth.revokeRefreshTokens).toHaveBeenCalledWith('u1');
    expect(auth.createCustomToken).toHaveBeenCalledWith('u1', {
      impersonatedBy: 'a1',
    });
  });
});

describe('profile and deletion', () => {
  it('updates only the given profile fields', async () => {
    const updateUser = vi.fn().mockResolvedValue({});
    await provider({ updateUser }).updateProfile('u1', { photoURL: null });
    expect(updateUser).toHaveBeenCalledWith('u1', { photoURL: null });
  });

  it('deletes the user, and treats an already deleted one as done', async () => {
    const deleteUser = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(
        Object.assign(new Error('gone'), { code: 'auth/user-not-found' }),
      )
      .mockRejectedValueOnce(
        Object.assign(new Error('down'), { code: 'auth/internal-error' }),
      );
    const p = provider({ deleteUser });

    await p.deleteUser('u1');
    await p.deleteUser('u1');
    await expect(p.deleteUser('u1')).rejects.toThrow('down');
    expect(deleteUser).toHaveBeenCalledWith('u1');
  });
});

describe('createEmailActionCode', () => {
  const link = (code: string) =>
    `https://p.firebaseapp.com/__/auth/action?mode=x&oobCode=${code}&apiKey=k`;

  it('returns just the code of the generated link, per kind', async () => {
    const generateEmailVerificationLink = vi
      .fn()
      .mockResolvedValue(link('verify-code'));
    const generatePasswordResetLink = vi
      .fn()
      .mockResolvedValue(link('reset-code'));
    const p = provider({
      getUserByEmail: vi.fn().mockResolvedValue({ uid: 'u1' }),
      generateEmailVerificationLink,
      generatePasswordResetLink,
    });

    expect(await p.createEmailActionCode('verifyEmail', 'a@example.com')).toBe(
      'verify-code',
    );
    expect(
      await p.createEmailActionCode('resetPassword', 'a@example.com'),
    ).toBe('reset-code');
    expect(generateEmailVerificationLink).toHaveBeenCalledWith('a@example.com');
    expect(generatePasswordResetLink).toHaveBeenCalledWith('a@example.com');
  });

  it('is null for an unknown address, looked up before any link is made', async () => {
    const generatePasswordResetLink = vi.fn();
    const p = provider({
      getUserByEmail: vi
        .fn()
        .mockRejectedValue({ code: 'auth/user-not-found' }),
      generatePasswordResetLink,
    });

    expect(
      await p.createEmailActionCode('resetPassword', 'x@example.com'),
    ).toBeNull();
    // Firebase answers an unknown address here with a generic internal
    // error, which must not be mistaken for "no account" (or vice versa).
    expect(generatePasswordResetLink).not.toHaveBeenCalled();
  });

  it('is null when the account disappears in between, and rethrows anything else', async () => {
    const generatePasswordResetLink = vi
      .fn()
      .mockRejectedValueOnce({ code: 'auth/email-not-found' })
      .mockRejectedValueOnce({ code: 'auth/user-not-found' })
      .mockRejectedValueOnce(new Error('down'));
    const p = provider({
      getUserByEmail: vi.fn().mockResolvedValue({ uid: 'u1' }),
      generatePasswordResetLink,
    });

    expect(
      await p.createEmailActionCode('resetPassword', 'x@example.com'),
    ).toBeNull();
    expect(
      await p.createEmailActionCode('resetPassword', 'x@example.com'),
    ).toBeNull();
    await expect(
      p.createEmailActionCode('resetPassword', 'x@example.com'),
    ).rejects.toThrow('down');
  });
});
