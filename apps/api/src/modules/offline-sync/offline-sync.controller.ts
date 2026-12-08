import { Body, Controller, Inject, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { offlineSyncBatchSchema, type OfflineSyncBatchInput } from '@chick-city/shared';
import { CurrentUser, RequirePermissions } from '../../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedPrincipal } from '../../common/types/request-context';
import { OfflineSyncService } from './offline-sync.service';

@Controller('offline-sync')
export class OfflineSyncController {
  constructor(
    @Inject(OfflineSyncService) private readonly offlineSyncService: OfflineSyncService,
  ) {}

  @Post('orders')
  @RequirePermissions('pos:order:create')
  async syncOrders(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(offlineSyncBatchSchema)) body: OfflineSyncBatchInput,
    @Req() req: Request,
  ) {
    return this.offlineSyncService.syncOrders(principal, body, req.ip ?? null);
  }
}
