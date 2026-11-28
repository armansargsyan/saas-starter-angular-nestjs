import { Injectable, Logger } from '@nestjs/common';
import { type AuditEntry, AuditLogRepository } from './audit-log.repository';

/** Runs one named step and records it as completed once it resolves. */
export type AuditStep = (
  name: string,
  step: () => Promise<unknown>,
) => Promise<void>;

/**
 * Wraps an action in its audit entry: written `pending` first (if that
 * fails, nothing runs), then marked `applied`, or `failed` with the steps
 * that did complete, so a partial action is never misreported.
 */
@Injectable()
export class AuditTrail {
  private readonly logger = new Logger(AuditTrail.name);

  constructor(private readonly log: AuditLogRepository) {}

  /** Rethrows the step's error after marking the entry failed. */
  async run(
    entry: AuditEntry,
    action: (step: AuditStep) => Promise<void>,
  ): Promise<void> {
    let id: string;
    try {
      id = await this.log.begin(entry);
    } catch (err) {
      this.logger.error(
        `Audit entry for ${entry.action} on ${entry.targetUid} could not be written; nothing ran: ${(err as Error).message}`,
      );
      throw err;
    }
    const completed: string[] = [];
    const step: AuditStep = async (name, fn) => {
      await fn();
      completed.push(name);
    };
    try {
      await action(step);
    } catch (err) {
      const error = (err as Error).message;
      this.logger.error(
        `${entry.action} on ${entry.targetUid} failed after [${completed.join(', ')}]: ${error}`,
      );
      await this.finishQuietly(id, 'failed', { error, completed });
      throw err;
    }
    // The action happened: a failure to mark it must not look like it didn't.
    await this.finishQuietly(id, 'applied', { completed });
  }

  private async finishQuietly(
    id: string,
    status: 'applied' | 'failed',
    details: { error?: string; completed: string[] },
  ): Promise<void> {
    try {
      await this.log.finish(id, status, details);
    } catch (err) {
      this.logger.error(
        `Audit entry ${id} could not be marked ${status}: ${(err as Error).message}`,
      );
    }
  }
}
