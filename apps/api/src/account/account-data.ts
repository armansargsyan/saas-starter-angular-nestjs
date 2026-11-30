/**
 * Deleting an account's Firestore data: used by the api (account deletion,
 * through FirestoreAccountRepository) and by `scripts/reset-demo-user.mts`.
 * Runs on Node's type stripping there, so: erasable syntax only, and no
 * imports besides firebase-admin (no path aliases, no Nest).
 *
 * Every step is idempotent: a deletion that stops halfway can be retried.
 */
import {
  type DocumentReference,
  FieldValue,
  type Firestore,
  Timestamp,
} from 'firebase-admin/firestore';

/** A team `uid` is in. `role` is as stored (the api narrows it). */
export interface MembershipRecord {
  teamId: string;
  role: unknown;
  /** The team doc's owner (unknown when the doc is gone). */
  ownerUid: unknown;
  /** False when the team doc is gone (e.g. a deletion that stopped halfway). */
  teamExists: boolean;
  teamName: string;
  memberCount: number;
}

/** The team has (or gained) other members: it can't go with the account. */
export class TeamHasMembersError extends Error {
  readonly teamId: string;
  constructor(teamId: string) {
    super(`Team ${teamId} has other members`);
    this.teamId = teamId;
  }
}

/** The member doc says "owner", but the team doc names someone else. */
export class TeamNotOwnedError extends Error {
  readonly teamId: string;
  constructor(teamId: string, uid: string) {
    super(`Team ${teamId} is not owned by ${uid}, despite its member doc`);
    this.teamId = teamId;
  }
}

const PAGE = 200;

const workspace = (db: Firestore, id: string) =>
  db.collection('workspaces').doc(id);

/** Every team membership of `uid`, including teams whose doc is gone. */
export async function listMemberships(
  db: Firestore,
  uid: string,
): Promise<MembershipRecord[]> {
  // Collection-group query on members.uid (index in firestore.indexes.json).
  const snap = await db
    .collectionGroup('members')
    .where('uid', '==', uid)
    .get();
  const pairs = snap.docs.flatMap((doc) => {
    const teamRef = doc.ref.parent.parent;
    return teamRef ? [{ teamRef, role: doc.get('role') as unknown }] : [];
  });
  if (pairs.length === 0) return [];
  const teams = await db.getAll(...pairs.map((pair) => pair.teamRef));
  return teams.map((team, i) => ({
    teamId: team.id,
    role: pairs[i].role,
    ownerUid: team.get('ownerUid'),
    teamExists: team.exists,
    teamName: typeof team.get('name') === 'string' ? team.get('name') : 'Team',
    memberCount: memberCountOf(team.get('memberCount')),
  }));
}

/** The workspace's Stripe customer, if it ever started a checkout. */
export async function stripeCustomerId(
  db: Firestore,
  workspaceId: string,
): Promise<string | null> {
  const value = (await workspace(db, workspaceId).get()).get(
    'stripeCustomerId',
  );
  return typeof value === 'string' && value ? value : null;
}

/** How many links a workspace has (for a preview of a deletion). */
export async function countLinks(
  db: Firestore,
  workspaceId: string,
): Promise<number> {
  const snap = await db
    .collection('links')
    .where('workspaceId', '==', workspaceId)
    .count()
    .get();
  return snap.data().count;
}

/**
 * Re-checks, in a transaction, that the owner is the team's only member and
 * locks it (`deletingAt`): nobody can join it, be invited to it or start a
 * checkout for it from now on. Re-locking is fine; a team that's already
 * gone is skipped.
 * @throws TeamHasMembersError
 * @throws TeamNotOwnedError
 */
export async function lockOwnedTeam(
  db: Firestore,
  teamId: string,
  ownerUid: string,
  now: Date,
): Promise<void> {
  const ref = workspace(db, teamId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return;
    assertSoleOwner(
      teamId,
      ownerUid,
      snap.get('ownerUid'),
      snap.get('memberCount'),
    );
    tx.update(ref, { deletingAt: Timestamp.fromDate(now) });
  });
}

