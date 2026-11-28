import { produce } from 'immer';
import { VariableObject } from 'shim';
import type { CollectionInfo, CollectionModel } from 'shim/collection-model';

/** Where a script sets a variable: in the collection or in an environment by its key. */
export type VariableTarget = { type: 'collection' } | { type: 'environment'; key: string };

/** A variable set by a script, replayed onto the collection once the script finished. */
export interface SetVariableOperation {
  target: VariableTarget;
  name: string;
  value: VariableObject | string;
}

/**
 * The variables a script reads and sets. The script reads the collection with its own writes, which
 * are recorded in order, so they can be replayed onto the latest collection once the script
 * finished, see {@link ScriptVariables.apply}. Once it finished, the script cannot set variables
 * anymore: a callback that runs later, e.g. from a promise it did not await, reads what the script
 * left behind.
 */
export class ScriptVariables {
  private readonly operations: SetVariableOperation[] = [];
  private working: CollectionInfo;
  private finished = false;

  /** The environment the script reads from and writes to by default. */
  public readonly selectedEnvironmentKey?: string;

  /**
   * @param model the model the script runs against
   * @param onRefused called instead of setting a variable once the script finished
   */
  constructor(
    { collection, selectedEnvironmentKey }: CollectionModel,
    private readonly onRefused: () => void
  ) {
    this.working = collection;
    this.selectedEnvironmentKey = selectedEnvironmentKey;
  }

  /** The collection with the variables the script set so far. */
  public get collection(): CollectionInfo {
    return this.working;
  }

  /**
   * Sets a variable. It is applied right away, so an invalid value fails in the script. Once the
   * script finished, the variable is not set and {@link onRefused} is called instead: throwing
   * would turn into an unhandled rejection of the app.
   */
  public set(operation: SetVariableOperation): void {
    if (this.finished) {
      this.onRefused();
      return;
    }
    this.working = ScriptVariables.apply(this.working, [operation]);
    this.operations.push(operation);
  }

  /**
   * Ends the script's access to its variables.
   * @returns the variables the script set, in order. Nothing is added to them anymore.
   */
  public finish(): readonly SetVariableOperation[] {
    this.finished = true;
    return this.operations;
  }

  /**
   * Applies variables set by a script to a collection. Variables of an environment that does not
   * exist are ignored.
   * @returns the changed collection, or the given one if nothing changed
   */
  public static apply(
    collection: CollectionInfo,
    operations: readonly SetVariableOperation[]
  ): CollectionInfo {
    return produce(collection, (draft) => {
      for (const { target, name, value } of operations) {
        const variables =
          target.type === 'collection'
            ? draft.variables
            : draft.environments[target.key]?.variables;
        if (variables != null) variables[name] = mergeVariable(variables[name], value);
      }
    });
  }
}

/** Merges a value set by a script into the variable it replaces. */
function mergeVariable(
  variable: VariableObject | undefined,
  value: string | VariableObject
): VariableObject {
  if (typeof value === 'string') value = { value };
  VariableObject.parse(value); // validate type and required properties
  return { ...variable, ...value };
}
