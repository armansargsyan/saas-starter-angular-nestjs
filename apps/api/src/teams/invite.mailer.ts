import { Injectable, Logger } from '@nestjs/common';
import { INVITE_TTL_DAYS } from '@saas-starter/shared';
import type { EmailConfig } from '../config/app-config.service';

export interface InviteEmail {
  /** Used as the provider's idempotency key, so a retry can't send twice. */
  inviteId: string;
  to: string;
  teamName: string;
  invitedBy: string | null;
  acceptUrl: string;
}

/**
 * Delivers invite emails. The inviter also gets the accept link in the API
 * response, so a missing or failing provider never blocks an invite.
 */
export abstract class InviteMailer {
  /** False when no provider is configured: nothing is ever sent. */
  abstract readonly enabled: boolean;
  /** True when the provider accepted the email. Never throws. */
  abstract send(email: InviteEmail): Promise<boolean>;
}

@Injectable()
export class NoopInviteMailer extends InviteMailer {
  readonly enabled = false;

  async send(): Promise<boolean> {
    return false;
  }
}

const RESEND_URL = 'https://api.resend.com/emails';
const TIMEOUT_MS = 10_000;

/** Sends through Resend's HTTP API (https://resend.com/docs/api-reference). */
export class ResendInviteMailer extends InviteMailer {
  readonly enabled = true;
  private readonly logger = new Logger('InviteMailer');

  constructor(
    private readonly config: EmailConfig,
    private readonly fetchFn: typeof fetch = fetch,
  ) {
    super();
  }

  async send(email: InviteEmail): Promise<boolean> {
    const message = renderInviteEmail(email);
    try {
      const res = await this.fetchFn(RESEND_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.config.resendApiKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': `invite-${email.inviteId}`,
        },
        body: JSON.stringify({
          from: this.config.from,
          to: [email.to],
          subject: message.subject,
          html: message.html,
          text: message.text,
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (res.ok) {
        // Release the connection (undici keeps it until the body is read).
        await res.body?.cancel();
        return true;
      }
      // Status and Resend's error name only: never the link (it holds the
      // invite secret), the recipient or the key.
      const name = await res
        .json()
        .then((body: { name?: unknown }) =>
          typeof body?.name === 'string' ? body.name.slice(0, 60) : '',
        )
        .catch(() => '');
      this.logger.warn(`Invite email refused: HTTP ${res.status} ${name}`);
      return false;
    } catch (err) {
      this.logger.warn(
        `Invite email failed: ${err instanceof Error ? err.name : 'error'}`,
      );
      return false;
    }
  }
}

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

/**
 * The invite email. The team name and inviter come from users, so they are
 * HTML-escaped, kept to one line and capped; the link is ours.
 */
export function renderInviteEmail(email: InviteEmail): RenderedEmail {
  const team = oneLine(email.teamName, 80);
  const inviter = email.invitedBy ? oneLine(email.invitedBy, 120) : null;
  const who = inviter ? `${inviter} invited you` : 'You were invited';
  const expiry = `The link works once, only for ${email.to}, and expires in ${INVITE_TTL_DAYS} days.`;

  // The team name is user text sent to any address from our domain: keep it
  // out of the subject, and quoted in the body.
  const subject = 'You’re invited to a team on SaaS Starter';
  const text = [
    `${who} to join the team “${team}” on SaaS Starter.`,
    '',
    `Accept the invite: ${email.acceptUrl}`,
    '',
    expiry,
    "If you weren't expecting this, you can ignore this email.",
  ].join('\n');
  const html = `<!doctype html>
<html><body style="font-family:system-ui,-apple-system,sans-serif;line-height:1.5;color:#09090b">
<p>${escapeHtml(who)} to join the team “<strong>${escapeHtml(team)}</strong>” on SaaS Starter.</p>
<p><a href="${escapeHtml(email.acceptUrl)}" style="display:inline-block;padding:10px 16px;background:#18181b;color:#fafafa;border-radius:6px;text-decoration:none">Accept the invite</a></p>
<p style="color:#71717a;font-size:14px">${escapeHtml(expiry)}<br>If you weren't expecting this, you can ignore this email.</p>
</body></html>`;
  return { subject, html, text };
}

function oneLine(value: string, max: number): string {
  return value.replace(/\s+/g, ' ').trim().slice(0, max);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
