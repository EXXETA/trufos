import type { HttpHeaders } from 'shim/objects/headers';
import type { ScriptHeaders, ScriptRequest, ScriptResponse } from 'shim/scripting';

/**
 * The request a script runs for, as the network layer provides it: the request of the scripting
 * API without `json()`, which the API adds. Its body is only read if the script asks for it.
 */
export type ScriptRequestSource = Omit<ScriptRequest, 'json'>;

/** The response a post-response script runs for, see {@link ScriptRequestSource}. */
export type ScriptResponseSource = Omit<ScriptResponse, 'json'>;

/** The request and, for post-response scripts, the response a script runs for. */
export interface ScriptHttpSources {
  request: ScriptRequestSource;
  response?: ScriptResponseSource;
}

/**
 * Normalizes headers for scripts: drops the ones without a value, and only a header with more than
 * one value has an array, the way they are received.
 */
export function toScriptHeaders(headers: HttpHeaders): ScriptHeaders {
  const result: Record<string, string | readonly string[]> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (value == null || value.length === 0) continue;
    if (!Array.isArray(value)) result[key] = value;
    else result[key] = value.length === 1 ? value[0] : value;
  }
  return result;
}
