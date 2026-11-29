import { performance } from 'node:perf_hooks';

declare type TimeUnit = 'ns' | 'us' | 'ms' | 's';

/**
 * Returns a timestamp that can be used to measure time intervals.
 */
export function getSteadyTimestamp() {
  return performance.now();
}

/**
 * Returns a human-readable string representing the duration between the given timestamp and now.
 * @param timestamp the timestamp to compare to
 * @param unit the unit to return the difference in. Default is "ms".
 * @param precision number of decimal places to include in the output. Default is 2.
 */
export function getDurationStringFromNow(timestamp: number, unit: TimeUnit = 'ms', precision = 2) {
  return `${getDurationFromNow(timestamp, unit).toFixed(precision)}${unit}`;
}

/**
 * Returns the difference between the given timestamp and the current time.
 * @param timestamp the timestamp to compare to
 * @param unit the unit to return the difference in. Default is "ms".
 */
export function getDurationFromNow(timestamp: number, unit = 'ms' as TimeUnit) {
  const diff = performance.now() - timestamp;

  switch (unit) {
    case 'ns':
      return diff * 1e6;
    case 'us':
      return diff * 1e3;
    case 'ms':
      return diff;
    case 's':
      return diff / 1e3;
    default:
      throw new Error(`Unknown unit: ${unit}`);
  }
}

/**
 * Waits for a promise, but not longer than the given time. The promise itself is not stopped.
 * @param promise the promise to wait for
 * @param milliseconds how long to wait at most
 * @param createError creates the error to reject with once the time is up
 * @returns the result of the promise
 */
export async function raceTimeout<T>(
  promise: PromiseLike<T>,
  milliseconds: number,
  createError: () => Error
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(createError()), milliseconds);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
