import { Body, Controller, Get, Inject, Param, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  createUtilityBillSchema,
  markUtilityBillPaidSchema,
  type CreateUtilityBillInput,
  type MarkUtilityBillPaidInput,
} from '@chick-city/shared';
import { CurrentUser, RequirePermissions } from '../../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedPrincipal } from '../../common/types/request-context';
import { ExpensesService } from './expenses.service';

@Controller('utilities')
export class UtilitiesController {
  constructor(@Inject(ExpensesService) private readonly expensesService: ExpensesService) {}

  @Get()
  @RequirePermissions('utility:manage')
  async list(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Query('utilityType') utilityType?: string,
    @Query('status') status?: string,
  ) {
    return this.expensesService.listUtilityBills(principal, {
      utilityType: utilityType?.trim() || undefined,
      status: status?.trim() || undefined,
    });
  }

  @Post()
  @RequirePermissions('utility:manage')
  async create(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(createUtilityBillSchema)) body: CreateUtilityBillInput,
    @Req() req: Request,
  ) {
    return this.expensesService.createUtilityBill(principal, body, req.ip ?? null);
  }

  @Post(':id/pay')
  @RequirePermissions('utility:manage')
  async markPaid(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(markUtilityBillPaidSchema)) body: MarkUtilityBillPaidInput,
    @Req() req: Request,
  ) {
    return this.expensesService.markUtilityBillPaid(principal, id, body, req.ip ?? null);
  }
}
