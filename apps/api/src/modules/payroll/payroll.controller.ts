import { Body, Controller, Get, Inject, Param, Post, Put, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  createPayrollRunSchema,
  transitionPayrollStatusSchema,
  upsertStaffPayrollProfileSchema,
  type CreatePayrollRunInput,
  type TransitionPayrollStatusInput,
  type UpsertStaffPayrollProfileInput,
} from '@chick-city/shared';
import { CurrentUser, RequirePermissions } from '../../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedPrincipal } from '../../common/types/request-context';
import { PayrollService } from './payroll.service';

@Controller('payroll')
export class PayrollController {
  constructor(@Inject(PayrollService) private readonly payrollService: PayrollService) {}

  @Get()
  @RequirePermissions('expense:approve')
  async overview(@CurrentUser() principal: AuthenticatedPrincipal) {
    return this.payrollService.listOverview(principal);
  }

  @Put('profiles')
  @RequirePermissions('expense:approve')
  async upsertProfile(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(upsertStaffPayrollProfileSchema))
    body: UpsertStaffPayrollProfileInput,
    @Req() req: Request,
  ) {
    return this.payrollService.upsertProfile(principal, body, req.ip ?? null);
  }

  @Post('runs')
  @RequirePermissions('expense:approve')
  async createRun(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(createPayrollRunSchema)) body: CreatePayrollRunInput,
    @Req() req: Request,
  ) {
    return this.payrollService.createPayrollRun(principal, body, req.ip ?? null);
  }

  @Post('runs/:id/transition')
  @RequirePermissions('expense:approve')
  async transition(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(transitionPayrollStatusSchema)) body: TransitionPayrollStatusInput,
    @Req() req: Request,
  ) {
    return this.payrollService.transitionPayrollRun(principal, id, body, req.ip ?? null);
  }
}
