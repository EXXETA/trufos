import { produce } from 'immer';
import type { VariableObject } from 'shim';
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
 * finished, see {@link ScriptVariables.apply}.
 */
export class ScriptVariables {
  private readonly journal: SetVariableOperation[] = [];
  private working: CollectionInfo;

  /** The environment the script reads from and writes to by default. */
  public readonly selectedEnvironmentKey?: string;

  /** @param model the model the script runs against */
  constructor({ collection, selectedEnvironmentKey }: CollectionModel) {
    this.working = collection;
    this.selectedEnvironmentKey = selectedEnvironmentKey;
  }

  /** The variables the script set so far, in order. */
  public get operations(): readonly SetVariableOperation[] {
    return this.journal;
  }

  /** The collection with the variables the script set so far. */
  public get collection(): CollectionInfo {
    return this.working;
  }

  /** Sets a variable to a value the bridge validated. It is applied right away. */
  public set(operation: SetVariableOperation): void {
    this.working = ScriptVariables.apply(this.working, [operation]);
    this.journal.push(operation);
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
  return { ...variable, ...(typeof value === 'string' ? { value } : value) };
}
