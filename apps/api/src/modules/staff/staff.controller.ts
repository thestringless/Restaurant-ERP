import { Body, Controller, Get, Inject, Param, Patch, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  createStaffSchema,
  updateStaffStatusSchema,
  type CreateStaffInput,
  type UpdateStaffStatusInput,
} from '@chick-city/shared';
import { CurrentUser, RequirePermissions } from '../../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedPrincipal } from '../../common/types/request-context';
import { StaffService } from './staff.service';

@Controller('staff')
export class StaffController {
  constructor(@Inject(StaffService) private readonly staffService: StaffService) {}

  @Get()
  @RequirePermissions('staff:read')
  async list(@CurrentUser() principal: AuthenticatedPrincipal) {
    const staff = await this.staffService.listStaff(principal);
    return { staff };
  }

  @Post()
  @RequirePermissions('staff:manage')
  async create(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(createStaffSchema)) body: CreateStaffInput,
    @Req() req: Request,
  ) {
    const staffMember = await this.staffService.createStaff(principal, body, req.ip ?? null);
    return { staffMember };
  }

  @Patch(':id/status')
  @RequirePermissions('staff:manage')
  async updateStatus(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateStaffStatusSchema)) body: UpdateStaffStatusInput,
    @Req() req: Request,
  ) {
    return this.staffService.updateStaffStatus(principal, id, body, req.ip ?? null);
  }
}
