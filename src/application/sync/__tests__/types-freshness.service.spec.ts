import type { PinoLogger } from 'nestjs-pino';
import { buildConfig } from '../../../config/configuration';
import { validateEnv } from '../../../config/env.schema';
import { vehicleTypesDigest } from '../../../domain/digest/digest';
import type { VehicleType } from '../../../domain/model/vehicle';
import type {
  MakeRepositoryPort,
  MakeTypesState,
} from '../../../domain/ports/make-repository.port';
import type { MakesSourcePort } from '../../../domain/ports/makes-source.port';
import { MetricsService } from '../../../infrastructure/observability/metrics.service';
import { ConcurrencyGovernor } from '../concurrency-governor.service';
import { PriorityPool } from '../priority-pool';
import { TypesFreshnessService } from '../types-freshness.service';

const TTL_MS = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-08-09T12:00:00.000Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms);

const TYPES: VehicleType[] = [{ typeId: 2, typeName: 'Passenger Car' }];
const DIGEST = vehicleTypesDigest(TYPES);

const logger = {
  setContext: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  debug: () => undefined,
  error: () => undefined,
} as unknown as PinoLogger;

const config = buildConfig(
  validateEnv({ DATABASE_URL: 'postgresql://u:p@localhost:5432/db', TYPES_TTL_HOURS: '24' }),
);

function buildGovernor(pool: PriorityPool, metrics: MetricsService, tuning = {}) {
  return new ConcurrencyGovernor(config, pool, metrics, logger, tuning);
}

function buildHarness(states: MakeTypesState[]) {
  const stateById = new Map(states.map((state) => [state.makeId, { ...state }]));
  const fetches: number[] = [];
  const writes: number[] = [];
  let failFor = new Set<number>();
  let resolveGate: (() => void) | null = null;

  const repositoryStub: Pick<MakeRepositoryPort, 'getTypesState' | 'writeVehicleTypes'> = {
    getTypesState: (ids: readonly number[]) =>
      Promise.resolve(
        ids
          .map((id) => stateById.get(id))
          .filter((state): state is MakeTypesState => state !== undefined),
      ),
    writeVehicleTypes: (makeId: number, _types: readonly VehicleType[], digest: string) => {
      writes.push(makeId);
      const changed = stateById.get(makeId)?.typesDigest !== digest;
      stateById.set(makeId, { makeId, typesDigest: digest, typesSyncedAt: NOW });
      return Promise.resolve({ changed });
    },
  };
  const repository = repositoryStub as MakeRepositoryPort;

  const source: MakesSourcePort = {
    fetchAllMakes: () => Promise.reject(new Error('not used')),
    fetchVehicleTypes: async (makeId) => {
      fetches.push(makeId);
      if (resolveGate !== null) {
        await new Promise<void>((resolve) => {
          const previous = resolveGate;
          resolveGate = () => {
            previous?.();
            resolve();
          };
        });
      }
      if (failFor.has(makeId)) {
        throw new Error(`upstream failed for ${makeId}`);
      }
      return { makeId, vehicleTypes: TYPES, skipped: [], declaredCount: 1 };
    },
  };

  const pool = new PriorityPool(4);
  const metrics = new MetricsService(config);
  const service = new TypesFreshnessService(
    config,
    repository,
    source,
    pool,
    logger,
    metrics,
    buildGovernor(pool, metrics),
  );

  return {
    service,
    fetches,
    writes,
    stateById,
    failFor: (ids: number[]) => (failFor = new Set(ids)),
  };
}

