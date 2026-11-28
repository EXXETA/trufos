import { describe, it, expect, vi } from 'vitest';
import { ScriptType } from 'shim/scripting';
import { ScriptCollectionChangedError, ScriptingService } from './scripting-service';
import {
  log,
  withResponse,
  mockState,
  run,
  expectNoError,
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
      // Arrange
      vi.useFakeTimers();
      try {
        // Act
        const done = run(`await new Promise(() => {});`);
        await vi.advanceTimersByTimeAsync(5000);
        await done;
      } finally {
        vi.useRealTimers();
      }

      // Assert
      expect(log).toHaveBeenCalledWith({
        script: ScriptType.PRE_REQUEST,
        level: 'error',
        args: ['The script did not finish within 5 seconds.'],
      });
    });

    it('should count the synchronous part of a script towards its timeout', async () => {
      // Arrange: logging takes most of the time, before the script awaits
      vi.useFakeTimers();
      log.mockImplementationOnce(() => (clock.offset += 4900));
      try {
        // Act
        const done = run(`console.log('busy'); await new Promise(() => {});`);
        await vi.advanceTimersByTimeAsync(100);
        await done;
      } finally {
        vi.useRealTimers();
        clock.offset = 0;
      }

      // Assert
      expect(log).toHaveBeenLastCalledWith({
        script: ScriptType.PRE_REQUEST,
        level: 'error',
        args: ['The script did not finish within 5 seconds.'],
      });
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
      // Arrange: the script waits for a callback the test calls
      const executing = run(`await new Promise((resolve) => console.log(resolve));
        trufos.setCollectionVariable('a', '1');`);
      await vi.waitFor(() => expect(log).toHaveBeenCalled());
      const [[{ args }]] = log.mock.calls;
      log.mockClear();

      // Act: the user changes another variable meanwhile
      const model = mockState.model();
      mockState.ref.model = {
        ...model,
        collection: {
          ...model.collection,
          variables: { ...model.collection.variables, b: { value: '2' } },
        },
      };
      (args[0] as () => void)();
      await executing;

      // Assert
      expect(log).not.toHaveBeenCalled();
      expect(mockState.model().collection.variables.a?.value).toBe('1');
      expect(mockState.model().collection.variables.b?.value).toBe('2');
    });
  });

  describe('executeScript() - collection changed while the script ran', () => {
    it.each([
      ['set variables', `trufos.setCollectionVariable('a', '1');`],
      ['set no variables', ''],
    ])('should report the same for a script that %s', async (_, code) => {
      // Arrange: the script waits for a callback the test calls
      const executing = run(`await new Promise((resolve) => console.log(resolve));\n${code}`, {
        type: ScriptType.POST_RESPONSE,
        http: withResponse,
      });
      await vi.waitFor(() => expect(log).toHaveBeenCalled());
      const [[{ args }]] = log.mock.calls;

      // Act: another collection is opened meanwhile
      const model = mockState.model();
      mockState.ref.model = { ...model, collection: { ...model.collection, id: 'other' } };
      (args[0] as () => void)();

      // Assert
      await expect(executing).rejects.toBeInstanceOf(ScriptCollectionChangedError);
      await expect(executing).rejects.toMatchObject({ reason: 'variables-discarded' });
    });

    it('should report a script that was not run', async () => {
      // Arrange
      const { collection } = mockState.model();
      const closed = { ...mockState.model(), collection: { ...collection, id: 'closed' } };

      // Act & Assert
      await expect(run('', { model: closed })).rejects.toMatchObject({ reason: 'not-run' });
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
