export type Freshness = 'fresh' | 'stale' | 'cold';

export function classifyFreshness(
  syncedAt: Date | null | undefined,
  now: Date,
  ttlMs: number,
): Freshness {
  if (syncedAt === null || syncedAt === undefined) {
    return 'cold';
  }

  const age = now.getTime() - syncedAt.getTime();

  if (age < 0) {
    return 'stale';
  }

  return age < ttlMs ? 'fresh' : 'stale';
}

export function isFresh(syncedAt: Date | null | undefined, now: Date, ttlMs: number): boolean {
  return classifyFreshness(syncedAt, now, ttlMs) === 'fresh';
}

export function stalenessCutoff(now: Date, ttlMs: number): Date {
  return new Date(now.getTime() - ttlMs);
}
