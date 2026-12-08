import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { createPrinterConfigSchema, type CreatePrinterConfigInput } from '@chick-city/shared';
import { CurrentUser, RequirePermissions } from '../../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedPrincipal } from '../../common/types/request-context';
import { PrintersService } from './printers.service';

@Controller('printers')
export class PrintersController {
  constructor(@Inject(PrintersService) private readonly printersService: PrintersService) {}

  @Get()
  @RequirePermissions('branch:read')
  async list(@CurrentUser() principal: AuthenticatedPrincipal) {
    const printers = await this.printersService.listPrinters(principal);
    return { printers };
  }

  @Post()
  @RequirePermissions('terminal:manage')
  async create(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(createPrinterConfigSchema)) body: CreatePrinterConfigInput,
    @Req() req: Request,
  ) {
    const printer = await this.printersService.createPrinter(principal, body, req.ip ?? null);
    return { printer };
  }

  @Get('jobs')
  @RequirePermissions('branch:read')
  async listJobs(@CurrentUser() principal: AuthenticatedPrincipal) {
    const jobs = await this.printersService.listPrintJobs(principal);
    return { jobs };
  }

  @Post('jobs/:id/retry')
  @HttpCode(200)
  @RequirePermissions('pos:order:create')
  async retryJob(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id') id: string,
  ) {
    return this.printersService.dispatchJobToBridge(principal, id);
  }

  @Post(':id/test')
  @HttpCode(200)
  @RequirePermissions('terminal:manage')
  async testPrint(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id') id: string,
  ) {
    return this.printersService.sendTestPrint(principal, id);
  }
}
