import { Module } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';
import { EmailQuota, FirestoreEmailQuota } from './email-quota';
import { createEmailSender, EmailSender } from './email-sender';

/**
 * Email plumbing shared by features: the daily allowance (every kind of
 * email counts) and the sender for account emails.
 */
@Module({
  providers: [
    { provide: EmailQuota, useClass: FirestoreEmailQuota },
    {
      provide: EmailSender,
      inject: [AppConfigService],
      useFactory: createEmailSender,
    },
  ],
  exports: [EmailQuota, EmailSender],
})
export class EmailModule {}
