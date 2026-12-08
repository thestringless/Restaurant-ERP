import { Body, Controller, Get, Inject, Param, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  createOperatingExpenseSchema,
  reviewOperatingExpenseSchema,
  type CreateOperatingExpenseInput,
  type ReviewOperatingExpenseInput,
} from '@chick-city/shared';
import { CurrentUser, RequirePermissions } from '../../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedPrincipal } from '../../common/types/request-context';
import { ExpensesService } from './expenses.service';

@Controller('expenses')
export class ExpensesController {
  constructor(@Inject(ExpensesService) private readonly expensesService: ExpensesService) {}

  @Get()
  @RequirePermissions('expense:create')
  async list(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Query('status') status?: string,
    @Query('category') category?: string,
  ) {
    return this.expensesService.listExpenses(principal, {
      status: status?.trim() || undefined,
      category: category?.trim() || undefined,
    });
  }

  @Post()
  @RequirePermissions('expense:create')
  async create(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(createOperatingExpenseSchema)) body: CreateOperatingExpenseInput,
    @Req() req: Request,
  ) {
    return this.expensesService.createExpense(principal, body, req.ip ?? null);
  }

  @Post(':id/review')
  @RequirePermissions('expense:approve')
  async review(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(reviewOperatingExpenseSchema)) body: ReviewOperatingExpenseInput,
    @Req() req: Request,
  ) {
    return this.expensesService.reviewExpense(principal, id, body, req.ip ?? null);
  }
}
