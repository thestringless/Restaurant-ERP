import { Module } from '@nestjs/common';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';
import { PinOverrideService } from './pin-override.service';

@Module({
  controllers: [BillingController],
  providers: [BillingService, PinOverrideService],
  exports: [BillingService, PinOverrideService],
})
export class BillingModule {}