/**
 * Locks the personal workspace (`deletingAt`) for a reset, in a transaction,
 * creating a minimal doc when there's none yet: a checkout started now sees
 * the lock and is refused, even before the user's first checkout (as
 * AccountRepository.lockPersonalWorkspace does). The reset deletes the doc
 * afterwards.
 */
export async function lockPersonalWorkspaceForReset(
  db: Firestore,
  uid: string,
  now: Date,
): Promise<void> {
  const ref = workspace(db, uid);
  const deletingAt = Timestamp.fromDate(now);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (snap.exists) {
      tx.update(ref, { deletingAt });
    } else {
      tx.create(ref, {
        type: 'personal',
        name: 'Personal',
        ownerUid: uid,
        plan: null,
        stripeCustomerId: null,
        memberCount: 1,
        deletingAt,
      });
    }
  });
}

/**
 * Deletes the team doc only, in a transaction that checks the owner is its
 * only member; from then on invites to it are invalid. Its data goes with
 * `deleteWorkspaceData`. A no-op when the doc is already gone.
 * @throws TeamHasMembersError
 * @throws TeamNotOwnedError
 */
export async function deleteOwnedTeamDoc(
  db: Firestore,
  teamId: string,
  ownerUid: string,
): Promise<void> {
  const ref = workspace(db, teamId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return;
    assertSoleOwner(
      teamId,
      ownerUid,
      snap.get('ownerUid'),
      snap.get('memberCount'),
    );
    tx.delete(ref);
  });
}

/**
 * Deletes the workspace's links with their analytics (retiring the codes,
 * so shared links can't be taken over), the workspace doc with its
 * subcollections, then its subscription mirrors.
 */
export async function deleteWorkspaceData(
  db: Firestore,
  workspaceId: string,
): Promise<void> {
  const links = db
    .collection('links')
    .where('workspaceId', '==', workspaceId)
    .limit(PAGE);
  for (;;) {
    const page = await links.get();
    if (page.empty) break;
    const refs = page.docs.map((doc) => doc.ref);
    // Retire first: whatever fails next, the codes can't be reissued.
    // No workspace id on these: nothing ties them to the deleted account.
    const retire = db.batch();
    for (const ref of refs) {
      retire.set(db.collection('retiredCodes').doc(ref.id), {
        retiredAt: FieldValue.serverTimestamp(),
      });
    }
    await retire.commit();
    // Analytics while the link still exists (a failure here leaves the
    // link, so a retry finds it again), then the link: from then on a
    // click can't write (recordClick updates the link doc in the same
    // batch), and a last sweep removes what a click wrote meanwhile.
    await deleteAnalytics(db, refs);
    const remove = db.batch();
    for (const ref of refs) remove.delete(ref);
    await remove.commit();
    await deleteAnalytics(db, refs);
  }

  // The doc and its subcollections (members, invites), before the
  // mirrors: once it's gone, webhooks from our own cancellations find no
  // workspace and write no mirror (BillingRepository.endSubscription).
  await db.recursiveDelete(workspace(db, workspaceId));

  // Mirrors feed admin revenue stats; a deleted workspace's would linger.
  const mirrors = await db
    .collection('subscriptions')
    .where('workspaceId', '==', workspaceId)
    .get();
  if (!mirrors.empty) {
    const writer = db.bulkWriter();
    for (const doc of mirrors.docs) void writer.delete(doc.ref);
    await writer.close();
  }
}

async function deleteAnalytics(
  db: Firestore,
  links: DocumentReference[],
): Promise<void> {
  const writer = db.bulkWriter();
  await Promise.all(
    links.flatMap((ref) => [
      db.recursiveDelete(ref.collection('daily'), writer),
      db.recursiveDelete(ref.collection('clicks'), writer),
    ]),
  );
  await writer.close();
}

