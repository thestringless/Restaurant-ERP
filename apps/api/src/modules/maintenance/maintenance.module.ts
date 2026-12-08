import { Module } from '@nestjs/common';
import { EquipmentController } from './equipment.controller';
import { MaintenanceService } from './maintenance.service';
import { WorkOrdersController } from './work-orders.controller';

@Module({
  controllers: [EquipmentController, WorkOrdersController],
  providers: [MaintenanceService],
  exports: [MaintenanceService],
})
export class MaintenanceModule {}
