import { describe, expect, it } from 'vitest';
import {
  CollectionInfoFile,
  extractSecrets,
  InfoFile,
  RequestInfoFile,
  toInfoFile,
} from './latest';
import COLLECTION_INFO_FILE from '../../../../../examples/collection/collection.json';
import REQUEST_INFO_FILE from '../../../../../examples/collection/echo/request.json';
import type { CollectionInfo, FolderInfo } from 'shim/collection-model';
import { parseUrl, RequestBodyType, RequestMethod, TrufosRequest } from 'shim';

describe('latest InfoFile schema', async () => {
  it('should accept a valid latest InfoFile', async () => {
    // Act & Assert
    await expect(COLLECTION_INFO_FILE).toBeOfSchemaAsync(CollectionInfoFile);
    await expect(REQUEST_INFO_FILE).toBeOfSchemaAsync(RequestInfoFile);
    await expect(COLLECTION_INFO_FILE).toBeOfSchemaAsync(InfoFile);
    await expect(REQUEST_INFO_FILE).toBeOfSchemaAsync(InfoFile);
  });

  it('should reject an invalid latest InfoFile', async () => {
    // Arrange
    const invalidCollectionInfoFile = structuredClone(COLLECTION_INFO_FILE);
    // @ts-expect-error Invalid type, should be string
    invalidCollectionInfoFile.title = 123;

    // Act & Assert
    await expect(invalidCollectionInfoFile).not.toBeOfSchemaAsync(CollectionInfoFile);
  });
});

describe('toInfoFile', async () => {
  it('should omit correct attributes for requsts', async () => {
    // Arrange
    // @ts-expect-error TrufosRequest object missing optional required fields
    const request: TrufosRequest = {
      id: 'request-id',
      parentId: 'parent-id',
      type: 'request',
      title: 'Request Title',
      url: parseUrl('https://example.com'),
      method: RequestMethod.GET,
      headers: [],
      body: {
        type: RequestBodyType.TEXT,
        mimeType: 'text/plain',
        text: 'Hello, world!',
      },
      draft: false,
    };
    // Act
    const actualInfoFile = toInfoFile(request);
    // Assert
    expect('type' in actualInfoFile).toBe(false);
    expect('parentId' in actualInfoFile).toBe(false);
    expect('draft' in actualInfoFile).toBe(false);
  });

  it('should omit correct attributes for collections', async () => {
    // Arrange
    const request: CollectionInfo = {
      type: 'collection',
      id: 'collection-id',
      title: 'Request Title',
      dirPath: '/path/to/collection',
      lastModified: Date.now(),
      isDefault: true,
      variables: {},
      environments: {},
    };
    // Act
    const actualInfoFile = toInfoFile(request);
    // Assert
    expect('type' in actualInfoFile).toBe(false);
    expect('isDefault' in actualInfoFile).toBe(false);
    expect('dirPath' in actualInfoFile).toBe(false);
  });

  it('should omit correct attributes for folders', async () => {
    // Arrange
    const request: FolderInfo = {
      type: 'folder',
      id: 'folder-id',
      parentId: 'collection-id',
      title: 'Folder Title',
      lastModified: 0,
    };
    // Act
    const actualInfoFile = toInfoFile(request);
    // Assert
    expect('type' in actualInfoFile).toBe(false);
    expect('parentId' in actualInfoFile).toBe(false);
  });
});

describe('extractSecrets', () => {
  const folder = (variables?: FolderInfo['variables']): FolderInfo => ({
    type: 'folder',
    id: 'folder-id',
    parentId: 'collection-id',
    title: 'Folder',
    lastModified: 0,
    variables,
  });

  it('should split the secret variables of a folder', () => {
    // Arrange
    const object = folder({
      host: { value: 'example.com' },
      token: { value: 'secret', secret: true },
    });

    // Act
    const secrets = extractSecrets(object);

    // Assert
    expect(secrets).toEqual({ variables: { token: { value: 'secret', secret: true } } });
    expect(object.variables).toEqual({ host: { value: 'example.com' } });
  });

  it('should return no secrets for a folder without secret variables', () => {
    // Arrange
    const object = folder({ host: { value: 'example.com' } });

    // Act
    const secrets = extractSecrets(object);

    // Assert
    expect(secrets).toEqual({});
    expect(object.variables).toEqual({ host: { value: 'example.com' } });
  });
});
