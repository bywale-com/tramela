import { newId } from '../core/ids.js';
import { iso } from '../core/clock.js';
import { notFound } from '../core/errors.js';
import { requestHash } from '../core/canonical.js';
import { tx } from '../store/db.js';
import { CAPABILITY, normalizeRequest, estimateFor } from '../capabilities/object-swap.js';
import { fromMicros } from '../core/canonical.js';

export function createQuotes({ db, clock, config, assets, events, spend }) {
  const byId = db.prepare('SELECT * FROM quotes WHERE workspace_id = ? AND id = ?');

  function view(row) {
    const now = clock.now();
    const status = row.generation_id ? 'consumed' : now >= Date.parse(row.expires_at) ? 'expired' : 'open';
    const estimate = JSON.parse(row.estimate_json);
    let budget = null;
    if (estimate.live) {
      const after = spend.after(row.workspace_id, row.total_micros);
      budget = { budget_usd: fromMicros(spend.budgetMicros), remaining_before_usd: fromMicros(Math.max(0, after + row.total_micros)), remaining_after_usd: fromMicros(Math.max(0, after)), over_budget: after < 0 };
    }
    return {
      id: row.id,
      capability: row.capability,
      status,
      request: JSON.parse(row.request_json),
      request_hash: row.request_hash,
      estimate,
      budget,
      origin: row.origin,
      origin_client: row.origin_client,
      created_at: row.created_at,
      expires_at: row.expires_at,
      expires_in_seconds: Math.max(0, Math.floor((Date.parse(row.expires_at) - now) / 1000)),
      generation_id: row.generation_id,
    };
  }

  return {
    view,
    normalize(ctx, input) {
      const n = normalizeRequest(input, (id) => assets.get(ctx, id), { liveConfigured: config.liveConfigured, liveEngineEnabled: config.liveEngineEnabled, liveResolutionEnabled: config.liveResolutionEnabled });
      return { ...n, hash: requestHash(ctx.workspaceId, CAPABILITY, n.request) };
    },
    create(ctx, input) {
      const { request, source, hash, engine } = this.normalize(ctx, input);
      const { snapshot, totalMicros } = estimateFor(engine, source, request.output.resolution);
      const id = newId('qt');
      const now = clock.now();
      tx(db, () => {
        db.prepare(`INSERT INTO quotes (id, workspace_id, capability, request_json, request_hash, estimate_json, total_micros, provider, provider_model, origin, origin_client, created_at, expires_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(id, ctx.workspaceId, CAPABILITY, JSON.stringify(request), hash, JSON.stringify(snapshot), totalMicros, engine.provider, engine.model,
            ctx.surface, ctx.client, iso(now), iso(now + config.quoteTtlSeconds * 1000));
        events.record(ctx, { type: 'quote.created', quoteId: id, detail: { total: snapshot.total, currency: snapshot.currency, engine: engine.id } });
      });
      return view(byId.get(ctx.workspaceId, id));
    },
    get(ctx, id) {
      const row = byId.get(ctx.workspaceId, id);
      if (!row) throw notFound('quote', id);
      return view(row);
    },
    row(ctx, id) {
      return byId.get(ctx.workspaceId, id);
    },
  };
}
