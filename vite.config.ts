import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './',
  worker: { format: 'es' },
  build: { target: 'es2022' },
  test: { include: ['tests/**/*.test.ts'] },
  // `npm run dev` talks to a local game server (`npm run server`) for multiplayer.
  server: { proxy: { '/ws': { target: 'ws://localhost:8787', ws: true } } },
});
