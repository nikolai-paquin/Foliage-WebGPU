import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// The game tier's entry (@foliage/core/game), built on its own so the base entry does not change by a byte: it
// imports the base as './index.js' (the same module a page already loaded).
export default defineConfig({
  build: {
    target: 'es2022',
    emptyOutDir: false,
    lib: { entry: { game: resolve(__dirname, 'src/game.ts') }, formats: ['es'] },
    rollupOptions: {
      external: (id) => id === './index' || /[\\/]src[\\/]index(\.ts)?$/.test(id),
      output: { minify: true, paths: () => './index.js' },
    },
  },
});
