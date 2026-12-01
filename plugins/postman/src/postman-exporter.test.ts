import fs from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import {
  AuthorizationType,
  Collection,
  type ExportedCollection,
  type ExportedFolder,
  type ExportedRequest,
  type ExportWarning,
  OAuth1Method,
  OAuth1SignatureMethod,
  OAuth2ClientAuthenticationMethod,
  OAuth2Method,
  OAuth2PKCECodeChallengeMethod,
  type PluginBodies,
  type PluginCollectionReader,
  type PluginFileSystem,
  type PluginLogger,
  RequestBodyType,
  RequestMethod,
  TrufosRequest,
} from 'shim/plugin';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { PostmanExporter } from './postman-exporter';
import type {
  PostmanCollection,
  PostmanFolder,
  PostmanItem,
  PostmanRequestItem,
} from './postman-format';
import { PostmanImporter } from './postman-importer';

const log: PluginLogger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const fileSystem: PluginFileSystem = {
  readdir: fs.readdir,
  stat: fs.stat,
  mkdir: fs.mkdir,
  readFile: fs.readFile,
  writeFile: fs.writeFile,
};

let tmp: string;
beforeAll(async () => {
  tmp = await fs.mkdtemp(path.join(tmpdir(), 'postman-export-test-'));
});
afterAll(() => fs.rm(tmp, { recursive: true, force: true }));

let targetPath: string;
beforeEach(async () => {
  targetPath = path.join(await fs.mkdtemp(path.join(tmp, 'export-')), 'collection.json');
  textBodies.clear();
});

/** The text bodies of the requests, by the directory of the request. */
const textBodies = new Map<string, string>();

const bodies: PluginBodies = {
  async openRequestBody(requestDirPath) {
    const text = textBodies.get(requestDirPath);
    return text === undefined ? undefined : new Blob([text]).stream();
  },
};

function getCollection(children: ExportedCollection['children'] = []): ExportedCollection {
  return {
    id: 'collection',
    type: 'collection',
    title: 'My Collection',
    dirPath: '/collections/my-collection',
    lastModified: 0,
    variables: {},
    environments: {},
    children,
  };
}

function getRequest(title: string, overrides: Partial<ExportedRequest> = {}): ExportedRequest {
  return {
    id: title,
    parentId: 'collection',
    type: 'request',
    title,
    lastModified: 0,
    url: { base: 'https://api.example.com', query: [] },
    method: RequestMethod.GET,
    headers: [],
    body: { type: RequestBodyType.NONE },
    dirPath: `/collections/my-collection/${title}`,
    scripts: {},
    ...overrides,
  };
}

function getFolder(
  title: string,
  children: ExportedFolder['children'],
  overrides: Partial<ExportedFolder> = {}
): ExportedFolder {
  return {
    id: title,
    parentId: 'collection',
    type: 'folder',
    title,
    lastModified: 0,
    children,
    ...overrides,
  };
}

/** Exports the collection to the target file and returns the warnings of the export. */
async function exportCollection(collection: ExportedCollection, includeSecrets = false) {
  const reader: PluginCollectionReader = { read: vi.fn(async () => collection) };
  const warnings: ExportWarning[] = [];
  await new PostmanExporter(log, fileSystem, reader, bodies).exportCollection(
    collection.dirPath,
    targetPath,
    { includeSecrets, settings: {} },
    (warning) => warnings.push(warning)
  );
  return { warnings, reader };
}

/** Reads the exported collection. Its shape is what the test expects, so it is not validated. */
async function readExport(): Promise<PostmanCollection> {
  return JSON.parse(await fs.readFile(targetPath, 'utf8'));
}

function isFolder(item: PostmanItem): item is PostmanFolder {
  return 'item' in item;
}

/** @returns the request at the given position of the exported collection */
async function readRequest(index = 0): Promise<PostmanRequestItem> {
  const item = (await readExport()).item[index];
  if (isFolder(item)) throw new Error(`Item ${index} is a folder`);
  return item;
}

