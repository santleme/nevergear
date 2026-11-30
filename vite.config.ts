import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { autoUpgradePlugin } from './scripts/auto-upgrade-plugin.ts';

const projectRoot = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), autoUpgradePlugin(resolve(projectRoot, '.auto-upgrade/inbox'))],
  base: '/',
  resolve: {
    alias:
      mode === 'test'
        ? []
        : [{ find: /^@nevergear\/spatial-core$/, replacement: resolve(projectRoot, 'packages/core/src/index.ts') }],
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.{ts,tsx}'],
    globalSetup: ['./scripts/check-core-dist-freshness.ts'],
    clearMocks: true,
    coverage: {
      provider: 'v8',
      // The app source only: tests import @nevergear/spatial-core through its built dist,
      // so instrumenting packages/ would measure the bundle, not the sources.
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/data/**', 'src/**/*.d.ts'],
      reporter: ['text', 'json-summary'],
      thresholds: {
        statements: 78,
        branches: 74,
        functions: 76,
        lines: 80,
      },
    },
  },
}));
