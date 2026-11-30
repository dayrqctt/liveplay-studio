import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['apps/backend/tests/**/*.test.ts'],
    testTimeout: 15000,
    hookTimeout: 15000,
  },
});
