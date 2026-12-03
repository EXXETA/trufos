import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  AuthorizationType,
  Collection,
  DisplayableError,
  type Folder,
  FormDataValueType,
  type ImportWarning,
  RequestBodyType,
  RequestMethod,
  type TrufosRequest,
} from 'shim/plugin';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { testFileSystem, testLogger } from '../../plugin.test-helpers';
import { HarImporter } from './har-importer';

interface HarRequest {
  method?: string;
  url?: string;
  headers?: { name: string; value: string }[];
  postData?: Record<string, unknown>;
}

/** @returns an entry of a HAR file with a response, which is not imported */
function entry({ method = 'GET', url = 'https://api.example.com/', ...rest }: HarRequest = {}) {
  return {
    startedDateTime: '2026-12-03T10:00:00.000Z',
    request: { method, url, httpVersion: 'HTTP/2', headers: [], cookies: [], ...rest },
    response: { status: 200, content: { size: 2, mimeType: 'text/plain', text: 'ok' } },
  };
}

let tmp: string;
beforeAll(async () => {
  tmp = await fs.mkdtemp(path.join(tmpdir(), 'har-import-test-'));
});

/** Imports a HAR file with the given entries. */
async function importHar(
  entries: unknown[],
  { fileName = 'capture.har', reportWarning = vi.fn<(warning: ImportWarning) => void>() } = {}
): Promise<Collection> {
  const filePath = path.join(tmp, fileName);
  await fs.writeFile(filePath, JSON.stringify({ log: { version: '1.2', entries } }));
  return await new HarImporter(testLogger, testFileSystem).importCollection(
    filePath,
    reportWarning
  );
}

/** Imports a HAR file with the given entries and returns its requests in order. */
async function importRequests(...entries: unknown[]): Promise<TrufosRequest[]> {
  const collection = await importHar(entries);
  return collection.children.flatMap((folder) => (folder as Folder).children as TrufosRequest[]);
}

/** Imports a single request. */
async function importRequest(request: HarRequest): Promise<TrufosRequest> {
  const [imported] = await importRequests(entry(request));
  return imported;
}

