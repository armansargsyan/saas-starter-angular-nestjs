/**
 * Content-Security-Policy violation reports, as browsers send them to
 * `POST /api/csp-report` (firebase.json sets `report-uri` and `report-to`).
 *
 * Two wire formats:
 * - `application/csp-report` (report-uri): `{ "csp-report": { … } }`, kebab-case
 * - `application/reports+json` (Reporting API): `[{ type: "csp-violation", body: { … } }]`, camelCase
 *
 * Anyone can post here, so the input is untrusted. Only a few known fields
 * are kept, URLs are cut down to origin + path (no query strings, which may
 * hold tokens), and every string is capped.
 */
import { z } from 'zod';

/** Reports kept per request; a page rarely batches more. */
export const MAX_REPORTS = 20;
const MAX_FIELD = 200;

export interface CspViolation {
  directive: string;
  blocked: string;
  document: string;
  source: string | null;
  line: number | null;
  disposition: 'enforce' | 'report' | null;
}

// Nullish: the Reporting API declares several fields nullable (sourceFile,
// lineNumber, …); a null must not drop the whole report.
const str = z
  .string()
  .nullish()
  .transform((v) => v ?? undefined);
const num = z
  .number()
  .int()
  .nonnegative()
  .nullish()
  .transform((v) => v ?? undefined);

// Lenient on purpose: unknown fields are ignored, not rejected, since
// browsers add fields over time. Only these are ever read.
const legacyBody = z.object({
  'document-uri': str,
  'blocked-uri': str,
  'effective-directive': str,
  'violated-directive': str,
  'source-file': str,
  'line-number': num,
  disposition: str,
});
const legacyReport = z.object({ 'csp-report': legacyBody });

const reportingBody = z.object({
  documentURL: str,
  blockedURL: str,
  effectiveDirective: str,
  sourceFile: str,
  lineNumber: num,
  disposition: str,
});
const reportingList = z
  .array(z.object({ type: z.string(), body: z.unknown() }))
  .max(100);

/** Parses either format; anything malformed yields no violations. */
export function parseCspReports(input: unknown): CspViolation[] {
  const legacy = legacyReport.safeParse(input);
  if (legacy.success) {
    const r = legacy.data['csp-report'];
    return [
      violation({
        directive: r['effective-directive'] ?? r['violated-directive'],
        blocked: r['blocked-uri'],
        document: r['document-uri'],
        source: r['source-file'],
        line: r['line-number'],
        disposition: r.disposition,
      }),
    ];
  }

  const list = reportingList.safeParse(input);
  if (!list.success) return [];
  const out: CspViolation[] = [];
  for (const report of list.data) {
    if (report.type !== 'csp-violation') continue;
    const body = reportingBody.safeParse(report.body);
    if (!body.success) continue;
    const b = body.data;
    out.push(
      violation({
        directive: b.effectiveDirective,
        blocked: b.blockedURL,
        document: b.documentURL,
        source: b.sourceFile,
        line: b.lineNumber,
        disposition: b.disposition,
      }),
    );
    if (out.length === MAX_REPORTS) break;
  }
  return out;
}

function violation(raw: {
  directive?: string;
  blocked?: string;
  document?: string;
  source?: string;
  line?: number;
  disposition?: string;
}): CspViolation {
  return {
    directive: cap(raw.directive) || 'unknown',
    blocked: safeUrl(raw.blocked) || 'unknown',
    document: safeUrl(raw.document) || 'unknown',
    source: safeUrl(raw.source) || null,
    line: raw.line ?? null,
    disposition:
      raw.disposition === 'enforce' || raw.disposition === 'report'
        ? raw.disposition
        : null,
  };
}

/**
 * Origin + path for URLs; keywords such as `inline`, `eval` or `data` (what
 * browsers send for non-URL sources) pass through. Query and fragment go.
 */
export function safeUrl(value: string | undefined): string {
  if (!value) return '';
  try {
    const url = new URL(value);
    if (url.protocol === 'http:' || url.protocol === 'https:') {
      return cap(`${url.origin}${url.pathname}`);
    }
    // data:, blob:, chrome-extension:, …: the scheme is enough.
    return cap(url.protocol.replace(/:$/, ''));
  } catch {
    // Not a URL: a keyword ("inline", "eval") — keep only safe characters.
    return cap(value.replace(/[^a-z0-9-]/gi, ''));
  }
}

function cap(value: string | undefined): string {
  return (value ?? '').slice(0, MAX_FIELD);
}
