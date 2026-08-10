import { buildConfig } from '../../src/config/configuration';
import { validateEnv } from '../../src/config/env.schema';
import { diffRoster } from '../../src/domain/diff/roster-diff';
import { vehicleTypesDigest } from '../../src/domain/digest/digest';
import type { Make } from '../../src/domain/model/vehicle';
import { MakeRepository } from '../../src/infrastructure/persistence/make.repository';
import { PrismaService } from '../../src/infrastructure/persistence/prisma.service';
import { SyncRunRepository } from '../../src/infrastructure/persistence/sync-run.repository';

const config = buildConfig(validateEnv(process.env));

let prisma: PrismaService;
let makes: MakeRepository;
let runs: SyncRunRepository;

const roster: Make[] = [
  { makeId: 440, makeName: 'ASTON MARTIN' },
  { makeId: 474, makeName: 'HONDA' },
  { makeId: 999, makeName: 'GONE SOON' },
];

beforeAll(async () => {
  prisma = new PrismaService(config);
  await prisma.onModuleInit();
  makes = new MakeRepository(prisma);
  runs = new SyncRunRepository(prisma);
});

afterAll(async () => {
  await prisma.onModuleDestroy();
});

beforeEach(async () => {
  await prisma.raw.makeVehicleType.deleteMany({});
  await prisma.raw.vehicleType.deleteMany({});
  await prisma.raw.make.deleteMany({});
  await prisma.raw.syncRun.deleteMany({});
});

describe('MakeRepository roster', () => {
  it('applies a first sync as all-added', async () => {
    const result = await makes.applyRosterDiff(diffRoster([], roster), new Date());

    expect(result.added).toBe(3);
    expect(await makes.listRoster()).toHaveLength(3);
  });

  it('renames and soft-deletes without losing the row', async () => {
    await makes.applyRosterDiff(diffRoster([], roster), new Date());

    const next: Make[] = [
      { makeId: 440, makeName: 'ASTON MARTIN LAGONDA' },
      { makeId: 474, makeName: 'HONDA' },
    ];
    const result = await makes.applyRosterDiff(
      diffRoster(await makes.listRoster(), next),
      new Date(),
    );

    expect(result.renamed).toBe(1);
    expect(result.removed).toBe(1);
    expect(await makes.listRoster()).toHaveLength(2);
    expect(await prisma.raw.make.count()).toBe(3);
  });

  it('restores a make that reappears upstream', async () => {
    await makes.applyRosterDiff(diffRoster([], roster), new Date());
    await makes.applyRosterDiff(diffRoster(roster, roster.slice(0, 2)), new Date());
    expect(await makes.listRoster()).toHaveLength(2);

    await makes.applyRosterDiff(diffRoster(await makes.listRoster(), roster), new Date());

    expect(await makes.listRoster()).toHaveLength(3);
  });
});

describe('MakeRepository vehicle types', () => {
  const types = [
    { typeId: 2, typeName: 'Passenger Car' },
    { typeId: 7, typeName: 'Multipurpose Passenger Vehicle (MPV)' },
  ];

  beforeEach(async () => {
    await makes.applyRosterDiff(diffRoster([], roster), new Date());
  });

  it('writes types on first sync and skips an unchanged digest', async () => {
    const digest = vehicleTypesDigest(types);

    expect((await makes.writeVehicleTypes(440, types, digest, new Date())).changed).toBe(true);
    expect((await makes.writeVehicleTypes(440, types, digest, new Date())).changed).toBe(false);
  });

  it('rewrites associations when the digest changes', async () => {
    await makes.writeVehicleTypes(440, types, vehicleTypesDigest(types), new Date());

    const extended = [...types, { typeId: 3, typeName: 'Truck' }];
    await makes.writeVehicleTypes(440, extended, vehicleTypesDigest(extended), new Date());

    expect((await makes.findMakeById(440))?.vehicleTypes).toHaveLength(3);
  });

  it('removes associations that disappear upstream', async () => {
    await makes.writeVehicleTypes(440, types, vehicleTypesDigest(types), new Date());

    const reduced = [types[0]!];
    await makes.writeVehicleTypes(440, reduced, vehicleTypesDigest(reduced), new Date());

    expect((await makes.findMakeById(440))?.vehicleTypes).toEqual([
      { typeId: 2, typeName: 'Passenger Car' },
    ]);
  });

  it('batches type lookups for many makes in one query', async () => {
    await makes.writeVehicleTypes(440, types, vehicleTypesDigest(types), new Date());
    await makes.writeVehicleTypes(474, [types[0]!], vehicleTypesDigest([types[0]!]), new Date());

    const batched = await makes.findTypesByMakeIds([440, 474, 999]);

    expect(batched.get(440)).toHaveLength(2);
    expect(batched.get(474)).toHaveLength(1);
    expect(batched.get(999)).toEqual([]);
  });
});