describe('HarImporter', () => {
  it('names the collection after the file', async () => {
    const collection = await importHar([entry()], { fileName: 'my capture.har' });

    expect(collection.title).toBe('my capture');
  });

  it('produces a valid collection', async () => {
    const collection = await importHar([
      entry(),
      entry({ method: 'POST', postData: { mimeType: 'application/json', text: '{}' } }),
    ]);

    expect(Collection.safeParse(collection).success).toBe(true);
  });

  it('groups requests by host and port', async () => {
    const collection = await importHar([
      entry({ url: 'http://localhost:3000/a' }),
      entry({ url: 'http://localhost:8080/b' }),
      entry({ url: 'http://localhost:3000/c' }),
    ]);

    const folders = collection.children as Folder[];
    expect(folders.map(({ title }) => title)).toEqual(['localhost:3000', 'localhost:8080']);
    expect(folders.map((folder) => folder.children.map(({ title }) => title))).toEqual([
      ['GET /a', 'GET /c'],
      ['GET /b'],
    ]);
    for (const folder of folders) {
      expect(folder.parentId).toBe(collection.id);
      for (const child of folder.children) expect(child.parentId).toBe(folder.id);
    }
  });

  it('titles requests by method and path', async () => {
    const request = await importRequest({
      method: 'post',
      url: 'https://api.example.com/users/1?x=1',
    });

    expect(request.title).toBe('POST /users/1');
    expect(request.method).toBe(RequestMethod.POST);
  });

  it('cuts long titles', async () => {
    const segments = Array.from({ length: 20 }, (_, i) => `segment-${i}`).join('/');

    const request = await importRequest({ url: `https://api.example.com/${segments}` });

    expect(request.title.length).toBeLessThanOrEqual(100);
    expect(request.title.startsWith('GET /segment-0/')).toBe(true);
  });

  it('keeps the query as captured', async () => {
    const request = await importRequest({ url: 'https://api.example.com/search?q=a%20b&flag#top' });

    expect(request.url).toEqual({
      base: 'https://api.example.com/search',
      query: [
        { key: 'q', value: 'a%20b', isActive: true },
        { key: 'flag', value: undefined, isActive: true },
      ],
    });
  });

  it('leaves out headers that are set automatically', async () => {
    const automatic = [
      ':authority',
      ':method',
      'Host',
      'content-length',
      'Connection',
      'Keep-Alive',
      'Proxy-Connection',
      'Transfer-Encoding',
      'TE',
      'Upgrade',
      // Trufos does not decompress responses
      'Accept-Encoding',
    ];

    const request = await importRequest({
      headers: [
        ...automatic.map((name) => ({ name, value: 'x' })),
        { name: 'Accept', value: 'application/json' },
        { name: 'Cookie', value: 'session=1' },
      ],
    });

    expect(request.headers).toEqual([
      { key: 'Accept', value: 'application/json', isActive: true },
      { key: 'Cookie', value: 'session=1', isActive: true },
    ]);
  });

  it('imports a bearer authorization as auth', async () => {
    const request = await importRequest({
      headers: [{ name: 'authorization', value: 'Bearer abc' }],
    });

    expect(request.auth).toEqual({ type: AuthorizationType.BEARER, token: 'abc' });
    expect(request.headers).toEqual([]);
  });

  it('imports a basic authorization as auth', async () => {
    const credentials = Buffer.from('user:pä:ss').toString('base64');

    const request = await importRequest({
      headers: [{ name: 'Authorization', value: `Basic ${credentials}` }],
    });

    expect(request.auth).toEqual({
      type: AuthorizationType.BASIC,
      username: 'user',
      password: 'pä:ss',
    });
    expect(request.headers).toEqual([]);
  });

  it.each(['Digest username="a"', 'Basic not-base64-without-colon'])(
    'keeps the authorization "%s" as a header',
    async (value) => {
      const request = await importRequest({ headers: [{ name: 'Authorization', value }] });

      expect(request.auth).toEqual({ type: AuthorizationType.INHERIT });
      expect(request.headers).toEqual([{ key: 'Authorization', value, isActive: true }]);
    }
  );

  it('imports a request without body', async () => {
    const request = await importRequest({ headers: [{ name: 'Content-Type', value: 'text/x' }] });

    expect(request.body).toEqual({ type: RequestBodyType.NONE });
    expect(request.headers).toEqual([{ key: 'Content-Type', value: 'text/x', isActive: true }]);
  });

  it('imports a text body', async () => {
    const request = await importRequest({
      method: 'POST',
      headers: [{ name: 'Content-Type', value: 'application/json' }],
      postData: { mimeType: 'application/json', text: '{"a":1}' },
    });

    expect(request.body).toEqual({
      type: RequestBodyType.TEXT,
      text: '{"a":1}',
      mimeType: 'application/json',
    });
    expect(request.headers).toEqual([]);
  });

  it('takes the mime type of a text body from the content type header', async () => {
    const request = await importRequest({
      method: 'POST',
      headers: [{ name: 'content-type', value: 'application/xml' }],
      postData: { text: '<a/>' },
    });

    expect(request.body).toEqual({
      type: RequestBodyType.TEXT,
      text: '<a/>',
      mimeType: 'application/xml',
    });
  });

  it('imports a text body without mime type as plain text', async () => {
    const request = await importRequest({ method: 'POST', postData: { text: 'hello' } });

    expect(request.body).toEqual({
      type: RequestBodyType.TEXT,
      text: 'hello',
      mimeType: 'text/plain',
    });
  });

  it('imports multipart params as form data', async () => {
    const reportWarning = vi.fn();
    const collection = await importHar(
      [
        entry({
          method: 'POST',
          url: 'https://api.example.com/upload',
          headers: [{ name: 'Content-Type', value: 'multipart/form-data; boundary=----x' }],
          postData: {
            mimeType: 'multipart/form-data; boundary=----x',
            text: '------x\r\n...',
            params: [
              { name: 'title', value: 'Hello' },
              { name: 'file', fileName: 'a.png', contentType: 'image/png' },
            ],
          },
        }),
      ],
      { reportWarning }
    );
    const request = (collection.children[0] as Folder).children[0] as TrufosRequest;

    expect(request.body).toEqual({
      type: RequestBodyType.FORM_DATA,
      fields: [
        {
          key: 'title',
          isActive: true,
          value: { type: FormDataValueType.TEXT, text: 'Hello', mimeType: 'text/plain' },
        },
        {
          key: 'file',
          isActive: true,
          value: { type: FormDataValueType.FILE, mimeType: 'image/png' },
        },
      ],
    });
    expect(request.headers).toEqual([]);
    expect(reportWarning).toHaveBeenCalledExactlyOnceWith({
      itemName: 'POST /upload',
      itemType: 'request',
      message:
        'The files of the form fields "file" are not part of the HAR file. ' +
        'Select them again before sending the request.',
    });
  });

  it('builds a url-encoded body from params', async () => {
    const request = await importRequest({
      method: 'POST',
      postData: {
        mimeType: 'application/x-www-form-urlencoded',
        params: [
          { name: 'a', value: '1' },
          { name: 'b', value: 'x y' },
        ],
      },
    });

    expect(request.body).toEqual({
      type: RequestBodyType.TEXT,
      text: 'a=1&b=x+y',
      mimeType: 'application/x-www-form-urlencoded',
    });
  });

  it('imports no body for post data without text or params', async () => {
    const reportWarning = vi.fn();
    const collection = await importHar(
      [entry({ method: 'POST', postData: { mimeType: 'application/octet-stream' } })],
      { reportWarning }
    );
    const request = (collection.children[0] as Folder).children[0] as TrufosRequest;

    expect(request.body).toEqual({ type: RequestBodyType.NONE });
    expect(reportWarning).toHaveBeenCalledExactlyOnceWith({
      itemName: 'POST /',
      itemType: 'request',
      message: 'The body is not imported, because the HAR file does not contain it.',
    });
  });

  it('skips entries it cannot import', async () => {
    const reportWarning = vi.fn();
    const collection = await importHar(
      [
        entry({ url: 'data:image/png;base64,AAAA' }),
        entry({ url: 'wss://api.example.com/socket' }),
        entry({ method: 'FOO' }),
        { request: { url: 'https://api.example.com/' } },
        entry(),
      ],
      { reportWarning }
    );

    expect((collection.children[0] as Folder).children).toHaveLength(1);
    expect(reportWarning.mock.calls.map(([warning]) => warning)).toEqual([
      {
        itemName: 'capture',
        itemType: 'collection',
        message: 'Skipped 2 entries without an HTTP URL.',
      },
      {
        itemName: 'capture',
        itemType: 'collection',
        message: 'Skipped 1 entry with an unsupported method.',
      },
      {
        itemName: 'capture',
        itemType: 'collection',
        message: 'Skipped 1 entry that could not be read.',
      },
    ]);
  });

  it.each([
    ['not JSON', 'not json'],
    ['not a HAR file', JSON.stringify({ info: { name: 'Postman' }, item: [] })],
  ])('rejects a file that is %s', async (_, content) => {
    const filePath = path.join(tmp, 'invalid.har');
    await fs.writeFile(filePath, content);

    const result = new HarImporter(testLogger, testFileSystem).importCollection(filePath, vi.fn());

    await expect(result).rejects.toThrow(DisplayableError);
    await expect(result).rejects.toMatchObject({ title: 'Import Error' });
  });
});
