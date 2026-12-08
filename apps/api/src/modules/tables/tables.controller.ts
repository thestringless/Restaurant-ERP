import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  createFloorSectionSchema,
  createFloorTableSchema,
  mergeTableSchema,
  seatTableSchema,
  transferTableSchema,
  updateFloorTableSchema,
  updateTableStatusSchema,
  type CreateFloorSectionInput,
  type CreateFloorTableInput,
  type MergeTableInput,
  type SeatTableInput,
  type TransferTableInput,
  type UpdateFloorTableInput,
  type UpdateTableStatusInput,
} from '@chick-city/shared';
import { CurrentUser, RequirePermissions } from '../../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedPrincipal } from '../../common/types/request-context';
import { TablesService } from './tables.service';

@Controller('tables')
export class TablesController {
  constructor(@Inject(TablesService) private readonly tablesService: TablesService) {}

  @Get()
  @RequirePermissions('branch:read')
  async overview(@CurrentUser() principal: AuthenticatedPrincipal) {
    return this.tablesService.getFloorOverview(principal);
  }

  @Post('sections')
  @RequirePermissions('table:manage')
  async createSection(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(createFloorSectionSchema)) body: CreateFloorSectionInput,
    @Req() req: Request,
  ) {
    const section = await this.tablesService.createSection(principal, body, req.ip ?? null);
    return { section };
  }

  @Post()
  @RequirePermissions('table:manage')
  async createTable(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(createFloorTableSchema)) body: CreateFloorTableInput,
    @Req() req: Request,
  ) {
    const table = await this.tablesService.createTable(principal, body, req.ip ?? null);
    return { table };
  }

  @Patch(':id')
  @RequirePermissions('table:manage')
  async updateTable(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateFloorTableSchema)) body: UpdateFloorTableInput,
  ) {
    const table = await this.tablesService.updateTable(principal, id, body);
    return { table };
  }

  @Post(':id/seat')
  @HttpCode(200)
  @RequirePermissions('pos:order:create')
  async seat(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(seatTableSchema)) body: SeatTableInput,
    @Req() req: Request,
  ) {
    const table = await this.tablesService.seatTable(principal, id, body, req.ip ?? null);
    return { table };
  }

  @Patch(':id/status')
  @RequirePermissions('pos:order:create')
  async updateStatus(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateTableStatusSchema)) body: UpdateTableStatusInput,
    @Req() req: Request,
  ) {
    const table = await this.tablesService.updateTableStatus(principal, id, body, req.ip ?? null);
    return { table };
  }

  @Post('transfer')
  @HttpCode(200)
  @RequirePermissions('pos:order:create')
  async transfer(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(transferTableSchema)) body: TransferTableInput,
    @Req() req: Request,
  ) {
    return this.tablesService.transferTable(principal, body, req.ip ?? null);
  }

  @Post('merge')
  @HttpCode(200)
  @RequirePermissions('pos:order:create')
  async merge(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(mergeTableSchema)) body: MergeTableInput,
    @Req() req: Request,
  ) {
    const table = await this.tablesService.mergeTables(principal, body, req.ip ?? null);
    return { table };
  }
}
