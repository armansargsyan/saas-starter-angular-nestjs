import { signal } from '@angular/core';
import { DemoService } from '../app/core/demo.service';

/** DemoService without the status request; `enabled` is set by the spec. */
export const fakeDemo = (enabled = false) => ({
  provide: DemoService,
  useValue: { enabled: signal(enabled) },
});
