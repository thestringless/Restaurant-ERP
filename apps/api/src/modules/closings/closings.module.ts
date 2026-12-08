import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { ClosingsController } from './closings.controller';
import { ClosingsService } from './closings.service';

@Module({
  imports: [BillingModule],
  controllers: [ClosingsController],
  providers: [ClosingsService],
  exports: [ClosingsService],
})
export class ClosingsModule {}
