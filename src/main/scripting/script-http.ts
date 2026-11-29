import type { ScriptLog } from 'shim/history';
import type { ScriptRequest, ScriptResponse } from 'shim/scripting';

/** Receives the output of a user script, e.g. its console calls. */
export type ScriptLogger = (log: ScriptLog) => void;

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
