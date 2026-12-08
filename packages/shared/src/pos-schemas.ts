import { z } from 'zod';

export const KITCHEN_STATIONS = [
  'GRILL',
  'TANDOOR',
  'CHINESE',
  'BEVERAGES',
  'DESSERT',
  'PACKING',
] as const;

export type KitchenStation = (typeof KITCHEN_STATIONS)[number];

export const TABLE_STATUSES = [
  'VACANT',
  'RESERVED',
  'OCCUPIED',
  'KOT_SENT',
  'FOOD_SERVED',
  'BILL_PRINTED',
  'CLEANING',
] as const;

export type TableStatus = (typeof TABLE_STATUSES)[number];

export const ORDER_CHANNELS = [
  'DINE_IN',
  'TAKEAWAY',
  'PHONE_ORDER',
  'HOME_DELIVERY',
  'ZOMATO',
  'SWIGGY',
] as const;

export type OrderChannel = (typeof ORDER_CHANNELS)[number];

export const ORDER_STATUSES = [
  'OPEN',
  'IN_KITCHEN',
  'READY',
  'SERVED',
  'COMPLETED',
  'CANCELLED',
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const KOT_STATUSES = [
  'NEW',
  'PREPARING',
  'READY',
  'SERVED',
  'VOIDED',
] as const;

export type KotStatus = (typeof KOT_STATUSES)[number];

export const PRINT_JOB_STATUSES = ['QUEUED', 'SENT', 'FAILED'] as const;
export type PrintJobStatus = (typeof PRINT_JOB_STATUSES)[number];

export const kitchenStationSchema = z.enum(KITCHEN_STATIONS);
export const tableStatusSchema = z.enum(TABLE_STATUSES);
export const orderChannelSchema = z.enum(ORDER_CHANNELS);
export const orderStatusSchema = z.enum(ORDER_STATUSES);

// Menu Schemas
export const createMenuCategorySchema = z.object({
  name: z.string().trim().min(2).max(60),
  sortOrder: z.number().int().min(0).max(999).default(0),
});

export const menuVariantInputSchema = z.object({
  name: z.string().trim().min(1).max(40),
  pricePaise: z.number().int().min(100).max(5_000_000),
});

export const createMenuItemSchema = z.object({
  categoryId: z.string().uuid(),
  sku: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{2,24}$/),
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().max(240).optional(),
  basePricePaise: z.number().int().min(100).max(5_000_000),
  gstRateBps: z.number().int().min(0).max(2800).default(500),
  hsnCode: z.string().trim().max(12).optional(),
  kitchenStation: kitchenStationSchema,
  isVeg: z.boolean().default(false),
  prepTimeMinutes: z.number().int().min(1).max(120).default(15),
  variants: z.array(menuVariantInputSchema).optional(),
  modifierGroupIds: z.array(z.string().uuid()).optional(),
});

export const updateMenuItemSchema = createMenuItemSchema.partial().extend({
  isAvailable: z.boolean().optional(),
});

export const toggleItemAvailabilitySchema = z.object({
  isAvailable: z.boolean(),
});

// Floor & Table Schemas
export const createFloorSectionSchema = z.object({
  name: z.string().trim().min(2).max(60),
  sortOrder: z.number().int().min(0).max(999).default(0),
});

export const createFloorTableSchema = z.object({
  sectionId: z.string().uuid(),
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{2,12}$/),
  capacity: z.number().int().min(1).max(24),
  posX: z.number().int().min(0).max(2000).default(0),
  posY: z.number().int().min(0).max(2000).default(0),
});

export const updateFloorTableSchema = z.object({
  capacity: z.number().int().min(1).max(24).optional(),
  posX: z.number().int().min(0).max(2000).optional(),
  posY: z.number().int().min(0).max(2000).optional(),
  isActive: z.boolean().optional(),
});

export const seatTableSchema = z.object({
  pax: z.number().int().min(1).max(30),
  notes: z.string().trim().max(200).optional(),
});

export const updateTableStatusSchema = z.object({
  status: tableStatusSchema,
});

