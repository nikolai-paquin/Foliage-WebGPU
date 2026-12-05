// T-990: a guard that the scene work leaves plant exports alone: with T990_HASH=<file> set, writes the SHA-256 of
// the default export of a fixed sample of 20 plants (every fifth plant folder by name) to that file; otherwise skipped.
import { describe, it } from 'vitest';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { exportPlant } from '../src';

const out = process.env.T990_HASH;
describe.skipIf(!out)('T-990 plant export hashes', () => {
  it('writes the sample', async () => {
    const root = join(__dirname, '../../../plants'), all: string[] = [];
    for (const k of readdirSync(root).sort()) for (const id of readdirSync(join(root, k)).sort()) all.push(join(root, k, id, 'recipe.json'));
    const pick = all.filter((_, i) => i % 5 === 0).slice(0, 20), lines: string[] = [];
    for (const f of pick) {
      const r = JSON.parse(readFileSync(f, 'utf8'));
      const glb = (await exportPlant(r)).glb;
      lines.push(`${r.id} ${glb.length} ${createHash('sha256').update(glb).digest('hex').slice(0, 16)}`);
    }
    writeFileSync(out!, lines.join('\n') + '\n');
  }, 600000);
});
