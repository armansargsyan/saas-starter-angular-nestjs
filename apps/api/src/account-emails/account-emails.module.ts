import { Module } from '@nestjs/common';
import { Clock } from '../common/clock';
import { RateLimitModule } from '../common/rate-limit.module';
import { EmailModule } from '../email/email.module';
import { AccountEmailsController } from './account-emails.controller';
import {
  AccountEmailsService,
  DEFAULT_RESET_RESPONSE_FLOOR_MS,
  RESET_RESPONSE_FLOOR_MS,
} from './account-emails.service';

@Module({
  imports: [EmailModule, RateLimitModule],
  controllers: [AccountEmailsController],
  providers: [
    AccountEmailsService,
    Clock,
    {
      provide: RESET_RESPONSE_FLOOR_MS,
      useValue: DEFAULT_RESET_RESPONSE_FLOOR_MS,
    },
  ],
})
export class AccountEmailsModule {}
