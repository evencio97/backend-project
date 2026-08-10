import { SingleFlight } from '../single-flight';

const deferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

describe('SingleFlight', () => {
  it('collapses concurrent calls for the same key onto one execution', async () => {
    const flight = new SingleFlight<number, string>();
    const gate = deferred<string>();
    let calls = 0;

    const run = () => {
      calls += 1;
      return gate.promise;
    };

    const results = Promise.all(Array.from({ length: 50 }, () => flight.run(1, run)));
    gate.resolve('value');

    await expect(results).resolves.toEqual(Array.from({ length: 50 }, () => 'value'));
    expect(calls).toBe(1);
    expect(flight.coalesced).toBe(49);
  });

  it('does not collapse different keys', async () => {
    const flight = new SingleFlight<number, number>();
    let calls = 0;

    await Promise.all([1, 2, 3].map((key) => flight.run(key, () => Promise.resolve(++calls))));

    expect(calls).toBe(3);
    expect(flight.coalesced).toBe(0);
  });

  it('propagates a rejection to every joined caller', async () => {
    const flight = new SingleFlight<string, number>();
    const gate = deferred<number>();

    const a = flight.run('k', () => gate.promise);
    const b = flight.run('k', () => gate.promise);
    gate.reject(new Error('upstream down'));

    await expect(a).rejects.toThrow('upstream down');
    await expect(b).rejects.toThrow('upstream down');
  });

  it('does not cache a failure — the next call retries', async () => {
    const flight = new SingleFlight<string, string>();
    let calls = 0;

    await expect(
      flight.run('k', () => {
        calls += 1;
        return Promise.reject(new Error('boom'));
      }),
    ).rejects.toThrow('boom');

    await expect(flight.run('k', () => Promise.resolve('recovered'))).resolves.toBe('recovered');
    expect(calls).toBe(1);
    expect(flight.size).toBe(0);
  });
});
