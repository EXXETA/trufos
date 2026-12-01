import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  AuthorizationType,
  type Folder,
  type ImportWarning,
  OAuth1Method,
  OAuth1SignatureMethod,
  OAuth2ClientAuthenticationMethod,
  OAuth2Method,
  OAuth2PKCECodeChallengeMethod,
  type PluginFileSystem,
  type PluginLogger,
  RequestBodyType,
  type TrufosRequest,
} from 'shim/plugin';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POSTMAN_SCHEMA_URL } from './postman-format';
import { PostmanImporter } from './postman-importer';

const log: PluginLogger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const fileSystem: PluginFileSystem = {
  readdir: fs.readdir,
  stat: fs.stat,
  mkdir: fs.mkdir,
  readFile: fs.readFile,
  writeFile: fs.writeFile,
};

const POSTMAN_COLLECTION =
  '{"info":{"name":"HTTP Status Messages","id":"my-collection-id","_postman_schema":"https://schema.getpostman.com/#2.0.0","version":{"major":"2","minor":"0","patch":"0","prerelease":"draft.1"}},"variable":[{"id":"var-1","type":"string","value":"hello-world"},{"id":"var-2","type":"number","value":"123"},{"id":"var-3","type":"boolean","value":"true"},{"id":"var-4","type":"any","value":"hello-world-any"},{"id":"var-5","value":null}],"event":[{"listen":"test","id":"my-global-script-1","script":{"type":"text/javascript","exec":["const package1 = pm.require(\\"package1\\");","console.log(\\"hello\\", package1);"],"packages":{"package1":{"id":"script-package-1"}}}},{"listen":"prerequest","script":{"type":"text/javascript","exec":["const package1 = pm.require(\\"package1\\");","console.log(\\"hello\\", package1);"],"packages":{"package1":{"id":"script-package-1"}}}}],"item":[{"id":"request-200","description":{"content":"<h1>This is H1</h1> <i>italic</i> <script>script content will be dropped in toString()</script>","version":"2.0.1-abc+efg"},"name":"200 ok","request":"http://echo.getpostman.com/status/200?key=value","response":[{"name":"a sample response","originalRequest":"http://echo.getpostman.com/status/200","status":"200 OK","code":200,"header":"Content-Type: application/json\\r\\nAuthorization: Hawk id=\\"dh37fgj492je\\", ts=\\"1448549987\\", nonce=\\"eOJZCd\\", mac=\\"O2TFlvAlMvKVSKOzc6XkfU6+5285k5p3m5dAjxumo2k=\\"\\r\\n","cookie":[{"domain":".httpbin.org","expires":1502442248,"hostOnly":false,"httpOnly":false,"key":"_ga","path":"/","secure":false,"session":false,"_postman_storeId":"0","value":"GA1.2.113558537.1435817423"}],"body":"response body"}],"event":[{"listen":"test","script":"my-global-script-1"},{"listen":"test","script":{"type":"text/javascript","exec":"console.log(\\"hello\\");"}}],"proxy":{"match":"https://*.getpostman.com/*","server":"https://proxy.com"},"protocolProfileBehavior":{"disableBodyPruning":true}},{"id":"request-200-post","description":{"content":"<h1>This is H1</h1> <i>italic</i> <script>script content will be dropped in toString()</script>","version":"2.0.1-abc+efg"},"name":"200 ok","request":{"description":{"content":"my description","type":"text/markdown"},"method":"POST","url":"http://echo.getpostman.com/post","header":[{"key":"Content-Type","value":"application/json"}],"body":{"mode":"urlencoded","urlencoded":[{"key":"yo","value":"mate"}]}},"response":[{"name":"a sample response","originalRequest":"http://echo.getpostman.com/post","status":"200 OK","code":200,"header":"Content-Type: application/json\\r\\nAuthorization: Hawk id=\\"dh37fgj492je\\", ts=\\"1448549987\\", nonce=\\"eOJZCd\\", mac=\\"O2TFlvAlMvKVSKOzc6XkfU6+5285k5p3m5dAjxumo2k=\\"\\r\\n","cookie":[{"domain":".httpbin.org","expires":1502442248,"hostOnly":false,"httpOnly":false,"key":"_ga","path":"/","secure":false,"session":false,"_postman_storeId":"0","value":"GA1.2.113558537.1435817423"}],"body":"response body"}],"event":[{"listen":"test","script":"my-global-script-1"},{"listen":"test","script":{"type":"text/javascript","exec":"console.log(\\"hello\\");"}}]},{"name":"This is a folder","id":"my-folder-1","_my_meta":"hello","item":[{"id":"request-200","name":"201","request":{"url":"http://echo.getpostman.com/status/201","method":"PUT","body":{"mode":"urlencoded","urlencoded":[{"key":"yo","value":"mate"}]},"header":"Content-Type: application/json\\nAuthorization: Hawk id=\\"dh37fgj492je\\", ts=\\"1448549987\\", nonce=\\"eOJZCd\\", mac=\\"O2TFlvAlMvKVSKOzc6XkfU6+5285k5p3m5dAjxumo2k=\\"\\n"}},{"id":"request-post","name":"201","request":{"url":"http://echo.getpostman.com/post","body":{"mode":"raw","raw":"blahblah"},"auth":{"type":"basic","basic":{"username":"yosam","password":"asdhjajsd"}}}},{"id":"request-400","name":"400 bad request","request":"http://shamasis:pass@echo.getpostman.com:9443/status/400/?query=string&a=b&abcd#{{search}}"},{"id":"This is a sub folder","name":"my-folder-2","item":[{"id":"blank-folder","name":"This is a blank","item":[{"id":"request-gg","name":"gg not found","request":{"description":{"content":"Some stuff I want to say about this request. It\'s in *markdown* too.","type":"text/markdown","version":"1.2.3+hi"},"url":{"description":"This is a nice URL.","protocol":"https","port":"8443","path":"path/to/document","host":"sub.example.com."},"header":[{"key":"Host","value":"sub.example.com"},{"key":"Content-Type","value":"application/json"}]},"event":[{"listen":"test","script":{"type":"text/javascript","exec":["postman.setEnvironmentVariable(\\"username\\", \\"a85\\");","postman.setEnvironmentVariable(\\"repository\\", \\"Newman\\")"]}},{"listen":"prerequest","script":{"type":"text/javascript","exec":"console.log(\\"hello\\");\\r\\nconsole.log(\'hi\')"}}]}]},{"id":"solo-folder","name":"Solo Folder","item":[{"id":"request-404","name":"404 not found","request":{"description":{"content":"Some stuff I want to say about this request. It\'s in *markdown* too.","type":"text/markdown","version":"1.2.3+hi"},"url":{"description":"This is a nice URL.","protocol":"https","port":"8443","path":"path/to/document","host":"sub.example.com."},"auth":{"type":"hawk","basic":{"username":"yosam","password":"asdhjajsd"},"hawk":{"authKey":"asjehcgfdjyrggucgn"}},"header":[{"key":"Access-Control-Allow-Credentials","value":"true","description":"Setting this header to \'true\' means that the server allows cookies (or other user credentials) to be included on cross-origin requests."},{"key":"Server","value":"nginx","description":"Server Name"}]},"event":[{"listen":"test","script":{"type":"text/javascript","exec":["postman.setEnvironmentVariable(\\"username\\", \\"a85\\");","postman.setEnvironmentVariable(\\"repository\\", \\"Newman\\")"]}},{"listen":"prerequest","script":{"type":"text/javascript","exec":"console.log(\\"hello\\");\\r\\nconsole.log(\'hi\')"}}]}]}]}]}],"protocolProfileBehavior":{"disableBodyPruning":false}}';

