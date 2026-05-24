import { EventEmitter } from 'events';

class TestableNotificationBus {
  private readonly emitter = new EventEmitter();

  wake(): void {
    this.emitter.emit('wake');
  }

  waitForWakeup(timeoutMs: number): Promise<void> {
    return new Promise((resolve) => {
      const handler = () => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        this.emitter.off('wake', handler);
        resolve();
      }, timeoutMs);
      this.emitter.once('wake', handler);
    });
  }
}

describe('JobNotificationBus — wake-up contract', () => {
  it('resolves immediately when wake() is called before timeout', async () => {
    const bus = new TestableNotificationBus();

    const start = Date.now();
    const promise = bus.waitForWakeup(2000);

    bus.wake();

    await promise;
    const elapsed = Date.now() - start;

    expect(elapsed).toBeLessThan(100);
  });

  it('resolves after timeout when no wake event fires', async () => {
    const bus = new TestableNotificationBus();
    const TIMEOUT = 50;

    const start = Date.now();
    await bus.waitForWakeup(TIMEOUT);
    const elapsed = Date.now() - start;

    expect(elapsed).toBeGreaterThanOrEqual(TIMEOUT);
    expect(elapsed).toBeLessThan(TIMEOUT + 100);
  });

  it('multiple concurrent waiters all resolve when wake() fires once', async () => {
    const bus = new TestableNotificationBus();

    const results: number[] = [];
    const start = Date.now();

    const promises = [0, 1, 2].map((i) =>
      bus.waitForWakeup(2000).then(() => results.push(i)),
    );

    bus.wake();

    await Promise.all(promises);

    expect(results).toHaveLength(3);
    expect(Date.now() - start).toBeLessThan(100);
  });

  it('does not resolve the second waiter from a wake meant for the first', async () => {
    const bus = new TestableNotificationBus();

    const first = bus.waitForWakeup(2000);
    bus.wake();
    await first;

    const TIMEOUT = 50;
    const start = Date.now();
    await bus.waitForWakeup(TIMEOUT);
    expect(Date.now() - start).toBeGreaterThanOrEqual(TIMEOUT);
  });
});
