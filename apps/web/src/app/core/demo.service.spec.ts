import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { DemoService } from './demo.service';

describe('DemoService', () => {
  let http: HttpTestingController;
  let demo: DemoService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    demo = TestBed.inject(DemoService);
    TestBed.tick();
  });

  afterEach(() => http.verify());

  const settle = () => TestBed.inject(ApplicationRef).whenStable();

  it('is off until the api says it is on', async () => {
    expect(demo.enabled()).toBe(false);
    http.expectOne('/api/auth/demo').flush({ enabled: true });
    await settle();
    expect(demo.enabled()).toBe(true);
  });

  it('stays off when the api says so, or cannot be reached', async () => {
    http
      .expectOne('/api/auth/demo')
      .flush(null, { status: 503, statusText: 'Unavailable' });
    await settle();
    expect(demo.enabled()).toBe(false);
  });
});
