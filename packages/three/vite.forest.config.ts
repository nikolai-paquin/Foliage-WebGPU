import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { glslMinify } from './glsl-minify.mjs';

// The cluster forest entry (@foliage/three/forest, stage 4 of the port): clusters chosen by pixel error, culled on the card,
// so the runtime entry, the element and r3f do not change and never load three/webgpu: it imports the runtime as './index.js', three.js and @foliage/core stay outside.
export default defineConfig({
  plugins: [glslMinify()],
  build: {
    target: 'es2022',
    emptyOutDir: false,
    lib: { entry: { forest: resolve(__dirname, 'src/forest.ts') }, formats: ['es'] },
    rollupOptions: {
      // (the base runtime and the add-on are other entries of this package: imported, never bundled twice)
      external: (id) => /^three($|\/)/.test(id) || /^@foliage\/core($|\/)/.test(id) || /^\.\.?\/(index|extras|gpu|game)$/.test(id) || /[\\/]src[\\/](index|extras|gpu|game)(\.ts)?$/.test(id),
      output: { minify: true, paths: (id) => { const m = /(?:^\.\.?\/|[\\/]src[\\/])(index|extras|gpu|game)(\.ts)?$/.exec(id); return m ? `./${m[1]}.js` : id; } },
    },
  },
});
