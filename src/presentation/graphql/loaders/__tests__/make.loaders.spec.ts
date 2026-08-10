import type { ResolutionOutcome } from '../../../../application/sync/types-freshness.service';
import type { TypesFreshnessService } from '../../../../application/sync/types-freshness.service';
import { buildConfig } from '../../../../config/configuration';
import { validateEnv } from '../../../../config/env.schema';
import type { VehicleType } from '../../../../domain/model/vehicle';
import type { MakeRepositoryPort } from '../../../../domain/ports/make-repository.port';
import { createLoaders, isStaleOutcome } from '../make.loaders';

const NOW = new Date('2026-08-09T12:00:00.000Z');
const TTL = 24 * 60 * 60 * 1000;
const TYPES: VehicleType[] = [{ typeId: 2, typeName: 'Passenger Car' }];

const config = (overrides: Record<string, string> = {}) =>
  buildConfig(
    validateEnv({
      DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
      SYNC_ONDEMAND_MAX_PER_REQUEST: '3',
      ...overrides,
    }),
  );

function harness(overrides: Record<string, string> = {}) {
  const batches: number[][] = [];
  const ensureCalls: { ids: number[]; budget: number | undefined }[] = [];

  const repository = {
    findTypesByMakeIds: (ids: readonly number[]) => {
      batches.push([...ids]);
      return Promise.resolve(new Map(ids.map((id) => [id, TYPES])));
    },
    getTypesState: (ids: readonly number[]) =>
      Promise.resolve(ids.map((id) => ({ makeId: id, typesDigest: 'd', typesSyncedAt: NOW }))),
  } as unknown as MakeRepositoryPort;

  const freshness = {
    ensureFresh: (ids: readonly number[], options: { budget?: number }) => {
      ensureCalls.push({ ids: [...ids], budget: options.budget });
      return Promise.resolve({
        outcomes: new Map(ids.map((id) => [id, 'cold'])),
        fetched: ids.length,
        changed: ids.length,
        unchanged: 0,
        failed: 0,
        budgetExceeded: 0,
        failures: [],
      });
    },
  } as unknown as TypesFreshnessService;

  return {
    loaders: createLoaders({ config: config(overrides), repository, freshness }),
    batches,
    ensureCalls,
  };
}

describe('createLoaders', () => {
  it('batches many loads into a single repository query', async () => {
    const h = harness();

    await Promise.all([1, 2, 3].map((id) => h.loaders.vehicleTypes.load(id)));

    expect(h.batches).toEqual([[1, 2, 3]]);
  });

  it('spends the on-demand budget across the whole request, not per batch', async () => {
    const h = harness();

    await h.loaders.vehicleTypes.load(1);
    await h.loaders.vehicleTypes.load(2);
    await h.loaders.vehicleTypes.load(3);

    expect(h.ensureCalls.map((call) => call.budget)).toEqual([3, 2, 1]);
  });

  it('stops spending once the budget is exhausted', async () => {
    const h = harness({ SYNC_ONDEMAND_MAX_PER_REQUEST: '1' });

    await h.loaders.vehicleTypes.load(1);
    await h.loaders.vehicleTypes.load(2);

    expect(h.ensureCalls[1]?.budget).toBe(0);
  });

  it('skips on-demand resolution entirely when lazy loading is disabled', async () => {
    const h = harness({ SYNC_LAZY_TYPES: 'false' });

    await h.loaders.vehicleTypes.load(1);

    expect(h.ensureCalls).toEqual([]);
    expect(h.batches).toEqual([[1]]);
  });
});

describe('isStaleOutcome', () => {
  it.each([
    ['fresh', false],
    ['cold', false],
    ['refreshed', false],
    ['stale_swr', true],
    ['budget_exceeded', true],
    ['failed', true],
  ] as [ResolutionOutcome, boolean][])('reports %s as stale=%s', (outcome, expected) => {
    expect(isStaleOutcome(outcome, null, NOW, TTL)).toBe(expected);
  });

  it('falls back to the timestamp when no resolution happened', () => {
    const fresh = { makeId: 1, typesDigest: 'd', typesSyncedAt: new Date(NOW.getTime() - 1000) };
    const old = { makeId: 1, typesDigest: 'd', typesSyncedAt: new Date(NOW.getTime() - TTL - 1) };

    expect(isStaleOutcome(undefined, fresh, NOW, TTL)).toBe(false);
    expect(isStaleOutcome(undefined, old, NOW, TTL)).toBe(true);
    expect(isStaleOutcome(undefined, null, NOW, TTL)).toBe(true);
  });
});
