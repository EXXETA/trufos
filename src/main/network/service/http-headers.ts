import type { SentHeader } from 'shim/collection-model';

/** Headers as undici sends them: by lower-case key, with all values of a key. */
export type GroupedHeaders = Record<string, string[]>;

/** Groups the headers by their lower-case key. Headers without value are set by undici. */
export function groupHeaders(sentHeaders: SentHeader[]): GroupedHeaders {
  const headers: GroupedHeaders = {};
  for (const { key, value } of sentHeaders) {
    if (value == null) continue;
    const lowerCaseKey = key.toLowerCase();
    if (!Reflect.has(headers, lowerCaseKey)) headers[lowerCaseKey] = [];
    headers[lowerCaseKey].push(value);
  }
  return headers;
}
