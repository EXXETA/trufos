import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  newQuickJSWASMModuleFromVariant,
  type QuickJSContext,
  type QuickJSWASMModule,
} from 'quickjs-emscripten-core';
import debugVariant from '@jitl/quickjs-ng-wasmfile-debug-sync';
import type { ScriptLogger } from 'main/network/service/request-recorder';
import { ScriptType } from 'shim/scripting';
import { normalizeCollection } from 'shim/collection-model';
import { ScriptRuntime } from './quickjs-engine';
import { createScriptingApi } from './scripting-api';
import type { ScriptHttpSources, ScriptRequestSource, ScriptResponseSource } from './script-http';
import { ScriptVariables } from './script-variables';

const model = normalizeCollection(
  {
    id: 'collection',
    type: 'collection',
    title: 'Collection',
    dirPath: '/collection',
    isDefault: false,
    lastModified: 0,
    children: [],
    variables: {},
    environments: { dev: { variables: {} } },
  },
  [],
  'dev'
);

function requestSource(overrides: Partial<ScriptRequestSource> = {}): ScriptRequestSource {
  return {
    method: 'POST',
    url: 'http://localhost/login',
    headers: { accept: 'application/json', 'set-cookie': ['a=1', 'b=2'] },
    text: vi.fn(() => Promise.resolve('{"user":"me"}')),
    ...overrides,
  };
}

function responseSource(overrides: Partial<ScriptResponseSource> = {}): ScriptResponseSource {
  return {
    status: 200,
    statusText: 'OK',
    headers: { 'content-type': 'application/json' },
    duration: 12,
    size: 7,
    text: vi.fn(() => Promise.resolve('{"a":1}')),
    ...overrides,
  };
}

