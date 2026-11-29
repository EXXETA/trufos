import type { Readable } from 'node:stream';

/**
 * Reads a stream as UTF-8 text, unless it is larger than a limit. Stops reading and closes the
 * stream as soon as it has more bytes than the limit, so at most the limit and one chunk are held
 * in memory. A file is best opened with `end: limit` as well, so not even that chunk is read.
 * @param stream the stream to read
 * @param limit the maximum number of bytes of the text
 * @returns the text, or `undefined` if the stream has more bytes than the limit
 */
export async function readTextUpTo(stream: Readable, limit: number): Promise<string | undefined> {
  const chunks: Buffer[] = [];
  let size = 0;
  // leaving the loop early destroys the stream
  for await (const chunk of stream) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    size += bytes.length;
    if (size > limit) return undefined;
    chunks.push(bytes);
  }
  return Buffer.concat(chunks).toString('utf-8');
}
