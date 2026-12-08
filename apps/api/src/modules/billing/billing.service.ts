import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CreditNoteType,
  InvoiceStatus,
  OrderStatus,
  PaymentMethod,
  PrintJobStatus,
  Prisma,
  Role,
  TableStatus,
  withTenantContext,
} from '@chick-city/database';
import {
  calculateGstBreakdown,
  evaluateAbacPolicy,
  getIndianFinancialYearCode,
  type CreateCreditNoteInput,
  type CreateInvoiceInput,
  type RecordPaymentsInput,
} from '@chick-city/shared';
import {
  blindIndexPhone,
  decryptSecretEnvelope,
  encryptSecretEnvelope,
  maskPhoneNumber,
  type SecretEnvelope,
} from '@chick-city/shared/crypto';
import type { AuthenticatedPrincipal } from '../../common/types/request-context';
import { env } from '../../config/env';
import { PrismaService } from '../../prisma/prisma.module';
import { AuditService } from '../audit/audit.service';
import { releaseTableOnOrderClose } from '../orders/table-lifecycle.helper';
import { buildGstInvoiceEscPos } from '../printers/escpos-formatter';
import { PrintersService } from '../printers/printers.service';
import { RealtimeGateway } from '../realtime/realtime.module';
import { PinOverrideService } from './pin-override.service';

interface SlabSummary {
  gstRateBps: number;
  grossPaise: number;
  discountPaise: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
}

