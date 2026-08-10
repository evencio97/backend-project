import { backoffCap, fullJitterDelay, type BackoffConfig } from '../backoff';

const config: BackoffConfig = { baseMs: 250, maxMs: 10_000 };

describe('fullJitterDelay', () => {
  it('grows exponentially in its upper bound, then caps', () => {
    expect(backoffCap(0, config)).toBe(250);
    expect(backoffCap(1, config)).toBe(500);
    expect(backoffCap(2, config)).toBe(1000);
    expect(backoffCap(3, config)).toBe(2000);
    expect(backoffCap(20, config)).toBe(10_000);
  });

  it('spreads delay across the whole window rather than clustering at the cap', () => {
    expect(fullJitterDelay(3, config, () => 0)).toBe(0);
    expect(fullJitterDelay(3, config, () => 0.5)).toBe(1000);
    expect(fullJitterDelay(3, config, () => 0.999)).toBe(1998);
  });

  it('never exceeds the cap for its attempt', () => {
    for (let attempt = 0; attempt < 12; attempt += 1) {
      for (const r of [0, 0.25, 0.5, 0.75, 0.9999]) {
        const delay = fullJitterDelay(attempt, config, () => r);
        expect(delay).toBeGreaterThanOrEqual(0);
        expect(delay).toBeLessThanOrEqual(backoffCap(attempt, config));
      }
    }
  });
});
