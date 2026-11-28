import type { HttpHeaders } from 'shim/objects/headers';
import type { ScriptHeaders, ScriptRequest, ScriptResponse } from 'shim/scripting';
import type { ScriptRealm } from './script-realm';

/**
 * The request a script runs for, as the network layer describes it. Its body is only read if the
 * script asks for it.
 */
export interface ScriptRequestSource {
  method: string;
  url: string;
  headers: HttpHeaders;
  /**
   * Reads the text body.
   * @returns the body, or undefined if the request has no text body
   * @throws if the body is too large to be read by scripts
   */
  readText(): Promise<string | undefined>;
}

/** The response a post-response script runs for. Its body is only read if the script asks for it. */
export interface ScriptResponseSource {
  status: number;
  statusText: string;
  headers: HttpHeaders;
  /** The duration in milliseconds. */
  duration: number;
  /** The size of the body in bytes. */
  size: number;
  /**
   * Reads the body.
   * @throws if the body is too large to be read by scripts
   */
  readText(): Promise<string>;
}

/** The request and, for post-response scripts, the response a script runs for. */
export interface ScriptHttpSources {
  request: ScriptRequestSource;
  response?: ScriptResponseSource;
}

/** Creates the request a script reads. */
export function createScriptRequest(
  source: ScriptRequestSource,
  realm: ScriptRealm
): ScriptRequest {
  const text = once(() => source.readText());
  const json = async () => {
    const body = await text();
    if (body == null) throw new Error('The request has no text body.');
    return realm.parseJson(body);
  };
  return Object.freeze<ScriptRequest>({
    method: source.method,
    url: source.url,
    headers: toScriptHeaders(source.headers),
    text: () => realm.promise(text()),
    json: () => realm.promise(json()),
  });
}

/** Creates the response a post-response script reads. */
export function createScriptResponse(
  source: ScriptResponseSource,
  realm: ScriptRealm
): ScriptResponse {
  const text = once(() => source.readText());
  return Object.freeze<ScriptResponse>({
    status: source.status,
    statusText: source.statusText,
    headers: toScriptHeaders(source.headers),
    duration: source.duration,
    size: source.size,
    text: () => realm.promise(text()),
    json: () => realm.promise(text().then((body) => realm.parseJson(body))),
  });
}

/**
 * Copies headers into frozen objects, without the ones that have no value. Only a header with more
 * than one value has an array, the way they are received.
 */
function toScriptHeaders(headers: HttpHeaders): ScriptHeaders {
  const result: Record<string, string | readonly string[]> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (value == null || value.length === 0) continue;
    if (!Array.isArray(value)) result[key] = value;
    else result[key] = value.length === 1 ? value[0] : Object.freeze([...value]);
  }
  return Object.freeze(result);
}

/** @returns a function that calls the given one on its first call and returns its result since */
function once<T>(fn: () => Promise<T>): () => Promise<T> {
  let result: Promise<T> | undefined;
  return () => (result ??= fn());
}
