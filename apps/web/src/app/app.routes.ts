import { Route } from '@angular/router';
import { signedInGuard, signedOutGuard } from './core/auth.guards';

export const appRoutes: Route[] = [
  {
    path: '',
    pathMatch: 'full',
    title: 'SaaS Starter: short links with analytics',
    loadComponent: () =>
      import('./features/landing/landing-page').then((m) => m.LandingPage),
  },
  {
    path: 'login',
    title: 'Sign in · SaaS Starter',
    canActivate: [signedOutGuard],
    loadComponent: () =>
      import('./features/auth/login-page').then((m) => m.LoginPage),
  },
  {
    path: 'signup',
    title: 'Create your account · SaaS Starter',
    canActivate: [signedOutGuard],
    loadComponent: () =>
      import('./features/auth/signup-page').then((m) => m.SignupPage),
  },
  {
    path: 'reset-password',
    title: 'Reset your password · SaaS Starter',
    loadComponent: () =>
      import('./features/auth/reset-password-page').then(
        (m) => m.ResetPasswordPage,
      ),
  },
  {
    path: 'verify-email',
    title: 'Verify your email · SaaS Starter',
    canActivate: [signedInGuard],
    loadComponent: () =>
      import('./features/auth/verify-email-page').then(
        (m) => m.VerifyEmailPage,
      ),
  },
  // Where the links in Firebase Auth's emails land (the custom action URL):
  // open to everyone, signed in or not.
  {
    path: 'auth/action',
    title: 'Your account · SaaS Starter',
    loadComponent: () =>
      import('./features/auth/auth-action-page').then((m) => m.AuthActionPage),
  },
  // Open to everyone: the token arrives in the fragment before sign-in.
  {
    path: 'invite',
    title: 'Join a team · SaaS Starter',
    loadComponent: () =>
      import('./features/teams/invite-page').then((m) => m.InvitePage),
  },
  // The signed-in app, inside the shell (nav, banners).
  {
    path: '',
    canActivate: [signedInGuard],
    loadChildren: () =>
      import('./layout/signed-in.routes').then((m) => m.SIGNED_IN_ROUTES),
  },
  { path: '**', redirectTo: '' },
];
