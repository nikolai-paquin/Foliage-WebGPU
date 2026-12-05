import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// The ground entry (@foliage/core/ground, T-974): ground recipes, the floor's layout and the stood plants' placement,
// built on its own so the base entry does not change by a byte. It carries the world entry's scatter and the seeded
// generator (a few KB).
export default defineConfig({
  build: {
    target: 'es2022',
    emptyOutDir: false,
    lib: { entry: { ground: resolve(__dirname, 'src/ground.ts') }, formats: ['es'] },
    rollupOptions: { output: { minify: true } },
  },
});
