import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

const src = (p: string) => fileURLToPath(new URL(p, import.meta.url));
// Tests read the packages from source, as the studio does (exact names, so '@foliage/core/extras' is its own entry).
export default defineConfig({
  resolve: {
    alias: [
      { find: /^@foliage\/core$/, replacement: src('packages/core/src/index.ts') },
      { find: /^@foliage\/core\/extras$/, replacement: src('packages/core/src/extras.ts') },
      { find: /^@foliage\/core\/cluster$/, replacement: src('packages/core/src/cluster.ts') },
    ],
  },
  test: { include: ['packages/*/test/**/*.test.{ts,mjs}', 'apps/*/test/**/*.test.ts', 'scripts/test/**/*.test.mjs'], environment: 'node',
    // (several tests grow whole trees, some a hundred of them: the default five seconds is passed when the machine is
    // busy with other work. The allowance is for the harness; how long a plant takes to grow wants a check of its own)
    testTimeout: 30000 },
});
