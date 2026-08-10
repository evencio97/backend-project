export class SingleFlight<K, V> {
  private readonly inFlight = new Map<K, Promise<V>>();
  private coalescedCount = 0;

  run(key: K, fn: () => Promise<V>): Promise<V> {
    const existing = this.inFlight.get(key);
    if (existing !== undefined) {
      this.coalescedCount += 1;
      return existing;
    }

    const promise = fn().finally(() => {
      this.inFlight.delete(key);
    });

    this.inFlight.set(key, promise);
    return promise;
  }

  get coalesced(): number {
    return this.coalescedCount;
  }

  get size(): number {
    return this.inFlight.size;
  }
}
