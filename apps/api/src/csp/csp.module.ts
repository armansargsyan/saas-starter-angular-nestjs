import { Module } from '@nestjs/common';
import { RateLimitModule } from '../common/rate-limit.module';
import { CspReportController } from './csp-report.controller';

@Module({
  imports: [RateLimitModule],
  controllers: [CspReportController],
})
export class CspModule {}
