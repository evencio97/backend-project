import { Inject, Injectable, Optional } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { CONFIG, type AppConfig } from '../../config/configuration';
import { MetricsService } from '../../infrastructure/observability/metrics.service';
import { AdaptiveConcurrency } from './adaptive-concurrency';
import { PriorityPool } from './priority-pool';

export interface GovernorTuning {
  readonly latencyThresholdMs?: number;
  readonly failureRateThreshold?: number;
  readonly windowSize?: number;
  readonly min?: number;
  readonly max?: number;
}

@Injectable()
export class ConcurrencyGovernor {
  private readonly controller: AdaptiveConcurrency;

  constructor(
    @Inject(CONFIG) config: AppConfig,
    private readonly pool: PriorityPool,
    private readonly metrics: MetricsService,
    private readonly logger: PinoLogger,
    @Optional() tuning: GovernorTuning = {},
  ) {
    this.logger.setContext(ConcurrencyGovernor.name);

    this.controller = new AdaptiveConcurrency({
      initial: config.sync.concurrency,
      min: tuning.min ?? Math.max(2, Math.floor(config.sync.concurrency / 8)),

      max: tuning.max ?? config.sync.concurrency,
      latencyThresholdMs: tuning.latencyThresholdMs ?? 3_000,
      failureRateThreshold: tuning.failureRateThreshold ?? 0.2,
      windowSize: tuning.windowSize ?? 50,
    });

    this.metrics.concurrencyLimit.set(config.sync.concurrency);
  }

  record(durationMs: number, failed: boolean): void {
    this.controller.record(durationMs, failed);

    const observedP95 = this.controller.p95();

    const next = this.controller.evaluate();
    if (next === null) {
      return;
    }

    this.pool.setConcurrency(next);
    this.metrics.concurrencyLimit.set(next);
    this.logger.info(
      { event: 'concurrency_adjusted', concurrency: next, p95Ms: Math.round(observedP95) },
      'adaptive concurrency adjusted',
    );
  }

  get concurrency(): number {
    return this.controller.concurrency;
  }
}
