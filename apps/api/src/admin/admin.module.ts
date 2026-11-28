import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { Clock } from '../common/clock';
import { AdminController } from './admin.controller';
import { AdminRepository, FirestoreAdminRepository } from './admin.repository';
import { AdminService } from './admin.service';

@Module({
  imports: [AuditModule],
  controllers: [AdminController],
  providers: [
    AdminService,
    Clock,
    { provide: AdminRepository, useClass: FirestoreAdminRepository },
  ],
})
export class AdminModule {}
