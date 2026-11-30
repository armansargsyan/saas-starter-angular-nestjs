import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { DEMO_UID } from '@saas-starter/shared';
import { FakeAuth } from '../../../testing/fake-auth';
import { settle } from '../../../testing/settle';
import { AuthService } from '../../core/auth.service';
import { DemoButton } from './demo-button';

describe('DemoButton', () => {
  let auth: FakeAuth;
  let http: HttpTestingController;

  beforeEach(() => {
    auth = new FakeAuth();
    TestBed.configureTestingModule({
      imports: [DemoButton],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: auth },
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  async function render() {
    const fixture = TestBed.createComponent(DemoButton);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const button = el.querySelector<HTMLButtonElement>('[data-testid="demo"]');
    if (!button) throw new Error('no demo button');
    return { fixture, el, button };
  }

  it('signs in to the demo with the api token and opens the dashboard', async () => {
    const navigate = vi
      .spyOn(TestBed.inject(Router), 'navigateByUrl')
      .mockResolvedValue(true);
    const { fixture, button } = await render();

    button.click();
    await fixture.whenStable();
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(button.textContent).toContain('Opening the demo');
    button.click(); // ignored while busy

    const req = http.expectOne('/api/auth/demo');
    expect(req.request.method).toBe('POST');
    req.flush({ customToken: 'demo-token' });
    await settle();
    await fixture.whenStable();

    expect(auth.signInWithDemo).toHaveBeenCalledWith('demo-token');
    expect(auth.user()?.uid).toBe(DEMO_UID);
    expect(navigate).toHaveBeenCalledWith('/dashboard');
    expect(button.getAttribute('aria-busy')).toBe('false');
  });

  it('shows the api message when the demo is unavailable', async () => {
    const { fixture, el, button } = await render();

    button.click();
    http
      .expectOne('/api/auth/demo')
      .flush(
        { statusCode: 404, message: 'The demo is not available here.' },
        { status: 404, statusText: 'Not Found' },
      );
    await settle();
    await fixture.whenStable();

    expect(el.querySelector('[role="alert"]')?.textContent).toContain(
      'The demo is not available here.',
    );
    expect(auth.signInWithDemo).not.toHaveBeenCalled();
    expect(button.getAttribute('aria-busy')).toBe('false');
  });

  it('shows a sign-in failure', async () => {
    auth.signInWithDemo.mockRejectedValueOnce(
      Object.assign(new Error('x'), { code: 'auth/network-request-failed' }),
    );
    const { fixture, el, button } = await render();

    button.click();
    http.expectOne('/api/auth/demo').flush({ customToken: 'demo-token' });
    await settle();
    await fixture.whenStable();

    expect(
      el.querySelector('[data-testid="demo-error"]')?.textContent?.trim(),
    ).toBeTruthy();
  });
});
