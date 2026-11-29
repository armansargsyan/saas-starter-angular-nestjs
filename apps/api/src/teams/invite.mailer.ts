import { Injectable } from '@nestjs/common';
import { INVITE_TTL_DAYS } from '@saas-starter/shared';
import type { EmailConfig } from '../config/app-config.service';
import {
  emailHtml,
  escapeHtml,
  oneLine,
  type RenderedEmail,
  ResendSender,
} from '../email/resend';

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

/** Sends through Resend (see email/resend.ts). */
export class ResendInviteMailer extends InviteMailer {
  readonly enabled = true;
  private readonly sender: ResendSender;

  constructor(config: EmailConfig, fetchFn: typeof fetch = fetch) {
    super();
    this.sender = new ResendSender(config, 'Invite email', fetchFn);
  }

  async send(email: InviteEmail): Promise<boolean> {
    return this.sender.send({
      to: email.to,
      ...renderInviteEmail(email),
      idempotencyKey: `invite-${email.inviteId}`,
    });
  }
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
  const html = emailHtml({
    intro: `${escapeHtml(who)} to join the team “<strong>${escapeHtml(team)}</strong>” on SaaS Starter.`,
    buttonUrl: email.acceptUrl,
    buttonLabel: 'Accept the invite',
    footnote: `${escapeHtml(expiry)}<br>If you weren't expecting this, you can ignore this email.`,
  });
  return { subject, html, text };
}
