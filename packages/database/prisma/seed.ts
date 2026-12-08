import path from 'node:path';
import dotenv from 'dotenv';
import {
  AggregatorOrderStatus,
  AggregatorPlatform,
  EquipmentCategory,
  EquipmentStatus,
  IngredientUnit,
  InvoiceStatus,
  KitchenStation,
  OrderChannel,
  OrderStatus,
  PaymentMethod,
  PrismaClient,
  Role,
  StockMovementType,
  UtilityBillStatus,
  UtilityType,
} from '@prisma/client';
import {
  calculateGstBreakdown,
  computeAggregatorSettlementPaise,
  getIndianFinancialYearCode,
  getIstBusinessDate,
} from '@chick-city/shared';
import {
  GENESIS_AUDIT_HASH,
  blindIndexPhone,
  computeAuditEntryHash,
  encryptSecretEnvelope,
  hashPassword,
  hashPin,
  sha256Hex,
} from '@chick-city/shared/crypto';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

const MASTER_KEY =
  process.env.MASTER_ENCRYPTION_KEY ??
  '1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e7f809';
const PEPPER_KEY =
  process.env.PII_BLIND_INDEX_KEY ??
  '90f8e7d6c5b4a39281706f5e4d3c2b1a90f8e7d6c5b4a39281706f5e4d3c2b1a';

const DEMO_ORG_ID = '10000000-0000-4000-8000-000000000001';
const BRANCH_TSR_ID = '20000000-0000-4000-8000-000000000001';
const BRANCH_COK_ID = '20000000-0000-4000-8000-000000000002';
const BRANCH_CLT_ID = '20000000-0000-4000-8000-000000000003';

const OWNER_USER_ID = '30000000-0000-4000-8000-000000000001';
const TSR_MGR_ID = '30000000-0000-4000-8000-000000000002';
const COK_MGR_ID = '30000000-0000-4000-8000-000000000003';
const TSR_CASHIER_ID = '30000000-0000-4000-8000-000000000004';
const TSR_STORE_KEEPER_ID = '30000000-0000-4000-8000-000000000005';
const TSR_ACCOUNTANT_ID = '30000000-0000-4000-8000-000000000006';
const TSR_TECH_ID = '30000000-0000-4000-8000-000000000007';

const TERMINAL_TSR_ID = '40000000-0000-4000-8000-000000000001';
const TERMINAL_COK_ID = '40000000-0000-4000-8000-000000000002';

