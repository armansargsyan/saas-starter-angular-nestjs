import { bootstrapApplication } from '@angular/platform-browser';
import { appConfig } from './app/app.config';
import { App } from './app/app';
import {
  loadFirebaseOptions,
  provideFirebaseOptions,
} from './app/core/firebase-options';

// The CSP forbids eval. Zod would probe for it (`new Function`) to compile
// faster validators; the probe is caught, but the browser still reports a
// violation on every page load. jitless skips the probe. Zod is loaded
// lazily (it isn't in the initial bundle), in parallel with the config, and
// nothing parses with it before bootstrap.
const zodJitless = import('zod/v4/core')
  .then(({ config }) => config({ jitless: true }))
  // Optional: if the chunk fails to load, start anyway (worst case: one
  // CSP report), rather than never starting.
  .catch(() => undefined);

Promise.all([loadFirebaseOptions(), zodJitless])
  .then(([firebaseOptions]) =>
    bootstrapApplication(App, {
      ...appConfig,
      providers: [
        ...appConfig.providers,
        provideFirebaseOptions(firebaseOptions),
      ],
    }),
  )
  .catch((err) => console.error(err));
