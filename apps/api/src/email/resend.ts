import { Logger } from '@nestjs/common';
import type { EmailConfig } from '../config/app-config.service';

export interface OutgoingEmail {
  to: string;
  subject: string;
  html: string;
  text: string;
  /** Resend's idempotency key: a retry with the same key can't send twice. */
  idempotencyKey: string;
}

const RESEND_URL = 'https://api.resend.com/emails';
const TIMEOUT_MS = 10_000;

/**
 * Sends one email through Resend's HTTP API
 * (https://resend.com/docs/api-reference). Never throws: false when Resend
 * refused it or didn't answer. Logs only the HTTP status and Resend's error
 * name, never links (they hold secrets), recipients or the key.
 */
export class ResendSender {
  private readonly logger = new Logger('Email');

  constructor(
    private readonly config: EmailConfig,
    /** Names the email in logs, e.g. "Invite email". */
    private readonly label: string,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async send(email: OutgoingEmail): Promise<boolean> {
    try {
      const res = await this.fetchFn(RESEND_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.config.resendApiKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': email.idempotencyKey,
        },
        body: JSON.stringify({
          from: this.config.from,
          to: [email.to],
          subject: email.subject,
          html: email.html,
          text: email.text,
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (res.ok) {
        // Release the connection (undici keeps it until the body is read).
        await res.body?.cancel();
        return true;
      }
      const name = await res
        .json()
        .then((body: { name?: unknown }) =>
          typeof body?.name === 'string' ? body.name.slice(0, 60) : '',
        )
        .catch(() => '');
      this.logger.warn(`${this.label} refused: HTTP ${res.status} ${name}`);
      return false;
    } catch (err) {
      this.logger.warn(
        `${this.label} failed: ${err instanceof Error ? err.name : 'error'}`,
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

/** Collapses whitespace (no line breaks in subjects) and caps the length. */
export function oneLine(value: string, max: number): string {
  return value.replace(/\s+/g, ' ').trim().slice(0, max);
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * The shared HTML frame: one paragraph of text, a button, and a muted
 * footnote. `intro` and `footnote` are HTML and must already be escaped;
 * the button's URL and label are escaped here.
 */
export function emailHtml(parts: {
  intro: string;
  buttonUrl: string;
  buttonLabel: string;
  footnote: string;
}): string {
  return `<!doctype html>
<html><body style="font-family:system-ui,-apple-system,sans-serif;line-height:1.5;color:#09090b">
<p>${parts.intro}</p>
<p><a href="${escapeHtml(parts.buttonUrl)}" style="display:inline-block;padding:10px 16px;background:#18181b;color:#fafafa;border-radius:6px;text-decoration:none">${escapeHtml(parts.buttonLabel)}</a></p>
<p style="color:#71717a;font-size:14px">${parts.footnote}</p>
</body></html>`;
}
