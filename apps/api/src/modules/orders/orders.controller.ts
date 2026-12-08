import { Body, Controller, Get, Inject, Param, Patch, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  addOrderItemsSchema,
  createOrderSchema,
  updateOrderStatusSchema,
  type AddOrderItemsInput,
  type CreateOrderInput,
  type UpdateOrderStatusInput,
} from '@chick-city/shared';
import { CurrentUser, RequirePermissions } from '../../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedPrincipal } from '../../common/types/request-context';
import { OrdersService } from './orders.service';

@Controller('orders')
export class OrdersController {
  constructor(@Inject(OrdersService) private readonly ordersService: OrdersService) {}

  @Get()
  @RequirePermissions('branch:read')
  async list(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Query('status') status?: string,
    @Query('channel') channel?: string,
    @Query('activeOnly') activeOnly?: string,
  ) {
    const orders = await this.ordersService.listOrders(principal, {
      status: status?.trim() || undefined,
      channel: channel?.trim() || undefined,
      activeOnly: activeOnly === 'true',
    });
    return { orders };
  }

  @Get(':id')
  @RequirePermissions('branch:read')
  async detail(@CurrentUser() principal: AuthenticatedPrincipal, @Param('id') id: string) {
    const order = await this.ordersService.getOrder(principal, id);
    return { order };
  }

  @Post()
  @RequirePermissions('pos:order:create')
  async create(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(createOrderSchema)) body: CreateOrderInput,
    @Req() req: Request,
  ) {
    return this.ordersService.createOrder(principal, body, req.ip ?? null);
  }

  @Post(':id/items')
  @RequirePermissions('pos:order:create')
  async addItems(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(addOrderItemsSchema)) body: AddOrderItemsInput,
    @Req() req: Request,
  ) {
    return this.ordersService.addItems(principal, id, body, req.ip ?? null);
  }

  @Patch(':id/status')
  @RequirePermissions('pos:order:create')
  async updateStatus(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateOrderStatusSchema)) body: UpdateOrderStatusInput,
    @Req() req: Request,
  ) {
    const order = await this.ordersService.updateStatus(principal, id, body, req.ip ?? null);
    return { order };
  }
}
