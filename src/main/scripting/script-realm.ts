import { type Context, Script } from 'node:vm';

/** The realm a script runs in, so values given to it behave like its own. */
export interface ScriptRealm {
  /** Parses JSON into objects of the script's realm. */
  parseJson(text: string): unknown;
  /**
   * Turns a promise into one of the script's realm, so the promises a script derives from it are
   * recognized as the script's if it does not handle their rejection.
   */
  promise<T>(promise: Promise<T>): Promise<T>;
}

/** The prototypes of the promises of all script realms, see {@link isScriptPromise}. */
const scriptPromisePrototypes = new WeakSet<object>();

/**
 * Whether a promise was created by a script, e.g. by calling `then()` on a promise of the scripting
 * API. A script that does not handle such a rejection is not an error of the app.
 */
export function isScriptPromise(promise: Promise<unknown>): boolean {
  const prototype: unknown = Object.getPrototypeOf(promise);
  return (
    typeof prototype === 'object' && prototype != null && scriptPromisePrototypes.has(prototype)
  );
}

/**
 * Creates the values given to a script in its realm, so e.g. `instanceof Object` works and the
 * rejections of its promises are recognized, see {@link isScriptPromise}. Created before the script
 * runs, so it cannot replace them.
 */
export function createRealm(context: Context): ScriptRealm {
  const parse: (text: string) => unknown = new Script('JSON.parse').runInContext(context);
  const ContextPromise: PromiseConstructor = new Script('Promise').runInContext(context);
  scriptPromisePrototypes.add(ContextPromise.prototype);
  return {
    parseJson: parse,
    promise: (promise) => new ContextPromise((resolve, reject) => promise.then(resolve, reject)),
  };
}
