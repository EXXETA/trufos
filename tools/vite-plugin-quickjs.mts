import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { Plugin } from 'vite';

const VARIANT = '@jitl/quickjs-ng-wasmfile-release-sync';

/** The module of the variant that loads the WebAssembly. */
const LOADER = `${VARIANT}/emscripten-module`;

/**
 * The name the CommonJS loader looks for next to itself (`__dirname + "emscripten-module.wasm"` in
 * `dist/emscripten-module.cjs` of the variant).
 */
const WASM_FILE_NAME = 'emscripten-module.wasm';

/**
 * Bundles the QuickJS engine scripts run in with the main process. Its ES module loader locates the
 * WebAssembly through `import.meta.url`, which is empty in the CommonJS main bundle, so the loader
 * is replaced with its CommonJS build, and the WebAssembly is emitted next to the bundle where that
 * build looks for it.
 */
export function quickjsPlugin(): Plugin {
  const require = createRequire(import.meta.url);
  return {
    name: 'trufos:quickjs',
    // before `vite:resolve`, which would pick the ES module build of the engine
    enforce: 'pre',
    resolveId(source) {
      return source === LOADER ? require.resolve(LOADER) : null;
    },
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: WASM_FILE_NAME,
        source: readFileSync(require.resolve(`${VARIANT}/wasm`)),
      });
    },
  };
}
