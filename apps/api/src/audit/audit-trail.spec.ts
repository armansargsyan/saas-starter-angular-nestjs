import { Logger } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuditEntry, AuditLogRepository } from './audit-log.repository';
import { AuditTrail } from './audit-trail';

const entry: AuditEntry = {
  actorUid: 'admin-1',
  action: 'user.ban',
  targetUid: 'bob',
};

describe('AuditTrail', () => {
  let order: string[];
  let log: {
    begin: ReturnType<typeof vi.fn>;
    finish: ReturnType<typeof vi.fn>;
  };
  let trail: AuditTrail;

  beforeEach(() => {
    order = [];
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    log = {
      begin: vi.fn(async () => {
        order.push('begin');
        return 'audit-1';
      }),
      finish: vi.fn(async (_id: string, status: string) => {
        order.push(`finish:${status}`);
      }),
    };
    trail = new AuditTrail(log as unknown as AuditLogRepository);
  });

  it('writes the entry pending before any step, then marks it applied', async () => {
    await trail.run(entry, async (step) => {
      await step('one', async () => order.push('one'));
      await step('two', async () => order.push('two'));
    });

    expect(log.begin).toHaveBeenCalledWith(entry);
    expect(order).toEqual(['begin', 'one', 'two', 'finish:applied']);
    expect(log.finish).toHaveBeenCalledWith('audit-1', 'applied', {
      completed: ['one', 'two'],
    });
  });

  it('marks it failed with the completed steps and rethrows the same error', async () => {
    const boom = new Error('boom');

    const err = await trail
      .run(entry, async (step) => {
        await step('one', async () => undefined);
        await step('two', async () => {
          throw boom;
        });
        await step('three', async () => undefined);
      })
      .catch((e: unknown) => e);

    expect(err).toBe(boom);
    expect(log.finish).toHaveBeenCalledWith('audit-1', 'failed', {
      error: 'boom',
      completed: ['one'],
    });
  });

  it('runs nothing when the entry cannot be written, and logs it', async () => {
    log.begin.mockRejectedValueOnce(new Error('firestore down'));
    const action = vi.fn();

    await expect(trail.run(entry, action)).rejects.toThrow('firestore down');

    expect(action).not.toHaveBeenCalled();
    expect(log.finish).not.toHaveBeenCalled();
    expect(Logger.prototype.error).toHaveBeenCalledWith(
      expect.stringContaining('could not be written'),
    );
  });

  it('keeps the outcome when marking the entry fails', async () => {
    log.finish.mockRejectedValue(new Error('firestore blip'));

    await expect(
      trail.run(entry, async (step) => step('one', async () => undefined)),
    ).resolves.toBeUndefined();

    const boom = new Error('boom');
    await expect(
      trail.run(entry, async () => {
        throw boom;
      }),
    ).rejects.toBe(boom);
  });
});
