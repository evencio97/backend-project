import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import type { Make, VehicleType } from '../../src/domain/model/vehicle';
import { MAKES_SOURCE, type MakesSourcePort } from '../../src/domain/ports/makes-source.port';
import { MetricsServer } from '../../src/infrastructure/observability/metrics.server';
import { MetricsService } from '../../src/infrastructure/observability/metrics.service';
import { PrismaService } from '../../src/infrastructure/persistence/prisma.service';

const ROSTER: Make[] = [
  { makeId: 440, makeName: 'ASTON MARTIN' },
  { makeId: 474, makeName: 'HONDA' },
];

const TYPES: VehicleType[] = [{ typeId: 2, typeName: 'Passenger Car' }];

class FakeSource implements MakesSourcePort {
  fetchAllMakes() {
    return Promise.resolve({ makes: [...ROSTER], skipped: [], declaredCount: ROSTER.length });
  }

  fetchVehicleTypes(makeId: number) {
    return Promise.resolve({ makeId, vehicleTypes: TYPES, skipped: [], declaredCount: 1 });
  }
}

let app: INestApplication;
let prisma: PrismaService;
let metrics: MetricsService;
let metricsServer: MetricsServer;
let baseUrl: string;

const gql = (query: string) => request(baseUrl).post('/graphql').send({ query });

const scrape = () => metrics.metrics();

const valueOf = (text: string, pattern: RegExp): number => {
  const match = text.match(pattern);
  return match === null ? Number.NaN : Number(match[1]);
};

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(MAKES_SOURCE)
    .useValue(new FakeSource())
    .compile();

  app = moduleRef.createNestApplication();
  await app.listen(0);
  baseUrl = await app.getUrl();

  prisma = app.get(PrismaService);
  metrics = app.get(MetricsService);
  metricsServer = app.get(MetricsServer);
});

afterAll(async () => {
  await app.close();
});

beforeEach(async () => {
  await prisma.raw.makeVehicleType.deleteMany({});
  await prisma.raw.vehicleType.deleteMany({});
  await prisma.raw.make.deleteMany({});
  await prisma.raw.syncRun.deleteMany({});
  await prisma.raw.make.createMany({
    data: ROSTER.map((make) => ({ makeId: make.makeId, makeName: make.makeName })),
  });
});

describe('metrics emission', () => {
  it('counts cold resolutions triggered by a query', async () => {
    const before = valueOf(await scrape(), /types_resolution_total\{outcome="cold"\} (\d+)/);

    await gql('{ makes { nodes { vehicleTypes { typeId } } } }');

    const after = valueOf(await scrape(), /types_resolution_total\{outcome="cold"\} (\d+)/);

    expect(after - (Number.isNaN(before) ? 0 : before)).toBe(2);
  });

  it('counts fresh resolutions once data is warm', async () => {
    await gql('{ makes { nodes { vehicleTypes { typeId } } } }');
    const before = valueOf(await scrape(), /types_resolution_total\{outcome="fresh"\} (\d+)/);

    await gql('{ makes { nodes { vehicleTypes { typeId } } } }');

    const after = valueOf(await scrape(), /types_resolution_total\{outcome="fresh"\} (\d+)/);
    expect(after).toBeGreaterThan(Number.isNaN(before) ? 0 : before);
  });

  it('records single-flight coalescing under concurrent load', async () => {
    await Promise.all(
      Array.from({ length: 20 }, () => gql('{ make(makeId: "440") { vehicleTypes { typeId } } }')),
    );

    const coalesced = valueOf(await scrape(), /types_singleflight_coalesced_total (\d+)/);

    expect(coalesced).toBeGreaterThan(0);
  });

  it('records GraphQL latency under a bounded operation label', async () => {
    await gql('query makes { makes { nodes { makeId } } }');

    const text = await scrape();

    expect(text).toMatch(/graphql_request_duration_seconds_count\{[^}]*operation_name="makes"/);
  });

  it('counts GraphQL errors by code', async () => {
    await gql('{ makes(first: 9999) { nodes { makeId } } }');

    expect(await scrape()).toMatch(/graphql_errors_total\{code="BAD_USER_INPUT"\} \d+/);
  });

  it('advances the last-success gauge after a sync', async () => {
    await request(baseUrl)
      .post('/internal/sync')
      .set('x-admin-key', process.env['ADMIN_API_KEY'] ?? '')
      .send({ scope: 'ROSTER', mode: 'dry_run' })
      .expect(202);

    const timestamp = valueOf(await scrape(), /sweep_last_success_timestamp_seconds ([\d.]+)/);

    expect(timestamp).toBeGreaterThan(0);
  });

  it('reports data completeness that agrees with the export header', async () => {
    await gql('{ makes { nodes { vehicleTypes { typeId } } } }');

    const ratio = valueOf(await scrape(), /data_completeness_ratio ([\d.]+)/);
    const response = await request(baseUrl)
      .get('/internal/export')
      .set('x-admin-key', process.env['ADMIN_API_KEY'] ?? '')
      .expect(200);

    expect(ratio).toBeCloseTo(Number(response.headers['x-sync-completeness']), 4);
  });

  it('never labels a metric by makeId', async () => {
    await gql('{ makes { nodes { vehicleTypes { typeId } } } }');

    const text = await scrape();

    expect(text).not.toMatch(/make_?id="/i);
  });
});

describe('metrics endpoint', () => {
  const metricsUrl = () => `http://127.0.0.1:${String(metricsServer.boundPort)}`;

  it('serves the registry on its own port and nothing else', async () => {
    const response = await request(metricsUrl()).get('/metrics').expect(200);

    expect(response.headers['content-type']).toMatch(/text\/plain/);
    expect(response.text).toMatch(/vehicle_svc_types_resolution_total/);

    await request(metricsUrl()).get('/').expect(404);
    await request(metricsUrl()).get('/graphql').expect(404);
  });

  it('does not serve metrics on the public listener', async () => {
    await request(baseUrl).get('/metrics').expect(404);
  });
});

describe('health endpoints', () => {
  it('reports liveness without touching the database', async () => {
    const response = await request(baseUrl).get('/health/live').expect(200);

    expect(response.body.status).toBe('ok');
  });

  it('reports readiness once the roster is present', async () => {
    const response = await request(baseUrl).get('/health/ready').expect(200);

    expect(response.body).toMatchObject({
      status: 'ready',
      checks: { database: true, rosterPresent: true },
      makes: 2,
    });
  });

  it('is not ready before the roster loads', async () => {
    await prisma.raw.make.deleteMany({});

    const response = await request(baseUrl).get('/health/ready').expect(503);

    expect(response.body.checks.rosterPresent).toBe(false);
    expect(response.body.checks.database).toBe(true);
  });

  it('stays ready with cold vehicle types', async () => {
    const response = await request(baseUrl).get('/health/ready').expect(200);

    expect(response.body.typesFresh).toBe(0);
    expect(response.body.status).toBe('ready');
  });
});
