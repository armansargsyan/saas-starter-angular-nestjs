import { Module } from '@nestjs/common';
import { AccountEmailsModule } from '../account-emails/account-emails.module';
import { AccountModule } from '../account/account.module';
import { AdminModule } from '../admin/admin.module';
import { AuthModule } from '../auth/auth.module';
import { BillingModule } from '../billing/billing.module';
import { AppConfigModule } from '../config/app-config.module';
import { CspModule } from '../csp/csp.module';
import { DemoModule } from '../demo/demo.module';
import { FirebaseModule } from '../firebase/firebase.module';
import { HealthModule } from '../health/health.module';
import { LinksModule } from '../links/links.module';
import { TeamsModule } from '../teams/teams.module';
import { UsageModule } from '../usage/usage.module';

@Module({
  imports: [
    AppConfigModule,
    FirebaseModule,
    AuthModule,
    HealthModule,
    LinksModule,
    UsageModule,
    BillingModule,
    TeamsModule,
    AdminModule,
    AccountModule,
    AccountEmailsModule,
    DemoModule,
    CspModule,
  ],
})
export class AppModule {}
