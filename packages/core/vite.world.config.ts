import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// The world entry (@foliage/core/world, T-963): placement on a terrain, built on its own so the base entry does not
// change by a byte. It needs only the seeded generator, which it carries (a few hundred bytes).
export default defineConfig({
  build: {
    target: 'es2022',
    emptyOutDir: false,
    lib: { entry: { world: resolve(__dirname, 'src/world.ts') }, formats: ['es'] },
    rollupOptions: { output: { minify: true } },
  },
});
