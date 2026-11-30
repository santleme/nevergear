import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { autoUpgradePlugin } from './scripts/auto-upgrade-plugin.ts';

const projectRoot = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig((_env) => ({
  plugins: [react(), tailwindcss(), autoUpgradePlugin(resolve(projectRoot, '.auto-upgrade/inbox'))],
  base: '/',
  resolve: {
    alias: [{ find: /^@nevergear\/spatial-core$/, replacement: resolve(projectRoot, 'packages/core/src/index.ts') }],
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.{ts,tsx}'],
    clearMocks: true,
    coverage: {
      provider: 'v8',
      // The app source only: packages/ is consumed through its source alias, so instrumenting it is out of scope here.
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/data/**', 'src/**/*.d.ts'],
      reporter: ['text', 'json-summary'],
    },
  },
}));
