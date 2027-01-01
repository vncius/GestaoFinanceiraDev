import { z } from 'zod';

export const createAccountSchema = z.object({
  name: z.string().min(1, 'validation.name.required'),
  accountTypeId: z.string().uuid().nullable().optional(),
  initialBalance: z.number().int().min(0, 'validation.initialBalance.min').default(0),
  initialBalanceDate: z.string().optional(),
  autoReserveEnabled: z.boolean().default(false),
  autoReservePercentage: z.number().min(0).max(100).default(0),
  autoReserveTargetAccountId: z.string().uuid().nullable().optional(),
  invoiceTaxEnabled: z.boolean().optional(),
  invoiceTaxDefaultRateBps: z.number().int().min(0).max(10000).nullable().optional(),
  invoiceTaxDueDay: z.number().int().min(1).max(28).optional(),
  isReserve: z.boolean().optional(),
  heldInAccountId: z.string().uuid().nullable().optional(),
});

export const updateAccountSchema = z.object({
  name: z.string().min(1).optional(),
  accountTypeId: z.string().uuid().nullable().optional(),
  initialBalance: z.number().int().min(0).optional(),
  initialBalanceDate: z.string().optional(),
  autoReserveEnabled: z.boolean().optional(),
  autoReservePercentage: z.number().min(0).max(100).optional(),
  autoReserveTargetAccountId: z.string().uuid().nullable().optional(),
  invoiceTaxEnabled: z.boolean().optional(),
  invoiceTaxDefaultRateBps: z.number().int().min(0).max(10000).nullable().optional(),
  invoiceTaxDueDay: z.number().int().min(1).max(28).optional(),
  isReserve: z.boolean().optional(),
  heldInAccountId: z.string().uuid().nullable().optional(),
});

export const resetAccountSchema = z.object({
  confirm: z.literal(true, {
    errorMap: () => ({ message: 'validation.confirm.required' }),
  }),
});

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const balanceUpdateSchema = z.object({
  balance: z.number().int().min(0).safe(),
  date: day,
  reason: z.string().max(500).nullable().optional(),
});

export const balanceUpdatePreviewQuerySchema = z.object({
  date: day,
  updateId: z.string().uuid().optional(),
});

export type BalanceUpdateInput = z.infer<typeof balanceUpdateSchema>;
export type CreateAccountInput = z.infer<typeof createAccountSchema>;
export type UpdateAccountInput = z.infer<typeof updateAccountSchema>;
