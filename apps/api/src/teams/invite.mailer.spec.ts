import { Logger } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type InviteEmail,
  NoopInviteMailer,
  renderInviteEmail,
  ResendInviteMailer,
} from './invite.mailer';

const EMAIL: InviteEmail = {
  inviteId: 'inv1',
  to: 'bob@example.com',
  teamName: 'Acme',
  invitedBy: 'alice@example.com',
  acceptUrl: 'https://app.example.com/invite#token=t.secret',
};
const CONFIG = {
  resendApiKey: 're_test_key',
  from: 'SaaS Starter <invites@example.com>',
};

describe('NoopInviteMailer', () => {
  it('is off and sends nothing', async () => {
    const mailer = new NoopInviteMailer();
    expect(mailer.enabled).toBe(false);
    expect(await mailer.send()).toBe(false);
  });
});

describe('ResendInviteMailer', () => {
  const warn = vi
    .spyOn(Logger.prototype, 'warn')
    .mockImplementation(() => undefined);
  beforeEach(() => warn.mockClear());

  it('posts the email to Resend with an idempotency key', async () => {
    const fetchFn = vi.fn(async () => Response.json({ id: 'em_1' }));
    const mailer = new ResendInviteMailer(CONFIG, fetchFn as typeof fetch);

    expect(await mailer.send(EMAIL)).toBe(true);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe('https://api.resend.com/emails');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({
      Authorization: 'Bearer re_test_key',
      'Idempotency-Key': 'invite-inv1',
    });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({
      from: CONFIG.from,
      to: ['bob@example.com'],
      subject: 'You’re invited to a team on SaaS Starter',
    });
    expect(body.text).toContain(EMAIL.acceptUrl);
    expect(body.html).toContain(
      'https://app.example.com/invite#token=t.secret',
    );
  });

  it('returns false on a refusal, logging no link, recipient or key', async () => {
    const fetchFn = vi.fn(async () =>
      Response.json(
        { name: 'validation_error', message: 'bob@example.com t.secret' },
        { status: 422 },
      ),
    );
    const mailer = new ResendInviteMailer(CONFIG, fetchFn as typeof fetch);

    expect(await mailer.send(EMAIL)).toBe(false);
    const logged = warn.mock.calls.map(([m]) => String(m)).join('\n');
    expect(logged).toBe('Invite email refused: HTTP 422 validation_error');
  });

  it('returns false when the request throws (network, timeout)', async () => {
    const fetchFn = vi.fn(async () => {
      throw new DOMException('timed out', 'TimeoutError');
    });
    const mailer = new ResendInviteMailer(CONFIG, fetchFn as typeof fetch);

    expect(await mailer.send(EMAIL)).toBe(false);
    expect(String(warn.mock.calls[0]?.[0])).toBe(
      'Invite email failed: TimeoutError',
    );
  });
});

describe('renderInviteEmail', () => {
  it('escapes user content and keeps the subject on one line', () => {
    const message = renderInviteEmail({
      ...EMAIL,
      teamName: '<img src=x onerror=alert(1)>\r\nBcc: x@evil.example',
      invitedBy: '"Eve" <eve@example.com>',
    });

    expect(message.subject).not.toContain('img');
    expect(message.text).not.toMatch(/Bcc: x@evil\.example\n/);
    expect(message.html).not.toContain('<img');
    expect(message.html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(message.html).toContain('&quot;Eve&quot; &lt;eve@example.com&gt;');
  });

  it('caps long team names and works without an inviter', () => {
    const message = renderInviteEmail({
      ...EMAIL,
      teamName: 'x'.repeat(500),
      invitedBy: null,
    });

    expect(message.subject).toBe('You’re invited to a team on SaaS Starter');
    expect(message.text).toContain(`“${'x'.repeat(80)}”`);
    expect(message.text).not.toContain('x'.repeat(81));
    expect(message.text).toMatch(/^You were invited to join/);
    expect(message.text).toContain('expires in 7 days');
  });
});
