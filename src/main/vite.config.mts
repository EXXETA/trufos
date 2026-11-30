import { defineConfig } from 'vitest/config';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { quickjsPlugin } from '../../tools/vite-plugin-quickjs.mts';

const isProduction = process.env.NODE_ENV === 'production';

/**
 * Short hash of the commit a development build is made from, so that its version can be told apart
 * from a release. `null` for builds in CI, which are the releases, or outside a git repository.
 */
function getDevelopmentBuildCommit(): string | null {
  if (process.env.CI) return null;
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
}

export default defineConfig({
  plugins: [quickjsPlugin()],
  define: {
    __DEV_BUILD_COMMIT__: JSON.stringify(getDevelopmentBuildCommit()),
  },
  resolve: {
    alias: {
      main: import.meta.dirname,
      shim: path.resolve(import.meta.dirname, '..', 'shim'),
      plugins: path.resolve(import.meta.dirname, '..', '..', 'plugins'),
      // Force CJS entry: ohm-js ESM bundle only exports { default, extras },
      // so require('ohm-js').grammar is undefined without this alias.
      'ohm-js': path.resolve(import.meta.dirname, '..', '..', 'node_modules', 'ohm-js', 'index.js'),
    },
  },
  server: {
    watch: {
      ignored: (path) => !path.startsWith(import.meta.dirname),
    },
  },
  test: {
    name: 'main',
    environment: 'node',
    setupFiles: path.join(import.meta.dirname, '__mocks__', 'index.ts'),
  },
  build: {
    sourcemap: isProduction ? true : 'inline',
    minify: false,
  },
});
