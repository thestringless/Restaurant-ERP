import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { OrdersModule } from '../orders/orders.module';
import { AggregatorOutboundClient } from './aggregator-outbound.client';
import { AggregatorsController, AggregatorsWebhookController } from './aggregators.controller';
import { AggregatorsService } from './aggregators.service';

@Module({
  imports: [OrdersModule, BillingModule],
  controllers: [AggregatorsWebhookController, AggregatorsController],
  providers: [AggregatorOutboundClient, AggregatorsService],
  exports: [AggregatorsService],
})
export class AggregatorsModule {}
