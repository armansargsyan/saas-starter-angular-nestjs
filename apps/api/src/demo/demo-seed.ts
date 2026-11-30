/**
 * Seeds (or resets) the shared demo account and its sample data. Run by
 * `apps/api/scripts/seed-demo.mts` on Node's type stripping, so: erasable
 * syntax only, and no path aliases (`@saas-starter/shared` can't resolve
 * there). The ids below repeat libs/shared's: demo.e2e.spec.ts checks.
 *
 * What it touches, and only that: the demo Auth users and `users/` docs,
 * the `demo-user` and `demo-team` workspaces (members, invites), links
 * owned by those workspaces, and anything else the demo account owns or
 * joined (normally nothing: the api refuses demo teams, invites and joins).
 * It never writes a link code that belongs to anyone else, never takes over
 * an email that belongs to another account, and never frees a code that a
 * visitor's demo link used (those stay retired, so shared URLs can't be
 * hijacked).
 */
import type { UserRecord } from 'firebase-admin/auth';
import {
  type DocumentReference,
  FieldValue,
  type Firestore,
  Timestamp,
} from 'firebase-admin/firestore';

export const DEMO_UID = 'demo-user';
export const DEMO_EMAIL = 'demo@example.com';
export const DEMO_DISPLAY_NAME = 'Demo User';
export const DEMO_TEAM_ID = 'demo-team';
export const DEMO_TEAMMATE_UID = 'demo-teammate';
const DEMO_WORKSPACES = [DEMO_UID, DEMO_TEAM_ID];

const DAY_MS = 86_400_000;
const HISTORY_DAYS = 90;
/** Raw clicks kept by the TTL policy (RAW_CLICK_TTL_DAYS in the api). */
const RAW_CLICK_TTL_DAYS = 90;
/** Raw click events written per link (the newest ones). */
const RAW_CLICKS_PER_LINK = 40;

const PEOPLE = [
  { uid: DEMO_UID, email: DEMO_EMAIL, displayName: DEMO_DISPLAY_NAME },
  {
    uid: DEMO_TEAMMATE_UID,
    email: 'teammate@example.com',
    displayName: 'Sam Rivera',
  },
];

export interface DemoLink {
  code: string;
  workspaceId: string;
  targetUrl: string;
  title: string;
  /** Typical human clicks per day at the end of the period. */
  daily: number;
  /** How the daily rate changes over the period (1 = flat; < 1 = a launch that fades). */
  growth: number;
  /** Days ago the link was created (history starts then). */
  ageDays: number;
  referrers: Record<string, number>;
}

export const DEMO_LINKS: DemoLink[] = [
  {
    code: 'launch-week',
    workspaceId: DEMO_UID,
    targetUrl: 'https://example.com/blog/launch-week',
    title: 'Launch week announcement',
    daily: 38,
    growth: 0.4,
    ageDays: 45,
    referrers: { 'x.com': 5, 'linkedin.com': 3, 'news.ycombinator.com': 2 },
  },
  {
    code: 'portfolio',
    workspaceId: DEMO_UID,
    targetUrl: 'https://example.com/portfolio',
    title: 'Portfolio',
    daily: 12,
    growth: 1.6,
    ageDays: 90,
    referrers: { 'linkedin.com': 6, 'github.com': 3, 'google.com': 2 },
  },
  {
    code: 'talk-slides',
    workspaceId: DEMO_UID,
    targetUrl: 'https://example.com/talks/angular-signals.pdf',
    title: 'Conference talk slides',
    daily: 6,
    growth: 0.3,
    ageDays: 30,
    referrers: { 'x.com': 3, 'youtube.com': 2 },
  },
  {
    code: 'newsletter',
    workspaceId: DEMO_UID,
    targetUrl: 'https://example.com/newsletter/subscribe',
    title: 'Newsletter sign-up',
    daily: 9,
    growth: 1.2,
    ageDays: 75,
    referrers: { 'google.com': 4, 'reddit.com': 2 },
  },
  {
    code: 'acme-pricing',
    workspaceId: DEMO_TEAM_ID,
    targetUrl: 'https://example.com/acme/pricing',
    title: 'Acme pricing page',
    daily: 55,
    growth: 1.4,
    ageDays: 90,
    referrers: { 'google.com': 6, 'bing.com': 1, 'linkedin.com': 2 },
  },
  {
    code: 'acme-webinar',
    workspaceId: DEMO_TEAM_ID,
    targetUrl: 'https://example.com/acme/webinar-december',
    title: 'December webinar registration',
    daily: 24,
    growth: 2.5,
    ageDays: 21,
    referrers: { 'linkedin.com': 5, 'mail.google.com': 3 },
  },
  {
    code: 'acme-docs',
    workspaceId: DEMO_TEAM_ID,
    targetUrl: 'https://example.com/acme/docs/getting-started',
    title: 'Getting started guide',
    daily: 18,
    growth: 1.1,
    ageDays: 60,
    referrers: { 'google.com': 5, 'github.com': 2, 'stackoverflow.com': 1 },
  },
];

