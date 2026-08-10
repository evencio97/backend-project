import { PriorityPool } from '../priority-pool';

const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
};

const tick = () => new Promise((resolve) => setImmediate(resolve));

describe('PriorityPool', () => {
  it('never exceeds its concurrency limit', async () => {
    const pool = new PriorityPool(3);
    let active = 0;
    let peak = 0;

    await Promise.all(
      Array.from({ length: 30 }, () =>
        pool.run(async () => {
          active += 1;
          peak = Math.max(peak, active);
          await tick();
          active -= 1;
        }),
      ),
    );

    expect(peak).toBe(3);
    expect(pool.idle).toBe(true);
  });

  it('drains high priority before low', async () => {
    const pool = new PriorityPool(1);
    const blocker = deferred();
    const order: string[] = [];

    const held = pool.run(() => blocker.promise, 'low');

    void pool.run(() => {
      order.push('low-1');
      return Promise.resolve();
    }, 'low');
    void pool.run(() => {
      order.push('low-2');
      return Promise.resolve();
    }, 'low');
    void pool.run(() => {
      order.push('high');
      return Promise.resolve();
    }, 'high');

    blocker.resolve();
    await held;
    await tick();
    await tick();

    expect(order[0]).toBe('high');
  });

  it('delivers a failure only to that job and keeps accepting work', async () => {
    const pool = new PriorityPool(2);

    const failed = pool.run(() => Promise.reject(new Error('nope')));
    const succeeded = pool.run(() => Promise.resolve('fine'));

    await expect(failed).rejects.toThrow('nope');
    await expect(succeeded).resolves.toBe('fine');
    await expect(pool.run(() => Promise.resolve('still works'))).resolves.toBe('still works');
    expect(pool.idle).toBe(true);
  });

  it('widens concurrency at runtime and admits queued work', async () => {
    const pool = new PriorityPool(1);
    let active = 0;
    let peak = 0;
    const gate = deferred();

    const jobs = Array.from({ length: 4 }, () =>
      pool.run(async () => {
        active += 1;
        peak = Math.max(peak, active);
        await gate.promise;
        active -= 1;
      }),
    );

    await tick();
    expect(peak).toBe(1);

    pool.setConcurrency(4);
    await tick();
    expect(peak).toBe(4);

    gate.resolve();
    await Promise.all(jobs);
  });

  it('reports queue depth while saturated', async () => {
    const pool = new PriorityPool(1);
    const gate = deferred();

    const held = pool.run(() => gate.promise);
    void pool.run(() => Promise.resolve());
    void pool.run(() => Promise.resolve());

    expect(pool.inFlight).toBe(1);
    expect(pool.queued).toBe(2);

    gate.resolve();
    await held;
  });
});
