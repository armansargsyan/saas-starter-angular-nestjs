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
  executeUserReset,
  planUserReset,
  type ResetAuth,
  type ResetStripe,
  type UserResetPlan,
} from '../src/account/account-data.ts';
import { createStripeReset } from '../src/account/stripe-reset.ts';
import { STRIPE_API_VERSION } from '../src/billing/stripe-api-version.ts';

/** The only real project this script may change. */
const ALLOWED_PROJECT = 'saas-starter-demo-as';

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const skipStripe = args.includes('--skip-stripe');
const positional = args.filter((a) => !a.startsWith('--'));
// Exactly one: a second address would otherwise be silently ignored.
const email = positional.length === 1 ? positional[0] : undefined;
const unknown = args.filter(
  (a) => a.startsWith('--') && a !== '--dry-run' && a !== '--skip-stripe',
);

function fail(message: string): never {
  console.error(`✘ ${message}`);
  process.exit(1);
}

if (!email || unknown.length) {
  fail(
    'Usage: npm run reset:demo-user -- <email> [--dry-run] [--skip-stripe]' +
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
const auth: ResetAuth = {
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
  async exists(uid) {
    try {
      await firebaseAuth.getUser(uid);
      return true;
    } catch (err) {
      if ((err as { code?: unknown }).code === 'auth/user-not-found')
        return false;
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
let plan: UserResetPlan | null;
try {
  plan = await planUserReset(db, auth, stripe, email);
} catch (err) {
  fail((err as Error).message);
}
if (!plan) {
  console.log(
    `Nothing belongs to ${email.trim().toLowerCase()}: already fresh.`,
  );
  process.exit(0);
}
printPlan(plan);

if (plan.blockedTeams.length) {
  fail(
    'This user has teams the reset must not touch (✘ above). Remove the other ' +
      'members first, or fix the team by hand.',
  );
}
const needsStripe = plan.workspaces.some(
  (w) => w.customer && !w.customer.stripe,
);
if (needsStripe && !skipStripe && !emulated) {
  fail(
    'There are Stripe customers to clean up, but no STRIPE_SECRET_KEY. Set it ' +
      '(see the README), or pass --skip-stripe if you removed them in the Dashboard.',
  );
}
if (dryRun) {
  console.log('\nDry run: nothing was deleted.');
  process.exit(0);
}
if (!process.stdin.isTTY)
  fail('Needs a terminal to confirm (or use --dry-run).');
const rl = createInterface({ input: process.stdin, output: process.stdout });
let answer = '';
try {
  answer = await rl.question(
    `\nDelete all of this for ${plan.email}? This can't be undone. [y/N] `,
  );
} catch {
  // Input closed before an answer (Ctrl+D): that's a no.
} finally {
  rl.close();
}
if (!/^y(es)?$/i.test(answer.trim())) {
  console.log('Cancelled: nothing was deleted.');
  process.exit(0);
}

// ── Reset ─────────────────────────────────────────────────────
try {
  await executeUserReset(db, auth, stripe, plan, (m) => console.log(`✔ ${m}`));
} catch (err) {
  fail(
    `${(err as Error).message}\nNothing is left half-broken for the app: run the same command again to finish.`,
  );
}
console.log(
  `\nDone: ${plan.email} can sign up again as a new user on the Free plan.`,
);

function printPlan(p: UserResetPlan): void {
  console.log(`User ${p.email} (uid ${p.uid})`);
  console.log(
    `  Firebase Auth user: ${p.authUser ? `yes (${p.authUser.providers.join(', ') || 'no providers'})` : 'already gone'}`,
  );
  console.log(`  Profile (users/${p.uid}): ${p.profile ? 'yes' : 'none'}`);
  console.log('Workspaces to delete (with their links and click data):');
  for (const w of p.workspaces) {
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
    console.log(
      `  - ${w.kind} "${w.name}"${w.exists ? '' : ' (doc already gone)'}: ${w.links} links, plan ${w.plan ?? 'free'}, ${customer}`,
    );
  }
  for (const t of p.joinedTeams)
    console.log(`  - leave team "${t.name}" (${t.teamId})`);
  for (const t of p.blockedTeams) {
    console.log(
      t.reason === 'has_members'
        ? `  ✘ owns team "${t.name}" with ${t.memberCount} members`
        : `  ✘ team "${t.name}" (${t.teamId}): its owner and member list disagree`,
    );
  }
}
