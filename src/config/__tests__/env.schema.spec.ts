import { validateEnv } from '../env.schema';

const base = { DATABASE_URL: 'postgresql://u:p@localhost:5432/db' };

describe('validateEnv', () => {
  it('applies documented defaults', () => {
    const env = validateEnv({ ...base });

    expect(env.PORT).toBe(3000);
    expect(env.SYNC_CONCURRENCY).toBe(16);
    expect(env.TYPES_TTL_HOURS).toBe(24);
    expect(env.SYNC_SWEEP_ON_STARTUP).toBe(false);
    expect(env.METRICS_PORT).toBe(9464);
  });

  it('coerces numeric and boolean strings', () => {
    const env = validateEnv({ ...base, PORT: '8080', SYNC_LAZY_TYPES: 'false' });

    expect(env.PORT).toBe(8080);
    expect(env.SYNC_LAZY_TYPES).toBe(false);
  });

  it('reports every problem at once rather than one per restart', () => {
    // Out-of-range values fail rather than being silently clamped.
    const act = () => validateEnv({ PORT: 'not-a-number', SYNC_CONCURRENCY: '999' });

    expect(act).toThrow(/DATABASE_URL/);
    expect(act).toThrow(/PORT/);
    expect(act).toThrow(/SYNC_CONCURRENCY/);
  });

  it('refuses to expose the playground in production, and defaults it off', () => {
    const raw = { ...base, NODE_ENV: 'production', GRAPHQL_PLAYGROUND: 'true' };

    expect(() => validateEnv(raw)).toThrow(/playground/i);
    expect(validateEnv({ ...base, NODE_ENV: 'production' }).GRAPHQL_PLAYGROUND).toBe(false);
  });

  it('refuses to bind metrics to the public listener', () => {
    const raw = { ...base, PORT: '9464', METRICS_PORT: '9464' };

    expect(() => validateEnv(raw)).toThrow(/METRICS_PORT/);
  });

  it('rejects a weak admin key rather than accepting a guessable one', () => {
    expect(() => validateEnv({ ...base, ADMIN_API_KEY: 'short' })).toThrow(/ADMIN_API_KEY/);
  });
});
