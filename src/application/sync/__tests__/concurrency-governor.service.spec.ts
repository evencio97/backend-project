import type { PinoLogger } from 'nestjs-pino';
import { buildConfig } from '../../../config/configuration';
import { validateEnv } from '../../../config/env.schema';
import { MetricsService } from '../../../infrastructure/observability/metrics.service';
import { ConcurrencyGovernor } from '../concurrency-governor.service';
import { PriorityPool } from '../priority-pool';

const logged: Record<string, unknown>[] = [];
const logger = {
  setContext: () => undefined,
  info: (payload: Record<string, unknown>) => logged.push(payload),
  warn: () => undefined,
  debug: () => undefined,
  error: () => undefined,
} as unknown as PinoLogger;

const config = buildConfig(
  validateEnv({ DATABASE_URL: 'postgresql://u:p@localhost:5432/db', SYNC_CONCURRENCY: '16' }),
);

beforeEach(() => {
  logged.length = 0;
});

function build(tuning = {}) {
  const pool = new PriorityPool(config.sync.concurrency);
  const metrics = new MetricsService(config);
  const governor = new ConcurrencyGovernor(config, pool, metrics, logger, {
    windowSize: 10,
    latencyThresholdMs: 3000,
    ...tuning,
  });
  return { governor, pool, metrics };
}

const feed = (governor: ConcurrencyGovernor, count: number, ms: number, failed = false) => {
  for (let i = 0; i < count; i += 1) {
    governor.record(ms, failed);
  }
};

describe('ConcurrencyGovernor', () => {
  it('shrinks the shared pool when latency degrades', () => {
    const { governor, pool } = build();

    feed(governor, 10, 9000);

    expect(pool.concurrency).toBe(8);
    expect(governor.concurrency).toBe(8);
  });

  it('shrinks the pool when the failure rate spikes at low latency', () => {
    const { governor, pool } = build();

    feed(governor, 5, 50, true);
    feed(governor, 5, 50, false);

    expect(pool.concurrency).toBe(8);
  });

  it('reports the live limit through the metric, not the static config', async () => {
    const { governor, metrics } = build();

    feed(governor, 10, 9000);

    expect(await metrics.metrics()).toMatch(/vpic_concurrency_limit 8/);
  });

  it('does nothing until a window closes', () => {
    const { governor, pool } = build();

    feed(governor, 9, 9000);

    expect(pool.concurrency).toBe(16);
  });

  it('recovers additively once latency settles', () => {
    const { governor, pool } = build();

    feed(governor, 10, 9000);
    expect(pool.concurrency).toBe(8);

    feed(governor, 10, 100);
    expect(pool.concurrency).toBe(9);
  });

  it('never exceeds the configured ceiling', () => {
    const { governor, pool } = build();

    for (let round = 0; round < 30; round += 1) {
      feed(governor, 10, 50);
    }

    expect(pool.concurrency).toBe(16);
  });

  it('logs the p95 that triggered the decision, not a post-reset zero', () => {
    const { governor } = build();

    feed(governor, 10, 9000);

    const adjustment = logged.find((entry) => entry['event'] === 'concurrency_adjusted');
    expect(adjustment?.['p95Ms']).toBe(9000);
  });

  it('never collapses below its floor', () => {
    const { governor, pool } = build();

    for (let round = 0; round < 20; round += 1) {
      feed(governor, 10, 20_000);
    }

    expect(pool.concurrency).toBeGreaterThanOrEqual(2);
  });
});
