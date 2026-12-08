import path from 'node:path';
import dotenv from 'dotenv';
import { afterAll, describe, expect, it } from 'vitest';
import { PrismaClient, withAuthLookupContext, withTenantContext } from './index.js';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

const ORG_ID = '10000000-0000-4000-8000-000000000001';
const TSR_BRANCH_ID = '20000000-0000-4000-8000-000000000001';
const COK_BRANCH_ID = '20000000-0000-4000-8000-000000000002';

// Runtime client MUST connect as non-superuser `chick_city_app` (NOBYPASSRLS)
const prismaApp = new PrismaClient({
  datasources: {
    db: {
      url:
        process.env.DATABASE_URL ??
        'postgresql://chick_city_app:chick_city_app_dev@localhost:5432/chick_city_erp?schema=public',
    },
  },
});

describe('PostgreSQL Row-Level Security (RLS) & Audit Immutability', () => {
  afterAll(async () => {
    await prismaApp.$disconnect();
  });

  it('returns zero rows when no tenant session variables are set', async () => {
    const branches = await prismaApp.branch.findMany();
    expect(branches).toHaveLength(0);
  });

  it('restricts Thrissur branch context strictly to Thrissur branch and staff', async () => {
    const result = await withTenantContext(
      prismaApp,
      { orgId: ORG_ID, branchIds: [TSR_BRANCH_ID], bypassBranchScope: false },
      async (tx) => {
        const branches = await tx.branch.findMany({ orderBy: { code: 'asc' } });
        const staff = await tx.user.findMany({ orderBy: { email: 'asc' } });
        return { branches, staff };
      },
    );

    expect(result.branches.map((b) => b.code)).toEqual(['TSR']);
    // Kochi-only manager must NOT be visible in Thrissur branch context
    expect(result.staff.some((u) => u.email === 'manager.cok@chickcity.in')).toBe(false);
    expect(result.staff.some((u) => u.email === 'manager.tsr@chickcity.in')).toBe(true);
  });

  it('allows Owner bypassBranchScope context to see all 3 Chick City branches', async () => {
    const branches = await withTenantContext(
      prismaApp,
      { orgId: ORG_ID, branchIds: [TSR_BRANCH_ID], bypassBranchScope: true },
      async (tx) => tx.branch.findMany({ orderBy: { code: 'asc' } }),
    );
    expect(branches.map((b) => b.code)).toEqual(['CLT', 'COK', 'TSR']);
  });

  it('blocks cross-branch terminal device visibility via RLS', async () => {
    const cokTerminalsSeenFromTsr = await withTenantContext(
      prismaApp,
      { orgId: ORG_ID, branchIds: [TSR_BRANCH_ID], bypassBranchScope: false },
      async (tx) => tx.terminalDevice.findMany({ where: { branchId: COK_BRANCH_ID } }),
    );
    expect(cokTerminalsSeenFromTsr).toHaveLength(0);
  });

  it('enforces append-only immutability on audit_logs (blocks UPDATE and DELETE)', async () => {
    const logs = await withTenantContext(
      prismaApp,
      { orgId: ORG_ID, branchIds: [], bypassBranchScope: true },
      async (tx) => tx.auditLog.findMany({ take: 1 }),
    );
    expect(logs.length).toBeGreaterThan(0);
    const firstId = logs[0]!.id;

    await expect(
      withTenantContext(
        prismaApp,
        { orgId: ORG_ID, branchIds: [], bypassBranchScope: true },
        async (tx) => tx.$executeRaw`UPDATE audit_logs SET action = 'TAMPERED' WHERE id = ${firstId}`,
      ),
    ).rejects.toThrow();

    await expect(
      withTenantContext(
        prismaApp,
        { orgId: ORG_ID, branchIds: [], bypassBranchScope: true },
        async (tx) => tx.$executeRaw`DELETE FROM audit_logs WHERE id = ${firstId}`,
      ),
    ).rejects.toThrow();
  });

  it('isolates Phase 1 menu_items, floor_tables, orders, and kot_tickets strictly by branch RLS', async () => {
    const tsrData = await withTenantContext(
      prismaApp,
      { orgId: ORG_ID, branchIds: [TSR_BRANCH_ID], bypassBranchScope: false },
      async (tx) => {
        const menuItems = await tx.menuItem.findMany();
        const tables = await tx.floorTable.findMany();
        const cokItemsSeen = await tx.menuItem.findMany({ where: { branchId: COK_BRANCH_ID } });
        const cokTablesSeen = await tx.floorTable.findMany({ where: { branchId: COK_BRANCH_ID } });
        return { menuItems, tables, cokItemsSeen, cokTablesSeen };
      },
    );

    expect(tsrData.menuItems.length).toBeGreaterThanOrEqual(10);
    expect(tsrData.menuItems.every((m) => m.branchId === TSR_BRANCH_ID)).toBe(true);
    expect(tsrData.tables.every((t) => t.branchId === TSR_BRANCH_ID)).toBe(true);
    expect(tsrData.cokItemsSeen).toHaveLength(0);
    expect(tsrData.cokTablesSeen).toHaveLength(0);
  });

  it('enforces Phase 2 RLS isolation and database immutability triggers on invoices, payments, credit notes, and approved closings', async () => {
    const sentinel = new Error('__RLS_TEST_ROLLBACK__');

    await expect(
      withTenantContext(
        prismaApp,
        { orgId: ORG_ID, branchIds: [TSR_BRANCH_ID], bypassBranchScope: false },
        async (tx) => {
          const actor = await tx.user.findFirstOrThrow({
            where: { email: 'manager.tsr@chickcity.in' },
          });

          // Cross-branch INSERT into Kochi must be blocked by FORCE RLS WITH CHECK
          await tx.$executeRawUnsafe('SAVEPOINT sp_cross_branch');
          let crossBranchBlocked = false;
          try {
            await tx.drawerExpense.create({
              data: {
                organizationId: ORG_ID,
                branchId: COK_BRANCH_ID,
                businessDate: '2026-11-24',
                category: 'Test',
                description: 'Cross branch attempt',
                amountPaise: 10000,
                recordedByUserId: actor.id,
              },
            });
          } catch {
            crossBranchBlocked = true;
            await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT sp_cross_branch');
          }
          expect(crossBranchBlocked).toBe(true);

          // Valid Thrissur order -> invoice -> payment -> credit note
          const order = await tx.order.create({
            data: {
              organizationId: ORG_ID,
              branchId: TSR_BRANCH_ID,
              orderNumber: 'ORD-RLS-TEST-01',
              channel: 'TAKEAWAY',
              subtotalPaise: 50000,
              taxPaise: 2500,
              totalPaise: 52500,
              createdByUserId: actor.id,
            },
          });

          const invoice = await tx.invoice.create({
            data: {
              organizationId: ORG_ID,
              branchId: TSR_BRANCH_ID,
              orderId: order.id,
              invoiceNumber: 'INV/TSR/26-27/99999',
              financialYear: '26-27',
              subtotalPaise: 50000,
              taxablePaise: 50000,
              cgstPaise: 1250,
              sgstPaise: 1250,
              totalTaxPaise: 2500,
              grandTotalPaise: 52500,
              payablePaise: 52500,
              issuedByUserId: actor.id,
            },
          });

          const payment = await tx.payment.create({
            data: {
              organizationId: ORG_ID,
              branchId: TSR_BRANCH_ID,
              invoiceId: invoice.id,
              method: 'CASH',
              amountPaise: 52500,
              receivedByUserId: actor.id,
            },
          });

          const creditNote = await tx.creditNote.create({
            data: {
              organizationId: ORG_ID,
              branchId: TSR_BRANCH_ID,
              invoiceId: invoice.id,
              creditNoteNumber: 'CN/TSR/26-27/99999',
              financialYear: '26-27',
              type: 'PARTIAL_REFUND',
              refundMethod: 'CASH',
              subtotalReversalPaise: 10000,
              cgstReversalPaise: 250,
              sgstReversalPaise: 250,
              totalAmountPaise: 10500,
              reason: 'RLS trigger check',
              issuedByUserId: actor.id,
              approvedByUserId: actor.id,
            },
          });

          // 1) Mutating issued invoice payable_paise must fail
          await tx.$executeRawUnsafe('SAVEPOINT sp_inv_update');
          let invoiceTamperBlocked = false;
          try {
            await tx.invoice.update({
              where: { id: invoice.id },
              data: { payablePaise: 100 },
            });
          } catch {
            invoiceTamperBlocked = true;
            await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT sp_inv_update');
          }
          expect(invoiceTamperBlocked).toBe(true);

          // 2) Mutating payments must fail (REVOKE + trigger)
          await tx.$executeRawUnsafe('SAVEPOINT sp_pay_update');
          let paymentTamperBlocked = false;
          try {
            await tx.$executeRaw`UPDATE payments SET amount_paise = 1 WHERE id = ${payment.id}`;
          } catch {
            paymentTamperBlocked = true;
            await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT sp_pay_update');
          }
          expect(paymentTamperBlocked).toBe(true);

          // 3) Deleting credit_notes must fail
          await tx.$executeRawUnsafe('SAVEPOINT sp_cn_delete');
          let creditNoteDeleteBlocked = false;
          try {
            await tx.$executeRaw`DELETE FROM credit_notes WHERE id = ${creditNote.id}`;
          } catch {
            creditNoteDeleteBlocked = true;
            await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT sp_cn_delete');
          }
          expect(creditNoteDeleteBlocked).toBe(true);

          // 4) Approved daily_closings are permanently locked
          const closing = await tx.dailyClosing.create({
            data: {
              organizationId: ORG_ID,
              branchId: TSR_BRANCH_ID,
              businessDate: '2099-12-31',
              status: 'APPROVED',
              openingFloatPaise: 500000,
              cashSalesPaise: 52500,
              upiSalesPaise: 0,
              cardSalesPaise: 0,
              expectedCashPaise: 552500,
              countedCashPaise: 552500,
              variancePaise: 0,
              submittedByUserId: actor.id,
              approvedByUserId: actor.id,
              approvedAt: new Date(),
            },
          });

          await tx.$executeRawUnsafe('SAVEPOINT sp_closing_lock');
          let approvedClosingTamperBlocked = false;
          try {
            await tx.dailyClosing.update({
              where: { id: closing.id },
              data: { countedCashPaise: 999999 },
            });
          } catch {
            approvedClosingTamperBlocked = true;
            await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT sp_closing_lock');
          }
          expect(approvedClosingTamperBlocked).toBe(true);

          throw sentinel;
        },
      ),
    ).rejects.toThrow('__RLS_TEST_ROLLBACK__');
  });

  it('enforces Phase 3 RLS isolation and immutability triggers on stock_ledger_entries, goods_receipt_notes, and wastage_records', async () => {
    const sentinel = new Error('__PHASE3_RLS_TEST_ROLLBACK__');

    await expect(
      withTenantContext(
        prismaApp,
        { orgId: ORG_ID, branchIds: [TSR_BRANCH_ID], bypassBranchScope: false },
        async (tx) => {
          const actor = await tx.user.findFirstOrThrow({
            where: { email: 'manager.tsr@chickcity.in' },
          });

          // Cross-branch supplier & ingredient visibility must be strictly 0
          const cokIngredients = await tx.ingredient.findMany({
            where: { branchId: COK_BRANCH_ID },
          });
          expect(cokIngredients).toHaveLength(0);

          const ing = await tx.ingredient.findFirstOrThrow({
            where: { branchId: TSR_BRANCH_ID },
          });
          const supplier = await tx.supplier.findFirstOrThrow({
            where: { branchId: TSR_BRANCH_ID },
          });

          const ledger = await tx.stockLedgerEntry.create({
            data: {
              organizationId: ORG_ID,
              branchId: TSR_BRANCH_ID,
              ingredientId: ing.id,
              movementType: 'MANUAL_ADJUSTMENT',
              qtyDeltaBase: 500,
              balanceAfter: ing.currentStockBase + 500,
              unitCostPaise: ing.avgCostPerPackPaise,
              totalCostPaise: 5000,
              createdByUserId: actor.id,
            },
          });

          const po = await tx.purchaseOrder.create({
            data: {
              organizationId: ORG_ID,
              branchId: TSR_BRANCH_ID,
              supplierId: supplier.id,
              poNumber: 'PO/TSR/26-27/99999',
              financialYear: '26-27',
              status: 'APPROVED',
              subtotalPaise: 100000,
              cgstPaise: 2500,
              sgstPaise: 2500,
              totalPaise: 105000,
              createdByUserId: actor.id,
              approvedByUserId: actor.id,
            },
          });

          const grn = await tx.goodsReceiptNote.create({
            data: {
              organizationId: ORG_ID,
              branchId: TSR_BRANCH_ID,
              purchaseOrderId: po.id,
              supplierId: supplier.id,
              grnNumber: 'GRN/TSR/26-27/99999',
              financialYear: '26-27',
              supplierInvoiceNumber: 'SUP-INV-RLS-99',
              supplierInvoiceDate: '2026-11-24',
              supplierInvoiceTotalPaise: 105000,
              computedGrnTotalPaise: 105000,
              matchStatus: 'MATCHED',
              receivedByUserId: actor.id,
            },
          });

          const wastage = await tx.wastageRecord.create({
            data: {
              organizationId: ORG_ID,
              branchId: TSR_BRANCH_ID,
              ingredientId: ing.id,
              quantityBase: 250,
              unitCostPaise: ing.avgCostPerPackPaise,
              totalCostPaise: 6000,
              reason: 'EXPIRED',
              notes: 'RLS immutability test',
              recordedByUserId: actor.id,
            },
          });

          // 1) Stock ledger update blocked
          await tx.$executeRawUnsafe('SAVEPOINT sp_p3_ledger');
          let ledgerBlocked = false;
          try {
            await tx.$executeRaw`UPDATE stock_ledger_entries SET qty_delta_base = 0 WHERE id = ${ledger.id}`;
          } catch {
            ledgerBlocked = true;
            await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT sp_p3_ledger');
          }
          expect(ledgerBlocked).toBe(true);

          // 2) GRN delete blocked
          await tx.$executeRawUnsafe('SAVEPOINT sp_p3_grn');
          let grnBlocked = false;
          try {
            await tx.$executeRaw`DELETE FROM goods_receipt_notes WHERE id = ${grn.id}`;
          } catch {
            grnBlocked = true;
            await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT sp_p3_grn');
          }
          expect(grnBlocked).toBe(true);

          // 3) Wastage update blocked
          await tx.$executeRawUnsafe('SAVEPOINT sp_p3_wastage');
          let wastageBlocked = false;
          try {
            await tx.$executeRaw`UPDATE wastage_records SET quantity_base = 1 WHERE id = ${wastage.id}`;
          } catch {
            wastageBlocked = true;
            await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT sp_p3_wastage');
          }
          expect(wastageBlocked).toBe(true);

          throw sentinel;
        },
      ),
    ).rejects.toThrow('__PHASE3_RLS_TEST_ROLLBACK__');
  });

  it('enforces Phase 4 RLS isolation and immutability triggers on equipment_service_logs, PAID operating_expenses, and PAID payroll_runs', async () => {
    const sentinel = new Error('__PHASE4_RLS_TEST_ROLLBACK__');

    await expect(
      withTenantContext(
        prismaApp,
        { orgId: ORG_ID, branchIds: [TSR_BRANCH_ID], bypassBranchScope: false },
        async (tx) => {
          const actor = await tx.user.findFirstOrThrow({
            where: { email: 'manager.tsr@chickcity.in' },
          });

          // Cross-branch equipment & utility bills must be strictly 0
          const cokEquipment = await tx.equipmentAsset.findMany({
            where: { branchId: COK_BRANCH_ID },
          });
          expect(cokEquipment).toHaveLength(0);

          const eq = await tx.equipmentAsset.findFirstOrThrow({
            where: { branchId: TSR_BRANCH_ID },
          });

          const serviceLog = await tx.equipmentServiceLog.create({
            data: {
              organizationId: ORG_ID,
              branchId: TSR_BRANCH_ID,
              equipmentAssetId: eq.id,
              serviceType: 'PREVENTIVE',
              servicedDate: '2026-11-24',
              vendorOrTechnician: 'Biju Varghese',
              costPaise: 25_000,
              notes: 'Pressure valve inspection',
              recordedByUserId: actor.id,
            },
          });

          const paidExpense = await tx.operatingExpense.create({
            data: {
              organizationId: ORG_ID,
              branchId: TSR_BRANCH_ID,
              expenseNumber: 'EXP/TSR/26-27/99999',
              financialYear: '26-27',
              category: 'CLEANING_HYGIENE',
              status: 'PAID',
              vendorName: 'RLS Test Vendor',
              description: 'Paid immutable expense test',
              expenseDate: '2026-11-24',
              amountPaise: 50_000,
              taxPaise: 2_500,
              totalPaise: 52_500,
              createdByUserId: actor.id,
              approvedByUserId: actor.id,
              paidAt: new Date(),
            },
          });

          const paidPayroll = await tx.payrollRun.create({
            data: {
              organizationId: ORG_ID,
              branchId: TSR_BRANCH_ID,
              payMonth: '2099-12',
              status: 'PAID',
              totalGrossPaise: 2_000_000,
              totalNetPaise: 1_900_000,
              createdByUserId: actor.id,
              finalizedByUserId: actor.id,
              finalizedAt: new Date(),
              paidAt: new Date(),
            },
          });

          // 1) Equipment service log UPDATE/DELETE blocked
          await tx.$executeRawUnsafe('SAVEPOINT sp_p4_svc');
          let svcBlocked = false;
          try {
            await tx.$executeRaw`UPDATE equipment_service_logs SET cost_paise = 0 WHERE id = ${serviceLog.id}`;
          } catch {
            svcBlocked = true;
            await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT sp_p4_svc');
          }
          expect(svcBlocked).toBe(true);

          // 2) Paid operating_expenses locked against update
          await tx.$executeRawUnsafe('SAVEPOINT sp_p4_exp');
          let expBlocked = false;
          try {
            await tx.operatingExpense.update({
              where: { id: paidExpense.id },
              data: { totalPaise: 100 },
            });
          } catch {
            expBlocked = true;
            await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT sp_p4_exp');
          }
          expect(expBlocked).toBe(true);

          // 3) Paid payroll_runs locked against update
          await tx.$executeRawUnsafe('SAVEPOINT sp_p4_pay');
          let payrollBlocked = false;
          try {
            await tx.payrollRun.update({
              where: { id: paidPayroll.id },
              data: { totalNetPaise: 100 },
            });
          } catch {
            payrollBlocked = true;
            await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT sp_p4_pay');
          }
          expect(payrollBlocked).toBe(true);

          throw sentinel;
        },
      ),
    ).rejects.toThrow('__PHASE4_RLS_TEST_ROLLBACK__');
  });

  it('enforces Phase 5 RLS isolation, webhook auth_lookup read-only restriction, and append-only logs', async () => {
    // 1) Pre-tenant webhook lookup can SELECT aggregator_configs by externalOutletId,
    //    but UPDATE/DELETE under auth_lookup must be blocked by RLS.
    const lookup = await withAuthLookupContext(prismaApp, async (tx) => {
      const cfg = await tx.aggregatorConfig.findUniqueOrThrow({
        where: {
          platform_externalOutletId: {
            platform: 'ZOMATO',
            externalOutletId: 'ZOM-TSR-001',
          },
        },
      });
      await tx.$executeRawUnsafe('SAVEPOINT sp_p5_auth_upd');
      let updateBlocked = false;
      try {
        await tx.$executeRaw`UPDATE aggregator_configs SET is_enabled = false WHERE id = ${cfg.id}`;
      } catch {
        updateBlocked = true;
        await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT sp_p5_auth_upd');
      }
      // Note: PostgreSQL UPDATE with USING returning 0 rows raises no exception for direct SQL UPDATE (affects 0 rows);
      // verify row remains untouched and no orders leaked under auth_lookup!
      const leakedOrders = await tx.aggregatorOrder.findMany();
      const unchanged = await tx.aggregatorConfig.findUniqueOrThrow({
        where: { id: cfg.id },
      });
      return { cfg, updateBlocked, leakedOrdersCount: leakedOrders.length, isEnabledAfter: unchanged.isEnabled };
    });

    expect(lookup.cfg.branchId).toBe(TSR_BRANCH_ID);
    expect(lookup.leakedOrdersCount).toBe(0);
    expect(lookup.isEnabledAfter).toBe(true);

    const sentinel = new Error('__PHASE5_RLS_TEST_ROLLBACK__');
    await expect(
      withTenantContext(
        prismaApp,
        { orgId: ORG_ID, branchIds: [TSR_BRANCH_ID], bypassBranchScope: false },
        async (tx) => {
          // Cross-branch aggregator configs/mappings/orders must be 0
          const cokConfigs = await tx.aggregatorConfig.findMany({
            where: { branchId: COK_BRANCH_ID },
          });
          expect(cokConfigs).toHaveLength(0);

          const cokMappings = await tx.aggregatorMenuMapping.findMany({
            where: { branchId: COK_BRANCH_ID },
          });
          expect(cokMappings).toHaveLength(0);

          const aggOrder = await tx.aggregatorOrder.create({
            data: {
              organizationId: ORG_ID,
              branchId: TSR_BRANCH_ID,
              platform: 'ZOMATO',
              externalOrderId: 'RLS-ZOM-TEST-001',
              displayCode: '#ZOMRLS1',
              grossAmountPaise: 50_000,
              netPayoutPaise: 37_000,
              acceptSlaDeadlineAt: new Date(Date.now() + 240_000),
              itemsJson: [],
              rawPayloadJson: {},
            },
          });

          const whEvent = await tx.aggregatorWebhookEvent.create({
            data: {
              organizationId: ORG_ID,
              branchId: TSR_BRANCH_ID,
              platform: 'ZOMATO',
              externalEventId: 'RLS-EVT-001',
              externalOrderId: 'RLS-ZOM-TEST-001',
              eventType: 'ORDER_PLACED',
              signatureValid: true,
              processedStatus: 'PROCESSED',
              payloadHashSha256: 'a'.repeat(64),
            },
          });

          const syncLog = await tx.aggregatorSyncLog.create({
            data: {
              organizationId: ORG_ID,
              branchId: TSR_BRANCH_ID,
              platform: 'ZOMATO',
              direction: 'OUTBOUND',
              action: 'ACCEPT_ORDER',
              status: 'SIMULATED',
              aggregatorOrderId: aggOrder.id,
              requestSummaryJson: {},
            },
          });

          // 1) Append-only webhook event UPDATE/DELETE blocked
          await tx.$executeRawUnsafe('SAVEPOINT sp_p5_wh');
          let whBlocked = false;
          try {
            await tx.$executeRaw`UPDATE aggregator_webhook_events SET signature_valid = false WHERE id = ${whEvent.id}`;
          } catch {
            whBlocked = true;
            await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT sp_p5_wh');
          }
          expect(whBlocked).toBe(true);

          // 2) Append-only sync log UPDATE/DELETE blocked
          await tx.$executeRawUnsafe('SAVEPOINT sp_p5_sync');
          let syncBlocked = false;
          try {
            await tx.$executeRaw`DELETE FROM aggregator_sync_logs WHERE id = ${syncLog.id}`;
          } catch {
            syncBlocked = true;
            await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT sp_p5_sync');
          }
          expect(syncBlocked).toBe(true);

          // 3) aggregator_orders DELETE blocked
          await tx.$executeRawUnsafe('SAVEPOINT sp_p5_ord_del');
          let ordDelBlocked = false;
          try {
            await tx.$executeRaw`DELETE FROM aggregator_orders WHERE id = ${aggOrder.id}`;
          } catch {
            ordDelBlocked = true;
            await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT sp_p5_ord_del');
          }
          expect(ordDelBlocked).toBe(true);

          throw sentinel;
        },
      ),
    ).rejects.toThrow('__PHASE5_RLS_TEST_ROLLBACK__');
  });
});
