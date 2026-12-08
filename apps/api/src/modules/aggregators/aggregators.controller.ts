import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  Query,
  type RawBodyRequest,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import {
  acceptAggregatorOrderSchema,
  rejectAggregatorOrderSchema,
  simulateAggregatorOrderSchema,
  syncMenuToAggregatorSchema,
  upsertAggregatorConfigSchema,
  upsertAggregatorMenuMappingSchema,
  type AcceptAggregatorOrderInput,
  type RejectAggregatorOrderInput,
  type SimulateAggregatorOrderInput,
  type SyncMenuToAggregatorInput,
  type UpsertAggregatorConfigInput,
  type UpsertAggregatorMenuMappingInput,
} from '@chick-city/shared';
import {
  CurrentUser,
  Public,
  RequirePermissions,
} from '../../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedPrincipal } from '../../common/types/request-context';
import { AggregatorsService } from './aggregators.service';

@Controller('webhooks/aggregators')
export class AggregatorsWebhookController {
  constructor(
    @Inject(AggregatorsService) private readonly aggregatorsService: AggregatorsService,
  ) {}

  @Public()
  @Post(':platform/:outletId')
  @HttpCode(200)
  async receiveWebhook(
    @Param('platform') platform: string,
    @Param('outletId') outletId: string,
    @Headers('x-aggregator-signature') signatureHeader: string | undefined,
    @Headers('x-aggregator-timestamp') timestampHeader: string | undefined,
    @Req() req: RawBodyRequest<Request>,
    @Body() body: unknown,
  ) {
    return this.aggregatorsService.ingestWebhook({
      platformParam: platform,
      externalOutletId: outletId,
      rawBody: req.rawBody,
      fallbackBody: body,
      signatureHeader,
      timestampHeader,
      ipAddress: req.ip ?? null,
    });
  }
}

@Controller('aggregators')
export class AggregatorsController {
  constructor(
    @Inject(AggregatorsService) private readonly aggregatorsService: AggregatorsService,
  ) {}

  @Get('overview')
  @RequirePermissions('aggregator:manage')
  async overview(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Query('platform') platform?: string,
    @Query('status') status?: string,
  ) {
    return this.aggregatorsService.getOverview(principal, { platform, status });
  }

  @Put('configs/:platform')
  @RequirePermissions('aggregator:manage')
  async upsertConfig(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('platform') platform: string,
    @Body(new ZodValidationPipe(upsertAggregatorConfigSchema)) body: UpsertAggregatorConfigInput,
    @Req() req: Request,
  ) {
    const config = await this.aggregatorsService.upsertConfig(
      principal,
      platform,
      body,
      req.ip ?? null,
    );
    return { config };
  }

  @Put('menu-mappings')
  @RequirePermissions('aggregator:manage')
  async upsertMenuMapping(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(upsertAggregatorMenuMappingSchema))
    body: UpsertAggregatorMenuMappingInput,
    @Req() req: Request,
  ) {
    const mapping = await this.aggregatorsService.upsertMenuMapping(
      principal,
      body,
      req.ip ?? null,
    );
    return { mapping };
  }

  @Delete('menu-mappings/:id')
  @RequirePermissions('aggregator:manage')
  async deleteMenuMapping(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id') id: string,
    @Req() req: Request,
  ) {
    return this.aggregatorsService.deleteMenuMapping(principal, id, req.ip ?? null);
  }

  @Post('menu-sync')
  @RequirePermissions('aggregator:manage')
  @HttpCode(200)
  async syncMenu(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(syncMenuToAggregatorSchema)) body: SyncMenuToAggregatorInput,
    @Req() req: Request,
  ) {
    return this.aggregatorsService.syncMenuCatalog(principal, body.platform, req.ip ?? null);
  }

  @Post('orders/:id/accept')
  @RequirePermissions('aggregator:manage')
  @HttpCode(200)
  async acceptOrder(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(acceptAggregatorOrderSchema)) body: AcceptAggregatorOrderInput,
    @Req() req: Request,
  ) {
    return this.aggregatorsService.acceptOrder(principal, id, body, req.ip ?? null);
  }

  @Post('orders/:id/reject')
  @RequirePermissions('aggregator:manage')
  @HttpCode(200)
  async rejectOrder(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(rejectAggregatorOrderSchema)) body: RejectAggregatorOrderInput,
    @Req() req: Request,
  ) {
    return this.aggregatorsService.rejectOrder(principal, id, body, req.ip ?? null);
  }

  @Post('orders/:id/ready')
  @RequirePermissions('aggregator:manage')
  @HttpCode(200)
  async markReady(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id') id: string,
    @Req() req: Request,
  ) {
    return this.aggregatorsService.markReady(principal, id, req.ip ?? null);
  }

  @Post('orders/:id/handover')
  @RequirePermissions('aggregator:manage')
  @HttpCode(200)
  async handoverOrder(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id') id: string,
    @Req() req: Request,
  ) {
    return this.aggregatorsService.handoverOrder(principal, id, req.ip ?? null);
  }

  @Post('sandbox/simulate-order')
  @RequirePermissions('aggregator:manage')
  @HttpCode(200)
  async simulateOrder(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(simulateAggregatorOrderSchema)) body: SimulateAggregatorOrderInput,
    @Req() req: Request,
  ) {
    return this.aggregatorsService.simulateIncomingOrder(principal, body, req.ip ?? null);
  }
}
