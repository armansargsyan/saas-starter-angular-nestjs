// Entry of dist/apps/api/seed-demo.js: the daily demo reset, run by a Cloud
// Run Job from the api image (`node seed-demo.js --confirm`). See
// demo/seed-job.ts. Locally, use `npx nx seed-demo api` instead.
import { type App, deleteApp, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { runDemoSeedJob } from './demo/seed-job';

let app: App | undefined;
process.exitCode = await runDemoSeedJob(process.argv.slice(2), process.env, {
  connect: (projectId) => {
    app = initializeApp({ projectId });
    return { db: getFirestore(app), auth: getAuth(app) };
  },
  log: (message) => console.log(message),
  error: (message) => console.error(message),
  now: () => new Date(),
});
// Close gRPC/auth handles so the task ends now, not at its timeout.
if (app) await deleteApp(app);
