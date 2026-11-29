import { HttpService } from './http-service';
import { Dispatcher } from 'undici';
import fs from 'node:fs';
import { RequestBodyType, TrufosRequest } from 'shim/objects/request';
import { parseUrl } from 'shim/objects/url';
import { randomUUID } from 'node:crypto';
import { RequestMethod } from 'shim/objects/request-method';
import { describe, it, expect, vi } from 'vitest';
import { AuthorizationType } from 'shim/objects';
import { PersistenceService } from 'main/persistence/service/persistence-service';
import { ScriptCollectionChangedError, ScriptingService } from 'main/scripting/scripting-service';
import { Readable } from 'node:stream';
import { text as readText } from 'node:stream/consumers';
import type { BodyCopy } from 'main/network/service/request-body-copy';
import { ScriptType } from 'shim/scripting';
import { CollectionStateService } from 'main/collection-state/collection-state-service';
import type { TrufosResponse } from 'shim/objects/response';
import { BODY_SIZE_LIMIT } from 'shim/body';
import {
  captureSentBodies,
  mockAgent,
  model,
  prepare,
  recorder,
  responseBodyService,
  setupMockHttpService,
  snapshotOf,
  toChunks,
  useFetchMocks,
  withVariables,
} from './http-service.test-helpers';

vi.mock('main/environment/service/variable-resolver', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('main/environment/service/variable-resolver')>();
  return { ...actual, resolveVariablesInString: vi.fn(actual.resolveVariablesInString) };
});

