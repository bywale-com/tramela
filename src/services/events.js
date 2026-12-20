import { iso } from '../core/clock.js';

export function createEvents({ db, clock }) {
  const insert = db.prepare(`INSERT INTO events (workspace_id, generation_id, quote_id, type, from_state, to_state, surface, client, detail_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const forGen = db.prepare('SELECT * FROM events WHERE workspace_id = ? AND generation_id = ? ORDER BY id');

  return {
    record(ctx, { type, generationId = null, quoteId = null, from = null, to = null, detail = {} }) {
      insert.run(ctx.workspaceId, generationId, quoteId, type, from, to, ctx.surface, ctx.client, JSON.stringify(detail), iso(clock.now()));
    },
    listForGeneration(workspaceId, generationId) {
      return forGen.all(workspaceId, generationId).map((e) => ({
        id: e.id,
        at: e.created_at,
        type: e.type,
        from: e.from_state,
        to: e.to_state,
        surface: e.surface,
        client: e.client,
        detail: JSON.parse(e.detail_json),
      }));
    },
  };
}
