import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: ['src/main', 'src/renderer', 'src/shim', 'plugins', 'tools'],
    coverage: {
      provider: 'v8',
      include: ['src/**', 'plugins/**'],
      exclude: ['**/__mocks__', '**/*.test-helpers.ts', '**/vite.config.*', '**/*.d.ts'],
    },
  },
});
