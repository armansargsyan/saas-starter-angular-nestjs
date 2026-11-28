import { httpResource } from '@angular/common/http';
import { computed, Injectable } from '@angular/core';
import type { DemoStatusResponse } from '@saas-starter/shared';

/** Whether the api offers the one-click demo (off unless DEMO_ENABLED). */
@Injectable({ providedIn: 'root' })
export class DemoService {
  private readonly status = httpResource<DemoStatusResponse>(
    () => '/api/auth/demo',
  );

  /** False until known, and when the status can't be read. */
  readonly enabled = computed(
    () => this.status.hasValue() && this.status.value().enabled,
  );
}
