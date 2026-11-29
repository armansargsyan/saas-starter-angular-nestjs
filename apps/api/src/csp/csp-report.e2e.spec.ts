import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { Global, type INestApplication, Logger, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage, ThrottlerStorageService } from '@nestjs/throttler';
import { configureApp } from '../app/configure-app';
import { FirebaseAuthGuard } from '../auth/firebase-auth.guard';
import { AppConfigService } from '../config/app-config.service';
import { IdentityProvider } from '../firebase/identity.provider';
import { CspModule } from './csp.module';

const identity = { verifyIdToken: vi.fn() };

@Global()
@Module({
  providers: [
    { provide: IdentityProvider, useValue: identity },
    { provide: AppConfigService, useValue: {} },
  ],
  exports: [IdentityProvider, AppConfigService],
})
class FakeGlobalsModule {}

describe('CSP report api', () => {
  let app: INestApplication;
  let baseUrl: string;
  let throttles = new ThrottlerStorageService();
  const warn = vi
    .spyOn(Logger.prototype, 'warn')
    .mockImplementation(() => undefined);

  const post = (body: string, type: string) =>
    fetch(`${baseUrl}/api/csp-report`, {
      method: 'POST',
      headers: { 'content-type': type },
      body,
    });
  const logged = () =>
    warn.mock.calls.map(([line]) => JSON.parse(String(line)).cspViolation);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [FakeGlobalsModule, CspModule],
      providers: [{ provide: APP_GUARD, useClass: FirebaseAuthGuard }],
    })
      .overrideProvider(ThrottlerStorage)
      .useValue({
        increment: (
          ...args: Parameters<ThrottlerStorageService['increment']>
        ) => throttles.increment(...args),
      })
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureApp(app, { trustProxyHops: 1 });
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
  });

  afterAll(async () => {
    throttles.onApplicationShutdown();
    await app.close();
    warn.mockRestore();
  });

  beforeEach(() => {
    warn.mockClear();
    throttles.onApplicationShutdown();
    throttles = new ThrottlerStorageService();
  });

  it('accepts an application/csp-report body without a bearer token', async () => {
    const res = await post(
      JSON.stringify({
        'csp-report': {
          'document-uri': 'https://app.example/login?next=/x',
          'blocked-uri': 'https://cdn.example/a.js',
          'effective-directive': 'script-src-elem',
        },
      }),
      'application/csp-report',
    );

    expect(res.status).toBe(204);
    expect(identity.verifyIdToken).not.toHaveBeenCalled();
    expect(logged()).toEqual([
      expect.objectContaining({
        directive: 'script-src-elem',
        blocked: 'https://cdn.example/a.js',
        document: 'https://app.example/login',
      }),
    ]);
  });

  it('accepts an application/reports+json batch', async () => {
    const res = await post(
      JSON.stringify([
        { type: 'csp-violation', body: { effectiveDirective: 'img-src' } },
      ]),
      'application/reports+json',
    );

    expect(res.status).toBe(204);
    expect(logged()).toEqual([
      expect.objectContaining({ directive: 'img-src' }),
    ]);
  });

  it('is 204 for junk, logging nothing', async () => {
    expect((await post('{"hello":1}', 'application/csp-report')).status).toBe(
      204,
    );
    expect((await post('not json', 'text/plain')).status).toBe(204);
    expect(warn).not.toHaveBeenCalled();
  });

  it('answers a body over 16 kB, or broken JSON, with the same empty 204', async () => {
    const big = JSON.stringify({ 'csp-report': { x: 'y'.repeat(20_000) } });

    for (const res of [
      await post(big, 'application/csp-report'),
      await post('{"csp-report":', 'application/reports+json'),
    ]) {
      expect(res.status).toBe(204);
      expect(await res.text()).toBe('');
    }
    expect(warn).not.toHaveBeenCalled();
  });

  it('leaves other paths under it alone (404)', async () => {
    const res = await fetch(`${baseUrl}/api/csp-report/x`, {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: 'hi',
    });

    expect(res.status).toBe(404);
  });

  it('never parses other media types here (application/json: 204, nothing read)', async () => {
    const res = await post(
      JSON.stringify({ 'csp-report': { 'violated-directive': 'img-src' } }),
      'application/json',
    );

    expect(res.status).toBe(204);
    expect(warn).not.toHaveBeenCalled();
  });

  it('rate-limits per IP', async () => {
    const body = JSON.stringify({ 'csp-report': {} });
    const statuses: number[] = [];
    for (let i = 0; i < 31; i++) {
      statuses.push((await post(body, 'application/csp-report')).status);
    }

    expect(statuses.slice(0, 30).every((s) => s === 204)).toBe(true);
    expect(statuses[30]).toBe(429);
  });
});
