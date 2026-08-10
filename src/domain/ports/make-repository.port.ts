import type { Make, MakeWithTypes, VehicleType } from '../model/vehicle';
import type { RosterDiff } from '../diff/roster-diff';

export interface MakeTypesState {
  readonly makeId: number;
  readonly typesDigest: string | null;
  readonly typesSyncedAt: Date | null;
}

export interface RosterApplyResult {
  readonly added: number;
  readonly renamed: number;
  readonly removed: number;
  readonly unchanged: number;
}

export interface TypesWriteResult {
  readonly changed: boolean;
}

export interface MakePage {
  readonly makes: MakeWithTypes[];
  readonly hasNextPage: boolean;
}

export interface MakeFilter {
  readonly nameContains?: string;
  readonly vehicleTypeIds?: readonly number[];
}

export interface MakeRepositoryPort {
  listRoster(): Promise<Make[]>;

  applyRosterDiff(diff: RosterDiff, now: Date): Promise<RosterApplyResult>;

  getTypesState(makeIds: readonly number[]): Promise<MakeTypesState[]>;

  writeVehicleTypes(
    makeId: number,
    types: readonly VehicleType[],
    digest: string,
    now: Date,
  ): Promise<TypesWriteResult>;

  touchTypesSyncedAt(makeIds: readonly number[], now: Date): Promise<void>;

  findStaleMakeIds(cutoff: Date, limit?: number): Promise<number[]>;

  findTypesByMakeIds(makeIds: readonly number[]): Promise<Map<number, VehicleType[]>>;

  findMakeById(makeId: number): Promise<MakeWithTypes | null>;

  listMakes(filter: MakeFilter, first: number, afterMakeId: number | null): Promise<MakePage>;

  countMakes(filter: MakeFilter): Promise<number>;

  listVehicleTypes(): Promise<VehicleType[]>;

  dataCompleteness(cutoff: Date): Promise<{ total: number; fresh: number }>;
}

export const MAKE_REPOSITORY = Symbol('MAKE_REPOSITORY');
