import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  KitchenStation,
  KotStatus,
  OrderStatus,
  PrintJobStatus,
  TableStatus,
  withAuthLookupContext,
  withTenantContext,
} from '@chick-city/database';
import type { UpdateKotStatusInput, VoidKotInput } from '@chick-city/shared';
import { verifyPin } from '@chick-city/shared/crypto';
import { PrismaService } from '../../prisma/prisma.module';
import type { AuthenticatedPrincipal } from '../../common/types/request-context';
import { AuditService } from '../audit/audit.service';
import { buildKotEscPos } from '../printers/escpos-formatter';
import { PrintersService } from '../printers/printers.service';
import { RealtimeGateway } from '../realtime/realtime.module';

@Injectable()
export class KotService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(PrintersService) private readonly printersService: PrintersService,
    @Inject(RealtimeGateway) private readonly realtime: RealtimeGateway,
  ) {}

  async listKots(
    principal: AuthenticatedPrincipal,
    filters: { station?: string; activeOnly?: boolean },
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
        const kots = await tx.kotTicket.findMany({
          where: {
            branchId: principal.activeBranchId,
            ...(filters.station ? { station: filters.station as KitchenStation } : {}),
            ...(filters.activeOnly
              ? {
                  status: { in: [KotStatus.NEW, KotStatus.PREPARING, KotStatus.READY] },
                  order: {
                    status: { notIn: [OrderStatus.COMPLETED, OrderStatus.CANCELLED] },
                  },
                }
              : {}),
          },
          include: {
            order: {
              select: {
                id: true,
                orderNumber: true,
                channel: true,
                status: true,
                pax: true,
                table: { select: { id: true, code: true } },
              },
            },
            sentByUser: { select: { id: true, fullName: true } },
            items: { orderBy: { createdAt: 'asc' } },
          },
          orderBy: { createdAt: 'asc' },
          take: 200,
        });

        const nowMs = Date.now();
        return kots.map((k) => ({
          id: k.id,
          kotNumber: k.kotNumber,
          station: k.station,
          status: k.status,
          isAddon: k.isAddon,
          notes: k.notes,
          orderId: k.orderId,
          orderNumber: k.order.orderNumber,
          channel: k.order.channel,
          tableCode: k.order.table?.code ?? null,
          pax: k.order.pax,
          sentByName: k.sentByUser.fullName,
          voidReason: k.voidReason,
          elapsedMinutes: Math.max(0, Math.round((nowMs - k.createdAt.getTime()) / 60_000)),
          createdAt: k.createdAt.toISOString(),
          prepStartedAt: k.prepStartedAt?.toISOString() ?? null,
          readyAt: k.readyAt?.toISOString() ?? null,
          servedAt: k.servedAt?.toISOString() ?? null,
          items: k.items,
        }));
      },
    );
  }

  async updateStatus(
    principal: AuthenticatedPrincipal,
    kotId: string,
    input: UpdateKotStatusInput,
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
        const kot = await tx.kotTicket.findUnique({
          where: { id: kotId },
          include: { order: true },
        });
        if (!kot || kot.branchId !== principal.activeBranchId) {
          throw new NotFoundException('KOT ticket not found.');
        }
        if (kot.status === KotStatus.VOIDED) {
          throw new BadRequestException('Cannot change status of a voided KOT.');
        }

        const nextStatus = input.status as KotStatus;
        const now = new Date();
        const updatedKot = await tx.kotTicket.update({
          where: { id: kotId },
          data: {
            status: nextStatus,
            ...(nextStatus === KotStatus.PREPARING && !kot.prepStartedAt
              ? { prepStartedAt: now }
              : {}),
            ...(nextStatus === KotStatus.READY && !kot.readyAt ? { readyAt: now } : {}),
            ...(nextStatus === KotStatus.SERVED && !kot.servedAt ? { servedAt: now } : {}),
          },
        });

        // Re-evaluate aggregate Order status across all non-voided KOTs
        const siblingKots = await tx.kotTicket.findMany({
          where: { orderId: kot.orderId, status: { not: KotStatus.VOIDED } },
        });

        let orderStatusChanged: OrderStatus | null = null;
        if (siblingKots.length > 0) {
          const allServed = siblingKots.every((k) => k.status === KotStatus.SERVED);
          const allReadyOrServed = siblingKots.every(
            (k) => k.status === KotStatus.READY || k.status === KotStatus.SERVED,
          );

          if (allServed && kot.order.status !== OrderStatus.COMPLETED) {
            await tx.order.update({
              where: { id: kot.orderId },
              data: { status: OrderStatus.SERVED },
            });
            orderStatusChanged = OrderStatus.SERVED;

            if (kot.order.tableId) {
              await tx.floorTable.update({
                where: { id: kot.order.tableId },
                data: { status: TableStatus.FOOD_SERVED },
              });
              await tx.tableOccupancySession.updateMany({
                where: { orderId: kot.orderId, foodServedAt: null },
                data: { foodServedAt: now },
              });
            }
          } else if (allReadyOrServed && kot.order.status !== OrderStatus.READY) {
            await tx.order.update({
              where: { id: kot.orderId },
              data: { status: OrderStatus.READY },
            });
            orderStatusChanged = OrderStatus.READY;
          }
        }

        await this.auditService.recordWithTx(tx, {
          organizationId: principal.organizationId,
          branchId: principal.activeBranchId,
          actorUserId: principal.userId,
          actorRole: principal.activeRole,
          terminalId: principal.terminalId,
          action: 'KOT_STATUS_UPDATED',
          entityType: 'KotTicket',
          entityId: kot.id,
          metadata: {
            kotNumber: kot.kotNumber,
            station: kot.station,
            fromStatus: kot.status,
            toStatus: nextStatus,
          },
          ipAddress,
        });

        return {
          kot: updatedKot,
          orderId: kot.orderId,
          orderNumber: kot.order.orderNumber,
          tableId: kot.order.tableId,
          orderStatusChanged,
        };
      },
    );

    this.realtime.emitToBranch(principal.activeBranchId, 'kot:updated', {
      kotId: result.kot.id,
      status: result.kot.status,
      orderId: result.orderId,
    });
    if (result.orderStatusChanged === OrderStatus.READY) {
      this.realtime.emitToBranch(principal.activeBranchId, 'order:ready', {
        orderId: result.orderId,
        orderNumber: result.orderNumber,
      });
    }
    if (result.orderStatusChanged) {
      this.realtime.emitToBranch(principal.activeBranchId, 'order:updated', {
        orderId: result.orderId,
        status: result.orderStatusChanged,
      });
    }
    if (result.tableId && result.orderStatusChanged === OrderStatus.SERVED) {
      this.realtime.emitToBranch(principal.activeBranchId, 'table:updated', {
        tableId: result.tableId,
      });
    }

    return { kot: result.kot, orderStatusChanged: result.orderStatusChanged };
  }

  async voidKot(
    principal: AuthenticatedPrincipal,
    kotId: string,
    input: VoidKotInput,
    ipAddress: string | null,
  ) {
    // Look up potential manager PIN approval outside tenant update if needed
    let pinApprover: { id: string; fullName: string } | null = null;
    if (input.managerPin) {
      pinApprover = await withAuthLookupContext(this.prisma, async (tx) => {
        const managers = await tx.userBranchRole.findMany({
          where: {
            organizationId: principal.organizationId,
            branchId: principal.activeBranchId,
            role: { in: ['BRANCH_MANAGER', 'OWNER'] },
            user: { isActive: true, pinHash: { not: null } },
          },
          include: { user: { select: { id: true, fullName: true, pinHash: true } } },
        });
        const match = managers.find(
          (m) => m.user.pinHash && verifyPin(input.managerPin!, m.user.pinHash),
        );
        return match ? { id: match.user.id, fullName: match.user.fullName } : null;
      });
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
        const kot = await tx.kotTicket.findUnique({
          where: { id: kotId },
          include: {
            order: { include: { table: { select: { id: true, code: true } }, branch: true } },
            items: true,
          },
        });
        if (!kot || kot.branchId !== principal.activeBranchId) {
          throw new NotFoundException('KOT ticket not found.');
        }
        if (kot.status === KotStatus.VOIDED) {
          throw new BadRequestException('KOT is already voided.');
        }

        const isManagerOrOwner =
          principal.activeRole === 'OWNER' || principal.activeRole === 'BRANCH_MANAGER';
        const requiresPinOverride =
          kot.status === KotStatus.PREPARING ||
          kot.status === KotStatus.READY ||
          kot.status === KotStatus.SERVED;

        if (requiresPinOverride && !isManagerOrOwner && !pinApprover) {
          throw new ForbiddenException(
            'Voiding a KOT that is already preparing or ready requires a valid Branch Manager PIN.',
          );
        }

        const now = new Date();
        const voidApprovedById = pinApprover?.id ?? (isManagerOrOwner ? principal.userId : null);

        const updatedKot = await tx.kotTicket.update({
          where: { id: kot.id },
          data: {
            status: KotStatus.VOIDED,
            voidedAt: now,
            voidReason: input.reason,
            voidApprovedById,
          },
        });

        await tx.orderItem.updateMany({
          where: { kotId: kot.id },
          data: { isVoided: true },
        });

        const remainingItems = await tx.orderItem.findMany({
          where: { orderId: kot.orderId, isVoided: false },
        });
        const subtotalPaise = remainingItems.reduce((acc, i) => acc + i.lineSubtotalPaise, 0);
        const taxPaise = remainingItems.reduce((acc, i) => acc + i.taxPaise, 0);
        const totalPaise = subtotalPaise + taxPaise;

        const nonVoidedKots = await tx.kotTicket.findMany({
          where: { orderId: kot.orderId, status: { not: KotStatus.VOIDED } },
        });

        const nextOrderStatus =
          nonVoidedKots.length === 0 ? OrderStatus.CANCELLED : kot.order.status;

        const updatedOrder = await tx.order.update({
          where: { id: kot.orderId },
          data: {
            subtotalPaise,
            taxPaise,
            totalPaise,
            status: nextOrderStatus,
            ...(nextOrderStatus === OrderStatus.CANCELLED ? { completedAt: now } : {}),
          },
        });

        if (nextOrderStatus === OrderStatus.CANCELLED && kot.order.tableId) {
          await tx.floorTable.update({
            where: { id: kot.order.tableId },
            data: {
              status: TableStatus.VACANT,
              activeOrderId: null,
              currentPax: 0,
              seatedAt: null,
              mergedIntoTableId: null,
            },
          });
        }

        // Queue VOID KOT thermal print alert
        const printer = await tx.printerConfig.findFirst({
          where: {
            branchId: principal.activeBranchId,
            station: kot.station,
            isActive: true,
          },
        });
        const escPos = buildKotEscPos({
          branchName: kot.order.branch.name,
          kotNumber: kot.kotNumber,
          orderNumber: kot.order.orderNumber,
          station: kot.station,
          channel: kot.order.channel,
          tableCode: kot.order.table?.code ?? null,
          pax: kot.order.pax,
          isVoid: true,
          voidReason: input.reason,
          sentByName: principal.fullName,
          createdAtIso: now.toISOString(),
          items: kot.items.map((item) => ({
            quantity: item.quantity,
            name: item.itemName,
            variantName: item.variantName,
          })),
        });
        const voidPrintJob = await tx.printJob.create({
          data: {
            organizationId: principal.organizationId,
            branchId: principal.activeBranchId,
            printerConfigId: printer?.id ?? null,
            kotId: kot.id,
            orderId: kot.orderId,
            documentType: 'KOT',
            station: kot.station,
            status: PrintJobStatus.QUEUED,
            escPosBase64: escPos.escPosBase64,
            previewText: escPos.previewText,
          },
        });

        await this.auditService.recordWithTx(tx, {
          organizationId: principal.organizationId,
          branchId: principal.activeBranchId,
          actorUserId: principal.userId,
          actorRole: principal.activeRole,
          terminalId: principal.terminalId,
          action: 'KOT_VOIDED',
          entityType: 'KotTicket',
          entityId: kot.id,
          metadata: {
            kotNumber: kot.kotNumber,
            orderNumber: kot.order.orderNumber,
            reason: input.reason,
            approvedBy: pinApprover?.fullName ?? principal.fullName,
            newOrderTotalPaise: updatedOrder.totalPaise,
          },
          ipAddress,
        });

        return {
          kot: updatedKot,
          order: updatedOrder,
          voidPrintJobId: voidPrintJob.id,
          approvedBy: pinApprover?.fullName ?? principal.fullName,
        };
      },
    );

    await Promise.allSettled([
      this.printersService.dispatchJobToBridge(principal, result.voidPrintJobId),
    ]);

    this.realtime.emitToBranch(principal.activeBranchId, 'kot:voided', {
      kotId: result.kot.id,
      kotNumber: result.kot.kotNumber,
      orderId: result.order.id,
    });
    this.realtime.emitToBranch(principal.activeBranchId, 'order:updated', {
      orderId: result.order.id,
      totalPaise: result.order.totalPaise,
      status: result.order.status,
    });

    return {
      kot: result.kot,
      order: result.order,
      approvedBy: result.approvedBy,
    };
  }
}
