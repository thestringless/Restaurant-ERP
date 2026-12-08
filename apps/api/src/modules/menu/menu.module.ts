import { Module } from '@nestjs/common';
import { AggregatorsModule } from '../aggregators/aggregators.module';
import { MenuController } from './menu.controller';
import { MenuService } from './menu.service';

@Module({
  imports: [AggregatorsModule],
  controllers: [MenuController],
  providers: [MenuService],
})
export class MenuModule {}
