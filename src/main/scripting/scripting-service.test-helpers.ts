import { beforeEach, expect, vi } from 'vitest';
import { app } from 'electron';
import { vol } from 'memfs';
import type { ScriptLogger } from 'main/network/service/request-recorder';
import { ScriptType } from 'shim/scripting';
import { type CollectionModel, normalizeCollection } from 'shim/collection-model';
import { ScriptingService } from './scripting-service';
import type { ScriptHttpSources } from './script-http';
import { mockState } from './collection-state-mock.test-helpers';

export { mockState };

export const log = vi.fn<ScriptLogger>();

/** The request and response a script runs for, unless a test says otherwise. */
export const http: ScriptHttpSources = {
  request: {
    method: 'POST',
    url: '{{baseUrl}}/login',
    headers: { accept: 'application/json' },
    text: () => Promise.resolve('{"user":"me"}'),
  },
};

/** The request and response a post-response script runs for. */
export const withResponse: ScriptHttpSources = {
  ...http,
  response: {
    status: 200,
    statusText: 'OK',
    headers: { 'content-type': 'application/json' },
    duration: 12,
    size: 17,
    text: () => Promise.resolve('{"token":"abc"}'),
  },
};

/**
 * Resets the mocks and opens the collection the tests run against before each test. Call it inside
 * the `describe()` of the tests. The collection state service has to be mocked with
 * `collectionStateModule` of `collection-state-mock.test-helpers`.
 */
export function useScriptingMocks(): void {
  beforeEach(() => {
    vi.clearAllMocks();
    vol.reset();

    mockState.ref.model = normalizeCollection(
      {
        id: 'collection',
        type: 'collection',
        title: 'Collection',
        dirPath: '/collection',
        isDefault: false,
        lastModified: 0,
        children: [],
        variables: {
          testVar: { value: 'testValue' },
          count: { value: '42' },
        },
        environments: {
          dev: {
            variables: {
              baseUrl: { value: 'http://localhost:3000' },
            },
          },
        },
      },
      [],
      'dev'
    );

    vi.spyOn(app, 'getVersion').mockReturnValue('1.0.0');
  });
}

/**
 * Runs a script, by default a pre-request script for the model of the open collection.
 * @returns the model the script left behind
 */
export function run(
  code: string,
  {
    type = ScriptType.PRE_REQUEST,
    model = mockState.model(),
    http: sources = http,
    service = ScriptingService.instance,
  }: {
    type?: ScriptType;
    model?: CollectionModel;
    http?: ScriptHttpSources;
    service?: ScriptingService;
  } = {}
): Promise<CollectionModel> {
  return service.executeScript({ code, type, log, model, http: sources });
}

/** Runs a pre-request script and expects it to not report an error. */
export async function expectNoError(code: string): Promise<void> {
  await run(code);
  expect(log).not.toHaveBeenCalledWith(expect.objectContaining({ level: 'error' }));
}

/** A body read the test finishes, see {@link startWaiting}. */
export function deferredRead(): { text: () => Promise<string>; finish: () => void } {
  let finish!: () => void;
  const read = new Promise<string>((resolve) => (finish = () => resolve('')));
  return { text: vi.fn(() => read), finish };
}

/**
 * Starts a script that awaits `trufos.request.text()` until the test calls `resume()`, then runs
 * the given code.
 * @returns how to let the script continue, and the running script
 */
export async function startWaiting(
  code: string,
  { type = ScriptType.PRE_REQUEST }: { type?: ScriptType } = {}
): Promise<{ resume: () => void; executing: Promise<CollectionModel> }> {
  const { text, finish } = deferredRead();
  const sources = type === ScriptType.POST_RESPONSE ? withResponse : http;
  const executing = run(`await trufos.request.text();\n${code}`, {
    type,
    http: { ...sources, request: { ...sources.request, text } },
  });
  await vi.waitFor(() => expect(text).toHaveBeenCalled());
  return { resume: finish, executing };
}
