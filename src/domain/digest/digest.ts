import { createHash } from 'node:crypto';
import type { Make, VehicleType } from '../model/vehicle';

const FIELD_SEP = '';
const RECORD_SEP = '\n';

function sha256(canonical: string): string {
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

export function canonicalizeMakes(makes: readonly Make[]): string {
  return [...makes]
    .sort((a, b) => a.makeId - b.makeId)
    .map((make) => `${make.makeId}${FIELD_SEP}${make.makeName}`)
    .join(RECORD_SEP);
}

export function canonicalizeVehicleTypes(types: readonly VehicleType[]): string {
  return [...types]
    .sort((a, b) => a.typeId - b.typeId)
    .map((type) => `${type.typeId}${FIELD_SEP}${type.typeName}`)
    .join(RECORD_SEP);
}

export function rosterDigest(makes: readonly Make[]): string {
  return sha256(canonicalizeMakes(makes));
}

export function vehicleTypesDigest(types: readonly VehicleType[]): string {
  return sha256(canonicalizeVehicleTypes(types));
}
