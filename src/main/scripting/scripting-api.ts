import { z } from 'zod';
import { VariableObject } from 'shim/objects';
import type { ScriptLog } from 'shim/history';
import type {
  ScriptConsole,
  ScriptingContext,
  ScriptRequest,
  ScriptResponse,
  ScriptType,
} from 'shim/scripting';
import type { ScriptLogger } from 'main/network/service/request-recorder';
import type { ScriptHttpSources, ScriptRequestSource, ScriptResponseSource } from './script-http';
import type { ScriptVariables, VariableTarget } from './script-variables';

/** What the scripting API of a script is built from, see {@link createScriptingApi}. */
export interface ScriptApiOptions {
  type: ScriptType;
  log: ScriptLogger;
  variables: ScriptVariables;
  http: ScriptHttpSources;
  version: string;
}

// What a script passes to the API arrives as a copy of any type, so it is validated.
const VariableName = z.string();
const VariableValue = z.union([z.string(), VariableObject]);
const EnvironmentKey = z.string().optional();

/**
 * Creates the globals of a script. The runtime copies them into the script's context, see
 * `ScriptRuntime.expose()`: the script gets frozen copies of the objects, and what it passes to the
 * functions arrives as copies.
 */
export function createScriptingApi({
  type,
  log,
  variables,
  http,
  version,
}: ScriptApiOptions): ScriptingContext {
  const environmentKey = (key: string | undefined) =>
    EnvironmentKey.parse(key) ?? variables.selectedEnvironmentKey;
  const environment = (key: string | undefined) => {
    const target = environmentKey(key);
    return target == null ? undefined : variables.collection.environments[target];
  };
  const setVariable = (target: VariableTarget, name: string, value: string | VariableObject) =>
    variables.set({ target, name: VariableName.parse(name), value: VariableValue.parse(value) });

  return {
    console: createConsole(type, log),

    trufos: {
      version,

      request: createRequest(http.request),

      response: http.response && createResponse(http.response),

      getCollectionVariable: (name) =>
        variables.collection.variables[VariableName.parse(name)]?.value,

      setCollectionVariable: (name, value) => setVariable({ type: 'collection' }, name, value),

      getEnvironmentVariable: (name, key) =>
        environment(key)?.variables[VariableName.parse(name)]?.value,

      // Like reading, writing to an environment that does not exist has no effect. The selected
      // environment is the one when the script started, even if another is selected meanwhile.
      setEnvironmentVariable: (name, value, key) => {
        const target = environmentKey(key);
        if (target != null) setVariable({ type: 'environment', key: target }, name, value);
      },
    },
  };
}

/**
 * Creates the console of a script. Its output only goes to the given logger, e.g. the request
 * history, never to the app log, because scripts commonly log secrets like tokens.
 */
function createConsole(script: ScriptType, log: ScriptLogger): ScriptConsole {
  const forLevel =
    (level: ScriptLog['level']) =>
    (...args: unknown[]) =>
      log({ script, level, args });
  return {
    log: forLevel('info'),
    info: forLevel('info'),
    debug: forLevel('debug'),
    warn: forLevel('warn'),
    error: forLevel('error'),
  };
}

/** Creates the request of a script, which reads its body once. */
function createRequest({ text, ...request }: ScriptRequestSource): ScriptRequest {
  const readText = once(text);
  return {
    ...request,
    text: readText,
    json: async () => {
      const body = await readText();
      if (body === undefined) throw new Error('The request has no text body.');
      return JSON.parse(body);
    },
  };
}

/** Creates the response of a post-response script, see {@link createRequest}. */
function createResponse({ text, ...response }: ScriptResponseSource): ScriptResponse {
  const readText = once(text);
  return {
    ...response,
    text: readText,
    json: async () => JSON.parse(await readText()),
  };
}

/** @returns a function that calls the given one on its first call and returns its result since */
function once<T>(fn: () => Promise<T>): () => Promise<T> {
  let result: Promise<T> | undefined;
  return () => (result ??= fn());
}
