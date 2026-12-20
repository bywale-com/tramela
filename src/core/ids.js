import { randomBytes, createHash } from 'node:crypto';

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';

export function newId(prefix) {
  const bytes = randomBytes(20);
  let s = '';
  for (const b of bytes) s += ALPHABET[b & 31];
  return `${prefix}_${s}`;
}

/** Deterministic fixture asset id, stable per workspace + fixture key. */
export function fixtureAssetId(workspaceId, fixtureKey) {
  return 'ast_fx_' + createHash('sha256').update(`${workspaceId}:${fixtureKey}`).digest('hex').slice(0, 12);
}

export function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex');
}
