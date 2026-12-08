import { Controller, Get, Inject, Post, Query } from '@nestjs/common';
import { CurrentUser, RequirePermissions } from '../../common/decorators/auth.decorators';
import type { AuthenticatedPrincipal } from '../../common/types/request-context';
import { AuditService } from './audit.service';

@Controller('audit-logs')
export class AuditController {
  constructor(@Inject(AuditService) private readonly auditService: AuditService) {}

  @Get()
  @RequirePermissions('audit:read')
  async list(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Query('action') action?: string,
    @Query('entityType') entityType?: string,
    @Query('branchId') branchId?: string,
    @Query('limit') limit?: string,
  ) {
    const parsedLimit = limit ? Number(limit) : undefined;
    const items = await this.auditService.listLogs(principal, {
      action: action?.trim() || undefined,
      entityType: entityType?.trim() || undefined,
      branchId: branchId?.trim() || undefined,
      limit: Number.isFinite(parsedLimit) ? parsedLimit : undefined,
    });
    return { items };
  }

  @Post('verify')
  @RequirePermissions('audit:verify')
  async verify(@CurrentUser() principal: AuthenticatedPrincipal) {
    return this.auditService.verifyOrgChain(principal);
  }
}
