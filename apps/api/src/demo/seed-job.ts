/**
 * The scheduled demo reset: a Cloud Run Job runs `node seed-demo.js --confirm`
 * from the api image (see `src/seed-demo.ts` and scripts/deploy.sh), once a
 * day via Cloud Scheduler. Same seed as `npx nx seed-demo api`, but for a
 * real project only, with no emulator fallback.
 *
 * It never lifts an admin's ban on the demo user: a ban stays until someone
 * runs the local script with --unban.
 */
import type { Auth } from 'firebase-admin/auth';
import type { Firestore } from 'firebase-admin/firestore';
import { seedDemo } from './demo-seed';

export interface SeedJobDeps {
  /** Initializes Firebase Admin for the project and returns its clients. */
  connect(projectId: string): { db: Firestore; auth: Auth };
  log(message: string): void;
  error(message: string): void;
  now(): Date;
}

/** Runs one reset and returns the process exit code. */
export async function runDemoSeedJob(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
  deps: SeedJobDeps,
): Promise<number> {
  const projectId = env['FIREBASE_PROJECT_ID'];
  if (!projectId) {
    deps.error('FIREBASE_PROJECT_ID is not set.');
    return 1;
  }
  if (env['FIREBASE_AUTH_EMULATOR_HOST'] || env['FIRESTORE_EMULATOR_HOST']) {
    deps.error(
      'Emulator hosts are set: the demo reset job only seeds a real project.',
    );
    return 1;
  }
  if (!argv.includes('--confirm')) {
    deps.error(`This seeds the real project "${projectId}". Pass --confirm.`);
    return 1;
  }

  try {
    const { db, auth } = deps.connect(projectId);
    const result = await seedDemo({
      db,
      auth,
      now: deps.now(),
      unban: false,
      log: (message) => deps.log(message),
    });
    deps.log(
      `Demo reset in ${projectId}: ${result.created.length} links` +
        (result.skipped.length
          ? ` (skipped: ${result.skipped.join(', ')})`
          : '') +
        `, ${result.removed} old demo links removed.`,
    );
    if (result.stillBanned) {
      deps.error('The demo user is banned and stays banned (no --unban).');
    }
    return 0;
  } catch (err) {
    // Server logs only (Cloud Logging), never a client response.
    deps.error(
      `Demo reset failed: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`,
    );
    return 1;
  }
}
