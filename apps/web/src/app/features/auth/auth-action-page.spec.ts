import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  provideRouter,
  Router,
  withComponentInputBinding,
} from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { FakeAccountEmails } from '../../../testing/fake-account-emails';
import { FakeAuth } from '../../../testing/fake-auth';
import { settle } from '../../../testing/settle';
import { AccountEmails } from '../../core/account-emails';
import { AuthService } from '../../core/auth.service';
import { PendingInvite } from '../../core/pending-invite';
import { AuthActionPage } from './auth-action-page';

@Component({ template: 'stub' })
class Stub {}

const authError = (code: string) => Object.assign(new Error(code), { code });

describe('AuthActionPage', () => {
  let auth: FakeAuth;
  let emails: FakeAccountEmails;
  let harness: RouterTestingHarness;
  let invite: string | null;

  beforeEach(async () => {
    auth = new FakeAuth();
    emails = new FakeAccountEmails();
    invite = null;
    TestBed.configureTestingModule({
      providers: [
        provideRouter(
          [
            { path: 'auth/action', component: AuthActionPage },
            { path: '**', component: Stub },
          ],
          withComponentInputBinding(),
        ),
        { provide: AuthService, useValue: auth },
        { provide: AccountEmails, useValue: emails },
        { provide: PendingInvite, useValue: { get: () => invite } },
      ],
    });
    harness = await RouterTestingHarness.create();
  });

  const el = () => harness.routeNativeElement as HTMLElement;
  const q = <T extends HTMLElement = HTMLElement>(selector: string) =>
    el().querySelector<T>(selector);
  const text = () => el().textContent?.replace(/\s+/g, ' ') ?? '';
  const open = async (query: string) => {
    await harness.navigateByUrl(`/auth/action?${query}`);
    await settle();
    await harness.fixture.whenStable();
  };
  const href = (testid: string) =>
    q(`[data-testid="${testid}"]`)?.getAttribute('href');

  describe('verifyEmail', () => {
    it('applies the code for that account and continues to the app', async () => {
      auth.signIn('u1', { email: 'ann@example.com', emailVerified: false });
      await open(
        `mode=verifyEmail&oobCode=abc&continueUrl=${encodeURIComponent(`${location.origin}/verify-email`)}`,
      );

      expect(auth.checkActionCode).toHaveBeenCalledWith('abc');
      expect(auth.applyActionCode).toHaveBeenCalledWith('abc', [
        'ann@example.com',
        null,
      ]);
      expect(q('h1')?.textContent).toContain('Email verified');
      expect(text()).toContain('ann@example.com is verified.');
      expect(text()).not.toContain('You’re signed in as');
      // /verify-email would only find it verified and move on.
      expect(href('continue')).toBe('/dashboard');
    });

    it('clears the code from the address bar once read', async () => {
      await open('mode=verifyEmail&oobCode=abc');

      expect(TestBed.inject(Router).url).toBe('/auth/action');
      expect(q('h1')?.textContent).toContain('Email verified');
    });

    it('continues to another page the link names', async () => {
      auth.signIn('u1', { email: 'ann@example.com' });
      await open(
        `mode=verifyEmail&oobCode=abc&continueUrl=${encodeURIComponent(`${location.origin}/links/abc?x=1`)}`,
      );

      expect(href('continue')).toBe('/links/abc?x=1');
    });

    it('says so when another account is signed in', async () => {
      auth.signIn('u2', { email: 'bob@example.com' });
      await open('mode=verifyEmail&oobCode=abc');

      expect(text()).toContain('ann@example.com is verified.');
      expect(text()).toContain('You’re signed in as bob@example.com.');
    });

    it('says “verified” when a verified user reopens their used link', async () => {
      auth.signIn('u1', { email: 'ann@example.com', emailVerified: true });
      auth.applyActionCode.mockRejectedValueOnce(
        authError('auth/invalid-action-code'),
      );
      await open('mode=verifyEmail&oobCode=used');

      expect(q('h1')?.textContent).toContain('Email verified');
      expect(text()).toContain('ann@example.com is verified.');
    });

    it('offers to continue when the link failed for another signed-in account', async () => {
      auth.signIn('u2', { email: 'bob@example.com', emailVerified: false });
      auth.applyActionCode.mockRejectedValueOnce(
        authError('auth/expired-action-code'),
      );
      await open('mode=verifyEmail&oobCode=old');

      expect(href('retry')).toBe('/dashboard');
    });

    it('refuses a code made for another action', async () => {
      auth.checkActionCode.mockResolvedValueOnce({
        operation: 'RECOVER_EMAIL',
        email: 'ann@example.com',
        previousEmail: 'new@example.com',
      });
      await open('mode=verifyEmail&oobCode=abc');

      expect(text()).toContain('This link is invalid');
      expect(auth.applyActionCode).not.toHaveBeenCalled();
    });

    it('goes back to a pending invite first', async () => {
      auth.signIn('u1');
      invite = 'token';
      await open('mode=verifyEmail&oobCode=abc');

      expect(href('continue')).toBe('/invite');
    });

    it('asks a signed-out visitor to sign in', async () => {
      await open('mode=verifyEmail&oobCode=abc');

      expect(text()).toContain('Sign in to continue.');
      expect(href('continue')).toBe('/login');
    });

    it.each([
      ['another origin', 'https://evil.example/x'],
      ['a protocol-relative path', '//evil.example/x'],
    ])('never continues to %s', async (_, continueUrl) => {
      auth.signIn('u1');
      await open(
        `mode=verifyEmail&oobCode=abc&continueUrl=${encodeURIComponent(continueUrl)}`,
      );

      expect(href('continue')).toBe('/dashboard');
    });

    it('explains an expired or used link, with a way to get a new one', async () => {
      auth.signIn('u1', { email: 'ann@example.com', emailVerified: false });
      auth.applyActionCode.mockRejectedValueOnce(
        authError('auth/invalid-action-code'),
      );
      await open('mode=verifyEmail&oobCode=used');

      expect(q('h1')?.textContent).toContain('This link doesn’t work');
      expect(q('[data-testid="link-error"]')?.textContent).toContain(
        'invalid or was already used',
      );
      expect(href('retry')).toBe('/verify-email');
    });
  });

  describe('resetPassword', () => {
    const type = (value: string) => {
      const input = q<HTMLInputElement>('#password');
      if (!input) throw new Error('no #password');
      input.value = value;
      input.dispatchEvent(new Event('input'));
      input.dispatchEvent(new Event('blur'));
    };
    const submit = async () => {
      q('form')?.dispatchEvent(new Event('submit'));
      await settle();
      await harness.fixture.whenStable();
    };

    it('checks the code, then saves a new password', async () => {
      await open('mode=resetPassword&oobCode=r1');

      expect(auth.verifyPasswordResetCode).toHaveBeenCalledWith('r1');
      expect(auth.applyActionCode).not.toHaveBeenCalled();
      expect(q('h1')?.textContent).toContain('Choose a new password');
      expect(text()).toContain('For ann@example.com.');

      type('short');
      await submit();
      expect(q('#password-error')?.textContent).toContain('at least 8');
      expect(auth.confirmPasswordReset).not.toHaveBeenCalled();

      type('a-long-enough-password');
      await submit();
      expect(auth.confirmPasswordReset).toHaveBeenCalledWith(
        'r1',
        'a-long-enough-password',
      );
      expect(q('h1')?.textContent).toContain('Password changed');
      expect(href('sign-in')).toBe('/login');
    });

    it('signs this browser out of the reset account, so “Sign in” works', async () => {
      auth.signIn('u1', { email: 'Ann@Example.com' });
      await open('mode=resetPassword&oobCode=r1');
      type('a-long-enough-password');
      await submit();

      expect(auth.signOut).toHaveBeenCalled();
      expect(href('sign-in')).toBe('/login');
    });

    it('keeps another signed-in account, offering to continue', async () => {
      auth.signIn('u2', { email: 'bob@example.com' });
      await open('mode=resetPassword&oobCode=r1');
      type('a-long-enough-password');
      await submit();

      expect(auth.signOut).not.toHaveBeenCalled();
      expect(text()).toContain('You’re signed in as bob@example.com.');
      expect(href('sign-in')).toBe('/dashboard');
    });

    it('switches to the error view when the code expires before saving', async () => {
      auth.confirmPasswordReset.mockRejectedValueOnce(
        authError('auth/expired-action-code'),
      );
      await open('mode=resetPassword&oobCode=r1');
      type('a-long-enough-password');
      await submit();

      expect(q('[data-testid="link-error"]')?.textContent).toContain('expired');
      expect(href('retry')).toBe('/reset-password');
      expect(document.activeElement?.getAttribute('data-testid')).toBe('retry');
    });

    it('shows a weak-password error on the form', async () => {
      auth.confirmPasswordReset.mockRejectedValueOnce(
        authError('auth/weak-password'),
      );
      await open('mode=resetPassword&oobCode=r1');
      type('a-long-enough-password');
      await submit();

      expect(q('[data-testid="auth-error"]')?.textContent).toContain(
        'stronger password',
      );
      expect(q('form')).not.toBeNull();
    });

    it('offers a new link when the reset code is expired', async () => {
      auth.verifyPasswordResetCode.mockRejectedValueOnce(
        authError('auth/expired-action-code'),
      );
      await open('mode=resetPassword&oobCode=old');

      expect(q('[data-testid="link-error"]')?.textContent).toContain('expired');
      expect(href('retry')).toBe('/reset-password');
    });
  });

  describe('recoverEmail', () => {
    it('restores the old address and offers a password reset', async () => {
      auth.checkActionCode.mockResolvedValueOnce({
        operation: 'RECOVER_EMAIL',
        email: 'old@example.com',
        previousEmail: 'new@example.com',
      });
      await open('mode=recoverEmail&oobCode=rc');

      expect(auth.applyActionCode).toHaveBeenCalledWith('rc', [
        'old@example.com',
        'new@example.com',
      ]);
      expect(text()).toContain('Your sign-in email is old@example.com again.');

      q('[data-testid="send-reset"]')?.click();
      await settle();
      await harness.fixture.whenStable();
      expect(emails.requestPasswordReset).toHaveBeenCalledWith(
        'old@example.com',
      );
      expect(text()).toContain('Sent. Check your inbox');
    });

    it('lets the reset be retried after a failure', async () => {
      auth.checkActionCode.mockResolvedValueOnce({
        operation: 'RECOVER_EMAIL',
        email: 'old@example.com',
        previousEmail: 'new@example.com',
      });
      emails.requestPasswordReset.mockRejectedValueOnce(
        authError('auth/network-request-failed'),
      );
      await open('mode=recoverEmail&oobCode=rc');
      const send = async () => {
        q('[data-testid="send-reset"]')?.click();
        await settle();
        await harness.fixture.whenStable();
      };

      await send();
      expect(q('[data-testid="auth-error"]')?.textContent).toContain(
        'Can’t reach the server',
      );
      expect(
        q('[data-testid="send-reset"]')?.getAttribute('aria-disabled'),
      ).toBeNull();

      await send();
      expect(emails.requestPasswordReset).toHaveBeenCalledTimes(2);
      expect(text()).toContain('Sent. Check your inbox');
    });

    it('points an expired undo link to a password reset', async () => {
      auth.signIn('u1');
      auth.checkActionCode.mockRejectedValueOnce(
        authError('auth/expired-action-code'),
      );
      await open('mode=recoverEmail&oobCode=old');

      expect(href('retry')).toBe('/reset-password');
      expect(q('[data-testid="retry"]')?.textContent).toContain(
        'Reset your password',
      );
    });
  });

  it.each([
    ['no code', 'mode=verifyEmail'],
    ['an unknown mode', 'mode=signIn&oobCode=x'],
  ])('refuses a link with %s, touching nothing', async (_, query) => {
    await open(query);

    expect(text()).toContain('This link is incomplete');
    expect(auth.applyActionCode).not.toHaveBeenCalled();
    expect(auth.verifyPasswordResetCode).not.toHaveBeenCalled();
  });

  it('points a link of an unknown kind to a password reset', async () => {
    await open('mode=signIn&oobCode=x');

    expect(href('retry')).toBe('/reset-password');
  });
});
