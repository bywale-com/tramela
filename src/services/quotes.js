import { newId } from '../core/ids.js';
import { iso } from '../core/clock.js';
import { notFound } from '../core/errors.js';
import { requestHash } from '../core/canonical.js';
import { tx } from '../store/db.js';
import { CAPABILITY, MOCK_MODEL, normalizeRequest, mockEstimate } from '../capabilities/object-swap.js';

export function createQuotes({ db, clock, config, assets, events }) {
  const byId = db.prepare('SELECT * FROM quotes WHERE workspace_id = ? AND id = ?');

  function view(row) {
    const now = clock.now();
    const status = row.generation_id ? 'consumed' : now >= Date.parse(row.expires_at) ? 'expired' : 'open';
    return {
      id: row.id,
      capability: row.capability,
      status,
      request: JSON.parse(row.request_json),
      request_hash: row.request_hash,
      estimate: JSON.parse(row.estimate_json),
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
      const n = normalizeRequest(input, (id) => assets.get(ctx, id));
      return { ...n, hash: requestHash(ctx.workspaceId, CAPABILITY, n.request) };
    },
    create(ctx, input) {
      const { request, source, hash } = this.normalize(ctx, input);
      const { snapshot, totalMicros } = mockEstimate(source);
      const id = newId('qt');
      const now = clock.now();
      tx(db, () => {
        db.prepare(`INSERT INTO quotes (id, workspace_id, capability, request_json, request_hash, estimate_json, total_micros, provider, provider_model, origin, origin_client, created_at, expires_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, 'mock', ?, ?, ?, ?, ?)`)
          .run(id, ctx.workspaceId, CAPABILITY, JSON.stringify(request), hash, JSON.stringify(snapshot), totalMicros, MOCK_MODEL,
            ctx.surface, ctx.client, iso(now), iso(now + config.quoteTtlSeconds * 1000));
        events.record(ctx, { type: 'quote.created', quoteId: id, detail: { total: snapshot.total, currency: snapshot.currency } });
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
