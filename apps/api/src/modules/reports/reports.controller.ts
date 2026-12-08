import { Controller, Get, Inject, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  reportDateRangeQuerySchema,
  type ReportDateRangeQuery,
} from '@chick-city/shared';
import { CurrentUser, RequirePermissions } from '../../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedPrincipal } from '../../common/types/request-context';
import { ReportsService } from './reports.service';

@Controller('reports')
export class ReportsController {
  constructor(@Inject(ReportsService) private readonly reportsService: ReportsService) {}

  @Get('executive-summary')
  @RequirePermissions('branch:read')
  async executiveSummary(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Query(new ZodValidationPipe(reportDateRangeQuerySchema)) query: ReportDateRangeQuery,
    @Req() req: Request,
  ) {
    // Default executive overview to TODAY when caller omits preset
    const effectiveQuery: ReportDateRangeQuery =
      typeof req.query.preset === 'string' ? query : { ...query, preset: 'TODAY' };
    return this.reportsService.getExecutiveSummary(principal, effectiveQuery);
  }

  @Get('sales-analytics')
  @RequirePermissions('report:sales:read')
  async salesAnalytics(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Query(new ZodValidationPipe(reportDateRangeQuerySchema)) query: ReportDateRangeQuery,
  ) {
    return this.reportsService.getSalesAnalytics(principal, query);
  }

  @Get('table-occupancy')
  @RequirePermissions('report:sales:read')
  async tableOccupancy(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Query(new ZodValidationPipe(reportDateRangeQuerySchema)) query: ReportDateRangeQuery,
  ) {
    return this.reportsService.getTableOccupancyReport(principal, query);
  }

  @Get('profit-loss')
  @RequirePermissions('report:pnl:read')
  async profitAndLoss(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Query(new ZodValidationPipe(reportDateRangeQuerySchema)) query: ReportDateRangeQuery,
  ) {
    return this.reportsService.getProfitAndLossReport(principal, query);
  }

  @Get('gst')
  @RequirePermissions('report:pnl:read')
  async gstReport(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Query(new ZodValidationPipe(reportDateRangeQuerySchema)) query: ReportDateRangeQuery,
    @Req() req: Request,
  ) {
    return this.reportsService.getGstReport(principal, query, req.ip ?? null);
  }
}
