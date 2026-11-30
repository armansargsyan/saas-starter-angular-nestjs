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
  executeUserReset,
  lockPersonalWorkspaceForReset,
  planUserReset,
  RESET_REFUSED_UID,
  type ResetAuth,
  type ResetStripe,
} from './account-data';

const host = process.env['FIRESTORE_EMULATOR_HOST'];
const PROJECT = 'demo-links-test';

describe.skipIf(!host)('demo-user reset (emulator)', () => {
  let app: App;
  let db: Firestore;
  let authUsers: Map<string, string>;
  let auth: {
    findByEmail: Mock<ResetAuth['findByEmail']>;
    exists: Mock<ResetAuth['exists']>;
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
      findByEmail: vi.fn<ResetAuth['findByEmail']>(async (email) => {
        const uid = authUsers.get(email);
        return uid ? { uid, providers: ['password'] } : null;
      }),
      exists: vi.fn<ResetAuth['exists']>(async (uid) =>
        [...authUsers.values()].includes(uid),
      ),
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
});
