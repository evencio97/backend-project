import { CircuitBreaker } from '../circuit-breaker';

function makeBreaker(overrides: Partial<{ failureThreshold: number; openMs: number }> = {}) {
  let clock = 0;
  const breaker = new CircuitBreaker({
    failureThreshold: overrides.failureThreshold ?? 3,
    openMs: overrides.openMs ?? 1000,
    now: () => clock,
  });

  return { breaker, advance: (ms: number) => (clock += ms) };
}

describe('CircuitBreaker', () => {
  it('opens after consecutive failures reach the threshold', () => {
    const { breaker } = makeBreaker({ failureThreshold: 3 });

    breaker.recordFailure();
    breaker.recordFailure();
    expect(breaker.currentState()).toBe('closed');

    breaker.recordFailure();
    expect(breaker.currentState()).toBe('open');
    expect(breaker.canAttempt()).toBe(false);
  });

  it('requires failures to be consecutive', () => {
    const { breaker } = makeBreaker({ failureThreshold: 3 });

    breaker.recordFailure();
    breaker.recordFailure();
    breaker.recordSuccess();
    breaker.recordFailure();
    breaker.recordFailure();

    expect(breaker.currentState()).toBe('closed');
  });

  it('stays open until the cooldown elapses', () => {
    const { breaker, advance } = makeBreaker({ failureThreshold: 1, openMs: 1000 });

    breaker.recordFailure();
    advance(999);
    expect(breaker.canAttempt()).toBe(false);

    advance(1);
    expect(breaker.canAttempt()).toBe(true);
    expect(breaker.currentState()).toBe('half-open');
  });

  it('closes when a probe succeeds', () => {
    const { breaker, advance } = makeBreaker({ failureThreshold: 1, openMs: 1000 });

    breaker.recordFailure();
    advance(1000);
    breaker.canAttempt();
    breaker.recordSuccess();

    expect(breaker.currentState()).toBe('closed');
  });

  it('re-opens immediately when a probe fails, without re-counting to the threshold', () => {
    const { breaker, advance } = makeBreaker({ failureThreshold: 3, openMs: 1000 });

    breaker.recordFailure();
    breaker.recordFailure();
    breaker.recordFailure();
    advance(1000);
    breaker.canAttempt();
    expect(breaker.currentState()).toBe('half-open');

    breaker.recordFailure();
    expect(breaker.currentState()).toBe('open');
    expect(breaker.canAttempt()).toBe(false);
  });

  it('restarts the cooldown when a probe fails', () => {
    const { breaker, advance } = makeBreaker({ failureThreshold: 1, openMs: 1000 });

    breaker.recordFailure();
    advance(1000);
    breaker.canAttempt();
    breaker.recordFailure();

    advance(999);
    expect(breaker.canAttempt()).toBe(false);
    advance(1);
    expect(breaker.canAttempt()).toBe(true);
  });
});
