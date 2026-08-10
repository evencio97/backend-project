export interface BackoffConfig {
  readonly baseMs: number;
  readonly maxMs: number;
}

export const DEFAULT_BACKOFF: BackoffConfig = { baseMs: 250, maxMs: 10_000 };

export function fullJitterDelay(
  attempt: number,
  config: BackoffConfig = DEFAULT_BACKOFF,
  random: () => number = Math.random,
): number {
  const exponential = config.baseMs * 2 ** Math.max(0, attempt);
  const cap = Math.min(exponential, config.maxMs);
  return Math.floor(random() * cap);
}

export function backoffCap(attempt: number, config: BackoffConfig = DEFAULT_BACKOFF): number {
  return Math.min(config.baseMs * 2 ** Math.max(0, attempt), config.maxMs);
}
