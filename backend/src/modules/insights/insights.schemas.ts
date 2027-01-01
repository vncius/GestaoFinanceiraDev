import { z } from 'zod';

export const MAX_INSIGHT_MONTHS = 12;

// Meses fechados a comparar, além do mês em andamento.
export const categoriesInsightQuerySchema = z.object({
  months: z.coerce.number().int().min(1).max(MAX_INSIGHT_MONTHS).default(6),
});

// Próximos meses do total comprometido, a partir do mês seguinte ao atual.
export const recurringInsightQuerySchema = z.object({
  months: z.coerce.number().int().min(1).max(MAX_INSIGHT_MONTHS).default(6),
});

export type RecurringInsightQuery = z.infer<typeof recurringInsightQuerySchema>;
export type CategoriesInsightQuery = z.infer<typeof categoriesInsightQuerySchema>;
