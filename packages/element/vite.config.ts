import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { glslMinify } from '../three/glsl-minify.mjs';

// One self-contained file pair: the generator and the three.js adapter are bundled in (read from source, so the
// build order does not matter); three.js stays the page's own copy.
// (shader text minified by ../three/glsl-minify.mjs, the JavaScript's whitespace too: the element budget is counted on these files)
export default defineConfig({
  plugins: [glslMinify()],
  resolve: {
    alias: {
      '@foliage/core/extras': resolve(__dirname, '../core/src/extras.ts'),
      '@foliage/core': resolve(__dirname, '../core/src/index.ts'),
      '@foliage/three/extras': resolve(__dirname, '../three/src/extras.ts'),
      '@foliage/three': resolve(__dirname, '../three/src/index.ts'),
    },
  },
  build: {
    target: 'es2022',
    lib: { entry: { index: resolve(__dirname, 'src/index.ts'), define: resolve(__dirname, 'src/define.ts') }, formats: ['es'] },
    rollupOptions: { external: [/^three($|\/)/], output: { minify: true } },
  },
});
