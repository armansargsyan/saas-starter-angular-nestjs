import { ChangeDetectionStrategy, Component } from '@angular/core';

/**
 * The product mark: an "S" on a rounded tile, in the theme's primary colours.
 * Decorative (the brand name sits next to it). public/favicon.svg and the
 * PNG/ICO icons use the same S path (tuned slightly heavier for tab sizes);
 * re-export them if it changes.
 */
@Component({
  selector: 'app-logo',
  host: { class: 'inline-flex size-7 shrink-0', 'aria-hidden': 'true' },
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <svg class="size-full" viewBox="2 2 28 28" fill="none">
      <rect x="2" y="2" width="28" height="28" rx="6" class="fill-primary" />
      <path
        d="M20.6 11.2C19.8 9.9 18.1 9 16 9c-2.7 0-4.6 1.4-4.6 3.4 0 4.6 9.4 2.6 9.4 7.2 0 2-2 3.4-4.8 3.4-2.2 0-4-1-4.8-2.4"
        class="stroke-primary-foreground"
        stroke-width="3"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  `,
})
export class AppLogo {}
