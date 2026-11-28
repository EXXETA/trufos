import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { raceTimeout } from './time-util';

describe('raceTimeout()', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should resolve with the promise and stop the timer', async () => {
    // Act
    const result = await raceTimeout(Promise.resolve('done'), 1000, () => new Error('too slow'));

    // Assert
    expect(result).toBe('done');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('should reject with the promise and stop the timer', async () => {
    // Act & Assert
    await expect(
      raceTimeout(Promise.reject(new Error('failed')), 1000, () => new Error('too slow'))
    ).rejects.toThrow('failed');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('should reject with the given error once the time is up', async () => {
    // Arrange
    const error = new Error('too slow');
    const racing = raceTimeout(new Promise(() => {}), 1000, () => error);
    const settled = expect(racing).rejects.toBe(error);

    // Act
    await vi.advanceTimersByTimeAsync(1000);

    // Assert
    await settled;
  });
});
