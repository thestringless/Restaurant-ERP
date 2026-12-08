import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  IngredientUnit,
  Prisma,
  Role,
  StockMovementType,
  WastageReason,
  withTenantContext,
} from '@chick-city/database';
import {
  WASTAGE_MANAGER_PIN_THRESHOLD_PAISE,
  computeIngredientCostPaise,
  type CreateIngredientInput,
  type RecordStockCountInput,
  type RecordWastageInput,
  type UpdateIngredientInput,
  type UpsertRecipeBomInput,
} from '@chick-city/shared';
import type { AuthenticatedPrincipal } from '../../common/types/request-context';
import { PrismaService } from '../../prisma/prisma.module';
import { AuditService } from '../audit/audit.service';
import { PinOverrideService } from '../billing/pin-override.service';
import { RealtimeGateway } from '../realtime/realtime.module';

export interface LowStockAlert {
  ingredientId: string;
  sku: string;
  name: string;
  currentStockBase: number;
  parLevelBase: number;
}

@Injectable()
export class InventoryService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(RealtimeGateway) private readonly realtime: RealtimeGateway,
    @Inject(PinOverrideService) private readonly pinOverride: PinOverrideService,
  ) {}

  async listInventory(
    principal: AuthenticatedPrincipal,
    filters: { category?: string; lowStockOnly?: boolean; search?: string },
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
        const ingredients = await tx.ingredient.findMany({
          where: {
            branchId: principal.activeBranchId,
            ...(filters.category ? { category: filters.category } : {}),
            ...(filters.search
              ? {
                  OR: [
                    { name: { contains: filters.search, mode: 'insensitive' } },
                    { sku: { contains: filters.search, mode: 'insensitive' } },
                  ],
                }
              : {}),
          },
          orderBy: [{ category: 'asc' }, { name: 'asc' }],
        });

        const enriched = ingredients.map((ing) => {
          const stockValuePaise = computeIngredientCostPaise(
            Math.max(0, ing.currentStockBase),
            ing.unit as 'GRAM' | 'ML' | 'PIECE',
            ing.avgCostPerPackPaise,
          );
          const isLowStock = ing.currentStockBase <= ing.parLevelBase;
          return {
            ...ing,
            stockValuePaise,
            isLowStock,
          };
        });

        const visible = filters.lowStockOnly ? enriched.filter((i) => i.isLowStock) : enriched;
        const lowStockCount = enriched.filter((i) => i.isLowStock && i.isActive).length;
        const totalValuationPaise = enriched.reduce((acc, i) => acc + i.stockValuePaise, 0);

        return {
          ingredients: visible,
          summary: {
            totalCount: enriched.length,
            lowStockCount,
            totalValuationPaise,
          },
        };
      },
    );
  }

  async createIngredient(
    principal: AuthenticatedPrincipal,
    input: CreateIngredientInput,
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
          const ingredient = await tx.ingredient.create({
            data: {
              organizationId: principal.organizationId,
              branchId: principal.activeBranchId,
              sku: input.sku,
              name: input.name,
              category: input.category,
              unit: input.unit as IngredientUnit,
              parLevelBase: input.parLevelBase,
              currentStockBase: input.currentStockBase,
              avgCostPerPackPaise: input.avgCostPerPackPaise,
              gstRateBps: input.gstRateBps,
            },
          });

          if (input.currentStockBase > 0) {
            const totalCostPaise = computeIngredientCostPaise(
              input.currentStockBase,
              input.unit,
              input.avgCostPerPackPaise,
            );
            await tx.stockLedgerEntry.create({
              data: {
                organizationId: principal.organizationId,
                branchId: principal.activeBranchId,
                ingredientId: ingredient.id,
                movementType: StockMovementType.OPENING,
                qtyDeltaBase: input.currentStockBase,
                balanceAfter: input.currentStockBase,
                unitCostPaise: input.avgCostPerPackPaise,
                totalCostPaise,
                referenceType: 'INGREDIENT_CREATED',
                referenceId: ingredient.id,
                notes: 'Initial opening stock upon SKU creation',
                createdByUserId: principal.userId,
              },
            });
          }

          await this.auditService.recordWithTx(tx, {
            organizationId: principal.organizationId,
            branchId: principal.activeBranchId,
            actorUserId: principal.userId,
            actorRole: principal.activeRole,
            terminalId: principal.terminalId,
            action: 'INGREDIENT_CREATED',
            entityType: 'Ingredient',
            entityId: ingredient.id,
            metadata: {
              sku: ingredient.sku,
              name: ingredient.name,
              unit: ingredient.unit,
              openingStockBase: ingredient.currentStockBase,
            },
            ipAddress,
          });

          return { ingredient };
        },
      );
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException(`Ingredient SKU "${input.sku}" already exists in this branch.`);
      }
      throw err;
    }
  }

  async updateIngredient(
    principal: AuthenticatedPrincipal,
    ingredientId: string,
    input: UpdateIngredientInput,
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
        const existing = await tx.ingredient.findUnique({ where: { id: ingredientId } });
        if (!existing || existing.branchId !== principal.activeBranchId) {
          throw new NotFoundException('Ingredient not found in active branch.');
        }

        const updated = await tx.ingredient.update({
          where: { id: ingredientId },
          data: {
            ...(input.name !== undefined ? { name: input.name } : {}),
            ...(input.category !== undefined ? { category: input.category } : {}),
            ...(input.parLevelBase !== undefined ? { parLevelBase: input.parLevelBase } : {}),
            ...(input.avgCostPerPackPaise !== undefined
              ? { avgCostPerPackPaise: input.avgCostPerPackPaise }
              : {}),
            ...(input.gstRateBps !== undefined ? { gstRateBps: input.gstRateBps } : {}),
            ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
          },
        });

        await this.auditService.recordWithTx(tx, {
          organizationId: principal.organizationId,
          branchId: principal.activeBranchId,
          actorUserId: principal.userId,
          actorRole: principal.activeRole,
          terminalId: principal.terminalId,
          action: 'INGREDIENT_UPDATED',
          entityType: 'Ingredient',
          entityId: updated.id,
          metadata: { sku: updated.sku, parLevelBase: updated.parLevelBase },
          ipAddress,
        });

        return { ingredient: updated };
      },
    );
  }

  async listLedger(principal: AuthenticatedPrincipal, ingredientId?: string) {
    return withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const entries = await tx.stockLedgerEntry.findMany({
          where: {
            branchId: principal.activeBranchId,
            ...(ingredientId ? { ingredientId } : {}),
          },
          include: {
            ingredient: { select: { id: true, sku: true, name: true, unit: true } },
            createdByUser: { select: { id: true, fullName: true } },
          },
          orderBy: { createdAt: 'desc' },
          take: 150,
        });
        return { entries };
      },
    );
  }

  async listRecipes(principal: AuthenticatedPrincipal) {
    return withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const menuItems = await tx.menuItem.findMany({
          where: { branchId: principal.activeBranchId },
          include: {
            category: { select: { name: true } },
            variants: true,
            recipeBomItems: {
              include: {
                ingredient: true,
              },
              orderBy: { createdAt: 'asc' },
            },
          },
          orderBy: [{ category: { sortOrder: 'asc' } }, { name: 'asc' }],
        });

        return {
          recipes: menuItems.map((item) => {
            const baseLines = item.recipeBomItems.filter((r) => !r.variantId);
            const linesWithCost = baseLines.map((line) => {
              const effectiveQty = Math.round((line.quantityBase * 100) / line.yieldFactorPct);
              const costPaise = computeIngredientCostPaise(
                effectiveQty,
                line.ingredient.unit as 'GRAM' | 'ML' | 'PIECE',
                line.ingredient.avgCostPerPackPaise,
              );
              return {
                id: line.id,
                ingredientId: line.ingredientId,
                ingredientSku: line.ingredient.sku,
                ingredientName: line.ingredient.name,
                unit: line.ingredient.unit,
                quantityBase: line.quantityBase,
                yieldFactorPct: line.yieldFactorPct,
                notes: line.notes,
                estimatedCostPaise: costPaise,
              };
            });
            const foodCostPaise = linesWithCost.reduce((acc, l) => acc + l.estimatedCostPaise, 0);
            const foodCostPct =
              item.basePricePaise > 0
                ? Number(((foodCostPaise * 100) / item.basePricePaise).toFixed(1))
                : 0;

            return {
              menuItemId: item.id,
              sku: item.sku,
              name: item.name,
              categoryName: item.category.name,
              sellingPricePaise: item.basePricePaise,
              foodCostPaise,
              foodCostPct,
              variants: item.variants,
              bomLines: linesWithCost,
              allVariantBomRows: item.recipeBomItems,
            };
          }),
        };
      },
    );
  }

  async upsertRecipeBom(
    principal: AuthenticatedPrincipal,
    input: UpsertRecipeBomInput,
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
        const menuItem = await tx.menuItem.findUnique({ where: { id: input.menuItemId } });
        if (!menuItem || menuItem.branchId !== principal.activeBranchId) {
          throw new NotFoundException('Menu item not found in active branch.');
        }

        if (input.variantId) {
          const variant = await tx.menuItemVariant.findUnique({ where: { id: input.variantId } });
          if (!variant || variant.menuItemId !== menuItem.id) {
            throw new BadRequestException('Selected variant does not belong to menu item.');
          }
        }

        const ingIds = input.items.map((i) => i.ingredientId);
        const ingredients = await tx.ingredient.findMany({
          where: { id: { in: ingIds }, branchId: principal.activeBranchId },
        });
        if (ingredients.length !== new Set(ingIds).size) {
          throw new NotFoundException('One or more BOM ingredients were not found in this branch.');
        }

        await tx.recipeBomItem.deleteMany({
          where: {
            branchId: principal.activeBranchId,
            menuItemId: input.menuItemId,
            variantId: input.variantId ?? null,
          },
        });

        for (const line of input.items) {
          await tx.recipeBomItem.create({
            data: {
              organizationId: principal.organizationId,
              branchId: principal.activeBranchId,
              menuItemId: input.menuItemId,
              variantId: input.variantId ?? null,
              ingredientId: line.ingredientId,
              quantityBase: line.quantityBase,
              yieldFactorPct: line.yieldFactorPct,
              notes: line.notes?.trim() || null,
            },
          });
        }

        await this.auditService.recordWithTx(tx, {
          organizationId: principal.organizationId,
          branchId: principal.activeBranchId,
          actorUserId: principal.userId,
          actorRole: principal.activeRole,
          terminalId: principal.terminalId,
          action: 'RECIPE_BOM_UPDATED',
          entityType: 'MenuItem',
          entityId: menuItem.id,
          metadata: {
            sku: menuItem.sku,
            variantId: input.variantId ?? null,
            ingredientCount: input.items.length,
          },
          ipAddress,
        });

        return { ok: true, menuItemId: menuItem.id, count: input.items.length };
      },
    );
  }

  async recordStockCount(
    principal: AuthenticatedPrincipal,
    input: RecordStockCountInput,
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
        const sortedCounts = [...input.counts].sort((a, b) =>
          a.ingredientId.localeCompare(b.ingredientId),
        );
        const adjustments = [];
        const lowAlerts: LowStockAlert[] = [];

        for (const c of sortedCounts) {
          await tx.$executeRaw`SELECT id FROM ingredients WHERE id = ${c.ingredientId} FOR UPDATE`;
          const ing = await tx.ingredient.findUnique({ where: { id: c.ingredientId } });
          if (!ing || ing.branchId !== principal.activeBranchId) {
            throw new NotFoundException(`Ingredient ${c.ingredientId} not found in active branch.`);
          }

          const deltaBase = c.countedQtyBase - ing.currentStockBase;
          if (deltaBase === 0) continue;

          const updated = await tx.ingredient.update({
            where: { id: ing.id },
            data: { currentStockBase: c.countedQtyBase },
          });

          const totalCostPaise = computeIngredientCostPaise(
            deltaBase,
            ing.unit as 'GRAM' | 'ML' | 'PIECE',
            ing.avgCostPerPackPaise,
          );

          await tx.stockLedgerEntry.create({
            data: {
              organizationId: principal.organizationId,
              branchId: principal.activeBranchId,
              ingredientId: ing.id,
              movementType: StockMovementType.STOCK_COUNT_ADJUSTMENT,
              qtyDeltaBase: deltaBase,
              balanceAfter: c.countedQtyBase,
              unitCostPaise: ing.avgCostPerPackPaise,
              totalCostPaise,
              referenceType: 'STOCK_COUNT',
              notes: input.reason,
              createdByUserId: principal.userId,
            },
          });

          adjustments.push({
            ingredientId: ing.id,
            sku: ing.sku,
            previousStockBase: ing.currentStockBase,
            countedQtyBase: c.countedQtyBase,
            deltaBase,
          });

          if (updated.currentStockBase <= updated.parLevelBase) {
            lowAlerts.push({
              ingredientId: updated.id,
              sku: updated.sku,
              name: updated.name,
              currentStockBase: updated.currentStockBase,
              parLevelBase: updated.parLevelBase,
            });
          }
        }

        await this.auditService.recordWithTx(tx, {
          organizationId: principal.organizationId,
          branchId: principal.activeBranchId,
          actorUserId: principal.userId,
          actorRole: principal.activeRole,
          terminalId: principal.terminalId,
          action: 'STOCK_COUNT_RECORDED',
          entityType: 'Ingredient',
          entityId: adjustments[0]?.ingredientId ?? principal.activeBranchId,
          metadata: { reason: input.reason, adjustedCount: adjustments.length },
          ipAddress,
        });

        return { adjustments, lowAlerts };
      },
    );

    if (result.lowAlerts.length > 0) {
      this.realtime.emitToBranch(principal.activeBranchId, 'stock:low', {
        alerts: result.lowAlerts,
      });
    }

    return { adjustments: result.adjustments };
  }

  /**
   * Automatically deducts Recipe BOM ingredient stock during order/add-on KOT creation.
   * Never throws if an item has no BOM configured.
   */
  async deductStockForOrderWithTx(
    tx: Prisma.TransactionClient,
    params: {
      principal: AuthenticatedPrincipal;
      orderId: string;
      orderNumber: string;
      lines: Array<{ menuItemId: string; variantId: string | null; quantity: number }>;
    },
  ): Promise<LowStockAlert[]> {
    const menuItemIds = Array.from(new Set(params.lines.map((l) => l.menuItemId)));
    if (menuItemIds.length === 0) return [];

    const allBomRows = await tx.recipeBomItem.findMany({
      where: {
        branchId: params.principal.activeBranchId,
        menuItemId: { in: menuItemIds },
      },
    });
    if (allBomRows.length === 0) return [];

    const deductByIngredient = new Map<string, number>();

    for (const line of params.lines) {
      let matchingBom = line.variantId
        ? allBomRows.filter((b) => b.menuItemId === line.menuItemId && b.variantId === line.variantId)
        : [];
      if (matchingBom.length === 0) {
        matchingBom = allBomRows.filter((b) => b.menuItemId === line.menuItemId && !b.variantId);
      }

      for (const b of matchingBom) {
        const perServeBase = Math.round((b.quantityBase * 100) / b.yieldFactorPct);
        const totalLineDeduct = perServeBase * line.quantity;
        deductByIngredient.set(
          b.ingredientId,
          (deductByIngredient.get(b.ingredientId) ?? 0) + totalLineDeduct,
        );
      }
    }

    if (deductByIngredient.size === 0) return [];

    const sortedIngIds = Array.from(deductByIngredient.keys()).sort();
    const lowAlerts: LowStockAlert[] = [];

    for (const ingId of sortedIngIds) {
      const qtyToDeduct = deductByIngredient.get(ingId) ?? 0;
      if (qtyToDeduct <= 0) continue;

      await tx.$executeRaw`SELECT id FROM ingredients WHERE id = ${ingId} FOR UPDATE`;
      const ing = await tx.ingredient.findUnique({ where: { id: ingId } });
      if (!ing) continue;

      const newBalance = ing.currentStockBase - qtyToDeduct;
      await tx.ingredient.update({
        where: { id: ing.id },
        data: { currentStockBase: newBalance },
      });

      const costDeltaPaise = computeIngredientCostPaise(
        -qtyToDeduct,
        ing.unit as 'GRAM' | 'ML' | 'PIECE',
        ing.avgCostPerPackPaise,
      );

      await tx.stockLedgerEntry.create({
        data: {
          organizationId: params.principal.organizationId,
          branchId: params.principal.activeBranchId,
          ingredientId: ing.id,
          movementType: StockMovementType.SALE_DEDUCTION,
          qtyDeltaBase: -qtyToDeduct,
          balanceAfter: newBalance,
          unitCostPaise: ing.avgCostPerPackPaise,
          totalCostPaise: costDeltaPaise,
          referenceType: 'Order',
          referenceId: params.orderId,
          notes: `Auto BOM deduction for order ${params.orderNumber}`,
          createdByUserId: params.principal.userId,
        },
      });

      if (newBalance <= ing.parLevelBase) {
        lowAlerts.push({
          ingredientId: ing.id,
          sku: ing.sku,
          name: ing.name,
          currentStockBase: newBalance,
          parLevelBase: ing.parLevelBase,
        });
      }
    }

    return lowAlerts;
  }

  async listWastage(principal: AuthenticatedPrincipal) {
    return withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const records = await tx.wastageRecord.findMany({
          where: { branchId: principal.activeBranchId },
          include: {
            ingredient: { select: { id: true, sku: true, name: true, unit: true } },
            recordedByUser: { select: { id: true, fullName: true } },
            approvedByUser: { select: { id: true, fullName: true } },
          },
          orderBy: { createdAt: 'desc' },
          take: 100,
        });
        return { records };
      },
    );
  }

  async recordWastage(
    principal: AuthenticatedPrincipal,
    input: RecordWastageInput,
    ipAddress: string | null,
  ) {
    const ingPreview = await withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const ing = await tx.ingredient.findUnique({ where: { id: input.ingredientId } });
        if (!ing || ing.branchId !== principal.activeBranchId) {
          throw new NotFoundException('Ingredient not found in active branch.');
        }
        return ing;
      },
    );

    const estimatedCostPaise = computeIngredientCostPaise(
      input.quantityBase,
      ingPreview.unit as 'GRAM' | 'ML' | 'PIECE',
      ingPreview.avgCostPerPackPaise,
    );

    const overrideApprover = await this.pinOverride.verifyManagerPin({
      principal,
      managerPin: input.managerPin,
      actionContext: 'high-value inventory wastage',
      entityType: 'Ingredient',
      entityId: input.ingredientId,
      ipAddress,
    });

    const isPrivilegedRole =
      principal.activeRole === Role.OWNER || principal.activeRole === Role.BRANCH_MANAGER;
    if (
      estimatedCostPaise > WASTAGE_MANAGER_PIN_THRESHOLD_PAISE &&
      !isPrivilegedRole &&
      !overrideApprover
    ) {
      await this.pinOverride.recordAbacDenial({
        principal,
        action: 'ABAC_WASTAGE_DENIED',
        entityType: 'Ingredient',
        entityId: input.ingredientId,
        reason: 'Wastage exceeding ₹1,000 requires live Manager or Owner PIN approval.',
        metadata: { quantityBase: input.quantityBase, estimatedCostPaise },
        ipAddress,
      });
      throw new ForbiddenException(
        'Wastage exceeding ₹1,000 requires live Manager or Owner PIN approval.',
      );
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
        await tx.$executeRaw`SELECT id FROM ingredients WHERE id = ${input.ingredientId} FOR UPDATE`;
        const ing = await tx.ingredient.findUnique({ where: { id: input.ingredientId } });
        if (!ing || ing.branchId !== principal.activeBranchId) {
          throw new NotFoundException('Ingredient not found.');
        }
        if (input.quantityBase > ing.currentStockBase) {
          throw new BadRequestException(
            `Wastage quantity (${input.quantityBase}) exceeds current available stock (${ing.currentStockBase}).`,
          );
        }

        const totalCostPaise = computeIngredientCostPaise(
          input.quantityBase,
          ing.unit as 'GRAM' | 'ML' | 'PIECE',
          ing.avgCostPerPackPaise,
        );
        const newBalance = ing.currentStockBase - input.quantityBase;

        await tx.ingredient.update({
          where: { id: ing.id },
          data: { currentStockBase: newBalance },
        });

        const approverUserId =
          overrideApprover?.approverUserId ?? (isPrivilegedRole ? principal.userId : null);

        const record = await tx.wastageRecord.create({
          data: {
            organizationId: principal.organizationId,
            branchId: principal.activeBranchId,
            ingredientId: ing.id,
            quantityBase: input.quantityBase,
            unitCostPaise: ing.avgCostPerPackPaise,
            totalCostPaise,
            reason: input.reason as WastageReason,
            notes: input.notes,
            recordedByUserId: principal.userId,
            approvedByUserId: approverUserId,
          },
          include: {
            ingredient: { select: { id: true, sku: true, name: true, unit: true } },
            recordedByUser: { select: { id: true, fullName: true } },
            approvedByUser: { select: { id: true, fullName: true } },
          },
        });

        await tx.stockLedgerEntry.create({
          data: {
            organizationId: principal.organizationId,
            branchId: principal.activeBranchId,
            ingredientId: ing.id,
            movementType: StockMovementType.WASTAGE,
            qtyDeltaBase: -input.quantityBase,
            balanceAfter: newBalance,
            unitCostPaise: ing.avgCostPerPackPaise,
            totalCostPaise: -totalCostPaise,
            referenceType: 'WastageRecord',
            referenceId: record.id,
            notes: `${input.reason}: ${input.notes}`,
            createdByUserId: principal.userId,
          },
        });

        await this.auditService.recordWithTx(tx, {
          organizationId: principal.organizationId,
          branchId: principal.activeBranchId,
          actorUserId: principal.userId,
          actorRole: principal.activeRole,
          terminalId: principal.terminalId,
          action: 'WASTAGE_RECORDED',
          entityType: 'WastageRecord',
          entityId: record.id,
          metadata: {
            sku: ing.sku,
            quantityBase: input.quantityBase,
            totalCostPaise,
            reason: input.reason,
            approvedByUserId: approverUserId,
          },
          ipAddress,
        });

        return {
          record,
          lowAlert:
            newBalance <= ing.parLevelBase
              ? {
                  ingredientId: ing.id,
                  sku: ing.sku,
                  name: ing.name,
                  currentStockBase: newBalance,
                  parLevelBase: ing.parLevelBase,
                }
              : null,
        };
      },
    );

    if (result.lowAlert) {
      this.realtime.emitToBranch(principal.activeBranchId, 'stock:low', {
        alerts: [result.lowAlert],
      });
    }

    return { record: result.record };
  }
}
