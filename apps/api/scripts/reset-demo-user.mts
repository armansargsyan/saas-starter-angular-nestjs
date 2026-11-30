/**
 * Resets one user to a brand-new account, for recording demos: cancels
 * their Stripe subscriptions at once and deletes the Stripe customer (test
 * mode only), then deletes their links with click data, teams they own
 * alone, memberships, profile and Firebase Auth user. They can then sign up
 * again from scratch, on the Free plan.
 *
 *   npm run reset:demo-user -- you@example.com --dry-run   # preview only
 *   npm run reset:demo-user -- you@example.com             # asks y/N first
 *   … --skip-stripe   leave Stripe alone (e.g. customers already deleted
 *                     in the Dashboard): only the app's data goes
 *
 *   npm run reset:demo-user -- --all-users [--clear-history] [--dry-run]
 *     every account except the demo's (demo-seed.ts), in an order that lets
 *     teams shared between them go too (members leave, then owners reset).
 *     --clear-history also empties stripeEvents, auditLog and emailQuota and
 *     frees the deleted links' codes: a test project, clean as new.
 *
 * Safety:
 * - Only the project in ALLOWED_PROJECT, or the emulators (a `demo-*`
 *   project with both emulator hosts set).
 * - Only a Stripe test key (sk_test_…); a live key is refused outright.
 * - Never the shared demo account, and never a user who owns a team with
 *   other members (that would remove the others' team).
 * - Prints everything first, then asks; --dry-run stops there.
 *
 * Uses FIREBASE_PROJECT_ID and Application Default Credentials, and
 * STRIPE_SECRET_KEY. Runs on Node's built-in type stripping: keep the
 * syntax erasable. Started by npm directly, not through an Nx target: Nx's
 * task runner takes over the terminal, and the y/N prompt needs it.
 */
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { createInterface } from 'node:readline/promises';
import Stripe from 'stripe';
import {
  type AllUsersResetPlan,
  clearHistory,
  executeAllUsersReset,
  executeUserReset,
  planAllUsersReset,
  planUserReset,
  type ResetAllAuth,
  type ResetStripe,
  type ResetWorkspace,
  type UserResetPlan,
} from '../src/account/account-data.ts';
import { createStripeReset } from '../src/account/stripe-reset.ts';
import { STRIPE_API_VERSION } from '../src/billing/stripe-api-version.ts';

/** The only real project this script may change. */
const ALLOWED_PROJECT = 'saas-starter-demo-as';

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const skipStripe = args.includes('--skip-stripe');
const allUsers = args.includes('--all-users');
const wipeHistory = args.includes('--clear-history');
const OPTIONS = [
  '--dry-run',
  '--skip-stripe',
  '--all-users',
  '--clear-history',
];
const positional = args.filter((a) => !a.startsWith('--'));
// One email, or --all-users with none: never a silently ignored address.
const email = !allUsers && positional.length === 1 ? positional[0] : undefined;
const unknown = args.filter((a) => a.startsWith('--') && !OPTIONS.includes(a));
const badArgs =
  unknown.length ||
  (allUsers ? positional.length > 0 : !email) ||
  (wipeHistory && !allUsers);

function fail(message: string): never {
  console.error(`✘ ${message}`);
  process.exit(1);
}

if (badArgs) {
  fail(
    'Usage: npm run reset:demo-user -- <email> [--dry-run] [--skip-stripe]\n' +
      '       npm run reset:demo-user -- --all-users [--clear-history] [--dry-run] [--skip-stripe]' +
      (unknown.length ? `\n  unknown option: ${unknown.join(' ')}` : ''),
  );
}

// ── Where ─────────────────────────────────────────────────────
const projectId = process.env['FIREBASE_PROJECT_ID'];
const authEmulator = !!process.env['FIREBASE_AUTH_EMULATOR_HOST'];
const firestoreEmulator = !!process.env['FIRESTORE_EMULATOR_HOST'];
if (authEmulator !== firestoreEmulator) {
  fail(
    'Set both FIREBASE_AUTH_EMULATOR_HOST and FIRESTORE_EMULATOR_HOST, or neither.',
  );
}
const emulated = authEmulator && firestoreEmulator;
if (
  emulated ? !projectId?.startsWith('demo-') : projectId !== ALLOWED_PROJECT
) {
  fail(
    emulated
      ? `With the emulators, FIREBASE_PROJECT_ID must be a demo-* project (got "${projectId ?? ''}").`
      : `This only runs against "${ALLOWED_PROJECT}" (FIREBASE_PROJECT_ID is "${projectId ?? ''}"). ` +
          'If .env points at the emulators, clear FIREBASE_AUTH_EMULATOR_HOST and FIRESTORE_EMULATOR_HOST.',
  );
}

