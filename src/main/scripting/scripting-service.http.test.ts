import { describe, it, expect, vi } from 'vitest';
import { ScriptType } from 'shim/scripting';
import { isScriptPromise } from './script-realm';
import type { ScriptHttpSources } from './script-http';
import {
  log,
  withResponse,
  mockState,
  run,
  expectNoError,
  useScriptingMocks,
} from './scripting-service.test-helpers';

vi.mock(
  'main/collection-state/collection-state-service',
  async () => (await import('./collection-state-mock.test-helpers.js')).collectionStateModule
);

describe('ScriptingService request and response', () => {
  useScriptingMocks();

  describe('executeScript() - request and response', () => {
    it('should provide the request to scripts', async () => {
      // Act
      await expectNoError(`
        if (trufos.request.method !== 'POST') throw new Error('method');
        if (trufos.request.url !== '{{baseUrl}}/login') throw new Error('url');
        if (trufos.request.headers.accept !== 'application/json') throw new Error('headers');
        if ((await trufos.request.json()).user !== 'me') throw new Error('body');
      `);
    });

    it('should not provide a response to pre-request scripts', async () => {
      await expectNoError(`if (trufos.response !== undefined) throw new Error('response');`);
    });

    it('should let a post-response script store a token of the response', async () => {
      // Act
      await run(`trufos.setCollectionVariable('token', (await trufos.response.json()).token);`, {
        type: ScriptType.POST_RESPONSE,
        http: withResponse,
      });

      // Assert
      expect(log).not.toHaveBeenCalled();
      expect(mockState.model().collection.variables.token?.value).toBe('abc');
    });

    it('should provide the status of the response', async () => {
      // Act
      await run(
        `console.log(trufos.response.status, trufos.response.statusText, trufos.response.size);`,
        { type: ScriptType.POST_RESPONSE, http: withResponse }
      );

      // Assert
      expect(log).toHaveBeenCalledWith({
        script: ScriptType.POST_RESPONSE,
        level: 'info',
        args: [200, 'OK', 17],
      });
    });

    it('should parse JSON into objects of the script', async () => {
      // Act
      await run(
        `if (!((await trufos.response.json()) instanceof Object)) throw new Error('realm');`,
        { type: ScriptType.POST_RESPONSE, http: withResponse }
      );

      // Assert
      expect(log).not.toHaveBeenCalled();
    });

    it('should not let scripts change the response', async () => {
      // Act
      await run(`trufos.response.status = 500; console.log(trufos.response.status);`, {
        type: ScriptType.POST_RESPONSE,
        http: withResponse,
      });

      // Assert
      expect(log).toHaveBeenCalledWith(expect.objectContaining({ args: [200] }));
    });
  });

  describe('executeScript() - rejected promises', () => {
    it('should recognize promises of the scripting API and derived ones as promises of a script', async () => {
      // Arrange
      const notJson: ScriptHttpSources = {
        ...withResponse,
        response: { ...withResponse.response!, readText: () => Promise.resolve('nope') },
      };

      // Act: the script hands out the promises it does not handle
      await run(
        `console.log(trufos.response.json(), trufos.response.json().then(() => {}), Promise.reject(new Error()));`,
        { type: ScriptType.POST_RESPONSE, http: notJson }
      );
      const [[{ args }]] = log.mock.calls;
      const promises = args as Promise<unknown>[];
      await Promise.allSettled(promises);

      // Assert
      for (const promise of promises) expect(isScriptPromise(promise)).toBe(true);
      expect(isScriptPromise(Promise.reject(new Error()).catch(() => {}))).toBe(false);
    });
  });
});
