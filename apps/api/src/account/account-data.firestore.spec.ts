/**
 * The demo-user reset (planUserReset / executeUserReset) against the
 * Firestore emulator, with Auth and Stripe faked. Skipped unless
 * FIRESTORE_EMULATOR_HOST is set; run with `npx nx test-firestore api`.
 */
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from 'vitest';
import { deleteApp, initializeApp, type App } from 'firebase-admin/app';
import { type Firestore, getFirestore } from 'firebase-admin/firestore';
import { DEMO_UID } from '@saas-starter/shared';
import {
  clearHistory,
  executeAllUsersReset,
  executeUserReset,
  lockPersonalWorkspaceForReset,
  planAllUsersReset,
  planUserReset,
  RESET_DEMO_TEAM_ID,
  RESET_DEMO_TEAMMATE_UID,
  RESET_REFUSED_UID,
  type ResetAllAuth,
  type ResetAuth,
  type ResetStripe,
} from './account-data';
import { DEMO_TEAM_ID, DEMO_TEAMMATE_UID } from '../demo/demo-seed';

const host = process.env['FIRESTORE_EMULATOR_HOST'];
const PROJECT = 'demo-links-test';

describe.skipIf(!host)('demo-user reset (emulator)', () => {
  let app: App;
  let db: Firestore;
  let authUsers: Map<string, string>;
  let auth: {
    listUids: Mock<ResetAllAuth['listUids']>;
    findByEmail: Mock<ResetAuth['findByEmail']>;
    getUser: Mock<ResetAuth['getUser']>;
    deleteUser: Mock<ResetAuth['deleteUser']>;
  };
  let stripe: {
    describeCustomer: Mock<ResetStripe['describeCustomer']>;
    cancelSubscription: Mock<ResetStripe['cancelSubscription']>;
    expireOpenCheckouts: Mock<ResetStripe['expireOpenCheckouts']>;
    deleteCustomer: Mock<ResetStripe['deleteCustomer']>;
  };

  beforeAll(async () => {
    app = initializeApp({ projectId: PROJECT }, 'reset-user-spec');
    db = getFirestore(app);
    await db.doc('warmup/x').get();
  }, 30_000);

  afterAll(async () => {
    await deleteApp(app);
  });

  const requirePlan = <T>(plan: T | null): T => {
    if (!plan) throw new Error('expected a plan');
    return plan;
  };
  const exists = async (path: string) => (await db.doc(path).get()).exists;
  const count = async (path: string) =>
    (await db.collection(path).count().get()).data().count;

  /**
   * ann: personal Pro (Stripe customer, 2 links with clicks and daily
   * stats, a subscription mirror), a team she owns alone, and membership in
   * bob's team. bob: his own team (with ann in it) and a link.
   */
  async function seed() {
    const batch = db.batch();
    batch.set(db.doc('users/ann'), { email: 'ann@example.com' });
    batch.set(db.doc('users/bob'), { email: 'bob@example.com' });
    batch.set(db.doc('workspaces/ann'), {
      type: 'personal',
      ownerUid: 'ann',
      plan: { id: 'pro', status: 'active' },
      stripeCustomerId: 'cus_ann',
    });
    batch.set(db.doc('subscriptions/sub_ann'), { workspaceId: 'ann' });
    for (const code of ['ann-1', 'ann-2']) {
      batch.set(db.doc(`links/${code}`), { workspaceId: 'ann', clickCount: 1 });
      batch.set(db.doc(`links/${code}/daily/2026-11-30`), { count: 1 });
      batch.set(db.doc(`links/${code}/clicks/c1`), { at: new Date() });
    }
    // A team ann owns alone.
    batch.set(db.doc('workspaces/ann-team'), {
      type: 'team',
      name: 'Ann Co',
      ownerUid: 'ann',
      memberCount: 1,
      stripeCustomerId: 'cus_annteam',
    });
    batch.set(db.doc('workspaces/ann-team/members/ann'), {
      uid: 'ann',
      role: 'owner',
    });
    batch.set(db.doc('links/annteam-1'), { workspaceId: 'ann-team' });
    // bob's team, with ann as a member.
    batch.set(db.doc('workspaces/bob-team'), {
      type: 'team',
      name: 'Bob Co',
      ownerUid: 'bob',
      memberCount: 2,
    });
    batch.set(db.doc('workspaces/bob-team/members/bob'), {
      uid: 'bob',
      role: 'owner',
    });
    batch.set(db.doc('workspaces/bob-team/members/ann'), {
      uid: 'ann',
      role: 'member',
    });
    batch.set(db.doc('workspaces/bob-team/invites/i1'), {
      invitedBy: 'ann',
      status: 'pending',
    });
    batch.set(db.doc('workspaces/bob'), { type: 'personal', ownerUid: 'bob' });
    batch.set(db.doc('links/bob-1'), { workspaceId: 'bob' });
    await batch.commit();
  }

  beforeEach(async () => {
    await fetch(
      `http://${host}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`,
      { method: 'DELETE' },
    );
    authUsers = new Map([
      ['ann@example.com', 'ann'],
      ['bob@example.com', 'bob'],
    ]);
    auth = {
      listUids: vi.fn<ResetAllAuth['listUids']>(async () => [
        ...authUsers.values(),
      ]),
      findByEmail: vi.fn<ResetAuth['findByEmail']>(async (email) => {
        const uid = authUsers.get(email);
        return uid ? { uid, providers: ['password'] } : null;
      }),
      getUser: vi.fn<ResetAuth['getUser']>(async (uid) => {
        const entry = [...authUsers].find(([, id]) => id === uid);
        return entry ? { email: entry[0], providers: ['password'] } : null;
      }),
      deleteUser: vi.fn<ResetAuth['deleteUser']>(async (uid) => {
        for (const [email, id] of authUsers) {
          if (id === uid) authUsers.delete(email);
        }
      }),
    };
    stripe = {
      describeCustomer: vi.fn<ResetStripe['describeCustomer']>(async (id) =>
        id === 'cus_ann'
          ? { exists: true, liveSubscriptions: ['sub_ann'] }
          : { exists: false, liveSubscriptions: [] },
      ),
      cancelSubscription: vi.fn<ResetStripe['cancelSubscription']>(
        async () => undefined,
      ),
      expireOpenCheckouts: vi.fn<ResetStripe['expireOpenCheckouts']>(
        async () => undefined,
      ),
      deleteCustomer: vi.fn<ResetStripe['deleteCustomer']>(
        async () => undefined,
      ),
    };
    await seed();
  });

  it('plans the reset without changing anything', async () => {
    const plan = await planUserReset(db, auth, stripe, ' Ann@Example.com ');

    expect(plan).toMatchObject({
      email: 'ann@example.com',
      uid: 'ann',
      authUser: { providers: ['password'] },
      profile: true,
      joinedTeams: [{ teamId: 'bob-team', name: 'Bob Co' }],
      blockedTeams: [],
    });
    expect(plan?.workspaces).toEqual([
      {
        id: 'ann',
        kind: 'personal',
        name: 'Personal',
        exists: true,
        links: 2,
        plan: 'pro',
        customer: {
          id: 'cus_ann',
          stripe: { exists: true, liveSubscriptions: ['sub_ann'] },
        },
      },
      {
        id: 'ann-team',
        kind: 'team',
        name: 'Ann Co',
        exists: true,
        links: 1,
        plan: null,
        customer: {
          id: 'cus_annteam',
          stripe: { exists: false, liveSubscriptions: [] },
        },
      },
    ]);
    expect(await exists('links/ann-1')).toBe(true);
    expect(stripe.cancelSubscription).not.toHaveBeenCalled();
  });

  it('resets everything of the user, and nothing of anyone else', async () => {
    const plan = await planUserReset(db, auth, stripe, 'ann@example.com');
    if (!plan) throw new Error('no plan');
    await executeUserReset(db, auth, stripe, plan, () => undefined);

    // Stripe: the live customer's subscription cancelled and the customer
    // deleted; the already-deleted one left alone.
    expect(stripe.cancelSubscription).toHaveBeenCalledWith('sub_ann');
    expect(stripe.expireOpenCheckouts).toHaveBeenCalledWith('cus_ann');
    expect(stripe.deleteCustomer).toHaveBeenCalledWith('cus_ann');
    expect(stripe.deleteCustomer).not.toHaveBeenCalledWith('cus_annteam');
    // ann's data.
    for (const path of [
      'links/ann-1',
      'links/ann-2',
      'links/annteam-1',
      'workspaces/ann',
      'workspaces/ann-team',
      'workspaces/ann-team/members/ann',
      'subscriptions/sub_ann',
      'users/ann',
      'workspaces/bob-team/members/ann',
    ]) {
      expect(await exists(path), path).toBe(false);
    }
    expect(await count('links/ann-1/daily')).toBe(0);
    expect(await count('links/ann-1/clicks')).toBe(0);
    expect(auth.deleteUser).toHaveBeenCalledWith('ann');
    // bob's data untouched, except ann's membership and her invite.
    expect(await exists('users/bob')).toBe(true);
    expect(await exists('links/bob-1')).toBe(true);
    expect(await exists('workspaces/bob-team/members/bob')).toBe(true);
    expect((await db.doc('workspaces/bob-team').get()).get('memberCount')).toBe(
      1,
    );
    expect(
      (await db.doc('workspaces/bob-team/invites/i1').get()).get('status'),
    ).toBe('revoked');
    expect(auth.deleteUser).not.toHaveBeenCalledWith('bob');

    // Afterwards nothing is left: a second run finds nothing.
    expect(await planUserReset(db, auth, stripe, 'ann@example.com')).toBeNull();
  });

  it('refuses to reset someone who owns a team with other members', async () => {
    const plan = await planUserReset(db, auth, stripe, 'bob@example.com');

    expect(plan?.blockedTeams).toEqual([
      {
        teamId: 'bob-team',
        name: 'Bob Co',
        memberCount: 2,
        reason: 'has_members',
      },
    ]);
    await expect(
      executeUserReset(db, auth, stripe, requirePlan(plan), () => undefined),
    ).rejects.toThrow(/must not touch/);
    expect(await exists('workspaces/bob-team')).toBe(true);
    expect(auth.deleteUser).not.toHaveBeenCalled();
  });

  it('finds data left by a reset that stopped after the Auth user was deleted', async () => {
    authUsers.delete('ann@example.com');

    const plan = await planUserReset(db, auth, stripe, 'ann@example.com');

    expect(plan).toMatchObject({ uid: 'ann', authUser: null, profile: true });
  });

  it('can run without Stripe (customers left unchecked)', async () => {
    const plan = await planUserReset(db, auth, null, 'ann@example.com');

    expect(plan?.workspaces[0].customer).toEqual({
      id: 'cus_ann',
      stripe: null,
    });
    await executeUserReset(db, auth, null, requirePlan(plan), () => undefined);
    expect(await exists('workspaces/ann')).toBe(false);
  });

  it('is null for an unknown address, and refuses the shared demo account', async () => {
    expect(
      await planUserReset(db, auth, stripe, 'nobody@example.com'),
    ).toBeNull();

    expect(RESET_REFUSED_UID).toBe(DEMO_UID);
    // Copies of demo-seed.ts's ids (account-data.ts can't import it): pinned.
    expect(RESET_DEMO_TEAMMATE_UID).toBe(DEMO_TEAMMATE_UID);
    expect(RESET_DEMO_TEAM_ID).toBe(DEMO_TEAM_ID);
    authUsers.set('demo@example.com', DEMO_UID);
    await expect(
      planUserReset(db, auth, stripe, 'demo@example.com'),
    ).rejects.toThrow(/shared demo account/);
  });

  describe('races and inconsistent data', () => {
    it('stops before touching Stripe when someone joined the solo team after the plan', async () => {
      const plan = requirePlan(
        await planUserReset(db, auth, stripe, 'ann@example.com'),
      );
      // An invite accepted while the y/N prompt was open.
      await db.doc('workspaces/ann-team/members/carol').set({
        uid: 'carol',
        role: 'member',
      });
      await db.doc('workspaces/ann-team').update({ memberCount: 2 });

      await expect(
        executeUserReset(db, auth, stripe, plan, () => undefined),
      ).rejects.toThrow(/other members/);
      expect(stripe.cancelSubscription).not.toHaveBeenCalled();
      expect(stripe.deleteCustomer).not.toHaveBeenCalled();
      expect(await exists('workspaces/ann-team')).toBe(true);
      expect(await exists('users/ann')).toBe(true);
      const [entry] = (
        await db.collection('auditLog').where('targetUid', '==', 'ann').get()
      ).docs;
      expect(entry.data()).toMatchObject({
        action: 'account.delete',
        status: 'failed',
        completed: [],
        meta: { via: 'reset-demo-user' },
      });
    });

    it('reads Stripe again when acting: a customer made after the plan is cleaned up too', async () => {
      await db.doc('workspaces/ann-team').update({ stripeCustomerId: null });
      const plan = requirePlan(
        await planUserReset(db, auth, stripe, 'ann@example.com'),
      );
      await db
        .doc('workspaces/ann-team')
        .update({ stripeCustomerId: 'cus_ann' });

      await executeUserReset(db, auth, stripe, plan, () => undefined);

      expect(stripe.describeCustomer).toHaveBeenCalledWith('cus_ann');
      expect(stripe.deleteCustomer).toHaveBeenCalledWith('cus_ann');
    });

    it('deletes a profile a signed-in tab recreated meanwhile', async () => {
      auth.deleteUser.mockImplementationOnce(async () => {
        // /me from a still-open tab, just before the Auth user goes.
        await db.doc('users/ann').set({ email: 'ann@example.com' });
      });
      const plan = requirePlan(
        await planUserReset(db, auth, stripe, 'ann@example.com'),
      );

      await executeUserReset(db, auth, stripe, plan, () => undefined);

      expect(await exists('users/ann')).toBe(false);
      const [entry] = (
        await db.collection('auditLog').where('targetUid', '==', 'ann').get()
      ).docs;
      expect(entry.get('status')).toBe('applied');
      expect(entry.get('completed')).toContain('authUserDeleted');
    });

    it('refuses a stale profile email whose account now signs in with another address', async () => {
      // Auth knows ann by a new address; users/ann still has the old one.
      authUsers.delete('ann@example.com');
      authUsers.set('ann.new@example.com', 'ann');

      await expect(
        planUserReset(db, auth, stripe, 'ann@example.com'),
      ).rejects.toThrow(/fix by hand/);
    });

    it('blocks a team whose owner and member list disagree', async () => {
      await db.doc('workspaces/ann-team').update({ ownerUid: 'bob' });

      const plan = requirePlan(
        await planUserReset(db, auth, stripe, 'ann@example.com'),
      );

      expect(plan.blockedTeams).toEqual([
        {
          teamId: 'ann-team',
          name: 'Ann Co',
          memberCount: 1,
          reason: 'owner_mismatch',
        },
      ]);
      expect(plan.workspaces.map((w) => w.id)).toEqual(['ann']);
    });

    it('locks a personal workspace that has no doc yet (no checkout can start)', async () => {
      await db.doc('workspaces/ann').delete();
      const now = new Date('2026-11-30T12:00:00Z');

      await lockPersonalWorkspaceForReset(db, 'ann', now);
      const locked = await db.doc('workspaces/ann').get();
      expect(locked.get('deletingAt').toDate()).toEqual(now);
      expect(locked.get('ownerUid')).toBe('ann');

      // Existing docs keep their fields and get the lock.
      await lockPersonalWorkspaceForReset(db, 'bob', now);
      expect((await db.doc('workspaces/bob').get()).data()).toMatchObject({
        type: 'personal',
        ownerUid: 'bob',
      });
    });

    it('stops when the user joined or created a team after the plan', async () => {
      const plan = requirePlan(
        await planUserReset(db, auth, stripe, 'ann@example.com'),
      );
      await db.doc('workspaces/new-team').set({
        type: 'team',
        name: 'New',
        ownerUid: 'ann',
        memberCount: 1,
      });
      await db.doc('workspaces/new-team/members/ann').set({
        uid: 'ann',
        role: 'owner',
      });

      await expect(
        executeUserReset(db, auth, stripe, plan, () => undefined),
      ).rejects.toThrow(/teams changed/);
      expect(stripe.deleteCustomer).not.toHaveBeenCalled();
      expect(await exists('workspaces/ann')).toBe(true);
    });
  });

  describe('--all-users', () => {
    beforeEach(async () => {
      // The demo's own accounts, which must survive.
      authUsers.set('demo@example.com', 'demo-user');
      authUsers.set('teammate@example.com', 'demo-teammate');
      await db.doc('users/demo-user').set({ email: 'demo@example.com' });
      await db.doc('workspaces/demo-user').set({ type: 'personal' });
      await db.doc('links/demo-1').set({ workspaceId: 'demo-user' });
      await db.doc('stripeEvents/evt_1').set({ type: 'x' });
      await db.doc('auditLog/a1').set({ action: 'user.ban' });
      await db.doc('emailQuota/2026-11-30').set({ total: 1 });
    });

    it('plans everyone but the demo, resolving a team shared between them', async () => {
      const all = await planAllUsersReset(db, auth, stripe);

      expect(all.plans.map((p) => p.email)).toEqual([
        'ann@example.com',
        'bob@example.com',
      ]);
      // bob's team has ann in it, and ann is being reset too.
      expect(all.teams).toEqual([
        {
          teamId: 'bob-team',
          name: 'Bob Co',
          ownerEmail: 'bob@example.com',
          reason: 'has_members',
          resolvable: true,
          memberUids: ['ann'],
          workspace: expect.objectContaining({ id: 'bob-team', kind: 'team' }),
        },
      ]);
    });

    it('describes a shared team like any other workspace (links, plan, Stripe)', async () => {
      await db.doc('workspaces/bob-team').update({
        stripeCustomerId: 'cus_ann',
        plan: { id: 'team', status: 'active' },
      });
      await db.doc('links/bobteam-1').set({ workspaceId: 'bob-team' });

      const all = await planAllUsersReset(db, auth, stripe);

      expect(all.teams[0].workspace).toEqual({
        id: 'bob-team',
        kind: 'team',
        name: 'Bob Co',
        exists: true,
        links: 1,
        plan: 'team',
        customer: {
          id: 'cus_ann',
          stripe: { exists: true, liveSubscriptions: ['sub_ann'] },
        },
      });
    });

    it('resets two accounts that are members of each other’s teams', async () => {
      // ann owns ann-team with bob in it; bob owns bob-team with ann in it.
      await db.doc('workspaces/ann-team/members/bob').set({
        uid: 'bob',
        role: 'member',
      });
      await db.doc('workspaces/ann-team').update({ memberCount: 2 });

      const all = await planAllUsersReset(db, auth, stripe);
      expect(all.teams.every((t) => t.resolvable)).toBe(true);
      await executeAllUsersReset(db, auth, stripe, all, () => undefined);

      for (const path of [
        'workspaces/ann-team',
        'workspaces/bob-team',
        'users/ann',
        'users/bob',
      ]) {
        expect(await exists(path), path).toBe(false);
      }
    });

    it('refuses a team with a member who is not being reset', async () => {
      await db.doc('workspaces/bob-team/members/demo-teammate').set({
        uid: 'demo-teammate',
        role: 'member',
      });

      const all = await planAllUsersReset(db, auth, stripe);

      expect(all.teams[0].resolvable).toBe(false);
      await expect(
        executeAllUsersReset(db, auth, stripe, all, () => undefined),
      ).rejects.toThrow(/not being reset/);
      expect(auth.deleteUser).not.toHaveBeenCalled();
    });

    it('resets everyone (members before owners), frees their codes and clears the history', async () => {
      const all = await planAllUsersReset(db, auth, stripe);
      await executeAllUsersReset(db, auth, stripe, all, () => undefined, {
        releaseCodes: true,
      });
      const cleared = await clearHistory(db);

      expect(auth.deleteUser).toHaveBeenCalledWith('ann');
      expect(auth.deleteUser).toHaveBeenCalledWith('bob');
      for (const path of [
        'users/ann',
        'users/bob',
        'workspaces/ann',
        'workspaces/bob',
        'workspaces/ann-team',
        'workspaces/bob-team',
        'links/ann-1',
        'links/bob-1',
        'links/annteam-1',
        'subscriptions/sub_ann',
        // Freed: the codes can be used again.
        'retiredCodes/ann-1',
        'retiredCodes/bob-1',
      ]) {
        expect(await exists(path), path).toBe(false);
      }
      // The demo is untouched.
      expect(await exists('users/demo-user')).toBe(true);
      expect(await exists('workspaces/demo-user')).toBe(true);
      expect(await exists('links/demo-1')).toBe(true);
      expect(auth.deleteUser).not.toHaveBeenCalledWith('demo-user');
      expect(auth.deleteUser).not.toHaveBeenCalledWith('demo-teammate');
      // History, including this reset's own audit entries.
      expect(cleared['stripeEvents']).toBe(1);
      expect(await count('stripeEvents')).toBe(0);
      expect(await count('auditLog')).toBe(0);
      expect(await count('emailQuota')).toBe(0);
    });

    it('keeps codes retired without releaseCodes (the single-user default)', async () => {
      const all = await planAllUsersReset(db, auth, stripe);
      await executeAllUsersReset(db, auth, stripe, all, () => undefined);

      expect(await exists('retiredCodes/ann-1')).toBe(true);
    });

    it('finds profiles by account id: no Auth user, an outdated or no email', async () => {
      // A profile the seed left behind for a deleted squatter on the
      // demo address, and one with no email at all: both reset, neither
      // mistaken for the demo account.
      await db.doc('users/squatter').set({ email: 'demo@example.com' });
      await db.doc('workspaces/squatter').set({ type: 'personal' });
      await db.doc('users/no-email').set({ email: null });

      const all = await planAllUsersReset(db, auth, stripe);

      expect(all.plans.map((p) => p.uid).sort()).toEqual([
        'ann',
        'bob',
        'no-email',
        'squatter',
      ]);
      expect(all.plans.find((p) => p.uid === 'no-email')?.email).toBe(
        '(no email, no-email)',
      );
      await executeAllUsersReset(db, auth, stripe, all, () => undefined);
      expect(await exists('users/squatter')).toBe(false);
      expect(await exists('workspaces/squatter')).toBe(false);
      expect(await exists('users/no-email')).toBe(false);
      expect(await exists('users/demo-user')).toBe(true);
    });

    it('does not count on a team whose member count is off', async () => {
      // 3 recorded, 2 member docs (both being reset): after ann leaves,
      // the owner would still be blocked, so say so up front.
      await db.doc('workspaces/bob-team').update({ memberCount: 3 });

      const all = await planAllUsersReset(db, auth, stripe);

      expect(all.teams).toEqual([
        expect.objectContaining({ teamId: 'bob-team', resolvable: false }),
      ]);
      await expect(
        executeAllUsersReset(db, auth, stripe, all, () => undefined),
      ).rejects.toThrow(/not being reset/);
      expect(auth.deleteUser).not.toHaveBeenCalled();
    });

    it('never edits the demo team, and keeps its retired codes', async () => {
      await db.doc('workspaces/demo-team').set({
        type: 'team',
        ownerUid: 'demo-user',
        memberCount: 2,
      });
      await db.doc('workspaces/demo-team/members/demo-user').set({
        uid: 'demo-user',
        role: 'owner',
      });
      await db.doc('workspaces/demo-team/members/ann').set({
        uid: 'ann',
        role: 'member',
      });
      await db.doc('retiredCodes/visitor-1').set({ workspaceId: 'demo-user' });

      const all = await planAllUsersReset(db, auth, stripe);

      expect(all.teams).toContainEqual(
        expect.objectContaining({
          teamId: 'demo-team',
          reason: 'demo_team',
          resolvable: false,
        }),
      );
      await db.doc('workspaces/demo-team/members/ann').delete();
      await db.doc('workspaces/demo-team').update({ memberCount: 1 });
      await executeAllUsersReset(
        db,
        auth,
        stripe,
        await planAllUsersReset(db, auth, stripe),
        () => undefined,
        { releaseCodes: true },
      );
      await clearHistory(db);
      expect(await exists('workspaces/demo-team')).toBe(true);
      expect(await exists('workspaces/demo-team/members/demo-user')).toBe(true);
      expect(await exists('retiredCodes/visitor-1')).toBe(true);
    });

    it('frees codes the workspace retired earlier through the api', async () => {
      await db.doc('retiredCodes/ann-old').set({ workspaceId: 'ann' });

      await executeAllUsersReset(
        db,
        auth,
        stripe,
        await planAllUsersReset(db, auth, stripe),
        () => undefined,
        { releaseCodes: true },
      );

      expect(await exists('retiredCodes/ann-old')).toBe(false);
    });
  });
});