// ── Stripe ────────────────────────────────────────────────────
const stripeKey = process.env['STRIPE_SECRET_KEY'];
if (stripeKey && !stripeKey.startsWith('sk_test_')) {
  fail('STRIPE_SECRET_KEY is not a test key (sk_test_…): refusing to run.');
}
// Never against the emulators: their customer ids are made up, and a real
// test key in .env would still reach Stripe.
const stripe: ResetStripe | null =
  !skipStripe && !emulated && stripeKey
    ? createStripeReset(
        new Stripe(stripeKey, { apiVersion: STRIPE_API_VERSION }),
      )
    : null;

// ── Firebase ──────────────────────────────────────────────────
initializeApp({ projectId });
const db = getFirestore();
const firebaseAuth = getAuth();
const auth: ResetAllAuth = {
  async listUids() {
    const uids: string[] = [];
    let pageToken: string | undefined;
    do {
      const page = await firebaseAuth.listUsers(1000, pageToken);
      for (const u of page.users) uids.push(u.uid);
      pageToken = page.pageToken;
    } while (pageToken);
    return uids;
  },
  async findByEmail(address) {
    try {
      const user = await firebaseAuth.getUserByEmail(address);
      return {
        uid: user.uid,
        providers: user.providerData.map((p) => p.providerId),
      };
    } catch (err) {
      if ((err as { code?: unknown }).code === 'auth/user-not-found')
        return null;
      throw err;
    }
  },
  async getUser(uid) {
    try {
      const user = await firebaseAuth.getUser(uid);
      return {
        email: user.email ?? null,
        providers: user.providerData.map((p) => p.providerId),
      };
    } catch (err) {
      if ((err as { code?: unknown }).code === 'auth/user-not-found')
        return null;
      throw err;
    }
  },
  async deleteUser(uid) {
    try {
      await firebaseAuth.deleteUser(uid);
    } catch (err) {
      if ((err as { code?: unknown }).code !== 'auth/user-not-found') throw err;
    }
  },
};

// ── Plan ──────────────────────────────────────────────────────
console.log(
  `Project: ${projectId}${emulated ? ' (emulators)' : ''} · Stripe: ${
    stripe
      ? 'test mode'
      : skipStripe
        ? 'skipped (--skip-stripe)'
        : emulated
          ? 'skipped (emulators)'
          : 'no key'
  }${dryRun ? ' · dry run' : ''}\n`,
);
if (allUsers) await runAllUsers();
else await runOne(email ?? '');

async function runOne(address: string): Promise<void> {
  let plan: UserResetPlan | null;
  try {
    plan = await planUserReset(db, auth, stripe, address);
  } catch (err) {
    fail((err as Error).message);
  }
  if (!plan) {
    console.log(
      `Nothing belongs to ${address.trim().toLowerCase()}: already fresh.`,
    );
    return;
  }
  printPlan(plan);
  if (plan.blockedTeams.length) {
    fail(
      'This user has teams the reset must not touch (✘ above). Remove the other ' +
        'members first, or fix the team by hand.',
    );
  }
  checkStripe([plan]);
  if (!(await confirm(`everything above for ${plan.email}`))) return;
  try {
    await executeUserReset(db, auth, stripe, plan, (m) =>
      console.log(`✔ ${m}`),
    );
  } catch (err) {
    failMidway(err);
  }
  console.log(
    `\nDone: ${plan.email} can sign up again as a new user on the Free plan.`,
  );
}

async function runAllUsers(): Promise<void> {
  let all: AllUsersResetPlan;
  try {
    all = await planAllUsersReset(db, auth, stripe);
  } catch (err) {
    fail((err as Error).message);
  }
  const handled = new Set(
    all.teams.filter((t) => t.resolvable).map((t) => t.teamId),
  );
  console.log(
    `Resetting ${all.plans.length} accounts (the demo's own accounts are kept):\n`,
  );
  for (const plan of all.plans) {
    printPlan(plan, handled);
    console.log('');
  }
  for (const t of all.teams) {
    console.log(
      t.resolvable
        ? `  ↳ team "${t.name}" (${t.ownerEmail}): every member is being reset, so they leave first and the team goes too:\n      ${t.workspace ? describeWorkspace(t.workspace) : ''}`
        : `  ✘ team "${t.name}" (${t.ownerEmail}): ${blockedReason(t.reason)}`,
    );
  }
  if (wipeHistory) {
    console.log(
      "\nThen clear the history: stripeEvents, auditLog, emailQuota, and the deleted links' codes (made reusable).",
    );
  }
  if (all.teams.some((t) => !t.resolvable)) {
    fail('Some teams can’t be reset (✘ above): fix them by hand first.');
  }
  if (!all.plans.length && !wipeHistory) {
    console.log('No accounts to reset: already fresh.');
    return;
  }
  checkStripe(
    all.plans,
    all.teams.map((t) => t.workspace),
  );
  const what = [
    all.plans.length ? `all ${all.plans.length} accounts above` : '',
    wipeHistory ? 'the history' : '',
  ]
    .filter(Boolean)
    .join(' and ');
  if (!(await confirm(what))) return;
  let done = 0;
  try {
    done = await executeAllUsersReset(
      db,
      auth,
      stripe,
      all,
      (m) => console.log(m.startsWith('—') ? `\n${m}` : `✔ ${m}`),
      { releaseCodes: wipeHistory },
    );
    if (wipeHistory) {
      const cleared = await clearHistory(db);
      console.log(
        `\n✔ Cleared history: ${Object.entries(cleared)
          .map(([name, n]) => `${name} (${n})`)
          .join(', ')}`,
      );
    }
  } catch (err) {
    failMidway(err);
  }
  console.log(
    `\nDone: ${done} account${done === 1 ? '' : 's'} reset. They can sign up again as new users on the Free plan.`,
  );
}

