/**
 * Seeds (or resets) the shared demo account and its sample data:
 *
 *   npx nx seed-demo api                  # the emulators
 *   npx nx seed-demo api -- --confirm     # a real project (FIREBASE_PROJECT_ID)
 *   npx nx seed-demo api -- --unban       # also lift an admin's ban on it
 *
 * What it creates and what it never touches: see src/demo/demo-seed.ts.
 * Re-run it to reset the demo (e.g. daily from a scheduler).
 *
 * Uses FIREBASE_PROJECT_ID and Application Default Credentials, or the
 * emulators when FIREBASE_AUTH_EMULATOR_HOST and FIRESTORE_EMULATOR_HOST are
 * both set. Runs on Node's built-in type stripping: keep the syntax erasable.
 */
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { seedDemo } from '../src/demo/demo-seed.ts';

const args = process.argv.slice(2);
const confirmed = args.includes('--confirm');
const unban = args.includes('--unban');
const projectId = process.env['FIREBASE_PROJECT_ID'];
const authEmulator = !!process.env['FIREBASE_AUTH_EMULATOR_HOST'];
const firestoreEmulator = !!process.env['FIRESTORE_EMULATOR_HOST'];

if (!projectId) {
  console.error(
    'Usage: npx nx seed-demo api [-- --confirm] [--unban]\n' +
      '(FIREBASE_PROJECT_ID must be set, e.g. in .env)',
  );
  process.exit(1);
}
if (authEmulator !== firestoreEmulator) {
  console.error(
    'Set both FIREBASE_AUTH_EMULATOR_HOST and FIRESTORE_EMULATOR_HOST, or ' +
      'neither: users and data must go to the same place.',
  );
  process.exit(1);
}
const emulated = authEmulator && firestoreEmulator;
if (!emulated && !confirmed) {
  console.error(
    `This seeds the real project "${projectId}" (no emulator hosts are set). ` +
      'It touches only the demo account and its data. Re-run with --confirm.',
  );
  process.exit(1);
}

initializeApp({ projectId });
const result = await seedDemo({
  db: getFirestore(),
  auth: getAuth(),
  now: new Date(),
  unban,
  log: (message) => console.log(message),
});

console.log(
  `Demo seeded in ${projectId}${emulated ? ' (emulators)' : ''}: ` +
    `${result.created.length} links` +
    (result.skipped.length ? ` (skipped: ${result.skipped.join(', ')})` : '') +
    `, ${result.removed} old demo links removed.`,
);
if (result.stillBanned) {
  console.warn(
    'The demo user is banned and stays banned; re-run with --unban to lift it.',
  );
}
console.log(
  'Visitors sign in with "Try the live demo" (api: DEMO_ENABLED=true).',
);
