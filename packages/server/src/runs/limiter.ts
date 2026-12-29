/** The spec's concurrency limits: parallel Claude calls, Apollo calls, browser pages. */
export const CONCURRENCY = { claude: 4, apollo: 2, browser: 1 } as const;
export type Service = keyof typeof CONCURRENCY;

/** A counting semaphore: at most `max` tasks run at once, the rest wait in order. */
export class Semaphore {
  private active = 0;
  private readonly queue: (() => void)[] = [];
  private readonly max: number;

  constructor(max: number) {
    this.max = max;
  }

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.active >= this.max) await new Promise<void>((resolve) => this.queue.push(resolve));
    this.active++;
    try {
      return await task();
    } finally {
      this.active--;
      this.queue.shift()?.();
    }
  }

  get running(): number {
    return this.active;
  }
}

/** One semaphore per outside service, shared by every run. */
export class ServiceLimits {
  private readonly semaphores: Record<Service, Semaphore>;

  constructor(limits: Partial<Record<Service, number>> = {}) {
    const merged = { ...CONCURRENCY, ...limits };
    this.semaphores = {
      claude: new Semaphore(merged.claude),
      apollo: new Semaphore(merged.apollo),
      browser: new Semaphore(merged.browser),
    };
  }

  run<T>(service: Service, task: () => Promise<T>): Promise<T> {
    return this.semaphores[service].run(task);
  }

  running(service: Service): number {
    return this.semaphores[service].running;
  }
}
