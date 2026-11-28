import { HttpClient } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  inject,
  input,
  signal,
} from '@angular/core';
import { Router } from '@angular/router';
import type { DemoSignInResponse } from '@saas-starter/shared';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { apiResult } from '../../core/api-result';
import { authErrorMessage } from '../../core/auth-errors';
import { AuthService } from '../../core/auth.service';

/** Signs in to the shared demo account (no sign-up) and opens the dashboard. */
@Component({
  selector: 'app-demo-button',
  imports: [HlmButtonImports],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <button
      hlmBtn
      type="button"
      [variant]="variant()"
      [size]="size()"
      class="w-full aria-disabled:opacity-60"
      [attr.aria-disabled]="busy() ? 'true' : null"
      [attr.aria-busy]="busy()"
      (click)="start()"
      data-testid="demo"
    >
      {{ busy() ? 'Opening the demo…' : 'Try the live demo' }}
    </button>
    <!-- Always present, so the message is announced when it appears. -->
    <p role="alert" class="text-destructive text-sm">
      @if (error()) {
        <span class="mt-2 block" data-testid="demo-error">{{ error() }}</span>
      }
    </p>
  `,
})
export class DemoButton {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  readonly variant = input<'outline' | 'secondary'>('outline');
  readonly size = input<'default' | 'lg'>('default');

  protected readonly busy = signal(false);
  protected readonly error = signal('');

  protected async start(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      const result = await apiResult(
        this.http.post<DemoSignInResponse>('/api/auth/demo', null),
      );
      if (!result.ok) {
        this.error.set(result.error.message);
        return;
      }
      try {
        await this.auth.signInWithDemo(result.value.customToken);
      } catch (err) {
        this.error.set(
          authErrorMessage(err) ?? 'Couldn’t open the demo. Please try again.',
        );
        return;
      }
      await this.router.navigateByUrl('/dashboard');
    } finally {
      this.busy.set(false);
    }
  }
}
