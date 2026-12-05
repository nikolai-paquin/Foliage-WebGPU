import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { glslMinify } from './glsl-minify.mjs';

// three.js stays the user's own copy, and @foliage/core is its own package: neither is bundled in.
// (shader text minified by glsl-minify.mjs, the JavaScript's whitespace too: the runtime budget is counted on these files)
export default defineConfig({
  plugins: [glslMinify()],
  build: {
    target: 'es2022',
    // (extras, @foliage/three/extras, the add-on materials and scene layers, imports what the base has from index.js:
    // allow-extension lets index.js export the internals it shares rather than both importing a third chunk)
    lib: { entry: { index: resolve(__dirname, 'src/index.ts'), extras: resolve(__dirname, 'src/extras.ts') }, formats: ['es'] },
    rollupOptions: { preserveEntrySignatures: 'allow-extension', external: [/^three($|\/)/, /^@foliage\/core($|\/)/], output: { minify: true } },
  },
});
