import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { KitchenStation, Prisma, PrintJobStatus, withTenantContext } from '@chick-city/database';
import type { CreatePrinterConfigInput } from '@chick-city/shared';
import { env } from '../../config/env';
import { PrismaService } from '../../prisma/prisma.module';
import type { AuthenticatedPrincipal } from '../../common/types/request-context';
import { AuditService } from '../audit/audit.service';
import { buildKotEscPos, signPrintBridgeEnvelope } from './escpos-formatter';

@Injectable()
export class PrintersService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly auditService: AuditService,
  ) {}

  async listPrinters(principal: AuthenticatedPrincipal) {
    return withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) =>
        tx.printerConfig.findMany({
          where: { branchId: principal.activeBranchId },
          orderBy: [{ isCashier: 'asc' }, { name: 'asc' }],
        }),
    );
  }

  async createPrinter(
    principal: AuthenticatedPrincipal,
    input: CreatePrinterConfigInput,
    ipAddress: string | null,
  ) {
    try {
      return await withTenantContext(
        this.prisma,
        {
          orgId: principal.organizationId,
          branchIds: principal.assignedBranchIds,
          actorUserId: principal.userId,
          bypassBranchScope: principal.bypassBranchScope,
        },
        async (tx) => {
          const printer = await tx.printerConfig.create({
            data: {
              organizationId: principal.organizationId,
              branchId: principal.activeBranchId,
              name: input.name,
              station: (input.station as KitchenStation | undefined) ?? null,
              isCashier: input.isCashier,
              host: input.host,
              port: input.port,
              paperWidthMm: input.paperWidthMm,
            },
          });

          await this.auditService.recordWithTx(tx, {
            organizationId: principal.organizationId,
            branchId: principal.activeBranchId,
            actorUserId: principal.userId,
            actorRole: principal.activeRole,
            terminalId: principal.terminalId,
            action: 'PRINTER_CONFIG_CREATED',
            entityType: 'PrinterConfig',
            entityId: printer.id,
            metadata: { name: printer.name, station: printer.station, host: printer.host },
            ipAddress,
          });

          return printer;
        },
      );
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException(`Printer "${input.name}" already exists in this branch.`);
      }
      throw err;
    }
  }

  async listPrintJobs(principal: AuthenticatedPrincipal) {
    return withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) =>
        tx.printJob.findMany({
          where: { branchId: principal.activeBranchId },
          include: {
            printerConfig: { select: { id: true, name: true, host: true, port: true } },
          },
          orderBy: { createdAt: 'desc' },
          take: 40,
        }),
    );
  }

  async dispatchJobToBridge(
    principal: AuthenticatedPrincipal,
    jobId: string,
  ): Promise<{ delivered: boolean; status: PrintJobStatus; error?: string }> {
    const job = await withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) =>
        tx.printJob.findUnique({
          where: { id: jobId },
          include: { printerConfig: true },
        }),
    );

    if (!job || job.branchId !== principal.activeBranchId) {
      throw new NotFoundException('Print job not found.');
    }

    const station = job.station ?? 'CASHIER';
    const timestampSec = Math.floor(Date.now() / 1000);
    const signatureHex = signPrintBridgeEnvelope(
      {
        jobId: job.id,
        branchId: job.branchId,
        printerStation: station,
        documentType: job.documentType === 'INVOICE' ? 'INVOICE' : 'KOT',
        timestampSec,
        escPosBase64: job.escPosBase64,
      },
      env.printBridgeSharedSecret,
    );

    let status: PrintJobStatus = PrintJobStatus.FAILED;
    let errorMsg: string | null = null;

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1200);
      try {
        const res = await fetch(`${env.printBridgeUrl}/print`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-device-token': env.printBridgeDeviceToken,
          },
          body: JSON.stringify({
            jobId: job.id,
            branchId: job.branchId,
            printerStation: station,
            documentType: job.documentType === 'INVOICE' ? 'INVOICE' : 'KOT',
            timestampSec,
            escPosBase64: job.escPosBase64,
            signatureHex,
            targetHost: job.printerConfig?.host ?? '127.0.0.1',
            targetPort: job.printerConfig?.port ?? 9100,
          }),
          signal: controller.signal,
        });
        if (res.ok) {
          status = PrintJobStatus.SENT;
        } else {
          errorMsg = `Print bridge returned HTTP ${res.status}`;
        }
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : 'Local print bridge unreachable';
    }

    await withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        await tx.printJob.update({
          where: { id: job.id },
          data: {
            status,
            attempts: { increment: 1 },
            lastError: errorMsg,
          },
        });
      },
    );

    return {
      delivered: status === PrintJobStatus.SENT,
      status,
      ...(errorMsg ? { error: errorMsg } : {}),
    };
  }

  async sendTestPrint(principal: AuthenticatedPrincipal, printerId: string) {
    const job = await withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const printer = await tx.printerConfig.findUnique({ where: { id: printerId } });
        if (!printer || printer.branchId !== principal.activeBranchId) {
          throw new NotFoundException('Printer configuration not found.');
        }
        const branch = await tx.branch.findUnique({ where: { id: principal.activeBranchId } });
        const { escPosBase64, previewText } = buildKotEscPos({
          branchName: branch?.name ?? 'Chick City',
          kotNumber: 'TEST-80MM',
          orderNumber: 'SELF-TEST',
          station: printer.station ?? 'CASHIER',
          channel: 'DIAGNOSTIC',
          sentByName: principal.fullName,
          createdAtIso: new Date().toISOString(),
          items: [{ quantity: 1, name: `Printer Test (${printer.name})` }],
        });

        return tx.printJob.create({
          data: {
            organizationId: principal.organizationId,
            branchId: principal.activeBranchId,
            printerConfigId: printer.id,
            documentType: 'KOT',
            station: printer.station,
            status: PrintJobStatus.QUEUED,
            escPosBase64,
            previewText,
          },
        });
      },
    );

    const dispatch = await this.dispatchJobToBridge(principal, job.id);
    return { jobId: job.id, ...dispatch };
  }
}
