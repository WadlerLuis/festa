import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globalSetup: './test/globalSetup.js',
    testTimeout: 20_000,
    hookTimeout: 60_000,
  },
});
