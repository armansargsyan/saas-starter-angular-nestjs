import { describe, expect, it } from 'vitest';
import { MAX_REPORTS, parseCspReports, safeUrl } from './csp-report';

describe('parseCspReports', () => {
  it('reads the report-uri format, keeping only origin + path', () => {
    expect(
      parseCspReports({
        'csp-report': {
          'document-uri': 'https://app.example/dashboard?token=secret#x',
          'blocked-uri': 'https://evil.example/x.js?k=v',
          'effective-directive': 'script-src-elem',
          'violated-directive': 'script-src',
          'source-file': 'https://app.example/main.js',
          'line-number': 12,
          disposition: 'report',
          'original-policy': "default-src 'self'",
        },
      }),
    ).toEqual([
      {
        directive: 'script-src-elem',
        blocked: 'https://evil.example/x.js',
        document: 'https://app.example/dashboard',
        source: 'https://app.example/main.js',
        line: 12,
        disposition: 'report',
      },
    ]);
  });

  it('falls back to violated-directive and fills unknowns', () => {
    expect(
      parseCspReports({ 'csp-report': { 'violated-directive': 'img-src' } }),
    ).toEqual([
      {
        directive: 'img-src',
        blocked: 'unknown',
        document: 'unknown',
        source: null,
        line: null,
        disposition: null,
      },
    ]);
  });

  it('reads Reporting API batches, skipping other report types', () => {
    const violations = parseCspReports([
      { type: 'deprecation', body: { id: 'x' } },
      {
        type: 'csp-violation',
        body: {
          documentURL: 'https://app.example/',
          blockedURL: 'inline',
          effectiveDirective: 'style-src-attr',
          disposition: 'enforce',
        },
      },
      { type: 'csp-violation', body: 'not an object' },
    ]);

    expect(violations).toEqual([
      {
        directive: 'style-src-attr',
        blocked: 'inline',
        document: 'https://app.example/',
        source: null,
        line: null,
        disposition: 'enforce',
      },
    ]);
  });

  it('keeps a report whose optional fields are null (Reporting API)', () => {
    expect(
      parseCspReports([
        {
          type: 'csp-violation',
          body: {
            documentURL: 'https://app.example/',
            blockedURL: 'inline',
            effectiveDirective: 'script-src-elem',
            sourceFile: null,
            lineNumber: null,
            disposition: 'enforce',
          },
        },
      ]),
    ).toEqual([
      {
        directive: 'script-src-elem',
        blocked: 'inline',
        document: 'https://app.example/',
        source: null,
        line: null,
        disposition: 'enforce',
      },
    ]);
  });

  it(`keeps at most ${MAX_REPORTS} reports per batch`, () => {
    const batch = Array.from({ length: 50 }, () => ({
      type: 'csp-violation',
      body: { effectiveDirective: 'img-src' },
    }));

    expect(parseCspReports(batch)).toHaveLength(MAX_REPORTS);
  });

  it.each([
    ['null', null],
    ['a string', 'csp'],
    ['wrong field types', { 'csp-report': { 'line-number': 'twelve' } }],
    ['an oversized batch', Array.from({ length: 101 }, () => ({}))],
  ])('ignores %s', (_, input) => {
    expect(parseCspReports(input)).toEqual([]);
  });
});

describe('safeUrl', () => {
  it.each([
    ['https://a.example/p?q=1#f', 'https://a.example/p'],
    ['data:image/png;base64,AAAA', 'data'],
    ['chrome-extension://abc/script.js', 'chrome-extension'],
    ['eval', 'eval'],
    ['<script>alert(1)</script>', 'scriptalert1script'],
    ['', ''],
    [undefined, ''],
  ])('%s → %s', (input, expected) => {
    expect(safeUrl(input)).toBe(expected);
  });

  it('caps long values', () => {
    expect(safeUrl(`https://a.example/${'x'.repeat(500)}`)).toHaveLength(200);
  });
});
