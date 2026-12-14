import { randomUUID } from 'node:crypto';
import { text } from 'node:stream/consumers';
import { describe, expect, it } from 'vitest';
import { PersistenceService } from 'main/persistence/service/persistence-service';
import { AuthorizationType } from 'shim/objects/auth';
import type { Folder } from 'shim/objects/folder';
import type { ExportedRequest } from 'shim/plugin';
import { ScriptType } from 'shim/scripting';
import { createPersistedCollection, getExampleRequest } from './export.test-helpers';
import { readExportedCollection } from './exported-collection';

const persistenceService = PersistenceService.instance;

/**
 * A collection with a secret variable, a request with auth and a script, and a folder with a secret
 * variable.
 */
async function createCollectionWithSecrets() {
  const { collection, request } = await createPersistedCollection();
  collection.variables = {
    plain: { value: 'visible' },
    token: { value: 's3cr3t', secret: true },
  };
  await persistenceService.saveCollection(collection);
  request.auth = { type: AuthorizationType.BEARER, token: 'request-token' };
  await persistenceService.saveRequestInfo(request);
  await persistenceService.saveScript(request, ScriptType.PRE_REQUEST, 'trufos.log()');

  const folder: Folder = {
    id: randomUUID(),
    parentId: collection.id,
    type: 'folder',
    lastModified: Date.now(),
    title: 'folder',
    variables: { path: { value: '/v1' }, key: { value: 'f0ld3r', secret: true } },
    children: [],
  };
  await persistenceService.saveFolder(folder);
  const nested = getExampleRequest(folder.id, 'nested');
  await persistenceService.saveRequestInfo(nested);
  await persistenceService.writeTextBody(nested, 'nested body');
  return { collection, request, nested };
}

describe('readExportedCollection', () => {
  it('reads the saved collection without secrets', async () => {
    const { collection, request } = await createCollectionWithSecrets();

    const exported = await readExportedCollection(collection.dirPath, false);

    expect(exported.title).toBe(collection.title);
    expect(exported.variables).toEqual({
      plain: { value: 'visible' },
      token: { value: '', secret: true },
    });
    const exportedRequest = exported.children.find(({ id }) => id === request.id);
    const folder = exported.children.find(({ type }) => type === 'folder');
    expect(exportedRequest).toMatchObject({ scripts: { 'pre-request': 'trufos.log()' } });
    expect(exportedRequest).not.toHaveProperty('auth');
    expect(exportedRequest).not.toHaveProperty('draft');
    expect(exportedRequest).not.toHaveProperty('getBodyContent');
    expect(folder).toMatchObject({ type: 'folder', children: [{ title: 'nested', scripts: {} }] });
  });

  it('keeps what carries no secret without the secrets', async () => {
    const { collection, nested } = await createCollectionWithSecrets();
    collection.environments = {
      dev: { variables: { url: { value: 'dev' }, key: { value: 'k3y', secret: true } } },
    };
    await persistenceService.saveCollection(collection);
    nested.auth = { type: AuthorizationType.INHERIT };
    await persistenceService.saveRequestInfo(nested);

    const exported = await readExportedCollection(collection.dirPath, false);

    expect(exported.environments.dev.variables).toEqual({
      url: { value: 'dev' },
      key: { value: '', secret: true },
    });
    expect(exported.children.find(({ type }) => type === 'folder')).toMatchObject({
      variables: { path: { value: '/v1' }, key: { value: '', secret: true } },
      children: [{ auth: { type: AuthorizationType.INHERIT } }],
    });
  });

  it('includes the secrets if asked to', async () => {
    const { collection, request } = await createCollectionWithSecrets();

    const exported = await readExportedCollection(collection.dirPath, true);

    expect(exported.variables.token).toEqual({ value: 's3cr3t', secret: true });
    expect(exported.children.find(({ id }) => id === request.id)).toMatchObject({
      auth: { token: 'request-token' },
    });
    expect(exported.children.find(({ type }) => type === 'folder')).toMatchObject({
      variables: { path: { value: '/v1' }, key: { value: 'f0ld3r', secret: true } },
    });
  });

  it('gives each request its directory and leaves the text body out', async () => {
    const { collection, request } = await createPersistedCollection();

    const [exportedRequest] = (await readExportedCollection(collection.dirPath, false)).children;

    expect(exportedRequest).toMatchObject({ id: request.id, body: { type: 'text' } });
    expect(exportedRequest).not.toHaveProperty('body.text');
    const body = await persistenceService.openSavedTextBody(
      (exportedRequest as ExportedRequest).dirPath
    );
    expect(await text(body!)).toBe('hello world');
  });

  it('returns a new tree on every read', async () => {
    const { collection } = await createPersistedCollection();

    const first = await readExportedCollection(collection.dirPath, false);
    first.title = 'changed';

    expect((await readExportedCollection(collection.dirPath, false)).title).toBe(collection.title);
  });
});
