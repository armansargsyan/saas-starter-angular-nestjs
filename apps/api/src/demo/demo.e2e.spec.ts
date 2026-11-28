import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { Global, type INestApplication, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage, ThrottlerStorageService } from '@nestjs/throttler';
import {
  DEMO_DISPLAY_NAME,
  DEMO_EMAIL,
  DEMO_TEAM_ID,
  DEMO_UID,
  DEMO_WORKSPACE_IDS,
  type DemoSignInResponse,
  isDemoTarget,
} from '@saas-starter/shared';
import { configureApp } from '../app/configure-app';
import { FirebaseAuthGuard } from '../auth/firebase-auth.guard';
import { AppConfigService } from '../config/app-config.service';
import { IdentityProvider } from '../firebase/identity.provider';
import * as seed from './demo-seed';
import { DemoModule } from './demo.module';

const identity = {
  verifyIdToken: vi.fn(),
  getUser: vi.fn(),
  createCustomToken: vi.fn(),
  updateProfile: vi.fn(),
};
const demoUser = {
  uid: DEMO_UID,
  email: DEMO_EMAIL,
  displayName: DEMO_DISPLAY_NAME,
  photoURL: null,
  disabled: false,
  role: 'user',
};
const config = { demoEnabled: true };

@Global()
@Module({
  providers: [
    { provide: IdentityProvider, useValue: identity },
    { provide: AppConfigService, useValue: config },
  ],
  exports: [IdentityProvider, AppConfigService],
})
class FakeGlobalsModule {}

describe('demo sign-in api', () => {
  let app: INestApplication;
  let baseUrl: string;
  let throttles = new ThrottlerStorageService();

  const signIn = async () => {
    const res = await fetch(`${baseUrl}/api/auth/demo`, { method: 'POST' });
    const text = await res.text();
    return {
      status: res.status,
      body: (text ? JSON.parse(text) : null) as DemoSignInResponse & {
        message?: string;
      },
    };
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [FakeGlobalsModule, DemoModule],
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
  });

  beforeEach(() => {
    vi.clearAllMocks();
    config.demoEnabled = true;
    identity.getUser.mockResolvedValue(demoUser);
    identity.createCustomToken.mockResolvedValue('demo-token');
    throttles.onApplicationShutdown();
    throttles = new ThrottlerStorageService();
  });

  it('mints a token for the demo user, without a bearer token or a body', async () => {
    const res = await signIn();

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ customToken: 'demo-token' });
    expect(identity.createCustomToken).toHaveBeenCalledWith(DEMO_UID, {});
    expect(identity.verifyIdToken).not.toHaveBeenCalled();
  });

  it('is 404 when the demo is turned off', async () => {
    config.demoEnabled = false;

    expect((await signIn()).status).toBe(404);
    expect(identity.createCustomToken).not.toHaveBeenCalled();
  });

  it('is 503 when the demo user is missing (a token would create it), banned or an admin', async () => {
    identity.getUser.mockResolvedValueOnce(null);
    expect((await signIn()).status).toBe(503);

    identity.getUser.mockResolvedValueOnce({ ...demoUser, disabled: true });
    expect((await signIn()).status).toBe(503);

    // Someone promoted it: anonymous visitors must never get admin.
    identity.getUser.mockResolvedValueOnce({ ...demoUser, role: 'admin' });
    expect((await signIn()).status).toBe(503);

    expect(identity.createCustomToken).not.toHaveBeenCalled();
  });

  it('rate-limits per IP', async () => {
    for (let i = 0; i < 10; i++) expect((await signIn()).status).toBe(200);
    expect((await signIn()).status).toBe(429);
  });

  it('restores a profile a visitor changed through Firebase directly', async () => {
    identity.getUser.mockResolvedValueOnce({
      ...demoUser,
      email: 'mine@evil.test',
      displayName: 'Pwned',
      photoURL: 'https://evil.test/x.png',
    });

    expect((await signIn()).status).toBe(200);
    expect(identity.updateProfile).toHaveBeenCalledWith(DEMO_UID, {
      email: DEMO_EMAIL,
      displayName: DEMO_DISPLAY_NAME,
      photoURL: null,
    });
  });

  it('is 503 (not a 500) when the profile cannot be restored, e.g. the email is taken', async () => {
    identity.getUser.mockResolvedValueOnce({
      ...demoUser,
      email: 'x@evil.test',
    });
    identity.updateProfile.mockRejectedValueOnce(
      Object.assign(new Error('taken'), { code: 'auth/email-already-exists' }),
    );

    expect((await signIn()).status).toBe(503);
    expect(identity.createCustomToken).not.toHaveBeenCalled();
  });

  it('leaves an untouched profile alone', async () => {
    await signIn();
    expect(identity.updateProfile).not.toHaveBeenCalled();
  });

  it('says whether the demo is on, publicly', async () => {
    const status = async () =>
      (await fetch(`${baseUrl}/api/auth/demo`)).json() as Promise<unknown>;
    expect(await status()).toEqual({ enabled: true });
    config.demoEnabled = false;
    expect(await status()).toEqual({ enabled: false });
  });

  it('uses the same ids as the seed (which runs without path aliases)', () => {
    expect(seed.DEMO_UID).toBe(DEMO_UID);
    expect(seed.DEMO_EMAIL).toBe(DEMO_EMAIL);
    expect(seed.DEMO_DISPLAY_NAME).toBe(DEMO_DISPLAY_NAME);
    expect(seed.DEMO_TEAM_ID).toBe(DEMO_TEAM_ID);
    expect([seed.DEMO_UID, seed.DEMO_TEAM_ID]).toEqual(DEMO_WORKSPACE_IDS);
    for (const link of seed.DEMO_LINKS) {
      expect(DEMO_WORKSPACE_IDS).toContain(link.workspaceId);
      expect(isDemoTarget(link.targetUrl)).toBe(true);
    }
  });
});
