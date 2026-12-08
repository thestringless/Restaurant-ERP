import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  PurchaseOrderStatus,
  Role,
  StockMovementType,
  ThreeWayMatchStatus,
  withAuthLookupContext,
  withTenantContext,
} from '@chick-city/database';
import {
  ABAC_THRESHOLDS,
  calculateGstBreakdown,
  computeIngredientCostPaise,
  computeWeightedAverageCostPaise,
  evaluateAbacPolicy,
  getIndianFinancialYearCode,
  type ApprovePurchaseOrderInput,
  type CreateGrnInput,
  type CreatePurchaseOrderInput,
  type CreateSupplierInput,
} from '@chick-city/shared';
import {
  blindIndexPhone,
  decryptSecretEnvelope,
  encryptSecretEnvelope,
  maskPhoneNumber,
  verifyTotpCode,
  type SecretEnvelope,
} from '@chick-city/shared/crypto';
import type { AuthenticatedPrincipal } from '../../common/types/request-context';
import { env } from '../../config/env';
import { PrismaService } from '../../prisma/prisma.module';
import { AuditService } from '../audit/audit.service';
import { PinOverrideService } from '../billing/pin-override.service';
import { RealtimeGateway } from '../realtime/realtime.module';

@Injectable()
export class ProcurementService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly auditService: AuditService,
    @Inject(RealtimeGateway) private readonly realtime: RealtimeGateway,
    @Inject(PinOverrideService) private readonly pinOverride: PinOverrideService,
  ) {}

  private maskSupplierPhone(encryptedJson: unknown): string | null {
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

  async listSuppliers(principal: AuthenticatedPrincipal) {
    return withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const suppliers = await tx.supplier.findMany({
          where: { branchId: principal.activeBranchId },
          orderBy: { name: 'asc' },
        });
        return {
          suppliers: suppliers.map(({ phoneEncrypted, ...rest }) => ({
            ...rest,
            maskedPhone: this.maskSupplierPhone(phoneEncrypted),
          })),
        };
      },
    );
  }

  async createSupplier(
    principal: AuthenticatedPrincipal,
    input: CreateSupplierInput,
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
          const phoneEncrypted = encryptSecretEnvelope(
            input.phone,
            env.masterEncryptionKey,
          ) as unknown as Prisma.InputJsonValue;
          const phoneBlindIndex = blindIndexPhone(input.phone, env.piiBlindIndexKey);

          const supplier = await tx.supplier.create({
            data: {
              organizationId: principal.organizationId,
              branchId: principal.activeBranchId,
              code: input.code,
              name: input.name,
              contactName: input.contactName?.trim() || null,
              phoneEncrypted,
              phoneBlindIndex,
              email: input.email?.trim() || null,
              gstin: input.gstin ?? null,
              stateCode: input.stateCode,
              paymentTermsDays: input.paymentTermsDays,
              address: input.address?.trim() || null,
            },
          });

          await this.auditService.recordWithTx(tx, {
            organizationId: principal.organizationId,
            branchId: principal.activeBranchId,
            actorUserId: principal.userId,
            actorRole: principal.activeRole,
            terminalId: principal.terminalId,
            action: 'SUPPLIER_CREATED',
            entityType: 'Supplier',
            entityId: supplier.id,
            metadata: { code: supplier.code, name: supplier.name, gstin: supplier.gstin },
            ipAddress,
          });

          const { phoneEncrypted: _hidden, ...rest } = supplier;
          return {
            supplier: {
              ...rest,
              maskedPhone: maskPhoneNumber(input.phone),
            },
          };
        },
      );
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException(`Supplier code "${input.code}" already exists in this branch.`);
      }
      throw err;
    }
  }

  async listPurchaseOrders(
    principal: AuthenticatedPrincipal,
    filters: { status?: string },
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
        const orders = await tx.purchaseOrder.findMany({
          where: {
            branchId: principal.activeBranchId,
            ...(filters.status ? { status: filters.status as PurchaseOrderStatus } : {}),
          },
          include: {
            supplier: { select: { id: true, code: true, name: true, gstin: true } },
            createdByUser: { select: { id: true, fullName: true } },
            approvedByUser: { select: { id: true, fullName: true } },
            items: {
              include: {
                ingredient: { select: { id: true, sku: true, name: true, unit: true } },
              },
              orderBy: { createdAt: 'asc' },
            },
            goodsReceiptNotes: {
              select: {
                id: true,
                grnNumber: true,
                matchStatus: true,
                variancePaise: true,
                receivedAt: true,
              },
              orderBy: { receivedAt: 'asc' },
            },
          },
          orderBy: { createdAt: 'desc' },
          take: 100,
        });
        return { purchaseOrders: orders };
      },
    );
  }

  async createPurchaseOrder(
    principal: AuthenticatedPrincipal,
    input: CreatePurchaseOrderInput,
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

        const supplier = await tx.supplier.findUnique({ where: { id: input.supplierId } });
        if (!supplier || supplier.branchId !== principal.activeBranchId) {
          throw new NotFoundException('Supplier not found in active branch.');
        }

        const ingIds = Array.from(new Set(input.items.map((i) => i.ingredientId)));
        const ingredients = await tx.ingredient.findMany({
          where: { id: { in: ingIds }, branchId: principal.activeBranchId },
        });
        const ingMap = new Map(ingredients.map((i) => [i.id, i]));

        let subtotalPaise = 0;
        let cgstPaise = 0;
        let sgstPaise = 0;
        let igstPaise = 0;

        const computedLines = input.items.map((line) => {
          const ing = ingMap.get(line.ingredientId);
          if (!ing) {
            throw new NotFoundException(`Ingredient ${line.ingredientId} not found.`);
          }
          const lineSubtotalPaise = computeIngredientCostPaise(
            line.orderedQtyBase,
            ing.unit as 'GRAM' | 'ML' | 'PIECE',
            line.unitCostPerPackPaise,
          );
          const gst = calculateGstBreakdown({
            taxablePaise: lineSubtotalPaise,
            gstRateBps: line.gstRateBps,
            isInterState: input.isInterState,
            roundToNearestRupee: false,
          });
          subtotalPaise += gst.taxablePaise;
          cgstPaise += gst.cgstPaise;
          sgstPaise += gst.sgstPaise;
          igstPaise += gst.igstPaise;

          return {
            ingredientId: ing.id,
            orderedQtyBase: line.orderedQtyBase,
            unitCostPerPackPaise: line.unitCostPerPackPaise,
            gstRateBps: line.gstRateBps,
            lineSubtotalPaise: gst.taxablePaise,
            lineTaxPaise: gst.totalTaxPaise,
          };
        });

        const totalPaise = subtotalPaise + cgstPaise + sgstPaise + igstPaise;
        const now = new Date();
        const financialYear = getIndianFinancialYearCode(now);

        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`po_seq:${branch.id}:${financialYear}`}))`;
        const existingPoCount = await tx.purchaseOrder.count({
          where: { branchId: branch.id, financialYear },
        });
        const poNumber = `PO/${branch.code}/${financialYear}/${String(existingPoCount + 1).padStart(5, '0')}`;

        const po = await tx.purchaseOrder.create({
          data: {
            organizationId: principal.organizationId,
            branchId: principal.activeBranchId,
            supplierId: supplier.id,
            poNumber,
            financialYear,
            status: input.submitForApproval
              ? PurchaseOrderStatus.PENDING_APPROVAL
              : PurchaseOrderStatus.DRAFT,
            isInterState: input.isInterState,
            subtotalPaise,
            cgstPaise,
            sgstPaise,
            igstPaise,
            totalPaise,
            expectedDeliveryDate: input.expectedDeliveryDate ?? null,
            notes: input.notes?.trim() || null,
            createdByUserId: principal.userId,
            items: {
              create: computedLines.map((line) => ({
                organizationId: principal.organizationId,
                branchId: principal.activeBranchId,
                ...line,
              })),
            },
          },
          include: {
            supplier: { select: { id: true, code: true, name: true } },
            createdByUser: { select: { id: true, fullName: true } },
            items: {
              include: {
                ingredient: { select: { id: true, sku: true, name: true, unit: true } },
              },
            },
          },
        });

        await this.auditService.recordWithTx(tx, {
          organizationId: principal.organizationId,
          branchId: principal.activeBranchId,
          actorUserId: principal.userId,
          actorRole: principal.activeRole,
          terminalId: principal.terminalId,
          action: 'PO_CREATED',
          entityType: 'PurchaseOrder',
          entityId: po.id,
          metadata: {
            poNumber: po.poNumber,
            supplierCode: supplier.code,
            totalPaise: po.totalPaise,
            status: po.status,
          },
          ipAddress,
        });

        return { purchaseOrder: po };
      },
    );

    this.realtime.emitToBranch(principal.activeBranchId, 'po:updated', {
      poId: result.purchaseOrder.id,
      status: result.purchaseOrder.status,
    });

    return result;
  }

  async approvePurchaseOrder(
    principal: AuthenticatedPrincipal,
    poId: string,
    input: ApprovePurchaseOrderInput,
    ipAddress: string | null,
  ) {
    const existing = await withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const po = await tx.purchaseOrder.findUnique({ where: { id: poId } });
        if (!po || po.branchId !== principal.activeBranchId) {
          throw new NotFoundException('Purchase order not found in active branch.');
        }
        if (
          po.status !== PurchaseOrderStatus.PENDING_APPROVAL &&
          po.status !== PurchaseOrderStatus.DRAFT
        ) {
          throw new ConflictException(
            `Purchase order ${po.poNumber} cannot be reviewed in status ${po.status}.`,
          );
        }
        return po;
      },
    );

    if (input.decision === 'APPROVED') {
      const abac = evaluateAbacPolicy({
        policy: 'PO_APPROVAL',
        role: principal.activeRole as Role,
        totalPaise: existing.totalPaise,
      });

      if (!abac.allowed) {
        await this.pinOverride.recordAbacDenial({
          principal,
          action: 'ABAC_PO_APPROVAL_DENIED',
          entityType: 'PurchaseOrder',
          entityId: existing.id,
          reason: abac.reason,
          metadata: { poNumber: existing.poNumber, totalPaise: existing.totalPaise },
          ipAddress,
        });
        throw new ForbiddenException(abac.reason);
      }

      if (existing.totalPaise > ABAC_THRESHOLDS.MANAGER_PO_APPROVAL_LIMIT_PAISE) {
        const actorMfa = await withAuthLookupContext(this.prisma, async (tx) =>
          tx.user.findUnique({
            where: { id: principal.userId },
            select: { mfaEnabled: true, mfaSecretEnvelope: true },
          }),
        );
        if (actorMfa?.mfaEnabled && actorMfa.mfaSecretEnvelope) {
          if (!input.totpCode) {
            throw new ForbiddenException(
              'TOTP MFA verification code is required to approve Purchase Orders above ₹25,000.',
            );
          }
          const secret = decryptSecretEnvelope(
            actorMfa.mfaSecretEnvelope as unknown as SecretEnvelope,
            env.masterEncryptionKey,
          );
          if (!verifyTotpCode(input.totpCode, secret)) {
            await this.pinOverride.recordAbacDenial({
              principal,
              action: 'PO_MFA_STEPUP_FAILED',
              entityType: 'PurchaseOrder',
              entityId: existing.id,
              reason: 'Invalid TOTP MFA code supplied for high-value PO approval.',
              ipAddress,
            });
            throw new ForbiddenException('Invalid TOTP MFA verification code.');
          }
        }
      }
    }

    const updated = await withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const now = new Date();
        const po = await tx.purchaseOrder.update({
          where: { id: existing.id },
          data: {
            status:
              input.decision === 'APPROVED'
                ? PurchaseOrderStatus.APPROVED
                : PurchaseOrderStatus.CANCELLED,
            approvalNotes: input.notes?.trim() || null,
            approvedByUserId: principal.userId,
            approvedAt: now,
          },
          include: {
            supplier: { select: { id: true, code: true, name: true } },
            approvedByUser: { select: { id: true, fullName: true } },
          },
        });

        await this.auditService.recordWithTx(tx, {
          organizationId: principal.organizationId,
          branchId: principal.activeBranchId,
          actorUserId: principal.userId,
          actorRole: principal.activeRole,
          terminalId: principal.terminalId,
          action: input.decision === 'APPROVED' ? 'PO_APPROVED' : 'PO_CANCELLED',
          entityType: 'PurchaseOrder',
          entityId: po.id,
          metadata: {
            poNumber: po.poNumber,
            totalPaise: po.totalPaise,
            notes: po.approvalNotes,
          },
          ipAddress,
        });

        return po;
      },
    );

    this.realtime.emitToBranch(principal.activeBranchId, 'po:updated', {
      poId: updated.id,
      status: updated.status,
    });

    return { purchaseOrder: updated };
  }

  async listGrns(principal: AuthenticatedPrincipal) {
    return withTenantContext(
      this.prisma,
      {
        orgId: principal.organizationId,
        branchIds: principal.assignedBranchIds,
        actorUserId: principal.userId,
        bypassBranchScope: principal.bypassBranchScope,
      },
      async (tx) => {
        const grns = await tx.goodsReceiptNote.findMany({
          where: { branchId: principal.activeBranchId },
          include: {
            purchaseOrder: { select: { id: true, poNumber: true, totalPaise: true, status: true } },
            supplier: { select: { id: true, code: true, name: true } },
            receivedByUser: { select: { id: true, fullName: true } },
            items: {
              include: {
                ingredient: { select: { id: true, sku: true, name: true, unit: true } },
              },
            },
          },
          orderBy: { receivedAt: 'desc' },
          take: 100,
        });
        return { grns };
      },
    );
  }

  async receiveGrn(
    principal: AuthenticatedPrincipal,
    input: CreateGrnInput,
    ipAddress: string | null,
  ) {
    try {
      const result = await withTenantContext(
        this.prisma,
        {
          orgId: principal.organizationId,
          branchIds: principal.assignedBranchIds,
          actorUserId: principal.userId,
          bypassBranchScope: principal.bypassBranchScope,
        },
        async (tx) => {
          await tx.$executeRaw`SELECT id FROM purchase_orders WHERE id = ${input.purchaseOrderId} FOR UPDATE`;

          const po = await tx.purchaseOrder.findUnique({
            where: { id: input.purchaseOrderId },
            include: {
              branch: true,
              items: { include: { ingredient: true } },
            },
          });
          if (!po || po.branchId !== principal.activeBranchId) {
            throw new NotFoundException('Purchase order not found in active branch.');
          }
          if (
            po.status !== PurchaseOrderStatus.APPROVED &&
            po.status !== PurchaseOrderStatus.PARTIALLY_RECEIVED
          ) {
            throw new BadRequestException(
              `Purchase order ${po.poNumber} must be APPROVED before receiving goods (current: ${po.status}).`,
            );
          }

          const poItemMap = new Map(po.items.map((item) => [item.id, item]));
          let computedGrnTotalPaise = 0;
          let hasRateMismatch = false;

          const resolvedGrnLines: Array<{
            poItem: (typeof po.items)[number];
            receivedQtyBase: number;
            unitCostPerPackPaise: number;
            lineTotalPaise: number;
            batchNumber: string | null;
            expiryDate: string | null;
          }> = [];

          for (const line of input.items) {
            const poItem = poItemMap.get(line.purchaseOrderItemId);
            if (!poItem) {
              throw new BadRequestException('GRN item does not belong to selected Purchase Order.');
            }
            const remainingQty = poItem.orderedQtyBase - poItem.receivedQtyBase;
            if (line.receivedQtyBase > remainingQty) {
              throw new BadRequestException(
                `Received quantity for ${poItem.ingredient.sku} exceeds remaining PO quantity (${remainingQty}).`,
              );
            }
            if (line.unitCostPerPackPaise !== poItem.unitCostPerPackPaise) {
              hasRateMismatch = true;
            }

            const lineSubtotalPaise = computeIngredientCostPaise(
              line.receivedQtyBase,
              poItem.ingredient.unit as 'GRAM' | 'ML' | 'PIECE',
              line.unitCostPerPackPaise,
            );
            const gst = calculateGstBreakdown({
              taxablePaise: lineSubtotalPaise,
              gstRateBps: poItem.gstRateBps,
              isInterState: po.isInterState,
              roundToNearestRupee: false,
            });
            const lineTotalPaise = gst.grandTotalPaise;
            computedGrnTotalPaise += lineTotalPaise;

            resolvedGrnLines.push({
              poItem,
              receivedQtyBase: line.receivedQtyBase,
              unitCostPerPackPaise: line.unitCostPerPackPaise,
              lineTotalPaise,
              batchNumber: line.batchNumber?.trim() || null,
              expiryDate: line.expiryDate ?? null,
            });
          }

          const variancePaise = input.supplierInvoiceTotalPaise - computedGrnTotalPaise;
          const matchStatus =
            variancePaise === 0 && !hasRateMismatch
              ? ThreeWayMatchStatus.MATCHED
              : ThreeWayMatchStatus.VARIANCE_FLAGGED;

          const now = new Date();
          const financialYear = getIndianFinancialYearCode(now);
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`grn_seq:${po.branchId}:${financialYear}`}))`;
          const grnCount = await tx.goodsReceiptNote.count({
            where: { branchId: po.branchId, financialYear },
          });
          const grnNumber = `GRN/${po.branch.code}/${financialYear}/${String(grnCount + 1).padStart(5, '0')}`;

          const grn = await tx.goodsReceiptNote.create({
            data: {
              organizationId: principal.organizationId,
              branchId: po.branchId,
              purchaseOrderId: po.id,
              supplierId: po.supplierId,
              grnNumber,
              financialYear,
              supplierInvoiceNumber: input.supplierInvoiceNumber,
              supplierInvoiceDate: input.supplierInvoiceDate,
              supplierInvoiceTotalPaise: input.supplierInvoiceTotalPaise,
              computedGrnTotalPaise,
              variancePaise,
              matchStatus,
              notes: input.notes?.trim() || null,
              receivedByUserId: principal.userId,
              receivedAt: now,
              items: {
                create: resolvedGrnLines.map((l) => ({
                  organizationId: principal.organizationId,
                  branchId: po.branchId,
                  purchaseOrderItemId: l.poItem.id,
                  ingredientId: l.poItem.ingredientId,
                  receivedQtyBase: l.receivedQtyBase,
                  unitCostPerPackPaise: l.unitCostPerPackPaise,
                  lineTotalPaise: l.lineTotalPaise,
                  batchNumber: l.batchNumber,
                  expiryDate: l.expiryDate,
                })),
              },
            },
            include: {
              purchaseOrder: { select: { id: true, poNumber: true } },
              supplier: { select: { id: true, code: true, name: true } },
              items: {
                include: {
                  ingredient: { select: { id: true, sku: true, name: true, unit: true } },
                },
              },
            },
          });

          // Deterministic sort before row locks on ingredients to prevent deadlocks
          const sortedLines = [...resolvedGrnLines].sort((a, b) =>
            a.poItem.ingredientId.localeCompare(b.poItem.ingredientId),
          );

          for (const line of sortedLines) {
            await tx.purchaseOrderItem.update({
              where: { id: line.poItem.id },
              data: { receivedQtyBase: { increment: line.receivedQtyBase } },
            });

            await tx.$executeRaw`SELECT id FROM ingredients WHERE id = ${line.poItem.ingredientId} FOR UPDATE`;
            const ing = await tx.ingredient.findUniqueOrThrow({
              where: { id: line.poItem.ingredientId },
            });

            const newAvgCost = computeWeightedAverageCostPaise(
              ing.currentStockBase,
              ing.avgCostPerPackPaise,
              line.receivedQtyBase,
              line.unitCostPerPackPaise,
            );
            const newBalance = ing.currentStockBase + line.receivedQtyBase;

            await tx.ingredient.update({
              where: { id: ing.id },
              data: {
                currentStockBase: newBalance,
                avgCostPerPackPaise: newAvgCost,
              },
            });

            const receiptValuePaise = computeIngredientCostPaise(
              line.receivedQtyBase,
              ing.unit as 'GRAM' | 'ML' | 'PIECE',
              line.unitCostPerPackPaise,
            );

            await tx.stockLedgerEntry.create({
              data: {
                organizationId: principal.organizationId,
                branchId: po.branchId,
                ingredientId: ing.id,
                movementType: StockMovementType.GRN_RECEIPT,
                qtyDeltaBase: line.receivedQtyBase,
                balanceAfter: newBalance,
                unitCostPaise: line.unitCostPerPackPaise,
                totalCostPaise: receiptValuePaise,
                referenceType: 'GoodsReceiptNote',
                referenceId: grn.id,
                notes: `${grn.grnNumber} (${input.supplierInvoiceNumber})`,
                createdByUserId: principal.userId,
              },
            });
          }

          const refreshedPoItems = await tx.purchaseOrderItem.findMany({
            where: { purchaseOrderId: po.id },
          });
          const allReceived = refreshedPoItems.every(
            (i) => i.receivedQtyBase >= i.orderedQtyBase,
          );
          const nextPoStatus = allReceived
            ? matchStatus === ThreeWayMatchStatus.MATCHED
              ? PurchaseOrderStatus.MATCHED
              : PurchaseOrderStatus.RECEIVED
            : PurchaseOrderStatus.PARTIALLY_RECEIVED;

          await tx.purchaseOrder.update({
            where: { id: po.id },
            data: { status: nextPoStatus },
          });

          await this.auditService.recordWithTx(tx, {
            organizationId: principal.organizationId,
            branchId: po.branchId,
            actorUserId: principal.userId,
            actorRole: principal.activeRole,
            terminalId: principal.terminalId,
            action: 'GRN_RECEIVED',
            entityType: 'GoodsReceiptNote',
            entityId: grn.id,
            metadata: {
              grnNumber: grn.grnNumber,
              poNumber: po.poNumber,
              supplierInvoiceNumber: input.supplierInvoiceNumber,
              computedGrnTotalPaise,
              supplierInvoiceTotalPaise: input.supplierInvoiceTotalPaise,
              variancePaise,
              matchStatus,
            },
            ipAddress,
          });

          return { grn, poStatus: nextPoStatus };
        },
      );

      this.realtime.emitToBranch(principal.activeBranchId, 'po:updated', {
        poId: input.purchaseOrderId,
        status: result.poStatus,
      });

      return result;
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException(
          `Supplier invoice "${input.supplierInvoiceNumber}" has already been recorded for this supplier.`,
        );
      }
      throw err;
    }
  }
}
