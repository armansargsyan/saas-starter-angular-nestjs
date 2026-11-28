import { describe, expect, it } from 'vitest';
import { isDemoTarget } from './auth';

describe('isDemoTarget', () => {
  it('accepts the example domains and their subdomains', () => {
    expect(isDemoTarget('https://example.com/a')).toBe(true);
    expect(isDemoTarget('https://docs.example.org/x?y=1')).toBe(true);
    expect(isDemoTarget('http://EXAMPLE.NET.')).toBe(true);
  });

  it('refuses every other host, including look-alikes', () => {
    expect(isDemoTarget('https://evil.com')).toBe(false);
    expect(isDemoTarget('https://example.com.evil.com')).toBe(false);
    expect(isDemoTarget('https://notexample.com')).toBe(false);
    expect(isDemoTarget('https://user:pw@evil.com/@example.com')).toBe(false);
    expect(isDemoTarget('not a url')).toBe(false);
  });
});
