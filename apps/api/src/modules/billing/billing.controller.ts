import { Body, Controller, Get, Inject, Param, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  createCreditNoteSchema,
  createInvoiceSchema,
  recordPaymentsSchema,
  type CreateCreditNoteInput,
  type CreateInvoiceInput,
  type RecordPaymentsInput,
} from '@chick-city/shared';
import { CurrentUser, RequirePermissions } from '../../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedPrincipal } from '../../common/types/request-context';
import { BillingService } from './billing.service';

@Controller('billing')
export class BillingController {
  constructor(@Inject(BillingService) private readonly billingService: BillingService) {}

  @Get('invoices')
  @RequirePermissions('report:sales:read')
  async listInvoices(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Query('status') status?: string,
    @Query('search') search?: string,
  ) {
    const invoices = await this.billingService.listInvoices(principal, {
      status: status?.trim() || undefined,
      search: search?.trim() || undefined,
    });
    return { invoices };
  }

  @Get('invoices/:id')
  @RequirePermissions('report:sales:read')
  async getInvoice(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id') id: string,
  ) {
    const invoice = await this.billingService.getInvoice(principal, id);
    return { invoice };
  }

  @Post('invoices')
  @RequirePermissions('invoice:create')
  async createInvoice(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(createInvoiceSchema)) body: CreateInvoiceInput,
    @Req() req: Request,
  ) {
    return this.billingService.createInvoice(principal, body, req.ip ?? null);
  }

  @Post('invoices/:id/payments')
  @RequirePermissions('invoice:create')
  async recordPayments(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(recordPaymentsSchema)) body: RecordPaymentsInput,
    @Req() req: Request,
  ) {
    return this.billingService.recordPayments(principal, id, body, req.ip ?? null);
  }

  @Post('invoices/:id/reprint')
  @RequirePermissions('invoice:create')
  async reprintInvoice(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('id') id: string,
    @Req() req: Request,
  ) {
    return this.billingService.reprintInvoice(principal, id, req.ip ?? null);
  }

  @Get('credit-notes')
  @RequirePermissions('report:sales:read')
  async listCreditNotes(@CurrentUser() principal: AuthenticatedPrincipal) {
    const creditNotes = await this.billingService.listCreditNotes(principal);
    return { creditNotes };
  }

  @Post('credit-notes')
  @RequirePermissions('invoice:create')
  async createCreditNote(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(createCreditNoteSchema)) body: CreateCreditNoteInput,
    @Req() req: Request,
  ) {
    return this.billingService.createCreditNote(principal, body, req.ip ?? null);
  }
}
