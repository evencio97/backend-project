export type CircuitState = 'closed' | 'open' | 'half-open';

export interface CircuitBreakerOptions {
  readonly failureThreshold: number;

  readonly openMs: number;

  readonly successThreshold?: number;
  readonly now?: () => number;
}

export class CircuitBreaker {
  private state: CircuitState = 'closed';
  private consecutiveFailures = 0;
  private consecutiveSuccesses = 0;
  private openedAt = 0;

  private readonly failureThreshold: number;
  private readonly openMs: number;
  private readonly successThreshold: number;
  private readonly now: () => number;

  constructor(options: CircuitBreakerOptions) {
    this.failureThreshold = options.failureThreshold;
    this.openMs = options.openMs;
    this.successThreshold = options.successThreshold ?? 1;
    this.now = options.now ?? Date.now;
  }

  canAttempt(): boolean {
    if (this.state === 'open' && this.now() - this.openedAt >= this.openMs) {
      this.state = 'half-open';
      this.consecutiveSuccesses = 0;
    }

    return this.state !== 'open';
  }

  currentState(): CircuitState {
    return this.state;
  }

  recordSuccess(): void {
    this.consecutiveFailures = 0;

    if (this.state === 'half-open') {
      this.consecutiveSuccesses += 1;
      if (this.consecutiveSuccesses >= this.successThreshold) {
        this.state = 'closed';
        this.consecutiveSuccesses = 0;
      }
      return;
    }

    this.state = 'closed';
  }

  recordFailure(): void {
    this.consecutiveSuccesses = 0;

    if (this.state === 'half-open') {
      this.trip();
      return;
    }

    this.consecutiveFailures += 1;
    if (this.consecutiveFailures >= this.failureThreshold) {
      this.trip();
    }
  }

  private trip(): void {
    this.state = 'open';
    this.openedAt = this.now();
    this.consecutiveFailures = 0;
  }
}
