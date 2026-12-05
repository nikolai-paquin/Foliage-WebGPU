import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// The examples read the built packages (`npm run build` first), as a page that installed them would.
const pkg = (name: string, file = 'index.js') => resolve(__dirname, `../packages/${name}/dist/${file}`);

export default defineConfig({
  root: __dirname,
  // (the scanned bark packs, served at /bark for the examples that name a bark-src)
  publicDir: resolve(__dirname, '../assets'),
  resolve: {
    dedupe: ['three', 'react', 'react-dom', '@react-three/fiber'],
    alias: [
      { find: /^@foliage\/element\/define$/, replacement: pkg('element', 'define.js') },
      { find: /^@foliage\/element$/, replacement: pkg('element') },
      { find: /^@foliage\/r3f$/, replacement: pkg('r3f') },
      { find: /^@foliage\/core\/extras$/, replacement: pkg('core', 'extras.js') },
      { find: /^@foliage\/core$/, replacement: pkg('core') },
      { find: /^@foliage\/three\/extras$/, replacement: pkg('three', 'extras.js') },
      { find: /^@foliage\/three$/, replacement: pkg('three') },
    ],
  },
  server: { port: 5285, strictPort: true, fs: { allow: [resolve(__dirname, '..')] }, open: false },
});