describe('TypesFreshnessService.ensureFresh', () => {
  it('costs nothing for fresh makes', async () => {
    const h = buildHarness([{ makeId: 1, typesDigest: DIGEST, typesSyncedAt: ago(1000) }]);

    const result = await h.service.ensureFresh([1], { now: NOW, priority: 'high' });

    expect(result.outcomes.get(1)).toBe('fresh');
    expect(h.fetches).toEqual([]);
  });

  it('blocks and fetches a cold make', async () => {
    const h = buildHarness([{ makeId: 1, typesDigest: null, typesSyncedAt: null }]);

    const result = await h.service.ensureFresh([1], { now: NOW, priority: 'high' });

    expect(result.outcomes.get(1)).toBe('cold');
    expect(h.fetches).toEqual([1]);
    expect(result.changed).toBe(1);
  });

  it('serves stale data immediately and refreshes behind the response', async () => {
    const h = buildHarness([{ makeId: 1, typesDigest: DIGEST, typesSyncedAt: ago(TTL_MS + 1) }]);

    const result = await h.service.ensureFresh([1], { now: NOW, priority: 'high' });

    expect(result.outcomes.get(1)).toBe('stale_swr');
    expect(result.fetched).toBe(0);

    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(h.fetches).toEqual([1]);
  });

  it('awaits stale refreshes for the sweep so its counts are truthful', async () => {
    const h = buildHarness([{ makeId: 1, typesDigest: DIGEST, typesSyncedAt: ago(TTL_MS + 1) }]);

    const result = await h.service.ensureFresh([1], { now: NOW, priority: 'low' });

    expect(result.outcomes.get(1)).toBe('refreshed');
    expect(result.fetched).toBe(1);
    expect(h.fetches).toEqual([1]);
  });

  it('reports unchanged when the digest matches', async () => {
    const h = buildHarness([{ makeId: 1, typesDigest: DIGEST, typesSyncedAt: ago(TTL_MS + 1) }]);

    const result = await h.service.ensureFresh([1], { now: NOW, priority: 'low' });

    expect(result.unchanged).toBe(1);
    expect(result.changed).toBe(0);
  });

  it('collapses concurrent resolution of the same cold make into one fetch', async () => {
    const h = buildHarness([{ makeId: 1, typesDigest: null, typesSyncedAt: null }]);

    await Promise.all(
      Array.from({ length: 25 }, () => h.service.ensureFresh([1], { now: NOW, priority: 'high' })),
    );

    expect(h.fetches).toEqual([1]);
    expect(h.service.coalescedCount).toBeGreaterThan(0);
  });

  it('caps cold fetches at the per-request budget', async () => {
    const states = [1, 2, 3, 4, 5].map((makeId) => ({
      makeId,
      typesDigest: null,
      typesSyncedAt: null,
    }));
    const h = buildHarness(states);

    const result = await h.service.ensureFresh([1, 2, 3, 4, 5], {
      now: NOW,
      priority: 'high',
      budget: 2,
    });

    expect(h.fetches).toHaveLength(2);
    expect(result.budgetExceeded).toBe(3);
    expect(result.outcomes.get(5)).toBe('budget_exceeded');
  });

  it('isolates a per-make failure instead of failing the batch', async () => {
    const h = buildHarness(
      [1, 2, 3].map((makeId) => ({ makeId, typesDigest: null, typesSyncedAt: null })),
    );
    h.failFor([2]);

    const result = await h.service.ensureFresh([1, 2, 3], { now: NOW, priority: 'low' });

    expect(result.failed).toBe(1);
    expect(result.fetched).toBe(2);
    expect(result.outcomes.get(2)).toBe('failed');
    expect(result.failures[0]?.makeId).toBe(2);
  });

  it('refetches everything when forced, ignoring the TTL', async () => {
    const h = buildHarness([{ makeId: 1, typesDigest: DIGEST, typesSyncedAt: ago(10) }]);

    const result = await h.service.ensureFresh([1], { now: NOW, priority: 'low', force: true });

    expect(h.fetches).toEqual([1]);
    expect(result.fetched).toBe(1);
  });

  it('writes nothing in dry-run mode but still reports what would change', async () => {
    const h = buildHarness([{ makeId: 1, typesDigest: 'stale-digest', typesSyncedAt: null }]);

    const result = await h.service.ensureFresh([1], { now: NOW, priority: 'low', dryRun: true });

    expect(h.fetches).toEqual([1]);
    expect(h.writes).toEqual([]);
    expect(result.changed).toBe(1);
  });

  it('does nothing for an empty input or for make ids that do not exist', async () => {
    const h = buildHarness([]);

    for (const ids of [[], [404]]) {
      const result = await h.service.ensureFresh(ids, { now: NOW });

      expect(result.fetched).toBe(0);
      expect(result.outcomes.size).toBe(0);
    }
    expect(h.fetches).toEqual([]);
  });
});
