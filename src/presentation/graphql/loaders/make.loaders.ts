import DataLoader from 'dataloader';
import type { AppConfig } from '../../../config/configuration';
import { classifyFreshness } from '../../../domain/freshness/freshness';
import type { VehicleType } from '../../../domain/model/vehicle';
import type {
  MakeRepositoryPort,
  MakeTypesState,
} from '../../../domain/ports/make-repository.port';
import type {
  ResolutionOutcome,
  TypesFreshnessService,
} from '../../../application/sync/types-freshness.service';

export interface GraphQLLoaders {
  readonly vehicleTypes: DataLoader<number, VehicleType[]>;
  readonly makeState: DataLoader<number, MakeTypesState | null>;

  readonly outcomes: Map<number, ResolutionOutcome>;
}

export interface LoaderDeps {
  readonly config: AppConfig;
  readonly repository: MakeRepositoryPort;
  readonly freshness: TypesFreshnessService;
}

export function createLoaders({ config, repository, freshness }: LoaderDeps): GraphQLLoaders {
  const outcomes = new Map<number, ResolutionOutcome>();

  let remainingBudget = config.sync.onDemandMaxPerRequest;

  const vehicleTypes = new DataLoader<number, VehicleType[]>(
    async (makeIds) => {
      const ids = [...makeIds];

      if (config.sync.lazyTypes && remainingBudget >= 0) {
        const result = await freshness.ensureFresh(ids, {
          priority: 'high',
          budget: remainingBudget,
          timeoutMs: config.sync.onDemandTimeoutMs,
        });

        result.outcomes.forEach((outcome, makeId) => outcomes.set(makeId, outcome));
        remainingBudget = Math.max(0, remainingBudget - result.fetched);
      }

      const byMake = await repository.findTypesByMakeIds(ids);
      return ids.map((id) => byMake.get(id) ?? []);
    },
    { cache: true, maxBatchSize: 500 },
  );

  const makeState = new DataLoader<number, MakeTypesState | null>(async (makeIds) => {
    const ids = [...makeIds];
    const states = await repository.getTypesState(ids);
    const byMake = new Map(states.map((state) => [state.makeId, state]));
    return ids.map((id) => byMake.get(id) ?? null);
  });

  return { vehicleTypes, makeState, outcomes };
}

export function isStaleOutcome(
  outcome: ResolutionOutcome | undefined,
  state: MakeTypesState | null,
  now: Date,
  ttlMs: number,
): boolean {
  switch (outcome) {
    case 'fresh':
    case 'cold':
    case 'refreshed':
      return false;
    case 'stale_swr':
    case 'budget_exceeded':
    case 'failed':
      return true;
    default:
      return classifyFreshness(state?.typesSyncedAt ?? null, now, ttlMs) !== 'fresh';
  }
}
