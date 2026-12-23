import { z } from 'zod';
import { API_TOKEN_SCOPES } from './api-tokens.types';

// Decisão 5 do plano: sem token eterno.
export const API_TOKEN_VALIDITY_DAYS = [30, 90, 180] as const;
export const DEFAULT_API_TOKEN_VALIDITY_DAYS = 90;

export const createApiTokenSchema = z.object({
  name: z.string().trim().min(1, 'validation.name.required').max(60, 'validation.apiToken.nameMax'),
  expiresInDays: z
    .number()
    .refine((days) => (API_TOKEN_VALIDITY_DAYS as readonly number[]).includes(days), 'validation.apiToken.expiresInDays')
    .default(DEFAULT_API_TOKEN_VALIDITY_DAYS),
  scopes: z
    .array(z.enum(API_TOKEN_SCOPES))
    .min(1, 'validation.apiToken.scopes')
    .transform((scopes) => [...new Set(scopes)])
    .default(['read']),
});

export type CreateApiTokenInput = z.infer<typeof createApiTokenSchema>;
