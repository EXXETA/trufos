import { describe, expect, it } from 'vitest';
import { Readable } from 'node:stream';
import { readTextUpTo } from './stream-util';

describe('readTextUpTo()', () => {
  it('should read a text of several chunks with a character split between them', async () => {
    // Arrange: "ä" is 0xC3 0xA4 in UTF-8
    const stream = Readable.from([Buffer.from([0x61, 0xc3]), Buffer.from([0xa4, 0x62])]);

    // Act & Assert
    await expect(readTextUpTo(stream, 10)).resolves.toBe('aäb');
  });

  it('should read a text of exactly the limit', async () => {
    await expect(readTextUpTo(Readable.from([Buffer.alloc(10, 'a')]), 10)).resolves.toBe(
      'a'.repeat(10)
    );
  });

  it('should not return a text larger than the limit', async () => {
    await expect(readTextUpTo(Readable.from([Buffer.alloc(11, 'a')]), 10)).resolves.toBeUndefined();
  });

  it('should stop reading once the stream is larger than the limit', async () => {
    // Arrange: a stream opened without a range, of many chunks
    let read = 0;
    async function* chunks() {
      for (let i = 0; i < 100; i++) {
        read++;
        yield Buffer.alloc(4, 'a');
      }
    }
    const stream = Readable.from(chunks(), { objectMode: false, highWaterMark: 1 });

    // Act
    const result = await readTextUpTo(stream, 10);

    // Assert
    expect(result).toBeUndefined();
    expect(read).toBeLessThan(10);
    expect(stream.destroyed).toBe(true);
  });
});
