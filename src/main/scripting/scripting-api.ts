import { z } from 'zod';
import { VariableObject } from 'shim/objects';
import type { ScriptLog } from 'shim/history';
import type { ScriptConsole, ScriptingContext, ScriptType } from 'shim/scripting';
import type { ScriptLogger } from 'main/network/service/request-recorder';
import type { ScriptHttpSources } from './script-http';
import type { ScriptVariables, VariableTarget } from './script-variables';

/** What the scripting API of a script is built from, see {@link createScriptingApi}. */
export interface ScriptApiOptions {
  type: ScriptType;
  log: ScriptLogger;
  variables: ScriptVariables;
  http: ScriptHttpSources;
  version: string;
}

/**
 * The scripting API as the host implements it. What a script passes arrives as a copy of any type,
 * so every parameter is `unknown` and validated.
 */
export type HostApi<T> = T extends (...args: infer A) => infer R
  ? (...args: { [K in keyof A]: unknown }) => R
  : T extends object
    ? { readonly [K in keyof T]: HostApi<T[K]> }
    : T;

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
}: ScriptApiOptions): HostApi<ScriptingContext> {
  const environmentKey = (key: unknown) =>
    EnvironmentKey.parse(key) ?? variables.selectedEnvironmentKey;
  const environment = (key: unknown) => {
    const target = environmentKey(key);
    return target == null ? undefined : variables.collection.environments[target];
  };
  const setVariable = (target: VariableTarget, name: unknown, value: unknown) =>
    variables.set({ target, name: VariableName.parse(name), value: VariableValue.parse(value) });

  return {
    console: createConsole(type, log),

    trufos: {
      version,

      request: { ...http.request, ...readBodyOnce(http.request.text) },

      response: http.response && { ...http.response, ...readBodyOnce(http.response.text) },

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

/**
 * Creates `text()` and `json()` of a request or response, which read its body once.
 * @param text reads the body, or resolves with `undefined` if the request has no text body
 */
function readBodyOnce<T extends string | undefined>(
  text: () => Promise<T>
): { text(): Promise<T>; json(): Promise<unknown> } {
  const readText = once(text);
  return {
    text: readText,
    json: async () => {
      const body = await readText();
      if (body === undefined) throw new Error('The request has no text body.');
      return JSON.parse(body);
    },
  };
}

/** @returns a function that calls the given one on its first call and returns its result since */
function once<T>(fn: () => Promise<T>): () => Promise<T> {
  let result: Promise<T> | undefined;
  return () => (result ??= fn());
}
