import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  Injector,
  input,
  OnInit,
  signal,
} from '@angular/core';
import {
  NonNullableFormBuilder,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { authErrorMessage } from '../../core/auth-errors';
import { safeRedirect } from '../../core/auth.guards';
import { AccountEmails } from '../../core/account-emails';
import { AuthService } from '../../core/auth.service';
import { PendingInvite } from '../../core/pending-invite';
import { AuthCard } from './auth-card';
import { focusFirstInvalid } from './focus-first-invalid';
import { FormField } from './form-field';
import { MIN_PASSWORD_LENGTH } from './password-rules';

type Mode = 'verifyEmail' | 'resetPassword' | 'recoverEmail';
type View =
  'working' | 'verified' | 'reset-form' | 'reset-done' | 'recovered' | 'error';

const HEADINGS: Record<View, string> = {
  working: 'Checking your link…',
  verified: 'Email verified',
  'reset-form': 'Choose a new password',
  'reset-done': 'Password changed',
  recovered: 'Email change undone',
  error: 'This link doesn’t work',
};

/**
 * Where emailed account links land: verify an email, reset a password, undo
 * an email change. The api's own emails link here (see AccountEmails), with
 * Firebase's `mode`, `oobCode` and `continueUrl` parameters, so every step
 * looks like the rest of the app. (When the app falls back to Firebase's
 * own emails, those open Firebase's hosted page instead.)
 */
@Component({
  selector: 'app-auth-action-page',
  imports: [
    ReactiveFormsModule,
    RouterLink,
    HlmAlertImports,
    HlmButtonImports,
    HlmInputImports,
    AuthCard,
    FormField,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-auth-card [heading]="heading()" [description]="description()">
      <!-- Mounted from the start, so each step is announced (errors are
           announced by their own alert). -->
      <p role="status" class="sr-only">
        {{ view() === 'error' ? '' : heading() }}
      </p>
      @switch (view()) {
        @case ('working') {
          <p class="text-muted-foreground text-sm" data-testid="working">
            One moment.
          </p>
        }
        @case ('verified') {
          <p class="text-sm" data-testid="verified">
            @if (email()) {
              <strong class="wrap-anywhere">{{ email() }}</strong> is verified.
            } @else {
              Your email is verified.
            }
            @if (!auth.signedIn()) {
              Sign in to continue.
            } @else if (otherAccount()) {
              You’re signed in as
              <strong class="wrap-anywhere">{{ otherAccount() }}</strong>.
            }
          </p>
          <a
            hlmBtn
            class="mt-4 w-full"
            [routerLink]="next()"
            data-testid="continue"
            >{{ auth.signedIn() ? 'Continue' : 'Sign in' }}</a
          >
        }
        @case ('reset-form') {
          <form
            class="grid grid-cols-1 gap-4"
            [formGroup]="form"
            (ngSubmit)="savePassword()"
            novalidate
          >
            <!-- For password managers: which account this password is for. -->
            <input
              type="email"
              autocomplete="username"
              [value]="email() ?? ''"
              readonly
              hidden
            />
            <app-form-field
              for="password"
              label="New password"
              [error]="passwordError()"
              [hint]="'At least ' + minLength + ' characters.'"
            >
              <input
                hlmInput
                id="password"
                type="password"
                autocomplete="new-password"
                formControlName="password"
                [forceInvalid]="!!passwordError()"
                [attr.aria-invalid]="passwordError() ? 'true' : null"
                [attr.aria-describedby]="
                  passwordError() ? 'password-error' : 'password-hint'
                "
              />
            </app-form-field>
            <div role="alert">
              @if (error()) {
                <div hlmAlert variant="destructive" data-testid="auth-error">
                  <p hlmAlertDescription>{{ error() }}</p>
                </div>
              }
            </div>
            <button
              hlmBtn
              type="submit"
              class="w-full aria-disabled:opacity-60"
              [attr.aria-disabled]="busy() ? 'true' : null"
              [attr.aria-busy]="busy()"
              data-testid="save-password"
            >
              {{ busy() ? 'Saving…' : 'Save new password' }}
            </button>
          </form>
        }
        @case ('reset-done') {
          <p class="text-sm" data-testid="reset-done">
            @if (auth.signedIn()) {
              You’re signed in as
              <strong class="wrap-anywhere">{{ auth.user()?.email }}</strong>.
              Use your new password next time you sign in to
              <strong class="wrap-anywhere">{{ email() }}</strong>.
            } @else {
              Sign in with your new password.
            }
          </p>
          <a
            hlmBtn
            class="mt-4 w-full"
            [routerLink]="auth.signedIn() ? '/dashboard' : '/login'"
            data-testid="sign-in"
            >{{ auth.signedIn() ? 'Continue' : 'Sign in' }}</a
          >
        }
        @case ('recovered') {
          <p class="text-sm" data-testid="recovered">
            Your sign-in email is
            <strong class="wrap-anywhere">{{ email() }}</strong> again. If you
            didn’t ask to change it, reset your password now.
          </p>
          <div role="status" class="mt-2 min-h-5 text-sm">{{ notice() }}</div>
          <div role="alert">
            @if (error()) {
              <div hlmAlert variant="destructive" data-testid="auth-error">
                <p hlmAlertDescription>{{ error() }}</p>
              </div>
            }
          </div>
          <div class="mt-4 grid grid-cols-1 gap-2">
            <button
              hlmBtn
              type="button"
              class="w-full aria-disabled:opacity-60"
              [attr.aria-disabled]="busy() || notice() ? 'true' : null"
              [attr.aria-busy]="busy()"
              (click)="sendReset()"
              data-testid="send-reset"
            >
              {{ busy() ? 'Sending…' : 'Email me a reset link' }}
            </button>
            <a
              hlmBtn
              variant="outline"
              class="w-full"
              [routerLink]="auth.signedIn() ? '/dashboard' : '/login'"
              >{{ auth.signedIn() ? 'Continue' : 'Sign in' }}</a
            >
          </div>
        }
        @case ('error') {
          <div hlmAlert variant="destructive" data-testid="link-error">
            <p hlmAlertDescription>{{ error() }}</p>
          </div>
          <a
            hlmBtn
            class="mt-4 w-full"
            [routerLink]="retry().link"
            data-testid="retry"
            >{{ retry().label }}</a
          >
        }
      }
      <p authFooter>
        <a
          routerLink="/"
          class="text-foreground font-medium underline-offset-4 hover:underline"
          >Back to SaaS Starter</a
        >
      </p>
    </app-auth-card>
  `,
})
export class AuthActionPage implements OnInit {
  protected readonly auth = inject(AuthService);
  private readonly emails = inject(AccountEmails);
  private readonly router = inject(Router);
  private readonly pendingInvite = inject(PendingInvite);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  /** Query parameters Firebase puts on the emailed link. */
  readonly mode = input<string>();
  readonly oobCode = input<string>();
  readonly continueUrl = input<string>();

  /**
   * The link, read once on arrival: the query is then cleared from the
   * address bar and history (a reset code stays valid until it's used).
   */
  private readonly link = signal<{
    mode: string | undefined;
    code: string | undefined;
    continueUrl: string | undefined;
  }>({ mode: undefined, code: undefined, continueUrl: undefined });

  protected readonly view = signal<View>('working');
  protected readonly email = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly busy = signal(false);
  private readonly submitted = signal(false);

  protected readonly minLength = MIN_PASSWORD_LENGTH;
  protected readonly form = inject(NonNullableFormBuilder).group({
    password: [
      '',
      [Validators.required, Validators.minLength(MIN_PASSWORD_LENGTH)],
    ],
  });

  protected readonly heading = computed(() => HEADINGS[this.view()]);
  protected readonly description = computed(() => {
    const view = this.view();
    if (view === 'reset-form' && this.email()) return `For ${this.email()}.`;
    if (view === 'reset-done') return 'You’re all set.';
    return '';
  });

  /** The signed-in account, when it isn't the one the link was for. */
  protected readonly otherAccount = computed(() => {
    const signedIn = this.auth.user()?.email ?? null;
    const linkEmail = this.email();
    return signedIn && linkEmail && !sameEmail(signedIn, linkEmail)
      ? signedIn
      : null;
  });

  /**
   * After verifying: back to an invite, the link's own page, or the app. A
   * parsed tree, so a query in the link stays a query (a string would be
   * encoded into the path).
   */
  protected readonly next = computed(() => {
    if (!this.auth.signedIn()) return this.router.parseUrl('/login');
    if (this.pendingInvite.get()) return this.router.parseUrl('/invite');
    const target = safeRedirect(
      sameOriginPath(this.link().continueUrl),
      '/dashboard',
    );
    // That page would only find the account verified and move on.
    return this.router.parseUrl(
      target.startsWith('/verify-email') ? '/dashboard' : target,
    );
  });

  /** A failed link's way forward. */
  protected readonly retry = computed((): { link: string; label: string } => {
    switch (this.link().mode) {
      case 'verifyEmail':
        if (!this.auth.signedIn()) return { link: '/login', label: 'Sign in' };
        // /verify-email would act on the signed-in account, not the link's.
        return this.otherAccount()
          ? { link: '/dashboard', label: 'Continue' }
          : { link: '/verify-email', label: 'Send a new link' };
      case 'resetPassword':
        return { link: '/reset-password', label: 'Request a new link' };
      default:
        // Someone else may have changed the sign-in email: secure the account.
        return { link: '/reset-password', label: 'Reset your password' };
    }
  });

  ngOnInit(): void {
    this.link.set({
      mode: this.mode(),
      code: this.oobCode(),
      continueUrl: this.continueUrl(),
    });
    // Same route, so this component stays (ngOnInit doesn't run again).
    void this.router.navigate([], { queryParams: {}, replaceUrl: true });
    void this.run();
  }

  private async run(): Promise<void> {
    const { code, mode } = this.link();
    if (!code || !isMode(mode)) {
      this.fail('This link is incomplete. Open it again from the email.');
      return;
    }
    try {
      if (mode === 'resetPassword') {
        this.email.set(await this.auth.verifyPasswordResetCode(code));
        this.view.set('reset-form');
        return;
      }
      // Read the code first: applying it uses it up.
      const info = await this.auth.checkActionCode(code);
      if (info.operation !== OPERATIONS[mode]) {
        this.fail(
          'This link is invalid. Open the newest email, or request a new link.',
        );
        return;
      }
      this.email.set(info.email);
      await this.auth.applyActionCode(code, [info.email, info.previousEmail]);
      this.view.set(mode === 'verifyEmail' ? 'verified' : 'recovered');
    } catch (err) {
      // Opening the same verify link twice (a double click, the mail app
      // reopening it): the account is verified, so say that.
      const user = this.auth.user();
      if (
        mode === 'verifyEmail' &&
        (err as { code?: string }).code === 'auth/invalid-action-code' &&
        user?.emailVerified
      ) {
        this.email.set(user.email);
        this.view.set('verified');
        return;
      }
      this.fail(authErrorMessage(err));
    }
  }

  protected passwordError(): string | null {
    const control = this.form.controls.password;
    if (!(control.touched || this.submitted()) || control.valid) return null;
    return control.hasError('required')
      ? 'Choose a password.'
      : `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
  }

  protected async savePassword(): Promise<void> {
    this.submitted.set(true);
    if (this.form.invalid) {
      focusFirstInvalid(this.host.nativeElement, this.injector);
      return;
    }
    const code = this.link().code;
    if (this.busy() || !code) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.auth.confirmPasswordReset(
        code,
        this.form.getRawValue().password,
      );
      // This browser's session for that account is now revoked: end it, so
      // "Sign in" works (the login page sends signed-in visitors away).
      const resetEmail = this.email();
      const current = this.auth.user()?.email;
      if (current && resetEmail && sameEmail(current, resetEmail)) {
        await this.auth.signOut().catch(() => undefined);
      }
      this.view.set('reset-done');
      this.focusAction('[data-testid="sign-in"]');
    } catch (err) {
      const errCode = (err as { code?: string }).code;
      // The code itself went bad meanwhile: nothing to retry on this form.
      if (
        errCode === 'auth/expired-action-code' ||
        errCode === 'auth/invalid-action-code'
      ) {
        this.fail(authErrorMessage(err));
        this.focusAction('[data-testid="retry"]');
      } else {
        this.error.set(authErrorMessage(err));
      }
    } finally {
      this.busy.set(false);
    }
  }

  protected async sendReset(): Promise<void> {
    const email = this.email();
    if (this.busy() || this.notice() || !email) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.emails.requestPasswordReset(email);
      this.notice.set('Sent. Check your inbox (and spam folder).');
    } catch (err) {
      // Not in notice(): that would disable the button, with no retry.
      this.error.set(authErrorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  private fail(message: string | null): void {
    this.error.set(message ?? 'Something went wrong. Please try again.');
    this.view.set('error');
  }

  private focusAction(selector: string): void {
    afterNextRender(
      () =>
        this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus(),
      { injector: this.injector },
    );
  }
}

/** What `checkActionCode` reports for each mode's code. */
const OPERATIONS: Record<Exclude<Mode, 'resetPassword'>, string> = {
  verifyEmail: 'VERIFY_EMAIL',
  recoverEmail: 'RECOVER_EMAIL',
};

function sameEmail(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

function isMode(value: string | undefined): value is Mode {
  return (
    value === 'verifyEmail' ||
    value === 'resetPassword' ||
    value === 'recoverEmail'
  );
}

/** Path + query of an absolute URL on this origin; anything else is dropped. */
function sameOriginPath(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value, location.origin);
    return url.origin === location.origin ? url.pathname + url.search : null;
  } catch {
    return null;
  }
}
