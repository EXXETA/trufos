import { JSONParser } from '@streamparser/json';

/**
 * Reads the entries of a HAR file one at a time, so that the file, most of which are response
 * bodies that are not imported, is never in memory as a whole.
 * @param stream the content of the HAR file. It is consumed, or cancelled on an error.
 * @param onEntry called with every element of `log.entries`, in order. The value is not validated.
 * @throws if the file is not JSON, or has no entries in `log.entries`. An empty `entries` array
 * cannot be told apart from a missing one, because the parser would have to keep every entry to
 * emit the array.
 */
export async function readHarEntries(
  stream: ReadableStream<Uint8Array>,
  onEntry: (entry: unknown) => void
): Promise<void> {
  // without keepStack, an emitted entry is not kept in the entries array
  const parser = new JSONParser({
    paths: ['$.log.entries.*'],
    keepStack: false,
    // large response bodies are buffered in chunks instead of in a single growing string
    stringBufferSize: 64 * 1024,
  });
  let entryCount = 0;
  parser.onValue = ({ value, parent }) => {
    // the path also matches the values of an object, which is no valid list of entries
    if (!Array.isArray(parent)) return;
    entryCount++;
    onEntry(value);
  };

  // leaving the loop with an error cancels the stream
  for await (const chunk of stream) parser.write(chunk);
  // the parser ends itself when the root value is complete, and throws if it is ended twice
  if (!parser.isEnded) parser.end();

  if (entryCount === 0) throw new Error('The file has no entries in log.entries.');
}