async function main() {
  const migrationUrl = process.env.DATABASE_MIGRATION_URL ?? process.env.DATABASE_URL;
  const prisma = new PrismaClient({ datasources: { db: { url: migrationUrl } } });

  try {
    await prisma.organization.upsert({
      where: { id: DEMO_ORG_ID },
      update: { name: 'Chick City Foods Pvt Ltd', gstLegalName: 'Chick City Foods Private Limited' },
      create: {
        id: DEMO_ORG_ID,
        name: 'Chick City Foods Pvt Ltd',
        slug: 'chick-city',
        gstLegalName: 'Chick City Foods Private Limited',
      },
    });

    const branches = [
      {
        id: BRANCH_TSR_ID,
        code: 'TSR',
        name: 'Thrissur Main Branch',
        city: 'Thrissur',
        state: 'Kerala',
        stateCode: '32',
        gstin: '32AABCC1234D1Z5',
        fssaiLicense: '11324008000123',
        phone: '+914872334455',
        address: 'Swaraj Round North, Thrissur, Kerala 680001',
      },
      {
        id: BRANCH_COK_ID,
        code: 'COK',
        name: 'Kochi Branch',
        city: 'Kochi',
        state: 'Kerala',
        stateCode: '32',
        gstin: '32AABCC1234D2Z4',
        fssaiLicense: '11324007000456',
        phone: '+914842556677',
        address: 'Edappally Bypass Junction, Kochi, Kerala 682024',
      },
      {
        id: BRANCH_CLT_ID,
        code: 'CLT',
        name: 'Calicut Branch',
        city: 'Kozhikode',
        state: 'Kerala',
        stateCode: '32',
        gstin: '32AABCC1234D3Z3',
        fssaiLicense: '11324011000789',
        phone: '+914952778899',
        address: 'Mavoor Road, Kozhikode, Kerala 673004',
      },
    ];

    for (const b of branches) {
      await prisma.branch.upsert({
        where: { id: b.id },
        update: { name: b.name, city: b.city, gstin: b.gstin, fssaiLicense: b.fssaiLicense },
        create: { organizationId: DEMO_ORG_ID, ...b },
      });
    }

    const ownerPasswordHash = hashPassword('ChickCity#Owner2026');
    const managerPasswordHash = hashPassword('ChickCity#Mgr2026');
    const cashierPasswordHash = hashPassword('ChickCity#Cash2026');
    const storePasswordHash = hashPassword('ChickCity#Store2026');
    const accPasswordHash = hashPassword('ChickCity#Acc2026');
    const techPasswordHash = hashPassword('ChickCity#Tech2026');

    const users = [
      {
        id: OWNER_USER_ID,
        email: 'owner@chickcity.in',
        fullName: 'Owner',
        phone: '+919847000001',
        passwordHash: ownerPasswordHash,
        pinHash: hashPin('112233'),
        assignments: [
          { branchId: BRANCH_TSR_ID, role: Role.OWNER, isDefault: true },
          { branchId: BRANCH_COK_ID, role: Role.OWNER, isDefault: false },
          { branchId: BRANCH_CLT_ID, role: Role.OWNER, isDefault: false },
        ],
      },
      {
        id: TSR_MGR_ID,
        email: 'manager.tsr@chickcity.in',
        fullName: 'Nikhil Menon',
        phone: '+919847000002',
        passwordHash: managerPasswordHash,
        pinHash: hashPin('223344'),
        assignments: [{ branchId: BRANCH_TSR_ID, role: Role.BRANCH_MANAGER, isDefault: true }],
      },
      {
        id: COK_MGR_ID,
        email: 'manager.cok@chickcity.in',
        fullName: 'Fathima Beevi',
        phone: '+919847000003',
        passwordHash: managerPasswordHash,
        pinHash: hashPin('334455'),
        assignments: [{ branchId: BRANCH_COK_ID, role: Role.BRANCH_MANAGER, isDefault: true }],
      },
      {
        id: TSR_CASHIER_ID,
        email: 'cashier.tsr@chickcity.in',
        fullName: 'Riyas Salim',
        phone: '+919847000004',
        passwordHash: cashierPasswordHash,
        pinHash: hashPin('445566'),
        assignments: [{ branchId: BRANCH_TSR_ID, role: Role.CASHIER, isDefault: true }],
      },
      {
        id: TSR_STORE_KEEPER_ID,
        email: 'store.tsr@chickcity.in',
        fullName: 'Sajith Nair',
        phone: '+919847000005',
        passwordHash: storePasswordHash,
        pinHash: hashPin('556677'),
        assignments: [{ branchId: BRANCH_TSR_ID, role: Role.STORE_KEEPER, isDefault: true }],
      },
      {
        id: TSR_ACCOUNTANT_ID,
        email: 'accountant.tsr@chickcity.in',
        fullName: 'Lakshmi Menon',
        phone: '+919847000006',
        passwordHash: accPasswordHash,
        pinHash: hashPin('667788'),
        assignments: [{ branchId: BRANCH_TSR_ID, role: Role.ACCOUNTANT, isDefault: true }],
      },
      {
        id: TSR_TECH_ID,
        email: 'tech.tsr@chickcity.in',
        fullName: 'Biju Varghese',
        phone: '+919847000007',
        passwordHash: techPasswordHash,
        pinHash: hashPin('778899'),
        assignments: [{ branchId: BRANCH_TSR_ID, role: Role.MAINTENANCE_TECH, isDefault: true }],
      },
    ];

    for (const u of users) {
      await prisma.user.upsert({
        where: { id: u.id },
        update: { fullName: u.fullName },
        create: {
          id: u.id,
          organizationId: DEMO_ORG_ID,
          email: u.email,
          fullName: u.fullName,
          phoneEncrypted: encryptSecretEnvelope(u.phone, MASTER_KEY) as object,
          phoneBlindIndex: blindIndexPhone(u.phone, PEPPER_KEY),
          passwordHash: u.passwordHash,
          pinHash: u.pinHash,
        },
      });

      for (const a of u.assignments) {
        await prisma.userBranchRole.upsert({
          where: { userId_branchId: { userId: u.id, branchId: a.branchId } },
          update: { role: a.role, isDefault: a.isDefault },
          create: {
            organizationId: DEMO_ORG_ID,
            userId: u.id,
            branchId: a.branchId,
            role: a.role,
            isDefault: a.isDefault,
          },
        });
      }
    }

    await prisma.terminalDevice.upsert({
      where: { id: TERMINAL_TSR_ID },
      update: { name: 'Thrissur Front POS-1' },
      create: {
        id: TERMINAL_TSR_ID,
        organizationId: DEMO_ORG_ID,
        branchId: BRANCH_TSR_ID,
        name: 'Thrissur Front POS-1',
        deviceCode: 'TSR-POS-01',
        tokenHash: sha256Hex('dev_terminal_token_tsr_01'),
        registeredById: OWNER_USER_ID,
      },
    });

    await prisma.terminalDevice.upsert({
      where: { id: TERMINAL_COK_ID },
      update: { name: 'Kochi Counter POS-1' },
      create: {
        id: TERMINAL_COK_ID,
        organizationId: DEMO_ORG_ID,
        branchId: BRANCH_COK_ID,
        name: 'Kochi Counter POS-1',
        deviceCode: 'COK-POS-01',
        tokenHash: sha256Hex('dev_terminal_token_cok_01'),
        registeredById: OWNER_USER_ID,
      },
    });

    // Seed genesis audit log entries only if none exist yet
    const existingAuditCount = await prisma.auditLog.count({
      where: { organizationId: DEMO_ORG_ID },
    });
    if (existingAuditCount === 0) {
      let prevHash = GENESIS_AUDIT_HASH;
      const seedEvents = [
        {
          branchId: null,
          actorUserId: OWNER_USER_ID,
          actorRole: Role.OWNER,
          action: 'ORGANIZATION_INITIALIZED',
          entityType: 'Organization',
          entityId: DEMO_ORG_ID,
          metadata: { name: 'Chick City Foods Pvt Ltd', branches: 3 },
        },
        {
          branchId: BRANCH_TSR_ID,
          actorUserId: OWNER_USER_ID,
          actorRole: Role.OWNER,
          action: 'BRANCH_PROVISIONED',
          entityType: 'Branch',
          entityId: BRANCH_TSR_ID,
          metadata: { code: 'TSR', name: 'Thrissur Main Branch' },
        },
        {
          branchId: BRANCH_COK_ID,
          actorUserId: OWNER_USER_ID,
          actorRole: Role.OWNER,
          action: 'BRANCH_PROVISIONED',
          entityType: 'Branch',
          entityId: BRANCH_COK_ID,
          metadata: { code: 'COK', name: 'Kochi Branch' },
        },
      ];

      for (const evt of seedEvents) {
        const now = new Date();
        const timestampIso = now.toISOString();
        const entryHash = computeAuditEntryHash(prevHash, {
          organizationId: DEMO_ORG_ID,
          branchId: evt.branchId,
          actorUserId: evt.actorUserId,
          actorRole: evt.actorRole,
          terminalId: null,
          action: evt.action,
          entityType: evt.entityType,
          entityId: evt.entityId,
          metadata: evt.metadata,
          ipAddress: '127.0.0.1',
          timestampIso,
        });

        await prisma.auditLog.create({
          data: {
            organizationId: DEMO_ORG_ID,
            branchId: evt.branchId,
            actorUserId: evt.actorUserId,
            actorRole: evt.actorRole,
            action: evt.action,
            entityType: evt.entityType,
            entityId: evt.entityId,
            metadataJson: evt.metadata,
            ipAddress: '127.0.0.1',
            prevHash,
            entryHash,
            createdAt: now,
          },
        });
        prevHash = entryHash;
      }
    }

    // Seed Phase 1 Menu Categories, Items, Variants, Modifiers, Floor Tables & Printers per branch
    const branchIds = [BRANCH_TSR_ID, BRANCH_COK_ID, BRANCH_CLT_ID];
    for (const branchId of branchIds) {
      const catDefinitions = [
        { name: 'Broasted Chicken', sortOrder: 1 },
        { name: 'Arabian Grill & Alfaham', sortOrder: 2 },
        { name: 'Breads & Sides', sortOrder: 3 },
        { name: 'Beverages', sortOrder: 4 },
        { name: 'Desserts', sortOrder: 5 },
      ];
      const categoryByName: Record<string, string> = {};
      for (const c of catDefinitions) {
        const row = await prisma.menuCategory.upsert({
          where: { branchId_name: { branchId, name: c.name } },
          update: { sortOrder: c.sortOrder },
          create: {
            organizationId: DEMO_ORG_ID,
            branchId,
            name: c.name,
            sortOrder: c.sortOrder,
          },
        });
        categoryByName[c.name] = row.id;
      }

      // Modifier groups
      const dipGroup = await prisma.menuModifierGroup.upsert({
        where: { branchId_name: { branchId, name: 'Add-on Dips' } },
        update: {},
        create: {
          organizationId: DEMO_ORG_ID,
          branchId,
          name: 'Add-on Dips',
          minSelect: 0,
          maxSelect: 3,
        },
      });
      const spiceGroup = await prisma.menuModifierGroup.upsert({
        where: { branchId_name: { branchId, name: 'Spice Level' } },
        update: {},
        create: {
          organizationId: DEMO_ORG_ID,
          branchId,
          name: 'Spice Level',
          minSelect: 0,
          maxSelect: 1,
        },
      });

      for (const opt of [
        { groupId: dipGroup.id, name: 'Extra Garlic Toum', priceDeltaPaise: 3000 },
        { groupId: dipGroup.id, name: 'Spicy Mayo Dip', priceDeltaPaise: 2500 },
        { groupId: spiceGroup.id, name: 'Extra Spicy', priceDeltaPaise: 0 },
        { groupId: spiceGroup.id, name: 'Mild / No Chilli', priceDeltaPaise: 0 },
      ]) {
        await prisma.menuModifierOption.upsert({
          where: { groupId_name: { groupId: opt.groupId, name: opt.name } },
          update: { priceDeltaPaise: opt.priceDeltaPaise },
          create: {
            organizationId: DEMO_ORG_ID,
            branchId,
            groupId: opt.groupId,
            name: opt.name,
            priceDeltaPaise: opt.priceDeltaPaise,
          },
        });
      }

      const menuItems = [
        {
          category: 'Broasted Chicken',
          sku: 'CC-BRS-01',
          name: 'Chick City Classic Broasted',
          description: 'Crispy golden pressure-fried chicken with garlic toum & bun.',
          basePricePaise: 28000,
          gstRateBps: 500,
          hsnCode: '996331',
          kitchenStation: KitchenStation.GRILL,
          isVeg: false,
          prepTimeMinutes: 16,
          variants: [
            { name: 'Quarter (2 Pcs)', pricePaise: 22000 },
            { name: 'Half (4 Pcs)', pricePaise: 41000 },
            { name: 'Full (8 Pcs)', pricePaise: 78000 },
          ],
          attachGroups: [dipGroup.id, spiceGroup.id],
        },
        {
          category: 'Broasted Chicken',
          sku: 'CC-BRS-02',
          name: 'Peri-Peri Chicken Strips',
          description: '6 boneless crispy tenders tossed in house peri-peri rub.',
          basePricePaise: 24000,
          gstRateBps: 500,
          hsnCode: '996331',
          kitchenStation: KitchenStation.GRILL,
          isVeg: false,
          prepTimeMinutes: 12,
          variants: [],
          attachGroups: [dipGroup.id, spiceGroup.id],
        },
        {
          category: 'Broasted Chicken',
          sku: 'CC-BRS-03',
          name: 'Zinger Crunch Burger',
          description: 'Double-breaded thigh fillet, cheddar slice & iceberg lettuce.',
          basePricePaise: 19000,
          gstRateBps: 500,
          hsnCode: '996331',
          kitchenStation: KitchenStation.GRILL,
          isVeg: false,
          prepTimeMinutes: 12,
          variants: [
            { name: 'Single', pricePaise: 19000 },
            { name: 'Combo (+Fries & Lime)', pricePaise: 27000 },
          ],
          attachGroups: [dipGroup.id],
        },
        {
          category: 'Arabian Grill & Alfaham',
          sku: 'CC-ALF-01',
          name: 'Charcoal Peri-Peri Alfaham',
          description: 'Slow charcoal-grilled chicken marinated in Arabian spices.',
          basePricePaise: 25000,
          gstRateBps: 500,
          hsnCode: '996331',
          kitchenStation: KitchenStation.TANDOOR,
          isVeg: false,
          prepTimeMinutes: 20,
          variants: [
            { name: 'Quarter', pricePaise: 21000 },
            { name: 'Half', pricePaise: 39000 },
            { name: 'Full', pricePaise: 74000 },
          ],
          attachGroups: [dipGroup.id, spiceGroup.id],
        },
        {
          category: 'Arabian Grill & Alfaham',
          sku: 'CC-ALF-02',
          name: 'Kanthari Green Chilli Alfaham',
          description: 'Kerala bird-eye chilli & herb charcoal grilled chicken.',
          basePricePaise: 23000,
          gstRateBps: 500,
          hsnCode: '996331',
          kitchenStation: KitchenStation.TANDOOR,
          isVeg: false,
          prepTimeMinutes: 20,
          variants: [
            { name: 'Quarter', pricePaise: 23000 },
            { name: 'Half', pricePaise: 42000 },
          ],
          attachGroups: [dipGroup.id],
        },
        {
          category: 'Breads & Sides',
          sku: 'CC-SID-01',
          name: 'Kuboos (Set of 2)',
          description: 'Soft tandoor-baked Arabian pita breads.',
          basePricePaise: 4000,
          gstRateBps: 500,
          hsnCode: '996331',
          kitchenStation: KitchenStation.TANDOOR,
          isVeg: true,
          prepTimeMinutes: 6,
          variants: [],
          attachGroups: [],
        },
        {
          category: 'Breads & Sides',
          sku: 'CC-SID-02',
          name: 'Masala Crinkle Fries',
          description: 'Golden salted fries dusted with house masala.',
          basePricePaise: 12000,
          gstRateBps: 500,
          hsnCode: '996331',
          kitchenStation: KitchenStation.GRILL,
          isVeg: true,
          prepTimeMinutes: 8,
          variants: [
            { name: 'Regular', pricePaise: 12000 },
            { name: 'Large', pricePaise: 16000 },
          ],
          attachGroups: [dipGroup.id],
        },
        {
          category: 'Beverages',
          sku: 'CC-BEV-01',
          name: 'Fresh Mint Lime Cooler',
          description: 'Crushed mint, fresh lime & soda over ice.',
          basePricePaise: 7000,
          gstRateBps: 500,
          hsnCode: '996331',
          kitchenStation: KitchenStation.BEVERAGES,
          isVeg: true,
          prepTimeMinutes: 5,
          variants: [],
          attachGroups: [],
        },
        {
          category: 'Beverages',
          sku: 'CC-BEV-02',
          name: 'Passion Fruit Mojito',
          description: 'Chilled sparkling passion fruit & mint cooler.',
          basePricePaise: 11000,
          gstRateBps: 500,
          hsnCode: '996331',
          kitchenStation: KitchenStation.BEVERAGES,
          isVeg: true,
          prepTimeMinutes: 5,
          variants: [],
          attachGroups: [],
        },
        {
          category: 'Desserts',
          sku: 'CC-DES-01',
          name: 'Warm Chocolate Brownie & Ice Cream',
          description: 'Fudge walnut brownie topped with vanilla scoop.',
          basePricePaise: 15000,
          gstRateBps: 500,
          hsnCode: '996331',
          kitchenStation: KitchenStation.DESSERT,
          isVeg: true,
          prepTimeMinutes: 8,
          variants: [],
          attachGroups: [],
        },
      ];

      for (const item of menuItems) {
        const categoryId = categoryByName[item.category]!;
        const savedItem = await prisma.menuItem.upsert({
          where: { branchId_sku: { branchId, sku: item.sku } },
          update: {
            name: item.name,
            basePricePaise: item.basePricePaise,
            kitchenStation: item.kitchenStation,
          },
          create: {
            organizationId: DEMO_ORG_ID,
            branchId,
            categoryId,
            sku: item.sku,
            name: item.name,
            description: item.description,
            basePricePaise: item.basePricePaise,
            gstRateBps: item.gstRateBps,
            hsnCode: item.hsnCode,
            kitchenStation: item.kitchenStation,
            isVeg: item.isVeg,
            prepTimeMinutes: item.prepTimeMinutes,
          },
        });

        for (const v of item.variants) {
          await prisma.menuItemVariant.upsert({
            where: { menuItemId_name: { menuItemId: savedItem.id, name: v.name } },
            update: { pricePaise: v.pricePaise },
            create: {
              organizationId: DEMO_ORG_ID,
              branchId,
              menuItemId: savedItem.id,
              name: v.name,
              pricePaise: v.pricePaise,
            },
          });
        }

        for (const groupId of item.attachGroups) {
          await prisma.menuItemModifierGroup.upsert({
            where: { menuItemId_groupId: { menuItemId: savedItem.id, groupId } },
            update: {},
            create: {
              organizationId: DEMO_ORG_ID,
              branchId,
              menuItemId: savedItem.id,
              groupId,
            },
          });
        }
      }

      // Floor sections & tables
      const sectionDefs = [
        { name: 'AC Dining Hall', sortOrder: 1 },
        { name: 'Family Cabin', sortOrder: 2 },
        { name: 'Non-AC Ground', sortOrder: 3 },
      ];
      const sectionByName: Record<string, string> = {};
      for (const s of sectionDefs) {
        const sec = await prisma.floorSection.upsert({
          where: { branchId_name: { branchId, name: s.name } },
          update: { sortOrder: s.sortOrder },
          create: {
            organizationId: DEMO_ORG_ID,
            branchId,
            name: s.name,
            sortOrder: s.sortOrder,
          },
        });
        sectionByName[s.name] = sec.id;
      }

      const tableDefs = [
        { section: 'AC Dining Hall', code: 'T-01', capacity: 4, posX: 0, posY: 0 },
        { section: 'AC Dining Hall', code: 'T-02', capacity: 4, posX: 1, posY: 0 },
        { section: 'AC Dining Hall', code: 'T-03', capacity: 2, posX: 2, posY: 0 },
        { section: 'AC Dining Hall', code: 'T-04', capacity: 6, posX: 3, posY: 0 },
        { section: 'Family Cabin', code: 'FC-01', capacity: 8, posX: 0, posY: 1 },
        { section: 'Family Cabin', code: 'FC-02', capacity: 6, posX: 1, posY: 1 },
        { section: 'Non-AC Ground', code: 'NA-01', capacity: 4, posX: 0, posY: 2 },
        { section: 'Non-AC Ground', code: 'NA-02', capacity: 4, posX: 1, posY: 2 },
      ];
      for (const t of tableDefs) {
        await prisma.floorTable.upsert({
          where: { branchId_code: { branchId, code: t.code } },
          update: { capacity: t.capacity, sectionId: sectionByName[t.section]! },
          create: {
            organizationId: DEMO_ORG_ID,
            branchId,
            sectionId: sectionByName[t.section]!,
            code: t.code,
            capacity: t.capacity,
            posX: t.posX,
            posY: t.posY,
          },
        });
      }

      // Printers per branch
      const printerDefs = [
        { name: 'Grill & Fryer KOT 80mm', station: KitchenStation.GRILL, isCashier: false, port: 9101 },
        { name: 'Tandoor & Alfaham KOT 80mm', station: KitchenStation.TANDOOR, isCashier: false, port: 9102 },
        { name: 'Beverage & Dessert KOT 80mm', station: KitchenStation.BEVERAGES, isCashier: false, port: 9103 },
        { name: 'Cashier Reception 80mm', station: null, isCashier: true, port: 9100 },
      ];
      for (const p of printerDefs) {
        await prisma.printerConfig.upsert({
          where: { branchId_name: { branchId, name: p.name } },
          update: { station: p.station, isCashier: p.isCashier, port: p.port },
          create: {
            organizationId: DEMO_ORG_ID,
            branchId,
            name: p.name,
            station: p.station,
            isCashier: p.isCashier,
            host: '127.0.0.1',
            port: p.port,
            paperWidthMm: 80,
          },
        });
      }

      // Phase 3: Branch Suppliers, Ingredients & Recipe BOMs
      const supplierDefs = [
        {
          code: 'SUP-POULTRY',
          name: 'Malabar Fresh Poultry Farms',
          contactName: 'Faisal Rahman',
          phone: '+919847110011',
          email: 'orders@malabarpoultry.in',
          gstin: '32AABCM9901A1Z4',
          stateCode: '32',
          paymentTermsDays: 7,
          address: 'Kizhakkumpattukara, Thrissur',
        },
        {
          code: 'SUP-OIL-DRY',
          name: 'Cochin HoReCa Staples & Oils',
          contactName: 'Deepak Varma',
          phone: '+919847110022',
          email: 'dispatch@cochinhoreca.in',
          gstin: '32AABCC8821K1Z9',
          stateCode: '32',
          paymentTermsDays: 15,
          address: 'Edappally Industrial Estate, Kochi',
        },
        {
          code: 'SUP-PACKAGING',
          name: 'Kerala Craft Food Packagers',
          contactName: 'Meera Thomas',
          phone: '+919847110033',
          email: 'sales@keralapack.in',
          gstin: '32AABCK4401M1Z2',
          stateCode: '32',
          paymentTermsDays: 30,
          address: 'Kalamassery, Ernakulam',
        },
      ];

      for (const s of supplierDefs) {
        await prisma.supplier.upsert({
          where: { branchId_code: { branchId, code: s.code } },
          update: {
            name: s.name,
            contactName: s.contactName,
            gstin: s.gstin,
            paymentTermsDays: s.paymentTermsDays,
          },
          create: {
            organizationId: DEMO_ORG_ID,
            branchId,
            code: s.code,
            name: s.name,
            contactName: s.contactName,
            phoneEncrypted: encryptSecretEnvelope(s.phone, MASTER_KEY) as object,
            phoneBlindIndex: blindIndexPhone(s.phone, PEPPER_KEY),
            email: s.email,
            gstin: s.gstin,
            stateCode: s.stateCode,
            paymentTermsDays: s.paymentTermsDays,
            address: s.address,
          },
        });
      }

      const ingredientDefs = [
        {
          sku: 'ING-CHKN-BROAST',
          name: 'Skin-On Broiler Chicken Cuts',
          category: 'Poultry & Protein',
          unit: IngredientUnit.GRAM,
          parLevelBase: 15_000,
          currentStockBase: 60_000,
          avgCostPerPackPaise: 24_000,
          gstRateBps: 500,
        },
        {
          sku: 'ING-CHKN-ALFAHAM',
          name: 'Half-Cut Charcoal Grill Chicken',
          category: 'Poultry & Protein',
          unit: IngredientUnit.GRAM,
          parLevelBase: 12_000,
          currentStockBase: 45_000,
          avgCostPerPackPaise: 26_000,
          gstRateBps: 500,
        },
        {
          sku: 'ING-OIL-FRY',
          name: 'Refined Sunflower Frying Oil',
          category: 'Oils & Fats',
          unit: IngredientUnit.ML,
          parLevelBase: 15_000,
          currentStockBase: 50_000,
          avgCostPerPackPaise: 14_500,
          gstRateBps: 500,
        },
        {
          sku: 'ING-FLOUR-BROAST',
          name: 'Spiced Broasted Breading Premix',
          category: 'Dry Pantry & Spices',
          unit: IngredientUnit.GRAM,
          parLevelBase: 8_000,
          currentStockBase: 30_000,
          avgCostPerPackPaise: 18_000,
          gstRateBps: 500,
        },
        {
          sku: 'ING-SAUCE-TOUM',
          name: 'House Garlic Toum Emulsion',
          category: 'Sauces & Condiments',
          unit: IngredientUnit.ML,
          parLevelBase: 4_000,
          currentStockBase: 16_000,
          avgCostPerPackPaise: 22_000,
          gstRateBps: 1200,
        },
        {
          sku: 'ING-BUN-KUBOOS',
          name: 'Fresh Arabic Kuboos Bread',
          category: 'Bakery',
          unit: IngredientUnit.PIECE,
          parLevelBase: 80,
          currentStockBase: 320,
          avgCostPerPackPaise: 700,
          gstRateBps: 500,
        },
        {
          sku: 'ING-SYRUP-MINT',
          name: 'Fresh Lime & Mint Cooler Concentrate',
          category: 'Beverages',
          unit: IngredientUnit.ML,
          parLevelBase: 3_000,
          currentStockBase: 14_000,
          avgCostPerPackPaise: 19_000,
          gstRateBps: 1200,
        },
        {
          sku: 'ING-BOX-KRAFT',
          name: 'Food-Grade Kraft Meal Box',
          category: 'Packaging',
          unit: IngredientUnit.PIECE,
          parLevelBase: 100,
          currentStockBase: 450,
          avgCostPerPackPaise: 1_200,
          gstRateBps: 1800,
        },
      ];

      const ingBySku: Record<string, string> = {};
      for (const ing of ingredientDefs) {
        const existing = await prisma.ingredient.findUnique({
          where: { branchId_sku: { branchId, sku: ing.sku } },
        });
        const savedIng =
          existing ??
          (await prisma.ingredient.create({
            data: {
              organizationId: DEMO_ORG_ID,
              branchId,
              ...ing,
            },
          }));
        ingBySku[ing.sku] = savedIng.id;

        const ledgerCount = await prisma.stockLedgerEntry.count({
          where: { ingredientId: savedIng.id },
        });
        if (ledgerCount === 0) {
          await prisma.stockLedgerEntry.create({
            data: {
              organizationId: DEMO_ORG_ID,
              branchId,
              ingredientId: savedIng.id,
              movementType: StockMovementType.OPENING,
              qtyDeltaBase: savedIng.currentStockBase,
              balanceAfter: savedIng.currentStockBase,
              unitCostPaise: savedIng.avgCostPerPackPaise,
              totalCostPaise: Math.round(
                (savedIng.currentStockBase * savedIng.avgCostPerPackPaise) /
                  (ing.unit === IngredientUnit.PIECE ? 1 : 1000),
              ),
              referenceType: 'SEED_OPENING',
              notes: 'Initial branch inventory opening balance',
              createdByUserId: OWNER_USER_ID,
            },
          });
        }
      }

      const broastedItem = await prisma.menuItem.findUnique({
        where: { branchId_sku: { branchId, sku: 'CC-BRS-01' } },
      });
      const alfahamItem = await prisma.menuItem.findUnique({
        where: { branchId_sku: { branchId, sku: 'CC-ALF-01' } },
      });

      const bomSeedGroups = [
        {
          menuItemId: broastedItem?.id,
          lines: [
            { sku: 'ING-CHKN-BROAST', quantityBase: 450, notes: '4 pcs broasted chicken cut' },
            { sku: 'ING-FLOUR-BROAST', quantityBase: 90, notes: 'Dry + wet batter coating' },
            { sku: 'ING-OIL-FRY', quantityBase: 75, notes: 'Pressure fryer oil absorption' },
            { sku: 'ING-BUN-KUBOOS', quantityBase: 2, notes: 'Served with 2 kuboos' },
          ],
        },
        {
          menuItemId: alfahamItem?.id,
          lines: [
            { sku: 'ING-CHKN-ALFAHAM', quantityBase: 500, notes: 'Half marinated chicken' },
            { sku: 'ING-SAUCE-TOUM', quantityBase: 60, notes: 'Garlic toum side cup' },
            { sku: 'ING-BUN-KUBOOS', quantityBase: 2, notes: 'Served with 2 kuboos' },
          ],
        },
      ];

      for (const bomGroup of bomSeedGroups) {
        if (!bomGroup.menuItemId) continue;
        const existingCount = await prisma.recipeBomItem.count({
          where: { branchId, menuItemId: bomGroup.menuItemId, variantId: null },
        });
        if (existingCount === 0) {
          for (const line of bomGroup.lines) {
            const ingId = ingBySku[line.sku];
            if (!ingId) continue;
            await prisma.recipeBomItem.create({
              data: {
                organizationId: DEMO_ORG_ID,
                branchId,
                menuItemId: bomGroup.menuItemId,
                variantId: null,
                ingredientId: ingId,
                quantityBase: line.quantityBase,
                yieldFactorPct: 100,
                notes: line.notes,
              },
            });
          }
        }
      }

      // Phase 4: Equipment Assets & Historical Utility Bills (for spike detection baseline)
      const equipmentDefs = [
        {
          assetCode: 'EQ-FRY-01',
          name: 'Henny Penny 4-Head Pressure Fryer',
          category: EquipmentCategory.PRESSURE_FRYER,
          serialNumber: 'HP-PF500-9821',
          vendorName: 'Kochi Commercial Kitchens',
          purchaseDate: '2025-05-10',
          warrantyExpiryDate: '2027-05-10',
          amcContractRef: 'AMC-KK-2026-01',
          serviceIntervalDays: 60,
          nextServiceDueAt: '2026-12-15',
        },
        {
          assetCode: 'EQ-GRL-01',
          name: 'Commercial Charcoal Alfaham Grill Hood',
          category: EquipmentCategory.CHARCOAL_GRILL,
          serialNumber: 'GRL-ALF-4410',
          vendorName: 'Malabar Steel Craft',
          purchaseDate: '2025-05-10',
          warrantyExpiryDate: '2027-05-10',
          amcContractRef: 'AMC-MSC-2026-04',
          serviceIntervalDays: 90,
          nextServiceDueAt: '2026-12-20',
        },
        {
          assetCode: 'EQ-CHL-01',
          name: 'Deep Walk-In Poultry Cold Chiller (-2°C)',
          category: EquipmentCategory.CHILLER_FREEZER,
          serialNumber: 'BS-CHL-7712',
          vendorName: 'BlueStar Refrigeration',
          purchaseDate: '2025-06-01',
          warrantyExpiryDate: '2028-06-01',
          amcContractRef: 'AMC-BS-2026-09',
          serviceIntervalDays: 90,
          nextServiceDueAt: '2026-12-05',
        },
        {
          assetCode: 'EQ-AC-01',
          name: 'Dining Hall 4-Ton Cassette HVAC Unit',
          category: EquipmentCategory.HVAC_AC,
          serialNumber: 'DK-HV40-3011',
          vendorName: 'Daikin Commercial Care',
          purchaseDate: '2025-06-01',
          warrantyExpiryDate: '2027-06-01',
          amcContractRef: 'AMC-DK-2026-11',
          serviceIntervalDays: 120,
          nextServiceDueAt: '2027-01-10',
        },
      ];

      for (const eq of equipmentDefs) {
        await prisma.equipmentAsset.upsert({
          where: { branchId_assetCode: { branchId, assetCode: eq.assetCode } },
          update: { name: eq.name, amcContractRef: eq.amcContractRef },
          create: {
            organizationId: DEMO_ORG_ID,
            branchId,
            status: EquipmentStatus.OPERATIONAL,
            ...eq,
          },
        });
      }

      const utilityHistory = [
        {
          utilityType: UtilityType.ELECTRICITY,
          providerName: 'KSEB HT Commercial',
          billReference: `KSEB-2026-08-${branchCodeSuffix(branchId)}`,
          billingMonth: '2026-08',
          dueDate: '2026-09-10',
          unitsConsumed: 3820,
          amountPaise: 4_000_000, // ₹40,000
        },
        {
          utilityType: UtilityType.ELECTRICITY,
          providerName: 'KSEB HT Commercial',
          billReference: `KSEB-2026-09-${branchCodeSuffix(branchId)}`,
          billingMonth: '2026-09',
          dueDate: '2026-10-10',
          unitsConsumed: 4010,
          amountPaise: 4_200_000, // ₹42,000
        },
        {
          utilityType: UtilityType.ELECTRICITY,
          providerName: 'KSEB HT Commercial',
          billReference: `KSEB-2026-10-${branchCodeSuffix(branchId)}`,
          billingMonth: '2026-10',
          dueDate: '2026-11-10',
          unitsConsumed: 4190,
          amountPaise: 4_400_000, // ₹44,000
        },
      ];

      for (const ub of utilityHistory) {
        await prisma.utilityBill.upsert({
          where: {
            branchId_utilityType_billReference: {
              branchId,
              utilityType: ub.utilityType,
              billReference: ub.billReference,
            },
          },
          update: {},
          create: {
            organizationId: DEMO_ORG_ID,
            branchId,
            ...ub,
            trailingAvgPaise: ub.amountPaise,
            spikePct: 0,
            isSpikeAlert: false,
            status: UtilityBillStatus.PAID,
            paymentMethod: PaymentMethod.BANK_TRANSFER,
            paymentReference: `NEFT-${ub.billingMonth}`,
            paidAt: new Date(`${ub.dueDate}T10:00:00.000Z`),
            recordedByUserId: OWNER_USER_ID,
          },
        });
      }
    }

    // Seed default Thrissur Staff Payroll Profiles (Branch Managers/Cashiers/Store/Tech/Accountant)
    const tsrProfiles = [
      { userId: TSR_MGR_ID, baseSalaryPaise: 4_500_000, overtimeRatePerHourPaise: 0 },
      { userId: TSR_CASHIER_ID, baseSalaryPaise: 2_200_000, overtimeRatePerHourPaise: 15_000 },
      { userId: TSR_STORE_KEEPER_ID, baseSalaryPaise: 2_400_000, overtimeRatePerHourPaise: 16_000 },
      { userId: TSR_ACCOUNTANT_ID, baseSalaryPaise: 3_200_000, overtimeRatePerHourPaise: 20_000 },
      { userId: TSR_TECH_ID, baseSalaryPaise: 2_500_000, overtimeRatePerHourPaise: 18_000 },
    ];
    for (const p of tsrProfiles) {
      await prisma.staffPayrollProfile.upsert({
        where: { branchId_userId: { branchId: BRANCH_TSR_ID, userId: p.userId } },
        update: {
          baseSalaryPaise: p.baseSalaryPaise,
          overtimeRatePerHourPaise: p.overtimeRatePerHourPaise,
        },
        create: {
          organizationId: DEMO_ORG_ID,
          branchId: BRANCH_TSR_ID,
          userId: p.userId,
          baseSalaryPaise: p.baseSalaryPaise,
          overtimeRatePerHourPaise: p.overtimeRatePerHourPaise,
          defaultShiftHours: 9,
        },
      });
    }

    // Seed Phase 5 Zomato & Swiggy outlet configs + menu mappings across all 3 branches
    const mappedSkus = [
      'CC-BRS-01',
      'CC-BRS-02',
      'CC-BRS-03',
      'CC-ALF-01',
      'CC-SID-01',
      'CC-SID-02',
      'CC-BEV-01',
    ];
    for (const branchId of branchIds) {
      const code = branchCodeSuffix(branchId);
      const platformConfigs = [
        {
          platform: AggregatorPlatform.ZOMATO,
          externalOutletId: `ZOM-${code}-001`,
          commissionRateBps: 2200,
          apiKeySecret: `dev_zomato_api_${code}_2026`,
          webhookSecret: `chick_city_zomato_whsec_${code}_2026`,
          extPrefix: 'ZOM',
        },
        {
          platform: AggregatorPlatform.SWIGGY,
          externalOutletId: `SWG-${code}-001`,
          commissionRateBps: 2300,
          apiKeySecret: `dev_swiggy_api_${code}_2026`,
          webhookSecret: `chick_city_swiggy_whsec_${code}_2026`,
          extPrefix: 'SWG',
        },
      ];

      for (const pc of platformConfigs) {
        await prisma.aggregatorConfig.upsert({
          where: { branchId_platform: { branchId, platform: pc.platform } },
          update: {
            externalOutletId: pc.externalOutletId,
            commissionRateBps: pc.commissionRateBps,
          },
          create: {
            organizationId: DEMO_ORG_ID,
            branchId,
            platform: pc.platform,
            externalOutletId: pc.externalOutletId,
            isEnabled: true,
            autoAcceptOrders: false,
            commissionRateBps: pc.commissionRateBps,
            commissionGstRateBps: 1800,
            tdsRateBps: 10,
            defaultPrepTimeMinutes: 20,
            acceptSlaSeconds: 240,
            apiKeyEnvelope: encryptSecretEnvelope(pc.apiKeySecret, MASTER_KEY) as object,
            webhookSecretEnvelope: encryptSecretEnvelope(pc.webhookSecret, MASTER_KEY) as object,
          },
        });
      }

      const branchItems = await prisma.menuItem.findMany({
        where: { branchId, sku: { in: mappedSkus } },
        orderBy: { sku: 'asc' },
      });

      for (const item of branchItems) {
        const shortCode = item.sku.replace(/^CC-/, '');
        for (const pc of platformConfigs) {
          const externalItemId = `${pc.extPrefix}-${shortCode}`;
          await prisma.aggregatorMenuMapping.upsert({
            where: {
              branchId_platform_externalItemId: {
                branchId,
                platform: pc.platform,
                externalItemId,
              },
            },
            update: {
              menuItemId: item.id,
              externalItemName: item.name,
              externalPricePaise: item.basePricePaise,
            },
            create: {
              organizationId: DEMO_ORG_ID,
              branchId,
              platform: pc.platform,
              menuItemId: item.id,
              externalItemId,
              externalItemName: item.name,
              externalPricePaise: item.basePricePaise,
              isStockSynced: true,
              lastSyncedAvailable: item.isAvailable,
            },
          });
        }
      }
    }

    // Seed Phase 6 idempotent historical completed orders/invoices/occupancy baseline (Thrissur)
    const existingHistCount = await prisma.order.count({
      where: {
        branchId: BRANCH_TSR_ID,
        clientIdempotencyKey: { startsWith: 'SEED-HIST-TSR-' },
      },
    });

    if (existingHistCount === 0) {
      const todayIst = getIstBusinessDate(new Date());
      const todayParts = todayIst.split('-').map(Number) as [number, number, number];
      const yesterdayUtc = new Date(Date.UTC(todayParts[0], todayParts[1] - 1, todayParts[2] - 1));
      const yesterdayIst = yesterdayUtc.toISOString().slice(0, 10);

      const tsrItems = await prisma.menuItem.findMany({
        where: { branchId: BRANCH_TSR_ID },
        include: { recipeBomItems: { include: { ingredient: true } } },
      });
      const itemBySku = new Map(tsrItems.map((i) => [i.sku, i]));

      const tsrTables = await prisma.floorTable.findMany({
        where: { branchId: BRANCH_TSR_ID },
      });
      const tableByCode = new Map(tsrTables.map((t) => [t.code, t]));

      const existingOrders = await prisma.order.findMany({
        where: { branchId: BRANCH_TSR_ID },
        select: { orderNumber: true },
      });
      let nextOrderSeq = existingOrders.reduce((max, o) => {
        const m = /(\d+)$/.exec(o.orderNumber);
        return Math.max(max, m ? Number(m[1]) : 0);
      }, 0);

      const fy = getIndianFinancialYearCode(new Date());
      await prisma.invoiceSequence.upsert({
        where: { branchId_financialYear: { branchId: BRANCH_TSR_ID, financialYear: fy } },
        update: {},
        create: {
          organizationId: DEMO_ORG_ID,
          branchId: BRANCH_TSR_ID,
          financialYear: fy,
          lastNumber: 0,
        },
      });

      const histTemplates = [
        {
          key: 'SEED-HIST-TSR-01',
          channel: OrderChannel.DINE_IN,
          tableCode: 'T-01',
          pax: 4,
          customerName: 'Sandeep Nair',
          istDateTime: `${yesterdayIst}T13:15:00+05:30`,
          dwellMinutes: 42,
          payMethod: PaymentMethod.UPI,
          lines: [
            { sku: 'CC-BRS-01', qty: 2 },
            { sku: 'CC-BEV-01', qty: 4 },
            { sku: 'CC-DES-01', qty: 2 },
          ],
        },
        {
          key: 'SEED-HIST-TSR-02',
          channel: OrderChannel.DINE_IN,
          tableCode: 'T-04',
          pax: 5,
          customerName: 'Ananya Menon',
          istDateTime: `${yesterdayIst}T20:10:00+05:30`,
          dwellMinutes: 56,
          payMethod: PaymentMethod.CARD,
          lines: [
            { sku: 'CC-ALF-01', qty: 2 },
            { sku: 'CC-SID-01', qty: 4 },
            { sku: 'CC-BRS-03', qty: 2 },
            { sku: 'CC-BEV-02', qty: 3 },
          ],
        },
        {
          key: 'SEED-HIST-TSR-03',
          channel: OrderChannel.ZOMATO,
          tableCode: null,
          pax: null,
          customerName: 'Vivek Krishnan',
          istDateTime: `${yesterdayIst}T21:05:00+05:30`,
          dwellMinutes: 0,
          payMethod: PaymentMethod.WALLET,
          lines: [
            { sku: 'CC-BRS-02', qty: 2 },
            { sku: 'CC-SID-02', qty: 2 },
          ],
        },
        {
          key: 'SEED-HIST-TSR-04',
          channel: OrderChannel.DINE_IN,
          tableCode: 'FC-01',
          pax: 6,
          customerName: 'Ramesh Varma',
          istDateTime: `${todayIst}T13:30:00+05:30`,
          dwellMinutes: 48,
          payMethod: PaymentMethod.CASH,
          lines: [
            { sku: 'CC-BRS-01', qty: 3 },
            { sku: 'CC-ALF-02', qty: 2 },
            { sku: 'CC-BEV-01', qty: 4 },
          ],
        },
        {
          key: 'SEED-HIST-TSR-05',
          channel: OrderChannel.TAKEAWAY,
          tableCode: null,
          pax: null,
          customerName: 'Fathima Beevi',
          istDateTime: `${todayIst}T17:45:00+05:30`,
          dwellMinutes: 0,
          payMethod: PaymentMethod.UPI,
          lines: [
            { sku: 'CC-BRS-03', qty: 3 },
            { sku: 'CC-SID-02', qty: 2 },
          ],
        },
        {
          key: 'SEED-HIST-TSR-06',
          channel: OrderChannel.SWIGGY,
          tableCode: null,
          pax: null,
          customerName: 'Meera Thomas',
          istDateTime: `${todayIst}T19:45:00+05:30`,
          dwellMinutes: 0,
          payMethod: PaymentMethod.WALLET,
          lines: [
            { sku: 'CC-ALF-01', qty: 2 },
            { sku: 'CC-DES-01', qty: 1 },
          ],
        },
      ];

      for (const tpl of histTemplates) {
        const orderTs = new Date(tpl.istDateTime);
        const vacatedTs = new Date(orderTs.getTime() + Math.max(15, tpl.dwellMinutes) * 60_000);
        const resolvedLines = tpl.lines
          .map((l) => {
            const mi = itemBySku.get(l.sku);
            if (!mi) return null;
            const sub = mi.basePricePaise * l.qty;
            const gst = calculateGstBreakdown({
              taxablePaise: sub,
              gstRateBps: mi.gstRateBps,
              roundToNearestRupee: false,
            });
            return {
              menuItem: mi,
              quantity: l.qty,
              lineSubtotalPaise: sub,
              taxPaise: gst.totalTaxPaise,
            };
          })
          .filter((x): x is NonNullable<typeof x> => Boolean(x));

        if (resolvedLines.length === 0) continue;

        nextOrderSeq += 1;
        const orderNumber = `CC-TSR-${String(nextOrderSeq).padStart(4, '0')}`;
        const subtotalPaise = resolvedLines.reduce((s, l) => s + l.lineSubtotalPaise, 0);
        const invGst = calculateGstBreakdown({
          taxablePaise: subtotalPaise,
          gstRateBps: 500,
          isInterState: false,
          roundToNearestRupee: true,
        });

        const table = tpl.tableCode ? tableByCode.get(tpl.tableCode) : undefined;

        const order = await prisma.order.create({
          data: {
            organizationId: DEMO_ORG_ID,
            branchId: BRANCH_TSR_ID,
            orderNumber,
            channel: tpl.channel,
            status: OrderStatus.COMPLETED,
            tableId: table?.id ?? null,
            pax: tpl.pax,
            customerName: tpl.customerName,
            subtotalPaise,
            taxPaise: invGst.totalTaxPaise,
            totalPaise: invGst.payablePaise,
            createdByUserId: TSR_CASHIER_ID,
            clientIdempotencyKey: tpl.key,
            createdAt: orderTs,
            completedAt: vacatedTs,
          },
        });

        for (const rl of resolvedLines) {
          await prisma.orderItem.create({
            data: {
              organizationId: DEMO_ORG_ID,
              branchId: BRANCH_TSR_ID,
              orderId: order.id,
              menuItemId: rl.menuItem.id,
              itemName: rl.menuItem.name,
              kitchenStation: rl.menuItem.kitchenStation,
              quantity: rl.quantity,
              unitPricePaise: rl.menuItem.basePricePaise,
              lineSubtotalPaise: rl.lineSubtotalPaise,
              gstRateBps: rl.menuItem.gstRateBps,
              taxPaise: rl.taxPaise,
              createdAt: orderTs,
            },
          });

          for (const bom of rl.menuItem.recipeBomItems) {
            const deductQty = bom.quantityBase * rl.quantity;
            const unitDivisor = bom.ingredient.unit === IngredientUnit.PIECE ? 1 : 1000;
            const totalCostPaise = Math.round(
              (deductQty * bom.ingredient.avgCostPerPackPaise) / unitDivisor,
            );
            await prisma.stockLedgerEntry.create({
              data: {
                organizationId: DEMO_ORG_ID,
                branchId: BRANCH_TSR_ID,
                ingredientId: bom.ingredientId,
                movementType: StockMovementType.SALE_DEDUCTION,
                qtyDeltaBase: -deductQty,
                balanceAfter: Math.max(0, bom.ingredient.currentStockBase - deductQty),
                unitCostPaise: bom.ingredient.avgCostPerPackPaise,
                totalCostPaise,
                referenceType: 'Order',
                referenceId: order.id,
                notes: `Historical BOM deduction for ${orderNumber}`,
                createdByUserId: TSR_CASHIER_ID,
                createdAt: orderTs,
              },
            });
          }
        }

        if (table) {
          await prisma.tableOccupancySession.create({
            data: {
              organizationId: DEMO_ORG_ID,
              branchId: BRANCH_TSR_ID,
              tableId: table.id,
              orderId: order.id,
              pax: tpl.pax ?? 2,
              seatedAt: orderTs,
              kotSentAt: new Date(orderTs.getTime() + 4 * 60_000),
              foodServedAt: new Date(orderTs.getTime() + 18 * 60_000),
              billPrintedAt: new Date(vacatedTs.getTime() - 5 * 60_000),
              vacatedAt: vacatedTs,
              dwellMinutes: tpl.dwellMinutes,
              waiterUserId: TSR_CASHIER_ID,
            },
          });
        }

        const seqRow = await prisma.invoiceSequence.update({
          where: { branchId_financialYear: { branchId: BRANCH_TSR_ID, financialYear: fy } },
          data: { lastNumber: { increment: 1 } },
        });
        const invoiceNumber = `INV/TSR/${fy}/${String(seqRow.lastNumber).padStart(5, '0')}`;

        const invoice = await prisma.invoice.create({
          data: {
            organizationId: DEMO_ORG_ID,
            branchId: BRANCH_TSR_ID,
            orderId: order.id,
            invoiceNumber,
            financialYear: fy,
            status: InvoiceStatus.PAID,
            subtotalPaise,
            discountPaise: 0,
            taxablePaise: invGst.taxablePaise,
            cgstPaise: invGst.cgstPaise,
            sgstPaise: invGst.sgstPaise,
            igstPaise: 0,
            totalTaxPaise: invGst.totalTaxPaise,
            roundOffPaise: invGst.roundOffPaise,
            grandTotalPaise: invGst.grandTotalPaise,
            payablePaise: invGst.payablePaise,
            paidPaise: invGst.payablePaise,
            isInterState: false,
            customerName: tpl.customerName,
            gstSummaryJson: [
              {
                gstRateBps: 500,
                taxablePaise: invGst.taxablePaise,
                cgstPaise: invGst.cgstPaise,
                sgstPaise: invGst.sgstPaise,
                igstPaise: 0,
              },
            ],
            lineItemsSnapshotJson: resolvedLines.map((rl) => ({
              menuItemId: rl.menuItem.id,
              itemName: rl.menuItem.name,
              quantity: rl.quantity,
              unitPricePaise: rl.menuItem.basePricePaise,
              lineSubtotalPaise: rl.lineSubtotalPaise,
              gstRateBps: rl.menuItem.gstRateBps,
            })),
            issuedByUserId: TSR_CASHIER_ID,
            issuedAt: vacatedTs,
            createdAt: vacatedTs,
          },
        });

        await prisma.payment.create({
          data: {
            organizationId: DEMO_ORG_ID,
            branchId: BRANCH_TSR_ID,
            invoiceId: invoice.id,
            method: tpl.payMethod,
            amountPaise: invGst.payablePaise,
            referenceCode: `${tpl.payMethod}-${orderNumber}`,
            receivedByUserId: TSR_CASHIER_ID,
            receivedAt: vacatedTs,
            createdAt: vacatedTs,
          },
        });

        if (tpl.channel === OrderChannel.ZOMATO || tpl.channel === OrderChannel.SWIGGY) {
          const platform =
            tpl.channel === OrderChannel.ZOMATO
              ? AggregatorPlatform.ZOMATO
              : AggregatorPlatform.SWIGGY;
          const settlement = computeAggregatorSettlementPaise({
            grossAmountPaise: invGst.payablePaise,
            restaurantDiscountPaise: 0,
            platformDiscountPaise: 5000,
            commissionRateBps: platform === AggregatorPlatform.ZOMATO ? 2200 : 2300,
            commissionGstRateBps: 1800,
            tdsRateBps: 10,
          });
          await prisma.aggregatorOrder.create({
            data: {
              organizationId: DEMO_ORG_ID,
              branchId: BRANCH_TSR_ID,
              platform,
              externalOrderId: tpl.key,
              displayCode: `#${platform === AggregatorPlatform.ZOMATO ? 'ZOM' : 'SWG'}${tpl.key.slice(-3)}`,
              status: AggregatorOrderStatus.DELIVERED,
              orderId: order.id,
              invoiceId: invoice.id,
              customerName: tpl.customerName,
              grossAmountPaise: invGst.payablePaise,
              restaurantDiscountPaise: 0,
              platformDiscountPaise: 5000,
              commissionPaise: settlement.commissionPaise,
              commissionGstPaise: settlement.commissionGstPaise,
              tdsPaise: settlement.tdsPaise,
              netPayoutPaise: settlement.netPayoutPaise,
              acceptSlaDeadlineAt: orderTs,
              acceptedAt: orderTs,
              readyAt: vacatedTs,
              pickedUpAt: vacatedTs,
              deliveredAt: vacatedTs,
              itemsJson: resolvedLines.map((rl) => ({
                externalItemId: `${platform === AggregatorPlatform.ZOMATO ? 'ZOM' : 'SWG'}-${rl.menuItem.sku.replace(/^CC-/, '')}`,
                name: rl.menuItem.name,
                quantity: rl.quantity,
                unitPricePaise: rl.menuItem.basePricePaise,
                menuItemId: rl.menuItem.id,
                variantId: null,
                menuItemName: rl.menuItem.name,
                mapped: true,
                notes: null,
              })),
              rawPayloadJson: { seededHistorical: true, key: tpl.key },
              createdAt: orderTs,
            },
          });
        }
      }
    }

    console.log(
      'Seeded Chick City organization, 3 branches, 7 staff users, 2 POS terminals, Phase 1-6 catalog/inventory/equipment/payroll/aggregator/analytics baseline, and genesis audit chain.',
    );
  } finally {
    await prisma.$disconnect();
  }
}

function branchCodeSuffix(branchId: string): string {
  if (branchId === BRANCH_TSR_ID) return 'TSR';
  if (branchId === BRANCH_COK_ID) return 'COK';
  return 'CLT';
}

main().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
