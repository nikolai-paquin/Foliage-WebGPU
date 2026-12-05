import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// One entry. @foliage/core stays its own package; the leaf and bark painters (plain typed-array code in
// packages/three/src, which imports nothing from three.js) are bundled in, so this package never loads three.js.
export default defineConfig({
  build: {
    target: 'es2022',
    lib: { entry: { index: resolve(__dirname, 'src/index.ts') }, formats: ['es'] },
    rollupOptions: { external: [/^@foliage\/core($|\/)/, /^meshoptimizer($|\/)/] },
  },
});
