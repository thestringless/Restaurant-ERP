import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { KitchenStation, Prisma, withTenantContext } from '@chick-city/database';
import type {
  CreateMenuCategoryInput,
  CreateMenuItemInput,
  UpdateMenuItemInput,
} from '@chick-city/shared';
import { PrismaService } from '../../prisma/prisma.module';
import type { AuthenticatedPrincipal } from '../../common/types/request-context';
import { AggregatorsService } from '../aggregators/aggregators.service';
import { AuditService } from '../audit/audit.service';

@Injectable()
export class MenuService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(AggregatorsService) private readonly aggregatorsService: AggregatorsService,
  ) {}

  async getBranchMenu(principal: AuthenticatedPrincipal) {
    return withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const [categories, items, modifierGroups] = await Promise.all([
          tx.menuCategory.findMany({
            where: { branchId: principal.activeBranchId, isActive: true },
            orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
          }),
          tx.menuItem.findMany({
            where: { branchId: principal.activeBranchId },
            include: {
              category: { select: { id: true, name: true } },
              variants: { orderBy: { pricePaise: 'asc' } },
              modifierGroups: {
                include: {
                  group: {
                    include: { options: { orderBy: { priceDeltaPaise: 'asc' } } },
                  },
                },
              },
            },
            orderBy: [{ category: { sortOrder: 'asc' } }, { name: 'asc' }],
          }),
          tx.menuModifierGroup.findMany({
            where: { branchId: principal.activeBranchId },
            include: { options: { orderBy: { priceDeltaPaise: 'asc' } } },
            orderBy: { name: 'asc' },
          }),
        ]);

        return {
          categories,
          modifierGroups,
          items: items.map((item) => ({
            id: item.id,
            categoryId: item.categoryId,
            categoryName: item.category.name,
            sku: item.sku,
            name: item.name,
            description: item.description,
            basePricePaise: item.basePricePaise,
            gstRateBps: item.gstRateBps,
            hsnCode: item.hsnCode,
            kitchenStation: item.kitchenStation,
            isVeg: item.isVeg,
            isAvailable: item.isAvailable,
            prepTimeMinutes: item.prepTimeMinutes,
            variants: item.variants,
            modifierGroups: item.modifierGroups.map((link) => link.group),
          })),
        };
      },
    );
  }

  async createCategory(
    principal: AuthenticatedPrincipal,
    input: CreateMenuCategoryInput,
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
          const category = await tx.menuCategory.create({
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
            terminalId: principal.terminalId,
            action: 'MENU_CATEGORY_CREATED',
            entityType: 'MenuCategory',
            entityId: category.id,
            metadata: { name: category.name },
            ipAddress,
          });

          return category;
        },
      );
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException(`Category "${input.name}" already exists in this branch.`);
      }
      throw err;
    }
  }

  async createItem(
    principal: AuthenticatedPrincipal,
    input: CreateMenuItemInput,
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
          const category = await tx.menuCategory.findUnique({ where: { id: input.categoryId } });
          if (!category || category.branchId !== principal.activeBranchId) {
            throw new NotFoundException('Menu category not found in active branch.');
          }

          const item = await tx.menuItem.create({
            data: {
              organizationId: principal.organizationId,
              branchId: principal.activeBranchId,
              categoryId: input.categoryId,
              sku: input.sku,
              name: input.name,
              description: input.description,
              basePricePaise: input.basePricePaise,
              gstRateBps: input.gstRateBps,
              hsnCode: input.hsnCode,
              kitchenStation: input.kitchenStation as KitchenStation,
              isVeg: input.isVeg,
              prepTimeMinutes: input.prepTimeMinutes,
            },
          });

          if (input.variants && input.variants.length > 0) {
            for (const v of input.variants) {
              await tx.menuItemVariant.create({
                data: {
                  organizationId: principal.organizationId,
                  branchId: principal.activeBranchId,
                  menuItemId: item.id,
                  name: v.name,
                  pricePaise: v.pricePaise,
                },
              });
            }
          }

          if (input.modifierGroupIds && input.modifierGroupIds.length > 0) {
            for (const groupId of input.modifierGroupIds) {
              await tx.menuItemModifierGroup.create({
                data: {
                  organizationId: principal.organizationId,
                  branchId: principal.activeBranchId,
                  menuItemId: item.id,
                  groupId,
                },
              });
            }
          }

          await this.auditService.recordWithTx(tx, {
            organizationId: principal.organizationId,
            branchId: principal.activeBranchId,
            actorUserId: principal.userId,
            actorRole: principal.activeRole,
            terminalId: principal.terminalId,
            action: 'MENU_ITEM_CREATED',
            entityType: 'MenuItem',
            entityId: item.id,
            metadata: { sku: item.sku, name: item.name, station: item.kitchenStation },
            ipAddress,
          });

          return item;
        },
      );
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException(`Menu item SKU "${input.sku}" already exists in this branch.`);
      }
      throw err;
    }
  }

  async updateItem(
    principal: AuthenticatedPrincipal,
    itemId: string,
    input: UpdateMenuItemInput,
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
        const existing = await tx.menuItem.findUnique({ where: { id: itemId } });
        if (!existing || existing.branchId !== principal.activeBranchId) {
          throw new NotFoundException('Menu item not found.');
        }

        const updated = await tx.menuItem.update({
          where: { id: itemId },
          data: {
            ...(input.name !== undefined ? { name: input.name } : {}),
            ...(input.description !== undefined ? { description: input.description } : {}),
            ...(input.basePricePaise !== undefined ? { basePricePaise: input.basePricePaise } : {}),
            ...(input.gstRateBps !== undefined ? { gstRateBps: input.gstRateBps } : {}),
            ...(input.hsnCode !== undefined ? { hsnCode: input.hsnCode } : {}),
            ...(input.kitchenStation !== undefined
              ? { kitchenStation: input.kitchenStation as KitchenStation }
              : {}),
            ...(input.isVeg !== undefined ? { isVeg: input.isVeg } : {}),
            ...(input.isAvailable !== undefined ? { isAvailable: input.isAvailable } : {}),
            ...(input.prepTimeMinutes !== undefined
              ? { prepTimeMinutes: input.prepTimeMinutes }
              : {}),
          },
        });

        await this.auditService.recordWithTx(tx, {
          organizationId: principal.organizationId,
          branchId: principal.activeBranchId,
          actorUserId: principal.userId,
          actorRole: principal.activeRole,
          terminalId: principal.terminalId,
          action: 'MENU_ITEM_UPDATED',
          entityType: 'MenuItem',
          entityId: updated.id,
          metadata: { changedFields: Object.keys(input) },
          ipAddress,
        });

        return updated;
      },
    );
  }

  async toggleAvailability(
    principal: AuthenticatedPrincipal,
    itemId: string,
    isAvailable: boolean,
    ipAddress: string | null,
  ) {
    const updated = await withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const existing = await tx.menuItem.findUnique({ where: { id: itemId } });
        if (!existing || existing.branchId !== principal.activeBranchId) {
          throw new NotFoundException('Menu item not found.');
        }

        const saved = await tx.menuItem.update({
          where: { id: itemId },
          data: { isAvailable },
        });

        await this.auditService.recordWithTx(tx, {
          organizationId: principal.organizationId,
          branchId: principal.activeBranchId,
          actorUserId: principal.userId,
          actorRole: principal.activeRole,
          terminalId: principal.terminalId,
          action: 'MENU_ITEM_AVAILABILITY_CHANGED',
          entityType: 'MenuItem',
          entityId: saved.id,
          metadata: { sku: saved.sku, name: saved.name, isAvailable },
          ipAddress,
        });

        return saved;
      },
    );

    await this.aggregatorsService.syncItemAvailabilityForMenuItem(
      principal,
      updated.id,
      isAvailable,
      ipAddress,
    );

    return updated;
  }
}
