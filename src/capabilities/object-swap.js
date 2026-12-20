import { validationFailed } from '../core/errors.js';
import { fromMicros } from '../core/canonical.js';

export const CAPABILITY = 'object_swap';
export const MOCK_MODEL = 'mock-object-swap-v0';
export const MOCK_UNIT_PRICE_MICROS = 50_000; // 0.05 MOCK-USD per second (PRD D8)
const PRESERVE_KEYS = ['background', 'lighting', 'camera_motion', 'audio'];

/**
 * Validates and normalizes an Object Swap request against workspace assets.
 * `getAsset(id)` returns the asset view or null (already workspace-scoped).
 * Returns { request, source, references } or throws validation_failed.
 */
export function normalizeRequest(input, getAsset) {
  const errors = [];
  const err = (field, message) => errors.push({ field, message });
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw validationFailed([{ field: 'request', message: 'must be an object' }]);
  }

  const source = typeof input.source_asset_id === 'string' ? getAsset(input.source_asset_id) : null;
  if (!input.source_asset_id) err('source_asset_id', 'is required');
  else if (!source) err('source_asset_id', 'not found in this workspace');
  else if (source.kind !== 'source_video') err('source_asset_id', 'must be a source_video asset');

  const figures = source?.kind === 'source_video' ? source.metadata.figures ?? [] : [];
  const figureKeys = figures.map((f) => f.key);
  const mappings = [];
  const references = [];
  if (!Array.isArray(input.mappings) || input.mappings.length === 0) {
    err('mappings', 'must list every figure in the source');
  } else {
    const seen = new Set();
    input.mappings.forEach((m, i) => {
      const f = `mappings[${i}]`;
      if (!m || typeof m !== 'object') return err(f, 'must be an object');
      if (source && !figureKeys.includes(m.figure)) return err(`${f}.figure`, `unknown figure "${m.figure}"`);
      if (seen.has(m.figure)) return err(`${f}.figure`, `figure "${m.figure}" is mapped more than once`);
      seen.add(m.figure);
      if (m.action === 'replace') {
        const ref = typeof m.reference_asset_id === 'string' ? getAsset(m.reference_asset_id) : null;
        if (!m.reference_asset_id) return err(`${f}.reference_asset_id`, 'is required when action is replace');
        if (!ref) return err(`${f}.reference_asset_id`, 'not found in this workspace');
        if (ref.kind !== 'reference_image') return err(`${f}.reference_asset_id`, 'must be a reference_image asset');
        mappings.push({ figure: m.figure, action: 'replace', reference_asset_id: ref.id });
        references.push({ figure: m.figure, asset: ref });
      } else if (m.action === 'preserve') {
        if (m.reference_asset_id) return err(`${f}.reference_asset_id`, 'must be omitted when action is preserve');
        mappings.push({ figure: m.figure, action: 'preserve' });
      } else {
        err(`${f}.action`, 'must be "replace" or "preserve"');
      }
    });
    if (source) {
      for (const k of figureKeys) if (!seen.has(k)) err('mappings', `figure "${k}" is not mapped`);
    }
    if (!errors.length && !mappings.some((m) => m.action === 'replace')) err('mappings', 'at least one figure must be replaced');
  }

  const preserveIn = input.preserve ?? {};
  const preserve = {};
  if (typeof preserveIn !== 'object' || Array.isArray(preserveIn)) err('preserve', 'must be an object');
  else {
    for (const k of Object.keys(preserveIn)) if (!PRESERVE_KEYS.includes(k)) err(`preserve.${k}`, 'unknown preservation instruction');
    for (const k of PRESERVE_KEYS) {
      const v = preserveIn[k];
      if (v !== undefined && typeof v !== 'boolean') err(`preserve.${k}`, 'must be true or false');
      preserve[k] = v === undefined ? true : v;
    }
  }

  const outputIn = input.output ?? {};
  const output = { resolution: outputIn.resolution ?? '720p', aspect_ratio: outputIn.aspect_ratio ?? 'source' };
  if (output.resolution !== '720p') err('output.resolution', 'only "720p" is available in v0.1');
  if (output.aspect_ratio !== 'source') err('output.aspect_ratio', 'only "source" is available in v0.1');

  const allowed = ['source_asset_id', 'mappings', 'preserve', 'output'];
  for (const k of Object.keys(input)) if (!allowed.includes(k)) err(k, 'unknown field');

  if (errors.length) throw validationFailed(errors);
  mappings.sort((a, b) => figureKeys.indexOf(a.figure) - figureKeys.indexOf(b.figure));
  return { request: { source_asset_id: source.id, mappings, preserve, output }, source, references };
}

/** Mock estimate snapshot (DATA-MODEL §9). */
export function mockEstimate(source) {
  const seconds = Math.max(1, Math.ceil(source.metadata.duration_s ?? 1));
  const totalMicros = seconds * MOCK_UNIT_PRICE_MICROS;
  return {
    totalMicros,
    snapshot: {
      is_mock: true,
      label: 'MOCK ESTIMATE',
      currency: 'MOCK-USD',
      unit: 'second',
      unit_price: fromMicros(MOCK_UNIT_PRICE_MICROS),
      billable_seconds: seconds,
      total: fromMicros(totalMicros),
      provider: 'mock',
      provider_model: MOCK_MODEL,
      disclaimer: 'Mock estimate for testing. No charge. Not a price from any real provider.',
    },
  };
}

export function summarizeMappings(request, labelOf) {
  return request.mappings
    .map((m) => (m.action === 'replace' ? `Replace ${m.figure} with ${labelOf(m.reference_asset_id)}` : `Preserve ${m.figure}`))
    .join(' · ');
}