/** Where clicks come from: weights, shared by every link. */
const COUNTRIES = { US: 34, DE: 12, GB: 10, IN: 9, FR: 6, CA: 6, NL: 4, AM: 3 };
const MOBILE_SHARE = 0.58;
/** Bots per human click. */
const BOT_RATE = 0.07;
/** Share of human clicks with no referrer (direct, apps, privacy settings). */
const DIRECT_SHARE = 0.3;

/** The Admin SDK Auth calls the seed uses (a fake in specs). */
export interface SeedAuth {
  getUser(uid: string): Promise<UserRecord>;
  getUserByEmail(email: string): Promise<UserRecord>;
  createUser(props: {
    uid: string;
    email: string;
    emailVerified: boolean;
    displayName: string;
    disabled: boolean;
  }): Promise<unknown>;
  updateUser(
    uid: string,
    props: {
      email?: string;
      emailVerified?: boolean;
      displayName?: string;
      photoURL?: null;
      disabled?: boolean;
    },
  ): Promise<unknown>;
  deleteUser(uid: string): Promise<void>;
  setCustomUserClaims(uid: string, claims: null): Promise<void>;
  revokeRefreshTokens(uid: string): Promise<void>;
}

export interface SeedOptions {
  db: Firestore;
  auth: SeedAuth;
  now: Date;
  /** Re-enable a demo user an admin has banned (otherwise it stays banned). */
  unban?: boolean;
  log?: (message: string) => void;
}

export interface SeedResult {
  /** Seeded link codes (skipped ones are someone else's). */
  created: string[];
  skipped: string[];
  /** Links the demo had before (visitor-made ones are retired, not freed). */
  removed: number;
  /** The demo user is banned and stays so (no `unban`). */
  stillBanned: boolean;
}

export async function seedDemo(options: SeedOptions): Promise<SeedResult> {
  const { db, now } = options;
  const log = options.log ?? (() => undefined);

  const stillBanned = await seedUsers(options, log);
  await leaveOtherTeams(db, log);
  await resetTeamMembership(db);
  const removed = await removeDemoLinks(db);

  const created: string[] = [];
  const skipped: string[] = [];
  for (const link of DEMO_LINKS) {
    if (await seedLink(db, link, now)) created.push(link.code);
    else {
      skipped.push(link.code);
      log(`Skipped ${link.code}: the code belongs to someone else.`);
    }
  }
  await seedWorkspaces(db, now);
  return { created, skipped, removed, stillBanned };
}

// ── Users ────────────────────────────────────────────────────

