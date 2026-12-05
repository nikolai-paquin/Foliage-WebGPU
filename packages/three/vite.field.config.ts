import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { glslMinify } from './glsl-minify.mjs';

// The grass field's entry (@foliage/three/field, T-959), built on its own as the game tier's is, so the runtime entry,
// the element and r3f do not change: it imports the runtime as './index.js', three.js and @foliage/core stay outside.
export default defineConfig({
  plugins: [glslMinify()],
  build: {
    target: 'es2022',
    emptyOutDir: false,
    lib: { entry: { field: resolve(__dirname, 'src/field.ts') }, formats: ['es'] },
    rollupOptions: {
      external: (id) => /^three($|\/)/.test(id) || /^@foliage\/core($|\/)/.test(id) || id === './index' || /[\\/]src[\\/]index(\.ts)?$/.test(id),
      output: { minify: true, paths: (id) => (id === './index' || /[\\/]src[\\/]index(\.ts)?$/.test(id) ? './index.js' : id) },
    },
  },
});
