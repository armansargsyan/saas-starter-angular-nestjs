import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import {
  Router,
  RouterLink,
  RouterLinkActive,
  RouterOutlet,
} from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideInfo } from '@ng-icons/lucide';
import { DEMO_UID, IMPERSONATION_MAX_MINUTES } from '@saas-starter/shared';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { AuthService } from '../core/auth.service';
import { OwnerContactLinks } from '../core/contact/owner-contact-links';
import { ProfileService } from '../core/profile.service';
import { WorkspaceService } from '../core/workspace.service';
import { AccountMenu } from './account-menu';
import { WorkspaceSwitcher } from './workspace-switcher';

/** Layout of the signed-in area: nav, account actions, session banners. */
@Component({
  selector: 'app-shell',
  imports: [
    DatePipe,
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    HlmAlertImports,
    HlmButtonImports,
    NgIcon,
    OwnerContactLinks,
    WorkspaceSwitcher,
    AccountMenu,
  ],
  providers: [provideIcons({ lucideInfo })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <a
      href="#main"
      class="bg-background focus:ring-ring sr-only z-50 rounded-md px-3 py-2 text-sm focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:ring-2"
      >Skip to content</a
    >
    <header class="bg-background sticky top-0 z-40 border-b">
      <div
        class="mx-auto flex h-14 max-w-6xl items-center gap-3 px-4 sm:gap-6 sm:px-6"
      >
        <a
          routerLink="/dashboard"
          class="flex items-center gap-2 font-semibold tracking-tight"
        >
          <span
            aria-hidden="true"
            class="bg-primary text-primary-foreground grid size-7 place-items-center rounded-md text-xs font-bold"
            >S</span
          >
          <span class="sr-only sm:not-sr-only">SaaS Starter</span>
        </a>
        <nav aria-label="App" class="flex gap-0.5 text-sm sm:gap-1">
          @for (item of nav; track item.path) {
            <a
              [routerLink]="item.path"
              routerLinkActive="bg-muted text-foreground"
              ariaCurrentWhenActive="page"
              class="text-muted-foreground hover:text-foreground rounded-md px-2 py-1.5 sm:px-2.5"
              >{{ item.label }}</a
            >
          }
          @if (auth.isAdmin()) {
            <a
              routerLink="/admin"
              routerLinkActive="bg-muted text-foreground"
              ariaCurrentWhenActive="page"
              class="text-muted-foreground hover:text-foreground rounded-md px-2 py-1.5 sm:px-2.5"
              >Admin</a
            >
          }
        </nav>
        <div class="ml-auto flex items-center gap-2 text-sm sm:gap-3">
          <app-workspace-switcher class="hidden sm:block" />
          <button
            hlmBtn
            type="button"
            variant="ghost"
            size="icon-sm"
            class="text-muted-foreground"
            popovertarget="about-demo"
            aria-label="About this demo"
            title="About this demo"
            data-testid="about-toggle"
          >
            <ng-icon name="lucideInfo" aria-hidden="true" />
          </button>
          <app-account-menu />
        </div>
      </div>
      <!-- Native popover: light dismiss, Escape and focus return for free. -->
      <div
        id="about-demo"
        popover
        role="dialog"
        aria-labelledby="about-demo-title"
        class="bg-popover text-popover-foreground inset-auto top-16 right-4 m-0 w-[min(22rem,calc(100vw-2rem))] rounded-xl border p-4 shadow-lg"
        data-testid="about-demo"
      >
        <h2 id="about-demo-title" class="text-sm font-semibold">
          About this demo
        </h2>
        <p class="text-muted-foreground mt-1.5 text-sm leading-relaxed">
          SaaS Starter is a portfolio project: auth, teams, Stripe subscriptions
          and an admin panel around a link shortener. Payments run in Stripe
          test mode, so pay with card 4242 4242 4242 4242, any future date and
          any CVC.
        </p>
        <app-owner-contact-links class="mt-3 border-t pt-3" />
      </div>
      @if (workspaces.teams().length) {
        <!-- Narrow screens: the switcher gets its own row. -->
        <div class="border-t px-4 py-2 sm:hidden">
          <app-workspace-switcher selectId="workspace-switcher-narrow" />
        </div>
      }
    </header>

    @if (auth.impersonatedBy()) {
      <div
        class="bg-warning text-warning-foreground border-b"
        data-testid="impersonation-banner"
      >
        <div
          class="mx-auto flex max-w-6xl flex-wrap items-baseline gap-x-2 px-4 py-2 text-sm sm:px-6"
        >
          <p role="status">
            You’re viewing
            <span class="font-medium">{{
              auth.user()?.email ?? 'this account'
            }}</span>
            as an admin (read-only{{
              impersonationEndsAt()
                ? ', until ' + (impersonationEndsAt() | date: 'shortTime')
                : ''
            }}).
          </p>
          <button
            type="button"
            class="font-medium underline underline-offset-4"
            (click)="stopImpersonating()"
            data-testid="stop-impersonating"
          >
            Stop impersonating
          </button>
          <span class="w-full text-xs opacity-80 sm:w-auto"
            >You’ll sign back in to your admin account.</span
          >
          @if (stopFailed()) {
            <p
              role="alert"
              class="w-full font-medium"
              data-testid="stop-failed"
            >
              Couldn’t sign out. Try again.
            </p>
          }
        </div>
      </div>
    }

    @if (isDemo()) {
      <div class="bg-muted border-b" data-testid="demo-banner">
        <div
          class="mx-auto flex max-w-6xl flex-wrap items-baseline gap-x-2 px-4 py-2 text-sm sm:px-6"
        >
          <p>
            You’re in the shared demo account: anyone can change it, and it’s
            reset from time to time.
          </p>
          <button
            type="button"
            class="font-medium underline underline-offset-4"
            (click)="leaveDemo()"
            data-testid="leave-demo"
          >
            Create your own account
          </button>
          @if (stopFailed()) {
            <p
              role="alert"
              class="w-full font-medium"
              data-testid="leave-demo-failed"
            >
              Couldn’t sign out. Try again.
            </p>
          }
        </div>
      </div>
    }

    <main
      id="main"
      tabindex="-1"
      class="mx-auto max-w-6xl px-4 py-8 outline-none sm:px-6"
    >
      @if (needsVerification()) {
        <div hlmAlert class="mb-6" data-testid="verify-banner">
          <p hlmAlertDescription>
            Please verify your email address.
            <a
              routerLink="/verify-email"
              class="font-medium underline underline-offset-4"
              >Verify now</a
            >
          </p>
        </div>
      }
      <router-outlet />
    </main>
  `,
})
export class AppShell {
  protected readonly auth = inject(AuthService);
  protected readonly workspaces = inject(WorkspaceService);
  private readonly router = inject(Router);
  /**
   * Injected so it loads the api profile for every signed-in page (it
   * creates `users/{uid}` on first sign-in); the template doesn't read it.
   */
  private readonly profile = inject(ProfileService);

  protected readonly nav = [
    { path: '/dashboard', label: 'Links' },
    { path: '/teams', label: 'Teams' },
    { path: '/billing', label: 'Billing' },
  ];

  /** Signing out (of an impersonated or demo session) failed: say so in its banner. */
  protected readonly stopFailed = signal(false);

  /** When the api stops accepting the impersonated session (epoch ms). */
  protected readonly impersonationEndsAt = computed(() => {
    const start = this.auth.impersonationStartedAt();
    return this.auth.impersonatedBy() && start !== null
      ? start + IMPERSONATION_MAX_MINUTES * 60_000
      : null;
  });

  constructor() {
    // The api stops accepting the session at this time: end it here too.
    effect((onCleanup) => {
      const endsAt = this.impersonationEndsAt();
      if (endsAt === null) return;
      const timer = setTimeout(
        () => void this.stopImpersonating('impersonation-ended'),
        Math.max(0, endsAt - Date.now()),
      );
      onCleanup(() => clearTimeout(timer));
    });
  }

  /**
   * Only password accounts verify by email (Google accounts are verified),
   * and never while impersonating: that would email the user as them. Until
   * the claims are read, impersonation is unknown: fail closed.
   */
  protected needsVerification(): boolean {
    const user = this.auth.user();
    return (
      !!user &&
      this.auth.claimsKnown() &&
      !this.auth.impersonatedBy() &&
      !user.emailVerified &&
      user.providers.includes('password')
    );
  }

  /** The shared demo account (not while an admin views it). */
  protected readonly isDemo = computed(
    () => this.auth.user()?.uid === DEMO_UID && !this.auth.impersonatedBy(),
  );

  /** Signs out of the demo and opens sign-up. */
  protected async leaveDemo(): Promise<void> {
    this.stopFailed.set(false);
    try {
      await this.auth.signOut();
    } catch {
      this.stopFailed.set(true);
      return;
    }
    await this.router.navigateByUrl('/signup');
  }

  protected async signOut(): Promise<void> {
    await this.auth.signOut();
    await this.router.navigateByUrl('/');
  }

  /**
   * Firebase holds one session per browser, so impersonating replaced the
   * admin's: signing out ends it, and the login page brings the admin back
   * to the admin panel.
   */
  protected async stopImpersonating(
    reason?: 'impersonation-ended',
  ): Promise<void> {
    this.stopFailed.set(false);
    try {
      await this.auth.signOut();
    } catch {
      this.stopFailed.set(true);
      return;
    }
    await this.router.navigateByUrl(
      `/login?redirect=%2Fadmin${reason ? `&reason=${reason}` : ''}`,
    );
  }
}
