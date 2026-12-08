import { Body, Controller, Get, Inject, Param, Patch, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  createBranchSchema,
  updateBranchSchema,
  type CreateBranchInput,
  type UpdateBranchInput,
} from '@chick-city/shared';
import { CurrentUser, RequirePermissions } from '../../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedPrincipal } from '../../common/types/request-context';
import { BranchesService } from './branches.service';

@Controller('branches')
export class BranchesController {
  constructor(@Inject(BranchesService) private readonly branchesService: BranchesService) {}

  @Get()
  @RequirePermissions('branch:read')
  async list(@CurrentUser() principal: AuthenticatedPrincipal) {
    const branches = await this.branchesService.listBranches(principal);
    return { branches };
  }

  @Post()
  @RequirePermissions('branch:manage')
  async create(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(createBranchSchema)) body: CreateBranchInput,
    @Req() req: Request,
  ) {
    const branch = await this.branchesService.createBranch(principal, body, req.ip ?? null);
    return { branch };
  }

  @Patch(':id')
  @RequirePermissions('branch:manage')
  async update(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateBranchSchema)) body: UpdateBranchInput,
    @Req() req: Request,
  ) {
    const branch = await this.branchesService.updateBranch(principal, id, body, req.ip ?? null);
    return { branch };
  }
}