async function seedUsers(
  { db, auth, now, unban }: SeedOptions,
  log: (message: string) => void,
): Promise<boolean> {
  let stillBanned = false;
  for (const person of PEOPLE) {
    // Never take over a real account's email. An unverified account on a
    // demo address is a squat (e.g. after deleting the demo user through
    // Firebase): example.com mailboxes can't receive mail, so nobody can
    // have verified one. That one goes.
    const byEmail = await find(() => auth.getUserByEmail(person.email));
    if (byEmail && byEmail.uid !== person.uid) {
      if (byEmail.emailVerified) {
        throw new Error(
          `${person.email} belongs to another, verified account (${byEmail.uid}); not touching it.`,
        );
      }
      log(`Deleting ${byEmail.uid}: an unverified account on ${person.email}.`);
      await auth.deleteUser(byEmail.uid);
    }

    let existing = await find(() => auth.getUser(person.uid));
    // A password or a linked Google account added through Firebase directly
    // (the api refuses such sessions anyway; an added password shows up as a
    // `password` provider): start over from a clean user.
    if (existing && existing.providerData.length > 0) {
      log(`${person.uid} had sign-in methods added; recreating it.`);
      await auth.deleteUser(person.uid);
      existing = null;
    }
    const keepBanned = !!existing?.disabled && !unban;
    if (keepBanned && person.uid === DEMO_UID) stillBanned = true;
    const props = {
      email: person.email,
      emailVerified: true,
      displayName: person.displayName,
      disabled: keepBanned,
    };
    if (existing)
      await auth.updateUser(person.uid, { ...props, photoURL: null });
    else await auth.createUser({ uid: person.uid, ...props });
    // No custom claims: never admin.
    await auth.setCustomUserClaims(person.uid, null);
    // Sessions from before the reset end (the next visitor starts fresh).
    await auth.revokeRefreshTokens(person.uid);

    await db
      .collection('users')
      .doc(person.uid)
      .set({
        email: person.email,
        displayName: person.displayName,
        photoURL: null,
        role: 'user',
        status: keepBanned ? 'banned' : 'active',
        // Older than the admin panel's signup windows: no fake signups.
        createdAt: Timestamp.fromDate(new Date(now.getTime() - 120 * DAY_MS)),
      });
  }
  return stillBanned;
}

async function find(
  get: () => Promise<UserRecord>,
): Promise<UserRecord | null> {
  try {
    return await get();
  } catch (err) {
    if ((err as { code?: unknown }).code === 'auth/user-not-found') return null;
    throw err;
  }
}

// ── Teams and memberships ────────────────────────────────────

/**
 * Teams other than the demo team that the demo account owns or joined
 * (from before the api refused that): owned ones are deleted with their
 * links, elsewhere the demo just leaves.
 */
async function leaveOtherTeams(
  db: Firestore,
  log: (message: string) => void,
): Promise<void> {
  const memberships = await db
    .collectionGroup('members')
    .where('uid', '==', DEMO_UID)
    .get();
  for (const member of memberships.docs) {
    const team = member.ref.parent.parent;
    if (!team || team.id === DEMO_TEAM_ID) continue;
    const snap = await team.get();
    if (snap.exists && snap.get('ownerUid') === DEMO_UID) {
      if (snap.get('stripeCustomerId')) {
        // From before checkout was refused: it may still be billed.
        log(
          `Not deleting team ${team.id}: it has a Stripe customer; cancel its subscription first.`,
        );
        continue;
      }
      const others = (await team.collection('members').get()).docs
        .map((doc) => doc.id)
        .filter((uid) => uid !== DEMO_UID);
      log(
        `Deleting team ${team.id}, created in the demo` +
          (others.length ? ` (removing members ${others.join(', ')}).` : '.'),
      );
      await removeLinks(db, [team.id], new Set());
      await db.recursiveDelete(team);
    } else {
      const batch = db.batch();
      batch.delete(member.ref);
      if (snap.exists) {
        batch.update(team, { memberCount: FieldValue.increment(-1) });
      }
      await batch.commit();
    }
  }
}

/** Before the team doc is written, so its memberCount stays right. */
async function resetTeamMembership(db: Firestore): Promise<void> {
  const team = db.collection('workspaces').doc(DEMO_TEAM_ID);
  for (const doc of (await team.collection('members').get()).docs) {
    if (doc.id !== DEMO_UID && doc.id !== DEMO_TEAMMATE_UID)
      await doc.ref.delete();
  }
  await db.recursiveDelete(team.collection('invites'));
}

// ── Links ────────────────────────────────────────────────────

const SEEDED_CODES = new Set(DEMO_LINKS.map((link) => link.code));

async function removeDemoLinks(db: Firestore): Promise<number> {
  const removed = await removeLinks(db, DEMO_WORKSPACES, SEEDED_CODES);
  // Seeded codes the demo retired (a visitor deleted the link) come back.
  for (const code of SEEDED_CODES) {
    const ref = db.collection('retiredCodes').doc(code);
    const snap = await ref.get();
    if (snap.exists && DEMO_WORKSPACES.includes(snap.get('workspaceId'))) {
      await ref.delete();
    }
  }
  return removed;
}

/**
 * Deletes the workspaces' links with their stats. Codes other than `reuse`
 * are retired like a normal delete: someone may have shared them.
 */