const createCollection = (auth: unknown) => ({
  info: {
    name: 'Auth Import Test',
    id: 'test-collection-id',
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
  },
  item: [
    {
      id: 'test-request-id',
      name: 'test request',
      request: {
        method: 'GET',
        url: 'https://example.com/resource',
        auth,
      },
    },
  ],
});

/** @returns a collection with one POST request that has the given properties */
const createRequestCollection = (request: Record<string, unknown>) => ({
  info: { name: 'Request Test', schema: POSTMAN_SCHEMA_URL },
  item: [
    {
      id: 'request',
      name: 'request',
      request: { method: 'POST', url: 'https://example.com', ...request },
    },
  ],
});

/** Writes the collection to a file and imports it. */
async function importJson(
  collection: object,
  reportWarning: (warning: ImportWarning) => void = vi.fn()
) {
  const srcFilePath = path.join(tmpdir(), 'postman-import-test.json');
  await fs.writeFile(srcFilePath, JSON.stringify(collection));
  return await new PostmanImporter(log, fileSystem).importCollection(srcFilePath, reportWarning);
}

describe('PostmanImporter', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    ['is not JSON', 'not json'],
    ['is not an object', '[]'],
    ['has no info', '{ "item": [] }'],
    ['has no name', '{ "info": {} }'],
  ])('throws a clear error if the file %s', async (_, content) => {
    const srcFilePath = path.join(tmpdir(), 'invalid-postman-collection.json');
    await fs.writeFile(srcFilePath, content);

    await expect(
      new PostmanImporter(log, fileSystem).importCollection(srcFilePath, vi.fn())
    ).rejects.toThrow(/valid Postman collection/i);
  });

  it('imports a collection with its variables, folders and requests', async () => {
    // Arrange
    const srcFilePath = path.join(tmpdir(), 'postman-collection.json');
    await fs.writeFile(srcFilePath, POSTMAN_COLLECTION);

    // Act
    const collection = await new PostmanImporter(log, fileSystem).importCollection(
      srcFilePath,
      vi.fn()
    );

    // Assert
    expect(collection.type).toBe('collection');
    expect(collection.title).toBe('HTTP Status Messages');
    expect(Object.keys(collection.variables).length).toBe(5);

    const childrenLevel1 = collection.children;
    expect(childrenLevel1.length).toBe(3);

    const firstChild = childrenLevel1[0] as TrufosRequest;
    expect(firstChild.type).toBe('request');
    expect(firstChild.title).toBe('200 ok');
    expect(firstChild.url).toEqual({
      base: 'http://echo.getpostman.com/status/200',
      query: [{ key: 'key', value: 'value', isActive: true }],
    });
    expect(firstChild.method).toBe('GET');
    expect(firstChild.headers).toEqual([]);
    expect(firstChild.body).toEqual({ type: 'none' });

    const secondChild = childrenLevel1[1] as TrufosRequest;
    expect(secondChild.type).toBe('request');
    expect(secondChild.title).toBe('200 ok');
    expect(secondChild.url).toEqual({ base: 'http://echo.getpostman.com/post', query: [] });
    expect(secondChild.method).toBe('POST');
    expect(secondChild.headers).toEqual([
      {
        isActive: true,
        key: 'Content-Type',
        value: 'application/json',
      },
    ]);
    expect(secondChild.body).toEqual({ type: 'none' });

    const thirdChild = childrenLevel1[2] as Folder;
    expect(thirdChild.type).toBe('folder');
    expect(thirdChild.title).toBe('This is a folder');

    const childrenLevel2 = thirdChild.children;
    expect(childrenLevel2.length).toBe(4);

    const firstChildLevel2 = childrenLevel2[0] as TrufosRequest;
    expect(firstChildLevel2.type).toBe('request');
    expect(firstChildLevel2.title).toBe('201');
    expect(firstChildLevel2.url).toEqual({
      base: 'http://echo.getpostman.com/status/201',
      query: [],
    });
    expect(firstChildLevel2.method).toBe('PUT');
    expect(firstChildLevel2.headers).toEqual([
      {
        isActive: true,
        key: 'Content-Type',
        value: 'application/json',
      },
      {
        isActive: true,
        key: 'Authorization',
        value:
          'Hawk id="dh37fgj492je", ts="1448549987", nonce="eOJZCd", mac="O2TFlvAlMvKVSKOzc6XkfU6+5285k5p3m5dAjxumo2k="',
      },
    ]);
    expect(firstChildLevel2.body).toEqual({ type: 'none' });

    const secondChildLevel2 = childrenLevel2[1] as TrufosRequest;
    expect(secondChildLevel2.type).toBe('request');
    expect(secondChildLevel2.title).toBe('201');
    expect(secondChildLevel2.url).toEqual({ base: 'http://echo.getpostman.com/post', query: [] });
    expect(secondChildLevel2.method).toBe('GET');
    expect(secondChildLevel2.headers).toEqual([]);
    expect(secondChildLevel2.body).toEqual({
      mimeType: 'text/plain',
      text: 'blahblah',
      type: 'text',
    });
  });

  it('imports basic auth', async () => {
    const collection = createCollection({
      type: 'basic',
      basic: [
        { key: 'username', value: 'user1' },
        { key: 'password', value: 'pass1' },
      ],
    });
    const srcFilePath = path.join(tmpdir(), 'postman-basic.json');
    await fs.writeFile(srcFilePath, JSON.stringify(collection));

    const result = await new PostmanImporter(log, fileSystem).importCollection(
      srcFilePath,
      vi.fn()
    );
    const request = result.children[0] as TrufosRequest;

    expect(request.auth).toEqual({
      type: AuthorizationType.BASIC,
      username: 'user1',
      password: 'pass1',
    });
  });

  it('imports digest auth', async () => {
    const collection = createCollection({
      type: 'digest',
      digest: [
        { key: 'username', value: 'user1' },
        { key: 'password', value: 'pass1' },
        { key: 'algorithm', value: 'MD5' },
      ],
    });
    const srcFilePath = path.join(tmpdir(), 'postman-digest.json');
    await fs.writeFile(srcFilePath, JSON.stringify(collection));

    const result = await new PostmanImporter(log, fileSystem).importCollection(
      srcFilePath,
      vi.fn()
    );
    const request = result.children[0] as TrufosRequest;

    expect(request.auth).toEqual({
      type: AuthorizationType.DIGEST,
      username: 'user1',
      password: 'pass1',
    });
  });

  it('imports bearer auth', async () => {
    const collection = createCollection({
      type: 'bearer',
      bearer: [{ key: 'token', value: 'my-token-123' }],
    });
    const srcFilePath = path.join(tmpdir(), 'postman-bearer.json');
    await fs.writeFile(srcFilePath, JSON.stringify(collection));

    const result = await new PostmanImporter(log, fileSystem).importCollection(
      srcFilePath,
      vi.fn()
    );
    const request = result.children[0] as TrufosRequest;

    expect(request.auth).toEqual({
      type: AuthorizationType.BEARER,
      token: 'my-token-123',
    });
  });

  it('imports oauth2 client credentials auth', async () => {
    const collection = createCollection({
      type: 'oauth2',
      oauth2: [
        { key: 'grant_type', value: 'client_credentials' },
        { key: 'accessTokenUrl', value: 'https://example.com/oauth/token' },
        { key: 'clientId', value: 'client-id' },
        { key: 'clientSecret', value: 'client-secret' },
        { key: 'scope', value: 'read:all' },
        { key: 'addTokenTo', value: 'header' },
      ],
    });
    const srcFilePath = path.join(tmpdir(), 'postman-oauth2-cc.json');
    await fs.writeFile(srcFilePath, JSON.stringify(collection));

    const result = await new PostmanImporter(log, fileSystem).importCollection(
      srcFilePath,
      vi.fn()
    );
    const request = result.children[0] as TrufosRequest;

    expect(request.auth).toEqual({
      type: AuthorizationType.OAUTH2,
      method: OAuth2Method.CLIENT_CREDENTIALS,
      issuerUrl: '',
      tokenUrl: 'https://example.com/oauth/token',
      clientId: 'client-id',
      clientSecret: 'client-secret',
      scope: 'read:all',
      clientAuthenticationMethod: OAuth2ClientAuthenticationMethod.BASIC_AUTH,
    });
  });

  it('imports oauth2 authorization code auth', async () => {
    const collection = createCollection({
      type: 'oauth2',
      oauth2: [
        { key: 'grant_type', value: 'authorization_code' },
        { key: 'authUrl', value: 'https://example.com/oauth/authorize' },
        { key: 'accessTokenUrl', value: 'https://example.com/oauth/token' },
        { key: 'clientId', value: 'client-id-2' },
        { key: 'clientSecret', value: 'client-secret-2' },
        { key: 'scope', value: 'write:all' },
        { key: 'redirect_uri', value: 'http://localhost:3000/callback' },
        { key: 'addTokenTo', value: 'header' },
      ],
    });
    const srcFilePath = path.join(tmpdir(), 'postman-oauth2-ac.json');
    await fs.writeFile(srcFilePath, JSON.stringify(collection));

    const result = await new PostmanImporter(log, fileSystem).importCollection(
      srcFilePath,
      vi.fn()
    );
    const request = result.children[0] as TrufosRequest;

    expect(request.auth).toEqual({
      type: AuthorizationType.OAUTH2,
      method: OAuth2Method.AUTHORIZATION_CODE,
      issuerUrl: '',
      tokenUrl: 'https://example.com/oauth/token',
      clientId: 'client-id-2',
      clientSecret: 'client-secret-2',
      scope: 'write:all',
      clientAuthenticationMethod: OAuth2ClientAuthenticationMethod.BASIC_AUTH,
      authorizationUrl: 'https://example.com/oauth/authorize',
      callbackUrl: 'http://localhost:3000/callback',
    });
  });

  it('imports oauth2 authorization code pkce auth', async () => {
    const collection = createCollection({
      type: 'oauth2',
      oauth2: [
        { key: 'grant_type', value: 'authorization_code_with_pkce' },
        { key: 'authUrl', value: 'https://example.com/oauth/authorize' },
        { key: 'accessTokenUrl', value: 'https://example.com/oauth/token' },
        { key: 'clientId', value: 'client-id-3' },
        { key: 'clientSecret', value: 'client-secret-3' },
        { key: 'scope', value: 'api:read' },
        { key: 'redirect_uri', value: 'http://localhost:8080/callback' },
        { key: 'client_authentication', value: 'body' },
        { key: 'challengeAlgorithm', value: 'S256' },
        { key: 'code_verifier', value: 'my-code-verifier' },
      ],
    });
    const srcFilePath = path.join(tmpdir(), 'postman-oauth2-pkce.json');
    await fs.writeFile(srcFilePath, JSON.stringify(collection));

    const result = await new PostmanImporter(log, fileSystem).importCollection(
      srcFilePath,
      vi.fn()
    );
    const request = result.children[0] as TrufosRequest;

    expect(request.auth).toEqual({
      type: AuthorizationType.OAUTH2,
      method: OAuth2Method.AUTHORIZATION_CODE_PKCE,
      issuerUrl: '',
      tokenUrl: 'https://example.com/oauth/token',
      clientId: 'client-id-3',
      clientSecret: 'client-secret-3',
      scope: 'api:read',
      clientAuthenticationMethod: OAuth2ClientAuthenticationMethod.REQUEST_BODY,
      authorizationUrl: 'https://example.com/oauth/authorize',
      callbackUrl: 'http://localhost:8080/callback',
      codeChallengeMethod: OAuth2PKCECodeChallengeMethod.S256,
      codeVerifier: 'my-code-verifier',
    });
  });

  it('lets a request without auth inherit it, as Postman does', async () => {
    const result = await importJson(createCollection(undefined));
    const request = result.children[0] as TrufosRequest;

    expect(request.auth).toEqual({ type: AuthorizationType.INHERIT });
  });

  it('imports a request with noauth without auth', async () => {
    const reportWarning = vi.fn();
    const result = await importJson(createCollection({ type: 'noauth' }), reportWarning);
    const request = result.children[0] as TrufosRequest;

    expect(request.auth).toBeUndefined();
    expect(reportWarning).not.toHaveBeenCalled();
  });

  it('warns about an auth type Trufos does not support', async () => {
    const reportWarning = vi.fn();
    const result = await importJson(
      createCollection({ type: 'apikey', apikey: [{ key: 'key', value: 'X-API-Key' }] }),
      reportWarning
    );
    const request = result.children[0] as TrufosRequest;

    expect(request.auth).toBeUndefined();
    expect(reportWarning).toHaveBeenCalledExactlyOnceWith({
      message: expect.stringContaining('"apikey"'),
      itemName: 'test request',
      itemType: 'request',
    });
  });

  it('warns about an OAuth 2.0 grant type Trufos does not support', async () => {
    const reportWarning = vi.fn();
    const result = await importJson(
      createCollection({ type: 'oauth2', oauth2: [{ key: 'grant_type', value: 'implicit' }] }),
      reportWarning
    );
    const request = result.children[0] as TrufosRequest;

    expect(request.auth).toBeUndefined();
    expect(reportWarning).toHaveBeenCalledExactlyOnceWith({
      message: expect.stringContaining('"implicit"'),
      itemName: 'test request',
      itemType: 'request',
    });
  });

  it('imports oauth1 auth as an existing token', async () => {
    const result = await importJson(
      createCollection({
        type: 'oauth1',
        oauth1: [
          { key: 'consumerKey', value: 'consumer-key' },
          { key: 'consumerSecret', value: 'consumer-secret' },
          { key: 'token', value: 'token' },
          { key: 'tokenSecret', value: 'token-secret' },
          { key: 'signatureMethod', value: 'HMAC-SHA256' },
          { key: 'realm', value: 'realm' },
          { key: 'addParamsToHeader', value: true, type: 'boolean' },
        ],
      })
    );
    const request = result.children[0] as TrufosRequest;

    expect(request.auth).toEqual({
      type: AuthorizationType.OAUTH1,
      method: OAuth1Method.EXISTING_TOKEN,
      consumerKey: 'consumer-key',
      consumerSecret: 'consumer-secret',
      token: 'token',
      tokenSecret: 'token-secret',
      signatureMethod: OAuth1SignatureMethod.HMAC_SHA256,
      realm: 'realm',
    });
  });

  it('skips oauth1 auth with a signature method Trufos does not support', async () => {
    const reportWarning = vi.fn();
    const result = await importJson(
      createCollection({
        type: 'oauth1',
        oauth1: [{ key: 'signatureMethod', value: 'RSA-SHA1' }],
      }),
      reportWarning
    );
    const request = result.children[0] as TrufosRequest;

    expect(request.auth).toBeUndefined();
    expect(reportWarning).toHaveBeenCalledExactlyOnceWith({
      message: expect.stringContaining('"RSA-SHA1"'),
      itemName: 'test request',
      itemType: 'request',
    });
  });

  it('imports the auth of the collection and its folders', async () => {
    const bearer = { type: 'bearer', bearer: [{ key: 'token', value: 'collection-token' }] };
    const basic = {
      type: 'basic',
      basic: [
        { key: 'username', value: 'user' },
        { key: 'password', value: 'pass' },
      ],
    };
    const result = await importJson({
      info: { name: 'Auth', schema: POSTMAN_SCHEMA_URL },
      auth: bearer,
      item: [
        { name: 'With auth', auth: basic, item: [] },
        { name: 'Without auth', item: [] },
      ],
    });

    expect(result.auth).toEqual({ type: AuthorizationType.BEARER, token: 'collection-token' });
    const [withAuth, withoutAuth] = result.children as Folder[];
    expect(withAuth.auth).toEqual({
      type: AuthorizationType.BASIC,
      username: 'user',
      password: 'pass',
    });
    expect(withoutAuth.auth).toBeUndefined();
  });

  it('warns that a folder with noauth cannot stop inheriting the auth', async () => {
    const reportWarning = vi.fn();
    const result = await importJson(
      {
        info: { name: 'Auth', schema: POSTMAN_SCHEMA_URL },
        auth: { type: 'bearer', bearer: [{ key: 'token', value: 'collection-token' }] },
        item: [{ name: 'Public', auth: { type: 'noauth' }, item: [] }],
      },
      reportWarning
    );

    expect((result.children[0] as Folder).auth).toBeUndefined();
    expect(reportWarning).toHaveBeenCalledExactlyOnceWith({
      message: expect.stringContaining('cannot turn off the authorization they inherit'),
      itemName: 'Public',
      itemType: 'folder',
    });
  });

  it('lets the collection send no auth with noauth', async () => {
    const result = await importJson({
      info: { name: 'Auth', schema: POSTMAN_SCHEMA_URL },
      auth: { type: 'noauth' },
      item: [],
    });

    expect(result.auth).toBeUndefined();
  });

  it('imports the variables of a v2.1 collection with their descriptions', async () => {
    const result = await importJson({
      info: { name: 'Variables', schema: POSTMAN_SCHEMA_URL },
      variable: [
        { key: 'baseUrl', value: 'https://example.com', type: 'string', description: 'The API' },
        { key: 'invalid name', value: 'skipped' },
      ],
      item: [],
    });

    expect(result.variables).toEqual({
      baseUrl: { value: 'https://example.com', description: 'The API' },
    });
  });

  it('keeps disabled query parameters', async () => {
    const result = await importJson(
      createRequestCollection({
        url: {
          raw: 'https://example.com/users?page=1',
          protocol: 'https',
          host: ['example', 'com'],
          path: ['users'],
          query: [
            { key: 'page', value: '1' },
            { key: 'debug', value: null, disabled: true },
          ],
        },
      })
    );
    const request = result.children[0] as TrufosRequest;

    expect(request.url).toEqual({
      base: 'https://example.com/users',
      query: [
        { key: 'page', value: '1', isActive: true },
        { key: 'debug', value: undefined, isActive: false },
      ],
    });
  });

  describe('bodies', () => {
    it.each([
      ['json', 'application/json'],
      ['xml', 'application/xml'],
      ['html', 'text/html'],
      ['javascript', 'application/javascript'],
      ['text', 'text/plain'],
    ])('takes the MIME type of a raw %s body from its language', async (language, mimeType) => {
      const result = await importJson(
        createRequestCollection({ body: { mode: 'raw', raw: 'x', options: { raw: { language } } } })
      );
      const request = result.children[0] as TrufosRequest;

      expect(request.body).toEqual({ type: RequestBodyType.TEXT, text: 'x', mimeType });
    });

    it('prefers the Content-Type header over the language of a raw body', async () => {
      const result = await importJson(
        createRequestCollection({
          header: [{ key: 'Content-Type', value: 'application/vnd.api+json' }],
          body: { mode: 'raw', raw: '{}', options: { raw: { language: 'json' } } },
        })
      );
      const request = result.children[0] as TrufosRequest;

      expect(request.body).toEqual({
        type: RequestBodyType.TEXT,
        text: '{}',
        mimeType: 'application/vnd.api+json',
      });
    });

    it('imports form data', async () => {
      const reportWarning = vi.fn();
      const result = await importJson(
        createRequestCollection({
          body: {
            mode: 'formdata',
            formdata: [
              { key: 'name', value: 'John', type: 'text' },
              { key: 'meta', value: '{}', type: 'text', contentType: 'application/json' },
              { key: 'off', value: 'x', type: 'text', disabled: true },
              { key: 'avatar', type: 'file', src: '/files/avatar.png', contentType: 'image/png' },
              { key: 'many', type: 'file', src: ['/files/a.txt', '/files/b.txt'] },
              { key: 'none', type: 'file', src: null },
            ],
          },
        }),
        reportWarning
      );
      const request = result.children[0] as TrufosRequest;

      expect(request.body).toEqual({
        type: RequestBodyType.FORM_DATA,
        fields: [
          {
            key: 'name',
            isActive: true,
            value: { type: RequestBodyType.TEXT, text: 'John', mimeType: 'text/plain' },
          },
          {
            key: 'meta',
            isActive: true,
            value: { type: RequestBodyType.TEXT, text: '{}', mimeType: 'application/json' },
          },
          {
            key: 'off',
            isActive: false,
            value: { type: RequestBodyType.TEXT, text: 'x', mimeType: 'text/plain' },
          },
          {
            key: 'avatar',
            isActive: true,
            value: {
              type: RequestBodyType.FILE,
              filePath: '/files/avatar.png',
              mimeType: 'image/png',
            },
          },
          {
            key: 'many',
            isActive: true,
            value: { type: RequestBodyType.FILE, filePath: '/files/a.txt' },
          },
          { key: 'none', isActive: true, value: { type: RequestBodyType.FILE } },
        ],
      });
      expect(reportWarning).toHaveBeenCalledExactlyOnceWith({
        message: expect.stringContaining('"many"'),
        itemName: 'request',
        itemType: 'request',
      });
    });

    it('takes the MIME type of a file body from the Content-Type header', async () => {
      const result = await importJson(
        createRequestCollection({
          header: [{ key: 'Content-Type', value: 'image/png' }],
          body: { mode: 'file', file: { src: '/files/image.png' } },
        })
      );
      const request = result.children[0] as TrufosRequest;

      expect(request.body).toEqual({
        type: RequestBodyType.FILE,
        filePath: '/files/image.png',
        mimeType: 'image/png',
      });
    });
  });
});
