import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  Counter,
  Gauge,
  Histogram,
  Registry,
  collectDefaultMetrics,
  type Registry as PromRegistry,
} from 'prom-client';
import { CONFIG, type AppConfig } from '../../config/configuration';

const UPSTREAM_BUCKETS = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 5, 8, 15];
const GRAPHQL_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5];
const CIRCUIT_STATE_VALUE: Record<string, number> = { closed: 0, 'half-open': 1, open: 2 };

@Injectable()
export class MetricsService implements OnModuleInit {
  readonly registry: PromRegistry;

  readonly upstreamRequests: Counter<'endpoint' | 'outcome'>;
  readonly upstreamDuration: Histogram<'endpoint'>;
  readonly upstreamInFlight: Gauge<string>;
  readonly upstreamRetries: Counter<'reason'>;
  readonly concurrencyLimit: Gauge<string>;
  readonly circuitState: Gauge<string>;
  readonly poolQueueDepth: Gauge<'priority'>;

  readonly typesResolution: Counter<'outcome'>;
  readonly singleFlightCoalesced: Counter<string>;
  readonly onDemandDuration: Histogram<string>;

  readonly sweepProcessed: Counter<'result'>;
  readonly rosterChanges: Counter<'result'>;
  readonly sweepLastSuccess: Gauge<string>;
  readonly sweepInProgress: Gauge<string>;
  readonly syncRuns: Counter<'trigger' | 'status'>;

  readonly graphqlDuration: Histogram<'operation_name' | 'outcome'>;
  readonly graphqlErrors: Counter<'code'>;
  readonly graphqlComplexity: Histogram<string>;

  private readonly completeness: {
    provider: (() => Promise<{ total: number; fresh: number }>) | null;
  } = { provider: null };

  constructor(@Inject(CONFIG) private readonly config: AppConfig) {
    this.registry = new Registry();
    const prefix = config.metrics.prefix;

    this.upstreamRequests = new Counter({
      name: `${prefix}vpic_requests_total`,
      help: 'Upstream vPIC requests by endpoint and outcome.',
      labelNames: ['endpoint', 'outcome'],
      registers: [this.registry],
    });

    this.upstreamDuration = new Histogram({
      name: `${prefix}vpic_request_duration_seconds`,
      help: 'Upstream request latency.',
      labelNames: ['endpoint'],
      buckets: UPSTREAM_BUCKETS,
      registers: [this.registry],
    });

    this.upstreamInFlight = new Gauge({
      name: `${prefix}vpic_inflight_requests`,
      help: 'Upstream requests currently in flight.',
      registers: [this.registry],
    });

    this.upstreamRetries = new Counter({
      name: `${prefix}vpic_retries_total`,
      help: 'Upstream retries by reason.',
      labelNames: ['reason'],
      registers: [this.registry],
    });

    this.concurrencyLimit = new Gauge({
      name: `${prefix}vpic_concurrency_limit`,
      help: 'Current concurrency limit chosen by the adaptive governor.',
      registers: [this.registry],
    });

    this.circuitState = new Gauge({
      name: `${prefix}vpic_circuit_state`,
      help: 'Circuit breaker state: 0 closed, 1 half-open, 2 open.',
      registers: [this.registry],
    });

    this.poolQueueDepth = new Gauge({
      name: `${prefix}pool_queue_depth`,
      help: 'Jobs waiting in the shared worker pool.',
      labelNames: ['priority'],
      registers: [this.registry],
    });

    this.typesResolution = new Counter({
      name: `${prefix}types_resolution_total`,
      help: 'Vehicle type resolutions by outcome (fresh/stale_swr/cold/budget_exceeded/failed).',
      labelNames: ['outcome'],
      registers: [this.registry],
    });

    this.singleFlightCoalesced = new Counter({
      name: `${prefix}types_singleflight_coalesced_total`,
      help: 'Requests served by an in-flight fetch instead of issuing their own.',
      registers: [this.registry],
    });

    this.onDemandDuration = new Histogram({
      name: `${prefix}types_ondemand_duration_seconds`,
      help: 'Latency of on-demand type resolution, as felt by a query.',
      buckets: UPSTREAM_BUCKETS,
      registers: [this.registry],
    });

    this.sweepProcessed = new Counter({
      name: `${prefix}sweep_types_processed_total`,
      help: 'Vehicle-type refreshes processed by sweeps, by result.',
      labelNames: ['result'],
      registers: [this.registry],
    });

    this.rosterChanges = new Counter({
      name: `${prefix}roster_changes_total`,
      help: 'Make roster changes applied, by kind (added/renamed/removed).',
      labelNames: ['result'],
      registers: [this.registry],
    });

    this.sweepLastSuccess = new Gauge({
      name: `${prefix}sweep_last_success_timestamp_seconds`,
      help: 'Unix timestamp of the last successful sync run.',
      registers: [this.registry],
    });

    this.sweepInProgress = new Gauge({
      name: `${prefix}sweep_in_progress`,
      help: '1 while a sync run is active.',
      registers: [this.registry],
    });

    this.syncRuns = new Counter({
      name: `${prefix}sync_runs_total`,
      help: 'Completed sync runs by trigger and status.',
      labelNames: ['trigger', 'status'],
      registers: [this.registry],
    });

    this.graphqlDuration = new Histogram({
      name: `${prefix}graphql_request_duration_seconds`,
      help: 'GraphQL operation latency.',
      labelNames: ['operation_name', 'outcome'],
      buckets: GRAPHQL_BUCKETS,
      registers: [this.registry],
    });

    this.graphqlErrors = new Counter({
      name: `${prefix}graphql_errors_total`,
      help: 'GraphQL errors by machine-readable code.',
      labelNames: ['code'],
      registers: [this.registry],
    });

    this.graphqlComplexity = new Histogram({
      name: `${prefix}graphql_query_complexity`,
      help: 'Scored complexity per operation — tells you whether the ceiling is calibrated.',
      buckets: [1, 10, 50, 100, 250, 500, 1000, 2500, 5000],
      registers: [this.registry],
    });

    this.registerCompletenessGauges(prefix);
  }

  onModuleInit(): void {
    if (!this.config.metrics.enabled) {
      return;
    }

    collectDefaultMetrics({ register: this.registry, prefix: this.config.metrics.prefix });
    this.concurrencyLimit.set(this.config.sync.concurrency);
  }

  setCompletenessProvider(provider: () => Promise<{ total: number; fresh: number }>): void {
    this.completeness.provider = provider;
  }

  recordCircuitState(state: string): void {
    this.circuitState.set(CIRCUIT_STATE_VALUE[state] ?? 0);
  }

  metrics(): Promise<string> {
    return this.registry.metrics();
  }

  get contentType(): string {
    return this.registry.contentType;
  }

  private registerCompletenessGauges(prefix: string): void {
    const completeness = this.completeness;

    new Gauge({
      name: `${prefix}data_completeness_ratio`,
      help: 'Fraction of makes whose vehicle types are within the freshness window.',
      registers: [this.registry],
      async collect() {
        if (completeness.provider === null) {
          return;
        }
        try {
          const { total, fresh } = await completeness.provider();
          this.set(total === 0 ? 1 : fresh / total);
        } catch {}
      },
    });

    new Gauge({
      name: `${prefix}makes_total`,
      help: 'Makes currently stored (excluding soft-deleted).',
      registers: [this.registry],
      async collect() {
        if (completeness.provider === null) {
          return;
        }
        try {
          this.set((await completeness.provider()).total);
        } catch {}
      },
    });
  }
}
