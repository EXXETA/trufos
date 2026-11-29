import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Collection } from 'shim/objects/collection';
import { RequestBodyType, TrufosRequest } from 'shim/objects/request';
import { RequestMethod } from 'shim/objects/request-method';
import { USER_DATA_DIR } from 'main/util/fs-util';
import { PersistenceService } from 'main/persistence/service/persistence-service';
import type { ExportOptions } from 'shim/plugin';

const persistenceService = PersistenceService.instance;

/** The options of an export the user made no choices for. */
export const NO_EXPORT_OPTIONS: ExportOptions = { includeSecrets: false, settings: {} };

export function getExampleCollection(): Collection {
  return {
    id: randomUUID(),
    type: 'collection',
    lastModified: Date.now(),
    title: 'my collection',
    isDefault: false,
    children: [],
    variables: {},
    environments: {},
    dirPath: path.join(USER_DATA_DIR, 'collections', randomUUID()),
  };
}

export function getExampleRequest(parentId: string, title = 'request'): TrufosRequest {
  return {
    id: randomUUID(),
    url: { base: 'https://example.com', query: [] },
    headers: [],
    type: 'request',
    lastModified: Date.now(),
    title,
    draft: false,
    parentId,
    method: RequestMethod.GET,
    body: { type: RequestBodyType.TEXT, mimeType: 'text/plain' },
  };
}

/** Creates and persists a simple collection with one request (with body) via the persistence layer. */
export async function createPersistedCollection() {
  const collection = getExampleCollection();
  const request = getExampleRequest(collection.id, 'my request');
  collection.children.push(request);
  await fs.mkdir(collection.dirPath, { recursive: true });
  await persistenceService.saveCollection(collection, true);
  await persistenceService.saveRequestInfo(request);
  await persistenceService.writeTextBody(request, 'hello world');
  return { collection, request };
}
