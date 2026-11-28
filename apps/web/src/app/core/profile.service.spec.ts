import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import type { MeResponse } from '@saas-starter/shared';
import { FakeAuth } from '../../testing/fake-auth';
import { AuthService } from './auth.service';
import { PROFILE_MAX_RETRIES, ProfileService } from './profile.service';

const me = (uid: string): MeResponse => ({
  uid,
  email: `${uid}@example.com`,
  displayName: null,
  photoURL: null,
  role: 'user',
  plan: 'free',
  impersonatedBy: null,
});

describe('ProfileService', () => {
  let auth: FakeAuth;
  let http: HttpTestingController;
  let service: ProfileService;

  beforeEach(() => {
    auth = new FakeAuth();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: auth },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    service = TestBed.inject(ProfileService);
  });

  afterEach(() => http.verify());

  it('loads /api/auth/me once per signed-in user', async () => {
    TestBed.tick();
    http.expectNone('/api/auth/me'); // signed out

    auth.signIn('u1');
    TestBed.tick();
    http.expectOne('/api/auth/me').flush(me('u1'));
    await TestBed.inject(ApplicationRef).whenStable();
    expect(service.me.value()?.uid).toBe('u1');

    // A token refresh publishes a new user object for the same uid.
    auth.signIn('u1');
    TestBed.tick();
    http.expectNone('/api/auth/me');

    auth.signIn('u2');
    TestBed.tick();
    http.expectOne('/api/auth/me').flush(me('u2'));
  });

  it('retries a network or server error with backoff, then gives up', async () => {
    vi.useFakeTimers();
    try {
      auth.signIn('u1');
      TestBed.tick();
      http
        .expectOne('/api/auth/me')
        .flush(null, { status: 503, statusText: 'Unavailable' });
      for (let i = 0; i < PROFILE_MAX_RETRIES; i++) {
        await vi.advanceTimersByTimeAsync(1000 * 2 ** i);
        TestBed.tick();
        http.expectOne('/api/auth/me').error(new ProgressEvent('error')); // network error (status 0)
        await vi.advanceTimersByTimeAsync(0);
        TestBed.tick();
      }
      await vi.advanceTimersByTimeAsync(60_000);
      TestBed.tick();
      http.expectNone('/api/auth/me');
    } finally {
      vi.useRealTimers();
    }
  });

  it('succeeds on a retry', async () => {
    vi.useFakeTimers();
    try {
      auth.signIn('u1');
      TestBed.tick();
      http
        .expectOne('/api/auth/me')
        .flush(null, { status: 502, statusText: 'Bad Gateway' });
      await vi.advanceTimersByTimeAsync(1000);
      TestBed.tick();
      http.expectOne('/api/auth/me').flush(me('u1'));
      await vi.advanceTimersByTimeAsync(0);
      expect(service.me.value()?.uid).toBe('u1');
    } finally {
      vi.useRealTimers();
    }
  });

  it("doesn't retry a client error (e.g. a banned user)", async () => {
    vi.useFakeTimers();
    try {
      auth.signIn('u1');
      TestBed.tick();
      http
        .expectOne('/api/auth/me')
        .flush(null, { status: 401, statusText: 'Unauthorized' });
      await vi.advanceTimersByTimeAsync(60_000);
      TestBed.tick();
      http.expectNone('/api/auth/me');
    } finally {
      vi.useRealTimers();
    }
  });
});
