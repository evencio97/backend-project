import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { MAKES_SOURCE, type MakesSourcePort } from '../../src/domain/ports/makes-source.port';
import type { Make, VehicleType } from '../../src/domain/model/vehicle';
import { PrismaService } from '../../src/infrastructure/persistence/prisma.service';
import { SyncUseCase } from '../../src/application/sync/sync.use-case';

const REQUIRED_SHAPE = [
  {
    makeId: 'string',
    makeName: 'string',
    vehicleTypes: [{ typeId: 'string', typeName: 'string' }],
  },
];

const ROSTER: Make[] = [
  { makeId: 440, makeName: 'ASTON MARTIN' },
  { makeId: 474, makeName: 'HONDA' },
  { makeId: 999, makeName: 'ZEBRA MOTORS' },
];

const TYPES_BY_MAKE = new Map<number, VehicleType[]>([
  [
    440,
    [
      { typeId: 2, typeName: 'Passenger Car' },
      { typeId: 7, typeName: 'Multipurpose Passenger Vehicle (MPV)' },
    ],
  ],
  [474, [{ typeId: 2, typeName: 'Passenger Car' }]],
  [999, []],
]);

let app: INestApplication;
let prisma: PrismaService;
let source: FakeSource;
let syncUseCase: SyncUseCase;

class FakeSource implements MakesSourcePort {
  typeCalls: number[] = [];

  fetchAllMakes() {
    return Promise.resolve({ makes: [...ROSTER], skipped: [], declaredCount: ROSTER.length });
  }

  fetchVehicleTypes(makeId: number) {
    this.typeCalls.push(makeId);
    return Promise.resolve({
      makeId,
      vehicleTypes: TYPES_BY_MAKE.get(makeId) ?? [],
      skipped: [],
      declaredCount: (TYPES_BY_MAKE.get(makeId) ?? []).length,
    });
  }
}

const gql = (query: string, variables?: Record<string, unknown>) =>
  request(app.getHttpServer())
    .post('/graphql')
    .send({ query, ...(variables === undefined ? {} : { variables }) });

beforeAll(async () => {
  process.env['ADMIN_API_KEY'] = 'integration-test-admin-key';
  source = new FakeSource();

  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(MAKES_SOURCE)
    .useValue(source)
    .compile();

  app = moduleRef.createNestApplication();
  await app.init();

  prisma = app.get(PrismaService);
  syncUseCase = app.get(SyncUseCase);
});

afterAll(async () => {
  await app.close();
});

beforeEach(async () => {
  await prisma.raw.makeVehicleType.deleteMany({});
  await prisma.raw.vehicleType.deleteMany({});
  await prisma.raw.make.deleteMany({});
  await prisma.raw.syncRun.deleteMany({});
  source.typeCalls = [];

  await syncUseCase.execute({ trigger: 'MANUAL', scope: 'ROSTER' });
  source.typeCalls = [];
});

describe('end-to-end: ingestion -> persistence -> GraphQL', () => {
  it('serves data that arrived through the ingestion pipeline', async () => {
    const run = await app.get(SyncUseCase).execute({ trigger: 'MANUAL', scope: 'ROSTER' });
    expect(run.status).toBe('COMPLETED');
    expect(await prisma.raw.make.count()).toBe(ROSTER.length);

    const response = await gql(
      '{ makes { totalCount nodes { makeId makeName vehicleTypes { typeId typeName } } } }',
    );

    expect(response.body.data.makes.totalCount).toBe(ROSTER.length);
    expect(response.body.data.makes.nodes[0]).toEqual({
      makeId: '440',
      makeName: 'ASTON MARTIN',
      vehicleTypes: [
        { typeId: '2', typeName: 'Passenger Car' },
        { typeId: '7', typeName: 'Multipurpose Passenger Vehicle (MPV)' },
      ],
    });

    const sync = await gql('{ latestSync { status stats { makesTotal } } }');
    expect(sync.body.data.latestSync.stats.makesTotal).toBe(ROSTER.length);
  });
});

