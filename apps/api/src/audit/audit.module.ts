import { Module } from '@nestjs/common';
import {
  AuditLogRepository,
  FirestoreAuditLogRepository,
} from './audit-log.repository';
import { AuditTrail } from './audit-trail';

/** The audit log, shared by admin actions and account deletion. */
@Module({
  providers: [
    AuditTrail,
    { provide: AuditLogRepository, useClass: FirestoreAuditLogRepository },
  ],
  exports: [AuditTrail, AuditLogRepository],
})
export class AuditModule {}