/** Exports a collection with the request and returns the exported request. */
async function exportRequest(request: ExportedRequest) {
  const { warnings } = await exportCollection(getCollection([request]));
  return { request: await readRequest(), warnings };
}

describe('PostmanExporter', () => {
  it('writes a Postman v2.1 collection and keeps the order of the items', async () => {
    const collection = getCollection([
      getRequest('Second'),
      getFolder('Folder', [getRequest('Inner')]),
      getRequest('First'),
    ]);

    const { warnings, reader } = await exportCollection(collection);

    expect(reader.read).toHaveBeenCalledWith(collection.dirPath, { includeSecrets: false });
    const exported = await readExport();
    expect(exported.info).toEqual({
      _postman_id: 'collection',
      name: 'My Collection',
      schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
    });
    expect(exported.item).toMatchObject([
      { id: 'Second', name: 'Second' },
      { id: 'Folder', name: 'Folder', item: [{ id: 'Inner', name: 'Inner' }] },
      { id: 'First', name: 'First' },
    ]);
    expect(warnings).toEqual([]);
  });

  it('writes the method, URL, query parameters and headers of a request', async () => {
    const { request } = await exportRequest(
      getRequest('Search', {
        method: RequestMethod.POST,
        url: {
          base: 'https://api.example.com:8443/users/search',
          query: [
            { key: 'q', value: 'john', isActive: true },
            { key: 'debug', isActive: false },
            { key: '', value: 'empty row', isActive: true },
          ],
        },
        headers: [
          { key: 'Accept', value: 'application/json', isActive: true },
          { key: 'X-Off', value: 'off', isActive: false },
          { key: ' ', value: 'empty row', isActive: true },
        ],
      })
    );

    expect(request.request.method).toBe('POST');
    expect(request.request.url).toEqual({
      raw: 'https://api.example.com:8443/users/search?q=john',
      protocol: 'https',
      host: ['api', 'example', 'com'],
      port: '8443',
      path: ['users', 'search'],
      query: [
        { key: 'q', value: 'john' },
        { key: 'debug', value: null, disabled: true },
      ],
    });
    expect(request.request.header).toEqual([
      { key: 'Accept', value: 'application/json' },
      { key: 'X-Off', value: 'off', disabled: true },
    ]);
  });

  it('keeps variables in the URL', async () => {
    const { request } = await exportRequest(
      getRequest('Variables', { url: { base: '{{baseUrl}}/users/{{id}}', query: [] } })
    );

    expect(request.request.url).toMatchObject({
      raw: '{{baseUrl}}/users/{{id}}',
      host: ['{{baseUrl}}'],
      path: ['users', '{{id}}'],
    });
  });

  describe('headers', () => {
    it('copies the headers of the collection and its folders into the requests', async () => {
      const collection = getCollection([
        getFolder(
          'Folder',
          [
            getRequest('Request', {
              headers: [{ key: 'x-request', value: 'request', isActive: true }],
            }),
          ],
          {
            headers: [
              { key: 'X-Folder', value: 'folder', isActive: true },
              { key: 'x-collection', value: 'folder wins', isActive: true },
              { key: 'X-Request', value: 'request wins', isActive: true },
              { key: 'X-Inactive', value: 'not inherited', isActive: false },
            ],
          }
        ),
        getRequest('Outside'),
      ]);
      collection.headers = [
        { key: 'X-Collection', value: 'collection', isActive: true },
        { key: 'X-Root', value: 'root', isActive: true },
      ];

      await exportCollection(collection);

      const [folder, outside] = (await readExport()).item;
      expect(isFolder(folder) && folder.item[0]).toMatchObject({
        request: {
          header: [
            { key: 'X-Root', value: 'root' },
            { key: 'X-Folder', value: 'folder' },
            { key: 'x-collection', value: 'folder wins' },
            { key: 'x-request', value: 'request' },
          ],
        },
      });
      expect(outside).toMatchObject({
        request: {
          header: [
            { key: 'X-Collection', value: 'collection' },
            { key: 'X-Root', value: 'root' },
          ],
        },
      });
    });

    it('leaves out the inherited headers a request disables', async () => {
      const collection = getCollection([
        getRequest('Request', { disabledHeaders: ['x-collection'] }),
      ]);
      collection.headers = [{ key: 'X-Collection', value: 'collection', isActive: true }];

      const { warnings } = await exportCollection(collection);

      expect((await readRequest()).request.header).toEqual([]);
      expect(warnings).toEqual([]);
    });

    it('warns that Postman sends the automatic headers a request disables', async () => {
      const { warnings } = await exportRequest(
        getRequest('Request', { disabledHeaders: ['user-agent', 'content-type'] })
      );

      expect(warnings).toEqual([
        {
          itemName: 'Request',
          itemType: 'request',
          message: expect.stringContaining('(content-type, user-agent)'),
        },
      ]);
    });

    it('warns about a disabled automatic header that is inherited as well', async () => {
      const request = getRequest('Request', {
        body: { type: RequestBodyType.TEXT, mimeType: 'application/json' },
        disabledHeaders: ['content-type'],
      });
      const collection = getCollection([request]);
      collection.headers = [{ key: 'Content-Type', value: 'application/xml', isActive: true }];

      const { warnings } = await exportCollection(collection);

      // Trufos sends neither header, Postman sends the one of the body
      expect((await readRequest()).request.header).toEqual([]);
      expect(warnings).toEqual([
        {
          itemName: 'Request',
          itemType: 'request',
          message: expect.stringContaining('(content-type)'),
        },
      ]);
    });
  });

  describe('bodies', () => {
    it.each([
      ['application/json', 'json'],
      ['application/xml', 'xml'],
      ['text/html', 'html'],
      ['application/javascript', 'javascript'],
      ['text/plain', 'text'],
    ])('writes a %s text body as a raw %s body', async (mimeType, language) => {
      const request = getRequest('Text', { body: { type: RequestBodyType.TEXT, mimeType } });
      textBodies.set(request.dirPath, 'content');

      const { request: exported } = await exportRequest(request);

      expect(exported.request.body).toEqual({
        mode: 'raw',
        raw: 'content',
        options: { raw: { language } },
      });
      expect(exported.request.header).toEqual([]);
    });

    it('sends the MIME type of a text body that Postman would not send for it', async () => {
      const request = getRequest('Text', {
        body: { type: RequestBodyType.TEXT, mimeType: 'application/vnd.api+json; charset=utf-8' },
      });
      textBodies.set(request.dirPath, '{}');

      const { request: exported } = await exportRequest(request);

      expect(exported.request.body).toMatchObject({ options: { raw: { language: 'json' } } });
      expect(exported.request.header).toEqual([
        { key: 'Content-Type', value: 'application/vnd.api+json; charset=utf-8' },
      ]);
    });

    it('keeps the Content-Type header of the request', async () => {
      const request = getRequest('Text', {
        headers: [{ key: 'content-type', value: 'text/csv', isActive: true }],
        body: { type: RequestBodyType.TEXT, mimeType: 'application/x-ndjson' },
      });

      const { request: exported } = await exportRequest(request);

      expect(exported.request.body).toEqual({
        mode: 'raw',
        raw: '',
        options: { raw: { language: 'text' } },
      });
      expect(exported.request.header).toEqual([{ key: 'content-type', value: 'text/csv' }]);
    });

    it('writes form data', async () => {
      const { request } = await exportRequest(
        getRequest('Form', {
          body: {
            type: RequestBodyType.FORM_DATA,
            fields: [
              {
                key: 'name',
                isActive: true,
                value: { type: RequestBodyType.TEXT, text: 'John', mimeType: 'text/plain' },
              },
              {
                key: 'meta',
                isActive: false,
                value: { type: RequestBodyType.TEXT, mimeType: 'application/json' },
              },
              {
                key: 'avatar',
                isActive: true,
                value: { type: RequestBodyType.FILE, filePath: '/a.png', mimeType: 'image/png' },
              },
              { key: 'empty', isActive: true, value: { type: RequestBodyType.FILE } },
            ],
          },
        })
      );

      expect(request.request.body).toEqual({
        mode: 'formdata',
        formdata: [
          { key: 'name', type: 'text', value: 'John' },
          {
            key: 'meta',
            type: 'text',
            value: '',
            contentType: 'application/json',
            disabled: true,
          },
          { key: 'avatar', type: 'file', src: '/a.png', contentType: 'image/png' },
          { key: 'empty', type: 'file' },
        ],
      });
      expect(request.request.header).toEqual([]);
    });

    it('writes a file body with its MIME type', async () => {
      const { request } = await exportRequest(
        getRequest('File', {
          body: { type: RequestBodyType.FILE, filePath: '/data.bin', mimeType: 'image/png' },
        })
      );

      expect(request.request.body).toEqual({ mode: 'file', file: { src: '/data.bin' } });
      expect(request.request.header).toEqual([{ key: 'Content-Type', value: 'image/png' }]);
    });

    it('writes no body', async () => {
      const { request } = await exportRequest(getRequest('None'));

      expect(request.request.body).toBeUndefined();
    });
  });

  describe('auth', () => {
    it.each([
      [
        'bearer',
        { type: AuthorizationType.BEARER, token: 'token' } as const,
        { type: 'bearer', bearer: [{ key: 'token', value: 'token', type: 'string' }] },
      ],
      [
        'basic',
        { type: AuthorizationType.BASIC, username: 'user', password: 'pass' } as const,
        {
          type: 'basic',
          basic: [
            { key: 'username', value: 'user', type: 'string' },
            { key: 'password', value: 'pass', type: 'string' },
          ],
        },
      ],
      [
        'digest',
        { type: AuthorizationType.DIGEST, username: 'user', password: 'pass' } as const,
        {
          type: 'digest',
          digest: [
            { key: 'username', value: 'user', type: 'string' },
            { key: 'password', value: 'pass', type: 'string' },
          ],
        },
      ],
    ])('writes %s auth', async (_, auth, expected) => {
      const { request } = await exportRequest(getRequest('Auth', { auth }));

      expect(request.request.auth).toEqual(expected);
    });

    it('writes noauth for a request without auth, as Postman inherits otherwise', async () => {
      const { request } = await exportRequest(getRequest('Auth'));

      expect(request.request.auth).toEqual({ type: 'noauth' });
    });

    it('writes no auth for a request that inherits it', async () => {
      const { request } = await exportRequest(
        getRequest('Auth', { auth: { type: AuthorizationType.INHERIT } })
      );

      expect(request.request.auth).toBeUndefined();
    });

    it('writes OAuth 2.0 client credentials', async () => {
      const { request, warnings } = await exportRequest(
        getRequest('Auth', {
          auth: {
            type: AuthorizationType.OAUTH2,
            method: OAuth2Method.CLIENT_CREDENTIALS,
            issuerUrl: '',
            tokenUrl: 'https://auth.example.com/token',
            clientId: 'client',
            clientSecret: 'secret',
            scope: 'read',
            clientAuthenticationMethod: OAuth2ClientAuthenticationMethod.REQUEST_BODY,
          },
        })
      );

      expect(request.request.auth).toEqual({
        type: 'oauth2',
        oauth2: [
          { key: 'accessTokenUrl', value: 'https://auth.example.com/token', type: 'string' },
          { key: 'clientId', value: 'client', type: 'string' },
          { key: 'clientSecret', value: 'secret', type: 'string' },
          { key: 'scope', value: 'read', type: 'string' },
          { key: 'client_authentication', value: 'body', type: 'string' },
          { key: 'addTokenTo', value: 'header', type: 'string' },
          { key: 'grant_type', value: 'client_credentials', type: 'string' },
        ],
      });
      expect(warnings).toEqual([]);
    });

    it('writes OAuth 2.0 authorization code with PKCE and warns about the issuer', async () => {
      const { request, warnings } = await exportRequest(
        getRequest('Auth', {
          auth: {
            type: AuthorizationType.OAUTH2,
            method: OAuth2Method.AUTHORIZATION_CODE_PKCE,
            issuerUrl: 'https://auth.example.com',
            tokenUrl: 'https://auth.example.com/token',
            authorizationUrl: 'https://auth.example.com/authorize',
            callbackUrl: 'http://localhost/callback',
            clientId: 'client',
            clientSecret: '',
            scope: '',
            state: 'state',
            clientAuthenticationMethod: OAuth2ClientAuthenticationMethod.BASIC_AUTH,
            codeChallengeMethod: OAuth2PKCECodeChallengeMethod.PLAIN,
            codeVerifier: 'verifier',
          },
        })
      );

      expect(request.request.auth).toMatchObject({
        type: 'oauth2',
        oauth2: expect.arrayContaining([
          { key: 'grant_type', value: 'authorization_code_with_pkce', type: 'string' },
          { key: 'authUrl', value: 'https://auth.example.com/authorize', type: 'string' },
          { key: 'redirect_uri', value: 'http://localhost/callback', type: 'string' },
          { key: 'client_authentication', value: 'header', type: 'string' },
          { key: 'state', value: 'state', type: 'string' },
          { key: 'challengeAlgorithm', value: 'plain', type: 'string' },
          { key: 'code_verifier', value: 'verifier', type: 'string' },
        ]),
      });
      expect(warnings).toEqual([
        {
          itemName: 'Auth',
          itemType: 'request',
          message: expect.stringContaining('issuer URL'),
        },
      ]);
    });

    it('writes OAuth 1.0 with an existing token', async () => {
      const { request, warnings } = await exportRequest(
        getRequest('Auth', {
          auth: {
            type: AuthorizationType.OAUTH1,
            method: OAuth1Method.EXISTING_TOKEN,
            consumerKey: 'key',
            consumerSecret: 'secret',
            signatureMethod: OAuth1SignatureMethod.HMAC_SHA256,
            realm: 'realm',
            token: 'token',
            tokenSecret: 'token-secret',
          },
        })
      );

      expect(request.request.auth).toEqual({
        type: 'oauth1',
        oauth1: [
          { key: 'consumerKey', value: 'key', type: 'string' },
          { key: 'consumerSecret', value: 'secret', type: 'string' },
          { key: 'signatureMethod', value: 'HMAC-SHA256', type: 'string' },
          { key: 'realm', value: 'realm', type: 'string' },
          { key: 'version', value: '1.0', type: 'string' },
          { key: 'addParamsToHeader', value: true, type: 'boolean' },
          { key: 'token', value: 'token', type: 'string' },
          { key: 'tokenSecret', value: 'token-secret', type: 'string' },
        ],
      });
      expect(warnings).toEqual([]);
    });

    it('warns that Postman cannot obtain an OAuth 1.0 token through a browser login', async () => {
      const { request, warnings } = await exportRequest(
        getRequest('Auth', {
          auth: {
            type: AuthorizationType.OAUTH1,
            method: OAuth1Method.AUTHORIZATION,
            consumerKey: 'key',
            consumerSecret: 'secret',
            signatureMethod: OAuth1SignatureMethod.HMAC_SHA1,
            requestTokenUrl: 'https://example.com/request',
            authorizationUrl: 'https://example.com/authorize',
            accessTokenUrl: 'https://example.com/access',
            callbackUrl: 'http://localhost/callback',
          },
        })
      );

      expect(request.request.auth).toMatchObject({
        type: 'oauth1',
        oauth1: expect.arrayContaining([
          { key: 'callback', value: 'http://localhost/callback', type: 'string' },
        ]),
      });
      expect(warnings).toEqual([
        {
          itemName: 'Auth',
          itemType: 'request',
          message: expect.stringContaining('browser login'),
        },
      ]);
    });

    it('writes the auth of the collection and its folders', async () => {
      const collection = getCollection([
        getFolder('With auth', [], {
          auth: { type: AuthorizationType.BEARER, token: 'folder' },
        }),
        getFolder('Without auth', []),
      ]);
      collection.auth = { type: AuthorizationType.BEARER, token: 'collection' };

      await exportCollection(collection);

      const exported = await readExport();
      expect(exported.auth).toEqual({
        type: 'bearer',
        bearer: [{ key: 'token', value: 'collection', type: 'string' }],
      });
      expect(exported.item[0]).toMatchObject({
        auth: { type: 'bearer', bearer: [{ key: 'token', value: 'folder', type: 'string' }] },
      });
      expect(exported.item[1]).not.toHaveProperty('auth');
    });

    it('lets the collection send no auth without one', async () => {
      await exportCollection(getCollection());

      expect(await readExport()).not.toHaveProperty('auth');
    });
  });

  it('writes the variables with their descriptions', async () => {
    const collection = getCollection();
    collection.variables = {
      baseUrl: { value: 'https://example.com', description: 'The API' },
      // without the secrets, the reader keeps a secret variable with an empty value
      token: { value: '', secret: true },
    };

    const { warnings } = await exportCollection(collection);

    expect((await readExport()).variable).toEqual([
      { key: 'baseUrl', value: 'https://example.com', type: 'string', description: 'The API' },
      { key: 'token', value: '', type: 'string' },
    ]);
    expect(warnings).toEqual([]);
  });

  it('reads the secrets if they are exported', async () => {
    const { reader } = await exportCollection(getCollection(), true);

    expect(reader.read).toHaveBeenCalledWith(expect.any(String), { includeSecrets: true });
  });

  it('comments the scripts out', async () => {
    const { request, warnings } = await exportRequest(
      getRequest('Scripts', {
        scripts: {
          'pre-request': "trufos.setCollectionVariable('a', '1');\n\nconsole.log('done');",
          'post-response': 'console.log(response.status);',
        },
      })
    );

    expect(request.event).toEqual([
      {
        listen: 'prerequest',
        script: {
          type: 'text/javascript',
          exec: [
            expect.stringMatching(/^\/\/ Exported from Trufos/),
            "// trufos.setCollectionVariable('a', '1');",
            '//',
            "// console.log('done');",
          ],
        },
      },
      {
        listen: 'test',
        script: {
          type: 'text/javascript',
          exec: [
            expect.stringMatching(/^\/\/ Exported from Trufos/),
            '// console.log(response.status);',
          ],
        },
      },
    ]);
    expect(warnings).toEqual([]);
  });

  it('writes no events for a request without scripts', async () => {
    const { request } = await exportRequest(
      getRequest('No scripts', { scripts: { 'pre-request': '  \n' } })
    );

    expect(request).not.toHaveProperty('event');
  });

  it('leaves out the environments without a warning', async () => {
    const collection = getCollection();
    collection.environments = {
      dev: { variables: {} },
      prod: { variables: {} },
    };

    const { warnings } = await exportCollection(collection);

    expect(warnings).toEqual([]);
  });

  it('warns about the client certificate', async () => {
    const collection = getCollection();
    collection.clientCertificate = { certPath: '/cert.pem' };

    const { warnings } = await exportCollection(collection);

    expect(warnings).toEqual([
      {
        itemName: 'My Collection',
        itemType: 'collection',
        message: expect.stringContaining('client certificate'),
      },
    ]);
  });

  it('exports a collection that the Postman importer reads back', async () => {
    const request = getRequest('Create', {
      method: RequestMethod.POST,
      url: {
        base: '{{baseUrl}}/users',
        query: [
          { key: 'dry', value: 'true', isActive: true },
          { key: 'debug', isActive: false },
        ],
      },
      headers: [{ key: 'Accept', value: 'application/json', isActive: true }],
      body: { type: RequestBodyType.TEXT, mimeType: 'application/json' },
      auth: { type: AuthorizationType.INHERIT },
    });
    textBodies.set(request.dirPath, '{"name": "John"}');
    const upload = getRequest('Upload', {
      method: RequestMethod.PUT,
      body: {
        type: RequestBodyType.FORM_DATA,
        fields: [
          {
            key: 'name',
            isActive: false,
            value: { type: RequestBodyType.TEXT, text: 'John', mimeType: 'text/plain' },
          },
          {
            key: 'avatar',
            isActive: true,
            value: { type: RequestBodyType.FILE, filePath: '/a.png', mimeType: 'image/png' },
          },
        ],
      },
      auth: {
        type: AuthorizationType.OAUTH1,
        method: OAuth1Method.EXISTING_TOKEN,
        consumerKey: 'key',
        consumerSecret: 'secret',
        signatureMethod: OAuth1SignatureMethod.PLAINTEXT,
        token: 'token',
        tokenSecret: 'token-secret',
      },
    });
    const anonymous = getRequest('Anonymous');
    const folder = getFolder('Users', [request, upload, anonymous], {
      auth: { type: AuthorizationType.BASIC, username: 'user', password: 'pass' },
    });
    const collection = getCollection([folder]);
    collection.variables = { baseUrl: { value: 'https://dev', description: 'The API' } };
    collection.auth = { type: AuthorizationType.BEARER, token: 'token' };

    await exportCollection(collection, true);
    const imported = await new PostmanImporter(log, fileSystem).importCollection(
      targetPath,
      vi.fn()
    );

    expect(imported).toMatchObject({
      id: collection.id,
      title: collection.title,
      variables: collection.variables,
      auth: collection.auth,
      children: [
        {
          id: folder.id,
          type: 'folder',
          title: folder.title,
          auth: folder.auth,
          children: [
            {
              id: request.id,
              title: request.title,
              method: request.method,
              url: request.url,
              headers: request.headers,
              body: { ...request.body, text: '{"name": "John"}' },
              auth: request.auth,
            },
            {
              id: upload.id,
              title: upload.title,
              method: upload.method,
              url: upload.url,
              headers: [],
              body: upload.body,
              auth: upload.auth,
            },
            { id: anonymous.id, title: anonymous.title, auth: undefined },
          ],
        },
      ],
    });
  });

  it('exports the example collection so that the Postman importer reads it back', async () => {
    const { collection, request, body } = await readExampleCollection();

    const { warnings } = await exportCollection(collection);
    const imported = await new PostmanImporter(log, fileSystem).importCollection(
      targetPath,
      vi.fn()
    );

    expect(warnings).toEqual([]);
    expect(imported).toMatchObject({
      id: collection.id,
      title: collection.title,
      variables: collection.variables,
      children: [
        {
          id: request.id,
          title: request.title,
          method: request.method,
          url: request.url,
          headers: request.headers,
          body: { ...request.body, text: body },
        },
      ],
    });
    expect(await readRequest()).toMatchObject({
      event: [
        {
          listen: 'prerequest',
          script: { exec: expect.arrayContaining(["// const key = 'counter';"]) },
        },
      ],
    });
  });
});