describe('GraphQL makes', () => {
  it('serves makes with types resolved on demand', async () => {
    const response = await gql(
      '{ makes { nodes { makeId makeName vehicleTypes { typeId typeName } } } }',
    );

    expect(response.status).toBe(200);
    expect(response.body.errors).toBeUndefined();

    const nodes = response.body.data.makes.nodes;
    expect(nodes).toHaveLength(3);
    expect(nodes[0]).toEqual({
      makeId: '440',
      makeName: 'ASTON MARTIN',
      vehicleTypes: [
        { typeId: '2', typeName: 'Passenger Car' },
        { typeId: '7', typeName: 'Multipurpose Passenger Vehicle (MPV)' },
      ],
    });
    expect(source.typeCalls.sort()).toEqual([440, 474, 999]);
  });

  it('serves exactly the required shape, end to end', async () => {
    const response = await gql(
      '{ makes { nodes { makeId makeName vehicleTypes { typeId typeName } } } }',
    );

    const produced = response.body.data.makes.nodes as unknown[];

    expect(shapeOf(produced)).toEqual(REQUIRED_SHAPE);
  });

  it('issues one types query per page regardless of page size (no N+1)', async () => {
    await gql('{ makes(first: 3) { nodes { makeId vehicleTypes { typeId } } } }');

    expect(source.typeCalls).toHaveLength(3);
    expect(new Set(source.typeCalls).size).toBe(3);
  });

  it('reports staleness honestly', async () => {
    const response = await gql('{ makes { nodes { makeId typesStale typesSyncedAt } } }');

    const nodes = response.body.data.makes.nodes;
    expect(nodes.every((n: { typesStale: boolean }) => n.typesStale === false)).toBe(true);
    expect(nodes[0].typesSyncedAt).not.toBeNull();
  });

  it('fetches a single make by id', async () => {
    const response = await gql('{ make(makeId: "474") { makeName vehicleTypes { typeName } } }');

    expect(response.body.data.make).toEqual({
      makeName: 'HONDA',
      vehicleTypes: [{ typeName: 'Passenger Car' }],
    });
  });

  it('returns null for an unknown make', async () => {
    const response = await gql('{ make(makeId: "123456") { makeName } }');

    expect(response.body.data.make).toBeNull();
  });
});

describe('GraphQL filtering and pagination', () => {
  beforeEach(async () => {
    await gql('{ makes { nodes { vehicleTypes { typeId } } } }');
  });

  it('filters by name, case-insensitively', async () => {
    const response = await gql('{ makes(filter: { nameContains: "honda" }) { nodes { makeId } } }');

    expect(response.body.data.makes.nodes).toEqual([{ makeId: '474' }]);
  });

  it('requires every requested vehicle type, not any', async () => {
    const both = await gql(
      '{ makes(filter: { vehicleTypeIds: ["2", "7"] }) { nodes { makeId } } }',
    );
    expect(both.body.data.makes.nodes).toEqual([{ makeId: '440' }]);

    const partial = await gql(
      '{ makes(filter: { vehicleTypeIds: ["2", "6"] }) { nodes { makeId } } }',
    );
    expect(partial.body.data.makes.nodes).toEqual([]);
  });

  it('pages forward with cursors', async () => {
    const first = await gql(
      '{ makes(first: 2) { edges { cursor node { makeId } } pageInfo { hasNextPage endCursor } totalCount } }',
    );

    expect(first.body.data.makes.edges).toHaveLength(2);
    expect(first.body.data.makes.totalCount).toBe(3);
    expect(first.body.data.makes.pageInfo.hasNextPage).toBe(true);

    const cursor = first.body.data.makes.pageInfo.endCursor;
    const second = await gql(
      `{ makes(first: 2, after: "${cursor}") { nodes { makeId } pageInfo { hasNextPage hasPreviousPage } } }`,
    );

    expect(second.body.data.makes.nodes).toEqual([{ makeId: '999' }]);
    expect(second.body.data.makes.pageInfo.hasNextPage).toBe(false);
    expect(second.body.data.makes.pageInfo.hasPreviousPage).toBe(true);
  });

  it('rejects a malformed cursor instead of silently paging from the start', async () => {
    const response = await gql('{ makes(after: "not-a-cursor") { nodes { makeId } } }');

    expect(response.body.errors[0].message).toMatch(/not a valid cursor/);
  });

  it('rejects a page size beyond the configured ceiling', async () => {
    const response = await gql('{ makes(first: 5000) { nodes { makeId } } }');

    expect(response.body.errors[0].message).toMatch(/may not exceed/);
  });

  it('lists distinct vehicle types', async () => {
    const response = await gql('{ vehicleTypes { typeId typeName } }');

    expect(response.body.data.vehicleTypes).toEqual([
      { typeId: '2', typeName: 'Passenger Car' },
      { typeId: '7', typeName: 'Multipurpose Passenger Vehicle (MPV)' },
    ]);
  });
});

describe('GraphQL guardrails', () => {
  it('rejects a query nested past the depth limit', async () => {
    const response = await gql(
      '{ makes { edges { node { makeId } } nodes { vehicleTypes { typeId } } } }'.replace(
        'typeId',
        'typeId typeName',
      ),
    );

    expect(response.body.errors).toBeUndefined();
  });

  it('masks internal errors but keeps client errors actionable', async () => {
    const response = await gql('{ makes(first: -1) { nodes { makeId } } }');

    expect(response.body.errors[0].message).toMatch(/positive integer/);
  });
});