/**
 * Removes the membership (decrementing `memberCount`) and revokes the
 * pending invites `uid` sent for that team; no-op if not a member.
 */
export async function leaveTeam(
  db: Firestore,
  teamId: string,
  uid: string,
): Promise<void> {
  const team = workspace(db, teamId);
  const member = team.collection('members').doc(uid);
  const sentInvites = team.collection('invites').where('invitedBy', '==', uid);
  await db.runTransaction(async (tx) => {
    const [memberSnap, teamSnap, invites] = await Promise.all([
      tx.get(member),
      tx.get(team),
      tx.get(sentInvites),
    ]);
    // Links they sent stop working with them.
    for (const invite of invites.docs) {
      if (invite.get('status') === 'pending') {
        tx.update(invite.ref, { status: 'revoked' });
      }
    }
    if (!memberSnap.exists) return;
    tx.delete(member);
    if (teamSnap.exists) {
      tx.update(team, { memberCount: FieldValue.increment(-1) });
    }
  });
}

/** Deletes `users/{uid}`. */
export async function deleteProfile(db: Firestore, uid: string): Promise<void> {
  await db.collection('users').doc(uid).delete();
}

export function assertSoleOwner(
  teamId: string,
  uid: string,
  ownerUid: unknown,
  memberCount: unknown,
): void {
  if (ownerUid !== uid) throw new TeamNotOwnedError(teamId, uid);
  if (memberCountOf(memberCount) > 1) throw new TeamHasMembersError(teamId);
}

export function memberCountOf(value: unknown): number {
  return typeof value === 'number' ? value : 1;
}

// ── Resetting one user (scripts/reset-demo-user.mts) ─────────────────────

/** The shared demo account (libs/shared DEMO_UID): never reset this way. */
export const RESET_REFUSED_UID = 'demo-user';

/** Firebase Auth, as the reset needs it. */
export interface ResetAuth {
  /** Null when no account has that email. */
  findByEmail(
    email: string,
  ): Promise<{ uid: string; providers: string[] } | null>;
  /** Whether an Auth user with this uid exists (whatever its email). */
  exists(uid: string): Promise<boolean>;
  /** Succeeds when the user is already gone. */
  deleteUser(uid: string): Promise<void>;
}

/** Stripe (test mode), as the reset needs it. */
export interface ResetStripe {
  /** `exists: false` for a deleted or unknown customer. */
  describeCustomer(
    customerId: string,
  ): Promise<{ exists: boolean; liveSubscriptions: string[] }>;
  /** Cancels at once (no proration, no end-of-period); gone is fine. */
  cancelSubscription(subscriptionId: string): Promise<void>;
  /** So an unpaid checkout can't start a subscription afterwards. */
  expireOpenCheckouts(customerId: string): Promise<void>;
  /** Succeeds when the customer is already gone. */
  deleteCustomer(customerId: string): Promise<void>;
}

export interface ResetWorkspace {
  id: string;
  kind: 'personal' | 'team';
  name: string;
  exists: boolean;
  links: number;
  plan: string | null;
  /**
   * As seen when planning (the reset reads it again before acting). Null
   * without a Stripe customer; `stripe: null` when Stripe wasn't asked.
   */
  customer: {
    id: string;
    stripe: { exists: boolean; liveSubscriptions: string[] } | null;
  } | null;
}

export interface UserResetPlan {
  email: string;
  uid: string;
  authUser: { providers: string[] } | null;
  profile: boolean;
  /** The personal workspace and every team the user owns alone. */
  workspaces: ResetWorkspace[];
  /** Teams they're only a member of: they leave them. */
  joinedTeams: { teamId: string; name: string }[];
  /** Teams the reset won't touch, so it refuses to run at all. */
  blockedTeams: {
    teamId: string;
    name: string;
    memberCount: number;
    reason: 'has_members' | 'owner_mismatch';
  }[];
}

