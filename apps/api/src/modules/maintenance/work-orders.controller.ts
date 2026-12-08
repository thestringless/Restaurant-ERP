import { Body, Controller, Get, Inject, Param, Patch, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  createWorkOrderSchema,
  updateWorkOrderSchema,
  type CreateWorkOrderInput,
  type UpdateWorkOrderInput,
} from '@chick-city/shared';
import { CurrentUser, RequirePermissions } from '../../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedPrincipal } from '../../common/types/request-context';
import { MaintenanceService } from './maintenance.service';

@Controller('work-orders')
export class WorkOrdersController {
  constructor(
    @Inject(MaintenanceService) private readonly maintenanceService: MaintenanceService,
  ) {}

  @Get()
  @RequirePermissions('work_order:manage')
  async list(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Query('status') status?: string,
  ) {
    return this.maintenanceService.listWorkOrders(principal, {
      status: status?.trim() || undefined,
    });
  }

  @Post()
  @RequirePermissions('work_order:manage')
  async create(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(createWorkOrderSchema)) body: CreateWorkOrderInput,
    @Req() req: Request,
  ) {
    return this.maintenanceService.createWorkOrder(principal, body, req.ip ?? null);
  }

  @Patch(':id')
  @RequirePermissions('work_order:manage')
  async update(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateWorkOrderSchema)) body: UpdateWorkOrderInput,
    @Req() req: Request,
  ) {
    return this.maintenanceService.updateWorkOrder(principal, id, body, req.ip ?? null);
  }
}
