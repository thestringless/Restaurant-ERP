import { Body, Controller, Get, Inject, Param, Patch, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  createMenuCategorySchema,
  createMenuItemSchema,
  toggleItemAvailabilitySchema,
  updateMenuItemSchema,
  type CreateMenuCategoryInput,
  type CreateMenuItemInput,
  type ToggleItemAvailabilityInput,
  type UpdateMenuItemInput,
} from '@chick-city/shared';
import { CurrentUser, RequirePermissions } from '../../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedPrincipal } from '../../common/types/request-context';
import { MenuService } from './menu.service';

@Controller('menu')
export class MenuController {
  constructor(@Inject(MenuService) private readonly menuService: MenuService) {}

  @Get()
  @RequirePermissions('branch:read')
  async getMenu(@CurrentUser() principal: AuthenticatedPrincipal) {
    return this.menuService.getBranchMenu(principal);
  }

  @Post('categories')
  @RequirePermissions('menu:manage')
  async createCategory(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(createMenuCategorySchema)) body: CreateMenuCategoryInput,
    @Req() req: Request,
  ) {
    const category = await this.menuService.createCategory(principal, body, req.ip ?? null);
    return { category };
  }

  @Post('items')
  @RequirePermissions('menu:manage')
  async createItem(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(createMenuItemSchema)) body: CreateMenuItemInput,
    @Req() req: Request,
  ) {
    const item = await this.menuService.createItem(principal, body, req.ip ?? null);
    return { item };
  }

  @Patch('items/:id')
  @RequirePermissions('menu:manage')
  async updateItem(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateMenuItemSchema)) body: UpdateMenuItemInput,
    @Req() req: Request,
  ) {
    const item = await this.menuService.updateItem(principal, id, body, req.ip ?? null);
    return { item };
  }

  @Patch('items/:id/availability')
  @RequirePermissions('pos:order:create')
  async toggleAvailability(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(toggleItemAvailabilitySchema)) body: ToggleItemAvailabilityInput,
    @Req() req: Request,
  ) {
    const item = await this.menuService.toggleAvailability(
      principal,
      id,
      body.isAvailable,
      req.ip ?? null,
    );
    return { item };
  }
}
