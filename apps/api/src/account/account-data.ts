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
 * AccountRepository.lockPersonalWorkspace does). The doc only carries the
 * fields a checkout and a reset read, not all of newPersonalWorkspace's
 * (this file imports nothing but firebase-admin): the reset deletes it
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
/**
 * The demo's accounts (demo-seed.ts: the demo user and its teammate): an
 * --all-users reset leaves them to `nx seed-demo api`.
 */
export const RESET_DEMO_TEAMMATE_UID = 'demo-teammate';
export const DEMO_ACCOUNT_UIDS: readonly string[] = [
  RESET_REFUSED_UID,
  RESET_DEMO_TEAMMATE_UID,
];

/** Firebase Auth, as the reset needs it. */
export interface ResetAuth {
  /** Null when no account has that email. */
  findByEmail(
    email: string,
  ): Promise<{ uid: string; providers: string[] } | null>;
  /** The Auth user with this uid (whatever its email); null when none. */
  getUser(
    uid: string,
  ): Promise<{ email: string | null; providers: string[] } | null>;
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
    reason: 'has_members' | 'owner_mismatch' | 'demo_team';
  }[];
}

/** The demo's team (demo-seed.ts DEMO_TEAM_ID): a reset never edits it. */
export const RESET_DEMO_TEAM_ID = 'demo-team';

/** A workspace as a reset preview shows it (links, plan, Stripe). */
async function describeWorkspace(
  db: Firestore,
  stripe: ResetStripe | null,
  id: string,
  kind: 'personal' | 'team',
  fallbackName: string,
): Promise<ResetWorkspace> {
  const snap = await workspace(db, id).get();
  const rawCustomerId = snap.get('stripeCustomerId');
  const customerId =
    typeof rawCustomerId === 'string' && rawCustomerId ? rawCustomerId : null;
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
    if (uid && (await auth.getUser(uid))) {
      throw new Error(
        `users/${uid} still says ${email}, but that account now signs in with another address: fix by hand`,
      );
    }
  }
  if (!uid) return null;
  return planUserResetByUid(db, auth, stripe, uid, email);
}

/**
 * Like `planUserReset`, for one account id: what --all-users plans with,
 * so profiles with an outdated, missing or reused email are found too.
 * Null when nothing (Auth user, profile, workspace, membership) is left.
 */
