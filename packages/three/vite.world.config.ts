import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { glslMinify } from './glsl-minify.mjs';

// The world entry (@foliage/three/world, T-963): forests on terrain, built on its own as the game entry is, so the
// runtime entry does not change: it imports the runtime as './index.js' and the impostor entry as './impostor.js';
// three.js and @foliage/core stay outside.
const shared = (id: string) => (id === './index' || /[\\/]src[\\/]index(\.ts)?$/.test(id) ? './index.js' : id === './impostor' || /[\\/]src[\\/]impostor(\.ts)?$/.test(id) ? './impostor.js' : null);
export default defineConfig({
  plugins: [glslMinify()],
  build: {
    target: 'es2022',
    emptyOutDir: false,
    lib: { entry: { world: resolve(__dirname, 'src/world.ts') }, formats: ['es'] },
    rollupOptions: {
      external: (id) => /^three($|\/)/.test(id) || /^@foliage\/core($|\/)/.test(id) || shared(id) !== null,
      output: { minify: true, paths: (id) => shared(id) ?? id },
    },
  },
});
