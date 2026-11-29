import { type INestApplication, RequestMethod } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { json, type NextFunction, type Request, type Response } from 'express';

export const GLOBAL_PREFIX = 'api';

export interface ConfigureAppOptions {
  /** Proxies in front of the api that append to X-Forwarded-For. */
  trustProxyHops: number;
}

/** App-wide HTTP setup, shared by `main.ts` and the e2e-style specs. */
export function configureApp(
  app: INestApplication,
  { trustProxyHops }: ConfigureAppOptions,
): void {
  // Public short links live at /r/:code, outside the /api prefix.
  app.setGlobalPrefix(GLOBAL_PREFIX, {
    exclude: [{ path: 'r/:code', method: RequestMethod.GET }],
  });
  // Trust exactly N hops so `req.ip` is the client, and a client-supplied
  // X-Forwarded-For can't spoof it.
  (app as NestExpressApplication).set('trust proxy', trustProxyHops);
  // Api responses are per user: never let a CDN (Firebase Hosting) or the
  // browser cache them. A handler can still set its own Cache-Control.
  app.use(`/${GLOBAL_PREFIX}`, noStore);
  // Browsers post CSP violation reports with their own JSON media types,
  // which the default parser skips: parse just those, on that one route,
  // with a small limit. Anything else (another type, bad JSON, too big)
  // gets the same empty 204, before any other parser or a logged error.
  // Wrapped, because Nest skips its own JSON parser (which keeps the raw
  // body for the Stripe webhook) when it finds a middleware named
  // `jsonParser` already registered.
  const cspJson = json({ type: CSP_REPORT_TYPES, limit: '16kb' });
  app.use(
    `/${GLOBAL_PREFIX}/csp-report`,
    (req: Request, res: Response, next: NextFunction) => {
      // app.use matches a path prefix: only the endpoint itself.
      if (req.method !== 'POST' || req.path !== '/') return next();
      if (!req.is(CSP_REPORT_TYPES)) return void res.status(204).end();
      cspJson(req, res, (err?: unknown) =>
        err ? void res.status(204).end() : next(),
      );
    },
  );
}

export const CSP_REPORT_TYPES = [
  'application/csp-report',
  'application/reports+json',
];

function noStore(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('Cache-Control', 'no-store');
  next();
}