describe('MakeRepository staleness', () => {
  beforeEach(async () => {
    await makes.applyRosterDiff(diffRoster([], roster), new Date());
  });

  it('returns never-synced makes first so cold rows fill before stale ones', async () => {
    await makes.writeVehicleTypes(440, [], vehicleTypesDigest([]), new Date());

    const stale = await makes.findStaleMakeIds(new Date(Date.now() + 60_000));

    expect(stale[0]).not.toBe(440);
    expect(stale).toHaveLength(3);
  });

  it('excludes makes synced inside the TTL', async () => {
    await makes.touchTypesSyncedAt([440, 474, 999], new Date());

    expect(await makes.findStaleMakeIds(new Date(Date.now() - 60_000))).toEqual([]);
  });

  it('reports completeness against the TTL cutoff', async () => {
    await makes.touchTypesSyncedAt([440], new Date());

    const completeness = await makes.dataCompleteness(new Date(Date.now() - 60_000));

    expect(completeness).toEqual({ total: 3, fresh: 1 });
  });
});

describe('MakeRepository queries', () => {
  beforeEach(async () => {
    await makes.applyRosterDiff(diffRoster([], roster), new Date());
    await makes.writeVehicleTypes(
      440,
      [
        { typeId: 2, typeName: 'Passenger Car' },
        { typeId: 7, typeName: 'MPV' },
      ],
      'digest-440',
      new Date(),
    );
    await makes.writeVehicleTypes(
      474,
      [{ typeId: 2, typeName: 'Passenger Car' }],
      'd474',
      new Date(),
    );
  });

  it('filters by name case-insensitively', async () => {
    const page = await makes.listMakes({ nameContains: 'aston' }, 10, null);

    expect(page.makes.map((m) => m.makeId)).toEqual([440]);
  });

  it('requires ALL requested vehicle types, not any', async () => {
    await expect(makes.listMakes({ vehicleTypeIds: [2, 7] }, 10, null)).resolves.toMatchObject({
      makes: [expect.objectContaining({ makeId: 440 })],
    });
    const partial = await makes.listMakes({ vehicleTypeIds: [2, 6] }, 10, null);
    expect(partial.makes).toEqual([]);
  });

  it('pages forward with a keyset cursor', async () => {
    const first = await makes.listMakes({}, 2, null);
    expect(first.makes.map((m) => m.makeId)).toEqual([440, 474]);
    expect(first.hasNextPage).toBe(true);

    const second = await makes.listMakes({}, 2, 474);
    expect(second.makes.map((m) => m.makeId)).toEqual([999]);
    expect(second.hasNextPage).toBe(false);
  });

  it('counts with the same filter semantics as the listing', async () => {
    expect(await makes.countMakes({})).toBe(3);
    expect(await makes.countMakes({ nameContains: 'honda' })).toBe(1);
  });

  it('excludes soft-deleted makes from queries and counts', async () => {
    await makes.applyRosterDiff(diffRoster(roster, roster.slice(0, 2)), new Date());

    expect(await makes.countMakes({})).toBe(2);
    expect(await makes.findMakeById(999)).toBeNull();
  });
});

