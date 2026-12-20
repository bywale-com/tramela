// Refreshes sha256/byte_size in fixtures.json from fixtures/media/.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const dir = new URL('./media/', import.meta.url);
const path = new URL('./fixtures.json', import.meta.url);
const manifest = JSON.parse(readFileSync(path, 'utf8'));
const sha = (f) => createHash('sha256').update(readFileSync(new URL(f, dir))).digest('hex');
for (const fx of manifest.fixtures) {
  fx.sha256 = sha(fx.file);
  fx.byte_size = readFileSync(new URL(fx.file, dir)).length;
  if (fx.poster) fx.poster_sha256 = sha(fx.poster);
}
writeFileSync(path, JSON.stringify(manifest, null, 2) + '\n');
console.log('fixtures.json updated');
