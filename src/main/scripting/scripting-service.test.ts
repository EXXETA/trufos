import { describe, it, expect, vi } from 'vitest';
import { ScriptType } from 'shim/scripting';
import { ScriptCollectionChangedError, ScriptingService } from './scripting-service';
import {
  log,
  mockState,
  run,
  expectNoError,
  deferredRead,
  http,
  startWaiting,
  withResponse,
  useScriptingMocks,
} from './scripting-service.test-helpers';

/** Moves the steady clock of the scripting service ahead of the real one. */
const clock = vi.hoisted(() => ({ offset: 0 }));

vi.mock('main/util/time-util', async (importOriginal) => {
  const actual = await importOriginal<typeof import('main/util/time-util')>();
  return { ...actual, getSteadyTimestamp: () => actual.getSteadyTimestamp() + clock.offset };
});

vi.mock(
  'main/collection-state/collection-state-service',
  async () => (await import('./collection-state-mock.test-helpers.js')).collectionStateModule
);

describe('ScriptingService', () => {
  useScriptingMocks();

  describe('executeScript(, ScriptType.PRE_REQUEST, http) - Basic Execution', () => {
    it('should execute a simple script successfully', async () => {
      // Arrange
      const code = 'const x = 1 + 1; console.log(x);';

      // Act
      await run(code);

      // Assert
      await expectNoError(code);
    });

    it('should provide access to trufos.version in script context', async () => {
      // Arrange
      const code = `
        if (trufos.version !== '1.0.0') {
          throw new Error('Version mismatch: ' + trufos.version);
        }
      `;

      // Act & Assert
      await expectNoError(code);
    });

    it('should execute script with multiple statements', async () => {
      // Arrange
      const code = `
        let result = 0;
        for (let i = 0; i < 5; i++) {
          result += i;
        }
        if (result !== 10) {
          throw new Error('Expected 10, got ' + result);
        }
      `;

      // Act & Assert
      await expectNoError(code);
    });

    it('should prevent modification of frozen trufos API object', async () => {
      // Arrange
      const code = `
        const original = trufos.version;
        try {
          trufos.version = '2.0.0';
        } catch (e) {
          // Expected in strict mode
        }
        if (trufos.version !== original) {
          throw new Error('trufos.version should remain read-only');
        }
      `;

      // Act & Assert
      await expectNoError(code);
    });

    it('should not let a script replace or delete the globals of the scripting API', async () => {
      // Act: in sloppy mode, failed assignments and deletions are ignored
      await run(`trufos = 1; console = 2; delete globalThis.trufos; delete globalThis.console;
        console.log(typeof trufos.version);`);

      // Assert
      expect(log).toHaveBeenCalledWith(expect.objectContaining({ args: ['string'] }));
    });
  });

  describe('executeScript(, ScriptType.PRE_REQUEST, http) - console', () => {
    it.each([
      ['log', 'info'],
      ['info', 'info'],
      ['debug', 'debug'],
      ['warn', 'warn'],
      ['error', 'error'],
    ] as const)('should pass console.%s to the logger as %s', async (method, level) => {
      // Arrange

      // Act
      await run(`console.${method}('token', 42);`);

      // Assert
      expect(log).toHaveBeenCalledWith({
        script: ScriptType.PRE_REQUEST,
        level,
        args: ['token', 42],
      });
    });

    it('should keep running the script after logging', async () => {
      // Act
      await run(`console.log('before'); trufos.setCollectionVariable('after', 'yes');`);

      // Assert
      expect(mockState.model().collection.variables.after?.value).toBe('yes');
    });

    it('should never write console output to the app log', async () => {
      // Arrange
      const appLog = vi.spyOn(logger, 'info');

      // Act
      await run(`console.log('super-secret-token');`);

      // Assert
      expect(
        appLog.mock.calls.flat().some((arg) => String(arg).includes('super-secret-token'))
      ).toBe(false);
    });

    it('should pass errors to the logger but only the error type to the app log', async () => {
      // Arrange
      const appLog = vi.spyOn(logger, 'info');

      // Act
      await run(`throw new Error('super-secret-token');`, { type: ScriptType.POST_RESPONSE });

      // Assert
      expect(log).toHaveBeenCalledWith({
        script: ScriptType.POST_RESPONSE,
        level: 'error',
        args: [expect.objectContaining({ message: 'super-secret-token' })],
      });
      expect(appLog).toHaveBeenCalledWith('Script execution failed with Error');
      expect(
        appLog.mock.calls.flat().some((arg) => String(arg).includes('super-secret-token'))
      ).toBe(false);
    });
  });

  describe('executeScript(, http) - async scripts', () => {
    it('should support top-level await', async () => {
      // Act
      await run(`await Promise.resolve(); trufos.setCollectionVariable('a', '1');`);

      // Assert
      expect(log).not.toHaveBeenCalled();
      expect(mockState.model().collection.variables.a?.value).toBe('1');
    });

    it('should report a rejected script as an error', async () => {
      // Act
      await run(`await Promise.reject(new Error('boom'));`);

      // Assert
      expect(log).toHaveBeenCalledWith({
        script: ScriptType.PRE_REQUEST,
        level: 'error',
        args: [expect.objectContaining({ message: 'boom' })],
      });
    });

    it('should stop waiting for a script after the timeout', async () => {
      // Act
      await run(`await new Promise(() => {});`, { service: new ScriptingService(200) });

      // Assert
      expect(log).toHaveBeenCalledWith({
        script: ScriptType.PRE_REQUEST,
        level: 'error',
        args: ['The script did not finish within 0.2 seconds.'],
      });
    });

    it('should count the synchronous part of a script towards its timeout', async () => {
      // Arrange
      const started = Date.now();

      // Act
      await run(
        `const end = Date.now() + 150; while (Date.now() < end) {} await new Promise(() => {});`,
        { service: new ScriptingService(200) }
      );

      // Assert
      expect(Date.now() - started).toBeLessThan(400);
      expect(log).toHaveBeenLastCalledWith({
        script: ScriptType.PRE_REQUEST,
        level: 'error',
        args: ['The script did not finish within 0.2 seconds.'],
      });
    });

    it('should report an error of the script that was not interrupted as that error', async () => {
      // Arrange
      log.mockImplementationOnce(() => (clock.offset += 10_000));

      // Act
      try {
        await run(`console.log('slow');\nthrow new Error('x');`);
      } finally {
        clock.offset = 0;
      }

      // Assert
      expect(log).toHaveBeenLastCalledWith({
        script: ScriptType.PRE_REQUEST,
        level: 'error',
        args: [expect.objectContaining({ message: 'x' })],
      });
    });

    it('should stop an endless loop after an await at the deadline', async () => {
      // Arrange
      const started = Date.now();

      // Act
      await run(`await null; while (true) {}`, { service: new ScriptingService(200) });

      // Assert
      expect(Date.now() - started).toBeLessThan(2000);
      expect(log).toHaveBeenCalledWith({
        script: ScriptType.PRE_REQUEST,
        level: 'error',
        args: ['The script did not finish within 0.2 seconds.'],
      });
    });

    it('should stop a script that allocates too much memory', async () => {
      // Act: few large allocations, as many small ones make the GC slow on CI runners
      await run(`const a = []; while (true) a.push(new ArrayBuffer(1e6));`);

      // Assert
      expect(log).toHaveBeenCalledOnce();
      expect(log).toHaveBeenCalledWith(
        expect.objectContaining({
          level: 'error',
          args: [expect.objectContaining({ message: 'out of memory' })],
        })
      );
      log.mockClear();
      await expectNoError('');
    });

    it('should not let unhandled rejections of a script reach the app', async () => {
      // Arrange
      const rejections = vi.fn();
      process.on('unhandledRejection', rejections);

      // Act
      try {
        await run(`Promise.reject(new Error('x'));`);
        await new Promise((resolve) => setImmediate(resolve));
      } finally {
        process.off('unhandledRejection', rejections);
      }

      // Assert
      expect(rejections).not.toHaveBeenCalled();
    });

    it('should never run callbacks a script left behind', async () => {
      // Arrange
      const { text, finish } = deferredRead();

      // Act
      await run(`trufos.request.text().then(() => trufos.setCollectionVariable('late', '1'));`, {
        http: { ...http, request: { ...http.request, text } },
      });
      finish();
      await new Promise((resolve) => setImmediate(resolve));

      // Assert
      expect(mockState.model().collection.variables.late).toBeUndefined();
      expect(log).not.toHaveBeenCalled();
    });

    it.each([
      ['a string', 'throw "x";', 'x'],
      ['a number', 'await Promise.reject(42);', 42],
    ])('should report a script that throws %s', async (_, code, thrown) => {
      // Act
      await run(code);

      // Assert
      expect(log).toHaveBeenCalledWith({
        script: ScriptType.PRE_REQUEST,
        level: 'error',
        args: [thrown],
      });
    });

    it('should isolate scripts that run at the same time', async () => {
      // Arrange
      const { text, finish } = deferredRead();
      const first = run(`await trufos.request.text(); globalThis.x = 1;`, {
        http: { ...http, request: { ...http.request, text } },
      });

      // Act
      const second = run(`await null; if (typeof x !== 'undefined') throw new Error('shared');`);
      finish();
      await Promise.all([first, second]);

      // Assert
      expect(log).not.toHaveBeenCalled();
    });

    it('should report the line of an error in the script', async () => {
      // Act
      await run(`\nthrow new Error('x');`);

      // Assert
      const [[{ args }]] = log.mock.calls;
      expect((args[0] as Error).stack).toMatch(/:2:\d+/);
    });

    it('should not hold the collection queue while the script awaits', async () => {
      // Act
      await run(`await null; trufos.setCollectionVariable('a', '1');`);

      // Assert: the model is read before the script and only changed after it
      expect(mockState.collectionState.read).toHaveBeenCalledOnce();
      expect(mockState.collectionState.applyTo).toHaveBeenCalledOnce();
      expect(mockState.collectionState.read).toHaveBeenCalledBefore(
        mockState.collectionState.applyTo
      );
    });

    it('should keep variables changed while the script awaited', async () => {
      // Arrange
      const { resume, executing } = await startWaiting(`trufos.setCollectionVariable('a', '1');`);

      // Act: the user changes another variable meanwhile
      const model = mockState.model();
      mockState.ref.model = {
        ...model,
        collection: {
          ...model.collection,
          variables: { ...model.collection.variables, b: { value: '2' } },
        },
      };
      resume();
      await executing;

      // Assert
      expect(log).not.toHaveBeenCalled();
      expect(mockState.model().collection.variables.a?.value).toBe('1');
      expect(mockState.model().collection.variables.b?.value).toBe('2');
    });
  });

  describe('executeScript() - failures of the engine', () => {
    /** Expects the script to report one error with the given message and to free its runtime. */
    function expectReported(message: RegExp, disposeErrors: ReturnType<typeof vi.spyOn>): void {
      expect(log).toHaveBeenCalledWith({
        script: ScriptType.PRE_REQUEST,
        level: 'error',
        args: [expect.objectContaining({ message: expect.stringMatching(message) })],
      });
      expect(disposeErrors).not.toHaveBeenCalledWith(
        expect.stringContaining('Failed to dispose a script runtime')
      );
    }

    it('should report endless recursion as an error of the script', async () => {
      // Arrange
      const errors = vi.spyOn(logger, 'error');

      // Act
      await run('function f() { return f() + 1; }\nf();');

      // Assert
      expectReported(/stack/i, errors);
      log.mockClear();
      await expectNoError('');
    });

    it('should report a body nested too deeply to parse without reaching the app', async () => {
      // Arrange
      const rejections = vi.fn();
      process.on('unhandledRejection', rejections);
      const body = '['.repeat(50_000) + ']'.repeat(50_000);

      // Act
      try {
        await run('await trufos.response.json();', {
          type: ScriptType.POST_RESPONSE,
          http: {
            ...withResponse,
            response: { ...withResponse.response!, text: () => Promise.resolve(body) },
          },
        });
        await new Promise((resolve) => setImmediate(resolve));
      } finally {
        process.off('unhandledRejection', rejections);
      }

      // Assert
      expect(rejections).not.toHaveBeenCalled();
      expect(log).toHaveBeenCalledWith(
        expect.objectContaining({ level: 'error', script: ScriptType.POST_RESPONSE })
      );
      expect(log).not.toHaveBeenCalledWith(
        expect.objectContaining({ args: ['The script did not finish within 5 seconds.'] })
      );
    });

    it('should keep running a script that logs a value nested too deeply to copy', async () => {
      // Act
      await run(
        "let o = {}; for (let i = 0; i < 100000; i++) o = { o };\ntry { console.log(o); } catch {}\ntrufos.setCollectionVariable('after', '1');"
      );

      // Assert
      expect(mockState.model().collection.variables.after?.value).toBe('1');
    });

    it.each([
      [
        'calls back twice',
        'Promise.prototype.then = function (resolve) { resolve({}); resolve({}); };',
      ],
      ['never calls back', 'Promise.prototype.then = function () {};'],
      ['is removed', 'globalThis.Promise = undefined;'],
    ])('should wait for the script even if its Promise %s', async (_, code) => {
      // Arrange
      const errors = vi.spyOn(logger, 'error');

      // Act
      await run(code, { service: new ScriptingService(500) });

      // Assert
      expect(log).not.toHaveBeenCalled();
      expect(errors).not.toHaveBeenCalled();
    });
  });

  describe('executeScript() - collection changed while the script ran', () => {
    it.each([
      ['set variables', `trufos.setCollectionVariable('a', '1');`],
      ['set no variables', ''],
    ])('should report the same for a script that %s', async (_, code) => {
      // Arrange
      const { resume, executing } = await startWaiting(code, { type: ScriptType.POST_RESPONSE });

      // Act: another collection is opened meanwhile
      const model = mockState.model();
      mockState.ref.model = { ...model, collection: { ...model.collection, id: 'other' } };
      resume();

      // Assert
      await expect(executing).rejects.toBeInstanceOf(ScriptCollectionChangedError);
      await expect(executing).rejects.toThrow(
        'Another collection was opened while the post-response script ran, so its variables were not saved. The response is kept.'
      );
    });

    it('should report a script that was not run', async () => {
      // Arrange
      const { collection } = mockState.model();
      const closed = { ...mockState.model(), collection: { ...collection, id: 'closed' } };

      // Act & Assert
      await expect(run('', { model: closed })).rejects.toThrow(
        'Another collection was opened meanwhile, so the pre-request script was not run. The request was not sent.'
      );
    });
  });

  describe('ScriptingService Singleton', () => {
    it('should be a singleton instance', async () => {
      // Arrange & Act
      const instance1 = ScriptingService.instance;
      const instance2 = ScriptingService.instance;

      // Assert
      expect(instance1).toBe(instance2);
    });

    it('should NOT persist variables across script executions', async () => {
      // Arrange

      // Act - First script: define a global variable
      await run('globalVar = 42;');

      // Second script: try to access the variable from the first script
      const accessCode = `
        if (typeof globalVar !== 'undefined') {
          throw new Error('Variables should NOT persist across script executions');
        }
      `;

      // Assert - Each execution gets a fresh context
      await expectNoError(accessCode);
    });
  });

  describe('Edge Cases', () => {
    it('should handle empty script string', async () => {
      // Arrange

      // Act & Assert
      await expectNoError('');
    });

    it('should handle script with only comments', async () => {
      // Arrange

      const code = `
        // This is a comment
        /* This is a block comment */
      `;

      // Act & Assert
      await expectNoError(code);
    });

    it('should allow same const variable names in different script executions', async () => {
      // Arrange

      // Act - First script: declare a const variable
      await run('const key = "counter";');

      // Second script: declare same const variable - should NOT throw "already declared" error
      const secondCode = `const key = "counter";`;

      // Assert - Should not throw because each execution gets a fresh context
      await expectNoError(secondCode);
    });

    it('should provide fresh trufos API in each script execution', async () => {
      // Arrange

      // Act - First script: use trufos API
      await run(`trufos.setCollectionVariable('counter', '1');`);

      // Verify the collection variable was set
      expect(mockState.model().collection.variables.counter.value).toBe('1');

      // Second script: use trufos API - should work because trufos is always available
      const secondCode = `
        const currentValue = trufos.getCollectionVariable('counter');
        trufos.setCollectionVariable('counter', String(parseInt(currentValue) + 1));
      `;

      // Assert
      await expectNoError(secondCode);
      expect(mockState.model().collection.variables.counter.value).toBe('2');
    });
  });
});
