import { defineConfig } from 'vitest/config';

// Build tooling runs in Node outside the app, so its tests need none of the mocks of src/main.
export default defineConfig({
  test: {
    name: 'tools',
    environment: 'node',
  },
});
