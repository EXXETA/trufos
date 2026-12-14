import { omit, split } from 'main/util/object-util';
import { Collection } from 'shim/objects/collection';
import { Folder } from 'shim/objects/folder';
import { RequestBodyType, TrufosRequest } from 'shim/objects/request';
import { VariableMap } from 'shim/objects/variables';
import type { CollectionInfo, FolderInfo } from 'shim/collection-model';
import { InfoFile, VERSION, RequestInfoFile, FolderInfoFile, CollectionInfoFile } from './v2-7-0';
import { StateService } from '../state-service';

export {
  VERSION,
  InfoFile,
  CollectionInfoFile,
  FolderInfoFile,
  RequestInfoFile,
  GIT_IGNORE_LINES,
} from './v2-7-0';

/** An object that has an info file of its own. Its children are never written to it. */
export type InfoObject = CollectionInfo | FolderInfo | TrufosRequest;

/**
 * Deep clones the given object and removes any properties that are not allowed in an info file.
 * @param object The object to convert to an info file.
 */
export function toInfoFile(object: InfoObject): InfoFile {
  const { id, title, ...rest } = object;
  const infoFile: InfoObject & { version: typeof VERSION.string } = {
    id,
    title,
    version: VERSION.toString(),
    ...rest,
  }; // this is a shallow copy which has id and title on top of the JSON

  switch (infoFile.type) {
    case 'request': {
      const request = omit(infoFile, 'type', 'lastModified', 'parentId', 'draft');
      if (request.body.type === RequestBodyType.TEXT) delete request.body.text;
      return request;
    }
    case 'collection':
      return omit(infoFile, 'type', 'lastModified', 'isDefault', 'dirPath');
    case 'folder':
      return omit(infoFile, 'type', 'lastModified', 'parentId');
  }
}

export function fromCollectionInfoFile(
  infoFile: CollectionInfoFile,
  lastModified: number,
  dirPath: string,
  children: Collection['children']
): Collection {
  return Object.assign(omit(infoFile, 'version'), {
    type: 'collection' as const,
    lastModified,
    isDefault: StateService.DEFAULT_COLLECTION_DIR === dirPath,
    dirPath,
    children,
  });
}

export function fromFolderInfoFile(
  infoFile: FolderInfoFile,
  lastModified: number,
  parentId: Folder['parentId'],
  children: Folder['children']
): Folder {
  return Object.assign(omit(infoFile, 'version'), {
    type: 'folder' as const,
    lastModified,
    parentId,
    children,
  });
}

export function fromRequestInfoFile(
  infoFile: RequestInfoFile,
  lastModified: number,
  parentId: TrufosRequest['parentId'],
  draft: boolean
): TrufosRequest {
  return Object.assign(omit(infoFile, 'version'), {
    type: 'request' as const,
    lastModified,
    parentId,
    draft,
  });
}

/**
 * Extracts secrets from the given variables map and removes them from the original map.
 * @param variables The variables map to extract secrets from.
 */
function extractSecretsFromMap(variables: VariableMap): VariableMap {
  const secrets: VariableMap = {};
  for (const [key, variable] of Object.entries(variables)) {
    if (variable.secret) {
      secrets[key] = variable;
      delete variables[key];
    }
  }
  return secrets;
}

/** @returns the variables, or undefined if there are none */
function nonEmpty(variables: VariableMap): VariableMap | undefined {
  return Object.keys(variables).length > 0 ? variables : undefined;
}

/**
 * Extracts and removes all secrets from the given trufos object and returns the partial object that
 * contains all removed secrets. It's like splitting the secrets from the object so that it can be saved in plain text.
 * @param object The Trufos object from which to extract secrets. They will be removed from it.
 * @return A partial Trufos object containing the secrets that were removed.
 */
export function extractSecrets(
  object: CollectionInfo
): Pick<CollectionInfo, 'variables' | 'environments'> & Partial<Pick<CollectionInfo, 'auth'>>;
export function extractSecrets(object: FolderInfo): Partial<Pick<FolderInfo, 'auth' | 'variables'>>;
export function extractSecrets(object: InfoObject): Partial<InfoObject>;
export function extractSecrets(object: InfoObject): Partial<InfoObject> {
  switch (object.type) {
    case 'collection':
      return {
        variables: extractSecretsFromMap(object.variables),
        environments: Object.fromEntries(
          Object.entries(object.environments).map(([key, value]) => [
            key,
            {
              variables: extractSecretsFromMap(value.variables),
            },
          ])
        ),
        ...split(object, 'auth'),
      };
    case 'folder': {
      // left out if empty, so a folder without secrets has no secrets file, see saveSecrets()
      const variables = nonEmpty(extractSecretsFromMap(object.variables ?? {}));
      return { ...split(object, 'auth'), ...(variables && { variables }) };
    }
    case 'request':
      return split(object, 'auth');
  }
}
