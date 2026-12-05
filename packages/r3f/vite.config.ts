import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { glslMinify } from '../three/glsl-minify.mjs';

// The generator and the adapter are bundled in (read from source, so the build order does not matter); react, fiber
// and three stay the page's own copies.
// (shader text minified by ../three/glsl-minify.mjs, as in the element's build: without it this bundle carried the
// shaders' comments and long names, about 15 KB gzipped. T-871.)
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
    lib: { entry: { index: resolve(__dirname, 'src/index.ts') }, formats: ['es'] },
    // (fully minified, whitespace and comments too: the shader text and the generator's comments are most of the
    // download otherwise; identifiers were already shortened. T-704's leaf and branch options needed the room.)
    rollupOptions: { external: [/^react($|\/)/, /^react-dom($|\/)/, /^@react-three\/fiber($|\/)/, /^three($|\/)/], output: { minify: true },
      // (one base chunk: code shared with the add-on chunk stays in index.js, not a second, separately gzipped file)
      preserveEntrySignatures: 'allow-extension' },
  },
});