export async function planUserResetByUid(
  db: Firestore,
  auth: ResetAuth,
  stripe: ResetStripe | null,
  uid: string,
  emailHint: string | null = null,
): Promise<UserResetPlan | null> {
  // A personal workspace's id is its uid: never one of the demo's either.
  if (DEMO_ACCOUNT_UIDS.includes(uid) || uid === RESET_DEMO_TEAM_ID) {
    throw new Error('That is the shared demo account: use `nx seed-demo api`');
  }
  const authUser = await auth.getUser(uid);
  const profile = await db.collection('users').doc(uid).get();
  const memberships = await listMemberships(db, uid);
  if (
    !authUser &&
    !profile.exists &&
    !memberships.length &&
    !(await workspace(db, uid).get()).exists
  ) {
    return null;
  }
  const profileEmail = profile.get('email');
  const email =
    authUser?.email ??
    emailHint ??
    (typeof profileEmail === 'string' ? profileEmail : `(no email, ${uid})`);

  const describe = (
    id: string,
    kind: 'personal' | 'team',
    fallbackName: string,
  ) => describeWorkspace(db, stripe, id, kind, fallbackName);

  const ownedAlone: MembershipRecord[] = [];
  const joined: MembershipRecord[] = [];
  const blocked: UserResetPlan['blockedTeams'] = [];
  for (const m of memberships) {
    const ownerSaysUs = m.ownerUid === uid;
    const memberDocSaysOwner = m.role === 'owner';
    const block = (reason: 'has_members' | 'owner_mismatch' | 'demo_team') =>
      blocked.push({
        teamId: m.teamId,
        name: m.teamName,
        memberCount: m.memberCount,
        reason,
      });
    if (m.teamId === RESET_DEMO_TEAM_ID) {
      // Only the demo's accounts belong there: leave it to the seed.
      block('demo_team');
    } else if (!m.teamExists) {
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
    profile: profile.exists,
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
  options: {
    /**
     * Also free the user's link codes (normally they stay retired, so old
     * short URLs can't be taken over). For wiping test data only.
     */
    releaseCodes?: boolean;
  } = {},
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
        await withReleasedCodes(db, team.id, options.releaseCodes, () =>
          deleteWorkspaceData(db, team.id),
        );
        log(`Deleted team "${team.name}" and its links`);
      }
    });
    await step('personalDataDeleted', async () => {
      await withReleasedCodes(db, plan.uid, options.releaseCodes, () =>
        deleteWorkspaceData(db, plan.uid),
      );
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

/**
 * Runs `remove` (deleting a workspace's links), then frees the codes it
 * retired when `release` is set: the codes of links that are gone now, even
 * if `remove` failed partway, plus codes the workspace retired earlier (links
 * deleted through the api carry its `workspaceId`). Only for wiping test
 * data: normally codes stay retired so shared URLs can't be taken over.
 */
async function withReleasedCodes(
  db: Firestore,
  workspaceId: string,
  release: boolean | undefined,
  remove: () => Promise<void>,
): Promise<void> {
  if (!release) return remove();
  const links = await db
    .collection('links')
    .where('workspaceId', '==', workspaceId)
    .select()
    .get();
  let failure: unknown = null;
  try {
    await remove();
  } catch (err) {
    failure = err;
  }
  try {
    const gone = (
      await Promise.all(
        links.docs.map(async (d) => ((await d.ref.get()).exists ? null : d.id)),
      )
    ).filter((code): code is string => code !== null);
    const earlier = await db
      .collection('retiredCodes')
      .where('workspaceId', '==', workspaceId)
      .get();
    const writer = db.bulkWriter();
    for (const code of gone) {
      void writer.delete(db.collection('retiredCodes').doc(code));
    }
    for (const doc of earlier.docs) void writer.delete(doc.ref);
    await writer.close();
  } catch (err) {
    // The deletion's own error (if any) is the one worth reporting.
    if (!failure) throw err;
  }
  if (failure) throw failure;
}

// ── Resetting every user (--all-users) ─────────────────────────────────

/** Firebase Auth for an --all-users reset: also lists everyone. */
export interface ResetAllAuth extends ResetAuth {
  /** Every Auth user's id. */
  listUids(): Promise<string[]>;
}

export interface AllUsersResetPlan {
  plans: UserResetPlan[];
  /**
   * Teams some planned user can't reset alone: fine when every other member
   * is being reset too and its member count is right (they leave first);
   * otherwise the reset won't run.
   */
  teams: {
    teamId: string;
    name: string;
    ownerEmail: string;
    reason: 'has_members' | 'owner_mismatch' | 'demo_team';
    resolvable: boolean;
    /** For a resolvable team: what goes with it (links, plan, Stripe). */
    workspace: ResetWorkspace | null;
    /** Its members other than the owner (they leave it first). */
    memberUids: string[];
  }[];
}

/**
 * Plans resetting every account except the demo's (DEMO_ACCOUNT_UIDS), by
 * account id: every Auth user and every profile (including ones whose Auth
 * user is gone or whose email is out of date).
 */
export async function planAllUsersReset(
  db: Firestore,
  auth: ResetAllAuth,
  stripe: ResetStripe | null,
): Promise<AllUsersResetPlan> {
  const uids = new Set<string>();
  for (const uid of await auth.listUids()) uids.add(uid);
  for (const doc of (await db.collection('users').select().get()).docs) {
    uids.add(doc.id);
  }
  for (const uid of DEMO_ACCOUNT_UIDS) uids.delete(uid);
  uids.delete(RESET_DEMO_TEAM_ID);

  const plans: UserResetPlan[] = [];
  for (const uid of [...uids].sort()) {
    const plan = await planUserResetByUid(db, auth, stripe, uid);
    if (plan) plans.push(plan);
  }
  plans.sort((a, b) => a.email.localeCompare(b.email));
  const resetting = new Set(plans.map((p) => p.uid));
  const teams: AllUsersResetPlan['teams'] = [];
  for (const plan of plans) {
    for (const team of plan.blockedTeams) {
      const members = await workspace(db, team.teamId)
        .collection('members')
        .get();
      // The owner's own check counts on memberCount: it must match the
      // member docs, or the owner stays blocked after the others leave.
      const resolvable =
        team.reason === 'has_members' &&
        team.memberCount === members.size &&
        members.docs.every((m) => resetting.has(m.id));
      teams.push({
        teamId: team.teamId,
        name: team.name,
        ownerEmail: plan.email,
        reason: team.reason,
        resolvable,
        workspace: resolvable
          ? await describeWorkspace(db, stripe, team.teamId, 'team', team.name)
          : null,
        memberUids: members.docs
          .map((m) => m.id)
          .filter((id) => id !== plan.uid),
      });
    }
  }
  return { plans, teams };
}

/**
 * Resets everyone in an --all-users plan. Each user is planned again just
 * before their reset, so team members leave before their owner, whose team
 * is then theirs alone. Stops when a round makes no progress. Returns how
 * many accounts were reset.
 */
export async function executeAllUsersReset(
  db: Firestore,
  auth: ResetAllAuth,
  stripe: ResetStripe | null,
  all: AllUsersResetPlan,
  log: (message: string) => void,
  options: { releaseCodes?: boolean } = {},
): Promise<number> {
  if (all.teams.some((t) => !t.resolvable)) {
    throw new Error('Some teams have members who are not being reset');
  }
  // Members leave the shared teams first: every one of them is being reset,
  // and a reset only leaves a team as part of its own run, so two accounts
  // in each other's teams would otherwise wait on each other forever.
  for (const team of all.teams) {
    for (const uid of team.memberUids) {
      await leaveTeam(db, team.teamId, uid);
    }
    if (team.memberUids.length) {
      log(`Members left team "${team.name}"`);
    }
  }
  let done = 0;
  let remaining = all.plans.map((p) => p.uid);
  while (remaining.length) {
    const next: string[] = [];
    for (const uid of remaining) {
      const plan = await planUserResetByUid(db, auth, stripe, uid);
      if (!plan) continue;
      if (plan.blockedTeams.length) {
        next.push(uid);
        continue;
      }
      log(`— ${plan.email}`);
      await executeUserReset(db, auth, stripe, plan, log, new Date(), options);
      done++;
    }
    if (next.length === remaining.length) {
      throw new Error(
        `No progress resetting: ${next.join(', ')}. Their teams gained a ` +
          'member who is not being reset (the members being reset have ' +
          'already left them): reset or remove that member, then run again.',
      );
    }
    remaining = next;
  }
  return done;
}

/**
 * Clears what accounts leave behind outside their own data: Stripe event
 * markers (`stripeEvents`, the webhook's duplicate check), the audit log
 * and the daily email counters. Only for wiping a test project.
 */
export async function clearHistory(
  db: Firestore,
): Promise<Record<string, number>> {
  const cleared: Record<string, number> = {};
  for (const name of ['stripeEvents', 'auditLog', 'emailQuota']) {
    const ref = db.collection(name);
    cleared[name] = (await ref.count().get()).data().count;
    await db.recursiveDelete(ref);
  }
  return cleared;
}
