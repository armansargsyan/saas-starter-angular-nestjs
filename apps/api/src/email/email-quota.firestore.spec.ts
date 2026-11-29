/**
 * FirestoreEmailQuota against the Firestore emulator. Skipped unless
 * FIRESTORE_EMULATOR_HOST is set; run with `npx nx test-firestore api`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { deleteApp, initializeApp, type App } from 'firebase-admin/app';
import { type Firestore, getFirestore } from 'firebase-admin/firestore';
import {
  CATEGORY_EMAILS_PER_DAY,
  EMAILS_PER_DAY,
  FirestoreEmailQuota,
} from './email-quota';

const host = process.env['FIRESTORE_EMULATOR_HOST'];
const PROJECT = 'demo-links-test';
const NOW = new Date('2026-06-01T12:00:00Z');
const LIMIT = 3;

describe.skipIf(!host)('FirestoreEmailQuota (emulator)', () => {
  let app: App;
  let db: Firestore;
  let quota: FirestoreEmailQuota;
  const day = () => db.collection('emailQuota').doc('2026-06-01');

  beforeAll(() => {
    app = initializeApp({ projectId: PROJECT }, 'email-quota-spec');
    db = getFirestore(app);
    quota = new FirestoreEmailQuota(db);
  });

  afterAll(async () => {
    await deleteApp(app);
  });

  beforeEach(async () => {
    await db.recursiveDelete(db.collection('emailQuota'));
  });

  it('counts per key and in total, with a TTL two days out', async () => {
    expect(await quota.reserve('invite', 'invite:alice', LIMIT, NOW)).toBe(
      'ok',
    );
    expect(await quota.reserve('invite', 'invite:alice', LIMIT, NOW)).toBe(
      'ok',
    );
    expect(await quota.reserve('account', 'verify:bob', LIMIT, NOW)).toBe('ok');

    const snap = await day().get();
    expect(snap.get('total')).toBe(3);
    expect(snap.get('keys')).toEqual({ 'invite:alice': 2, 'verify:bob': 1 });
    expect(snap.get('categories')).toEqual({ invite: 2, account: 1 });
    expect(snap.get('expireAt').toDate()).toEqual(
      new Date('2026-06-03T12:00:00Z'),
    );
  });

  it('stops a key at its limit, then a new day starts over', async () => {
    await day().set({ total: LIMIT, keys: { 'invite:alice': LIMIT } });

    expect(await quota.reserve('invite', 'invite:alice', LIMIT, NOW)).toBe(
      'key_limit',
    );
    expect(await quota.reserve('invite', 'invite:bob', LIMIT, NOW)).toBe('ok');
    expect(
      await quota.reserve(
        'invite',
        'invite:alice',
        LIMIT,
        new Date('2026-06-02T00:00:00Z'),
      ),
    ).toBe('ok');
  });

  it('peeks without taking anything', async () => {
    await day().set({ total: 1, keys: { 'invite:alice': LIMIT } });

    expect(await quota.peek('invite', 'invite:alice', LIMIT, NOW)).toBe(
      'key_limit',
    );
    expect(await quota.peek('invite', 'invite:bob', LIMIT, NOW)).toBe('ok');
    expect((await day().get()).get('total')).toBe(1);
  });

  it('peeks at only the app and category with an empty key', async () => {
    expect(await quota.peek('account', '', 1, NOW)).toBe('ok');

    await day().set({ total: EMAILS_PER_DAY, keys: {} });
    expect(await quota.peek('account', '', 1, NOW)).toBe('app_limit');
  });

  it('keeps a key with dots or path characters as one map key', async () => {
    const key = 'reset:a.b~*/[x]';
    await quota.reserve('account', key, LIMIT, NOW);
    await quota.reserve('account', key, LIMIT, NOW);

    expect((await day().get()).get('keys')).toEqual({ [key]: 2 });
  });

  it('keeps each category to its share, leaving room for the other', async () => {
    await day().set({
      total: CATEGORY_EMAILS_PER_DAY.invite,
      categories: { invite: CATEGORY_EMAILS_PER_DAY.invite },
      keys: {},
    });

    expect(await quota.reserve('invite', 'invite:x', LIMIT, NOW)).toBe(
      'app_limit',
    );
    expect(await quota.peek('invite', 'invite:y', LIMIT, NOW)).toBe(
      'app_limit',
    );
    expect(await quota.peek('account', 'verify:x', LIMIT, NOW)).toBe('ok');
    expect(await quota.reserve('account', 'verify:x', LIMIT, NOW)).toBe('ok');
  });

  it('stops everyone at the app allowance', async () => {
    await day().set({ total: EMAILS_PER_DAY, keys: {} });

    expect(await quota.reserve('account', 'verify:carol', LIMIT, NOW)).toBe(
      'app_limit',
    );
    expect(await quota.peek('account', 'verify:y', LIMIT, NOW)).toBe(
      'app_limit',
    );
    expect((await day().get()).get('total')).toBe(EMAILS_PER_DAY);
  });

  // Contended transactions retry with backoff in the emulator: give it time.
  it(
    'never over-counts under concurrent reservations',
    { timeout: 30_000 },
    async () => {
      await day().set({ total: EMAILS_PER_DAY - 5, keys: {} });

      const results = await Promise.all(
        Array.from({ length: 12 }, (_, i) =>
          quota.reserve('account', `k${i}`, LIMIT, NOW),
        ),
      );

      expect(results.filter((r) => r === 'ok')).toHaveLength(5);
      expect((await day().get()).get('total')).toBe(EMAILS_PER_DAY);
    },
  );
});
