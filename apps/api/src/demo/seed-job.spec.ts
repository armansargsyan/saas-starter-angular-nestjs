import type { Auth } from 'firebase-admin/auth';
import type { Firestore } from 'firebase-admin/firestore';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { seedDemo, type SeedResult } from './demo-seed';
import { runDemoSeedJob, type SeedJobDeps } from './seed-job';

vi.mock('./demo-seed', () => ({ seedDemo: vi.fn() }));
const seed = vi.mocked(seedDemo);

const NOW = new Date('2026-11-28T04:00:00Z');
const db = {} as Firestore;
const auth = {} as Auth;
const ENV = { FIREBASE_PROJECT_ID: 'my-project' };
const RESULT: SeedResult = {
  created: ['a', 'b'],
  skipped: [],
  removed: 3,
  stillBanned: false,
};

let logs: string[];
let errors: string[];
let deps: SeedJobDeps;

beforeEach(() => {
  seed.mockReset().mockResolvedValue(RESULT);
  logs = [];
  errors = [];
  deps = {
    connect: vi.fn(() => ({ db, auth })),
    log: (m) => logs.push(m),
    error: (m) => errors.push(m),
    now: () => NOW,
  };
});

describe('runDemoSeedJob', () => {
  it('seeds the configured project, never lifting a ban', async () => {
    const code = await runDemoSeedJob(['--confirm'], ENV, deps);

    expect(code).toBe(0);
    expect(deps.connect).toHaveBeenCalledWith('my-project');
    expect(seed).toHaveBeenCalledWith(
      expect.objectContaining({ db, auth, now: NOW, unban: false }),
    );
    expect(logs.at(-1)).toBe(
      'Demo reset in my-project: 2 links, 3 old demo links removed.',
    );
    expect(errors).toEqual([]);
  });

  it.each([
    ['no project id', ['--confirm'], {}, /FIREBASE_PROJECT_ID/],
    ['no --confirm', [], ENV, /--confirm/],
    [
      'emulator hosts',
      ['--confirm'],
      { ...ENV, FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080' },
      /real project/,
    ],
  ])('refuses with %s, without connecting', async (_, argv, env, message) => {
    const code = await runDemoSeedJob(argv, env, deps);

    expect(code).toBe(1);
    expect(errors[0]).toMatch(message);
    expect(deps.connect).not.toHaveBeenCalled();
    expect(seed).not.toHaveBeenCalled();
  });

  it('reports skipped links and a kept ban', async () => {
    seed.mockResolvedValue({
      ...RESULT,
      skipped: ['b'],
      stillBanned: true,
    });

    expect(await runDemoSeedJob(['--confirm'], ENV, deps)).toBe(0);
    expect(logs.at(-1)).toContain('(skipped: b)');
    expect(errors).toEqual([
      'The demo user is banned and stays banned (no --unban).',
    ]);
  });

  it('fails with exit code 1 when the seed throws, logging the stack', async () => {
    const err = new Error('PERMISSION_DENIED');
    seed.mockRejectedValue(err);

    expect(await runDemoSeedJob(['--confirm'], ENV, deps)).toBe(1);
    expect(errors).toEqual([`Demo reset failed: ${err.stack}`]);
  });

  it('fails with exit code 1 when connecting throws', async () => {
    deps.connect = vi.fn(() => {
      throw new Error('no credentials');
    });

    expect(await runDemoSeedJob(['--confirm'], ENV, deps)).toBe(1);
    expect(errors[0]).toMatch(/^Demo reset failed: Error: no credentials/);
    expect(seed).not.toHaveBeenCalled();
  });
});