describe('createScriptingApi()', () => {
  let runtime: ScriptRuntime;
  let context: QuickJSContext;
  let variables: ScriptVariables;
  const log = vi.fn<ScriptLogger>();

  /** Replaces the runtime of the test with one of the given engine. */
  async function useRuntime(module?: QuickJSWASMModule): Promise<void> {
    if (context?.alive) runtime.dispose();
    runtime = await ScriptRuntime.create({
      timeoutMs: 5000,
      memoryLimit: 64 * 1024 * 1024,
      stackSize: 256 * 1024,
      module,
    });
    context = runtime.context;
  }

  /** Replaces the runtime of the test with one of the debug build, which aborts on leaked objects. */
  async function useDebugRuntime(): Promise<void> {
    await useRuntime(await newQuickJSWASMModuleFromVariant(debugVariant));
  }

  /** Expects the runtime to dispose without objects of the script still alive. */
  function expectDisposedWithoutLeaks(): void {
    const errors = vi.spyOn(logger, 'error');
    runtime.dispose();
    expect(errors).not.toHaveBeenCalled();
  }

  /** Installs the API for the given sources. */
  function install(http: ScriptHttpSources = { request: requestSource() }): void {
    runtime.expose(
      createScriptingApi({
        type: ScriptType.PRE_REQUEST,
        log,
        variables,
        http,
        version: '1.0.0',
      })
    );
  }

  /** Runs guest code as the body of an async function and returns what it returns. */
  async function evalAsync(code: string): Promise<unknown> {
    const promise = context.unwrapResult(context.evalCode(`(async () => {${code}\n})()`));
    const settled = context.resolvePromise(promise);
    promise.dispose();
    context.runtime.executePendingJobs().dispose();
    const result = await settled;
    if (result.error) {
      const error = context.dump(result.error);
      result.error.dispose();
      throw error;
    }
    const value: unknown = context.dump(result.value);
    result.value.dispose();
    return value;
  }

  beforeEach(async () => {
    vi.clearAllMocks();
    await useRuntime();
    variables = new ScriptVariables(model);
  });

  afterEach(() => {
    if (context.alive) runtime.dispose();
  });

  it('should provide the method, URL and headers of the request', async () => {
    // Arrange
    install();

    // Act
    const result = await evalAsync(
      `const { method, url, headers } = trufos.request; return { method, url, headers };`
    );

    // Assert
    expect(result).toEqual({
      method: 'POST',
      url: 'http://localhost/login',
      headers: { accept: 'application/json', 'set-cookie': ['a=1', 'b=2'] },
    });
  });

  it('should parse the request body into objects of the script', async () => {
    // Arrange
    install();

    // Act
    const result = await evalAsync(
      `const body = await trufos.request.json(); return [body, body instanceof Object];`
    );

    // Assert
    expect(result).toEqual([{ user: 'me' }, true]);
  });

  it('should read the body once', async () => {
    // Arrange
    const request = requestSource();
    install({ request });

    // Act
    await evalAsync(
      `await trufos.request.text(); await trufos.request.text(); await trufos.request.json();`
    );

    // Assert
    expect(request.text).toHaveBeenCalledOnce();
  });

  it('should reject json() of a request without text body', async () => {
    // Arrange
    install({ request: requestSource({ text: () => Promise.resolve(undefined) }) });

    // Act & Assert
    await expect(evalAsync('await trufos.request.json();')).rejects.toMatchObject({
      message: 'The request has no text body.',
    });
  });

  it('should provide the status of the response', async () => {
    // Arrange
    install({ request: requestSource(), response: responseSource() });

    // Act
    const result = await evalAsync(
      `const { status, statusText, duration, size } = trufos.response; return { status, statusText, duration, size };`
    );

    // Assert
    expect(result).toEqual({ status: 200, statusText: 'OK', duration: 12, size: 7 });
  });

  it('should reject json() of a body that is not JSON with a SyntaxError of the script', async () => {
    // Arrange
    install({
      request: requestSource(),
      response: responseSource({ text: () => Promise.resolve('nope') }),
    });

    // Act & Assert
    await expect(
      evalAsync(
        `try { await trufos.response.json(); } catch (e) { return [e instanceof SyntaxError, e.name]; }`
      )
    ).resolves.toEqual([true, 'SyntaxError']);
  });

  it('should reject text() with the message of a failed read, and keep the size readable', async () => {
    // Arrange
    install({
      request: requestSource(),
      response: responseSource({
        size: 6_000_000,
        text: () => Promise.reject(new Error('too large')),
      }),
    });

    // Act & Assert
    await expect(
      evalAsync(
        `try { await trufos.response.text(); } catch (e) { return [e.message, trufos.response.size]; }`
      )
    ).resolves.toEqual(['too large', 6_000_000]);
  });

  it('should not let scripts change or replace the API', async () => {
    // Arrange
    install({ request: requestSource(), response: responseSource() });

    // Act
    const result = await evalAsync(
      `trufos.response.status = 500; trufos.response.headers.x = 'y'; try { trufos = 1; } catch {}
       return [trufos.response.status, trufos.response.headers.x === undefined, typeof trufos];`
    );

    // Assert
    expect(result).toEqual([200, true, 'object']);
  });

  it('should not provide a response without a response source', async () => {
    // Arrange
    install();

    // Act & Assert
    await expect(evalAsync('return trufos.response === undefined;')).resolves.toBe(true);
  });

  it('should provide the version', async () => {
    // Arrange
    install();

    // Act & Assert
    await expect(evalAsync('return trufos.version;')).resolves.toBe('1.0.0');
  });

  it('should let a script read its own writes', async () => {
    // Arrange
    install();

    // Act
    const result = await evalAsync(
      `trufos.setCollectionVariable('a', '1'); trufos.setEnvironmentVariable('b', { value: '2', secret: true });
       return [trufos.getCollectionVariable('a'), trufos.getEnvironmentVariable('b'), trufos.getEnvironmentVariable('b', 'missing')];`
    );

    // Assert
    expect(result).toEqual(['1', '2', null]);
    expect(variables.operations).toEqual([
      { target: { type: 'collection' }, name: 'a', value: '1' },
      {
        target: { type: 'environment', key: 'dev' },
        name: 'b',
        value: { value: '2', secret: true },
      },
    ]);
  });

  it('should throw an invalid variable into the script', async () => {
    // Arrange
    install();

    // Act
    const result = await evalAsync(
      `try { trufos.setCollectionVariable('a', { value: 1 }); } catch (e) { return e instanceof Error; }`
    );

    // Assert
    expect(result).toBe(true);
    expect(variables.operations).toEqual([]);
  });

  it.each([
    ['a collection variable of a name that is not a string', 'trufos.getCollectionVariable({})'],
    [
      'an environment variable of a key that is not a string',
      "trufos.getEnvironmentVariable('x', 42)",
    ],
    [
      'an environment variable of a name that is not a string',
      'trufos.setEnvironmentVariable(1, "v")',
    ],
  ])('should throw reading or setting %s into the script', async (_, call) => {
    // Arrange
    install();

    // Act
    const result = await evalAsync(
      `try { ${call}; return false; } catch (e) { return e instanceof Error; }`
    );

    // Assert
    expect(result).toBe(true);
    expect(variables.operations).toEqual([]);
  });

  it.each([
    ['() => true', `console.log({ a: 1 });`, { a: 1 }],
    [
      '() => false',
      `console.log(new TypeError('t'));`,
      // a host error, not the plain object a dumped error would be
      expect.any(Error),
    ],
  ])(
    'should copy logged values the same after the script set Error.isError to %s',
    async (fn, code, expected) => {
      // Arrange
      install();

      // Act
      await evalAsync(`Error.isError = ${fn};\n${code}`);

      // Assert
      expect(log).toHaveBeenCalledWith(expect.objectContaining({ args: [expected] }));
    }
  );

  it('should log the arguments of the console', async () => {
    // Arrange
    install();

    // Act
    await evalAsync(`console.log('x', 1, { a: [1] }); console.error('e');`);

    // Assert
    expect(log.mock.calls).toEqual([
      [{ script: ScriptType.PRE_REQUEST, level: 'info', args: ['x', 1, { a: [1] }] }],
      [{ script: ScriptType.PRE_REQUEST, level: 'error', args: ['e'] }],
    ]);
  });

  it('should log values that cannot be copied as descriptions', async () => {
    // Arrange
    install();

    // Act
    await evalAsync(
      `const cyclic = {}; cyclic.self = cyclic; console.log(function resolve() {}, Symbol('s'), cyclic, 1n);`
    );

    // Assert
    expect(log).toHaveBeenCalledWith({
      script: ScriptType.PRE_REQUEST,
      level: 'info',
      args: ['[function resolve]', 'Symbol(s)', '[object Object]', '1n'],
    });
  });

  it('should log errors of the script as errors', async () => {
    // Arrange
    install();

    // Act
    await evalAsync(`console.log(new TypeError('t'));`);

    // Assert
    const [[{ args }]] = log.mock.calls;
    expect(args[0]).toBeInstanceOf(Error);
    expect(args[0]).toMatchObject({ name: 'TypeError', message: 't' });
  });

  it('should ignore a body read that finishes after the runtime was disposed', async () => {
    // Arrange
    let finish!: (text: string) => void;
    install({
      request: requestSource({
        text: () => new Promise<string>((resolve) => (finish = resolve)),
      }),
    });
    const promise = context.unwrapResult(context.evalCode('trufos.request.text()'));
    promise.dispose();
    const rejections = vi.fn();
    process.on('unhandledRejection', rejections);

    // Act
    runtime.dispose();
    finish('late');
    await new Promise((resolve) => setImmediate(resolve));
    process.off('unhandledRejection', rejections);

    // Assert
    expect(rejections).not.toHaveBeenCalled();
  });

  it('should not give scripts access to the host', async () => {
    // Arrange
    install();

    // Act & Assert
    await expect(
      evalAsync(`return trufos.constructor.constructor('return typeof process')();`)
    ).resolves.toBe('undefined');
  });

  it('should not leak a body read that never finishes', async () => {
    // Arrange
    await useDebugRuntime();
    install({ request: requestSource({ text: () => new Promise<string>(() => {}) }) });
    context.unwrapResult(context.evalCode('trufos.request.text()')).dispose();

    // Act & Assert
    expectDisposedWithoutLeaks();
  });

  it('should not leak handles', async () => {
    // Arrange
    await useDebugRuntime();
    install({ request: requestSource(), response: responseSource() });

    // Act
    await evalAsync(
      `await trufos.request.text(); await trufos.response.json(); console.log({ a: 1 }, () => {});
       trufos.setCollectionVariable('a', '1'); trufos.getCollectionVariable('a');
       trufos.setEnvironmentVariable('b', '2'); trufos.getEnvironmentVariable('b');`
    );

    // Assert
    expectDisposedWithoutLeaks();
  });
});
