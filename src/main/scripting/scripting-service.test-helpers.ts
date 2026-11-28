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
    readText: () => Promise.resolve('{"user":"me"}'),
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
    readText: () => Promise.resolve('{"token":"abc"}'),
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
  }: { type?: ScriptType; model?: CollectionModel; http?: ScriptHttpSources } = {}
): Promise<CollectionModel> {
  return ScriptingService.instance.executeScript(code, type, log, model, sources);
}

/** Runs a pre-request script and expects it to not report an error. */
export async function expectNoError(code: string): Promise<void> {
  await run(code);
  expect(log).not.toHaveBeenCalledWith(expect.objectContaining({ level: 'error' }));
}

/**
 * Starts a script that waits for the test before it runs the given code.
 * @returns how to let the script continue, and the running script
 */
export async function startWaiting(
  code: string,
  options: { type?: ScriptType; http?: ScriptHttpSources } = {}
): Promise<{ resume: () => void; executing: Promise<CollectionModel> }> {
  const executing = run(`await new Promise((resolve) => console.log(resolve));\n${code}`, options);
  await vi.waitFor(() => expect(log).toHaveBeenCalled());
  const [[{ args }]] = log.mock.calls;
  log.mockClear();
  return { resume: args[0] as () => void, executing };
}
