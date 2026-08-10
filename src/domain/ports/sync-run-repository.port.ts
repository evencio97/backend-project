export type SyncTriggerName = 'STARTUP' | 'CRON' | 'MANUAL' | 'ON_DEMAND';
export type SyncModeName = 'APPLY' | 'DRY_RUN';
export type SyncScopeName = 'ROSTER' | 'TYPES' | 'FULL';
export type SyncStatusName = 'RUNNING' | 'COMPLETED' | 'PARTIAL' | 'FAILED';

export interface OpenSyncRunInput {
  readonly trigger: SyncTriggerName;
  readonly mode: SyncModeName;
  readonly scope: SyncScopeName;

  readonly previousMakesDigest: string | null;
}

export interface SyncRunCounts {
  readonly makesTotal: number;
  readonly makesAdded: number;
  readonly makesRenamed: number;
  readonly makesRemoved: number;
  readonly makesUnchanged: number;
  readonly typesFetched: number;
  readonly typesChanged: number;
  readonly typesUnchanged: number;
  readonly typesFailed: number;
  readonly skippedEntries: number;
}

export interface CloseSyncRunInput {
  readonly status: SyncStatusName;
  readonly makesDigest: string | null;
  readonly rosterChanged: boolean | null;
  readonly counts: SyncRunCounts;
  readonly error?: string | null;
  readonly details?: unknown;
}

export interface SyncRunRecord extends SyncRunCounts {
  readonly id: string;
  readonly trigger: SyncTriggerName;
  readonly mode: SyncModeName;
  readonly scope: SyncScopeName;
  readonly status: SyncStatusName;
  readonly startedAt: Date;
  readonly finishedAt: Date | null;
  readonly durationMs: number | null;
  readonly makesDigest: string | null;
  readonly previousMakesDigest: string | null;
  readonly rosterChanged: boolean | null;
  readonly error: string | null;
}

export interface SyncRunRepositoryPort {
  open(input: OpenSyncRunInput): Promise<string>;

  close(runId: string, input: CloseSyncRunInput): Promise<SyncRunRecord>;

  lastSuccessfulDigest(): Promise<string | null>;

  latest(): Promise<SyncRunRecord | null>;

  findById(runId: string): Promise<SyncRunRecord | null>;

  lastSuccessfulAt(): Promise<Date | null>;

  markInterruptedAsFailed(startedBefore: Date): Promise<number>;
}

export const SYNC_RUN_REPOSITORY = Symbol('SYNC_RUN_REPOSITORY');