describe('SyncRunRepository', () => {
  it('records signature, counts, timings and result', async () => {
    const runId = await runs.open({
      trigger: 'MANUAL',
      mode: 'APPLY',
      scope: 'FULL',
      previousMakesDigest: null,
    });

    const closed = await runs.close(runId, {
      status: 'COMPLETED',
      makesDigest: 'a'.repeat(64),
      rosterChanged: true,
      counts: {
        makesTotal: 3,
        makesAdded: 3,
        makesRenamed: 1,
        makesRemoved: 1,
        makesUnchanged: 1,
        typesFetched: 3,
        typesChanged: 2,
        typesUnchanged: 1,
        typesFailed: 0,
        skippedEntries: 2,
      },
      details: { skippedReasons: ['duplicate Make_ID: 1'] },
    });

    expect(closed.status).toBe('COMPLETED');
    expect(closed.makesDigest).toBe('a'.repeat(64));
    expect(closed.makesAdded).toBe(3);
    expect(closed.typesChanged).toBe(2);
    expect(closed.skippedEntries).toBe(2);
    expect(closed.durationMs).toBeGreaterThanOrEqual(0);
    expect(closed.finishedAt).not.toBeNull();
  });

  it('carries the previous signature into the next run for comparison', async () => {
    const first = await runs.open({
      trigger: 'CRON',
      mode: 'APPLY',
      scope: 'FULL',
      previousMakesDigest: null,
    });
    await runs.close(first, {
      status: 'COMPLETED',
      makesDigest: 'b'.repeat(64),
      rosterChanged: true,
      counts: emptyCounts(),
    });

    const second = await runs.open({
      trigger: 'CRON',
      mode: 'APPLY',
      scope: 'FULL',
      previousMakesDigest: await runs.lastSuccessfulDigest(),
    });

    expect((await runs.findById(second))?.previousMakesDigest).toBe('b'.repeat(64));
  });

  it('ignores dry runs when choosing the baseline signature', async () => {
    const applied = await runs.open({
      trigger: 'CRON',
      mode: 'APPLY',
      scope: 'FULL',
      previousMakesDigest: null,
    });
    await runs.close(applied, {
      status: 'COMPLETED',
      makesDigest: 'c'.repeat(64),
      rosterChanged: true,
      counts: emptyCounts(),
    });

    const dry = await runs.open({
      trigger: 'MANUAL',
      mode: 'DRY_RUN',
      scope: 'FULL',
      previousMakesDigest: null,
    });
    await runs.close(dry, {
      status: 'COMPLETED',
      makesDigest: 'd'.repeat(64),
      rosterChanged: true,
      counts: emptyCounts(),
    });

    // A dry run writes nothing, so adopting its digest would make the next real run
    // believe those changes had already been applied.
    expect(await runs.lastSuccessfulDigest()).toBe('c'.repeat(64));
  });

  it('reaps runs left RUNNING by a crash', async () => {
    await runs.open({
      trigger: 'STARTUP',
      mode: 'APPLY',
      scope: 'FULL',
      previousMakesDigest: null,
    });

    expect(await runs.markInterruptedAsFailed(new Date(Date.now() - 60_000))).toBe(0);
    expect(await runs.markInterruptedAsFailed(new Date(Date.now() + 1000))).toBe(1);
    expect((await runs.latest())?.status).toBe('FAILED');
  });
});

function emptyCounts() {
  return {
    makesTotal: 0,
    makesAdded: 0,
    makesRenamed: 0,
    makesRemoved: 0,
    makesUnchanged: 0,
    typesFetched: 0,
    typesChanged: 0,
    typesUnchanged: 0,
    typesFailed: 0,
    skippedEntries: 0,
  };
}
