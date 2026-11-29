import { describe, expect, it, vi } from 'vitest';
import type { Plugin } from 'vite';
import { quickjsPlugin } from './vite-plugin-quickjs.mts';

const VARIANT = '@jitl/quickjs-ng-wasmfile-release-sync';

type Hook = (this: unknown, ...args: unknown[]) => unknown;

/** Returns a hook of the plugin, whether it is a function or an object with a handler. */
function hook(plugin: Plugin, name: 'resolveId' | 'generateBundle'): Hook {
  const value = plugin[name];
  const handler: unknown = typeof value === 'function' ? value : value?.handler;
  if (typeof handler === 'function') return handler as Hook;
  throw new Error(`The plugin has no ${name} hook`);
}

describe('quickjsPlugin()', () => {
  describe('the engine', () => {
    it('should load the CommonJS build of the engine, which finds the WebAssembly next to itself', () => {
      // Act
      const resolved: unknown = hook(quickjsPlugin(), 'resolveId').call(
        {},
        `${VARIANT}/emscripten-module`
      );

      // Assert
      // with the separators of any platform, as the release workflow also tests on Windows
      expect(resolved).toMatch(
        /node_modules[\\/]@jitl[\\/]quickjs-ng-wasmfile-release-sync[\\/]dist[\\/]emscripten-module\.cjs$/
      );
    });

    it('should resolve the engine before the resolver of Vite does', () => {
      // a plugin without `pre` runs after `vite:resolve`, which picks the ES module build
      expect(quickjsPlugin().enforce).toBe('pre');
    });

    it('should leave other imports alone', () => {
      expect(hook(quickjsPlugin(), 'resolveId').call({}, VARIANT)).toBeNull();
    });

    it('should emit the WebAssembly where the bundled engine looks for it', () => {
      // Arrange
      const emitFile = vi.fn();

      // Act
      hook(quickjsPlugin(), 'generateBundle').call({ emitFile });

      // Assert
      expect(emitFile).toHaveBeenCalledOnce();
      const [file] = emitFile.mock.calls[0] as [{ type: string; fileName: string; source: Buffer }];
      expect(file.type).toBe('asset');
      expect(file.fileName).toBe('emscripten-module.wasm');
      expect(file.source.subarray(0, 4)).toEqual(Buffer.from('\0asm'));
    });
  });
});
