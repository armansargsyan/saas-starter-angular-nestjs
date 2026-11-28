import { Inject, Injectable } from '@nestjs/common';
import { INVITE_EMAILS_PER_USER_PER_DAY } from '@saas-starter/shared';
import { FieldPath, type Firestore, Timestamp } from 'firebase-admin/firestore';
import { FIRESTORE } from '../firebase/firebase.tokens';

/**
 * Invite emails the whole app sends per UTC day. Resend's free tier allows
 * 100 a day; this stays below it, so a burst of invites can't push the
 * account over (or spam people from the domain).
 */
export const INVITE_EMAILS_PER_DAY = 90;

export type QuotaResult = 'ok' | 'user_limit' | 'app_limit';

/** Counts invite emails per user and per app, per UTC day. */
export abstract class InviteEmailQuota {
  /** Takes one email from both allowances, or neither. */
  abstract reserve(uid: string, now: Date): Promise<QuotaResult>;
}

/** The UTC day, e.g. `2026-11-28`. */
export const quotaDay = (now: Date) => now.toISOString().slice(0, 10);

/**
 * One doc per day, `emailQuota/<day>`: `{ total, users: { <uid>: n } }`.
 * A transaction keeps the counts exact across instances. A TTL policy on
 * `expireAt` (firestore.indexes.json) deletes old days.
 */
@Injectable()
export class FirestoreInviteEmailQuota extends InviteEmailQuota {
  constructor(@Inject(FIRESTORE) private readonly db: Firestore) {
    super();
  }

  async reserve(uid: string, now: Date): Promise<QuotaResult> {
    const ref = this.db.collection('emailQuota').doc(quotaDay(now));
    return this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const total = numberOr0(snap.get('total'));
      // A FieldPath, not `users.${uid}`: a uid is any string (custom tokens).
      const mine = numberOr0(snap.get(new FieldPath('users', uid)));
      if (total >= INVITE_EMAILS_PER_DAY) return 'app_limit';
      if (mine >= INVITE_EMAILS_PER_USER_PER_DAY) return 'user_limit';
      tx.set(
        ref,
        {
          total: total + 1,
          users: { [uid]: mine + 1 },
          expireAt: Timestamp.fromMillis(now.getTime() + 2 * 86_400_000),
        },
        { merge: true },
      );
      return 'ok';
    });
  }
}

/** In-memory quota for tests. */
export class FakeInviteEmailQuota extends InviteEmailQuota {
  readonly counts = new Map<string, number>();

  async reserve(uid: string, now: Date): Promise<QuotaResult> {
    const day = quotaDay(now);
    const total = this.counts.get(day) ?? 0;
    const mine = this.counts.get(`${day}:${uid}`) ?? 0;
    if (total >= INVITE_EMAILS_PER_DAY) return 'app_limit';
    if (mine >= INVITE_EMAILS_PER_USER_PER_DAY) return 'user_limit';
    this.counts.set(day, total + 1);
    this.counts.set(`${day}:${uid}`, mine + 1);
    return 'ok';
  }
}

function numberOr0(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}
