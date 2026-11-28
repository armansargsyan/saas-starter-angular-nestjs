/**
 * FirestoreInviteEmailQuota against the Firestore emulator. Skipped unless
 * FIRESTORE_EMULATOR_HOST is set; run with `npx nx test-firestore api`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp, type App } from 'firebase-admin/app';
import { type Firestore, getFirestore } from 'firebase-admin/firestore';
import { INVITE_EMAILS_PER_USER_PER_DAY } from '@saas-starter/shared';
import {
  FirestoreInviteEmailQuota,
  INVITE_EMAILS_PER_DAY,
} from './invite-email.quota';

const host = process.env['FIRESTORE_EMULATOR_HOST'];
const PROJECT = 'demo-links-test';
const NOW = new Date('2026-06-01T12:00:00Z');

describe.skipIf(!host)('FirestoreInviteEmailQuota (emulator)', () => {
  let app: App;
  let db: Firestore;
  let quota: FirestoreInviteEmailQuota;
  const day = () => db.collection('emailQuota').doc('2026-06-01');

  beforeAll(() => {
    app = initializeApp({ projectId: PROJECT }, 'email-quota-spec');
    db = getFirestore(app);
    quota = new FirestoreInviteEmailQuota(db);
  });

  afterAll(async () => {
    await deleteApp(app);
  });

  beforeEach(async () => {
    await db.recursiveDelete(db.collection('emailQuota'));
  });

  it('counts per user and in total, with a TTL two days out', async () => {
    expect(await quota.reserve('alice', NOW)).toBe('ok');
    expect(await quota.reserve('alice', NOW)).toBe('ok');
    expect(await quota.reserve('bob', NOW)).toBe('ok');

    const snap = await day().get();
    expect(snap.get('total')).toBe(3);
    expect(snap.get('users')).toEqual({ alice: 2, bob: 1 });
    expect(snap.get('expireAt').toDate()).toEqual(
      new Date('2026-06-03T12:00:00Z'),
    );
  });

  it('stops a user at their daily allowance, then a new day starts over', async () => {
    await day().set({
      total: INVITE_EMAILS_PER_USER_PER_DAY,
      users: { alice: INVITE_EMAILS_PER_USER_PER_DAY },
    });

    expect(await quota.reserve('alice', NOW)).toBe('user_limit');
    expect(await quota.reserve('bob', NOW)).toBe('ok');
    expect(await quota.reserve('alice', new Date('2026-06-02T00:00:00Z'))).toBe(
      'ok',
    );
    expect((await day().get()).get('users.alice')).toBe(
      INVITE_EMAILS_PER_USER_PER_DAY,
    );
  });

  it('keeps a uid with dots or path characters as one map key', async () => {
    const uid = 'a.b~*/[x]';
    await quota.reserve(uid, NOW);
    await quota.reserve(uid, NOW);

    expect((await day().get()).get('users')).toEqual({ [uid]: 2 });
  });

  it('stops everyone at the app allowance', async () => {
    await day().set({ total: INVITE_EMAILS_PER_DAY, users: {} });

    expect(await quota.reserve('carol', NOW)).toBe('app_limit');
    expect((await day().get()).get('total')).toBe(INVITE_EMAILS_PER_DAY);
  });

  // Contended transactions retry with backoff in the emulator: give it time.
  it(
    'never over-counts under concurrent reservations',
    { timeout: 30_000 },
    async () => {
      await day().set({ total: INVITE_EMAILS_PER_DAY - 5, users: {} });

      const results = await Promise.all(
        Array.from({ length: 12 }, (_, i) => quota.reserve(`u${i}`, NOW)),
      );

      expect(results.filter((r) => r === 'ok')).toHaveLength(5);
      expect((await day().get()).get('total')).toBe(INVITE_EMAILS_PER_DAY);
    },
  );
});
