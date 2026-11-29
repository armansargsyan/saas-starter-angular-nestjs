import { describe, expect, it } from 'vitest';
import {
  renderPasswordResetEmail,
  renderVerificationEmail,
} from './account-email.templates';

const LINK = 'https://app.example.com/auth/action?mode=x&oobCode=a&b=c';

describe.each([
  ['verification', renderVerificationEmail, 'Verify email'],
  ['password reset', renderPasswordResetEmail, 'Choose a new password'],
])('%s email', (_, render, button) => {
  it('links to the action page, in text and HTML (escaped)', () => {
    const email = render('ann@example.com', LINK);

    expect(email.text).toContain(LINK);
    expect(email.html).toContain(`href="${LINK.replace(/&/g, '&amp;')}"`);
    expect(email.html).toContain(`>${button}</a>`);
    expect(email.html).toContain('<strong>ann@example.com</strong>');
    expect(email.subject).not.toMatch(/[\r\n]/);
  });

  it('escapes the address in HTML', () => {
    const email = render('"<b>x</b>"@example.com', LINK);

    expect(email.html).not.toContain('<b>x</b>');
    expect(email.html).toContain(
      '&quot;&lt;b&gt;x&lt;/b&gt;&quot;@example.com',
    );
  });
});