@Injectable()
export class BillingService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(PrintersService) private readonly printersService: PrintersService,
    @Inject(RealtimeGateway) private readonly realtime: RealtimeGateway,
    @Inject(PinOverrideService) private readonly pinOverride: PinOverrideService,
  ) {}

  private maskInvoiceCustomerPhone(encryptedJson: unknown): string | null {
    if (!encryptedJson) return null;
    try {
      const plain = decryptSecretEnvelope(
        encryptedJson as SecretEnvelope,
        env.masterEncryptionKey,
      );
      return maskPhoneNumber(plain);
    } catch {
      return null;
    }
  }

  private formatInvoiceSummary<
    T extends {
      customerPhoneEncrypted: unknown;
      issuedByUser?: { id: string; fullName: string };
      order?: { id: string; orderNumber: string; channel: string; table?: { code: string } | null };
      payments?: Array<unknown>;
      creditNotes?: Array<unknown>;
    },
  >(inv: T) {
    const { customerPhoneEncrypted, ...rest } = inv;
    return {
      ...rest,
      maskedCustomerPhone: this.maskInvoiceCustomerPhone(customerPhoneEncrypted),
    };
  }

  async listInvoices(
    principal: AuthenticatedPrincipal,
    filters: { status?: string; search?: string },
  ) {
    return withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const invoices = await tx.invoice.findMany({
          where: {
            branchId: principal.activeBranchId,
            ...(filters.status ? { status: filters.status as InvoiceStatus } : {}),
            ...(filters.search
              ? {
                  OR: [
                    { invoiceNumber: { contains: filters.search, mode: 'insensitive' } },
                    { customerName: { contains: filters.search, mode: 'insensitive' } },
                    { order: { orderNumber: { contains: filters.search, mode: 'insensitive' } } },
                  ],
                }
              : {}),
          },
          include: {
            order: {
              select: {
                id: true,
                orderNumber: true,
                channel: true,
                table: { select: { id: true, code: true } },
              },
            },
            issuedByUser: { select: { id: true, fullName: true } },
            payments: {
              include: { receivedByUser: { select: { id: true, fullName: true } } },
              orderBy: { receivedAt: 'asc' },
            },
            creditNotes: {
              include: {
                issuedByUser: { select: { id: true, fullName: true } },
                approvedByUser: { select: { id: true, fullName: true } },
              },
              orderBy: { issuedAt: 'asc' },
            },
          },
          orderBy: { issuedAt: 'desc' },
          take: 100,
        });

        return invoices.map((inv) => this.formatInvoiceSummary(inv));
      },
    );
  }

  async getInvoice(principal: AuthenticatedPrincipal, invoiceId: string) {
    return withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const invoice = await tx.invoice.findUnique({
          where: { id: invoiceId },
          include: {
            branch: {
              select: {
                id: true,
                code: true,
                name: true,
                address: true,
                city: true,
                state: true,
                gstin: true,
                fssaiLicense: true,
              },
            },
            organization: { select: { id: true, name: true, gstLegalName: true } },
            order: {
              select: {
                id: true,
                orderNumber: true,
                channel: true,
                table: { select: { id: true, code: true } },
              },
            },
            issuedByUser: { select: { id: true, fullName: true } },
            payments: {
              include: { receivedByUser: { select: { id: true, fullName: true } } },
              orderBy: { receivedAt: 'asc' },
            },
            creditNotes: {
              include: {
                issuedByUser: { select: { id: true, fullName: true } },
                approvedByUser: { select: { id: true, fullName: true } },
              },
              orderBy: { issuedAt: 'asc' },
            },
          },
        });

        if (!invoice || invoice.branchId !== principal.activeBranchId) {
          throw new NotFoundException('Invoice not found.');
        }

        return this.formatInvoiceSummary(invoice);
      },
    );
  }

  async createInvoice(
    principal: AuthenticatedPrincipal,
    input: CreateInvoiceInput,
    ipAddress: string | null,
  ) {
    // 1) Read order preview & validate ABAC / PIN BEFORE acquiring billing lock
    const preCheck = await withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const order = await tx.order.findUnique({
          where: { id: input.orderId },
          include: { items: { where: { isVoided: false } } },
        });
        if (!order || order.branchId !== principal.activeBranchId) {
          throw new NotFoundException('Order not found in active branch.');
        }
        if (order.status === OrderStatus.CANCELLED) {
          throw new BadRequestException('Cannot generate an invoice for a cancelled order.');
        }
        if (order.items.length === 0) {
          throw new BadRequestException('Order has no active items to bill.');
        }
        const grossSubtotal = order.items.reduce((acc, i) => acc + i.lineSubtotalPaise, 0);
        return { orderId: order.id, grossSubtotal };
      },
    );

    if (input.discountPaise > preCheck.grossSubtotal) {
      throw new BadRequestException('Discount cannot exceed the order subtotal.');
    }

    const overrideApprover = await this.pinOverride.verifyManagerPin({
      principal,
      managerPin: input.managerPin,
      actionContext: 'POS invoice discount override',
      entityType: 'Order',
      entityId: input.orderId,
      ipAddress,
    });

    if (input.discountPaise > 0) {
      const discountBps = Math.round((input.discountPaise * 10_000) / preCheck.grossSubtotal);
      const abac = evaluateAbacPolicy({
        policy: 'POS_DISCOUNT',
        role: principal.activeRole as Role,
        discountBps,
        hasManagerPinOverride: Boolean(overrideApprover),
      });

      if (!abac.allowed) {
        await this.pinOverride.recordAbacDenial({
          principal,
          action: 'ABAC_DISCOUNT_DENIED',
          entityType: 'Order',
          entityId: input.orderId,
          reason: abac.reason,
          metadata: { discountPaise: input.discountPaise, discountBps },
          ipAddress,
        });
        throw new ForbiddenException(abac.reason);
      }
    }

    // 2) Generate sequential gap-free GST invoice inside tenant transaction
    const created = await withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        await tx.$executeRaw`SELECT id FROM orders WHERE id = ${input.orderId} FOR UPDATE`;

        const order = await tx.order.findUnique({
          where: { id: input.orderId },
          include: {
            organization: true,
            branch: true,
            table: { select: { id: true, code: true, status: true } },
            items: { where: { isVoided: false }, orderBy: { createdAt: 'asc' } },
          },
        });
        if (!order || order.branchId !== principal.activeBranchId) {
          throw new NotFoundException('Order not found in active branch.');
        }

        const existingActiveInvoice = await tx.invoice.findFirst({
          where: { orderId: order.id, status: { not: InvoiceStatus.VOIDED } },
        });
        if (existingActiveInvoice) {
          throw new ConflictException(
            `Order ${order.orderNumber} already has active invoice ${existingActiveInvoice.invoiceNumber}.`,
          );
        }

        const subtotalPaise = order.items.reduce((acc, item) => acc + item.lineSubtotalPaise, 0);
        if (input.discountPaise > subtotalPaise) {
          throw new BadRequestException('Discount cannot exceed subtotal.');
        }

        // Group items by GST slab and distribute discount proportionally
        const slabTotals = new Map<number, number>();
        for (const item of order.items) {
          slabTotals.set(item.gstRateBps, (slabTotals.get(item.gstRateBps) ?? 0) + item.lineSubtotalPaise);
        }

        const orderedSlabs = Array.from(slabTotals.entries()).sort((a, b) => b[1] - a[1]);
        const slabDiscounts = new Map<number, number>();
        let allocatedDiscount = 0;

        for (const [rateBps, slabGross] of orderedSlabs) {
          const share = Math.floor((slabGross * input.discountPaise) / subtotalPaise);
          slabDiscounts.set(rateBps, share);
          allocatedDiscount += share;
        }
        const discountRemainder = input.discountPaise - allocatedDiscount;
        if (discountRemainder > 0 && orderedSlabs.length > 0) {
          const largestRate = orderedSlabs[0]![0];
          slabDiscounts.set(largestRate, (slabDiscounts.get(largestRate) ?? 0) + discountRemainder);
        }

        const gstSummary: SlabSummary[] = [];
        let taxablePaise = 0;
        let cgstPaise = 0;
        let sgstPaise = 0;
        let igstPaise = 0;

        for (const [rateBps, grossPaise] of orderedSlabs) {
          const slabDiscount = slabDiscounts.get(rateBps) ?? 0;
          const slabTaxable = grossPaise - slabDiscount;
          const gst = calculateGstBreakdown({
            taxablePaise: slabTaxable,
            gstRateBps: rateBps,
            isInterState: input.isInterState,
            roundToNearestRupee: false,
          });
          taxablePaise += gst.taxablePaise;
          cgstPaise += gst.cgstPaise;
          sgstPaise += gst.sgstPaise;
          igstPaise += gst.igstPaise;
          gstSummary.push({
            gstRateBps: rateBps,
            grossPaise,
            discountPaise: slabDiscount,
            taxablePaise: gst.taxablePaise,
            cgstPaise: gst.cgstPaise,
            sgstPaise: gst.sgstPaise,
            igstPaise: gst.igstPaise,
          });
        }

        const totalTaxPaise = cgstPaise + sgstPaise + igstPaise;
        const grandTotalPaise = taxablePaise + totalTaxPaise;
        const payablePaise = input.roundToNearestRupee
          ? Math.round(grandTotalPaise / 100) * 100
          : grandTotalPaise;
        const roundOffPaise = payablePaise - grandTotalPaise;

        const now = new Date();
        const financialYear = getIndianFinancialYearCode(now);

        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`inv_seq:${order.branchId}:${financialYear}`}))`;
        const sequence = await tx.invoiceSequence.upsert({
          where: {
            branchId_financialYear: { branchId: order.branchId, financialYear },
          },
          create: {
            organizationId: principal.organizationId,
            branchId: order.branchId,
            financialYear,
            lastNumber: 1,
          },
          update: { lastNumber: { increment: 1 } },
        });
        const invoiceNumber = `INV/${order.branch.code}/${financialYear}/${String(sequence.lastNumber).padStart(5, '0')}`;

        const rawPhone = input.customerPhone?.trim() || null;
        const customerPhoneEncrypted = rawPhone
          ? (encryptSecretEnvelope(rawPhone, env.masterEncryptionKey) as unknown as Prisma.InputJsonValue)
          : order.customerPhoneEncrypted ?? undefined;
        const customerPhoneBlindIndex = rawPhone
          ? blindIndexPhone(rawPhone, env.piiBlindIndexKey)
          : order.customerPhoneBlindIndex ?? undefined;

        const lineItemsSnapshot = order.items.map((item) => ({
          orderItemId: item.id,
          menuItemId: item.menuItemId,
          itemName: item.itemName,
          variantName: item.variantName,
          quantity: item.quantity,
          unitPricePaise: item.unitPricePaise,
          modifiersTotalPaise: item.modifiersTotalPaise,
          lineSubtotalPaise: item.lineSubtotalPaise,
          gstRateBps: item.gstRateBps,
        }));

        const invoice = await tx.invoice.create({
          data: {
            organizationId: principal.organizationId,
            branchId: order.branchId,
            orderId: order.id,
            invoiceNumber,
            financialYear,
            status: payablePaise === 0 ? InvoiceStatus.PAID : InvoiceStatus.ISSUED,
            subtotalPaise,
            discountPaise: input.discountPaise,
            discountReason: input.discountReason?.trim() || null,
            taxablePaise,
            cgstPaise,
            sgstPaise,
            igstPaise,
            totalTaxPaise,
            roundOffPaise,
            grandTotalPaise,
            payablePaise,
            paidPaise: 0,
            refundedPaise: 0,
            isInterState: input.isInterState,
            customerName: input.customerName?.trim() || order.customerName || null,
            ...(customerPhoneEncrypted ? { customerPhoneEncrypted } : {}),
            ...(customerPhoneBlindIndex ? { customerPhoneBlindIndex } : {}),
            customerGstin: input.customerGstin ?? null,
            gstSummaryJson: gstSummary as unknown as Prisma.InputJsonValue,
            lineItemsSnapshotJson: lineItemsSnapshot as unknown as Prisma.InputJsonValue,
            notes: input.notes?.trim() || null,
            issuedByUserId: principal.userId,
            issuedAt: now,
          },
          include: {
            order: {
              select: {
                id: true,
                orderNumber: true,
                channel: true,
                table: { select: { id: true, code: true } },
              },
            },
            issuedByUser: { select: { id: true, fullName: true } },
            payments: true,
            creditNotes: true,
          },
        });

        if (order.tableId && order.table?.status !== TableStatus.CLEANING) {
          await tx.floorTable.update({
            where: { id: order.tableId },
            data: { status: TableStatus.BILL_PRINTED },
          });
          await tx.tableOccupancySession.updateMany({
            where: { orderId: order.id, billPrintedAt: null },
            data: { billPrintedAt: now },
          });
        }

        const cashierPrinter = await tx.printerConfig.findFirst({
          where: { branchId: order.branchId, isCashier: true, isActive: true },
        });
        const receipt = buildGstInvoiceEscPos({
          legalName: order.organization.gstLegalName ?? order.organization.name,
          branchName: order.branch.name,
          branchAddress: order.branch.address,
          branchGstin: order.branch.gstin,
          branchFssai: order.branch.fssaiLicense,
          invoiceNumber: invoice.invoiceNumber,
          orderNumber: order.orderNumber,
          channel: order.channel,
          tableCode: order.table?.code ?? null,
          cashierName: principal.fullName,
          issuedAtIso: now.toISOString(),
          isInterState: invoice.isInterState,
          customerName: invoice.customerName,
          customerGstin: invoice.customerGstin,
          items: order.items.map((item) => ({
            name: item.itemName,
            variantName: item.variantName,
            quantity: item.quantity,
            unitPricePaise: item.unitPricePaise,
            lineSubtotalPaise: item.lineSubtotalPaise,
          })),
          subtotalPaise: invoice.subtotalPaise,
          discountPaise: invoice.discountPaise,
          taxablePaise: invoice.taxablePaise,
          cgstPaise: invoice.cgstPaise,
          sgstPaise: invoice.sgstPaise,
          igstPaise: invoice.igstPaise,
          roundOffPaise: invoice.roundOffPaise,
          payablePaise: invoice.payablePaise,
          paidPaise: 0,
          payments: [],
        });

        const printJob = await tx.printJob.create({
          data: {
            organizationId: principal.organizationId,
            branchId: order.branchId,
            printerConfigId: cashierPrinter?.id ?? null,
            orderId: order.id,
            invoiceId: invoice.id,
            documentType: 'INVOICE',
            status: PrintJobStatus.QUEUED,
            escPosBase64: receipt.escPosBase64,
            previewText: receipt.previewText,
          },
        });

        await this.auditService.recordWithTx(tx, {
          organizationId: principal.organizationId,
          branchId: order.branchId,
          actorUserId: principal.userId,
          actorRole: principal.activeRole,
          terminalId: principal.terminalId,
          action: 'INVOICE_CREATED',
          entityType: 'Invoice',
          entityId: invoice.id,
          metadata: {
            invoiceNumber: invoice.invoiceNumber,
            orderNumber: order.orderNumber,
            subtotalPaise: invoice.subtotalPaise,
            discountPaise: invoice.discountPaise,
            payablePaise: invoice.payablePaise,
            isInterState: invoice.isInterState,
            customerGstin: invoice.customerGstin,
            discountApprovedByUserId: overrideApprover?.approverUserId ?? null,
          },
          ipAddress,
        });

        return {
          invoice: this.formatInvoiceSummary(invoice),
          tableId: order.tableId,
          printJobId: printJob.id,
        };
      },
    );

    await Promise.allSettled([
      this.printersService.dispatchJobToBridge(principal, created.printJobId),
    ]);

    this.realtime.emitToBranch(principal.activeBranchId, 'invoice:created', {
      invoiceId: created.invoice.id,
      invoiceNumber: created.invoice.invoiceNumber,
    });
    if (created.tableId) {
      this.realtime.emitToBranch(principal.activeBranchId, 'table:updated', {
        tableId: created.tableId,
      });
    }

    return created;
  }

  async recordPayments(
    principal: AuthenticatedPrincipal,
    invoiceId: string,
    input: RecordPaymentsInput,
    ipAddress: string | null,
  ) {
    const result = await withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        await tx.$executeRaw`SELECT id FROM invoices WHERE id = ${invoiceId} FOR UPDATE`;

        const invoice = await tx.invoice.findUnique({
          where: { id: invoiceId },
          include: { order: { select: { id: true, orderNumber: true, tableId: true } } },
        });
        if (!invoice || invoice.branchId !== principal.activeBranchId) {
          throw new NotFoundException('Invoice not found in active branch.');
        }
        if (invoice.status === InvoiceStatus.VOIDED) {
          throw new BadRequestException('Cannot record payment against a voided invoice.');
        }

        const totalIncomingPaise = input.payments.reduce((acc, p) => acc + p.amountPaise, 0);
        const remainingDuePaise = invoice.payablePaise - invoice.paidPaise;
        if (totalIncomingPaise > remainingDuePaise) {
          throw new BadRequestException(
            `Payment total exceeds remaining invoice balance due (${remainingDuePaise} paise).`,
          );
        }

        const now = new Date();
        const createdPayments = [];
        for (const p of input.payments) {
          const payment = await tx.payment.create({
            data: {
              organizationId: principal.organizationId,
              branchId: invoice.branchId,
              invoiceId: invoice.id,
              method: p.method as PaymentMethod,
              amountPaise: p.amountPaise,
              referenceCode: p.referenceCode?.trim() || null,
              notes: p.notes?.trim() || null,
              receivedByUserId: principal.userId,
              receivedAt: now,
            },
          });
          createdPayments.push(payment);
        }

        const newPaidPaise = invoice.paidPaise + totalIncomingPaise;
        const nextStatus =
          newPaidPaise >= invoice.payablePaise
            ? invoice.refundedPaise > 0
              ? InvoiceStatus.PARTIALLY_REFUNDED
              : InvoiceStatus.PAID
            : InvoiceStatus.PARTIALLY_PAID;

        const updatedInvoice = await tx.invoice.update({
          where: { id: invoice.id },
          data: {
            paidPaise: newPaidPaise,
            status: nextStatus,
          },
        });

        let releasedTableId: string | null = null;
        if (newPaidPaise >= invoice.payablePaise) {
          await tx.order.update({
            where: { id: invoice.orderId },
            data: { status: OrderStatus.COMPLETED, completedAt: now },
          });

          if (invoice.order.tableId) {
            const table = await tx.floorTable.findUnique({
              where: { id: invoice.order.tableId },
            });
            if (table && table.activeOrderId === invoice.orderId) {
              await releaseTableOnOrderClose(tx, table.id, now);
              releasedTableId = table.id;
            }
          }
        }

        await this.auditService.recordWithTx(tx, {
          organizationId: principal.organizationId,
          branchId: invoice.branchId,
          actorUserId: principal.userId,
          actorRole: principal.activeRole,
          terminalId: principal.terminalId,
          action: 'PAYMENT_RECORDED',
          entityType: 'Invoice',
          entityId: invoice.id,
          metadata: {
            invoiceNumber: invoice.invoiceNumber,
            addedPaise: totalIncomingPaise,
            newPaidPaise,
            status: nextStatus,
            methods: input.payments.map((p) => ({
              method: p.method,
              amountPaise: p.amountPaise,
              referenceCode: p.referenceCode ?? null,
            })),
          },
          ipAddress,
        });

        return {
          invoice: updatedInvoice,
          payments: createdPayments,
          releasedTableId,
        };
      },
    );

    this.realtime.emitToBranch(principal.activeBranchId, 'invoice:paid', {
      invoiceId: result.invoice.id,
      status: result.invoice.status,
      paidPaise: result.invoice.paidPaise,
    });
    if (result.releasedTableId) {
      this.realtime.emitToBranch(principal.activeBranchId, 'table:updated', {
        tableId: result.releasedTableId,
      });
    }

    return result;
  }

  async listCreditNotes(principal: AuthenticatedPrincipal) {
    return withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) =>
        tx.creditNote.findMany({
          where: { branchId: principal.activeBranchId },
          include: {
            invoice: {
              select: {
                id: true,
                invoiceNumber: true,
                payablePaise: true,
                paidPaise: true,
                status: true,
              },
            },
            issuedByUser: { select: { id: true, fullName: true } },
            approvedByUser: { select: { id: true, fullName: true } },
          },
          orderBy: { issuedAt: 'desc' },
          take: 100,
        }),
    );
  }

  async createCreditNote(
    principal: AuthenticatedPrincipal,
    input: CreateCreditNoteInput,
    ipAddress: string | null,
  ) {
    const overrideApprover = await this.pinOverride.verifyManagerPin({
      principal,
      managerPin: input.managerPin,
      actionContext: 'invoice void or refund credit note',
      entityType: 'Invoice',
      entityId: input.invoiceId,
      ipAddress,
    });

    const abac = evaluateAbacPolicy({
      policy: 'INVOICE_VOID_OR_REFUND',
      role: principal.activeRole as Role,
      reasonCode: input.reason,
      hasManagerPinOverride: Boolean(overrideApprover),
    });

    if (!abac.allowed) {
      await this.pinOverride.recordAbacDenial({
        principal,
        action: 'ABAC_CREDIT_NOTE_DENIED',
        entityType: 'Invoice',
        entityId: input.invoiceId,
        reason: abac.reason,
        metadata: { type: input.type, amountPaise: input.amountPaise ?? null },
        ipAddress,
      });
      throw new ForbiddenException(abac.reason);
    }

    const result = await withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        await tx.$executeRaw`SELECT id FROM invoices WHERE id = ${input.invoiceId} FOR UPDATE`;

        const invoice = await tx.invoice.findUnique({
          where: { id: input.invoiceId },
          include: {
            branch: true,
            order: { select: { id: true, tableId: true } },
          },
        });
        if (!invoice || invoice.branchId !== principal.activeBranchId) {
          throw new NotFoundException('Invoice not found in active branch.');
        }
        if (invoice.status === InvoiceStatus.VOIDED) {
          throw new ConflictException(`Invoice ${invoice.invoiceNumber} is already voided.`);
        }

        const remainingBilledPaise = invoice.payablePaise - invoice.refundedPaise;
        let creditAmountPaise: number;
        let newRefundedPaise = invoice.refundedPaise;

        if (input.type === CreditNoteType.FULL_VOID) {
          creditAmountPaise = remainingBilledPaise;
          if (invoice.paidPaise > 0) {
            newRefundedPaise = invoice.paidPaise;
          }
        } else {
          const requestedAmount = input.amountPaise ?? 0;
          const remainingCashRefundable = invoice.paidPaise - invoice.refundedPaise;
          if (requestedAmount <= 0 || requestedAmount > remainingCashRefundable) {
            throw new BadRequestException(
              `Partial refund must be between 1 and paid refundable balance (${remainingCashRefundable} paise).`,
            );
          }
          creditAmountPaise = requestedAmount;
          newRefundedPaise = invoice.refundedPaise + requestedAmount;
        }

        const denominator = invoice.payablePaise > 0 ? invoice.payablePaise : 1;
        const cgstReversalPaise = Math.round((invoice.cgstPaise * creditAmountPaise) / denominator);
        const sgstReversalPaise = Math.round((invoice.sgstPaise * creditAmountPaise) / denominator);
        const igstReversalPaise = Math.round((invoice.igstPaise * creditAmountPaise) / denominator);
        const totalTaxReversal = cgstReversalPaise + sgstReversalPaise + igstReversalPaise;
        const subtotalReversalPaise = Math.max(0, creditAmountPaise - totalTaxReversal);

        const now = new Date();
        const financialYear = getIndianFinancialYearCode(now);
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`cn_seq:${invoice.branchId}:${financialYear}`}))`;
        const existingCnCount = await tx.creditNote.count({
          where: { branchId: invoice.branchId, financialYear },
        });
        const creditNoteNumber = `CN/${invoice.branch.code}/${financialYear}/${String(existingCnCount + 1).padStart(5, '0')}`;

        const approverUserId =
          overrideApprover?.approverUserId ??
          (principal.activeRole === Role.OWNER || principal.activeRole === Role.BRANCH_MANAGER
            ? principal.userId
            : null);

        const creditNote = await tx.creditNote.create({
          data: {
            organizationId: principal.organizationId,
            branchId: invoice.branchId,
            invoiceId: invoice.id,
            creditNoteNumber,
            financialYear,
            type: input.type as CreditNoteType,
            refundMethod: input.refundMethod as PaymentMethod,
            subtotalReversalPaise,
            cgstReversalPaise,
            sgstReversalPaise,
            igstReversalPaise,
            totalAmountPaise: creditAmountPaise,
            reason: input.reason,
            issuedByUserId: principal.userId,
            approvedByUserId: approverUserId,
            issuedAt: now,
          },
          include: {
            invoice: { select: { id: true, invoiceNumber: true } },
            issuedByUser: { select: { id: true, fullName: true } },
            approvedByUser: { select: { id: true, fullName: true } },
          },
        });

        const nextStatus =
          input.type === CreditNoteType.FULL_VOID || newRefundedPaise >= invoice.payablePaise
            ? InvoiceStatus.VOIDED
            : InvoiceStatus.PARTIALLY_REFUNDED;

        const updatedInvoice = await tx.invoice.update({
          where: { id: invoice.id },
          data: {
            refundedPaise: newRefundedPaise,
            status: nextStatus,
          },
        });

        let releasedTableId: string | null = null;
        if (nextStatus === InvoiceStatus.VOIDED) {
          await tx.order.update({
            where: { id: invoice.orderId },
            data: { status: OrderStatus.CANCELLED, completedAt: now },
          });
          if (invoice.order.tableId) {
            const table = await tx.floorTable.findUnique({
              where: { id: invoice.order.tableId },
            });
            if (table && table.activeOrderId === invoice.orderId) {
              await releaseTableOnOrderClose(tx, table.id, now);
              releasedTableId = table.id;
            }
          }
        }

        await this.auditService.recordWithTx(tx, {
          organizationId: principal.organizationId,
          branchId: invoice.branchId,
          actorUserId: principal.userId,
          actorRole: principal.activeRole,
          terminalId: principal.terminalId,
          action: 'CREDIT_NOTE_ISSUED',
          entityType: 'CreditNote',
          entityId: creditNote.id,
          metadata: {
            creditNoteNumber: creditNote.creditNoteNumber,
            invoiceNumber: invoice.invoiceNumber,
            type: creditNote.type,
            totalAmountPaise: creditNote.totalAmountPaise,
            refundMethod: creditNote.refundMethod,
            reason: creditNote.reason,
            approvedByUserId: approverUserId,
          },
          ipAddress,
        });

        return { creditNote, invoice: updatedInvoice, releasedTableId };
      },
    );

    this.realtime.emitToBranch(principal.activeBranchId, 'invoice:updated', {
      invoiceId: result.invoice.id,
      status: result.invoice.status,
      refundedPaise: result.invoice.refundedPaise,
    });
    if (result.releasedTableId) {
      this.realtime.emitToBranch(principal.activeBranchId, 'table:updated', {
        tableId: result.releasedTableId,
      });
    }

    return result;
  }

  async reprintInvoice(
    principal: AuthenticatedPrincipal,
    invoiceId: string,
    ipAddress: string | null,
  ) {
    const job = await withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const invoice = await tx.invoice.findUnique({
          where: { id: invoiceId },
          include: {
            organization: true,
            branch: true,
            order: { include: { table: { select: { code: true } } } },
            payments: true,
          },
        });
        if (!invoice || invoice.branchId !== principal.activeBranchId) {
          throw new NotFoundException('Invoice not found.');
        }

        const items = Array.isArray(invoice.lineItemsSnapshotJson)
          ? (invoice.lineItemsSnapshotJson as Array<{
              itemName: string;
              variantName?: string | null;
              quantity: number;
              unitPricePaise: number;
              lineSubtotalPaise: number;
            }>)
          : [];

        const cashierPrinter = await tx.printerConfig.findFirst({
          where: { branchId: invoice.branchId, isCashier: true, isActive: true },
        });
        const receipt = buildGstInvoiceEscPos({
          legalName: invoice.organization.gstLegalName ?? invoice.organization.name,
          branchName: invoice.branch.name,
          branchAddress: invoice.branch.address,
          branchGstin: invoice.branch.gstin,
          branchFssai: invoice.branch.fssaiLicense,
          invoiceNumber: invoice.invoiceNumber,
          orderNumber: invoice.order.orderNumber,
          channel: invoice.order.channel,
          tableCode: invoice.order.table?.code ?? null,
          cashierName: principal.fullName,
          issuedAtIso: invoice.issuedAt.toISOString(),
          isDuplicateCopy: true,
          isInterState: invoice.isInterState,
          customerName: invoice.customerName,
          customerGstin: invoice.customerGstin,
          items: items.map((i) => ({
            name: i.itemName,
            variantName: i.variantName,
            quantity: i.quantity,
            unitPricePaise: i.unitPricePaise,
            lineSubtotalPaise: i.lineSubtotalPaise,
          })),
          subtotalPaise: invoice.subtotalPaise,
          discountPaise: invoice.discountPaise,
          taxablePaise: invoice.taxablePaise,
          cgstPaise: invoice.cgstPaise,
          sgstPaise: invoice.sgstPaise,
          igstPaise: invoice.igstPaise,
          roundOffPaise: invoice.roundOffPaise,
          payablePaise: invoice.payablePaise,
          paidPaise: invoice.paidPaise,
          payments: invoice.payments.map((p) => ({
            method: p.method,
            amountPaise: p.amountPaise,
          })),
        });

        const printJob = await tx.printJob.create({
          data: {
            organizationId: principal.organizationId,
            branchId: invoice.branchId,
            printerConfigId: cashierPrinter?.id ?? null,
            orderId: invoice.orderId,
            invoiceId: invoice.id,
            documentType: 'INVOICE',
            status: PrintJobStatus.QUEUED,
            escPosBase64: receipt.escPosBase64,
            previewText: receipt.previewText,
          },
        });

        await this.auditService.recordWithTx(tx, {
          organizationId: principal.organizationId,
          branchId: invoice.branchId,
          actorUserId: principal.userId,
          actorRole: principal.activeRole,
          terminalId: principal.terminalId,
          action: 'INVOICE_REPRINTED',
          entityType: 'Invoice',
          entityId: invoice.id,
          metadata: { invoiceNumber: invoice.invoiceNumber },
          ipAddress,
        });

        return printJob;
      },
    );

    const dispatch = await this.printersService.dispatchJobToBridge(principal, job.id);
    return { printJobId: job.id, previewText: job.previewText, ...dispatch };
  }
}
