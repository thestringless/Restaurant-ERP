import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  updateKotStatusSchema,
  voidKotSchema,
  type UpdateKotStatusInput,
  type VoidKotInput,
} from '@chick-city/shared';
import { CurrentUser, RequirePermissions } from '../../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedPrincipal } from '../../common/types/request-context';
import { KotService } from './kot.service';

@Controller('kots')
export class KotController {
  constructor(@Inject(KotService) private readonly kotService: KotService) {}

  @Get()
  @RequirePermissions('kot:send')
  async list(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Query('station') station?: string,
    @Query('activeOnly') activeOnly?: string,
  ) {
    const kots = await this.kotService.listKots(principal, {
      station: station?.trim() || undefined,
      activeOnly: activeOnly === 'true',
    });
    return { kots };
  }

  @Patch(':id/status')
  @RequirePermissions('kot:send')
  async updateStatus(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateKotStatusSchema)) body: UpdateKotStatusInput,
    @Req() req: Request,
  ) {
    return this.kotService.updateStatus(principal, id, body, req.ip ?? null);
  }

  @Post(':id/void')
  @HttpCode(200)
  @RequirePermissions('pos:order:create')
  async voidKot(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(voidKotSchema)) body: VoidKotInput,
    @Req() req: Request,
  ) {
    return this.kotService.voidKot(principal, id, body, req.ip ?? null);
  }
}
