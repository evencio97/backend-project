import { z } from 'zod';

export interface SkippedEntry {
  readonly index: number;
  readonly reason: string;
}

export function toArray(value: unknown): unknown[] {
  if (value === undefined || value === null || value === '') {
    return [];
  }
  return Array.isArray(value) ? value : [value];
}

export const scalarSchema = z.union([z.string(), z.number()]);

export const envelopeSchema = z.object({
  Response: z.object({
    Count: scalarSchema.optional(),
    Message: z.string().optional(),
    Results: z.unknown().optional(),
  }),
});

export function coerceId(value: string | number): number | null {
  const text = String(value).trim();

  if (!/^\d+$/.test(text)) {
    return null;
  }
  const parsed = Number(text);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

export function coerceName(value: string | number): string | null {
  const text = String(value).trim();
  return text === '' ? null : text;
}

export function parseDeclaredCount(value: string | number | undefined): number | null {
  if (value === undefined) {
    return null;
  }
  const parsed = Number(String(value).trim());
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}
