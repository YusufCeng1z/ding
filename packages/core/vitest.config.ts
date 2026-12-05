import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'happy-dom',
    // Core tests under src/ run separately with node --test.
    include: ['test/**/*.test.ts'],
    setupFiles: ['test/setup.ts'],
  },
});
