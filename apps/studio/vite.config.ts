import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// The studio reads the packages' source directly (no build step between them) and the recipes from plants/.
export default defineConfig({
  resolve: {
    alias: {
      '@foliage/core/game': resolve(__dirname, '../../packages/core/src/game.ts'),
      '@foliage/core/cluster': resolve(__dirname, '../../packages/core/src/cluster.ts'),
      '@foliage/core/world': resolve(__dirname, '../../packages/core/src/world.ts'),
      '@foliage/core/ground': resolve(__dirname, '../../packages/core/src/ground.ts'),
      '@foliage/core/extras': resolve(__dirname, '../../packages/core/src/extras.ts'),
      '@foliage/core': resolve(__dirname, '../../packages/core/src/index.ts'),
      '@foliage/three/impostor': resolve(__dirname, '../../packages/three/src/impostor.ts'),
      '@foliage/three/game': resolve(__dirname, '../../packages/three/src/game.ts'),
      '@foliage/three/world': resolve(__dirname, '../../packages/three/src/world.ts'),
      '@foliage/three/field': resolve(__dirname, '../../packages/three/src/field.ts'),
      '@foliage/three/forest': resolve(__dirname, '../../packages/three/src/forest.ts'),
      '@foliage/three/gpu': resolve(__dirname, '../../packages/three/src/gpu.ts'),
      '@foliage/three/ground': resolve(__dirname, '../../packages/three/src/ground.ts'),
      '@foliage/three/extras': resolve(__dirname, '../../packages/three/src/extras.ts'),
      '@foliage/three': resolve(__dirname, '../../packages/three/src/index.ts'),
      '@foliage/export': resolve(__dirname, '../../packages/export/src/index.ts'),
    },
  },
  // (the scanned bark packs, served at /bark/<type>/ and copied into the build)
  publicDir: resolve(__dirname, '../../assets'),
  server: { port: 5284, strictPort: true, fs: { allow: [resolve(__dirname, '../..')] } },
  preview: { port: 5285 },
  // (game.html: the game tier's comparison and bench page, T-938, built beside the studio's own)
  build: { target: 'es2022', rollupOptions: { input: { main: resolve(__dirname, 'index.html'), game: resolve(__dirname, 'game.html'), field: resolve(__dirname, 'field.html'), world: resolve(__dirname, 'world.html'), bark: resolve(__dirname, 'bark.html'), ground: resolve(__dirname, 'ground.html'), forest: resolve(__dirname, 'forest.html'), voxel: resolve(__dirname, 'voxel.html'), raster: resolve(__dirname, 'raster.html') } } },
});
