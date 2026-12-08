import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { ExpensesController } from './expenses.controller';
import { ExpensesService } from './expenses.service';
import { UtilitiesController } from './utilities.controller';

@Module({
  imports: [BillingModule],
  controllers: [ExpensesController, UtilitiesController],
  providers: [ExpensesService],
  exports: [ExpensesService],
})
export class ExpensesModule {}
