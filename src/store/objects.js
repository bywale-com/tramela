import { mkdirSync, writeFileSync, renameSync, openSync, fsyncSync, closeSync, statSync, existsSync, createReadStream, readFileSync } from 'node:fs';
import { join, resolve, dirname, sep } from 'node:path';
import { randomBytes } from 'node:crypto';
import { sha256Hex } from '../core/ids.js';

/** Local object store: key -> file under <dataDir>/objects. Holds bytes only. */
export function createObjectStore(dataDir) {
  const root = resolve(dataDir, 'objects');
  mkdirSync(root, { recursive: true });

  const pathFor = (key) => {
    if (typeof key !== 'string' || !/^[A-Za-z0-9_./-]+$/.test(key) || key.includes('..')) throw new Error('invalid storage key');
    const p = resolve(root, key);
    if (!p.startsWith(root + sep)) throw new Error('storage key escapes object root');
    return p;
  };

  return {
    put(key, bytes) {
      const p = pathFor(key);
      mkdirSync(dirname(p), { recursive: true });
      const tmp = `${p}.tmp-${randomBytes(4).toString('hex')}`;
      writeFileSync(tmp, bytes);
      const fd = openSync(tmp, 'r');
      fsyncSync(fd);
      closeSync(fd);
      renameSync(tmp, p);
      return { sha256: sha256Hex(bytes), byte_size: bytes.length };
    },
    exists: (key) => existsSync(pathFor(key)),
    size: (key) => statSync(pathFor(key)).size,
    read: (key) => readFileSync(pathFor(key)),
    stream: (key, opts) => createReadStream(pathFor(key), opts),
    root,
  };
}

export { join };