async function removeLinks(
  db: Firestore,
  workspaceIds: string[],
  reuse: Set<string>,
): Promise<number> {
  const snap = await db
    .collection('links')
    .where('workspaceId', 'in', workspaceIds)
    .get();
  for (const doc of snap.docs) {
    if (!reuse.has(doc.id)) {
      await db
        .collection('retiredCodes')
        .doc(doc.id)
        .set({
          workspaceId: doc.get('workspaceId'),
          retiredAt: FieldValue.serverTimestamp(),
        });
    }
    await db.recursiveDelete(doc.ref);
  }
  return snap.size;
}

/** False when the code is someone else's (in use or retired by them). */
async function seedLink(
  db: Firestore,
  link: DemoLink,
  now: Date,
): Promise<boolean> {
  const ref = db.collection('links').doc(link.code);
  const [existing, retired] = await Promise.all([
    ref.get(),
    db.collection('retiredCodes').doc(link.code).get(),
  ]);
  if (existing.exists || retired.exists) return false;
  const createdAt = new Date(now.getTime() - link.ageDays * DAY_MS);
  await writeHistory(db, ref, link, generateHistory(link, now), createdAt);
  return true;
}

export interface DailyDoc {
  date: string;
  count: number;
  bots: number;
  referrers: Record<string, number>;
  countries: Record<string, number>;
  devices: { mobile: number; desktop: number };
}

export interface RawClick {
  at: Date;
  device: 'mobile' | 'desktop';
  referrerHost: string | null;
  country: string;
}

export interface History {
  days: DailyDoc[];
  /** The newest human clicks, oldest first. */
  recent: RawClick[];
  clicks: number;
  bots: number;
  lastClickedAt: Date | null;
}

/**
 * A link's click history up to `now` (today partial): a trend over its
 * life, a weekday rhythm, a launch spike for fading links, and noise.
 * Deterministic per code, so a re-seed on the same day looks the same.
 */
export function generateHistory(link: DemoLink, now: Date): History {
  const random = rng(hash(link.code));
  const today = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
  );
  const span = Math.min(link.ageDays, HISTORY_DAYS);
  const days: DailyDoc[] = [];
  const all: RawClick[] = [];
  let bots = 0;

  for (let ago = span - 1; ago >= 0; ago--) {
    const day = today - ago * DAY_MS;
    const age = span - 1 - ago;
    const progress = span === 1 ? 1 : age / (span - 1);
    const trend = link.growth ** (progress - 1);
    const weekday = [0.6, 1.1, 1.15, 1.1, 1.05, 0.95, 0.55][
      new Date(day).getUTCDay()
    ];
    const launch = link.growth < 1 ? 1 + 3 * Math.exp(-age / 3) : 1;
    const share = ago === 0 ? (now.getTime() - today) / DAY_MS : 1;
    const mean = link.daily * trend * weekday * launch * share;
    const count = Math.max(0, Math.round(mean * (0.75 + random() * 0.5)));
    const dayBots = Math.round(count * BOT_RATE * (0.5 + random()));
    if (count === 0 && dayBots === 0) continue;

    const doc: DailyDoc = {
      date: new Date(day).toISOString().slice(0, 10),
      count,
      bots: dayBots,
      referrers: {},
      countries: {},
      devices: { mobile: 0, desktop: 0 },
    };
    for (let i = 0; i < count; i++) {
      const referrerHost =
        random() < DIRECT_SHARE ? null : pick(link.referrers, random);
      const country = pick(COUNTRIES, random);
      const device = random() < MOBILE_SHARE ? 'mobile' : 'desktop';
      if (referrerHost) {
        doc.referrers[referrerHost] = (doc.referrers[referrerHost] ?? 0) + 1;
      }
      doc.countries[country] = (doc.countries[country] ?? 0) + 1;
      doc.devices[device]++;
      const at = new Date(day + Math.floor(random() * DAY_MS * share));
      all.push({ at, device, referrerHost, country });
    }
    bots += dayBots;
    days.push(doc);
  }

  all.sort((a, b) => a.at.getTime() - b.at.getTime());
  return {
    days,
    recent: all.slice(-RAW_CLICKS_PER_LINK),
    clicks: all.length,
    bots,
    lastClickedAt: all.at(-1)?.at ?? null,
  };
}

