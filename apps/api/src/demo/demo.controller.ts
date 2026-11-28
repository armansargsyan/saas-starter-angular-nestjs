import { Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import type {
  DemoSignInResponse,
  DemoStatusResponse,
} from '@saas-starter/shared';
import { Public } from '../auth/decorators';
import { onlyLimit } from '../common/only-limit.decorator';
import { UserThrottlerGuard } from '../common/user-throttler.guard';
import { DemoService } from './demo.service';

@Public()
@Controller('auth/demo')
export class DemoController {
  constructor(private readonly demo: DemoService) {}

  /** Whether to offer the demo (the web app hides the button otherwise). */
  @Get()
  status(): DemoStatusResponse {
    return this.demo.status();
  }

  /** No body: always the demo account, never a uid from the client. */
  @Post()
  @HttpCode(200)
  @UseGuards(UserThrottlerGuard)
  @onlyLimit('demo')
  signIn(): Promise<DemoSignInResponse> {
    return this.demo.signIn();
  }
}
