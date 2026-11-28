import { app } from 'electron';
import {
  CollectionChangedError,
  CollectionStateService,
} from 'main/collection-state/collection-state-service';
import { createContext, Script } from 'node:vm';
import { ScriptConsole, ScriptingContext, ScriptType, VariableObject } from 'shim';
import { getDurationStringFromNow, getSteadyTimestamp, raceTimeout } from 'main/util/time-util';
import type { ScriptLogger } from 'main/network/service/request-recorder';
import { ScriptLog } from 'shim/history';
import {
  createScriptRequest,
  createScriptResponse,
  type ScriptHttpSources,
} from 'main/scripting/script-http';
import { createRealm, type ScriptRealm } from 'main/scripting/script-realm';
import { type SetVariableOperation, ScriptVariables } from 'main/scripting/script-variables';
import {
  CollectionChanges,
  CollectionCommand,
  CollectionInfo,
  CollectionModel,
  CommandType,
} from 'shim/collection-model';

const collectionState = CollectionStateService.instance;

const SCRIPT_TIMEOUT_SECONDS = 5;

/**
 * Why a script was affected by another collection being opened: it was opened before the script
 * ran, so the script was `not-run`, or while it ran, so its variables were `variables-discarded`.
 */
export type ScriptCollectionChange = 'not-run' | 'variables-discarded';

/**
 * Thrown if another collection was opened before or while a script ran, see
 * {@link ScriptingService.executeScript}. The caller words what this means for its own context,
 * e.g. whether a request was sent, by its {@link reason}.
 */
export class ScriptCollectionChangedError extends CollectionChangedError {
  constructor(public readonly reason: ScriptCollectionChange) {
    super('Another collection was opened before or while the script ran.');
    Reflect.setPrototypeOf(this, ScriptCollectionChangedError.prototype);
    this.name = ScriptCollectionChangedError.name;
  }
}

/**
 * Service for executing user-provided scripts in an isolated VM context.
 * Scripts run in a Node.js vm context with access to the scripting API.
 */
export class ScriptingService {
  public static readonly instance = new ScriptingService();

  /**
   * Creates the scripting API.
   * @param variables the variables the script reads and sets
   * @param http the request and response the script runs for
   * @param realm the realm of the script, which the request and response are adapted to
   */
  private createApi(
    script: ScriptType,
    log: ScriptLogger,
    variables: ScriptVariables,
    http: ScriptHttpSources,
    realm: ScriptRealm
  ): ScriptingContext {
    const { selectedEnvironmentKey } = variables;
    return {
      console: ScriptingService.createConsole(script, log),

      trufos: Object.freeze({
        version: app.getVersion(),

        request: createScriptRequest(http.request, realm),

        response: http.response && createScriptResponse(http.response, realm),

        getCollectionVariable: (name: string) => variables.collection.variables[name]?.value,

        setCollectionVariable: (name: string, value: string | VariableObject) =>
          variables.set({ target: { type: 'collection' }, name, value }),

        getEnvironmentVariable: (name: string, environment = selectedEnvironmentKey) =>
          environment == null
            ? undefined
            : variables.collection.environments[environment]?.variables[name]?.value,

        // Like reading, writing to an environment that does not exist has no effect. The selected
        // environment is the one when the script started, even if another is selected meanwhile.
        setEnvironmentVariable: (
          name: string,
          value: string | VariableObject,
          environment = selectedEnvironmentKey
        ) => {
          if (environment == null) return;
          variables.set({ target: { type: 'environment', key: environment }, name, value });
        },
      }),
    };
  }

  /**
   * Creates the console of a script. Its output only goes to the given logger, e.g. the request
   * history, never to the app log, because scripts commonly log secrets like tokens.
   */
  private static createConsole(script: ScriptType, log: ScriptLogger): ScriptConsole {
    const forLevel =
      (level: ScriptLog['level']) =>
      (...args: unknown[]) =>
        log({ script, level, args });
    return Object.freeze({
      log: forLevel('info'),
      info: forLevel('info'),
      debug: forLevel('debug'),
      warn: forLevel('warn'),
      error: forLevel('error'),
    });
  }

