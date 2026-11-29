import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import {
  type PasswordResetEmailResponse,
  passwordResetEmailSchema,
  type VerificationEmailResponse,
} from '@saas-starter/shared';
import type { z } from 'zod';
import type { AuthUser } from '../auth/auth-user';
import { CurrentUser, Public } from '../auth/decorators';
import { onlyLimit } from '../common/only-limit.decorator';
import { UserThrottlerGuard } from '../common/user-throttler.guard';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AccountEmailsService } from './account-emails.service';

@Controller('auth')
export class AccountEmailsController {
  constructor(private readonly emails: AccountEmailsService) {}

  /** Emails the signed-in user a verification link. */
  @Post('verification-email')
  @HttpCode(200)
  @UseGuards(UserThrottlerGuard)
  @onlyLimit('accountEmails')
  verification(
    @CurrentUser() user: AuthUser,
  ): Promise<VerificationEmailResponse> {
    return this.emails.sendVerification(user);
  }

  /** Emails a password-reset link, if the address has an account. */
  @Public()
  @Post('password-reset-email')
  @HttpCode(200)
  @UseGuards(UserThrottlerGuard)
  @onlyLimit('accountEmails')
  passwordReset(
    @Body(new ZodValidationPipe(passwordResetEmailSchema))
    body: z.output<typeof passwordResetEmailSchema>,
  ): Promise<PasswordResetEmailResponse> {
    return this.emails.sendPasswordReset(body.email);
  }
}
