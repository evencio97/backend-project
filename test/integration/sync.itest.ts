import type { PinoLogger } from 'nestjs-pino';
import { ConcurrencyGovernor } from '../../src/application/sync/concurrency-governor.service';
import { PriorityPool } from '../../src/application/sync/priority-pool';
import { MetricsService } from '../../src/infrastructure/observability/metrics.service';
import { SyncUseCase } from '../../src/application/sync/sync.use-case';
import { TypesFreshnessService } from '../../src/application/sync/types-freshness.service';
import { buildConfig } from '../../src/config/configuration';
import { validateEnv } from '../../src/config/env.schema';
import type { Make, VehicleType } from '../../src/domain/model/vehicle';
import type { MakesSourcePort } from '../../src/domain/ports/makes-source.port';
import { AdvisoryLockService } from '../../src/infrastructure/persistence/advisory-lock.service';
import { MakeRepository } from '../../src/infrastructure/persistence/make.repository';
import { PrismaService } from '../../src/infrastructure/persistence/prisma.service';
import { SyncRunRepository } from '../../src/infrastructure/persistence/sync-run.repository';

const config = buildConfig(validateEnv(process.env));

const logger = {
  setContext: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  debug: () => undefined,
  error: () => undefined,
} as unknown as PinoLogger;

const ROSTER: Make[] = [
  { makeId: 440, makeName: 'ASTON MARTIN' },
  { makeId: 474, makeName: 'HONDA' },
  { makeId: 999, makeName: 'TEMPORARY' },
];

const TYPES: VehicleType[] = [{ typeId: 2, typeName: 'Passenger Car' }];

class FakeSource implements MakesSourcePort {
  roster: Make[] = [...ROSTER];
  types: VehicleType[] = [...TYPES];
  failFor = new Set<number>();
  rosterCalls = 0;
  typeCalls: number[] = [];

  fetchAllMakes() {
    this.rosterCalls += 1;
    return Promise.resolve({
      makes: [...this.roster],
      skipped: [],
      declaredCount: this.roster.length,
    });
  }

  fetchVehicleTypes(makeId: number) {
    this.typeCalls.push(makeId);
    if (this.failFor.has(makeId)) {
      return Promise.reject(new Error(`upstream down for ${makeId}`));
    }
    return Promise.resolve({
      makeId,
      vehicleTypes: [...this.types],
      skipped: [],
      declaredCount: this.types.length,
    });
  }
}

let prisma: PrismaService;
let repo: MakeRepository;
let runs: SyncRunRepository;
let source: FakeSource;
let useCase: SyncUseCase;

beforeAll(async () => {
  prisma = new PrismaService(config);
  await prisma.onModuleInit();
});

afterAll(async () => {
  await prisma.onModuleDestroy();
});

beforeEach(async () => {
  await prisma.raw.makeVehicleType.deleteMany({});
  await prisma.raw.vehicleType.deleteMany({});
  await prisma.raw.make.deleteMany({});
  await prisma.raw.syncRun.deleteMany({});

  repo = new MakeRepository(prisma);
  runs = new SyncRunRepository(prisma);
  source = new FakeSource();
  const pool = new PriorityPool(4);
  const metrics = new MetricsService(config);
  const freshness = new TypesFreshnessService(
    config,
    repo,
    source,
    pool,
    logger,
    metrics,
    new ConcurrencyGovernor(config, pool, metrics, logger),
  );
  useCase = new SyncUseCase(
    config,
    repo,
    source,
    runs,
    freshness,
    logger,
    new MetricsService(config),
  );
});

