import {
  emailHtml,
  escapeHtml,
  oneLine,
  type RenderedEmail,
} from '../email/resend';

/** Email confirming the address of a new (or unverified) account. */
export function renderVerificationEmail(
  to: string,
  link: string,
): RenderedEmail {
  const email = oneLine(to, 254);
  const footnote =
    'The link works once. If you didn’t create a SaaS Starter account, you can ignore this email.';
  return {
    subject: 'Verify your email for SaaS Starter',
    text: [
      `Confirm that ${email} is your email address for SaaS Starter.`,
      '',
      `Verify your email: ${link}`,
      '',
      footnote,
    ].join('\n'),
    html: emailHtml({
      intro: `Confirm that <strong>${escapeHtml(email)}</strong> is your email address for SaaS Starter.`,
      buttonUrl: link,
      buttonLabel: 'Verify email',
      footnote: escapeHtml(footnote),
    }),
  };
}

/** Email with a link to choose a new password. */
export function renderPasswordResetEmail(
  to: string,
  link: string,
): RenderedEmail {
  const email = oneLine(to, 254);
  const footnote =
    'The link works once and expires in 1 hour. If you didn’t ask for this, you can ignore this email: your password stays the same.';
  return {
    subject: 'Reset your SaaS Starter password',
    text: [
      `We got a request to reset the password for ${email} on SaaS Starter.`,
      '',
      `Choose a new password: ${link}`,
      '',
      footnote,
    ].join('\n'),
    html: emailHtml({
      intro: `We got a request to reset the password for <strong>${escapeHtml(email)}</strong> on SaaS Starter.`,
      buttonUrl: link,
      buttonLabel: 'Choose a new password',
      footnote: escapeHtml(footnote),
    }),
  };
}
