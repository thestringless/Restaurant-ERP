import { z } from 'zod';
import { ROLES } from './rbac.js';

export const roleSchema = z.enum(ROLES);

export const loginSchema = z.object({
  email: z.string().trim().email('Enter a valid work email address.').toLowerCase(),
  password: z.string().min(8, 'Password must be at least 8 characters.').max(128),
  branchId: z.string().uuid().optional(),
});

export const mfaVerifyChallengeSchema = z.object({
  mfaChallengeToken: z.string().min(10),
  code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit authenticator code.'),
});

export const mfaEnableSchema = z.object({
  code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit authenticator code.'),
});

export const pinLoginSchema = z.object({
  branchId: z.string().uuid(),
  pin: z.string().trim().regex(/^\d{6}$/, 'PIN must be exactly 6 digits.'),
});

export const registerTerminalSchema = z.object({
  branchId: z.string().uuid(),
  name: z.string().trim().min(2).max(80),
  deviceCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9_-]{4,32}$/, 'Device code must be 4-32 alphanumeric/dash characters.'),
});

export const createBranchSchema = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{2,8}$/, 'Branch code must be 2-8 uppercase alphanumeric characters.'),
  name: z.string().trim().min(2).max(100),
  city: z.string().trim().min(2).max(80),
  state: z.string().trim().min(2).max(80).default('Kerala'),
  stateCode: z
    .string()
    .trim()
    .regex(/^\d{2}$/, 'GST state code must be 2 digits.')
    .default('32'),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, 'Enter a valid 15-char GSTIN.')
    .optional(),
  fssaiLicense: z
    .string()
    .trim()
    .regex(/^\d{14}$/, 'FSSAI license must be 14 digits.')
    .optional(),
  phone: z.string().trim().min(10).max(16).optional(),
  address: z.string().trim().min(5).max(300).optional(),
});

export const updateBranchSchema = createBranchSchema.partial().extend({
  isActive: z.boolean().optional(),
});

export const createStaffSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
  fullName: z.string().trim().min(2).max(100),
  phone: z.string().trim().min(10).max(16),
  password: z.string().min(10, 'Staff password must be at least 10 characters.').max(128),
  pin: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'PIN must be exactly 6 digits.')
    .optional(),
  assignments: z
    .array(
      z.object({
        branchId: z.string().uuid(),
        role: roleSchema,
        isDefault: z.boolean().optional(),
      }),
    )
    .min(1, 'Assign at least one branch role.'),
});

export const updateStaffStatusSchema = z.object({
  isActive: z.boolean(),
});

export const abacCheckSchema = z.object({
  policy: z.enum(['POS_DISCOUNT', 'INVOICE_VOID_OR_REFUND', 'PO_APPROVAL', 'CASH_CLOSING_VARIANCE']),
  discountBps: z.number().int().min(0).max(10000).optional(),
  totalPaise: z.number().int().min(0).optional(),
  absVariancePaise: z.number().int().min(0).optional(),
  reasonCode: z.string().trim().optional(),
  managerPin: z.string().trim().regex(/^\d{6}$/).optional(),
  branchId: z.string().uuid().optional(),
});

export type LoginInput = z.infer<typeof loginSchema>;
export type MfaVerifyChallengeInput = z.infer<typeof mfaVerifyChallengeSchema>;
export type MfaEnableInput = z.infer<typeof mfaEnableSchema>;
export type PinLoginInput = z.infer<typeof pinLoginSchema>;
export type RegisterTerminalInput = z.infer<typeof registerTerminalSchema>;
export type CreateBranchInput = z.infer<typeof createBranchSchema>;
export type UpdateBranchInput = z.infer<typeof updateBranchSchema>;
export type CreateStaffInput = z.infer<typeof createStaffSchema>;
export type UpdateStaffStatusInput = z.infer<typeof updateStaffStatusSchema>;
export type AbacCheckInput = z.infer<typeof abacCheckSchema>;
