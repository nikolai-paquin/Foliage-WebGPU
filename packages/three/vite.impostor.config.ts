import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { glslMinify } from './glsl-minify.mjs';

// The impostor entry (@foliage/three/impostor), built on its own so the runtime entry does not change: it imports
// the runtime as './index.js' (the same module a page already loaded), three.js and @foliage/core stay outside.
export default defineConfig({
  plugins: [glslMinify()],
  build: {
    target: 'es2022',
    emptyOutDir: false,
    lib: { entry: { impostor: resolve(__dirname, 'src/impostor.ts') }, formats: ['es'] },
    rollupOptions: {
      external: [/^three($|\/)/, /^@foliage\/core($|\/)/, /^@foliage\/three$/],
      output: { minify: true, paths: { '@foliage/three': './index.js' } },
    },
  },
});
