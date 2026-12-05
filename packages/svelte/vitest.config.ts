import { fileURLToPath } from 'node:url';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { svelteTesting } from '@testing-library/svelte/vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Only use the testing plugin for browser resolution.
  plugins: [svelte(), svelteTesting({ autoCleanup: false, noExternal: false })],
  resolve: {
    // Resolve core from source so tests can run before a build.
    alias: {
      '@yusufceng1z/ding': fileURLToPath(new URL('../core/src/index.ts', import.meta.url)),
    },
  },
  test: {
    environment: 'happy-dom',
    include: ['test/**/*.test.ts'],
    setupFiles: ['test/setup.ts'],
  },
});
