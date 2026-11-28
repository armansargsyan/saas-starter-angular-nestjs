/**
 * The demo seed against the Firestore emulator (Auth is faked). Skipped
 * unless FIRESTORE_EMULATOR_HOST is set; run with `npx nx test-firestore api`.
 */
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { deleteApp, initializeApp, type App } from 'firebase-admin/app';
import type { UserRecord } from 'firebase-admin/auth';
import { type Firestore, getFirestore } from 'firebase-admin/firestore';
import {
  DEMO_LINKS,
  DEMO_TEAM_ID,
  DEMO_UID,
  type SeedAuth,
  seedDemo,
} from './demo-seed';

const host = process.env['FIRESTORE_EMULATOR_HOST'];
const PROJECT = 'demo-links-test';
const NOW = new Date('2026-11-28T15:00:00Z');

/** In-memory Auth with just what the seed calls. */
class FakeAuth implements SeedAuth {
  users = new Map<string, Partial<UserRecord> & { uid: string }>();
  deleted: string[] = [];
  revoked: string[] = [];

  private record(uid: string) {
    const user = this.users.get(uid);
    if (!user)
      throw Object.assign(new Error('nope'), { code: 'auth/user-not-found' });
    return { providerData: [], disabled: false, ...user } as UserRecord;
  }
  getUser = async (uid: string) => this.record(uid);
  getUserByEmail = async (email: string) => {
    const user = [...this.users.values()].find((u) => u.email === email);
    if (!user)
      throw Object.assign(new Error('nope'), { code: 'auth/user-not-found' });
    return this.record(user.uid);
  };
  createUser = async (props: { uid: string }) => {
    this.users.set(props.uid, { ...props });
  };
  updateUser = async (uid: string, props: object) => {
    this.users.set(uid, { ...this.record(uid), ...props });
  };
  deleteUser = async (uid: string) => {
    this.deleted.push(uid);
    this.users.delete(uid);
  };
  setCustomUserClaims = vi.fn(async () => undefined);
  revokeRefreshTokens = async (uid: string) => {
    this.revoked.push(uid);
  };
}

