import { z } from 'zod';
import { SchemaValidationError } from '../errors/domain-error';
import type { Make } from '../model/vehicle';
import {
  coerceId,
  coerceName,
  envelopeSchema,
  parseDeclaredCount,
  scalarSchema,
  toArray,
  type SkippedEntry,
} from './shared';

const makeEntrySchema = z.object({
  Make_ID: scalarSchema,
  Make_Name: scalarSchema,
});

export interface ParsedMakes {
  readonly makes: Make[];
  readonly skipped: SkippedEntry[];

  readonly declaredCount: number | null;
}

export function parseMakes(raw: unknown): ParsedMakes {
  const envelope = envelopeSchema.safeParse(raw);
  if (!envelope.success) {
    throw new SchemaValidationError(
      'Unexpected getallmakes envelope: missing or malformed <Response>',
    );
  }

  const results = envelope.data.Response.Results;
  const container = typeof results === 'object' && results !== null ? results : {};
  const entries = toArray((container as Record<string, unknown>)['AllVehicleMakes']);

  const makes: Make[] = [];
  const skipped: SkippedEntry[] = [];
  const seen = new Set<number>();

  entries.forEach((entry, index) => {
    const parsed = makeEntrySchema.safeParse(entry);
    if (!parsed.success) {
      skipped.push({ index, reason: 'missing Make_ID or Make_Name' });
      return;
    }

    const makeId = coerceId(parsed.data.Make_ID);
    const makeName = coerceName(parsed.data.Make_Name);

    if (makeId === null) {
      skipped.push({ index, reason: `invalid Make_ID: ${String(parsed.data.Make_ID)}` });
      return;
    }
    if (makeName === null) {
      skipped.push({ index, reason: `empty Make_Name for Make_ID ${makeId}` });
      return;
    }
    if (seen.has(makeId)) {
      skipped.push({ index, reason: `duplicate Make_ID: ${makeId}` });
      return;
    }

    seen.add(makeId);
    makes.push({ makeId, makeName });
  });

  return {
    makes,
    skipped,
    declaredCount: parseDeclaredCount(envelope.data.Response.Count),
  };
}
