import { sha256Hex } from './ids.js';

/** JSON with recursively sorted object keys. Arrays keep their order. */
export function canonicalJson(value) {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(v) {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === 'object') {
    const out = {};
    for (const k of Object.keys(v).sort()) out[k] = sortKeys(v[k]);
    return out;
  }
  return v;
}

export function requestHash(workspaceId, capability, normalizedRequest) {
  return sha256Hex(`${workspaceId}\n${capability}\n${canonicalJson(normalizedRequest)}`);
}

/** "0.20" -> 200000 micros. Rejects anything that is not a plain non-negative decimal. */
export function toMicros(amount) {
  const s = String(amount ?? '').trim();
  if (!/^\d+(\.\d{1,6})?$/.test(s)) return null;
  const [whole, frac = ''] = s.split('.');
  return Number(whole) * 1_000_000 + Number((frac + '000000').slice(0, 6));
}

export function fromMicros(micros, decimals = 2) {
  return (micros / 1_000_000).toFixed(decimals);
}
