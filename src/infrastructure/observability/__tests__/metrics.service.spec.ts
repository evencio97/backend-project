import { buildConfig } from '../../../config/configuration';
import { validateEnv } from '../../../config/env.schema';
import { MetricsService } from '../metrics.service';
import { knownOperations, normaliseOperationName, OTHER_OPERATION } from '../operation-name';

const config = buildConfig(
  validateEnv({ DATABASE_URL: 'postgresql://u:p@localhost:5432/db', METRICS_PREFIX: 'test_' }),
);

describe('MetricsService', () => {
  let metrics: MetricsService;

  beforeEach(() => {
    metrics = new MetricsService(config);
  });

  it('uses buckets sized for the measured upstream, not Prometheus defaults', async () => {
    metrics.upstreamDuration.observe({ endpoint: 'getallmakes' }, 0.6);

    const output = await metrics.metrics();

    expect(output).toContain('le="0.25"');
    expect(output).toContain('le="8"');
    expect(output).toContain('le="15"');
  });

  it('maps circuit states onto a numeric gauge', async () => {
    metrics.recordCircuitState('open');
    expect(await metrics.metrics()).toMatch(/test_vpic_circuit_state 2/);

    metrics.recordCircuitState('half-open');
    expect(await metrics.metrics()).toMatch(/test_vpic_circuit_state 1/);

    metrics.recordCircuitState('closed');
    expect(await metrics.metrics()).toMatch(/test_vpic_circuit_state 0/);
  });

  it('reports completeness from the injected provider', async () => {
    metrics.setCompletenessProvider(() => Promise.resolve({ total: 10, fresh: 4 }));
    expect(await metrics.metrics()).toMatch(/test_data_completeness_ratio 0\.4/);

    metrics.setCompletenessProvider(() => Promise.resolve({ total: 0, fresh: 0 }));
    expect(await metrics.metrics()).toMatch(/test_data_completeness_ratio 1/);
  });

  it('survives a provider failure rather than breaking the scrape', async () => {
    metrics.setCompletenessProvider(() => Promise.reject(new Error('db down')));

    await expect(metrics.metrics()).resolves.toContain('test_data_completeness_ratio');
  });

  it('keeps total series count bounded', async () => {
    for (const outcome of ['fresh', 'cold', 'stale_swr', 'budget_exceeded', 'failed']) {
      metrics.typesResolution.inc({ outcome });
    }
    for (let i = 0; i < 50; i += 1) {
      metrics.upstreamDuration.observe({ endpoint: 'vehicleTypesForMakeId' }, 0.5);
    }

    const series = (await metrics.metrics())
      .split('\n')
      .filter((line) => line !== '' && !line.startsWith('#'));

    expect(series.length).toBeLessThan(120);
  });
});

describe('normaliseOperationName', () => {
  it('keeps known operations', () => {
    for (const name of knownOperations()) {
      expect(normaliseOperationName(name)).toBe(name);
    }
  });

  it('collapses unknown names so clients cannot inflate cardinality', () => {
    expect(normaliseOperationName('')).toBe(OTHER_OPERATION);
    expect(normaliseOperationName(null)).toBe(OTHER_OPERATION);
    expect(normaliseOperationName(undefined)).toBe(OTHER_OPERATION);

    const labels = new Set(
      Array.from({ length: 1000 }, (_, i) => normaliseOperationName(`op_${i}`)),
    );
    expect(labels).toEqual(new Set([OTHER_OPERATION]));
  });
});
