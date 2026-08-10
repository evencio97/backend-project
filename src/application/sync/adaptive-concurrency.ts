export interface AdaptiveConcurrencyOptions {
  readonly initial: number;
  readonly min?: number;
  readonly max?: number;
  readonly latencyThresholdMs?: number;
  readonly failureRateThreshold?: number;
  readonly windowSize?: number;
}

export class AdaptiveConcurrency {
  private readonly min: number;
  private readonly max: number;
  private readonly latencyThresholdMs: number;
  private readonly failureRateThreshold: number;
  private readonly windowSize: number;

  private current: number;
  private latencies: number[] = [];
  private failures = 0;
  private observations = 0;

  constructor(options: AdaptiveConcurrencyOptions) {
    this.current = options.initial;
    this.min = options.min ?? 1;
    this.max = options.max ?? options.initial;
    this.latencyThresholdMs = options.latencyThresholdMs ?? 5_000;
    this.failureRateThreshold = options.failureRateThreshold ?? 0.2;
    this.windowSize = options.windowSize ?? 50;
  }

  get concurrency(): number {
    return this.current;
  }

  record(durationMs: number, failed: boolean): void {
    this.latencies.push(durationMs);
    this.observations += 1;
    if (failed) {
      this.failures += 1;
    }
  }

  evaluate(): number | null {
    if (this.observations < this.windowSize) {
      return null;
    }

    const distressed =
      this.p95() > this.latencyThresholdMs ||
      this.failures / this.observations > this.failureRateThreshold;

    const previous = this.current;
    this.current = distressed
      ? Math.max(this.min, Math.floor(this.current / 2))
      : Math.min(this.max, this.current + 1);

    this.reset();
    return this.current === previous ? null : this.current;
  }

  p95(): number {
    if (this.latencies.length === 0) {
      return 0;
    }
    const sorted = [...this.latencies].sort((a, b) => a - b);
    const index = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));
    return sorted[index] ?? 0;
  }

  private reset(): void {
    this.latencies = [];
    this.failures = 0;
    this.observations = 0;
  }
}
