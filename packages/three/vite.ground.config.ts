import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// The ground's entry (@foliage/three/ground, T-974), built on its own as the field's is, so the runtime entry, the
// add-on, the element and r3f do not change: it imports the runtime as './index.js' and the add-on as './extras.js'
// (only when a ground names an add-on kind), three.js and @foliage/core stay outside. The grass field and the fade it
// uses are carried in. No GLSL minifier: its shader text ships as written (see grass-field.ts).
const own = (id: string, name: string) => id === `./${name}` || new RegExp(`[\\\\/]src[\\\\/]${name}(\\.ts)?$`).test(id);
export default defineConfig({
  build: {
    target: 'es2022',
    emptyOutDir: false,
    lib: { entry: { ground: resolve(__dirname, 'src/ground.ts') }, formats: ['es'] },
    rollupOptions: {
      external: (id) => /^three($|\/)/.test(id) || /^@foliage\/core($|\/)/.test(id) || own(id, 'index') || own(id, 'extras'),
      output: { minify: true, paths: (id) => (own(id, 'index') ? './index.js' : own(id, 'extras') ? './extras.js' : id) },
    },
  },
});
