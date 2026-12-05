import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { glslMinify } from './glsl-minify.mjs';

// The game tier's entry (@foliage/three/game), built on its own as the impostor entry is, so the runtime entry does
// not change: it imports the runtime as './index.js', three.js and @foliage/core stay outside.
export default defineConfig({
  plugins: [glslMinify()],
  build: {
    target: 'es2022',
    emptyOutDir: false,
    lib: { entry: { game: resolve(__dirname, 'src/game.ts') }, formats: ['es'] },
    rollupOptions: {
      external: (id) => /^three($|\/)/.test(id) || /^@foliage\/core($|\/)/.test(id) || id === './index' || /[\\/]src[\\/]index(\.ts)?$/.test(id),
      output: { minify: true, paths: (id) => (id === './index' || /[\\/]src[\\/]index(\.ts)?$/.test(id) ? './index.js' : id) },
    },
  },
});