export const transferTableSchema = z.object({
  fromTableId: z.string().uuid(),
  toTableId: z.string().uuid(),
});

export const mergeTableSchema = z.object({
  primaryTableId: z.string().uuid(),
  secondaryTableId: z.string().uuid(),
});

// Order & KOT Schemas
export const orderItemInputSchema = z.object({
  menuItemId: z.string().uuid(),
  variantId: z.string().uuid().optional(),
  modifierOptionIds: z.array(z.string().uuid()).max(15).default([]),
  quantity: z.number().int().min(1).max(99),
  notes: z.string().trim().max(160).optional(),
});

export const createOrderSchema = z
  .object({
    channel: orderChannelSchema,
    tableId: z.string().uuid().optional(),
    pax: z.number().int().min(1).max(30).optional(),
    customerName: z.string().trim().min(1).max(80).optional(),
    customerPhone: z.string().trim().min(10).max(16).optional(),
    deliveryAddress: z.string().trim().min(5).max(300).optional(),
    notes: z.string().trim().max(240).optional(),
    items: z.array(orderItemInputSchema).min(1, 'Order must contain at least one item.').max(100),
  })
  .superRefine((data, ctx) => {
    if (data.channel === 'DINE_IN' && !data.tableId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['tableId'],
        message: 'Dine-in orders require a selected table.',
      });
    }
    if (data.channel === 'HOME_DELIVERY' && !data.deliveryAddress) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['deliveryAddress'],
        message: 'Home delivery orders require a delivery address.',
      });
    }
  });

export const addOrderItemsSchema = z.object({
  items: z.array(orderItemInputSchema).min(1, 'Select at least one add-on item.').max(100),
});

export const updateOrderStatusSchema = z.object({
  status: orderStatusSchema,
});

export const updateKotStatusSchema = z.object({
  status: z.enum(['PREPARING', 'READY', 'SERVED']),
});

export const voidKotSchema = z.object({
  reason: z.string().trim().min(3, 'Provide a void reason (at least 3 characters).').max(200),
  managerPin: z.string().trim().regex(/^\d{6}$/, 'Manager PIN must be 6 digits.').optional(),
});

// Printer Config Schemas
export const createPrinterConfigSchema = z.object({
  name: z.string().trim().min(2).max(80),
  station: kitchenStationSchema.optional(),
  isCashier: z.boolean().default(false),
  host: z.string().trim().min(2).max(120).default('127.0.0.1'),
  port: z.number().int().min(1).max(65535).default(9100),
  paperWidthMm: z.number().int().refine((v) => v === 58 || v === 80, 'Paper width must be 58 or 80mm.').default(80),
});

export type CreateMenuCategoryInput = z.infer<typeof createMenuCategorySchema>;
export type CreateMenuItemInput = z.infer<typeof createMenuItemSchema>;
export type UpdateMenuItemInput = z.infer<typeof updateMenuItemSchema>;
export type ToggleItemAvailabilityInput = z.infer<typeof toggleItemAvailabilitySchema>;
export type CreateFloorSectionInput = z.infer<typeof createFloorSectionSchema>;
export type CreateFloorTableInput = z.infer<typeof createFloorTableSchema>;
export type UpdateFloorTableInput = z.infer<typeof updateFloorTableSchema>;
export type SeatTableInput = z.infer<typeof seatTableSchema>;
export type UpdateTableStatusInput = z.infer<typeof updateTableStatusSchema>;
export type TransferTableInput = z.infer<typeof transferTableSchema>;
export type MergeTableInput = z.infer<typeof mergeTableSchema>;
export type OrderItemInput = z.infer<typeof orderItemInputSchema>;
export type CreateOrderInput = z.infer<typeof createOrderSchema>;
export type AddOrderItemsInput = z.infer<typeof addOrderItemsSchema>;
export type UpdateOrderStatusInput = z.infer<typeof updateOrderStatusSchema>;
export type UpdateKotStatusInput = z.infer<typeof updateKotStatusSchema>;
export type VoidKotInput = z.infer<typeof voidKotSchema>;
export type CreatePrinterConfigInput = z.infer<typeof createPrinterConfigSchema>;