describe.skipIf(!host)('seedDemo (emulator)', () => {
  let app: App;
  let db: Firestore;
  let auth: FakeAuth;
  const seed = (extra = {}) => seedDemo({ db, auth, now: NOW, ...extra });
  const data = async (path: string) => (await db.doc(path).get()).data();

  beforeAll(() => {
    app = initializeApp({ projectId: PROJECT }, 'demo-seed-spec');
    db = getFirestore(app);
  });

  afterAll(async () => {
    await deleteApp(app);
  });

  beforeEach(async () => {
    await fetch(
      `http://${host}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`,
      { method: 'DELETE' },
    );
    auth = new FakeAuth();
  });

  it('creates the demo users, workspaces and links with their history', async () => {
    const result = await seed();

    expect(result.created).toEqual(DEMO_LINKS.map((l) => l.code));
    expect(auth.users.get(DEMO_UID)).toMatchObject({
      email: 'demo@example.com',
      emailVerified: true,
      disabled: false,
    });
    expect(auth.setCustomUserClaims).toHaveBeenCalledWith(DEMO_UID, null);
    expect(await data(`users/${DEMO_UID}`)).toMatchObject({
      role: 'user',
      status: 'active',
    });
    expect(await data(`workspaces/${DEMO_UID}`)).toMatchObject({
      type: 'personal',
      plan: null,
      linkCount: 4,
    });
    expect(await data(`workspaces/${DEMO_TEAM_ID}`)).toMatchObject({
      type: 'team',
      ownerUid: DEMO_UID,
      plan: { id: 'team', status: 'active' },
      linkCount: 3,
      memberCount: 2,
    });
    const link = await data('links/launch-week');
    expect(link).toMatchObject({ workspaceId: DEMO_UID, createdBy: DEMO_UID });
    const daily = await db.collection('links/launch-week/daily').get();
    const clicks = daily.docs.reduce((t, d) => t + d.get('count'), 0);
    expect(link?.['clickCount']).toBe(clicks);
    expect((await db.collection('links/launch-week/clicks').get()).size).toBe(
      40,
    );
  });

  it('resets on a re-run: visitor links go (their codes stay retired), seeded ones return', async () => {
    await seed();
    // A visitor's changes: a new link, a deleted seeded one, a stray member and invite.
    await db
      .doc('links/visitor-link')
      .set({ workspaceId: DEMO_TEAM_ID, targetUrl: 'https://example.com/v' });
    await db.doc('links/portfolio').delete();
    await db.doc('retiredCodes/portfolio').set({ workspaceId: DEMO_UID });
    await db
      .doc(`workspaces/${DEMO_TEAM_ID}/members/real-user`)
      .set({ uid: 'real-user', role: 'member' });
    await db
      .doc(`workspaces/${DEMO_TEAM_ID}/invites/i1`)
      .set({ email: 'x@example.com' });

    const result = await seed();

    expect(result.created).toContain('portfolio');
    expect(await data('links/visitor-link')).toBeUndefined();
    expect(await data('retiredCodes/visitor-link')).toMatchObject({
      workspaceId: DEMO_TEAM_ID,
    });
    expect(await data('retiredCodes/portfolio')).toBeUndefined();
    expect(
      (await db.collection(`workspaces/${DEMO_TEAM_ID}/members`).get()).size,
    ).toBe(2);
    expect(
      (await db.collection(`workspaces/${DEMO_TEAM_ID}/invites`).get()).size,
    ).toBe(0);
    expect(await data(`workspaces/${DEMO_TEAM_ID}`)).toMatchObject({
      linkCount: 3,
      memberCount: 2,
    });
  });

  it('never touches a code that belongs to someone else, and counts only what it seeded', async () => {
    await db
      .doc('links/launch-week')
      .set({ workspaceId: 'someone', targetUrl: 'https://theirs.test/' });
    await db.doc('retiredCodes/acme-docs').set({ workspaceId: 'someone-else' });

    const result = await seed();

    expect(result.skipped).toEqual(['launch-week', 'acme-docs']);
    expect(await data('links/launch-week')).toMatchObject({
      workspaceId: 'someone',
    });
    expect((await db.collection('links/launch-week/daily').get()).size).toBe(0);
    expect(await data('retiredCodes/acme-docs')).toMatchObject({
      workspaceId: 'someone-else',
    });
    expect(await data(`workspaces/${DEMO_UID}`)).toMatchObject({
      linkCount: 3,
    });
    expect(await data(`workspaces/${DEMO_TEAM_ID}`)).toMatchObject({
      linkCount: 2,
    });
  });

  it('removes an unverified account squatting the demo email', async () => {
    auth.users.set('squatter', {
      uid: 'squatter',
      email: 'demo@example.com',
      emailVerified: false,
    });

    await seed();

    expect(auth.deleted).toContain('squatter');
    expect(auth.users.get(DEMO_UID)).toMatchObject({
      email: 'demo@example.com',
    });
  });

  it('refuses an email that belongs to another, verified account, before writing anything', async () => {
    auth.users.set('real-uid', {
      uid: 'real-uid',
      email: 'demo@example.com',
      emailVerified: true,
    });

    await expect(seed()).rejects.toThrow(
      'belongs to another, verified account',
    );
    expect(auth.deleted).toEqual([]);
    expect(auth.users.has(DEMO_UID)).toBe(false);
    expect(await data(`workspaces/${DEMO_UID}`)).toBeUndefined();
  });

  it('recreates a demo user someone added a password or Google to, and ends its sessions', async () => {
    auth.users.set(DEMO_UID, {
      uid: DEMO_UID,
      email: 'demo@example.com',
      providerData: [{ providerId: 'password' }] as UserRecord['providerData'],
    });

    await seed();

    expect(auth.deleted).toEqual([DEMO_UID]);
    expect(auth.users.get(DEMO_UID)).toMatchObject({
      email: 'demo@example.com',
    });
    expect(auth.revoked).toContain(DEMO_UID);
  });

  it('keeps an admin’s ban unless told to lift it', async () => {
    auth.users.set(DEMO_UID, {
      uid: DEMO_UID,
      email: 'demo@example.com',
      disabled: true,
    });

    expect((await seed()).stillBanned).toBe(true);
    expect(auth.users.get(DEMO_UID)?.disabled).toBe(true);
    expect(await data(`users/${DEMO_UID}`)).toMatchObject({ status: 'banned' });

    expect((await seed({ unban: true })).stillBanned).toBe(false);
    expect(auth.users.get(DEMO_UID)?.disabled).toBe(false);
  });

  it('deletes teams the demo created elsewhere and leaves teams it joined', async () => {
    await db
      .doc('workspaces/spam-team')
      .set({ type: 'team', ownerUid: DEMO_UID, memberCount: 1 });
    await db
      .doc(`workspaces/spam-team/members/${DEMO_UID}`)
      .set({ uid: DEMO_UID, role: 'owner' });
    await db
      .doc('links/spam-link')
      .set({ workspaceId: 'spam-team', targetUrl: 'https://example.com/' });
    await db
      .doc('workspaces/real-team')
      .set({ type: 'team', ownerUid: 'real-owner', memberCount: 2 });
    await db
      .doc(`workspaces/real-team/members/${DEMO_UID}`)
      .set({ uid: DEMO_UID, role: 'member' });
    await db
      .doc('workspaces/real-team/members/real-owner')
      .set({ uid: 'real-owner', role: 'owner' });

    await seed();

    expect(await data('workspaces/spam-team')).toBeUndefined();
    expect(await data('links/spam-link')).toBeUndefined();
    expect(await data('retiredCodes/spam-link')).toMatchObject({
      workspaceId: 'spam-team',
    });
    expect(
      await data(`workspaces/real-team/members/${DEMO_UID}`),
    ).toBeUndefined();
    expect(await data('workspaces/real-team/members/real-owner')).toBeDefined();
    expect(await data('workspaces/real-team')).toMatchObject({
      memberCount: 1,
      ownerUid: 'real-owner',
    });
  });
});
