import { rmSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const dir = resolve(process.env.TRAMELA_DATA_DIR || fileURLToPath(new URL('../var', import.meta.url)));
if (!existsSync(dir)) { console.log(`Nothing to reset (${dir} does not exist).`); process.exit(0); }
if (!existsSync(resolve(dir, 'tramela.sqlite')) && !existsSync(resolve(dir, 'objects'))) {
  console.error(`Refusing to delete ${dir}: it does not look like a Tramela data directory.`);
  process.exit(1);
}
rmSync(dir, { recursive: true, force: true });
console.log(`Deleted local Tramela data at ${dir}`);