async function writeHistory(
  db: Firestore,
  ref: DocumentReference,
  link: DemoLink,
  history: History,
  createdAt: Date,
): Promise<void> {
  const writer = db.bulkWriter();
  for (const { date, ...day } of history.days) {
    writer.set(ref.collection('daily').doc(date), day);
  }
  for (const click of history.recent) {
    writer.create(ref.collection('clicks').doc(), {
      at: Timestamp.fromDate(click.at),
      device: click.device,
      referrerHost: click.referrerHost,
      country: click.country,
      expireAt: Timestamp.fromMillis(
        click.at.getTime() + RAW_CLICK_TTL_DAYS * DAY_MS,
      ),
    });
  }
  // The link doc last: it only appears once its stats are in place.
  await writer.flush();
  writer.set(ref, {
    workspaceId: link.workspaceId,
    targetUrl: link.targetUrl,
    title: link.title,
    createdBy: DEMO_UID,
    createdAt: Timestamp.fromDate(createdAt),
    clickCount: history.clicks,
    botClickCount: history.bots,
    lastClickedAt: history.lastClickedAt
      ? Timestamp.fromDate(history.lastClickedAt)
      : null,
  });
  await writer.close();
}

// ── Workspaces ───────────────────────────────────────────────

/**
 * After the links: linkCount counts the links that are there now (the
 * seeded ones, plus any a visitor made while the seed ran).
 */
async function seedWorkspaces(db: Firestore, now: Date): Promise<void> {
  const counts = new Map<string, number>();
  for (const workspaceId of DEMO_WORKSPACES) {
    const snap = await db
      .collection('links')
      .where('workspaceId', '==', workspaceId)
      .count()
      .get();
    counts.set(workspaceId, snap.data().count);
  }
  const count = (workspaceId: string) => counts.get(workspaceId) ?? 0;
  const ago = (days: number) =>
    Timestamp.fromDate(new Date(now.getTime() - days * DAY_MS));
  const workspaces = db.collection('workspaces');
  const batch = db.batch();

  // Free plan: the demo shows the limits and the upgrade page (checkout
  // itself is refused for the demo account).
  batch.set(workspaces.doc(DEMO_UID), {
    type: 'personal',
    name: 'Personal',
    ownerUid: DEMO_UID,
    plan: null,
    stripeCustomerId: null,
    stripeSubscriptionId: null,
    linkCount: count(DEMO_UID),
    memberCount: 1,
    createdAt: ago(120),
  });

  // Team plan without a Stripe customer: the paid features show, there's
  // nothing to manage in the portal, and no subscriptions mirror, so the
  // admin panel's revenue stays real.
  batch.set(workspaces.doc(DEMO_TEAM_ID), {
    type: 'team',
    name: 'Acme Marketing',
    ownerUid: DEMO_UID,
    plan: {
      id: 'team',
      status: 'active',
      currentPeriodEnd: Timestamp.fromDate(
        new Date(now.getTime() + 18 * DAY_MS),
      ),
      cancelAtPeriodEnd: false,
    },
    stripeCustomerId: null,
    stripeSubscriptionId: null,
    linkCount: count(DEMO_TEAM_ID),
    memberCount: 2,
    createdAt: ago(100),
  });

  const members = workspaces.doc(DEMO_TEAM_ID).collection('members');
  batch.set(members.doc(DEMO_UID), {
    uid: DEMO_UID,
    role: 'owner',
    email: DEMO_EMAIL,
    joinedAt: ago(100),
  });
  batch.set(members.doc(DEMO_TEAMMATE_UID), {
    uid: DEMO_TEAMMATE_UID,
    role: 'member',
    email: PEOPLE[1].email,
    joinedAt: ago(64),
  });
  await batch.commit();
}

// ── Helpers ──────────────────────────────────────────────────

/** A weighted random key. */
function pick(weights: Record<string, number>, random: () => number): string {
  const entries = Object.entries(weights);
  const total = entries.reduce((sum, [, weight]) => sum + weight, 0);
  let roll = random() * total;
  for (const [key, weight] of entries) {
    roll -= weight;
    if (roll < 0) return key;
  }
  return entries[entries.length - 1][0];
}

/** mulberry32: a small seeded PRNG. */
function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** FNV-1a. */
function hash(text: string): number {
  let h = 2166136261;
  for (const ch of text) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}
