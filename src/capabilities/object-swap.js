import { validationFailed, TramelaError } from '../core/errors.js';
import { fromMicros } from '../core/canonical.js';
import { ENGINES } from '../engines/catalogue.js';

export const CAPABILITY = 'object_swap';
export const MOCK_MODEL = ENGINES.mock.model;
const PRESERVE_KEYS = ['background', 'lighting', 'camera_motion', 'audio'];
const ALLOWED_FIELDS = ['source_asset_id', 'mappings', 'preserve', 'output', 'engine', 'instruction', 'seed'];

/**
 * Validates and normalizes an Object Swap request against workspace assets.
 * `getAsset(id)` returns the asset view or null (already workspace-scoped).
 * Returns { request, source, references, engine } or throws.
 */
export function normalizeRequest(input, getAsset, { liveConfigured = false, liveEngineEnabled = () => liveConfigured, liveResolutionEnabled = () => true } = {}) {
  const errors = [];
  const err = (field, message) => errors.push({ field, message });
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw validationFailed([{ field: 'request', message: 'must be an object' }]);
  }

  const engineId = input.engine ?? 'mock';
  const engine = ENGINES[engineId];
  if (!engine) err('engine', `unknown engine "${engineId}" (use ${Object.keys(ENGINES).join(', ')})`);
  else if (engine.live && !liveConfigured) {
    throw new TramelaError('live_not_configured', `${engine.label} is a live engine and no live provider is configured (set PRUNA_API_KEY and TRAMELA_LIVE_BUDGET_USD).`, { status: 409 });
  } else if (engine.live && !liveEngineEnabled(engine.id)) {
    throw new TramelaError('live_engine_not_enabled', `${engine.label} is not enabled for this run (TRAMELA_LIVE_ENGINES).`, { status: 409 });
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
    const replaced = mappings.filter((m) => m.action === 'replace').length;
    if (!errors.length && replaced === 0) err('mappings', 'at least one figure must be replaced');
    if (engine && replaced > engine.max_replacements) err('mappings', `${engine.label} accepts up to ${engine.max_replacements} replacements`);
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
  const output = { resolution: outputIn.resolution ?? engine?.default_resolution ?? '720p', aspect_ratio: outputIn.aspect_ratio ?? 'source' };
  if (engine && !engine.resolutions[output.resolution]) err('output.resolution', `${engine.label} supports ${Object.keys(engine.resolutions).join(', ')}`);
  else if (engine?.live && liveConfigured && liveEngineEnabled(engine.id) && !liveResolutionEnabled(engine.id, output.resolution)) {
    throw new TramelaError('live_engine_not_enabled', `${engine.label} at ${output.resolution} is not enabled for this run (TRAMELA_LIVE_ENGINES).`, { status: 409 });
  }
  if (output.aspect_ratio !== 'source') err('output.aspect_ratio', 'only "source" is available');

  let instruction;
  if (input.instruction !== undefined && input.instruction !== null) {
    if (typeof input.instruction !== 'string') err('instruction', 'must be a string');
    else {
      instruction = input.instruction.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim();
      if (instruction.length > 500) err('instruction', 'must be at most 500 characters');
      if (!instruction) instruction = undefined;
    }
  }
  let seed;
  if (input.seed !== undefined && input.seed !== null) {
    if (!Number.isInteger(input.seed) || input.seed < 0 || input.seed > 2 ** 31 - 1) err('seed', 'must be an integer between 0 and 2147483647');
    else seed = input.seed;
  }

  for (const k of Object.keys(input)) if (!ALLOWED_FIELDS.includes(k)) err(k, 'unknown field');

  if (errors.length) throw validationFailed(errors);
  mappings.sort((a, b) => figureKeys.indexOf(a.figure) - figureKeys.indexOf(b.figure));
  references.sort((a, b) => figureKeys.indexOf(a.figure) - figureKeys.indexOf(b.figure));
  const request = { source_asset_id: source.id, mappings, preserve, output, engine: engine.id };
  if (instruction) request.instruction = instruction;
  if (seed !== undefined) request.seed = seed;
  return { request, source, references, engine };
}

/** Estimate snapshot for an engine (DATA-MODEL v0.1 §9, v0.3 additions). */
export function estimateFor(engine, source, resolution) {
  const unit = engine.resolutions[resolution];
  const seconds = Math.max(1, Math.ceil(source.metadata.duration_s ?? 1));
  const totalMicros = seconds * unit;
  const base = {
    is_mock: !engine.live,
    live: engine.live,
    currency: engine.currency,
    unit: 'second',
    unit_price: fromMicros(unit),
    source_seconds: source.metadata.duration_s ?? null,
    billable_seconds: seconds,
    total: fromMicros(totalMicros),
    engine: engine.id,
    provider: engine.provider,
    provider_model: engine.model,
    resolution,
  };
  if (!engine.live) {
    return { totalMicros, snapshot: { ...base, label: 'MOCK ESTIMATE', disclaimer: 'Mock estimate for testing. No charge. Not a price from any real provider.' } };
  }
  return {
    totalMicros,
    snapshot: {
      ...base,
      label: 'LIVE ESTIMATE',
      price_source: engine.price_source,
      price_as_of: engine.price_as_of,
      disclaimer: `Estimate of Pruna's list price, charged to the Pruna account. Billable length counted in whole seconds, rounded up. Tramela adds nothing. The actual charge is whatever Pruna bills.`,
    },
  };
}

/** Writes the Pruna instruction_prompt from the mapping (PRD v0.3 §5). */
export function buildInstruction(request, source) {
  const figures = source.metadata.figures ?? [];
  const describe = (key) => {
    const f = figures.find((x) => x.key === key);
    if (!f) return key;
    const pos = f.position && f.position !== 'center' ? `the person on the ${f.position}` : 'the main person';
    return `${pos} (${f.label})`;
  };
  const parts = [];
  let image = 0;
  for (const m of request.mappings) {
    if (m.action === 'replace') {
      image += 1;
      parts.push(`${cap(describe(m.figure))} becomes the person in image ${image}.`);
    } else {
      parts.push(`Keep ${describe(m.figure)} unchanged.`);
    }
  }
  const keep = Object.entries(request.preserve).filter(([k, v]) => v && k !== 'audio').map(([k]) => k.replace('_', ' '));
  if (keep.length) parts.push(`Preserve the original ${keep.join(', ')}.`);
  if (request.instruction) parts.push(request.instruction);
  return parts.join(' ');
}
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
