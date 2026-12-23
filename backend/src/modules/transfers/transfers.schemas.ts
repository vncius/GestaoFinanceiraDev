import { z } from 'zod';
import { RecurrenceType } from '../financial-transactions/financial-transactions.types';

const transferSchema = z.object({
  sourceAccountId: z.string().uuid('validation.sourceAccountId.invalid'),
  targetAccountId: z.string().uuid('validation.targetAccountId.invalid'),
  amount: z.number().int().positive('validation.amount.positive'),
  date: z.string({ required_error: 'validation.date.required' }),
  description: z.string().min(1, 'validation.description.required'),
  notes: z.string().nullable().optional(),
});

// FIXED = repete todo mês. Só existe na criação: uma transferência avulsa não
// vira série, nem o contrário.
export const createTransferSchema = transferSchema.extend({
  recurrence: z.nativeEnum(RecurrenceType).optional(),
});

export const updateTransferSchema = transferSchema.partial();

// Escopo de editar e excluir uma transferência fixa; ignorado nas avulsas.
export const transferScopeQuerySchema = z.object({
  scope: z.enum(['CURRENT', 'CURRENT_AND_FUTURE']).optional(),
});

// Efetivação de uma transferência programada (joinha) — mesma forma do
// payActionSchema do fluxo de caixa, sem o valor (o par sempre move o
// mesmo montante nas duas pernas).
export const settleTransferSchema = z
  .object({
    actualDate: z.string().optional(),
  })
  .optional();

export type CreateTransferInput = z.infer<typeof createTransferSchema>;
export type UpdateTransferInput = z.infer<typeof updateTransferSchema>;
export type SettleTransferInput = z.infer<typeof settleTransferSchema>;
