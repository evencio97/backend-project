import type { Make, VehicleType } from '../model/vehicle';
import type { SkippedEntry } from '../transform/shared';

export interface RosterFetchResult {
  readonly makes: Make[];
  readonly skipped: SkippedEntry[];

  readonly declaredCount: number | null;
}

export interface VehicleTypesFetchResult {
  readonly makeId: number;
  readonly vehicleTypes: VehicleType[];
  readonly skipped: SkippedEntry[];
  readonly declaredCount: number | null;
}

export interface FetchOptions {
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}

export interface MakesSourcePort {
  fetchAllMakes(options?: FetchOptions): Promise<RosterFetchResult>;

  fetchVehicleTypes(makeId: number, options?: FetchOptions): Promise<VehicleTypesFetchResult>;
}

export const MAKES_SOURCE = Symbol('MAKES_SOURCE');