describe('full sync', () => {
  it('ingests roster and types, and records the run', async () => {
    const record = await useCase.execute({ trigger: 'MANUAL', scope: 'FULL' });

    expect(record.status).toBe('COMPLETED');
    expect(record.makesAdded).toBe(3);
    expect(record.typesFetched).toBe(3);
    expect(record.typesChanged).toBe(3);
    expect(record.makesDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(record.rosterChanged).toBe(true);

    const make = await repo.findMakeById(440);
    expect(make?.vehicleTypes).toEqual(TYPES);
  });

  it('skips roster writes when the signature is unchanged, but still refreshes types', async () => {
    await useCase.execute({ trigger: 'MANUAL', scope: 'FULL' });
    const first = source.rosterCalls;

    const second = await useCase.execute({ trigger: 'CRON', scope: 'FULL' });

    expect(second.rosterChanged).toBe(false);
    expect(second.previousMakesDigest).toBe(second.makesDigest);
    expect(source.rosterCalls).toBe(first + 1);
  });

  it('does not refetch types inside the TTL', async () => {
    await useCase.execute({ trigger: 'MANUAL', scope: 'FULL' });
    const afterFirst = source.typeCalls.length;

    const second = await useCase.execute({ trigger: 'CRON', scope: 'FULL' });

    expect(source.typeCalls.length).toBe(afterFirst);
    expect(second.typesFetched).toBe(0);
  });

  it('refetches everything when forced', async () => {
    await useCase.execute({ trigger: 'MANUAL', scope: 'FULL' });
    const afterFirst = source.typeCalls.length;

    const forced = await useCase.execute({ trigger: 'MANUAL', scope: 'FULL', force: true });

    expect(source.typeCalls.length).toBe(afterFirst + 3);
    expect(forced.typesFetched).toBe(3);
    expect(forced.typesUnchanged).toBe(3);
  });

  it('detects roster changes across runs', async () => {
    await useCase.execute({ trigger: 'MANUAL', scope: 'FULL' });

    source.roster = [
      { makeId: 440, makeName: 'ASTON MARTIN LAGONDA' },
      { makeId: 474, makeName: 'HONDA' },
      { makeId: 1000, makeName: 'BRAND NEW' },
    ];

    const record = await useCase.execute({ trigger: 'CRON', scope: 'FULL' });

    expect(record.makesAdded).toBe(1);
    expect(record.makesRenamed).toBe(1);
    expect(record.makesRemoved).toBe(1);
    expect(record.rosterChanged).toBe(true);
    expect(record.previousMakesDigest).not.toBe(record.makesDigest);
  });

  it('records changed types on a later run', async () => {
    await useCase.execute({ trigger: 'MANUAL', scope: 'FULL' });

    source.types = [
      { typeId: 2, typeName: 'Passenger Car' },
      { typeId: 3, typeName: 'Truck' },
    ];

    const record = await useCase.execute({ trigger: 'MANUAL', scope: 'FULL', force: true });

    expect(record.typesChanged).toBe(3);
    expect((await repo.findMakeById(440))?.vehicleTypes).toHaveLength(2);
  });
});

describe('make limit', () => {
  it('caps how many makes a sweep processes', async () => {
    source.roster = Array.from({ length: 30 }, (_, i) => ({
      makeId: i + 1,
      makeName: `MAKE ${i + 1}`,
    }));

    const record = await useCase.execute({ trigger: 'MANUAL', scope: 'FULL', makeLimit: 5 });

    expect(source.typeCalls).toHaveLength(5);
    expect(record.typesFetched).toBe(5);
    expect(record.makesTotal).toBe(30);
  });

  it('processes the remaining makes on a later run', async () => {
    source.roster = Array.from({ length: 10 }, (_, i) => ({
      makeId: i + 1,
      makeName: `MAKE ${i + 1}`,
    }));

    await useCase.execute({ trigger: 'MANUAL', scope: 'FULL', makeLimit: 4 });
    const first = [...source.typeCalls];

    await useCase.execute({ trigger: 'CRON', scope: 'FULL', makeLimit: 4 });
    const second = source.typeCalls.slice(first.length);

    expect(second).toHaveLength(4);
    expect(second.some((id) => first.includes(id))).toBe(false);
  });
});

describe('resumability', () => {
  it('only fetches makes still missing types after an interrupted run', async () => {
    await useCase.execute({ trigger: 'MANUAL', scope: 'ROSTER' });
    await repo.writeVehicleTypes(440, TYPES, 'digest-440', new Date());

    const record = await useCase.execute({ trigger: 'STARTUP', scope: 'TYPES' });

    expect(source.typeCalls).not.toContain(440);
    expect(record.typesFetched).toBe(2);
  });
});

describe('failure handling', () => {
  it('isolates per-make failures and retries them once', async () => {
    source.failFor = new Set([474]);

    const record = await useCase.execute({ trigger: 'MANUAL', scope: 'FULL' });

    expect(record.status).toBe('FAILED');
    expect(record.typesFailed).toBe(1);
    expect(source.typeCalls.filter((id) => id === 474)).toHaveLength(2);
    expect((await repo.findMakeById(440))?.vehicleTypes).toEqual(TYPES);
  });

  it('marks a run PARTIAL when failures stay under the threshold', async () => {
    source.roster = Array.from({ length: 40 }, (_, i) => ({
      makeId: i + 1,
      makeName: `MAKE ${i + 1}`,
    }));
    source.failFor = new Set([7]);

    const record = await useCase.execute({ trigger: 'MANUAL', scope: 'FULL' });

    expect(record.status).toBe('PARTIAL');
    expect(record.typesFailed).toBe(1);
  });

  it('records the failure reason when the roster fetch itself fails', async () => {
    source.fetchAllMakes = () => Promise.reject(new Error('upstream unavailable'));

    const record = await useCase.execute({ trigger: 'CRON', scope: 'FULL' });

    expect(record.status).toBe('FAILED');
    expect(record.error).toMatch(/upstream unavailable/);
  });
});

describe('dry run', () => {
  it('reports what would change without writing anything', async () => {
    const record = await useCase.execute({ trigger: 'MANUAL', scope: 'FULL', dryRun: true });

    expect(record.mode).toBe('DRY_RUN');
    expect(record.makesAdded).toBe(3);
    expect(await prisma.raw.make.count()).toBe(0);
  });

  it('does not become the baseline signature for later runs', async () => {
    await useCase.execute({ trigger: 'MANUAL', scope: 'FULL', dryRun: true });

    expect(await runs.lastSuccessfulDigest()).toBeNull();

    const applied = await useCase.execute({ trigger: 'MANUAL', scope: 'FULL' });
    expect(applied.makesAdded).toBe(3);
  });
});

describe('advisory lock', () => {
  it('lets only one holder run at a time', async () => {
    const lockA = new AdvisoryLockService(config, logger);
    const lockB = new AdvisoryLockService(config, logger);

    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });

    const first = lockA.withLock(async () => {
      await held;
      return 'first';
    });

    await new Promise((resolve) => setTimeout(resolve, 100));
    const second = await lockB.withLock(() => Promise.resolve('second'));

    expect(second).toBeNull();
    release();
    await expect(first).resolves.toBe('first');
  });

  it('releases the lock after success and after a throw', async () => {
    const lock = new AdvisoryLockService(config, logger);

    await expect(lock.withLock(() => Promise.resolve('a'))).resolves.toBe('a');
    await expect(lock.withLock(() => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    await expect(lock.withLock(() => Promise.resolve('recovered'))).resolves.toBe('recovered');
  });
});
