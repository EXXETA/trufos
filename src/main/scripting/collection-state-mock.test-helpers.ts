import { vi } from 'vitest';
import { type CollectionCommand, type CollectionModel, CommandType } from 'shim/collection-model';

/**
 * A stand-in for the collection state service in the tests of the scripting service. It does not
 * import the scripting service, so the mock factories of the tests can import it.
 */
const ref: { model?: CollectionModel } = {};

function model(): CollectionModel {
  if (ref.model == null) throw new Error('No model');
  return ref.model;
}

class CollectionChangedError extends Error {}

// applies the commands at once like the real service, so later scripts see the changes
const apply = vi.fn((command: CollectionCommand): Promise<void> => {
  if (command.type !== CommandType.UPDATE_COLLECTION) return Promise.resolve();
  const { collection } = model();
  const { variables, environments } = command.changes;
  ref.model = {
    ...model(),
    collection: {
      ...collection,
      variables: variables ?? collection.variables,
      environments: environments ?? collection.environments,
    },
  };
  return Promise.resolve();
});

const collectionState = {
  apply,
  read: vi.fn(async <T>(reader: (model: CollectionModel) => T | Promise<T>): Promise<T> =>
    reader(model())
  ),
  applyTo: vi.fn(
    async (
      collectionId: string,
      plan: (model: CollectionModel) => CollectionCommand | undefined
    ): Promise<CollectionModel> => {
      if (model().collection.id !== collectionId) throw new CollectionChangedError();
      const command = plan(model());
      if (command != null) await apply(command);
      return model();
    }
  ),
};

export const mockState = { ref, model, collectionState, CollectionChangedError };

/** The module `main/collection-state/collection-state-service` is replaced with. */
export const collectionStateModule = {
  CollectionStateService: { instance: collectionState },
  CollectionChangedError,
};
