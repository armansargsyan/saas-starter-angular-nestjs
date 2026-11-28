import { Module } from '@nestjs/common';
import { RateLimitModule } from '../common/rate-limit.module';
import { DemoController } from './demo.controller';
import { DemoService } from './demo.service';

@Module({
  imports: [RateLimitModule],
  controllers: [DemoController],
  providers: [DemoService],
})
export class DemoModule {}
