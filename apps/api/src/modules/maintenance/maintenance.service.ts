import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  EquipmentCategory,
  EquipmentServiceType,
  EquipmentStatus,
  Prisma,
  WorkOrderPriority,
  WorkOrderStatus,
  withTenantContext,
} from '@chick-city/database';
import {
  computeWorkOrderSlaDueAt,
  getIndianFinancialYearCode,
  type CreateEquipmentAssetInput,
  type CreateWorkOrderInput,
  type RecordEquipmentServiceInput,
  type UpdateWorkOrderInput,
} from '@chick-city/shared';
import type { AuthenticatedPrincipal } from '../../common/types/request-context';
import { PrismaService } from '../../prisma/prisma.module';
import { AuditService } from '../audit/audit.service';
import { RealtimeGateway } from '../realtime/realtime.module';

function addDaysIsoDate(dateStr: string, days: number): string {
  const base = new Date(`${dateStr}T00:00:00.000Z`);
  return new Date(base.getTime() + days * 86_400_000).toISOString().slice(0, 10);
}

@Injectable()
export class MaintenanceService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(RealtimeGateway) private readonly realtime: RealtimeGateway,
  ) {}

  async listEquipment(principal: AuthenticatedPrincipal) {
    return withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const assets = await tx.equipmentAsset.findMany({
          where: { branchId: principal.activeBranchId },
          include: {
            serviceLogs: {
              include: { recordedByUser: { select: { id: true, fullName: true } } },
              orderBy: { createdAt: 'desc' },
              take: 5,
            },
            workOrders: {
              where: {
                status: {
                  in: [
                    WorkOrderStatus.OPEN,
                    WorkOrderStatus.ASSIGNED,
                    WorkOrderStatus.IN_PROGRESS,
                    WorkOrderStatus.AWAITING_PARTS,
                  ],
                },
              },
              select: { id: true, workOrderNumber: true, priority: true, status: true },
            },
          },
          orderBy: { assetCode: 'asc' },
        });

        const totalServiceSpendPaise = await tx.equipmentServiceLog.aggregate({
          where: { branchId: principal.activeBranchId },
          _sum: { costPaise: true },
        });

        return {
          assets,
          summary: {
            totalCount: assets.length,
            operationalCount: assets.filter((a) => a.status === EquipmentStatus.OPERATIONAL).length,
            maintenanceCount: assets.filter((a) => a.status !== EquipmentStatus.OPERATIONAL).length,
            totalServiceSpendPaise: totalServiceSpendPaise._sum.costPaise ?? 0,
          },
        };
      },
    );
  }

  async createEquipment(
    principal: AuthenticatedPrincipal,
    input: CreateEquipmentAssetInput,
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
          const asset = await tx.equipmentAsset.create({
            data: {
              organizationId: principal.organizationId,
              branchId: principal.activeBranchId,
              assetCode: input.assetCode,
              name: input.name,
              category: input.category as EquipmentCategory,
              serialNumber: input.serialNumber?.trim() || null,
              vendorName: input.vendorName?.trim() || null,
              purchaseDate: input.purchaseDate ?? null,
              warrantyExpiryDate: input.warrantyExpiryDate ?? null,
              amcContractRef: input.amcContractRef?.trim() || null,
              serviceIntervalDays: input.serviceIntervalDays,
              nextServiceDueAt: input.nextServiceDueAt ?? null,
            },
          });

          await this.auditService.recordWithTx(tx, {
            organizationId: principal.organizationId,
            branchId: principal.activeBranchId,
            actorUserId: principal.userId,
            actorRole: principal.activeRole,
            terminalId: principal.terminalId,
            action: 'EQUIPMENT_CREATED',
            entityType: 'EquipmentAsset',
            entityId: asset.id,
            metadata: { assetCode: asset.assetCode, name: asset.name, category: asset.category },
            ipAddress,
          });

          return { asset };
        },
      );
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException(`Equipment asset code "${input.assetCode}" already exists.`);
      }
      throw err;
    }
  }

  async recordService(
    principal: AuthenticatedPrincipal,
    assetId: string,
    input: RecordEquipmentServiceInput,
    ipAddress: string | null,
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
        const asset = await tx.equipmentAsset.findUnique({ where: { id: assetId } });
        if (!asset || asset.branchId !== principal.activeBranchId) {
          throw new NotFoundException('Equipment asset not found in active branch.');
        }

        const nextDue =
          input.nextServiceDueAt ?? addDaysIsoDate(input.servicedDate, asset.serviceIntervalDays);

        const log = await tx.equipmentServiceLog.create({
          data: {
            organizationId: principal.organizationId,
            branchId: principal.activeBranchId,
            equipmentAssetId: asset.id,
            serviceType: input.serviceType as EquipmentServiceType,
            servicedDate: input.servicedDate,
            vendorOrTechnician: input.vendorOrTechnician,
            costPaise: input.costPaise,
            notes: input.notes,
            nextServiceDueAt: nextDue,
            recordedByUserId: principal.userId,
          },
          include: {
            recordedByUser: { select: { id: true, fullName: true } },
          },
        });

        const updatedAsset = await tx.equipmentAsset.update({
          where: { id: asset.id },
          data: {
            lastServicedAt: input.servicedDate,
            nextServiceDueAt: nextDue,
            status: input.resultingStatus as EquipmentStatus,
          },
        });

        await this.auditService.recordWithTx(tx, {
          organizationId: principal.organizationId,
          branchId: principal.activeBranchId,
          actorUserId: principal.userId,
          actorRole: principal.activeRole,
          terminalId: principal.terminalId,
          action: 'EQUIPMENT_SERVICED',
          entityType: 'EquipmentServiceLog',
          entityId: log.id,
          metadata: {
            assetCode: asset.assetCode,
            serviceType: log.serviceType,
            costPaise: log.costPaise,
            nextServiceDueAt: nextDue,
          },
          ipAddress,
        });

        return { serviceLog: log, asset: updatedAsset };
      },
    );
  }

  async listWorkOrders(principal: AuthenticatedPrincipal, filters: { status?: string }) {
    return withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const [workOrders, branchUsers, assets] = await Promise.all([
          tx.workOrder.findMany({
            where: {
              branchId: principal.activeBranchId,
              ...(filters.status ? { status: filters.status as WorkOrderStatus } : {}),
            },
            include: {
              equipmentAsset: { select: { id: true, assetCode: true, name: true, status: true } },
              createdByUser: { select: { id: true, fullName: true } },
              assignedToUser: { select: { id: true, fullName: true } },
            },
            orderBy: [{ createdAt: 'desc' }],
            take: 120,
          }),
          tx.userBranchRole.findMany({
            where: { branchId: principal.activeBranchId },
            include: { user: { select: { id: true, fullName: true, isActive: true } } },
          }),
          tx.equipmentAsset.findMany({
            where: { branchId: principal.activeBranchId },
            select: { id: true, assetCode: true, name: true, status: true },
            orderBy: { assetCode: 'asc' },
          }),
        ]);

        const openStatuses = new Set<WorkOrderStatus>([
          WorkOrderStatus.OPEN,
          WorkOrderStatus.ASSIGNED,
          WorkOrderStatus.IN_PROGRESS,
          WorkOrderStatus.AWAITING_PARTS,
        ]);
        const openCount = workOrders.filter((w) => openStatuses.has(w.status)).length;
        const criticalOpenCount = workOrders.filter(
          (w) => openStatuses.has(w.status) && w.priority === WorkOrderPriority.CRITICAL,
        ).length;
        const totalRepairCostPaise = workOrders.reduce((acc, w) => acc + w.totalCostPaise, 0);

        return {
          workOrders,
          assets,
          technicians: branchUsers
            .filter((u) => u.user.isActive)
            .map((u) => ({ userId: u.user.id, fullName: u.user.fullName, role: u.role })),
          summary: {
            totalCount: workOrders.length,
            openCount,
            criticalOpenCount,
            totalRepairCostPaise,
          },
        };
      },
    );
  }

  async createWorkOrder(
    principal: AuthenticatedPrincipal,
    input: CreateWorkOrderInput,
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
        const branch = await tx.branch.findUnique({ where: { id: principal.activeBranchId } });
        if (!branch) throw new NotFoundException('Active branch not found.');

        if (input.equipmentAssetId) {
          const asset = await tx.equipmentAsset.findUnique({
            where: { id: input.equipmentAssetId },
          });
          if (!asset || asset.branchId !== principal.activeBranchId) {
            throw new NotFoundException('Linked equipment asset not found in active branch.');
          }
        }

        if (input.assignedToUserId) {
          const assignee = await tx.userBranchRole.findUnique({
            where: {
              userId_branchId: {
                userId: input.assignedToUserId,
                branchId: principal.activeBranchId,
              },
            },
          });
          if (!assignee) {
            throw new NotFoundException('Assigned technician does not belong to active branch.');
          }
        }

        const now = new Date();
        const financialYear = getIndianFinancialYearCode(now);
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`wo_seq:${branch.id}:${financialYear}`}))`;
        const count = await tx.workOrder.count({
          where: { branchId: branch.id, financialYear },
        });
        const workOrderNumber = `WO/${branch.code}/${financialYear}/${String(count + 1).padStart(5, '0')}`;
        const slaDueAt = computeWorkOrderSlaDueAt(now, input.priority);
        const initialStatus = input.assignedToUserId
          ? WorkOrderStatus.ASSIGNED
          : WorkOrderStatus.OPEN;

        const workOrder = await tx.workOrder.create({
          data: {
            organizationId: principal.organizationId,
            branchId: principal.activeBranchId,
            workOrderNumber,
            financialYear,
            equipmentAssetId: input.equipmentAssetId ?? null,
            title: input.title,
            description: input.description,
            priority: input.priority as WorkOrderPriority,
            status: initialStatus,
            assignedToUserId: input.assignedToUserId ?? null,
            externalVendorName: input.externalVendorName?.trim() || null,
            slaDueAt,
            createdByUserId: principal.userId,
          },
          include: {
            equipmentAsset: { select: { id: true, assetCode: true, name: true, status: true } },
            createdByUser: { select: { id: true, fullName: true } },
            assignedToUser: { select: { id: true, fullName: true } },
          },
        });

        if (
          input.equipmentAssetId &&
          (input.priority === 'HIGH' || input.priority === 'CRITICAL')
        ) {
          await tx.equipmentAsset.update({
            where: { id: input.equipmentAssetId },
            data: { status: EquipmentStatus.UNDER_MAINTENANCE },
          });
        }

        await this.auditService.recordWithTx(tx, {
          organizationId: principal.organizationId,
          branchId: principal.activeBranchId,
          actorUserId: principal.userId,
          actorRole: principal.activeRole,
          terminalId: principal.terminalId,
          action: 'WORK_ORDER_CREATED',
          entityType: 'WorkOrder',
          entityId: workOrder.id,
          metadata: {
            workOrderNumber: workOrder.workOrderNumber,
            priority: workOrder.priority,
            equipmentAssetId: workOrder.equipmentAssetId,
          },
          ipAddress,
        });

        return workOrder;
      },
    );

    this.realtime.emitToBranch(principal.activeBranchId, 'work_order:updated', {
      workOrderId: result.id,
      status: result.status,
      priority: result.priority,
    });

    return { workOrder: result };
  }

  async updateWorkOrder(
    principal: AuthenticatedPrincipal,
    woId: string,
    input: UpdateWorkOrderInput,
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
        const existing = await tx.workOrder.findUnique({ where: { id: woId } });
        if (!existing || existing.branchId !== principal.activeBranchId) {
          throw new NotFoundException('Work order not found in active branch.');
        }

        const partsCostPaise = input.partsCostPaise ?? existing.partsCostPaise;
        const laborCostPaise = input.laborCostPaise ?? existing.laborCostPaise;
        const totalCostPaise = partsCostPaise + laborCostPaise;
        const now = new Date();
        const isTerminal =
          input.status === WorkOrderStatus.COMPLETED || input.status === WorkOrderStatus.CANCELLED;

        const workOrder = await tx.workOrder.update({
          where: { id: existing.id },
          data: {
            status: input.status as WorkOrderStatus,
            ...(input.assignedToUserId !== undefined
              ? { assignedToUserId: input.assignedToUserId }
              : {}),
            ...(input.externalVendorName !== undefined
              ? { externalVendorName: input.externalVendorName.trim() || null }
              : {}),
            partsCostPaise,
            laborCostPaise,
            totalCostPaise,
            ...(input.resolutionNotes !== undefined
              ? { resolutionNotes: input.resolutionNotes.trim() || null }
              : {}),
            ...(input.proofRef !== undefined ? { proofRef: input.proofRef.trim() || null } : {}),
            ...(input.status === WorkOrderStatus.COMPLETED ? { completedAt: now } : {}),
          },
          include: {
            equipmentAsset: { select: { id: true, assetCode: true, name: true, status: true } },
            createdByUser: { select: { id: true, fullName: true } },
            assignedToUser: { select: { id: true, fullName: true } },
          },
        });

        if (isTerminal && existing.equipmentAssetId) {
          const otherActive = await tx.workOrder.count({
            where: {
              equipmentAssetId: existing.equipmentAssetId,
              id: { not: existing.id },
              status: {
                in: [
                  WorkOrderStatus.OPEN,
                  WorkOrderStatus.ASSIGNED,
                  WorkOrderStatus.IN_PROGRESS,
                  WorkOrderStatus.AWAITING_PARTS,
                ],
              },
            },
          });
          if (otherActive === 0) {
            await tx.equipmentAsset.update({
              where: { id: existing.equipmentAssetId },
              data: { status: EquipmentStatus.OPERATIONAL },
            });
          }
        }

        await this.auditService.recordWithTx(tx, {
          organizationId: principal.organizationId,
          branchId: principal.activeBranchId,
          actorUserId: principal.userId,
          actorRole: principal.activeRole,
          terminalId: principal.terminalId,
          action: 'WORK_ORDER_UPDATED',
          entityType: 'WorkOrder',
          entityId: workOrder.id,
          metadata: {
            workOrderNumber: workOrder.workOrderNumber,
            status: workOrder.status,
            totalCostPaise: workOrder.totalCostPaise,
          },
          ipAddress,
        });

        return workOrder;
      },
    );

    this.realtime.emitToBranch(principal.activeBranchId, 'work_order:updated', {
      workOrderId: result.id,
      status: result.status,
    });

    return { workOrder: result };
  }
}
