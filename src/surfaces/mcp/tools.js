import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { TramelaError } from '../../core/errors.js';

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
  output: z.object({ resolution: z.enum(['720p']).optional(), aspect_ratio: z.enum(['source']).optional() }).optional(),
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
    { name: 'tramela', version: '0.1.0' },
    {
      instructions:
        'Tramela v0.1 runs Object Swap (character replacement) against a deterministic MOCK provider with synthetic fixtures. ' +
        'Flow: tramela_list_assets → tramela_quote_object_swap → show the MOCK estimate to the user → tramela_submit_generation with the same request and the approved total → ' +
        'poll tramela_get_generation until state is "ready" or "failed" → tramela_get_artifact. Mock outputs are not real character replacements.',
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
    description: 'Lists Tramela capabilities and whether each is available. In v0.1 only object_swap is available (mock provider); others are planned.',
    inputSchema: {},
    annotations: { readOnlyHint: true },
  }, wrap(() => ({ capabilities: services.workspace.capabilities(), workspace_id: app.config.workspaceId })));

  server.registerTool('tramela_list_assets', {
    title: 'List assets',
    description: 'Lists library assets (synthetic fixtures) or outputs. Source videos include their figures; use those figure keys in mappings.',
    inputSchema: { kind: z.enum(['source_video', 'reference_image', 'output_video', 'output_manifest']).optional() },
    annotations: { readOnlyHint: true },
  }, wrap(({ kind }) => ({ assets: services.assets.list(ctx(), { kind }).map(stripUrls) })));

  server.registerTool('tramela_quote_object_swap', {
    title: 'Quote an Object Swap',
    description: 'Validates an Object Swap request and returns a MOCK estimate (no charge) with a quote_id that expires. Quoting does not start anything.',
    inputSchema: RequestShape,
    annotations: { readOnlyHint: false, idempotentHint: false },
  }, wrap((args) => ({ quote: services.quotes.create(ctx(), args) })));

  server.registerTool('tramela_submit_generation', {
    title: 'Submit an approved generation',
    description: 'Explicitly submits a quoted Object Swap. Send the same request that was quoted and the approved_total exactly as estimated. ' +
      'Rejects expired (quote_expired), changed (quote_mismatch) or wrongly approved (estimate_mismatch) submissions. Re-submitting a used quote returns the same generation with deduplicated: true.',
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
    description: 'Retries a failed generation as a new attempt under the same approval. If it is already queued or running, returns it with deduplicated: true.',
    inputSchema: { generation_id: z.string() },
    annotations: { readOnlyHint: false, idempotentHint: true },
  }, wrap(({ generation_id }) => {
    const r = services.generations.retry(ctx(), generation_id);
    return { ...r, generation: stripGen(r.generation) };
  }));

  server.registerTool('tramela_get_artifact', {
    title: 'Get artifact',
    description: 'Retrieves an asset (e.g. a generation output). Returns metadata, and by default the bytes as an embedded MCP resource (base64 blob). MOCK outputs are not real character replacements.',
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
