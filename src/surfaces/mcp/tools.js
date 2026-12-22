import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { TramelaError, validationFailed } from '../../core/errors.js';
import { ENGINES } from '../../engines/catalogue.js';

const ENGINE_IDS = Object.keys(ENGINES);
const RESOLUTIONS = [...new Set(Object.values(ENGINES).flatMap((e) => Object.keys(e.resolutions)))];
const MONEY = 'Live engines (pruna:*) spend real money on the Pruna account: show the user the LIVE ESTIMATE (total, model, resolution) and get their explicit approval before submitting or retrying.';

const MappingSchema = z.object({
  figure: z.string().describe('Figure key from the source asset metadata, e.g. "fig_a".'),
  action: z.enum(['replace', 'preserve']),
  reference_asset_id: z.string().optional().describe('Required when action is "replace": a reference_image asset id.'),
});
const RequestShape = {
  source_asset_id: z.string().describe('A source_video asset id (see tramela_list_assets).'),
  mappings: z.array(MappingSchema).describe('One entry per figure in the source. At least one must be "replace".'),
  preserve: z.object({
    background: z.boolean().optional(), lighting: z.boolean().optional(), camera_motion: z.boolean().optional(), audio: z.boolean().optional(),
  }).optional().describe('Elements of the original to keep. Defaults to all true.'),
  output: z.object({ resolution: z.enum(RESOLUTIONS).optional(), aspect_ratio: z.enum(['source']).optional() }).optional()
    .describe('Resolution must be one the engine supports (see tramela_list_capabilities). Defaults to the engine default.'),
  engine: z.enum(ENGINE_IDS).optional().describe('Defaults to "mock" (free, not a real swap). ' + MONEY),
  instruction: z.string().max(500).optional().describe('Optional extra instruction for live engines, appended to the instruction Tramela writes from the mappings.'),
  seed: z.number().int().min(0).max(2147483647).optional().describe('Optional seed for live engines.'),
};
const RequestSchema = z.object(RequestShape);

const ok = (data) => ({ content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] });
const fail = (err) => {
  const e = err instanceof TramelaError ? err.toJSON() : { code: 'internal_error', message: 'Internal error.' };
  return { isError: true, content: [{ type: 'text', text: JSON.stringify({ error: e }, null, 2) }] };
};

/**
 * Builds an MCP server whose tools call the same services as the UI routes.
 * `app` is the composition root from src/app.js. Origin is always "mcp" and the
 * client name comes from the MCP initialize handshake (PRD O11).
 */
