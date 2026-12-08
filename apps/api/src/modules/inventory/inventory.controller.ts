import { Body, Controller, Get, Inject, Param, Patch, Post, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  createIngredientSchema,
  recordStockCountSchema,
  recordWastageSchema,
  updateIngredientSchema,
  upsertRecipeBomSchema,
  type CreateIngredientInput,
  type RecordStockCountInput,
  type RecordWastageInput,
  type UpdateIngredientInput,
  type UpsertRecipeBomInput,
} from '@chick-city/shared';
import { CurrentUser, RequirePermissions } from '../../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedPrincipal } from '../../common/types/request-context';
import { InventoryService } from './inventory.service';

@Controller('inventory')
export class InventoryController {
  constructor(
    @Inject(InventoryService) private readonly inventoryService: InventoryService,
  ) {}

  @Get()
  @RequirePermissions('inventory:read')
  async listInventory(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Query('category') category?: string,
    @Query('lowStockOnly') lowStockOnly?: string,
    @Query('search') search?: string,
  ) {
    return this.inventoryService.listInventory(principal, {
      category: category?.trim() || undefined,
      lowStockOnly: lowStockOnly === 'true',
      search: search?.trim() || undefined,
    });
  }

  @Post('ingredients')
  @RequirePermissions('inventory:adjust')
  async createIngredient(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(createIngredientSchema)) body: CreateIngredientInput,
    @Req() req: Request,
  ) {
    return this.inventoryService.createIngredient(principal, body, req.ip ?? null);
  }

  @Patch('ingredients/:id')
  @RequirePermissions('inventory:adjust')
  async updateIngredient(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateIngredientSchema)) body: UpdateIngredientInput,
    @Req() req: Request,
  ) {
    return this.inventoryService.updateIngredient(principal, id, body, req.ip ?? null);
  }

  @Get('ledger')
  @RequirePermissions('inventory:read')
  async listLedger(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Query('ingredientId') ingredientId?: string,
  ) {
    return this.inventoryService.listLedger(principal, ingredientId?.trim() || undefined);
  }

  @Get('recipes')
  @RequirePermissions('inventory:read')
  async listRecipes(@CurrentUser() principal: AuthenticatedPrincipal) {
    return this.inventoryService.listRecipes(principal);
  }

  @Put('recipes')
  @RequirePermissions('inventory:adjust')
  async upsertRecipeBom(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(upsertRecipeBomSchema)) body: UpsertRecipeBomInput,
    @Req() req: Request,
  ) {
    return this.inventoryService.upsertRecipeBom(principal, body, req.ip ?? null);
  }

  @Post('stock-count')
  @RequirePermissions('inventory:adjust')
  async recordStockCount(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(recordStockCountSchema)) body: RecordStockCountInput,
    @Req() req: Request,
  ) {
    return this.inventoryService.recordStockCount(principal, body, req.ip ?? null);
  }

  @Get('wastage')
  @RequirePermissions('inventory:read')
  async listWastage(@CurrentUser() principal: AuthenticatedPrincipal) {
    return this.inventoryService.listWastage(principal);
  }

  @Post('wastage')
  @RequirePermissions('inventory:adjust')
  async recordWastage(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(recordWastageSchema)) body: RecordWastageInput,
    @Req() req: Request,
  ) {
    return this.inventoryService.recordWastage(principal, body, req.ip ?? null);
  }
}
