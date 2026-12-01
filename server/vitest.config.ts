import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts', '../shared/**/*.test.ts'],
    environment: 'node',
    // node:sqlite est expérimental sur Node 22 : on masque l'avertissement dans les workers.
    execArgv: ['--disable-warning=ExperimentalWarning'],
  },
  server: { fs: { allow: ['..'] } },
});