/**
 * Everything a reset of `email` would delete, without deleting anything.
 * Null when nothing in Auth or Firestore belongs to that address.
 * With `stripe` null, Stripe isn't asked (customer state unknown).
 */
export async function planUserReset(
  db: Firestore,
  auth: ResetAuth,
  stripe: ResetStripe | null,
  rawEmail: string,
): Promise<UserResetPlan | null> {
  const email = rawEmail.trim().toLowerCase();
  const authUser = await auth.findByEmail(email);
  let uid = authUser?.uid ?? null;
  if (!uid) {
    // The Auth user may be gone already (a reset that stopped halfway).
    const profiles = await db
      .collection('users')
      .where('email', '==', email)
      .limit(2)
      .get();
    if (profiles.size > 1) {
      throw new Error(`Several profiles have the email ${email}: fix by hand`);
    }
    uid = profiles.docs[0]?.id ?? null;
    // `users.email` is only a copy: an account that changed its address
    // still matches here, but Auth says the address isn't theirs any more.
    if (uid && (await auth.exists(uid))) {
      throw new Error(
        `users/${uid} still says ${email}, but that account now signs in with another address: fix by hand`,
      );
    }
  }
  if (!uid) return null;
  if (uid === RESET_REFUSED_UID) {
    throw new Error('That is the shared demo account: use `nx seed-demo api`');
  }

  const memberships = await listMemberships(db, uid);
  const describe = async (
    id: string,
    kind: 'personal' | 'team',
    fallbackName: string,
  ): Promise<ResetWorkspace> => {
    const snap = await workspace(db, id).get();
    const customerId = await stripeCustomerId(db, id);
    const plan = snap.get('plan.id');
    return {
      id,
      kind,
      name:
        typeof snap.get('name') === 'string' ? snap.get('name') : fallbackName,
      exists: snap.exists,
      links: await countLinks(db, id),
      plan: typeof plan === 'string' ? plan : null,
      customer: customerId
        ? {
            id: customerId,
            stripe: stripe ? await stripe.describeCustomer(customerId) : null,
          }
        : null,
    };
  };

  const ownedAlone: MembershipRecord[] = [];
  const joined: MembershipRecord[] = [];
  const blocked: UserResetPlan['blockedTeams'] = [];
  for (const m of memberships) {
    const ownerSaysUs = m.ownerUid === uid;
    const memberDocSaysOwner = m.role === 'owner';
    const block = (reason: 'has_members' | 'owner_mismatch') =>
      blocked.push({
        teamId: m.teamId,
        name: m.teamName,
        memberCount: m.memberCount,
        reason,
      });
    if (!m.teamExists) {
      // Left over from an interrupted deletion: only the membership remains.
      (memberDocSaysOwner ? ownedAlone : joined).push(m);
    } else if (memberDocSaysOwner !== ownerSaysUs) {
      // Inconsistent data: don't guess whose team it is.
      block('owner_mismatch');
    } else if (!ownerSaysUs) {
      joined.push(m);
    } else if (m.memberCount > 1) {
      block('has_members');
    } else {
      ownedAlone.push(m);
    }
  }

  return {
    email,
    uid,
    authUser: authUser ? { providers: authUser.providers } : null,
    profile: (await db.collection('users').doc(uid).get()).exists,
    workspaces: [
      await describe(uid, 'personal', 'Personal'),
      ...(await Promise.all(
        ownedAlone.map((m) => describe(m.teamId, 'team', m.teamName)),
      )),
    ],
    joinedTeams: joined.map((m) => ({ teamId: m.teamId, name: m.teamName })),
    blockedTeams: blocked,
  };
}

/**
 * Carries out a plan from `planUserReset`, in the api's order: lock the
 * workspaces (so nobody joins a team or starts a checkout meanwhile, and
 * team ownership is checked once more), Stripe (read again now, so a
 * customer made since the plan isn't missed), team docs, workspace data,
 * memberships, the profile, and the Auth user last. Logged to `auditLog`
 * like an account deletion. Idempotent: rerun after a failure.
 */
