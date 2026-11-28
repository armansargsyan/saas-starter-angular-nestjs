import {
  Body,
  Controller,
  HttpCode,
  Logger,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Public } from '../auth/decorators';
import { onlyLimit } from '../common/only-limit.decorator';
import { UserThrottlerGuard } from '../common/user-throttler.guard';
import { parseCspReports } from './csp-report';

/**
 * Receives CSP violation reports from browsers (public, per-IP limited) and
 * logs a sanitized summary to Cloud Logging. 204 for everything, valid or
 * not (see configureApp for bodies that never reach here), except 429 when
 * throttled: a reporter learns nothing from the response.
 */
@Public()
@Controller('csp-report')
export class CspReportController {
  private readonly logger = new Logger('CSP');

  @Post()
  @HttpCode(204)
  @UseGuards(UserThrottlerGuard)
  @onlyLimit('cspReport')
  report(@Body() body: unknown): void {
    for (const violation of parseCspReports(body)) {
      this.logger.warn(JSON.stringify({ cspViolation: violation }));
    }
  }
}
