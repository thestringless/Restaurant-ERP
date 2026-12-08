import { Body, Controller, Get, Inject, Param, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  approvePurchaseOrderSchema,
  createGrnSchema,
  createPurchaseOrderSchema,
  createSupplierSchema,
  type ApprovePurchaseOrderInput,
  type CreateGrnInput,
  type CreatePurchaseOrderInput,
  type CreateSupplierInput,
} from '@chick-city/shared';
import { CurrentUser, RequirePermissions } from '../../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedPrincipal } from '../../common/types/request-context';
import { ProcurementService } from './procurement.service';

@Controller('procurement')
export class ProcurementController {
  constructor(
    @Inject(ProcurementService) private readonly procurementService: ProcurementService,
  ) {}

  @Get('suppliers')
  @RequirePermissions('inventory:read')
  async listSuppliers(@CurrentUser() principal: AuthenticatedPrincipal) {
    return this.procurementService.listSuppliers(principal);
  }

  @Post('suppliers')
  @RequirePermissions('po:create')
  async createSupplier(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(createSupplierSchema)) body: CreateSupplierInput,
    @Req() req: Request,
  ) {
    return this.procurementService.createSupplier(principal, body, req.ip ?? null);
  }

  @Get('purchase-orders')
  @RequirePermissions('inventory:read')
  async listPurchaseOrders(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Query('status') status?: string,
  ) {
    return this.procurementService.listPurchaseOrders(principal, {
      status: status?.trim() || undefined,
    });
  }

  @Post('purchase-orders')
  @RequirePermissions('po:create')
  async createPurchaseOrder(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(createPurchaseOrderSchema)) body: CreatePurchaseOrderInput,
    @Req() req: Request,
  ) {
    return this.procurementService.createPurchaseOrder(principal, body, req.ip ?? null);
  }

  @Post('purchase-orders/:id/review')
  @RequirePermissions('po:approve')
  async approvePurchaseOrder(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(approvePurchaseOrderSchema)) body: ApprovePurchaseOrderInput,
    @Req() req: Request,
  ) {
    return this.procurementService.approvePurchaseOrder(principal, id, body, req.ip ?? null);
  }

  @Get('grns')
  @RequirePermissions('inventory:read')
  async listGrns(@CurrentUser() principal: AuthenticatedPrincipal) {
    return this.procurementService.listGrns(principal);
  }

  @Post('grns')
  @RequirePermissions('po:create')
  async receiveGrn(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(createGrnSchema)) body: CreateGrnInput,
    @Req() req: Request,
  ) {
    return this.procurementService.receiveGrn(principal, body, req.ip ?? null);
  }
}
