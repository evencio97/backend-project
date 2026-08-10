import { Inject, Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { CONFIG, type AppConfig } from '../../config/configuration';
import { vehicleTypesDigest } from '../../domain/digest/digest';
import { classifyFreshness, type Freshness } from '../../domain/freshness/freshness';
import { MAKE_REPOSITORY, type MakeRepositoryPort } from '../../domain/ports/make-repository.port';
import { MAKES_SOURCE, type MakesSourcePort } from '../../domain/ports/makes-source.port';
import { MetricsService } from '../../infrastructure/observability/metrics.service';
import { ConcurrencyGovernor } from './concurrency-governor.service';
import { PriorityPool, type JobPriority } from './priority-pool';
import { SingleFlight } from './single-flight';

export type ResolutionOutcome =
  'fresh' | 'stale_swr' | 'cold' | 'budget_exceeded' | 'failed' | 'refreshed';

export interface EnsureTypesOptions {
  readonly now?: Date;
  readonly priority?: JobPriority;

  readonly budget?: number;
  readonly timeoutMs?: number;
  readonly dryRun?: boolean;

  readonly force?: boolean;
  readonly signal?: AbortSignal;
}

export interface EnsureTypesResult {
  readonly outcomes: Map<number, ResolutionOutcome>;
  readonly fetched: number;
  readonly changed: number;
  readonly unchanged: number;
  readonly failed: number;
  readonly budgetExceeded: number;
  readonly failures: { makeId: number; reason: string }[];
}

interface Mutable {
  fetched: number;
  changed: number;
  unchanged: number;
  failed: number;
  budgetExceeded: number;
}

@Injectable()
export class TypesFreshnessService {
  private readonly singleFlight = new SingleFlight<number, boolean>();

  private reportedCoalesced = 0;

  constructor(
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(MAKE_REPOSITORY) private readonly repository: MakeRepositoryPort,
    @Inject(MAKES_SOURCE) private readonly source: MakesSourcePort,
    private readonly pool: PriorityPool,
    private readonly logger: PinoLogger,
    private readonly metrics: MetricsService,
    private readonly governor: ConcurrencyGovernor,
  ) {
    this.logger.setContext(TypesFreshnessService.name);
  }

  get coalescedCount(): number {
    return this.singleFlight.coalesced;
  }

  async ensureFresh(
    makeIds: readonly number[],
    options: EnsureTypesOptions = {},
  ): Promise<EnsureTypesResult> {
    const now = options.now ?? new Date();
    const priority = options.priority ?? 'low';
    const outcomes = new Map<number, ResolutionOutcome>();
    const counts: Mutable = {
      fetched: 0,
      changed: 0,
      unchanged: 0,
      failed: 0,
      budgetExceeded: 0,
    };
    const failures: { makeId: number; reason: string }[] = [];

    if (makeIds.length === 0) {
      return { outcomes, ...counts, failures };
    }

    const states = await this.repository.getTypesState(makeIds);
    const stateById = new Map(states.map((state) => [state.makeId, state]));

    const cold: number[] = [];
    const stale: number[] = [];

    for (const makeId of makeIds) {
      const state = stateById.get(makeId);
      if (state === undefined) {
        continue;
      }

      const freshness: Freshness = options.force
        ? 'stale'
        : classifyFreshness(state.typesSyncedAt, now, this.config.sync.typesTtlMs);

      if (freshness === 'fresh') {
        outcomes.set(makeId, 'fresh');
      } else if (freshness === 'cold') {
        cold.push(makeId);
      } else {
        stale.push(makeId);
      }
    }

    const budget = options.budget ?? Number.POSITIVE_INFINITY;
    const blocking = cold.slice(0, budget);
    const deferred = cold.slice(budget);

    for (const makeId of deferred) {
      outcomes.set(makeId, 'budget_exceeded');
      counts.budgetExceeded += 1;
    }

    await this.resolveAll(
      blocking,
      'cold',
      { ...options, now, priority },
      outcomes,
      counts,
      failures,
    );

    if (stale.length === 0) {
      this.publishMetrics(outcomes);
      return { outcomes, ...counts, failures };
    }

    if (priority === 'high' && options.dryRun !== true) {
      for (const makeId of stale) {
        outcomes.set(makeId, 'stale_swr');
        void this.refresh(makeId, { ...options, now, priority: 'low' }).catch((error: unknown) => {
          this.logger.warn(
            { event: 'background_refresh_failed', makeId, reason: reasonOf(error) },
            'background type refresh failed',
          );
        });
      }
      this.publishMetrics(outcomes);
      return { outcomes, ...counts, failures };
    }

    await this.resolveAll(
      stale,
      'refreshed',
      { ...options, now, priority },
      outcomes,
      counts,
      failures,
    );

    this.publishMetrics(outcomes);
    return { outcomes, ...counts, failures };
  }

  private async resolveAll(
    makeIds: readonly number[],
    successOutcome: ResolutionOutcome,
    options: EnsureTypesOptions & { now: Date; priority: JobPriority },
    outcomes: Map<number, ResolutionOutcome>,
    counts: Mutable,
    failures: { makeId: number; reason: string }[],
  ): Promise<void> {
    await Promise.all(
      makeIds.map((makeId) =>
        this.refresh(makeId, options).then(
          (changed) => {
            outcomes.set(makeId, successOutcome);
            counts.fetched += 1;
            if (changed) {
              counts.changed += 1;
            } else {
              counts.unchanged += 1;
            }
          },
          (error: unknown) => {
            outcomes.set(makeId, 'failed');
            counts.failed += 1;
            failures.push({ makeId, reason: reasonOf(error) });
          },
        ),
      ),
    );
  }

  private publishMetrics(outcomes: Map<number, ResolutionOutcome>): void {
    for (const outcome of outcomes.values()) {
      this.metrics.typesResolution.inc({ outcome });
    }
    this.metrics.singleFlightCoalesced.inc(
      Math.max(0, this.singleFlight.coalesced - this.reportedCoalesced),
    );
    this.reportedCoalesced = this.singleFlight.coalesced;
    this.metrics.poolQueueDepth.set({ priority: 'all' }, this.pool.queued);
  }

  private refresh(
    makeId: number,
    options: EnsureTypesOptions & { now: Date; priority: JobPriority },
  ): Promise<boolean> {
    return this.singleFlight.run(makeId, () =>
      this.pool.run(async () => {
        const stopTimer = this.metrics.onDemandDuration.startTimer();
        const startedAt = Date.now();
        let failed = false;
        try {
          const fetched = await this.source.fetchVehicleTypes(makeId, {
            ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
            ...(options.signal === undefined ? {} : { signal: options.signal }),
          });

          const digest = vehicleTypesDigest(fetched.vehicleTypes);

          if (options.dryRun === true) {
            const state = await this.repository.getTypesState([makeId]);
            return state[0]?.typesDigest !== digest;
          }

          const result = await this.repository.writeVehicleTypes(
            makeId,
            fetched.vehicleTypes,
            digest,
            options.now,
          );

          return result.changed;
        } catch (error) {
          failed = true;
          throw error;
        } finally {
          stopTimer();

          this.governor.record(Date.now() - startedAt, failed);
        }
      }, options.priority),
    );
  }
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
