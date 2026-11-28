import { describe, it, expect, vi } from 'vitest';
import { ScriptType } from 'shim/scripting';
import { ScriptingService } from './scripting-service';
import { freeze } from 'immer';
import { CommandType } from 'shim/collection-model';
import {
  log,
  http,
  mockState,
  run,
  expectNoError,
  startWaiting,
  useScriptingMocks,
} from './scripting-service.test-helpers';

vi.mock(
  'main/collection-state/collection-state-service',
  async () => (await import('./collection-state-mock.test-helpers.js')).collectionStateModule
);

describe('ScriptingService variables', () => {
  useScriptingMocks();

  describe('executeScript(, ScriptType.PRE_REQUEST, http) - Variable Access and Mutation', () => {
    it('should read collection variables using getCollectionVariable()', async () => {
      // Arrange
      const code = `
        if (trufos.getCollectionVariable('testVar') !== 'testValue') {
          throw new Error('Failed to read testVar');
        }
        if (trufos.getCollectionVariable('count') !== '42') {
          throw new Error('Failed to read count');
        }
      `;

      // Act & Assert
      await expectNoError(code);
    });

    it('should return undefined for non-existent collection variables', async () => {
      // Arrange
      const code = `
        if (trufos.getCollectionVariable('nonExistent') !== undefined) {
          throw new Error('Non-existent variable should return undefined');
        }
      `;

      // Act & Assert
      await expectNoError(code);
    });

    it('should allow script to modify collection variables with string value', async () => {
      // Arrange
      const code = `
        trufos.setCollectionVariable('testVar', 'modified');
        trufos.setCollectionVariable('count', '100');
        trufos.setCollectionVariable('newVar', 'newValue');
      `;

      // Act
      await run(code);

      // Assert
      expect(mockState.model().collection.variables.testVar.value).toBe('modified');
      expect(mockState.model().collection.variables.count.value).toBe('100');
      expect(mockState.model().collection.variables.newVar.value).toBe('newValue');
    });

    it('should allow script to modify collection variables with VariableObject', async () => {
      // Arrange
      const code = `
        trufos.setCollectionVariable('testVar', { value: 'modified', description: 'Updated' });
        trufos.setCollectionVariable('newVar', { value: 'newValue', description: 'New variable' });
      `;

      // Act
      await run(code);

      // Assert
      expect(mockState.model().collection.variables.testVar.value).toBe('modified');
      expect(mockState.model().collection.variables.testVar.description).toBe('Updated');
      expect(mockState.model().collection.variables.newVar.value).toBe('newValue');
      expect(mockState.model().collection.variables.newVar.description).toBe('New variable');
    });

    it('should provide access to current environment variables', async () => {
      // Arrange
      const code = `
        if (trufos.getEnvironmentVariable('baseUrl') !== 'http://localhost:3000') {
          throw new Error('Failed to read environment baseUrl');
        }
      `;

      // Act & Assert
      await expectNoError(code);
    });

    it('should provide access to named environment variables', async () => {
      // Arrange
      const code = `
        if (trufos.getEnvironmentVariable('baseUrl', 'dev') !== 'http://localhost:3000') {
          throw new Error('Failed to read named environment baseUrl');
        }
      `;

      // Act & Assert
      await expectNoError(code);
    });

    it('should return undefined for non-existent environment variables', async () => {
      // Arrange
      const code = `
        if (trufos.getEnvironmentVariable('nonExistent') !== undefined) {
          throw new Error('Non-existent environment variable should return undefined');
        }
      `;

      // Act & Assert
      await expectNoError(code);
    });

    it('should allow script to set current environment variables with string value', async () => {
      // Arrange
      const code = `
        trufos.setEnvironmentVariable('baseUrl', 'http://localhost:4000');
        trufos.setEnvironmentVariable('apiKey', 'secret123');
      `;

      // Act
      await run(code);

      // Assert
      expect(mockState.model().collection.environments.dev.variables.baseUrl.value).toBe(
        'http://localhost:4000'
      );
      expect(mockState.model().collection.environments.dev.variables.apiKey.value).toBe(
        'secret123'
      );
    });

    it('should allow script to set named environment variables with VariableObject', async () => {
      // Arrange
      const code = `
        trufos.setEnvironmentVariable('baseUrl', { value: 'http://localhost:5000', description: 'Updated URL' }, 'dev');
        trufos.setEnvironmentVariable('newVar', { value: 'test', description: 'New env var' }, 'dev');
      `;

      // Act
      await run(code);

      // Assert
      expect(mockState.model().collection.environments.dev.variables.baseUrl.value).toBe(
        'http://localhost:5000'
      );
      expect(mockState.model().collection.environments.dev.variables.baseUrl.description).toBe(
        'Updated URL'
      );
      expect(mockState.model().collection.environments.dev.variables.newVar.value).toBe('test');
      expect(mockState.model().collection.environments.dev.variables.newVar.description).toBe(
        'New env var'
      );
    });
  });

  describe('executeScript(, ScriptType.PRE_REQUEST, http) - applying changed variables', () => {
    it('should apply one command when collection variables are set', async () => {
      await run(`
        trufos.setCollectionVariable('a', '1');
        trufos.setCollectionVariable('b', '2');
      `);

      expect(mockState.collectionState.apply).toHaveBeenCalledOnce();
      expect(mockState.collectionState.apply).toHaveBeenCalledWith({
        type: CommandType.UPDATE_COLLECTION,
        changes: {
          variables: expect.objectContaining({ a: { value: '1' }, b: { value: '2' } }),
        },
      });
    });

    it('should apply one command when an environment variable is set', async () => {
      await run(`trufos.setEnvironmentVariable('baseUrl', 'http://localhost:9000');`);

      expect(mockState.collectionState.apply).toHaveBeenCalledOnce();
      expect(mockState.collectionState.apply).toHaveBeenCalledWith({
        type: CommandType.UPDATE_COLLECTION,
        changes: {
          environments: { dev: { variables: { baseUrl: { value: 'http://localhost:9000' } } } },
        },
      });
    });

    it('should not apply anything when no variables are set', async () => {
      await run(`const x = 1 + 1;`);

      expect(mockState.collectionState.apply).not.toHaveBeenCalled();
    });

    it('should not apply anything when setting a variable of a missing environment', async () => {
      await run(`trufos.setEnvironmentVariable('a', 'b', 'missing');`);

      expect(mockState.collectionState.apply).not.toHaveBeenCalled();
    });

    it('should report a variable change from a callback after the script finished instead of applying it', async () => {
      // Arrange: the script hands out a callback that is called once it finished
      await run("console.log(() => trufos.setCollectionVariable('late', 'value'))");
      const [[{ args }]] = log.mock.calls;
      log.mockClear();

      // Act
      (args[0] as () => void)();

      // Assert
      expect(mockState.collectionState.apply).not.toHaveBeenCalled();
      expect(log).toHaveBeenCalledWith(expect.objectContaining({ level: 'error' }));
    });

    it('should not run the script when another collection was opened meanwhile', async () => {
      // Arrange
      const { collection } = mockState.model();
      const closed = { ...mockState.model(), collection: { ...collection, id: 'closed' } };

      // Act & Assert
      await expect(
        run(`console.log('ran'); trufos.setCollectionVariable('a', 'b');`, {
          type: ScriptType.POST_RESPONSE,
          model: closed,
        })
      ).rejects.toBeInstanceOf(mockState.CollectionChangedError);
      expect(mockState.collectionState.apply).not.toHaveBeenCalled();
      expect(log).not.toHaveBeenCalled();
    });

    it('should return the model the script left behind', async () => {
      // Act
      const model = await run(`trufos.setCollectionVariable('a', 'b');`);

      // Assert
      expect(model.collection.variables.a).toEqual({ value: 'b' });
    });

    it('should let a script read its own writes without modifying the frozen model', async () => {
      // Arrange
      const frozen = freeze(structuredClone(mockState.model().collection), true);
      mockState.model().collection = frozen;

      // Act
      await expectNoError(`
        trufos.setCollectionVariable('testVar', 'changed');
        if (trufos.getCollectionVariable('testVar') !== 'changed') throw new Error('not changed');
        trufos.setEnvironmentVariable('baseUrl', 'changed');
        if (trufos.getEnvironmentVariable('baseUrl') !== 'changed') throw new Error('not changed');
      `);

      // Assert
      expect(frozen.variables.testVar.value).toBe('testValue');
      expect(mockState.model().collection.variables.testVar.value).toBe('changed');
      expect(mockState.model().collection.environments.dev.variables.baseUrl.value).toBe('changed');
    });

    it('should apply variables and environments with a single command', async () => {
      // Act
      await run(`
        trufos.setCollectionVariable('a', '1');
        trufos.setEnvironmentVariable('b', '2');
      `);

      // Assert
      expect(mockState.collectionState.apply).toHaveBeenCalledOnce();
      expect(mockState.collectionState.apply).toHaveBeenCalledWith({
        type: CommandType.UPDATE_COLLECTION,
        changes: {
          variables: expect.objectContaining({ a: { value: '1' } }),
          environments: {
            dev: { variables: expect.objectContaining({ b: { value: '2' } }) },
          },
        },
      });
    });

    it('should wait for the variables to be applied', async () => {
      // Arrange
      let persist!: () => void;
      mockState.collectionState.apply.mockReturnValueOnce(
        new Promise<void>((resolve) => (persist = resolve))
      );
      const done = vi.fn();

      // Act
      const executing = ScriptingService.instance
        .executeScript(
          `trufos.setCollectionVariable('a', 'b');`,
          ScriptType.PRE_REQUEST,
          log,
          mockState.model(),
          http
        )
        .then(done);
      await new Promise((resolve) => setImmediate(resolve));

      // Assert
      expect(persist).toBeDefined();
      expect(done).not.toHaveBeenCalled();
      persist();
      await executing;
      expect(done).toHaveBeenCalled();
      expect(log).not.toHaveBeenCalled();
    });

    it('should only log a failure to write the variables to disk to the app log', async () => {
      // Arrange
      const error = vi.spyOn(logger, 'error');
      mockState.collectionState.apply.mockRejectedValueOnce(new Error('disk full'));

      const before = mockState.model();

      // Act
      const model = await run(`trufos.setCollectionVariable('a', 'b');`, { model: before });
      await new Promise((resolve) => setImmediate(resolve));

      // Assert
      expect(model).toBe(before);
      expect(log).not.toHaveBeenCalled();
      expect(error).toHaveBeenCalled();
    });
  });

  describe('executeScript() - changes while the script awaits', () => {
    it('should set environment variables in the environment selected when the script started', async () => {
      // Arrange
      const { resume, executing } = await startWaiting(`trufos.setEnvironmentVariable('x', '1');`);

      // Act: the user selects another environment meanwhile
      const model = mockState.model();
      mockState.ref.model = {
        ...model,
        selectedEnvironmentKey: 'prod',
        collection: {
          ...model.collection,
          environments: { ...model.collection.environments, prod: { variables: {} } },
        },
      };
      resume();
      await executing;

      // Assert
      expect(log).not.toHaveBeenCalled();
      const { environments } = mockState.model().collection;
      expect(environments.dev.variables.x?.value).toBe('1');
      expect(environments.prod.variables.x).toBeUndefined();
    });

    it('should return the latest model if the script set no variables', async () => {
      // Arrange
      const { resume, executing } = await startWaiting('');

      // Act: the user changes a variable meanwhile
      const model = mockState.model();
      mockState.ref.model = {
        ...model,
        collection: {
          ...model.collection,
          variables: { ...model.collection.variables, testVar: { value: 'changed' } },
        },
      };
      resume();
      const result = await executing;

      // Assert
      expect(result.collection.variables.testVar.value).toBe('changed');
    });
  });
});
