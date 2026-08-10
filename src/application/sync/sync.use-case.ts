import { Inject, Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { CONFIG, type AppConfig } from '../../config/configuration';
import { countRosterDiff, diffRoster, hasChanges } from '../../domain/diff/roster-diff';
import { rosterDigest } from '../../domain/digest/digest';
import { stalenessCutoff } from '../../domain/freshness/freshness';
import { MAKE_REPOSITORY, type MakeRepositoryPort } from '../../domain/ports/make-repository.port';
import { MAKES_SOURCE, type MakesSourcePort } from '../../domain/ports/makes-source.port';
import {
  SYNC_RUN_REPOSITORY,
  type SyncRunCounts,
  type SyncRunRecord,
  type SyncRunRepositoryPort,
  type SyncScopeName,
  type SyncStatusName,
  type SyncTriggerName,
} from '../../domain/ports/sync-run-repository.port';
import { MetricsService } from '../../infrastructure/observability/metrics.service';
import { TypesFreshnessService } from './types-freshness.service';

export interface SyncRequest {
  readonly trigger: SyncTriggerName;
  readonly scope: SyncScopeName;
  readonly dryRun?: boolean;

  readonly force?: boolean;
  readonly makeLimit?: number;
}

type MutableCounts = { -readonly [K in keyof SyncRunCounts]: SyncRunCounts[K] };

@Injectable()
export class SyncUseCase {
  constructor(
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(MAKE_REPOSITORY) private readonly repository: MakeRepositoryPort,
    @Inject(MAKES_SOURCE) private readonly source: MakesSourcePort,
    @Inject(SYNC_RUN_REPOSITORY) private readonly runs: SyncRunRepositoryPort,
    private readonly freshness: TypesFreshnessService,
    private readonly logger: PinoLogger,
    private readonly metrics: MetricsService,
  ) {
    this.logger.setContext(SyncUseCase.name);
  }

  async execute(request: SyncRequest): Promise<SyncRunRecord> {
    const dryRun = request.dryRun === true;
    const previousDigest = await this.runs.lastSuccessfulDigest();

    const runId = await this.runs.open({
      trigger: request.trigger,
      mode: dryRun ? 'DRY_RUN' : 'APPLY',
      scope: request.scope,
      previousMakesDigest: previousDigest,
    });

    this.logger.info(
      { event: 'sync_started', runId, trigger: request.trigger, scope: request.scope, dryRun },
      'sync started',
    );

    this.metrics.sweepInProgress.set(1);
    const counts: SyncRunCounts = {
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
    let digest: string | null = null;
    let rosterChanged: boolean | null = null;
    const details: Record<string, unknown> = {};

    try {
      if (request.scope !== 'TYPES') {
        const roster = await this.syncRoster(request, counts, details);
        digest = roster.digest;
        rosterChanged = roster.changed;
      }

      if (request.scope !== 'ROSTER') {
        await this.sweepTypes(request, counts, details);
      }

      const status = this.resolveStatus(counts);
      const record = await this.runs.close(runId, {
        status,
        makesDigest: digest,
        rosterChanged,
        counts,
        details,
      });

      this.recordRunMetrics(request.trigger, status, counts);

      if (status === 'COMPLETED' || status === 'PARTIAL') {
        this.metrics.sweepLastSuccess.set(Date.now() / 1000);
      }

      this.logger.info(
        { event: 'sync_finished', runId, status, durationMs: record.durationMs, ...counts },
        'sync finished',
      );

      return record;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.recordRunMetrics(request.trigger, 'FAILED', counts);
      this.logger.error({ event: 'sync_failed', runId, reason }, 'sync failed');

      return this.runs.close(runId, {
        status: 'FAILED',
        makesDigest: digest,
        rosterChanged,
        counts,
        error: reason,
        details,
      });
    } finally {
      this.metrics.sweepInProgress.set(0);
    }
  }

  private recordRunMetrics(
    trigger: SyncTriggerName,
    status: SyncStatusName,
    counts: SyncRunCounts,
  ): void {
    this.metrics.syncRuns.inc({ trigger, status });

    this.metrics.sweepProcessed.inc({ result: 'changed' }, counts.typesChanged);
    this.metrics.sweepProcessed.inc({ result: 'unchanged' }, counts.typesUnchanged);
    this.metrics.sweepProcessed.inc({ result: 'failed' }, counts.typesFailed);
    this.metrics.rosterChanges.inc({ result: 'added' }, counts.makesAdded);
    this.metrics.rosterChanges.inc({ result: 'renamed' }, counts.makesRenamed);
    this.metrics.rosterChanges.inc({ result: 'removed' }, counts.makesRemoved);
  }

  private async syncRoster(
    request: SyncRequest,
    counts: MutableCounts,
    details: Record<string, unknown>,
  ): Promise<{ digest: string; changed: boolean }> {
    const fetched = await this.source.fetchAllMakes();
    const digest = rosterDigest(fetched.makes);
    const previous = await this.runs.lastSuccessfulDigest();

    counts.makesTotal = fetched.makes.length;
    counts.skippedEntries += fetched.skipped.length;
    if (fetched.skipped.length > 0) {
      details['skippedSample'] = fetched.skipped.slice(0, 10);
    }

    if (digest === previous && request.force !== true) {
      this.logger.info(
        { event: 'roster_unchanged', digest },
        'roster signature unchanged; skipping roster write',
      );
      counts.makesUnchanged = fetched.makes.length;
      return { digest, changed: false };
    }

    const stored = await this.repository.listRoster();
    const diff = diffRoster(stored, fetched.makes);
    const diffCounts = countRosterDiff(diff);

    counts.makesAdded = diffCounts.added;
    counts.makesRenamed = diffCounts.renamed;
    counts.makesRemoved = diffCounts.removed;
    counts.makesUnchanged = diffCounts.unchanged;

    if (request.dryRun !== true) {
      await this.repository.applyRosterDiff(diff, new Date());
    }

    return { digest, changed: hasChanges(diff) };
  }

  private async sweepTypes(
    request: SyncRequest,
    counts: MutableCounts,
    details: Record<string, unknown>,
  ): Promise<void> {
    const now = new Date();
    const cutoff =
      request.force === true
        ? new Date(now.getTime() + 1)
        : stalenessCutoff(now, this.config.sync.typesTtlMs);

    const limit = request.makeLimit ?? this.config.sync.makeLimit;
    const staleIds = await this.repository.findStaleMakeIds(cutoff, limit);

    if (staleIds.length === 0) {
      this.logger.info({ event: 'sweep_skipped' }, 'no makes need a type refresh');
      return;
    }

    this.logger.info(
      { event: 'sweep_started', pending: staleIds.length, limit: limit ?? null },
      'sweeping vehicle types',
    );

    const result = await this.freshness.ensureFresh(staleIds, {
      now,
      priority: 'low',
      ...(request.dryRun === true ? { dryRun: true } : {}),
      ...(request.force === true ? { force: true } : {}),
    });

    counts.typesFetched = result.fetched;
    counts.typesChanged = result.changed;
    counts.typesUnchanged = result.unchanged;
    counts.typesFailed = result.failed;

    if (result.failures.length === 0) {
      return;
    }

    const retryIds = result.failures.map((failure) => failure.makeId);
    this.logger.info({ event: 'sweep_retry', pending: retryIds.length }, 'retrying failed makes');

    const retry = await this.freshness.ensureFresh(retryIds, {
      now,
      priority: 'low',
      force: true,
      ...(request.dryRun === true ? { dryRun: true } : {}),
    });

    counts.typesFetched += retry.fetched;
    counts.typesChanged += retry.changed;
    counts.typesUnchanged += retry.unchanged;
    counts.typesFailed = retry.failed;

    if (retry.failures.length > 0) {
      details['failedMakes'] = retry.failures.slice(0, 25);
    }
  }

  private resolveStatus(counts: SyncRunCounts): SyncStatusName {
    if (counts.typesFailed === 0) {
      return 'COMPLETED';
    }

    const attempted = counts.typesFetched + counts.typesFailed;
    const failureRate = attempted === 0 ? 1 : counts.typesFailed / attempted;

    return failureRate > this.config.sync.failureThreshold ? 'FAILED' : 'PARTIAL';
  }
}
