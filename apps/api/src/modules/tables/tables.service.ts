import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, TableStatus, withTenantContext } from '@chick-city/database';
import type {
  CreateFloorSectionInput,
  CreateFloorTableInput,
  MergeTableInput,
  SeatTableInput,
  TransferTableInput,
  UpdateFloorTableInput,
  UpdateTableStatusInput,
} from '@chick-city/shared';
import { PrismaService } from '../../prisma/prisma.module';
import type { AuthenticatedPrincipal } from '../../common/types/request-context';
import { AuditService } from '../audit/audit.service';
import { RealtimeGateway } from '../realtime/realtime.module';

@Injectable()
export class TablesService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(RealtimeGateway) private readonly realtime: RealtimeGateway,
  ) {}

  async getFloorOverview(principal: AuthenticatedPrincipal) {
    return withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const [sections, tables, openOrders] = await Promise.all([
          tx.floorSection.findMany({
            where: { branchId: principal.activeBranchId, isActive: true },
            orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
          }),
          tx.floorTable.findMany({
            where: { branchId: principal.activeBranchId, isActive: true },
            include: { section: { select: { id: true, name: true } } },
            orderBy: [{ section: { sortOrder: 'asc' } }, { code: 'asc' }],
          }),
          tx.order.findMany({
            where: {
              branchId: principal.activeBranchId,
              status: { in: ['OPEN', 'IN_KITCHEN', 'READY', 'SERVED'] },
              tableId: { not: null },
            },
            select: {
              id: true,
              orderNumber: true,
              status: true,
              totalPaise: true,
              createdAt: true,
            },
          }),
        ]);

        const orderMap = new Map(openOrders.map((o) => [o.id, o]));
        const nowMs = Date.now();

        const enrichedTables = tables.map((t) => {
          const activeOrder = t.activeOrderId ? orderMap.get(t.activeOrderId) ?? null : null;
          const dwellMinutes =
            t.seatedAt && t.status !== TableStatus.VACANT
              ? Math.max(0, Math.round((nowMs - t.seatedAt.getTime()) / 60_000))
              : 0;

          return {
            id: t.id,
            sectionId: t.sectionId,
            sectionName: t.section.name,
            code: t.code,
            capacity: t.capacity,
            status: t.status,
            posX: t.posX,
            posY: t.posY,
            currentPax: t.currentPax,
            activeOrderId: t.activeOrderId,
            activeOrder,
            mergedIntoTableId: t.mergedIntoTableId,
            seatedAt: t.seatedAt?.toISOString() ?? null,
            dwellMinutes,
          };
        });

        const totalTables = enrichedTables.length;
        const occupiedTables = enrichedTables.filter(
          (t) =>
            t.status === TableStatus.OCCUPIED ||
            t.status === TableStatus.KOT_SENT ||
            t.status === TableStatus.FOOD_SERVED ||
            t.status === TableStatus.BILL_PRINTED,
        );
        const vacantCount = enrichedTables.filter((t) => t.status === TableStatus.VACANT).length;
        const cleaningCount = enrichedTables.filter((t) => t.status === TableStatus.CLEANING).length;
        const reservedCount = enrichedTables.filter((t) => t.status === TableStatus.RESERVED).length;
        const totalCapacity = enrichedTables.reduce((acc, t) => acc + t.capacity, 0);
        const activePax = enrichedTables.reduce((acc, t) => acc + t.currentPax, 0);

        return {
          sections,
          tables: enrichedTables,
          summary: {
            totalTables,
            occupiedCount: occupiedTables.length,
            vacantCount,
            cleaningCount,
            reservedCount,
            totalCapacity,
            activePax,
            occupancyPct: totalTables > 0 ? Math.round((occupiedTables.length / totalTables) * 100) : 0,
          },
        };
      },
    );
  }

  async createSection(
    principal: AuthenticatedPrincipal,
    input: CreateFloorSectionInput,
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
          const section = await tx.floorSection.create({
            data: {
              organizationId: principal.organizationId,
              branchId: principal.activeBranchId,
              name: input.name,
              sortOrder: input.sortOrder,
            },
          });

          await this.auditService.recordWithTx(tx, {
            organizationId: principal.organizationId,
            branchId: principal.activeBranchId,
            actorUserId: principal.userId,
            actorRole: principal.activeRole,
            action: 'FLOOR_SECTION_CREATED',
            entityType: 'FloorSection',
            entityId: section.id,
            metadata: { name: section.name },
            ipAddress,
          });

          return section;
        },
      );
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException(`Section "${input.name}" already exists.`);
      }
      throw err;
    }
  }

  async createTable(
    principal: AuthenticatedPrincipal,
    input: CreateFloorTableInput,
    ipAddress: string | null,
  ) {
    try {
      const table = await withTenantContext(
        this.prisma,
        {
          orgId: principal.organizationId,
          branchIds: principal.assignedBranchIds,
          actorUserId: principal.userId,
          bypassBranchScope: principal.bypassBranchScope,
        },
        async (tx) => {
          const section = await tx.floorSection.findUnique({ where: { id: input.sectionId } });
          if (!section || section.branchId !== principal.activeBranchId) {
            throw new NotFoundException('Floor section not found in active branch.');
          }

          const created = await tx.floorTable.create({
            data: {
              organizationId: principal.organizationId,
              branchId: principal.activeBranchId,
              sectionId: input.sectionId,
              code: input.code,
              capacity: input.capacity,
              posX: input.posX,
              posY: input.posY,
            },
          });

          await this.auditService.recordWithTx(tx, {
            organizationId: principal.organizationId,
            branchId: principal.activeBranchId,
            actorUserId: principal.userId,
            actorRole: principal.activeRole,
            action: 'FLOOR_TABLE_CREATED',
            entityType: 'FloorTable',
            entityId: created.id,
            metadata: { code: created.code, capacity: created.capacity },
            ipAddress,
          });

          return created;
        },
      );

      this.realtime.emitToBranch(principal.activeBranchId, 'table:updated', { tableId: table.id });
      return table;
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException(`Table code "${input.code}" already exists in this branch.`);
      }
      throw err;
    }
  }

  async updateTable(
    principal: AuthenticatedPrincipal,
    tableId: string,
    input: UpdateFloorTableInput,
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
        const existing = await tx.floorTable.findUnique({ where: { id: tableId } });
        if (!existing || existing.branchId !== principal.activeBranchId) {
          throw new NotFoundException('Table not found.');
        }
        return tx.floorTable.update({
          where: { id: tableId },
          data: {
            ...(input.capacity !== undefined ? { capacity: input.capacity } : {}),
            ...(input.posX !== undefined ? { posX: input.posX } : {}),
            ...(input.posY !== undefined ? { posY: input.posY } : {}),
            ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
          },
        });
      },
    );
  }

  async seatTable(
    principal: AuthenticatedPrincipal,
    tableId: string,
    input: SeatTableInput,
    ipAddress: string | null,
  ) {
    const res = await withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const table = await tx.floorTable.findUnique({ where: { id: tableId } });
        if (!table || table.branchId !== principal.activeBranchId) {
          throw new NotFoundException('Table not found.');
        }
        if (table.status !== TableStatus.VACANT && table.status !== TableStatus.RESERVED) {
          throw new BadRequestException(`Table ${table.code} is currently ${table.status}.`);
        }

        const now = new Date();
        const updated = await tx.floorTable.update({
          where: { id: tableId },
          data: {
            status: TableStatus.OCCUPIED,
            currentPax: input.pax,
            seatedAt: now,
            mergedIntoTableId: null,
          },
        });

        await tx.tableOccupancySession.create({
          data: {
            organizationId: principal.organizationId,
            branchId: principal.activeBranchId,
            tableId: table.id,
            pax: input.pax,
            seatedAt: now,
            waiterUserId: principal.userId,
          },
        });

        await this.auditService.recordWithTx(tx, {
          organizationId: principal.organizationId,
          branchId: principal.activeBranchId,
          actorUserId: principal.userId,
          actorRole: principal.activeRole,
          terminalId: principal.terminalId,
          action: 'TABLE_SEATED',
          entityType: 'FloorTable',
          entityId: table.id,
          metadata: { code: table.code, pax: input.pax },
          ipAddress,
        });

        return updated;
      },
    );

    this.realtime.emitToBranch(principal.activeBranchId, 'table:updated', {
      tableId: res.id,
      status: res.status,
    });
    return res;
  }

  async updateTableStatus(
    principal: AuthenticatedPrincipal,
    tableId: string,
    input: UpdateTableStatusInput,
    ipAddress: string | null,
  ) {
    const res = await withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const table = await tx.floorTable.findUnique({ where: { id: tableId } });
        if (!table || table.branchId !== principal.activeBranchId) {
          throw new NotFoundException('Table not found.');
        }

        const targetStatus = input.status as TableStatus;
        if (
          (targetStatus === TableStatus.VACANT || targetStatus === TableStatus.CLEANING) &&
          table.activeOrderId
        ) {
          const activeOrder = await tx.order.findUnique({ where: { id: table.activeOrderId } });
          if (
            activeOrder &&
            (activeOrder.status === 'OPEN' ||
              activeOrder.status === 'IN_KITCHEN' ||
              activeOrder.status === 'READY')
          ) {
            throw new BadRequestException(
              `Cannot clear ${table.code} while order ${activeOrder.orderNumber} is ${activeOrder.status}.`,
            );
          }
        }

        const now = new Date();
        const isClearing =
          targetStatus === TableStatus.VACANT || targetStatus === TableStatus.CLEANING;

        if (isClearing) {
          const openSession = await tx.tableOccupancySession.findFirst({
            where: { tableId: table.id, vacatedAt: null },
            orderBy: { seatedAt: 'desc' },
          });
          if (openSession) {
            const dwellMinutes = Math.max(
              0,
              Math.round((now.getTime() - openSession.seatedAt.getTime()) / 60_000),
            );
            await tx.tableOccupancySession.update({
              where: { id: openSession.id },
              data: { vacatedAt: now, dwellMinutes },
            });
          }

          // Free any secondary tables merged into this table
          await tx.floorTable.updateMany({
            where: { mergedIntoTableId: table.id },
            data: {
              status: TableStatus.CLEANING,
              mergedIntoTableId: null,
              activeOrderId: null,
              currentPax: 0,
              seatedAt: null,
            },
          });
        }

        const updated = await tx.floorTable.update({
          where: { id: tableId },
          data: {
            status: targetStatus,
            ...(isClearing
              ? {
                  activeOrderId: null,
                  currentPax: 0,
                  seatedAt: null,
                  mergedIntoTableId: null,
                }
              : {}),
          },
        });

        await this.auditService.recordWithTx(tx, {
          organizationId: principal.organizationId,
          branchId: principal.activeBranchId,
          actorUserId: principal.userId,
          actorRole: principal.activeRole,
          terminalId: principal.terminalId,
          action: 'TABLE_STATUS_UPDATED',
          entityType: 'FloorTable',
          entityId: table.id,
          metadata: { code: table.code, fromStatus: table.status, toStatus: targetStatus },
          ipAddress,
        });

        return updated;
      },
    );

    this.realtime.emitToBranch(principal.activeBranchId, 'table:updated', {
      tableId: res.id,
      status: res.status,
    });
    return res;
  }

  async transferTable(
    principal: AuthenticatedPrincipal,
    input: TransferTableInput,
    ipAddress: string | null,
  ) {
    if (input.fromTableId === input.toTableId) {
      throw new BadRequestException('Source and destination tables must be different.');
    }

    const res = await withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const [fromTable, toTable] = await Promise.all([
          tx.floorTable.findUnique({ where: { id: input.fromTableId } }),
          tx.floorTable.findUnique({ where: { id: input.toTableId } }),
        ]);

        if (
          !fromTable ||
          !toTable ||
          fromTable.branchId !== principal.activeBranchId ||
          toTable.branchId !== principal.activeBranchId
        ) {
          throw new NotFoundException('Table not found in active branch.');
        }

        if (fromTable.status === TableStatus.VACANT) {
          throw new BadRequestException(`Source table ${fromTable.code} is vacant.`);
        }
        if (toTable.status !== TableStatus.VACANT || toTable.activeOrderId) {
          throw new BadRequestException(`Destination table ${toTable.code} is not vacant.`);
        }

        const updatedTarget = await tx.floorTable.update({
          where: { id: toTable.id },
          data: {
            status: fromTable.status,
            currentPax: fromTable.currentPax,
            activeOrderId: fromTable.activeOrderId,
            seatedAt: fromTable.seatedAt,
          },
        });

        await tx.floorTable.update({
          where: { id: fromTable.id },
          data: {
            status: TableStatus.VACANT,
            currentPax: 0,
            activeOrderId: null,
            seatedAt: null,
            mergedIntoTableId: null,
          },
        });

        if (fromTable.activeOrderId) {
          await tx.order.update({
            where: { id: fromTable.activeOrderId },
            data: { tableId: toTable.id },
          });
        }

        await tx.tableOccupancySession.updateMany({
          where: { tableId: fromTable.id, vacatedAt: null },
          data: { tableId: toTable.id },
        });

        await this.auditService.recordWithTx(tx, {
          organizationId: principal.organizationId,
          branchId: principal.activeBranchId,
          actorUserId: principal.userId,
          actorRole: principal.activeRole,
          terminalId: principal.terminalId,
          action: 'TABLE_TRANSFERRED',
          entityType: 'FloorTable',
          entityId: toTable.id,
          metadata: {
            fromCode: fromTable.code,
            toCode: toTable.code,
            orderId: fromTable.activeOrderId,
          },
          ipAddress,
        });

        return { fromTableId: fromTable.id, toTable: updatedTarget };
      },
    );

    this.realtime.emitToBranch(principal.activeBranchId, 'table:updated', {
      fromTableId: input.fromTableId,
      toTableId: input.toTableId,
    });
    return res;
  }

  async mergeTables(
    principal: AuthenticatedPrincipal,
    input: MergeTableInput,
    ipAddress: string | null,
  ) {
    if (input.primaryTableId === input.secondaryTableId) {
      throw new BadRequestException('Select two distinct tables to merge.');
    }

    const res = await withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const [primary, secondary] = await Promise.all([
          tx.floorTable.findUnique({ where: { id: input.primaryTableId } }),
          tx.floorTable.findUnique({ where: { id: input.secondaryTableId } }),
        ]);

        if (
          !primary ||
          !secondary ||
          primary.branchId !== principal.activeBranchId ||
          secondary.branchId !== principal.activeBranchId
        ) {
          throw new NotFoundException('Tables not found in active branch.');
        }

        if (secondary.status !== TableStatus.VACANT || secondary.activeOrderId) {
          throw new BadRequestException(`Secondary table ${secondary.code} must be vacant to merge.`);
        }

        const updatedSecondary = await tx.floorTable.update({
          where: { id: secondary.id },
          data: {
            status:
              primary.status === TableStatus.VACANT ? TableStatus.OCCUPIED : primary.status,
            mergedIntoTableId: primary.id,
            activeOrderId: primary.activeOrderId,
            seatedAt: primary.seatedAt ?? new Date(),
          },
        });

        await this.auditService.recordWithTx(tx, {
          organizationId: principal.organizationId,
          branchId: principal.activeBranchId,
          actorUserId: principal.userId,
          actorRole: principal.activeRole,
          terminalId: principal.terminalId,
          action: 'TABLE_MERGED',
          entityType: 'FloorTable',
          entityId: primary.id,
          metadata: { primaryCode: primary.code, secondaryCode: secondary.code },
          ipAddress,
        });

        return updatedSecondary;
      },
    );

    this.realtime.emitToBranch(principal.activeBranchId, 'table:updated', {
      primaryTableId: input.primaryTableId,
      secondaryTableId: input.secondaryTableId,
    });
    return res;
  }
}
