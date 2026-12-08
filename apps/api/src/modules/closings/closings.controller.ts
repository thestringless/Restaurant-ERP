import { Body, Controller, Get, Inject, Param, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  createDrawerExpenseSchema,
  reviewDailyClosingSchema,
  submitDailyClosingSchema,
  type CreateDrawerExpenseInput,
  type ReviewDailyClosingInput,
  type SubmitDailyClosingInput,
} from '@chick-city/shared';
import { CurrentUser, RequirePermissions } from '../../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedPrincipal } from '../../common/types/request-context';
import { ClosingsService } from './closings.service';

@Controller('closings')
export class ClosingsController {
  constructor(@Inject(ClosingsService) private readonly closingsService: ClosingsService) {}

  @Get()
  @RequirePermissions('report:sales:read')
  async overview(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Query('businessDate') businessDate?: string,
  ) {
    return this.closingsService.getClosingsOverview(principal, businessDate);
  }

  @Post('drawer-expenses')
  @RequirePermissions('closing:submit')
  async recordDrawerExpense(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(createDrawerExpenseSchema)) body: CreateDrawerExpenseInput,
    @Req() req: Request,
  ) {
    return this.closingsService.recordDrawerExpense(principal, body, req.ip ?? null);
  }

  @Post('submit')
  @RequirePermissions('closing:submit')
  async submitClosing(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(submitDailyClosingSchema)) body: SubmitDailyClosingInput,
    @Req() req: Request,
  ) {
    return this.closingsService.submitDailyClosing(principal, body, req.ip ?? null);
  }

  @Post(':id/review')
  @RequirePermissions('closing:approve')
  async reviewClosing(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(reviewDailyClosingSchema)) body: ReviewDailyClosingInput,
    @Req() req: Request,
  ) {
    return this.closingsService.reviewDailyClosing(principal, id, body, req.ip ?? null);
  }
}
