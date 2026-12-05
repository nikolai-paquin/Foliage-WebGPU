import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { glslMinify } from './glsl-minify.mjs';

// The WebGPU entry (@foliage/three/gpu): the stage on three.js's WebGPURenderer, built on its own as the field's is,
// so the runtime entry, the element and r3f do not change and never load three/webgpu: it imports the runtime as './index.js', three.js and @foliage/core stay outside.
export default defineConfig({
  plugins: [glslMinify()],
  build: {
    target: 'es2022',
    emptyOutDir: false,
    lib: { entry: { gpu: resolve(__dirname, 'src/gpu.ts') }, formats: ['es'] },
    rollupOptions: {
      // (the base runtime and the add-on are other entries of this package: imported, never bundled twice)
      external: (id) => /^three($|\/)/.test(id) || /^@foliage\/core($|\/)/.test(id) || /^\.\.?\/(index|extras)$/.test(id) || /[\\/]src[\\/](index|extras)(\.ts)?$/.test(id),
      output: { minify: true, paths: (id) => { const m = /(?:^\.\.?\/|[\\/]src[\\/])(index|extras)(\.ts)?$/.exec(id); return m ? `./${m[1]}.js` : id; } },
    },
  },
});