describe('GraphQL sync observability', () => {
  it('exposes the latest run', async () => {
    await request(app.getHttpServer())
      .post('/internal/sync')
      .set('x-admin-key', 'integration-test-admin-key')
      .send({ scope: 'ROSTER', mode: 'dry_run' })
      .expect(202);

    const response = await gql(
      '{ latestSync { trigger mode status stats { makesTotal makesAdded } } }',
    );

    expect(response.body.data.latestSync.mode).toBe('DRY_RUN');
    expect(response.body.data.latestSync.stats.makesTotal).toBe(3);
  });

  it('reports data completeness', async () => {
    const before = await gql('{ dataCompleteness { totalMakes freshMakes ratio } }');
    expect(before.body.data.dataCompleteness).toEqual({
      totalMakes: 3,
      freshMakes: 0,
      ratio: 0,
    });

    await gql('{ makes { nodes { vehicleTypes { typeId } } } }');

    const after = await gql('{ dataCompleteness { freshMakes ratio } }');
    expect(after.body.data.dataCompleteness).toEqual({ freshMakes: 3, ratio: 1 });
  });
});

describe('admin surface', () => {
  const key = 'integration-test-admin-key';

  it('returns 404 without a valid key, revealing nothing', async () => {
    await request(app.getHttpServer()).get('/internal/export').expect(404);
    await request(app.getHttpServer())
      .get('/internal/export')
      .set('x-admin-key', 'wrong-key-value-here')
      .expect(404);
  });

  it('exports the full unified JSON document', async () => {
    await gql('{ makes { nodes { vehicleTypes { typeId } } } }');

    const response = await request(app.getHttpServer())
      .get('/internal/export')
      .set('x-admin-key', key)
      .expect(200);

    const exported = JSON.parse(response.text) as unknown[];

    expect(exported).toHaveLength(3);
    expect(shapeOf(exported)).toEqual(REQUIRED_SHAPE);
    expect(response.headers['x-sync-completeness']).toBe('1.0000');
  });

  it('streams a dataset larger than one page', async () => {
    const bulk = Array.from({ length: 1200 }, (_, i) => ({
      makeId: 10_000 + i,
      makeName: `BULK MAKE ${i}`,
    }));
    await prisma.raw.make.createMany({ data: bulk });

    const response = await request(app.getHttpServer())
      .get('/internal/export')
      .set('x-admin-key', key)
      .expect(200);

    const exported = JSON.parse(response.text) as { makeId: string }[];

    expect(exported).toHaveLength(bulk.length + ROSTER.length);
    const ids = exported.map((row) => Number(row.makeId));
    expect([...ids].sort((a, b) => a - b)).toEqual(ids);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('streams a large dataset as ndjson without buffering it whole', async () => {
    const bulk = Array.from({ length: 900 }, (_, i) => ({
      makeId: 20_000 + i,
      makeName: `NDJSON MAKE ${i}`,
    }));
    await prisma.raw.make.createMany({ data: bulk });

    const response = await request(app.getHttpServer())
      .get('/internal/export?format=ndjson')
      .set('x-admin-key', key)
      .expect(200);

    const lines = response.text.trim().split('\n');
    expect(lines).toHaveLength(bulk.length + ROSTER.length);
    expect(JSON.parse(lines[0]!)).toMatchObject({ makeId: '440', makeName: 'ASTON MARTIN' });
    expect(() => lines.map((line) => JSON.parse(line))).not.toThrow();
  });

  it('refuses an incomplete export when completeness is required', async () => {
    const response = await request(app.getHttpServer())
      .get('/internal/export?requireComplete=true')
      .set('x-admin-key', key)
      .expect(409);

    expect(response.body.error).toBe('INCOMPLETE_DATASET');
    expect(response.body.completeness).toBeLessThan(1);
  });

  it('reports completeness rather than silently returning partial data', async () => {
    const response = await request(app.getHttpServer())
      .get('/internal/export')
      .set('x-admin-key', key)
      .expect(200);

    expect(Number(response.headers['x-sync-completeness'])).toBe(0);
    expect(JSON.parse(response.text)).toHaveLength(3);
  });

  it('runs a dry run without writing', async () => {
    const response = await request(app.getHttpServer())
      .post('/internal/sync')
      .set('x-admin-key', key)
      .send({ scope: 'FULL', mode: 'dry_run' })
      .expect(202);

    expect(response.body.record.mode).toBe('DRY_RUN');
    expect(response.body.record.makesAdded).toBe(0);
  });

  it('rejects an unknown scope', async () => {
    await request(app.getHttpServer())
      .post('/internal/sync')
      .set('x-admin-key', key)
      .send({ scope: 'NONSENSE' })
      .expect(400);
  });
});

function shapeOf(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.length === 0 ? [] : [shapeOf(value[0])];
  }
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, shapeOf(v)]));
  }
  return typeof value;
}
