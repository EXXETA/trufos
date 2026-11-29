import { app } from 'electron';
import {
  CollectionChangedError,
  CollectionStateService,
} from 'main/collection-state/collection-state-service';
import { ScriptType } from 'shim';
import { getDurationStringFromNow, getSteadyTimestamp } from 'main/util/time-util';
import type { ScriptLogger } from 'main/network/service/request-recorder';
import type { ScriptHttpSources } from 'main/scripting/script-http';
import { ScriptRuntime, ScriptTimeoutError } from 'main/scripting/quickjs-engine';
import { createScriptingApi } from 'main/scripting/scripting-api';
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

/** The memory a script may allocate, in bytes. A 5 MB body parsed as JSON needs several times that. */
const SCRIPT_MEMORY_LIMIT = 128 * 1024 * 1024;

/** The stack a script may use, in bytes, see `ScriptRuntimeOptions.stackSize`. */
const SCRIPT_STACK_SIZE = 256 * 1024;

/**
 * Thrown if another collection was opened before or while a script ran, see
 * {@link ScriptingService.executeScript}. A pre-request script stops its request, while the
 * response of a post-response script is kept.
 */
export class ScriptCollectionChangedError extends CollectionChangedError {
  /**
   * @param type the type of the script
   * @param change whether the collection was opened before the script, so it was `not-run`, or
   * while it ran, so its variables were `discarded`
   */
  constructor(type: ScriptType, change: 'not-run' | 'discarded') {
    const script =
      change === 'not-run'
        ? `Another collection was opened meanwhile, so the ${type} script was not run.`
        : `Another collection was opened while the ${type} script ran, so its variables were not saved.`;
    const request =
      type === ScriptType.PRE_REQUEST ? 'The request was not sent.' : 'The response is kept.';
    super(`${script} ${request}`);
    Reflect.setPrototypeOf(this, ScriptCollectionChangedError.prototype);
    this.name = ScriptCollectionChangedError.name;
  }
}

/** A script to run, see {@link ScriptingService.executeScript}. */
export interface ScriptRun {
  /** The source code of the script. */
  code: string;
  /** The type of the script, used to label its console output. */
  type: ScriptType;
  /** Receives the console output and errors of the script. */
  log: ScriptLogger;
  /** The model of the collection the script belongs to. */
  model: CollectionModel;
  /** The request and, for post-response scripts, the response the script runs for. */
  http: ScriptHttpSources;
}

/**
 * Service for executing user-provided scripts. Each script runs in a QuickJS runtime of its own,
 * with the scripting API and no access to Node, Electron or the app.
 */
export class ScriptingService {
  public static readonly instance = new ScriptingService();

  /** @param timeoutMs how long a script may run, including what it awaits */
  constructor(private readonly timeoutMs = SCRIPT_TIMEOUT_SECONDS * 1000) {}

  /**
   * Executes a user script. It may use `await` at its top level. The script runs against the
   * collection as it is when it starts. The variables it sets are applied with one
   * `updateCollection` command once it finished, onto the collection as it is then, so the
   * collection can be changed while the script waits. The variables are written to disk before
   * this resolves; a failure to write them is only logged.
   * @returns the latest model after the script ran, or the given one if its variables could not be
   * written
   * @throws a {@link ScriptCollectionChangedError} if another collection was opened before the
   * script, as the script would read and change the variables of that collection, or while it ran,
   * so its variables are discarded
   */
  public async executeScript(run: ScriptRun): Promise<CollectionModel> {
    const { type, model } = run;
    const current = await collectionState.read((current) => current);
    if (current.collection.id !== model.collection.id) {
      throw new ScriptCollectionChangedError(type, 'not-run');
    }
    const operations = await this.runScript({ ...run, model: current });

    try {
      // also without variables to apply, so the caller gets the model as it is now
      return await collectionState.applyTo(model.collection.id, (latest) =>
        ScriptingService.toCommand(latest.collection, operations)
      );
    } catch (err) {
      if (err instanceof CollectionChangedError) {
        throw new ScriptCollectionChangedError(type, 'discarded');
      }
      logger.error('Failed to apply the variables changed by a script:', err);
      return model;
    }
  }

  /**
   * Runs a script in a QuickJS runtime of its own against the collection of the given model, until
   * it settles or its deadline passes, and reports its error to the script log.
   * @returns the variables the script set, in order
   */
  private async runScript({
    code,
    type,
    log,
    model,
    http,
  }: ScriptRun): Promise<readonly SetVariableOperation[]> {
    const variables = new ScriptVariables(model);
    const runtime = await ScriptRuntime.create({
      timeoutMs: this.timeoutMs,
      memoryLimit: SCRIPT_MEMORY_LIMIT,
      stackSize: SCRIPT_STACK_SIZE,
    });
    const started = getSteadyTimestamp();
    try {
      runtime.expose(createScriptingApi({ type, log, variables, http, version: app.getVersion() }));
      await runtime.run(code, `${type}.js`);
      logger.debug(`Script executed successfully after ${getDurationStringFromNow(started)}`);
    } catch (error) {
      logger.info(`Script execution failed with ${errorName(error)}`);
      // a timeout is reported by its message only, as its stack is that of the app, not the script
      const reported = error instanceof ScriptTimeoutError ? error.message : error;
      log({ script: type, level: 'error', args: [reported] });
    } finally {
      runtime.dispose();
    }
    return variables.operations;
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

/**
 * The app log only gets the error type: the message may contain values used by the script. Errors
 * of the script are host errors copied out of the engine, or any value the script threw.
 */
function errorName(error: unknown) {
  if (typeof error === 'object' && error != null && 'name' in error) return String(error.name);
  return typeof error;
}