describe('HttpService scripts', () => {
  useFetchMocks();

  it('fetchAsync() should execute scripts when provided', async () => {
    // Arrange
    const preScript = 'console.log("pre");';
    const postScript = 'console.log("post");';
    vi.spyOn(PersistenceService.instance, 'loadScript')
      .mockResolvedValueOnce(Readable.from(preScript) as fs.ReadStream)
      .mockResolvedValueOnce(Readable.from(postScript) as fs.ReadStream);
    const executeSpy = vi.spyOn(ScriptingService.instance, 'executeScript');

    const url = new URL('https://example.com/api/data');
    const httpService = setupMockHttpService(url, 'OK');
    const request: TrufosRequest = {
      id: randomUUID(),
      parentId: randomUUID(),
      type: 'request',
      lastModified: 0,
      title: 'Scripted Request',
      url: parseUrl(url.toString()),
      method: RequestMethod.GET,
      headers: [],
      body: { type: RequestBodyType.TEXT, mimeType: 'text/plain' },
    };

    // Act
    await httpService.fetchAsync(await prepare(request), recorder);

    // Assert
    expect(executeSpy).toHaveBeenCalledTimes(2);
    expect(executeSpy.mock.calls[0]?.[0].code).toEqual(preScript);
    expect(executeSpy.mock.calls[1]?.[0].code).toEqual(postScript);
    expect(recorder.scriptLog).toHaveBeenCalledWith(
      expect.objectContaining({ script: ScriptType.PRE_REQUEST, args: ['pre'] })
    );
    expect(recorder.scriptLog).toHaveBeenCalledWith(
      expect.objectContaining({ script: ScriptType.POST_RESPONSE, args: ['post'] })
    );
  });

  it('fetchAsync() should send the body and run the scripts the request had when it was prepared', async () => {
    // Arrange
    const url = new URL('https://example.com/api/prepared');
    const mockClient = mockAgent.get(url.origin);
    mockClient.intercept({ path: url.pathname, method: 'POST' }).reply(200, 'OK');
    const httpService = new HttpService({ get: async () => mockAgent });
    const request: TrufosRequest = {
      id: randomUUID(),
      parentId: randomUUID(),
      type: 'request',
      lastModified: 0,
      title: 'Edited Meanwhile',
      url: parseUrl(url.toString()),
      method: RequestMethod.POST,
      headers: [],
      body: { type: RequestBodyType.TEXT, mimeType: 'text/plain' },
      draft: true,
    };
    const files = {
      body: 'prepared body',
      [ScriptType.PRE_REQUEST]: 'pre',
      [ScriptType.POST_RESPONSE]: 'post',
    };
    vi.spyOn(PersistenceService.instance, 'openBodyFile').mockImplementation(async () =>
      snapshotOf(files.body)
    );
    vi.spyOn(PersistenceService.instance, 'loadScript').mockImplementation(
      async (_, type) => Readable.from(files[type]) as fs.ReadStream
    );
    const executeSpy = vi
      .spyOn(ScriptingService.instance, 'executeScript')
      .mockImplementation(async ({ model: scriptModel }) => scriptModel);
    const prepared = await prepare(request);

    // the files of the request change after it was prepared
    files.body = 'edited body';
    files[ScriptType.PRE_REQUEST] = 'edited pre';
    files[ScriptType.POST_RESPONSE] = 'edited post';

    // Act
    await httpService.fetchAsync(prepared, recorder);

    // Assert
    expect(executeSpy.mock.calls.map(([{ code }]) => code)).toEqual(['pre', 'post']);
    const bodyCopy: BodyCopy | undefined = recorder.sent.mock.calls[0]?.[1];
    await bodyCopy?.done;
    expect(await readText(responseBodyService.openBody(bodyCopy!.id)!)).toEqual('prepared body');
  });

  it('fetchAsync() should not send a request whose collection was closed meanwhile', async () => {
    // Arrange
    const url = new URL('https://example.com/api/closed');
    const dispatchers = { get: vi.fn(async (): Promise<Dispatcher> => mockAgent) };
    const httpService = new HttpService(dispatchers);
    vi.spyOn(PersistenceService.instance, 'loadScript').mockImplementation(async (_, type) =>
      type === ScriptType.PRE_REQUEST ? (Readable.from('pre') as fs.ReadStream) : undefined
    );
    const executeSpy = vi.spyOn(ScriptingService.instance, 'executeScript');
    const request: TrufosRequest = {
      id: randomUUID(),
      parentId: randomUUID(),
      type: 'request',
      lastModified: 0,
      title: 'Closed Collection',
      url: parseUrl(url.toString()),
      method: RequestMethod.GET,
      headers: [],
      body: { type: RequestBodyType.TEXT, mimeType: 'text/plain' },
    };
    const closed = { ...model, collection: { ...model.collection, id: 'closed-collection' } };
    const prepared = await prepare(request, closed);

    // Act & Assert
    await expect(httpService.fetchAsync(prepared, recorder)).rejects.toMatchObject({
      title: 'Collection Changed',
      description:
        'Another collection was opened meanwhile, so the pre-request script was not run. The request was not sent.',
    });
    expect(executeSpy).toHaveBeenCalledWith({
      code: 'pre',
      type: ScriptType.PRE_REQUEST,
      log: expect.any(Function),
      model: closed,
      http: expect.objectContaining({ request: expect.any(Object) }),
    });
    expect(dispatchers.get).not.toHaveBeenCalled();
    expect(recorder.sent).not.toHaveBeenCalled();
  });

  it('fetchAsync() should not send a request whose collection changed while the pre-request script ran', async () => {
    // Arrange
    const dispatchers = { get: vi.fn(async (): Promise<Dispatcher> => mockAgent) };
    const httpService = new HttpService(dispatchers);
    vi.spyOn(PersistenceService.instance, 'loadScript').mockImplementation(async (_, type) =>
      type === ScriptType.PRE_REQUEST ? (Readable.from('pre') as fs.ReadStream) : undefined
    );
    vi.spyOn(ScriptingService.instance, 'executeScript').mockRejectedValue(
      new ScriptCollectionChangedError(ScriptType.PRE_REQUEST, 'discarded')
    );
    const request: TrufosRequest = {
      id: randomUUID(),
      parentId: randomUUID(),
      type: 'request',
      lastModified: 0,
      title: 'Closed While Pre-Request Script Ran',
      url: parseUrl('https://example.com/api/closed-while-pre-request'),
      method: RequestMethod.GET,
      headers: [],
      body: { type: RequestBodyType.NONE },
    };

    // Act & Assert
    await expect(httpService.fetchAsync(await prepare(request), recorder)).rejects.toMatchObject({
      title: 'Collection Changed',
      description:
        'Another collection was opened while the pre-request script ran, so its variables were not saved. The request was not sent.',
    });
    expect(dispatchers.get).not.toHaveBeenCalled();
    expect(recorder.sent).not.toHaveBeenCalled();
  });

  it('fetchAsync() should keep the response if the collection changed before the post-response script', async () => {
    // Arrange
    const url = new URL('https://example.com/api/closed-after-send');
    mockAgent.get(url.origin).intercept({ path: url.pathname, method: 'POST' }).reply(200, 'kept');
    const httpService = new HttpService({ get: async () => mockAgent });
    vi.spyOn(PersistenceService.instance, 'loadScript').mockImplementation(async (_, type) =>
      type === ScriptType.POST_RESPONSE ? (Readable.from('post') as fs.ReadStream) : undefined
    );
    const closed = { ...model, collection: { ...model.collection, id: 'closed-collection' } };
    const request: TrufosRequest = {
      id: randomUUID(),
      parentId: randomUUID(),
      type: 'request',
      lastModified: 0,
      title: 'Closed After Send',
      url: parseUrl(url.toString()),
      method: RequestMethod.POST,
      headers: [],
      body: { type: RequestBodyType.TEXT, mimeType: 'text/plain' },
    };

    // Act
    const response = await httpService.fetchAsync(await prepare(request, closed), recorder);

    // Assert
    expect(response.metaInfo.status).toBe(200);
    expect(await readText(responseBodyService.openBody(response.body!.id)!)).toBe('kept');
    expect(recorder.scriptLog).toHaveBeenCalledWith({
      script: ScriptType.POST_RESPONSE,
      level: 'warn',
      args: [
        'Another collection was opened meanwhile, so the post-response script was not run. The response is kept.',
      ],
    });
  });

  it('fetchAsync() should report that the variables of a post-response script were discarded', async () => {
    // Arrange
    const url = new URL('https://example.com/api/closed-while-script-ran');
    const httpService = setupMockHttpService(url, 'kept');
    vi.spyOn(PersistenceService.instance, 'loadScript').mockImplementation(async (_, type) =>
      type === ScriptType.POST_RESPONSE ? (Readable.from('post') as fs.ReadStream) : undefined
    );
    vi.spyOn(ScriptingService.instance, 'executeScript').mockRejectedValue(
      new ScriptCollectionChangedError(ScriptType.POST_RESPONSE, 'discarded')
    );
    const request: TrufosRequest = {
      id: randomUUID(),
      parentId: randomUUID(),
      type: 'request',
      lastModified: 0,
      title: 'Closed While Script Ran',
      url: parseUrl(url.toString()),
      method: RequestMethod.GET,
      headers: [],
      body: { type: RequestBodyType.NONE },
    };

    // Act
    const response = await httpService.fetchAsync(await prepare(request), recorder);

    // Assert
    expect(response.metaInfo.status).toBe(200);
    expect(recorder.scriptLog).toHaveBeenCalledWith({
      script: ScriptType.POST_RESPONSE,
      level: 'warn',
      args: [
        'Another collection was opened while the post-response script ran, so its variables were not saved. The response is kept.',
      ],
    });
  });

  it('fetchAsync() should run the post-response script after the response body is stored', async () => {
    // Arrange
    const text = 'the whole response body';
    const url = new URL('https://example.com/api/post-response-body');
    const httpService = setupMockHttpService(url, text);
    vi.spyOn(PersistenceService.instance, 'loadScript').mockImplementation(async (_, type) =>
      type === ScriptType.POST_RESPONSE ? (Readable.from('post') as fs.ReadStream) : undefined
    );
    const createSpy = vi.spyOn(responseBodyService, 'create');
    let storedSizeWhenScriptRan: number | undefined;
    vi.spyOn(ScriptingService.instance, 'executeScript').mockImplementation(
      async ({ model: scriptModel }) => {
        const id = createSpy.mock.results[0]?.value.id;
        storedSizeWhenScriptRan = id == null ? undefined : responseBodyService.getSize(id);
        return scriptModel;
      }
    );
    const request: TrufosRequest = {
      id: randomUUID(),
      parentId: randomUUID(),
      type: 'request',
      lastModified: 0,
      title: 'Post-Response Body',
      url: parseUrl(url.toString()),
      method: RequestMethod.GET,
      headers: [],
      body: { type: RequestBodyType.TEXT, mimeType: 'text/plain' },
    };

    // Act
    await httpService.fetchAsync(await prepare(request), recorder);

    // Assert
    expect(storedSizeWhenScriptRan).toBe(text.length);
  });

  /** Runs the given scripts for a GET request of the given URL and returns what they logged. */
  async function runScripts(
    url: URL,
    responseBody: string,
    scripts: Partial<Record<ScriptType, string>>,
    body: { request: TrufosRequest['body']; text?: string } = {
      request: { type: RequestBodyType.NONE },
    },
    method = RequestMethod.GET
  ): Promise<{ response: TrufosResponse; logs: Partial<Record<ScriptType, unknown[]>> }> {
    // the mock server only reads the request body of a POST request
    mockAgent
      .get(url.origin)
      .intercept({ path: url.pathname, method })
      .reply(200, responseBody, { headers: { 'x-test': 'yes' } });
    const httpService = new HttpService({ get: async () => mockAgent });
    vi.spyOn(PersistenceService.instance, 'openBodyFile').mockImplementation(async () =>
      body.text == null ? undefined : snapshotOf(...toChunks(body.text))
    );
    vi.spyOn(PersistenceService.instance, 'loadScript').mockImplementation(async (_, type) => {
      const script = scripts[type];
      return script == null ? undefined : (Readable.from(script) as fs.ReadStream);
    });
    const request: TrufosRequest = {
      id: randomUUID(),
      parentId: randomUUID(),
      type: 'request',
      lastModified: 0,
      title: 'Scripted Request',
      url: parseUrl(url.toString().replace('https://example.com', '{{host}}')),
      method,
      headers: [{ key: 'X-Own', value: '{{value}}', isActive: true }],
      body: body.request,
    };
    const preparedModel = withVariables(
      new Map([
        ['host', 'https://example.com'],
        ['value', 'resolved'],
      ])
    );
    // the open collection is the one the request was prepared from
    vi.mocked(CollectionStateService.instance.read).mockImplementation(
      async (reader) => await reader(preparedModel)
    );
    vi.mocked(CollectionStateService.instance.applyTo).mockImplementation(async (_, plan) => {
      plan(preparedModel);
      return preparedModel;
    });

    const response = await httpService.fetchAsync(await prepare(request, preparedModel), recorder);

    const logs: Partial<Record<ScriptType, unknown[]>> = {};
    for (const [{ script, level, args }] of recorder.scriptLog.mock.calls) {
      expect(level).toBe('info');
      logs[script] = args;
    }
    return { response, logs };
  }

  it('fetchAsync() should provide the request as defined to the pre-request script', async () => {
    // Act
    const { logs } = await runScripts(new URL('https://example.com/api/pre'), 'OK', {
      [ScriptType.PRE_REQUEST]: `console.log(trufos.request.method, trufos.request.url,
        trufos.request.headers, await trufos.request.text(), trufos.response);`,
    });

    // Assert
    expect(logs[ScriptType.PRE_REQUEST]).toEqual([
      'GET',
      '{{host}}/api/pre',
      { 'x-own': '{{value}}' },
      undefined,
      undefined,
    ]);
  });

  it('fetchAsync() should provide the request as sent and the response to the post-response script', async () => {
    // Act
    const { logs } = await runScripts(new URL('https://example.com/api/post'), '{"token":"abc"}', {
      [ScriptType.POST_RESPONSE]: `const { request, response } = trufos;
        console.log(request.url, request.headers['x-own'], typeof request.headers['user-agent'],
          response.status, response.headers['x-test'], typeof response.duration, response.size,
          (await response.json()).token);`,
    });

    // Assert
    expect(logs[ScriptType.POST_RESPONSE]).toEqual([
      'https://example.com/api/post',
      'resolved',
      'string',
      200,
      'yes',
      'number',
      15,
      'abc',
    ]);
  });

  it('fetchAsync() should provide the text body as defined to the pre-request script', async () => {
    // Arrange: larger than the high water mark of the file, so it is read in several chunks
    const text = 'name={{value}};' + 'a'.repeat(100_000);
    const sentBodies = captureSentBodies();

    // Act
    const { logs } = await runScripts(
      new URL('https://example.com/api/pre-body'),
      'OK',
      { [ScriptType.PRE_REQUEST]: `console.log((await trufos.request.text()).slice(0, 15));` },
      { request: { type: RequestBodyType.TEXT, mimeType: 'text/plain' }, text },
      RequestMethod.POST
    );

    // Assert
    expect(logs[ScriptType.PRE_REQUEST]).toEqual(['name={{value}};']);
    expect(sentBodies).toEqual([text.replace('{{value}}', 'resolved')]);
  });

  it('fetchAsync() should provide the text body as sent to the post-response script', async () => {
    // Act
    const { logs } = await runScripts(
      new URL('https://example.com/api/post-body'),
      'OK',
      { [ScriptType.POST_RESPONSE]: `console.log(await trufos.request.text());` },
      { request: { type: RequestBodyType.TEXT, mimeType: 'text/plain' }, text: 'name={{value}}' }
    );

    // Assert
    expect(logs[ScriptType.POST_RESPONSE]).toEqual(['name=resolved']);
  });

  it('fetchAsync() should provide the random values that were sent to the post-response script', async () => {
    // Arrange
    const sentBodies = captureSentBodies();

    // Act
    const { logs } = await runScripts(
      new URL('https://example.com/api/random'),
      'OK',
      { [ScriptType.POST_RESPONSE]: `console.log(await trufos.request.text());` },
      { request: { type: RequestBodyType.TEXT, mimeType: 'text/plain' }, text: '{{$randomUuid}}' },
      RequestMethod.POST
    );

    // Assert: the script sees the UUID the server received, not a newly generated one
    const [scriptText] = logs[ScriptType.POST_RESPONSE] ?? [];
    expect(scriptText).toMatch(/^[0-9a-f-]{36}$/);
    expect(sentBodies).toEqual([scriptText]);
  });

  it('fetchAsync() should provide the sent part of a body the server did not read to the post-response script', async () => {
    // Arrange: the mock server does not read streamed bodies
    const text = 'a'.repeat(1_000_000);

    // Act
    const { logs } = await runScripts(
      new URL('https://example.com/api/unread-body'),
      'OK',
      { [ScriptType.POST_RESPONSE]: `console.log(typeof (await trufos.request.text()));` },
      { request: { type: RequestBodyType.TEXT, mimeType: 'text/plain' }, text }
    );

    // Assert: no timeout
    expect(logs[ScriptType.POST_RESPONSE]).toEqual(['string']);
  });

  it('fetchAsync() should settle the copy of a body the server did not read once the response is received', async () => {
    // Arrange: the mock server does not read streamed bodies, and no script reads the body
    const url = new URL('https://example.com/api/unread-without-script');
    const httpService = setupMockHttpService(url, 'OK');
    vi.spyOn(PersistenceService.instance, 'openBodyFile').mockImplementation(async () =>
      snapshotOf(...toChunks('a'.repeat(1_000_000)))
    );
    const request: TrufosRequest = {
      id: randomUUID(),
      parentId: randomUUID(),
      type: 'request',
      lastModified: 0,
      title: 'Unread Body',
      url: parseUrl(url.toString()),
      method: RequestMethod.GET,
      headers: [],
      body: { type: RequestBodyType.TEXT, mimeType: 'text/plain' },
    };

    // Act
    await httpService.fetchAsync(await prepare(request), recorder);

    // Assert
    // nothing else settles the copy, so awaiting it would time out the test otherwise
    const bodyCopy: BodyCopy | undefined = recorder.sent.mock.calls[0]?.[1];
    expect(bodyCopy).toBeDefined();
    await bodyCopy?.done;
  });

  it('fetchAsync() should provide a file body as it is to scripts', async () => {
    // Act
    const { logs } = await runScripts(
      new URL('https://example.com/api/file'),
      'OK',
      {
        [ScriptType.PRE_REQUEST]: `console.log(await trufos.request.text());`,
        [ScriptType.POST_RESPONSE]: `console.log(await trufos.request.text());`,
      },
      {
        request: { type: RequestBodyType.FILE, filePath: '/payload.json' },
        text: '{"value":"{{value}}"}',
      },
      RequestMethod.POST
    );

    // Assert: unlike a text body, a file body is sent without resolving its variables
    expect(logs).toEqual({
      [ScriptType.PRE_REQUEST]: ['{"value":"{{value}}"}'],
      [ScriptType.POST_RESPONSE]: ['{"value":"{{value}}"}'],
    });
  });

  it('fetchAsync() should not provide a form data body as text to scripts', async () => {
    // Act
    const { logs } = await runScripts(
      new URL('https://example.com/api/form'),
      'OK',
      {
        [ScriptType.PRE_REQUEST]: `console.log(await trufos.request.text());`,
        [ScriptType.POST_RESPONSE]: `console.log(await trufos.request.text());`,
      },
      {
        request: {
          type: RequestBodyType.FORM_DATA,
          fields: [
            {
              key: 'a',
              isActive: true,
              value: { type: RequestBodyType.TEXT, mimeType: 'text/plain', text: 'b' },
            },
          ],
        },
      }
    );

    // Assert
    expect(logs).toEqual({
      [ScriptType.PRE_REQUEST]: [undefined],
      [ScriptType.POST_RESPONSE]: [undefined],
    });
  });

  it('fetchAsync() should not let a post-response script read a body larger than the limit', async () => {
    // Act
    const body = 'a'.repeat(BODY_SIZE_LIMIT + 1);
    const { response, logs } = await runScripts(new URL('https://example.com/api/large'), body, {
      [ScriptType.POST_RESPONSE]: `console.log(trufos.response.size,
        await trufos.response.text().catch((error) => error.message));`,
    });

    // Assert
    expect(logs[ScriptType.POST_RESPONSE]).toEqual([
      BODY_SIZE_LIMIT + 1,
      'The body is larger than 5 MB and cannot be read by scripts.',
    ]);
    expect(response.body?.size).toBe(BODY_SIZE_LIMIT + 1);
  });

  it('fetchAsync() should resolve the URL, auth and headers with the variables the pre-request script set', async () => {
    // Arrange
    const url = new URL('https://example.com/api/scripted');
    mockAgent.get(url.origin).intercept({ path: url.pathname }).reply(200, 'OK');
    const httpService = new HttpService({ get: async () => mockAgent });
    vi.spyOn(PersistenceService.instance, 'loadScript').mockImplementation(async (_, type) =>
      type === ScriptType.PRE_REQUEST ? (Readable.from('pre') as fs.ReadStream) : undefined
    );
    const scripted = withVariables(
      new Map([
        ['path', 'scripted'],
        ['token', 'from-script'],
      ])
    );
    vi.spyOn(ScriptingService.instance, 'executeScript').mockImplementation(
      async ({ type, model: scriptModel }) =>
        type === ScriptType.PRE_REQUEST ? scripted : scriptModel
    );
    const request: TrufosRequest = {
      id: randomUUID(),
      parentId: randomUUID(),
      type: 'request',
      lastModified: 0,
      title: 'Scripted Request',
      url: parseUrl('https://example.com/api/{{ path }}'),
      method: RequestMethod.GET,
      headers: [{ key: 'X-Token', value: '{{ token }}', isActive: true }],
      body: { type: RequestBodyType.TEXT, mimeType: 'text/plain' },
      auth: { type: AuthorizationType.BEARER, token: '{{ token }}' },
    };

    // Act
    await httpService.fetchAsync(await prepare(request), recorder);

    // Assert
    const lastCall = mockAgent.getCallHistory()?.lastCall();
    expect(lastCall?.path).toBe(url.pathname);
    expect(lastCall?.headers).toMatchObject({
      'x-token': ['from-script'],
      authorization: ['Bearer from-script'],
    });
  });
});
