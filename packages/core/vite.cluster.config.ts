import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// The cluster entry (@foliage/core/cluster, T-1120): a plant as clusters with simplified levels and a voxel far level,
// for the WebGPU forest renderer. Built on its own so the base entry does not change by a byte; it carries what it needs of the generator.
export default defineConfig({
  build: {
    target: 'es2022',
    emptyOutDir: false,
    lib: { entry: { cluster: resolve(__dirname, 'src/cluster.ts') }, formats: ['es'] },
    rollupOptions: { output: { minify: true } },
  },
});