export function createMcpServer(app) {
  const server = new McpServer(
    { name: 'tramela', version: '0.3.0' },
    {
      instructions:
        'Tramela runs Object Swap (character replacement). Engines: "mock" (free, deterministic, not a real swap) and, when configured, live Pruna engines that cost real money. ' +
        'Flow: tramela_list_capabilities (engines, live budget) → tramela_list_assets (or tramela_upload_asset with the user\'s rights attestation) → tramela_quote_object_swap → ' +
        'show the estimate to the user and get approval → tramela_submit_generation with the same request and the approved total → ' +
        'poll tramela_get_generation until state is "ready" or "failed" (live runs take minutes) → tramela_get_artifact. ' + MONEY + ' Never retry a live generation without new approval.',
    },
  );
  const { services } = app;
  const ctx = () => app.ctx('mcp', server.server.getClientVersion()?.name ?? 'unknown-mcp-client');
  const wrap = (fn) => async (args) => {
    try { return ok(await fn(args ?? {})); } catch (err) {
      if (!(err instanceof TramelaError)) console.error('[mcp] internal error', err?.message);
      return fail(err);
    }
  };

  server.registerTool('tramela_list_capabilities', {
    title: 'List capabilities',
    description: 'Lists capabilities, the Object Swap engines (with list prices, resolutions and whether each is available) and the live budget (configured, budget, committed, remaining).',
    inputSchema: {},
    annotations: { readOnlyHint: true },
  }, wrap(() => ({ capabilities: services.workspace.capabilities(), engines: services.workspace.engines(), live: services.workspace.live(ctx()), workspace_id: app.config.workspaceId })));

  server.registerTool('tramela_upload_asset', {
    title: 'Upload a source clip or reference image',
    description: 'Adds a source_video (MP4/MOV, 1–120 s, ≤100 MB) or reference_image (PNG/JPEG/WebP, ≤20 MB) to the library. ' +
      'rights_attestation must be true and may only be set when the user has confirmed they have the rights to the media, including the likeness of everyone in it, for testing with Pruna. ' +
      'For a source_video, declare 1–2 figures (label, position left|center|right); they become fig_a, fig_b for mappings.',
    inputSchema: {
      kind: z.enum(['source_video', 'reference_image']),
      filename: z.string().max(200),
      label: z.string().max(120).optional(),
      content_base64: z.string().describe('The file bytes, base64-encoded.'),
      figures: z.array(z.object({ label: z.string().max(60), position: z.enum(['left', 'center', 'right']).optional() })).max(2).optional(),
      rights_attestation: z.boolean().describe('true only after the user confirms the rights attestation.'),
    },
    annotations: { readOnlyHint: false, idempotentHint: false },
  }, wrap(({ kind, filename, label, content_base64, figures, rights_attestation }) => {
    if (!/^[A-Za-z0-9+/=\s]*$/.test(content_base64 ?? '')) throw validationFailed([{ field: 'content_base64', message: 'must be base64' }]);
    const bytes = Buffer.from(content_base64, 'base64');
    return { asset: stripUrls(services.assets.upload(ctx(), { kind, filename, label, bytes, figures, rights_attestation })) };
  }));

  server.registerTool('tramela_list_assets', {
    title: 'List assets',
    description: 'Lists library assets (synthetic fixtures and uploads) or outputs. Source videos include their figures; use those figure keys in mappings.',
    inputSchema: { kind: z.enum(['source_video', 'reference_image', 'output_video', 'output_manifest']).optional() },
    annotations: { readOnlyHint: true },
  }, wrap(({ kind }) => ({ assets: services.assets.list(ctx(), { kind }).map(stripUrls) })));

  server.registerTool('tramela_quote_object_swap', {
    title: 'Quote an Object Swap',
    description: 'Validates an Object Swap request and returns an estimate with a quote_id that expires. Quoting does not start anything or spend money. ' +
      'Mock engine: MOCK ESTIMATE, no charge. Live engine: LIVE ESTIMATE from Pruna list prices plus the budget remaining after it (over_budget: true means submit will fail). ' + MONEY,
    inputSchema: RequestShape,
    annotations: { readOnlyHint: false, idempotentHint: false },
  }, wrap((args) => ({ quote: services.quotes.create(ctx(), args) })));

  server.registerTool('tramela_submit_generation', {
    title: 'Submit an approved generation',
    description: 'Explicitly submits a quoted Object Swap. Send the same request that was quoted and the approved_total exactly as estimated. ' +
      'Rejects expired (quote_expired), changed (quote_mismatch) or wrongly approved (estimate_mismatch) submissions. Re-submitting a used quote returns the same generation with deduplicated: true. ' +
      'For a live engine this starts a paid Pruna prediction. ' + MONEY,
    inputSchema: {
      quote_id: z.string(),
      request: RequestSchema,
      approved_total: z.string().describe('The estimate total being approved, e.g. "0.20".'),
      idempotency_key: z.string().min(1).max(128).optional(),
    },
    annotations: { readOnlyHint: false, idempotentHint: true },
  }, wrap((args) => services.generations.submit(ctx(), args)));

  server.registerTool('tramela_get_generation', {
    title: 'Get generation',
    description: 'Returns a generation with state (queued|running|ready|failed), progress, origin, estimate snapshot, attempts, outputs and activity events.',
    inputSchema: { generation_id: z.string() },
    annotations: { readOnlyHint: true },
  }, wrap(({ generation_id }) => ({ generation: stripGen(services.generations.get(ctx(), generation_id)) })));

  server.registerTool('tramela_list_generations', {
    title: 'List generations',
    description: 'Lists generations in this workspace, newest first, from any surface (UI or MCP).',
    inputSchema: {
      origin: z.enum(['ui', 'mcp']).optional(),
      state: z.enum(['queued', 'running', 'ready', 'failed']).optional(),
      limit: z.number().int().min(1).max(200).optional(),
    },
    annotations: { readOnlyHint: true },
  }, wrap((args) => ({ generations: services.generations.list(ctx(), args).map((g) => ({ ...g, source: g.source && { id: g.source.id, label: g.source.label } })) })));

  server.registerTool('tramela_retry_generation', {
    title: 'Retry failed generation',
    description: 'Retries a failed generation as a new attempt. If it is already queued or running, returns it with deduplicated: true. ' +
      'Mock: same approval, no charge. Live: a NEW paid Pruna prediction; approved_total is required and must equal the original estimate total, after the user approves the new charge. ' +
      'Never retry provider_submit_unknown without the user checking the Pruna dashboard first.',
    inputSchema: { generation_id: z.string(), approved_total: z.string().optional().describe('Required for live generations: the charge the user approved, e.g. "0.12".') },
    annotations: { readOnlyHint: false, idempotentHint: true },
  }, wrap(({ generation_id, approved_total }) => {
    const r = services.generations.retry(ctx(), generation_id, { approved_total });
    return { ...r, generation: stripGen(r.generation) };
  }));

  server.registerTool('tramela_get_artifact', {
    title: 'Get artifact',
    description: 'Retrieves an asset (e.g. a generation output) from Tramela\'s local store. Returns metadata, and by default the bytes as an embedded MCP resource (base64 blob). ' +
      'MOCK outputs are not real character replacements; live outputs are AI-generated and are already saved locally (no provider request is made).',
    inputSchema: { asset_id: z.string(), include_content: z.boolean().optional().describe('Default true.') },
    annotations: { readOnlyHint: true },
  }, async ({ asset_id, include_content = true }) => {
    try {
      const c = ctx();
      if (!include_content) return ok({ asset: stripUrls(services.assets.require(c, asset_id)) });
      const { bytes, asset } = services.assets.readBytes(c, asset_id);
      const resource = asset.media_type === 'application/json'
        ? { uri: asset.uri, mimeType: asset.media_type, text: bytes.toString('utf8') }
        : { uri: asset.uri, mimeType: asset.media_type, blob: bytes.toString('base64') };
      return { content: [{ type: 'text', text: JSON.stringify({ asset: stripUrls(asset) }, null, 2) }, { type: 'resource', resource }] };
    } catch (err) {
      return fail(err);
    }
  });

  server.registerResource('asset', new ResourceTemplate('tramela://assets/{asset_id}', {
    list: () => ({
      resources: services.assets.list(ctx()).map((a) => ({ uri: a.uri, name: a.label, mimeType: a.media_type })),
    }),
  }), { title: 'Tramela asset', description: 'Asset bytes by id.' }, async (uri, { asset_id }) => {
    const { bytes, asset } = services.assets.readBytes(ctx(), asset_id);
    return {
      contents: [asset.media_type === 'application/json'
        ? { uri: uri.href, mimeType: asset.media_type, text: bytes.toString('utf8') }
        : { uri: uri.href, mimeType: asset.media_type, blob: bytes.toString('base64') }],
    };
  });

  return server;
}

function stripUrls(a) {
  const { content_url, poster_url, ...rest } = a;
  return rest;
}
function stripGen(g) {
  return {
    ...g,
    source: g.source && { id: g.source.id, label: g.source.label },
    inputs: g.inputs.map(({ poster_url, content_url, ...i }) => i),
    outputs: g.outputs.map(({ poster_url, content_url, ...o }) => o),
  };
}
