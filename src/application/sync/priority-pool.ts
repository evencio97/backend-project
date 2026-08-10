export type JobPriority = 'high' | 'low';

interface QueuedJob<T = unknown> {
  readonly run: () => Promise<T>;
  readonly resolve: (value: T) => void;
  readonly reject: (reason: unknown) => void;
}

export class PriorityPool {
  private readonly high: QueuedJob[] = [];
  private readonly low: QueuedJob[] = [];
  private active = 0;
  private limit: number;

  constructor(concurrency: number) {
    this.limit = Math.max(1, concurrency);
  }

  run<T>(job: () => Promise<T>, priority: JobPriority = 'low'): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const queue = priority === 'high' ? this.high : this.low;
      queue.push({
        run: job,
        resolve: resolve as (value: unknown) => void,
        reject,
      });
      this.pump();
    });
  }

  setConcurrency(next: number): void {
    this.limit = Math.max(1, next);
    this.pump();
  }

  get concurrency(): number {
    return this.limit;
  }

  get inFlight(): number {
    return this.active;
  }

  get queued(): number {
    return this.high.length + this.low.length;
  }

  get idle(): boolean {
    return this.active === 0 && this.queued === 0;
  }

  private pump(): void {
    while (this.active < this.limit) {
      const job = this.high.shift() ?? this.low.shift();
      if (job === undefined) {
        return;
      }

      this.active += 1;

      void job
        .run()
        .then(job.resolve, job.reject)
        .finally(() => {
          this.active -= 1;
          this.pump();
        });
    }
  }
}
