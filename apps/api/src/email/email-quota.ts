import { Inject, Injectable } from '@nestjs/common';
import { FieldPath, type Firestore, Timestamp } from 'firebase-admin/firestore';
import { FIRESTORE } from '../firebase/firebase.tokens';

/**
 * Emails the whole app sends per UTC day. Resend's free tier allows 100 a
 * day; this stays below it, so a burst can't push the account over (or spam
 * people from the domain).
 */
export const EMAILS_PER_DAY = 90;

export type EmailCategory = 'invite' | 'account';

/**
 * Each kind of email has its own share of the day, so one can't use up the
 * other's: a flood of invites leaves room for verification and resets
 * (which fall back to Firebase's own emails when theirs runs out), and the
 * other way round.
 */
export const CATEGORY_EMAILS_PER_DAY: Record<EmailCategory, number> = {
  invite: 60,
  account: 60,
};

export type QuotaResult = 'ok' | 'key_limit' | 'app_limit';

/**
 * Counts emails per UTC day: per key (who or what an email is for, e.g.
 * `invite:<uid>`), per category, and for the whole app.
 */
export abstract class EmailQuota {
  /** Takes one email from every allowance it counts against, or none. */
  abstract reserve(
    category: EmailCategory,
    key: string,
    keyLimit: number,
    now: Date,
  ): Promise<QuotaResult>;
  /**
   * What `reserve` would answer, without taking anything: a cheap check
   * before costlier work (e.g. asking Firebase for a code). An empty `key`
   * checks only the app's and the category's allowance.
   */
  abstract peek(
    category: EmailCategory,
    key: string,
    keyLimit: number,
    now: Date,
  ): Promise<QuotaResult>;
}

/** The UTC day, e.g. `2026-11-28`. */
export const quotaDay = (now: Date) => now.toISOString().slice(0, 10);

interface Counts {
  total: number;
  category: number;
  key: number;
}

function check(
  counts: Counts,
  category: EmailCategory,
  keyLimit: number,
): QuotaResult {
  if (
    counts.total >= EMAILS_PER_DAY ||
    counts.category >= CATEGORY_EMAILS_PER_DAY[category]
  ) {
    return 'app_limit';
  }
  return counts.key >= keyLimit ? 'key_limit' : 'ok';
}

/**
 * One doc per day, `emailQuota/<day>`:
 * `{ total, categories: { <category>: n }, keys: { <key>: n } }`. A
 * transaction keeps the counts exact across instances. A TTL policy on
 * `expireAt` (firestore.indexes.json) deletes old days.
 */
@Injectable()
export class FirestoreEmailQuota extends EmailQuota {
  constructor(@Inject(FIRESTORE) private readonly db: Firestore) {
    super();
  }

  private day(now: Date) {
    return this.db.collection('emailQuota').doc(quotaDay(now));
  }

  async reserve(
    category: EmailCategory,
    key: string,
    keyLimit: number,
    now: Date,
  ): Promise<QuotaResult> {
    const ref = this.day(now);
    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const counts: Counts = {
        total: numberOr0(snap.get('total')),
        category: numberOr0(snap.get(new FieldPath('categories', category))),
        // A FieldPath, not `keys.${key}`: a key can hold any characters
        // (but not be empty: FieldPath refuses that).
        key: key ? numberOr0(snap.get(new FieldPath('keys', key))) : 0,
      };
      const result = check(counts, category, keyLimit);
      if (result !== 'ok') return result;
      tx.set(
        ref,
        {
          total: counts.total + 1,
          categories: { [category]: counts.category + 1 },
          keys: { [key]: counts.key + 1 },
          expireAt: Timestamp.fromMillis(now.getTime() + 2 * 86_400_000),
        },
        { merge: true },
      );
      return 'ok';
    });
  }

  async peek(
    category: EmailCategory,
    key: string,
    keyLimit: number,
    now: Date,
  ): Promise<QuotaResult> {
    const snap = await this.day(now).get();
    return check(
      {
        total: numberOr0(snap.get('total')),
        category: numberOr0(snap.get(new FieldPath('categories', category))),
        // No key: only the app's and the category's counts matter (and
        // FieldPath refuses an empty segment).
        key: key ? numberOr0(snap.get(new FieldPath('keys', key))) : 0,
      },
      category,
      keyLimit,
    );
  }
}

/** In-memory quota for tests: `counts` keys are `<day>`, `<day>:<category>`, `<day>:<key>`. */
export class FakeEmailQuota extends EmailQuota {
  readonly counts = new Map<string, number>();

  private read(day: string, category: EmailCategory, key: string): Counts {
    return {
      total: this.counts.get(day) ?? 0,
      category: this.counts.get(`${day}:${category}`) ?? 0,
      key: this.counts.get(`${day}:${key}`) ?? 0,
    };
  }

  async reserve(
    category: EmailCategory,
    key: string,
    keyLimit: number,
    now: Date,
  ): Promise<QuotaResult> {
    const day = quotaDay(now);
    const counts = this.read(day, category, key);
    const result = check(counts, category, keyLimit);
    if (result !== 'ok') return result;
    this.counts.set(day, counts.total + 1);
    this.counts.set(`${day}:${category}`, counts.category + 1);
    this.counts.set(`${day}:${key}`, counts.key + 1);
    return 'ok';
  }

  async peek(
    category: EmailCategory,
    key: string,
    keyLimit: number,
    now: Date,
  ): Promise<QuotaResult> {
    return check(this.read(quotaDay(now), category, key), category, keyLimit);
  }
}

function numberOr0(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}