function blockedReason(
  reason: UserResetPlan['blockedTeams'][number]['reason'],
) {
  return reason === 'has_members'
    ? 'has members who are not being reset (or its member count is off)'
    : reason === 'demo_team'
      ? "is the demo's team: leave it to `nx seed-demo api`"
      : 'its owner and member list disagree';
}

function checkStripe(
  plans: UserResetPlan[],
  extra: (ResetWorkspace | null)[] = [],
): void {
  const needsStripe = [
    ...plans.flatMap((p) => p.workspaces),
    ...extra.filter((w): w is ResetWorkspace => w !== null),
  ].some((w) => w.customer && !w.customer.stripe);
  if (needsStripe && !skipStripe && !emulated) {
    fail(
      'There are Stripe customers to clean up, but no STRIPE_SECRET_KEY. Set it ' +
        '(see the README), or pass --skip-stripe if you removed them in the Dashboard.',
    );
  }
}

async function confirm(what: string): Promise<boolean> {
  if (dryRun) {
    console.log('\nDry run: nothing was deleted.');
    return false;
  }
  if (!process.stdin.isTTY) {
    fail('Needs a terminal to confirm (or use --dry-run).');
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  let answer = '';
  try {
    answer = await rl.question(
      `\nDelete ${what}? This can't be undone. [y/N] `,
    );
  } catch {
    // Input closed before an answer (Ctrl+D): that's a no.
  } finally {
    rl.close();
  }
  if (/^y(es)?$/i.test(answer.trim())) return true;
  console.log('Cancelled: nothing was deleted.');
  return false;
}

function failMidway(err: unknown): never {
  fail(
    `${(err as Error).message}\nNothing is left half-broken for the app: run the same command again to finish.`,
  );
}

function printPlan(p: UserResetPlan, handled = new Set<string>()): void {
  console.log(`User ${p.email} (uid ${p.uid})`);
  console.log(
    `  Firebase Auth user: ${p.authUser ? `yes (${p.authUser.providers.join(', ') || 'no providers'})` : 'already gone'}`,
  );
  console.log(`  Profile (users/${p.uid}): ${p.profile ? 'yes' : 'none'}`);
  console.log('Workspaces to delete (with their links and click data):');
  for (const w of p.workspaces) console.log(`  - ${describeWorkspace(w)}`);
  for (const t of p.joinedTeams)
    console.log(`  - leave team "${t.name}" (${t.teamId})`);
  for (const t of p.blockedTeams) {
    // Listed once, with the ↳ explanation, when --all-users resolves it.
    if (handled.has(t.teamId)) continue;
    console.log(
      t.reason === 'has_members'
        ? `  ✘ owns team "${t.name}" with ${t.memberCount} members`
        : `  ✘ team "${t.name}" (${t.teamId}): ${blockedReason(t.reason)}`,
    );
  }
}

function describeWorkspace(w: ResetWorkspace): string {
  const customer = !w.customer
    ? 'no Stripe customer'
    : !w.customer.stripe
      ? `Stripe customer ${w.customer.id} (not checked${skipStripe ? ', skipped' : ''})`
      : w.customer.stripe.exists
        ? `Stripe customer ${w.customer.id}: delete; cancel now: ${
            w.customer.stripe.liveSubscriptions.join(', ') ||
            'no live subscriptions'
          }`
        : `Stripe customer ${w.customer.id} already deleted`;
  return `${w.kind} "${w.name}"${w.exists ? '' : ' (doc already gone)'}: ${w.links} links, plan ${w.plan ?? 'free'}, ${customer}`;
}
