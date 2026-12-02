/**
 * The movable clock of the local runtime and of `createTestApp` (CORE-REQ-008, DEC-0878): real
 * time plus an offset that tests set. It is `c.var.clock` and AUTH's time on those runtimes; on a
 * deployed stage the clock is real time (`SYSTEM_CLOCK`), so this module is never in a cloud bundle.
 * `now()` reads `Date.now()` each time, so the test runner's fake `Date` still governs it in-process.
 * Workers-compatible: no Node APIs.
 */

export interface MovableClock {
  /** The current time, in ms since the epoch: real time plus the offset. */
  now(): number;
  /** Moves the clock forward by `ms` (a finite number, 0 or more). */
  advance(ms: number): void;
  /** Moves the clock to `time` (ms since the epoch, or a `Date`), forward or back; it runs on from there. */
  set(time: number | Date): void;
  /** Back to real time (offset 0). */
  useRealTime(): void;
  /** The current offset from real time, in ms. */
  readonly offset: number;
}

/** `Date`'s range: ±8.64e15 ms from the epoch (ECMAScript time values). */
export const MAX_TIME_MS = 8.64e15;

function finite(value: unknown, what: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${what} must be a finite number of milliseconds, got ${typeof value === "number" ? String(value) : JSON.stringify(value) ?? typeof value}`);
  }
  return value;
}

/** A clock at real time that tests can move. */
export function createMovableClock(): MovableClock {
  let offset = 0;
  return {
    now: () => Date.now() + offset,
    advance(ms) {
      finite(ms, "clock.advance(ms): ms");
      if (ms < 0) throw new Error(`clock.advance(ms) moves the clock forward only (got ${String(ms)}); use clock.set(time) to move it back`);
      if (Date.now() + offset + ms > MAX_TIME_MS) throw new Error(`clock.advance(ms): the clock would pass Date's range (${String(MAX_TIME_MS)} ms)`);
      offset += ms;
    },
    set(time) {
      const ms = time instanceof Date ? time.getTime() : time;
      finite(ms, time instanceof Date ? "clock.set(time): the Date is not valid; time" : "clock.set(time): time");
      if (Math.abs(ms) > MAX_TIME_MS) throw new Error(`clock.set(time): ${String(ms)} is outside Date's range (±${String(MAX_TIME_MS)} ms)`);
      offset = ms - Date.now();
    },
    useRealTime() {
      offset = 0;
    },
    get offset() {
      return offset;
    },
  };
}
