import { HttpErrorResponse, httpResource } from '@angular/common/http';
import {
  computed,
  effect,
  inject,
  Injectable,
  linkedSignal,
  untracked,
} from '@angular/core';
import type { MeResponse } from '@saas-starter/shared';
import { AuthService } from './auth.service';

/** Retries after a network or server error: 1 s, 2 s, 4 s. */
export const PROFILE_MAX_RETRIES = 3;

/**
 * The signed-in user as the api knows them. Loading it is what creates the
 * api's profile (`users/{uid}`) on first sign-in, so admin user lists and
 * signup stats include this user; it also syncs the role and email mirrors.
 * Read once per signed-in user per page load (token refreshes for the same
 * user don't refetch), retried a few times after a network or server error.
 */
@Injectable({ providedIn: 'root' })
export class ProfileService {
  private readonly auth = inject(AuthService);
  private readonly uid = computed(() => this.auth.user()?.uid ?? null);
  /** Retries used so far; starts over for each signed-in user. */
  private readonly retries = linkedSignal({
    source: this.uid,
    computation: () => 0,
  });

  readonly me = httpResource<MeResponse>(() =>
    this.uid() ? '/api/auth/me' : undefined,
  );

  constructor() {
    effect((onCleanup) => {
      if (!isRetryable(this.me.error())) return;
      const used = untracked(this.retries);
      if (used >= PROFILE_MAX_RETRIES) return;
      const timer = setTimeout(
        () => {
          this.retries.set(used + 1);
          this.me.reload();
        },
        1000 * 2 ** used,
      );
      onCleanup(() => clearTimeout(timer));
    });
  }
}

/** Network errors and 5xx may pass; a 4xx (e.g. a banned user) won't. */
function isRetryable(error: unknown): boolean {
  return (
    error instanceof HttpErrorResponse &&
    (error.status === 0 || error.status >= 500)
  );
}
