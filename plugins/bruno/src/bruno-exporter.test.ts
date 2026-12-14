import fs from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { bruToEnvJsonV2, bruToJsonV2, collectionBruToJson } from '@usebruno/lang';
import {
  AuthorizationType,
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
  RequestBodyType,
  RequestMethod,
} from 'shim/plugin';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { testFileSystem, testLogger } from '../../plugin.test-helpers';
import { BrunoExporter } from './bruno-exporter';
import { BrunoImporter } from './bruno-importer';

// every export is written to an empty directory of its own, like the one the user picks
let tmp: string;
beforeAll(async () => {
  tmp = await fs.mkdtemp(path.join(tmpdir(), 'bruno-export-test-'));
});
afterAll(() => fs.rm(tmp, { recursive: true, force: true }));

let targetDir: string;
beforeEach(async () => {
  targetDir = await fs.mkdtemp(path.join(tmp, 'export-'));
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

function getFolder(title: string, children: ExportedFolder['children']): ExportedFolder {
  return {
    id: title,
    parentId: 'collection',
    type: 'folder',
    title,
    lastModified: 0,
    children,
  };
}

/** Exports the collection to the target directory and returns the warnings of the export. */
async function exportCollection(collection: ExportedCollection, includeSecrets = false) {
  const reader: PluginCollectionReader = { read: vi.fn(async () => collection) };
  const warnings: ExportWarning[] = [];
  await new BrunoExporter(testLogger, testFileSystem, reader, bodies).exportCollection(
    collection.dirPath,
    targetDir,
    { includeSecrets, settings: {} },
    (warning) => warnings.push(warning)
  );
  return { warnings, reader };
}

const readFile = (...segments: string[]) => fs.readFile(path.join(targetDir, ...segments), 'utf8');
const readRequest = async (...segments: string[]) => bruToJsonV2(await readFile(...segments));
const readFolder = async (...segments: string[]) =>
  collectionBruToJson(await readFile(...segments));

describe('BrunoExporter', () => {
  it('writes the layout of a Bruno collection and keeps the order of the items', async () => {
    const collection = getCollection([
      getRequest('Second'),
      getFolder('Users', [getRequest('List users')]),
      getRequest('First'),
    ]);
    collection.environments = { dev: { variables: { url: { value: 'https://dev' } } } };

    await exportCollection(collection);

    expect(JSON.parse(await readFile('bruno.json'))).toEqual({
      version: '1',
      name: 'My Collection',
      type: 'collection',
      ignore: ['node_modules', '.git'],
    });
    expect((await fs.readdir(targetDir)).sort()).toEqual([
      'First.bru',
      'Second.bru',
      'Users',
      'bruno.json',
      'collection.bru',
      'environments',
    ]);
    expect(await readRequest('Second.bru')).toMatchObject({ meta: { name: 'Second', seq: '1' } });
    expect(await readRequest('First.bru')).toMatchObject({ meta: { name: 'First', seq: '3' } });
    expect(await readFolder('Users', 'folder.bru')).toMatchObject({
      meta: { name: 'Users', seq: '2' },
    });
    expect(await readRequest('Users', 'List users.bru')).toMatchObject({
      meta: { name: 'List users', seq: '1' },
    });
    expect(bruToEnvJsonV2(await readFile('environments', 'dev.bru')).variables).toEqual([
      expect.objectContaining({ name: 'url', value: 'https://dev', enabled: true, secret: false }),
    ]);
  });

  it('writes the method, URL, query parameters and headers of a request', async () => {
    await exportCollection(
      getCollection([
        getRequest('Search', {
          method: RequestMethod.POST,
          url: {
            base: '{{baseUrl}}/search',
            query: [
              { key: 'q', value: 'hello', isActive: true },
              { key: 'limit', value: '10', isActive: false },
              { key: 'flag', isActive: true },
            ],
          },
          headers: [
            { key: 'Accept', value: 'application/json', isActive: true },
            { key: 'X-Debug', value: '1', isActive: false },
            { key: '', value: '', isActive: true },
          ],
        }),
      ])
    );

    expect(await readRequest('Search.bru')).toMatchObject({
      http: { method: 'post', url: '{{baseUrl}}/search?q=hello&flag', auth: 'none' },
      params: [
        { name: 'q', value: 'hello', enabled: true, type: 'query' },
        { name: 'flag', value: '', enabled: true, type: 'query' },
        { name: 'limit', value: '10', enabled: false, type: 'query' },
      ],
      headers: [
        { name: 'Accept', value: 'application/json', enabled: true },
        { name: 'X-Debug', value: '1', enabled: false },
      ],
    });
  });

  describe('bodies', () => {
    /** Exports a request with the given body and returns it as Bruno parses it. */
    async function exportBody(body: ExportedRequest['body'], text?: string) {
      const request = getRequest('Request', { body });
      if (text !== undefined) textBodies.set(request.dirPath, text);
      await exportCollection(getCollection([request]));
      return await readRequest('Request.bru');
    }

    it.each([
      ['application/json', 'json'],
      ['application/vnd.api+json', 'json'],
      ['application/xml', 'xml'],
      ['text/xml', 'xml'],
      ['application/soap+xml', 'xml'],
      ['text/plain', 'text'],
      ['text/csv', 'text'],
    ])('writes a text body of type %s as %s', async (mimeType, mode) => {
      const bruno = await exportBody({ type: RequestBodyType.TEXT, mimeType }, '{\n  "a": 1\n}');

      expect(bruno.http?.body).toBe(mode);
      expect(bruno.body).toMatchObject({ [mode]: '{\n  "a": 1\n}' });
    });

    it('sends the MIME type of a text body that Bruno would not send for its mode', async () => {
      const bruno = await exportBody(
        { type: RequestBodyType.TEXT, mimeType: 'application/json; charset=utf-8' },
        '{}'
      );

      expect(bruno.headers).toEqual([
        expect.objectContaining({ name: 'Content-Type', value: 'application/json; charset=utf-8' }),
      ]);
    });

    it('keeps the Content-Type header of the request', async () => {
      const request = getRequest('Request', {
        body: { type: RequestBodyType.TEXT, mimeType: 'text/csv' },
        headers: [{ key: 'content-type', value: 'text/csv; header=present', isActive: true }],
      });

      await exportCollection(getCollection([request]));

      expect((await readRequest('Request.bru')).headers).toEqual([
        expect.objectContaining({ name: 'content-type', value: 'text/csv; header=present' }),
      ]);
    });

    it('writes a URL encoded text body as form fields', async () => {
      const bruno = await exportBody(
        { type: RequestBodyType.TEXT, mimeType: 'application/x-www-form-urlencoded' },
        'name=John%20Doe&token={{token}}'
      );

      expect(bruno.http?.body).toBe('formUrlEncoded');
      expect(bruno.body?.formUrlEncoded).toEqual([
        expect.objectContaining({ name: 'name', value: 'John Doe', enabled: true }),
        expect.objectContaining({ name: 'token', value: '{{token}}', enabled: true }),
      ]);
      expect(bruno.headers ?? []).toEqual([]);
    });

    it('writes form data as a multipart form', async () => {
      const bruno = await exportBody({
        type: RequestBodyType.FORM_DATA,
        fields: [
          {
            key: 'name',
            isActive: true,
            value: { type: RequestBodyType.TEXT, mimeType: 'text/plain', text: 'John' },
          },
          {
            key: 'meta',
            isActive: false,
            value: { type: RequestBodyType.TEXT, mimeType: 'application/json', text: '{}' },
          },
          {
            key: 'avatar',
            isActive: true,
            value: {
              type: RequestBodyType.FILE,
              filePath: '/tmp/avatar.png',
              mimeType: 'image/png',
            },
          },
        ],
      });

      expect(bruno.http?.body).toBe('multipartForm');
      expect(bruno.body?.multipartForm).toEqual([
        expect.objectContaining({ name: 'name', value: 'John', enabled: true, type: 'text' }),
        expect.objectContaining({
          name: 'avatar',
          value: ['/tmp/avatar.png'],
          enabled: true,
          type: 'file',
          contentType: 'image/png',
        }),
        expect.objectContaining({
          name: 'meta',
          value: '{}',
          enabled: false,
          type: 'text',
          contentType: 'application/json',
        }),
      ]);
    });

    it('writes a file body', async () => {
      const bruno = await exportBody({
        type: RequestBodyType.FILE,
        filePath: '/tmp/data.bin',
        mimeType: 'application/octet-stream',
      });

      expect(bruno.http?.body).toBe('file');
      expect(bruno.body).toMatchObject({
        file: [
          {
            filePath: '/tmp/data.bin',
            contentType: 'application/octet-stream',
            selected: true,
          },
        ],
      });
    });

    it('writes no body', async () => {
      const bruno = await exportBody({ type: RequestBodyType.NONE });

      expect(bruno.http?.body).toBe('none');
    });
  });

  describe('auth', () => {
    /** Exports a request with the given auth and returns it as Bruno parses it. */
    async function exportAuth(auth: ExportedRequest['auth']) {
      const result = await exportCollection(getCollection([getRequest('Request', { auth })]));
      return { bruno: await readRequest('Request.bru'), ...result };
    }

    it.each([
      [undefined, 'none', {}],
      [{ type: AuthorizationType.INHERIT }, 'inherit', {}],
      [
        { type: AuthorizationType.BEARER, token: 't0k3n' },
        'bearer',
        { bearer: { token: 't0k3n' } },
      ],
      [
        { type: AuthorizationType.BASIC, username: 'user', password: 'pass' },
        'basic',
        { basic: { username: 'user', password: 'pass' } },
      ],
      [
        { type: AuthorizationType.DIGEST, username: 'user', password: 'pass' },
        'digest',
        { digest: { username: 'user', password: 'pass' } },
      ],
    ] as const)('writes %j as %s', async (auth, mode, block) => {
      const { bruno } = await exportAuth(auth);

      expect(bruno.http?.auth).toBe(mode);
      expect(bruno.auth ?? {}).toMatchObject(block);
    });

    it('writes OAuth 2.0 client credentials', async () => {
      const { bruno, warnings } = await exportAuth({
        type: AuthorizationType.OAUTH2,
        method: OAuth2Method.CLIENT_CREDENTIALS,
        issuerUrl: '',
        tokenUrl: 'https://auth.example.com/token',
        clientId: 'client',
        clientSecret: 'secret',
        scope: 'read',
        clientAuthenticationMethod: OAuth2ClientAuthenticationMethod.REQUEST_BODY,
      });

      expect(bruno.http?.auth).toBe('oauth2');
      expect(bruno.auth?.oauth2).toMatchObject({
        grantType: 'client_credentials',
        accessTokenUrl: 'https://auth.example.com/token',
        clientId: 'client',
        clientSecret: 'secret',
        scope: 'read',
        credentialsPlacement: 'body',
      });
      expect(warnings).toEqual([]);
    });

    it('writes OAuth 2.0 authorization code with PKCE', async () => {
      const { bruno, warnings } = await exportAuth({
        type: AuthorizationType.OAUTH2,
        method: OAuth2Method.AUTHORIZATION_CODE_PKCE,
        issuerUrl: 'https://auth.example.com',
        tokenUrl: 'https://auth.example.com/token',
        authorizationUrl: 'https://auth.example.com/authorize',
        callbackUrl: 'http://localhost/callback',
        clientId: 'client',
        clientSecret: '',
        scope: 'openid',
        clientAuthenticationMethod: OAuth2ClientAuthenticationMethod.BASIC_AUTH,
        codeChallengeMethod: OAuth2PKCECodeChallengeMethod.PLAIN,
      });

      expect(bruno.auth?.oauth2).toMatchObject({
        grantType: 'authorization_code',
        accessTokenUrl: 'https://auth.example.com/token',
        authorizationUrl: 'https://auth.example.com/authorize',
        callbackUrl: 'http://localhost/callback',
        credentialsPlacement: 'basic_auth_header',
        pkce: true,
      });
      expect(warnings).toEqual([
        expect.objectContaining({
          itemName: 'Request',
          message: expect.stringContaining('issuer'),
        }),
        expect.objectContaining({ itemName: 'Request', message: expect.stringContaining('S256') }),
      ]);
    });

    it('writes OAuth 1.0 with an existing token', async () => {
      const { bruno, warnings } = await exportAuth({
        type: AuthorizationType.OAUTH1,
        method: OAuth1Method.EXISTING_TOKEN,
        consumerKey: 'key',
        consumerSecret: 'secret',
        signatureMethod: OAuth1SignatureMethod.HMAC_SHA256,
        token: 'token',
        tokenSecret: 'token-secret',
        realm: 'realm',
      });

      expect(bruno.http?.auth).toBe('oauth1');
      expect(await readFile('Request.bru')).toContain(
        [
          'auth:oauth1 {',
          '  consumer_key: key',
          '  consumer_secret: secret',
          '  access_token: token',
          '  token_secret: token-secret',
        ].join('\n')
      );
      expect(await readFile('Request.bru')).toContain('signature_method: HMAC-SHA256');
      expect(warnings).toEqual([]);
    });

    it('warns that Bruno cannot obtain an OAuth 1.0 token through a browser login', async () => {
      const { warnings } = await exportAuth({
        type: AuthorizationType.OAUTH1,
        method: OAuth1Method.AUTHORIZATION,
        consumerKey: 'key',
        consumerSecret: 'secret',
        signatureMethod: OAuth1SignatureMethod.HMAC_SHA1,
        requestTokenUrl: 'https://example.com/request',
        authorizationUrl: 'https://example.com/authorize',
        accessTokenUrl: 'https://example.com/access',
        callbackUrl: 'http://localhost/callback',
      });

      expect(await readFile('Request.bru')).toContain('callback_url: http://localhost/callback');
      expect(warnings).toEqual([
        expect.objectContaining({
          itemName: 'Request',
          message: expect.stringContaining('access token'),
        }),
      ]);
    });

    it('lets folders inherit and the collection send no auth without one', async () => {
      await exportCollection(getCollection([getFolder('Folder', [])]));

      expect(await readFolder('collection.bru')).toMatchObject({ auth: { mode: 'none' } });
      expect(await readFolder('Folder', 'folder.bru')).toMatchObject({ auth: { mode: 'inherit' } });
    });

    it('writes the auth and headers of the collection and its folders', async () => {
      const collection = getCollection([
        {
          ...getFolder('Folder', []),
          auth: { type: AuthorizationType.BASIC, username: 'user', password: 'pass' },
          headers: [{ key: 'X-Folder', value: 'folder', isActive: true }],
        },
      ]);
      collection.auth = { type: AuthorizationType.BEARER, token: 't0k3n' };
      collection.headers = [{ key: 'X-Collection', value: 'collection', isActive: false }];

      await exportCollection(collection);

      expect(await readFolder('collection.bru')).toMatchObject({
        auth: { mode: 'bearer', bearer: { token: 't0k3n' } },
        headers: [{ name: 'X-Collection', value: 'collection', enabled: false }],
      });
      expect(await readFolder('Folder', 'folder.bru')).toMatchObject({
        auth: { mode: 'basic', basic: { username: 'user', password: 'pass' } },
        headers: [{ name: 'X-Folder', value: 'folder', enabled: true }],
      });
    });
  });

  describe('variables', () => {
    function getCollectionWithVariables() {
      const folder = getFolder('Folder', []);
      folder.variables = {
        path: { value: '/v1', description: 'A folder variable' },
        folderKey: { value: 'f0ld3r', secret: true },
      };
      const collection = getCollection([folder]);
      collection.variables = {
        plain: { value: 'visible', description: 'A plain variable' },
        token: { value: 's3cr3t', secret: true },
      };
      collection.environments = {
        dev: { variables: { url: { value: 'https://dev' }, key: { value: 'k3y', secret: true } } },
      };
      return collection;
    }

    it('leaves the values of secret variables out without the secrets', async () => {
      const collection = getCollectionWithVariables();
      // the host empties secret variables if the secrets are not exported
      collection.variables.token.value = '';
      collection.environments.dev.variables.key.value = '';
      (collection.children[0] as ExportedFolder).variables!.folderKey.value = '';

      const { warnings, reader } = await exportCollection(collection);

      expect(reader.read).toHaveBeenCalledWith(collection.dirPath, { includeSecrets: false });
      expect(await readFolder('collection.bru')).toMatchObject({
        vars: {
          req: [
            { name: 'plain', value: 'visible', enabled: true, description: 'A plain variable' },
          ],
        },
      });
      expect(bruToEnvJsonV2(await readFile('environments', 'dev.bru')).variables).toEqual([
        expect.objectContaining({ name: 'url', value: 'https://dev', secret: false }),
        expect.objectContaining({ name: 'key', value: '', secret: true }),
      ]);
      expect(await readFolder('Folder', 'folder.bru')).toMatchObject({
        vars: {
          req: [{ name: 'path', value: '/v1', enabled: true, description: 'A folder variable' }],
        },
      });
      expect(warnings).toEqual([]);
    });

    it('writes secret variables as plain variables with the secrets', async () => {
      const collection = getCollectionWithVariables();

      const { warnings, reader } = await exportCollection(collection, true);

      expect(reader.read).toHaveBeenCalledWith(collection.dirPath, { includeSecrets: true });
      expect(await readFolder('collection.bru')).toMatchObject({
        vars: { req: [{ name: 'plain' }, { name: 'token', value: 's3cr3t', enabled: true }] },
      });
      expect(await readFolder('Folder', 'folder.bru')).toMatchObject({
        vars: { req: [{ name: 'path' }, { name: 'folderKey', value: 'f0ld3r', enabled: true }] },
      });
      expect(bruToEnvJsonV2(await readFile('environments', 'dev.bru')).variables).toEqual([
        expect.objectContaining({ name: 'url', value: 'https://dev', secret: false }),
        expect.objectContaining({ name: 'key', value: 'k3y', secret: false }),
      ]);
      expect(warnings).toEqual([]);
    });
  });

  it('comments the scripts out', async () => {
    const request = getRequest('Request', {
      scripts: {
        'pre-request': 'trufos.setVariable("a", "1");\n\nconsole.log("}");',
        'post-response': 'console.log(trufos.response.status);',
      },
    });

    const { warnings } = await exportCollection(getCollection([request]));

    const { script } = (await readRequest('Request.bru')) as { script?: object };
    expect(script).toEqual({
      req: [
        '// Exported from Trufos and commented out, because Bruno scripts use another API (bru, req, res).',
        '// trufos.setVariable("a", "1");',
        '//',
        '// console.log("}");',
      ].join('\n'),
      res: expect.stringContaining('// console.log(trufos.response.status);'),
    });
    expect(warnings).toEqual([]);
  });

  it('warns about what Bruno cannot express', async () => {
    const collection = getCollection([getRequest('Request', { disabledHeaders: ['user-agent'] })]);
    collection.clientCertificate = { certPath: '/certs/client.pem' };

    const { warnings } = await exportCollection(collection);

    expect(warnings).toEqual([
      expect.objectContaining({
        itemType: 'collection',
        message: expect.stringContaining('client certificate'),
      }),
      expect.objectContaining({
        itemName: 'Request',
        message: expect.stringContaining('user-agent'),
      }),
    ]);
  });

  it('gives every item a file name that is valid, unique and not reserved', async () => {
    const collection = getCollection([
      getRequest('a/b: c?'),
      getRequest('A_B_ C_'),
      getRequest('collection'),
      getFolder('environments', [getRequest('folder')]),
      getRequest('.hidden.'),
      getRequest('CON'),
    ]);
    collection.environments = { 'dev/local': { variables: {} } };

    const { warnings } = await exportCollection(collection);

    expect((await fs.readdir(targetDir)).sort()).toEqual(
      [
        'a_b_ c_.bru',
        'A_B_ C_-2.bru',
        'collection-2.bru',
        'environments',
        'environments-2',
        'bruno.json',
        'collection.bru',
        'hidden.bru',
        '_CON.bru',
      ].sort()
    );
    expect((await fs.readdir(path.join(targetDir, 'environments-2'))).sort()).toEqual([
      'folder-2.bru',
      'folder.bru',
    ]);
    expect(await readRequest('a_b_ c_.bru')).toMatchObject({ meta: { name: 'a/b: c?' } });
    expect(await readRequest('A_B_ C_-2.bru')).toMatchObject({ meta: { name: 'A_B_ C_' } });
    expect(await readFolder('environments-2', 'folder.bru')).toMatchObject({
      meta: { name: 'environments' },
    });
    expect(await fs.readdir(path.join(targetDir, 'environments'))).toEqual(['dev_local.bru']);
    expect(warnings).toEqual([
      expect.objectContaining({ itemName: 'dev/local', itemType: 'environment' }),
    ]);
  });

  describe('target directory', () => {
    it('exports into an empty directory', async () => {
      await fs.writeFile(path.join(targetDir, '.DS_Store'), '');

      await exportCollection(getCollection());

      expect(await readFile('bruno.json')).toContain('My Collection');
    });

    it('refuses a directory that is not empty', async () => {
      await fs.writeFile(path.join(targetDir, 'bruno.json'), '{}');

      await expect(exportCollection(getCollection())).rejects.toThrow('is not empty');
      expect(await readFile('bruno.json')).toBe('{}');
    });
  });

  it('exports a collection that the Bruno importer reads back', async () => {
    const request = getRequest('Create', {
      method: RequestMethod.POST,
      url: { base: '{{baseUrl}}/users', query: [{ key: 'dry', value: 'true', isActive: true }] },
      headers: [{ key: 'Accept', value: 'application/json', isActive: true }],
      body: { type: RequestBodyType.TEXT, mimeType: 'application/json' },
      auth: { type: AuthorizationType.INHERIT },
    });
    textBodies.set(request.dirPath, '{"name": "John"}');
    const collection = getCollection([getFolder('Users', [request])]);
    collection.environments = { dev: { variables: { baseUrl: { value: 'https://dev' } } } };

    await exportCollection(collection);
    const imported = await new BrunoImporter(testLogger, testFileSystem).importCollection(
      targetDir,
      vi.fn()
    );

    expect(imported).toMatchObject({
      title: collection.title,
      environments: collection.environments,
      children: [
        {
          type: 'folder',
          title: 'Users',
          children: [
            {
              title: 'Create',
              method: RequestMethod.POST,
              url: request.url,
              headers: request.headers,
              body: {
                type: RequestBodyType.TEXT,
                mimeType: 'application/json',
                text: '{"name": "John"}',
              },
              auth: request.auth,
            },
          ],
        },
      ],
    });
  });
});
