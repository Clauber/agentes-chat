/** Time that is a test's own: it goes to what comes next as soon as there is nothing else to do. */
type Timer = { at: number; run: () => void };
const turns = globalThis.setImmediate;
/** A million of nothing but waiting is a test that would never end. */
const MOST = 1_000_000;

export class Clock {
  now = 0;
  private made = 0;
  private timers = new Map<number, Timer>();
  private awaited = 0;
  private stuck: ((why: Error) => void)[] = [];
  private pumping = false;

  begin() {
    this.now = 100_000;
    this.timers.clear();
  }
  set = (run: (...args: unknown[]) => void, ms = 0, ...args: unknown[]) => {
    this.timers.set(++this.made, { at: this.now + Math.max(0, Number(ms) || 0), run: () => run(...args) });
    return this.made;
  };
  clear = (id?: number) => void this.timers.delete(id ?? 0);

  /** Time goes on until this is done. */
  async until<T>(work: Promise<T>): Promise<T> {
    this.awaited++;
    const { promise, reject } = Promise.withResolvers<never>();
    promise.catch(() => {});
    this.stuck.push(reject);
    void this.pump();
    try {
      return await Promise.race([work, promise]);
    } finally {
      this.awaited--;
      this.stuck = this.stuck.filter((one) => one !== reject);
    }
  }
  private async pump() {
    if (this.pumping) return;
    this.pumping = true;
    for (let idle = 0, steps = 0; this.awaited; steps++) {
      await new Promise((resolve) => turns(resolve));
      if (!this.awaited) break;
      const [id, next] = [...this.timers].reduce<[number, Timer | undefined]>(
        (first, [id, timer]) => (!first[1] || timer.at < first[1].at ? [id, timer] : first),
        [0, undefined],
      );
      idle = next ? 0 : idle + 1;
      if (idle > 50 || steps > MOST)
        for (const fail of this.stuck) fail(new Error("Nothing more was going to happen."));
      if (!next) continue;
      this.timers.delete(id);
      this.now = Math.max(this.now, next.at);
      next.run();
    }
    this.pumping = false;
  }
}
