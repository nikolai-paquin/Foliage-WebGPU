import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// Two entries, no dependencies: the generator runs anywhere (browser, worker, Node). `extras` (@foliage/core/extras,
// the add-on kinds) imports the base entry, so every module the base uses lands in index.js and extras.js holds only
// its own, importing the rest from './index.js'.
// (whitespace minified too: library mode leaves it in by default, and the runtime budget is counted on these files)
export default defineConfig({
  build: {
    target: 'es2022',
    lib: { entry: { index: resolve(__dirname, 'src/index.ts'), extras: resolve(__dirname, 'src/extras.ts') }, formats: ['es'] },
    // (allow-extension: index.js may also export the internals extras.js uses, rather than both importing a third chunk)
    rollupOptions: { preserveEntrySignatures: 'allow-extension', output: { minify: true } },
  },
});
