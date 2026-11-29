import { Module } from '@nestjs/common';
import { Clock } from '../common/clock';
import { RateLimitModule } from '../common/rate-limit.module';
import { EmailModule } from '../email/email.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { AppConfigService } from '../config/app-config.service';
import {
  InviteMailer,
  NoopInviteMailer,
  ResendInviteMailer,
} from './invite.mailer';
import { InvitesController } from './invites.controller';
import { TeamsController } from './teams.controller';
import { FirestoreTeamsRepository, TeamsRepository } from './teams.repository';
import { TeamsService } from './teams.service';

/** Resend when both email settings are configured, else no emails. */
export function createInviteMailer(
  config: Pick<AppConfigService, 'email'>,
): InviteMailer {
  const email = config.email;
  return email ? new ResendInviteMailer(email) : new NoopInviteMailer();
}

@Module({
  imports: [WorkspacesModule, RateLimitModule, EmailModule],
  controllers: [TeamsController, InvitesController],
  providers: [
    TeamsService,
    Clock,
    { provide: TeamsRepository, useClass: FirestoreTeamsRepository },
    {
      provide: InviteMailer,
      inject: [AppConfigService],
      useFactory: createInviteMailer,
    },
  ],
})
export class TeamsModule {}
