import { classifyFreshness, isFresh, stalenessCutoff } from '../freshness';

const TTL = 24 * 60 * 60 * 1000;
const now = new Date('2026-08-09T12:00:00.000Z');
const ago = (ms: number) => new Date(now.getTime() - ms);

describe('classifyFreshness', () => {
  it('is cold when never synced', () => {
    expect(classifyFreshness(null, now, TTL)).toBe('cold');
    expect(classifyFreshness(undefined, now, TTL)).toBe('cold');
  });

  it('is fresh inside the TTL and stale from the boundary onwards', () => {
    // Exclusive boundary keeps this consistent with the sweep's `< cutoff` predicate.
    expect(classifyFreshness(ago(0), now, TTL)).toBe('fresh');
    expect(classifyFreshness(ago(TTL - 1), now, TTL)).toBe('fresh');
    expect(classifyFreshness(ago(TTL), now, TTL)).toBe('stale');
    expect(classifyFreshness(ago(TTL * 3), now, TTL)).toBe('stale');
  });

  it('treats a future timestamp as stale rather than trusting clock skew', () => {
    const future = new Date(now.getTime() + 60_000);

    expect(classifyFreshness(future, now, TTL)).toBe('stale');
  });

  it('exposes a boolean helper consistent with the classifier', () => {
    expect(isFresh(ago(1000), now, TTL)).toBe(true);
    expect(isFresh(null, now, TTL)).toBe(false);
    expect(isFresh(ago(TTL), now, TTL)).toBe(false);
  });
});

describe('stalenessCutoff', () => {
  it('returns a cutoff the classifier agrees with', () => {
    const cutoff = stalenessCutoff(now, TTL);

    expect(cutoff).toEqual(ago(TTL));
    expect(classifyFreshness(new Date(cutoff.getTime() - 1), now, TTL)).toBe('stale');
    expect(classifyFreshness(new Date(cutoff.getTime() + 1), now, TTL)).toBe('fresh');
  });
});