/** The collection in `examples/collection` of the repository. */
const EXAMPLE_DIR = path.resolve(__dirname, '..', '..', '..', 'examples', 'collection');

/**
 * Reads the example collection like `host.collection` would. It has a single request, which has a
 * text body and a pre-request script.
 */
async function readExampleCollection() {
  // the info files are parsed with the schemas below, which ignore their version
  const readJson = async (...segments: string[]) =>
    z
      .record(z.string(), z.unknown())
      .parse(JSON.parse(await fs.readFile(path.join(EXAMPLE_DIR, ...segments), 'utf8')));
  const readText = (...segments: string[]) =>
    fs.readFile(path.join(EXAMPLE_DIR, ...segments), 'utf8');

  const info = Collection.parse({
    ...(await readJson('collection.json')),
    type: 'collection',
    lastModified: 0,
    dirPath: EXAMPLE_DIR,
    children: [],
  });
  const requestDir = path.join(EXAMPLE_DIR, 'echo');
  const request: ExportedRequest = {
    ...TrufosRequest.parse({
      ...(await readJson('echo', 'request.json')),
      type: 'request',
      parentId: info.id,
      lastModified: 0,
    }),
    dirPath: requestDir,
    scripts: { 'pre-request': await readText('echo', 'pre-request-script.js') },
  };
  const body = await readText('echo', 'request-body.txt');
  textBodies.set(requestDir, body);
  return { collection: { ...info, children: [request] }, request, body };
}
