import { Body, Controller, Get, Inject, Param, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  createEquipmentAssetSchema,
  recordEquipmentServiceSchema,
  type CreateEquipmentAssetInput,
  type RecordEquipmentServiceInput,
} from '@chick-city/shared';
import { CurrentUser, RequirePermissions } from '../../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedPrincipal } from '../../common/types/request-context';
import { MaintenanceService } from './maintenance.service';

@Controller('equipment')
export class EquipmentController {
  constructor(
    @Inject(MaintenanceService) private readonly maintenanceService: MaintenanceService,
  ) {}

  @Get()
  @RequirePermissions('equipment:manage')
  async list(@CurrentUser() principal: AuthenticatedPrincipal) {
    return this.maintenanceService.listEquipment(principal);
  }

  @Post()
  @RequirePermissions('equipment:manage')
  async create(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(createEquipmentAssetSchema)) body: CreateEquipmentAssetInput,
    @Req() req: Request,
  ) {
    return this.maintenanceService.createEquipment(principal, body, req.ip ?? null);
  }

  @Post(':id/services')
  @RequirePermissions('equipment:manage')
  async recordService(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(recordEquipmentServiceSchema)) body: RecordEquipmentServiceInput,
    @Req() req: Request,
  ) {
    return this.maintenanceService.recordService(principal, id, body, req.ip ?? null);
  }
}
