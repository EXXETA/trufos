import { describe, expect, it, vi } from 'vitest';
import { readHarEntries } from './har-reader';

/** @returns a stream of the given text, split into chunks of the given size */
function streamOf(text: string, chunkSize = 7): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(text);
  const chunks: Uint8Array[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) chunks.push(bytes.subarray(i, i + chunkSize));
  return ReadableStream.from(chunks);
}

/** @returns the entries read from the given text */
async function read(text: string): Promise<unknown[]> {
  const entries: unknown[] = [];
  await readHarEntries(streamOf(text), (entry) => entries.push(entry));
  return entries;
}

describe('readHarEntries', () => {
  it('emits every entry in order', async () => {
    const text = '{"log":{"version":"1.2","entries":[{"n":1,"s":"a long value"},{"n":2}]}}';

    expect(await read(text)).toEqual([{ n: 1, s: 'a long value' }, { n: 2 }]);
  });

  it('emits entries of a document with whitespace after it', async () => {
    expect(await read('{"log":{"entries":[{"n":1}]}}\n')).toEqual([{ n: 1 }]);
  });

  it.each([
    ['an empty log', '{"log":{"entries":[]}}'],
    ['a JSON file without log.entries', '{"info":{"name":"x"},"item":[{"n":1}]}'],
    ['entries that are not an array', '{"log":{"entries":{"a":{"n":1}}}}'],
  ])('rejects %s', async (_, text) => {
    await expect(read(text)).rejects.toThrow('The file has no entries in log.entries.');
  });

  it('rejects invalid JSON', async () => {
    await expect(read('{"log":{"entries":[{"n":1},{')).rejects.toThrow();
  });

  it('cancels the stream when the JSON is invalid', async () => {
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new TextEncoder().encode('{"log": nope'));
      },
      cancel,
    });

    await expect(readHarEntries(stream, vi.fn())).rejects.toThrow();
    expect(cancel).toHaveBeenCalled();
  });

  it('reads many entries with large responses', async () => {
    const response = { content: { text: 'x'.repeat(10_000) } };
    const entries = Array.from({ length: 2000 }, (_, n) => ({ n, response }));
    let count = 0;

    await readHarEntries(streamOf(JSON.stringify({ log: { entries } }), 65_536), () => count++);

    expect(count).toBe(2000);
  });
});
