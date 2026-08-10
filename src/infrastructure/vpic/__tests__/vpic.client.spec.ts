import { readFileSync } from 'node:fs';
import { brotliCompressSync, deflateSync, gzipSync } from 'node:zlib';
import { join } from 'node:path';
import type { PinoLogger } from 'nestjs-pino';
import { MockAgent } from 'undici';
import { MetricsService } from '../../observability/metrics.service';
import { buildConfig } from '../../../config/configuration';
import { validateEnv } from '../../../config/env.schema';
import {
  PermanentUpstreamError,
  TransientUpstreamError,
} from '../../../domain/errors/domain-error';
import { CircuitBreaker } from '../circuit-breaker';
import { VpicClient } from '../vpic.client';

const ORIGIN = 'https://vpic.test';
const BASE_PATH = '/api/vehicles';

const fixture = (name: string) =>
  readFileSync(join(__dirname, '../../../../test/fixtures', name), 'utf8');

const config = buildConfig(
  validateEnv({
    DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
    VPIC_BASE_URL: `${ORIGIN}${BASE_PATH}`,
    VPIC_MAX_RETRIES: '3',
  }),
);

const logger = {
  setContext: () => undefined,
  debug: () => undefined,
  warn: () => undefined,
  info: () => undefined,
  error: () => undefined,
} as unknown as PinoLogger;

function buildClient(overrides: { breaker?: CircuitBreaker } = {}) {
  const agent = new MockAgent();
  agent.disableNetConnect();
  const pool = agent.get(ORIGIN);

  const delays: number[] = [];
  const client = new VpicClient(config, logger, new MetricsService(config), {
    dispatcher: agent,
    delay: (ms) => {
      delays.push(ms);
      return Promise.resolve();
    },
    random: () => 0.5,
    ...(overrides.breaker === undefined ? {} : { breaker: overrides.breaker }),
  });

  return { client, pool, delays, agent };
}

describe('VpicClient', () => {
  it('fetches and transforms the roster', async () => {
    const { client, pool } = buildClient();
    pool
      .intercept({ path: `${BASE_PATH}/getallmakes?format=XML`, method: 'GET' })
      .reply(200, fixture('makes.xml'));

    const result = await client.fetchAllMakes();

    expect(result.makes).toHaveLength(5);
    expect(result.makes[0]).toEqual({ makeId: 12858, makeName: '#1 ALPINE CUSTOMS' });
  });

  it('fetches and transforms vehicle types', async () => {
    const { client, pool } = buildClient();
    pool
      .intercept({ path: `${BASE_PATH}/GetVehicleTypesForMakeId/474?format=xml`, method: 'GET' })
      .reply(200, fixture('types-multi.xml'));

    const result = await client.fetchVehicleTypes(474);

    expect(result.makeId).toBe(474);
    expect(result.vehicleTypes).toHaveLength(4);
  });

  it('retries a 5xx and succeeds', async () => {
    const { client, pool, delays } = buildClient();
    const path = `${BASE_PATH}/GetVehicleTypesForMakeId/1?format=xml`;

    pool.intercept({ path, method: 'GET' }).reply(503, 'unavailable');
    pool.intercept({ path, method: 'GET' }).reply(200, fixture('types-single.xml'));

    const result = await client.fetchVehicleTypes(1);

    expect(result.vehicleTypes).toHaveLength(1);
    expect(delays).toHaveLength(1);
  });

  it('backs off exponentially, then gives up after maxRetries', async () => {
    const { client, pool, delays, agent } = buildClient();
    const path = `${BASE_PATH}/GetVehicleTypesForMakeId/2?format=xml`;

    pool.intercept({ path, method: 'GET' }).reply(500, 'boom').times(4);

    await expect(client.fetchVehicleTypes(2)).rejects.toThrow(TransientUpstreamError);

    expect(delays).toEqual([125, 250, 500]);
    expect(() => agent.assertNoPendingInterceptors()).not.toThrow();
  });

  it('does not retry a 404 — the payload will not change', async () => {
    const { client, pool, delays } = buildClient();
    const path = `${BASE_PATH}/GetVehicleTypesForMakeId/4?format=xml`;

    pool.intercept({ path, method: 'GET' }).reply(404, 'not found');

    await expect(client.fetchVehicleTypes(4)).rejects.toThrow(PermanentUpstreamError);
    expect(delays).toEqual([]);
  });

  it.each([408, 429])('retries %i despite it being 4xx', async (status) => {
    const { client, pool, delays } = buildClient();
    const path = `${BASE_PATH}/GetVehicleTypesForMakeId/5?format=xml`;

    pool.intercept({ path, method: 'GET' }).reply(status, 'slow down');
    pool.intercept({ path, method: 'GET' }).reply(200, fixture('types-single.xml'));

    await expect(client.fetchVehicleTypes(5)).resolves.toBeDefined();
    expect(delays).toHaveLength(1);
  });

  it('refuses requests once the circuit is open', async () => {
    const breaker = new CircuitBreaker({ failureThreshold: 1, openMs: 60_000 });
    const { client, pool } = buildClient({ breaker });
    const path = `${BASE_PATH}/GetVehicleTypesForMakeId/6?format=xml`;

    pool.intercept({ path, method: 'GET' }).reply(500, 'boom').times(4);
    await expect(client.fetchVehicleTypes(6)).rejects.toThrow(TransientUpstreamError);
    expect(client.circuitState()).toBe('open');

    await expect(client.fetchVehicleTypes(7)).rejects.toThrow(/Circuit open/);
  });

  it.each([
    ['gzip', gzipSync],
    ['deflate', deflateSync],
    ['br', brotliCompressSync],
  ])('decompresses a %s-encoded response', async (encoding, compress) => {
    const { client, pool } = buildClient();
    pool
      .intercept({ path: `${BASE_PATH}/GetVehicleTypesForMakeId/474?format=xml`, method: 'GET' })
      .reply(200, compress(Buffer.from(fixture('types-multi.xml'), 'utf8')), {
        headers: { 'content-encoding': encoding },
      });

    const result = await client.fetchVehicleTypes(474);

    expect(result.vehicleTypes).toHaveLength(4);
  });

  it('surfaces an HTML error page as a parse failure rather than empty data', async () => {
    const { client, pool } = buildClient();
    pool
      .intercept({ path: `${BASE_PATH}/getallmakes?format=XML`, method: 'GET' })
      .reply(200, '<html><body>502 Bad Gateway</body>');

    await expect(client.fetchAllMakes()).rejects.toThrow();
  });
});
