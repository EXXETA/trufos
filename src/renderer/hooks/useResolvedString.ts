import { RendererEventService } from '@/services/event/renderer-event-service';
import { useCollectionStore } from '@/state/collectionStore';
import { useEffect, useState } from 'react';
import { getVariableMaps } from 'shim/collection-model';
import { useShallow } from 'zustand/react/shallow';

const eventService = RendererEventService.instance;

/**
 * Resolves the template variables in the given string. The string is resolved again whenever it or
 * one of the variables it may reference changes.
 *
 * @param ownerId The request, folder or collection whose variables are resolved, see
 * `IEventService.getVariables()`.
 * @param string The string that may contain `{{ someVariable }}` templates.
 * @returns The resolved string, null if it references a variable that is not defined, or undefined
 * while the resolution is still pending.
 */
export function useResolvedString(ownerId: string, string: string): string | null | undefined {
  // the maps keep their identity until they change, so they tell when to resolve again
  const variableMaps = useCollectionStore(useShallow((state) => getVariableMaps(state, ownerId)));
  const [resolvedString, setResolvedString] = useState<string | null>();

  useEffect(() => {
    let obsolete = false;
    eventService
      .resolveVariablesInString(ownerId, string)
      .then((resolvedString) => {
        if (!obsolete) setResolvedString(resolvedString);
      })
      .catch(console.error);

    return () => {
      obsolete = true;
    };
  }, [ownerId, string, variableMaps]);

  return resolvedString;
}