  /**
   * Executes a user script. It may use `await` at its top level. The script runs against the
   * collection as it is when it starts. The variables it sets are applied with one
   * `updateCollection` command once it finished, onto the collection as it is then, so the
   * collection can be changed while the script waits. The variables are written to disk before
   * this resolves; a failure to write them is only logged.
   * @param code the source code of the script
   * @param type the type of the script, used to label its console output
   * @param log receives the console output and errors of the script
   * @param model the model of the collection the script belongs to
   * @param http the request and, for post-response scripts, the response the script runs for
   * @returns the latest model after the script ran, or the given one if the script did not compile
   * or its variables could not be written
   * @throws a {@link ScriptCollectionChangedError} if another collection was opened: `not-run` if
   * it was opened before the script, as the script would read and change the variables of that
   * collection, or `variables-discarded` if it was opened while the script ran
   */
  public async executeScript(
    code: string,
    type: ScriptType,
    log: ScriptLogger,
    model: CollectionModel,
    http: ScriptHttpSources
  ): Promise<CollectionModel> {
    let script: Script;
    try {
      const now = getSteadyTimestamp();
      // the line offset keeps the line numbers of errors those of the code
      script = new Script(`(async () => {\n${code}\n})()`, { lineOffset: -1 });
      logger.debug(`Script compiled successfully after ${getDurationStringFromNow(now)}`);
    } catch (err) {
      logger.info(`Script compilation failed with ${errorName(err)}`);
      log({ script: type, level: 'error', args: [err] });
      return model;
    }

    const current = await collectionState.read((current) => current);
    if (current.collection.id !== model.collection.id) {
      throw new ScriptCollectionChangedError('not-run');
    }
    const operations = await this.runScript(script, type, log, current, http);

    try {
      // also without variables to apply, so the caller gets the model as it is now
      return await collectionState.applyTo(model.collection.id, (latest) =>
        ScriptingService.toCommand(latest.collection, operations)
      );
    } catch (err) {
      if (err instanceof CollectionChangedError) {
        throw new ScriptCollectionChangedError('variables-discarded');
      }
      logger.error('Failed to apply the variables changed by a script:', err);
      return model;
    }
  }

  /**
   * Runs a compiled script against the collection of the given model until it settles or times
   * out.
   * @returns the variables the script set, in order
   */
  private async runScript(
    script: Script,
    type: ScriptType,
    log: ScriptLogger,
    model: CollectionModel,
    http: ScriptHttpSources
  ): Promise<readonly SetVariableOperation[]> {
    const variables = new ScriptVariables(model, () =>
      log({
        script: type,
        level: 'error',
        args: [
          'The variables cannot be changed anymore, as the script has finished. Callbacks that run after the script, e.g. from a promise it did not await, are not supported.',
        ],
      })
    );
    try {
      const context = createContext({}, { name: 'Trufos Scripting Context' });
      const realm = createRealm(context);
      const api = this.createApi(type, log, variables, http, realm);
      // like the rest of the API, its globals cannot be replaced or deleted
      for (const [name, value] of Object.entries(api)) {
        Object.defineProperty(context, name, { value, enumerable: true });
      }
      const now = getSteadyTimestamp();
      // One deadline for the whole script. The vm timeout interrupts the synchronous part of the
      // script only. Waiting for the rest ends at the deadline as well, but code that runs after an
      // `await` cannot be interrupted: an endless loop there blocks the main process, as in a
      // promise callback before.
      const deadline = now + SCRIPT_TIMEOUT_SECONDS * 1000;
      const execution: Promise<unknown> = script.runInContext(context, {
        timeout: SCRIPT_TIMEOUT_SECONDS * 1000,
      });
      await raceTimeout(
        execution,
        Math.max(0, deadline - getSteadyTimestamp()),
        () => new ScriptTimeoutError()
      );
      logger.debug(`Script executed successfully after ${getDurationStringFromNow(now)}`);
    } catch (err) {
      logger.info(`Script execution failed with ${errorName(err)}`);
      // a timeout is reported by its message only, as its stack is that of the app, not the script
      log({
        script: type,
        level: 'error',
        args: [err instanceof ScriptTimeoutError ? err.message : err],
      });
    }
    return variables.finish();
  }

  /**
   * Plans the command that applies the variables a script set to the latest model.
   * @returns the command, or undefined if nothing changes
   */
  private static toCommand(
    collection: CollectionInfo,
    operations: readonly SetVariableOperation[]
  ): CollectionCommand | undefined {
    const changed = ScriptVariables.apply(collection, operations);
    if (changed === collection) return undefined;

    const changes: CollectionChanges = {};
    if (changed.variables !== collection.variables) changes.variables = changed.variables;
    if (changed.environments !== collection.environments) {
      changes.environments = changed.environments;
    }
    return { type: CommandType.UPDATE_COLLECTION, changes };
  }
}

/** Thrown when waiting for a script ends because it did not finish in time. */
class ScriptTimeoutError extends Error {
  constructor() {
    super(`The script did not finish within ${SCRIPT_TIMEOUT_SECONDS} seconds.`);
    this.name = ScriptTimeoutError.name;
  }
}

/**
 * The app log only gets the error type: the message may contain values used by the script. Errors
 * thrown by the script come from the VM's realm, so `instanceof Error` does not work for them.
 */
function errorName(error: unknown) {
  if (typeof error === 'object' && error != null && 'name' in error) return String(error.name);
  return typeof error;
}
