import { z } from 'zod';
import { SchemaValidationError } from '../errors/domain-error';
import type { VehicleType } from '../model/vehicle';
import {
  coerceId,
  coerceName,
  envelopeSchema,
  parseDeclaredCount,
  scalarSchema,
  toArray,
  type SkippedEntry,
} from './shared';

const vehicleTypeEntrySchema = z.object({
  VehicleTypeId: scalarSchema,
  VehicleTypeName: scalarSchema,
});

export interface ParsedVehicleTypes {
  readonly vehicleTypes: VehicleType[];
  readonly skipped: SkippedEntry[];
  readonly declaredCount: number | null;
}

export function parseVehicleTypes(raw: unknown): ParsedVehicleTypes {
  const envelope = envelopeSchema.safeParse(raw);
  if (!envelope.success) {
    throw new SchemaValidationError(
      'Unexpected GetVehicleTypesForMakeId envelope: missing or malformed <Response>',
    );
  }

  const results = envelope.data.Response.Results;
  const container = typeof results === 'object' && results !== null ? results : {};
  const entries = toArray((container as Record<string, unknown>)['VehicleTypesForMakeIds']);

  const vehicleTypes: VehicleType[] = [];
  const skipped: SkippedEntry[] = [];
  const seen = new Set<number>();

  entries.forEach((entry, index) => {
    const parsed = vehicleTypeEntrySchema.safeParse(entry);
    if (!parsed.success) {
      skipped.push({ index, reason: 'missing VehicleTypeId or VehicleTypeName' });
      return;
    }

    const typeId = coerceId(parsed.data.VehicleTypeId);
    const typeName = coerceName(parsed.data.VehicleTypeName);

    if (typeId === null) {
      skipped.push({
        index,
        reason: `invalid VehicleTypeId: ${String(parsed.data.VehicleTypeId)}`,
      });
      return;
    }
    if (typeName === null) {
      skipped.push({ index, reason: `empty VehicleTypeName for VehicleTypeId ${typeId}` });
      return;
    }
    if (seen.has(typeId)) {
      skipped.push({ index, reason: `duplicate VehicleTypeId: ${typeId}` });
      return;
    }

    seen.add(typeId);
    vehicleTypes.push({ typeId, typeName });
  });

  return {
    vehicleTypes,
    skipped,
    declaredCount: parseDeclaredCount(envelope.data.Response.Count),
  };
}
