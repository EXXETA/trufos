import { HttpService } from './http-service';
import undici, { MockAgent } from 'undici';
import { RequestBodyType, TrufosRequest } from 'shim/objects/request';
import { randomUUID } from 'node:crypto';
import { IncomingHttpHeaders } from 'undici/types/header';
import { beforeAll, beforeEach, vi, type Mock } from 'vitest';
import type { FileSnapshot } from 'main/util/fs-util';
import { BodyStore } from 'main/network/service/body-store';
import { PersistenceService } from 'main/persistence/service/persistence-service';
import { Readable } from 'node:stream';
import { text as readText } from 'node:stream/consumers';
import type { RequestRecorder } from 'main/network/service/request-recorder';
import type { ScriptLogger } from 'main/scripting/script-http';
import {
  CollectionChangedError,
  CollectionStateService,
  type PreparedRequest,
} from 'main/collection-state/collection-state-service';
import { type CollectionModel, normalizeCollection } from 'shim/collection-model';

export const mockAgent = new MockAgent({ connections: 1 });
export const recorder = {
  sent: vi.fn(),
  scriptLog: vi.fn<ScriptLogger>(),
} satisfies RequestRecorder;
export const model = normalizeCollection({
  id: randomUUID(),
  type: 'collection',
  title: 'Collection',
  dirPath: '/collection',
  isDefault: false,
  lastModified: 0,
  variables: {},
  environments: {},
  children: [],
});

/** Returns the model with the given collection variables. */
export function withVariables(variables: Map<string, string>): CollectionModel {
  const collectionVariables = Object.fromEntries(
    [...variables].map(([key, value]) => [key, { value }])
  );
  return { ...model, collection: { ...model.collection, variables: collectionVariables } };
}

/** Prepares a request the way `CollectionStateService.prepareRequest()` does. */
export async function prepare(
  request: TrufosRequest,
  preparedModel: CollectionModel = model
): Promise<PreparedRequest> {
  return {
    request,
    model: preparedModel,
    ...(await PersistenceService.instance.openRequestFiles(request)),
  };
}
export const responseBodyService = BodyStore.instance;

/** Registers the mocks the tests of `fetchAsync()` share. Call it inside their `describe()`. */
export function useFetchMocks(): void {
  beforeAll(() => {
    mockAgent.disableNetConnect();
    mockAgent.enableCallHistory();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
    // @ts-expect-error loadScript mock returns null but type expects ReadStream | null
    vi.spyOn(PersistenceService.instance, 'loadScript').mockResolvedValue(null);
    // The text bodies of the tests are not in a collection, while their file bodies are real files.
    const openBodyFile = PersistenceService.instance.openBodyFile.bind(PersistenceService.instance);
    vi.spyOn(PersistenceService.instance, 'openBodyFile').mockImplementation(async (request) =>
      request.body.type === RequestBodyType.FILE ? await openBodyFile(request) : undefined
    );
    vi.spyOn(CollectionStateService.instance, 'read').mockImplementation(
      async (reader) => await reader(model)
    );
    vi.spyOn(CollectionStateService.instance, 'applyTo').mockImplementation(
      async (collectionId, plan) => {
        if (model.collection.id !== collectionId) throw new CollectionChangedError();
        plan(model);
        return model;
      }
    );
  });
}
/**
 * Records the streamed bodies the requests are sent with, as the mock server does not read them.
 * @returns the bodies, in the order they are sent
 */
export function captureSentBodies(): string[] {
  const bodies: string[] = [];
  const send = undici.request;
  vi.spyOn(undici, 'request').mockImplementation(async (url, options) => {
    const body = options?.body;
    if (!(body instanceof Readable)) return await send(url, options);
    const text = await readText(body);
    bodies.push(text);
    return await send(url, { ...options, body: text });
  });
  return bodies;
}

/** A text body that streams the given chunks each time, like a file opened when it is prepared. */
export function snapshotOf(
  ...chunks: (string | Buffer)[]
): FileSnapshot & { close: Mock<() => Promise<void>> } {
  const buffers = chunks.map((chunk) => Buffer.from(chunk));
  return {
    size: buffers.reduce((size, buffer) => size + buffer.length, 0),
    stream: () => Readable.from(buffers),
    close: vi.fn(async () => {}),
  };
}

/** Splits a text into chunks of 16 KiB, the way a file is read. */
export function toChunks(text: string): Buffer[] {
  const buffer = Buffer.from(text);
  const chunks: Buffer[] = [];
  for (let i = 0; i < buffer.length; i += 16_384) chunks.push(buffer.subarray(i, i + 16_384));
  return chunks;
}

export function setupMockHttpService(
  url: URL,
  body: object | string | null,
  headers?: IncomingHttpHeaders
) {
  let bodyString;
  switch (typeof body) {
    case 'string':
      bodyString = body;
      break;
    case 'object':
      bodyString = JSON.stringify(body);
      break;
    default:
      bodyString = null;
  }

  const mockClient = mockAgent.get(url.origin);
  mockClient
    .intercept({ path: url.pathname })
    .reply(200, bodyString ?? undefined, { headers: headers });
  return new HttpService({ get: async () => mockAgent });
}