export async function executeUserReset(
  db: Firestore,
  auth: ResetAuth,
  stripe: ResetStripe | null,
  plan: UserResetPlan,
  log: (message: string) => void,
  now: Date = new Date(),
): Promise<void> {
  if (plan.blockedTeams.length) {
    throw new Error('The user has teams the reset must not touch');
  }
  const teams = plan.workspaces.filter((w) => w.kind === 'team');
  // Teams joined or created while the prompt was open aren't in the plan:
  // stop rather than leave them behind (or act on an outdated picture).
  const planned = new Set([
    ...teams.map((t) => t.id),
    ...plan.joinedTeams.map((t) => t.teamId),
  ]);
  const current = (await listMemberships(db, plan.uid)).map((m) => m.teamId);
  if (
    current.length !== planned.size ||
    current.some((id) => !planned.has(id))
  ) {
    throw new Error(
      'The user’s teams changed since the plan: run the reset again',
    );
  }
  const audit = await db.collection('auditLog').add({
    actorUid: 'cli',
    action: 'account.delete',
    targetUid: plan.uid,
    meta: { via: 'reset-demo-user', ownedTeams: teams.length },
    status: 'pending',
    at: FieldValue.serverTimestamp(),
  });
  const completed: string[] = [];
  const step = async (name: string, run: () => Promise<void>) => {
    await run();
    completed.push(name);
  };
  try {
    await step('locked', async () => {
      for (const team of teams) {
        await lockOwnedTeam(db, team.id, plan.uid, now);
      }
      await lockPersonalWorkspaceForReset(db, plan.uid, now);
    });
    await step('billingCancelled', async () => {
      for (const ws of plan.workspaces) {
        const customerId = await stripeCustomerId(db, ws.id);
        if (!customerId) continue;
        if (!stripe) {
          log(`Stripe: left customer ${customerId} alone (Stripe not used)`);
          continue;
        }
        const customer = await stripe.describeCustomer(customerId);
        if (!customer.exists) continue;
        for (const sub of customer.liveSubscriptions) {
          await stripe.cancelSubscription(sub);
          log(`Stripe: cancelled subscription ${sub}`);
        }
        await stripe.expireOpenCheckouts(customerId);
        await stripe.deleteCustomer(customerId);
        log(`Stripe: deleted customer ${customerId}`);
      }
    });
    await step('teamsDeleted', async () => {
      for (const team of teams) {
        await deleteOwnedTeamDoc(db, team.id, plan.uid);
        await deleteWorkspaceData(db, team.id);
        log(`Deleted team "${team.name}" and its links`);
      }
    });
    await step('personalDataDeleted', async () => {
      await deleteWorkspaceData(db, plan.uid);
      log('Deleted the personal workspace and its links');
    });
    await step('teamsLeft', async () => {
      for (const team of plan.joinedTeams) {
        await leaveTeam(db, team.teamId, plan.uid);
        log(`Left team "${team.name}"`);
      }
    });
    await step('profileDeleted', async () => {
      await deleteProfile(db, plan.uid);
      log('Deleted the profile (users doc)');
    });
    await step('authUserDeleted', async () => {
      await auth.deleteUser(plan.uid);
      log('Deleted the Firebase Auth user');
    });
  } catch (err) {
    await audit
      .update({
        status: 'failed',
        error: (err as Error).message,
        completed,
        finishedAt: FieldValue.serverTimestamp(),
      })
      .catch(() => undefined);
    throw err;
  }
  // A signed-in tab's /me request can recreate the profile from the Auth
  // user until that is gone: delete it once more (as the api does).
  await deleteProfile(db, plan.uid).catch((err: unknown) =>
    log(
      `Warning: the final profile cleanup failed (${(err as Error).message}): run the reset again`,
    ),
  );
  await audit.update({
    status: 'applied',
    completed,
    finishedAt: FieldValue.serverTimestamp(),
  });
}
