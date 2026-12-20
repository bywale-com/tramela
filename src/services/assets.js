import { readFileSync } from 'node:fs';
import { fixtureAssetId, sha256Hex } from '../core/ids.js';
import { iso } from '../core/clock.js';
import { notFound, TramelaError } from '../core/errors.js';
import { tx } from '../store/db.js';

const FIXTURE_DIR = new URL('../../fixtures/media/', import.meta.url);
export const FIXTURE_MANIFEST = JSON.parse(readFileSync(new URL('../../fixtures/fixtures.json', import.meta.url), 'utf8'));
const EXT = { 'video/mp4': 'mp4', 'image/png': 'png', 'application/json': 'json' };

export function readFixtureBytes(file) {
  return readFileSync(new URL(file, FIXTURE_DIR));
}

export function createAssets({ db, objects, clock }) {
  const byId = db.prepare('SELECT * FROM assets WHERE workspace_id = ? AND id = ?');

  function view(row) {
    if (!row) return null;
    return {
      id: row.id,
      kind: row.kind,
      label: row.label,
      media_type: row.media_type,
      byte_size: row.byte_size,
      sha256: row.sha256,
      origin: row.origin,
      rights: row.rights,
      fixture_key: row.fixture_key,
      metadata: JSON.parse(row.metadata_json),
      generation_id: row.generation_id,
      attempt_id: row.attempt_id,
      created_at: row.created_at,
      uri: `tramela://assets/${row.id}`,
      content_url: `/api/assets/${row.id}/content`,
      poster_url: row.poster_key ? `/api/assets/${row.id}/poster` : null,
    };
  }

  return {
    view,
    /** Idempotent seed of the workspace row and fixture library (DATA-MODEL §4). */
    seed(workspaceId, workspaceName) {
      const now = iso(clock.now());
      tx(db, () => {
        db.prepare('INSERT OR IGNORE INTO workspaces (id, name, created_at) VALUES (?, ?, ?)').run(workspaceId, workspaceName, now);
      });
      for (const fx of FIXTURE_MANIFEST.fixtures) {
        const bytes = readFixtureBytes(fx.file);
        const sha = sha256Hex(bytes);
        if (sha !== fx.sha256) throw new Error(`fixture ${fx.fixture_key} does not match fixtures.json (run node fixtures/manifest.js)`);
        const key = `ws/${workspaceId}/fixtures/${fx.fixture_key}/${sha}.${EXT[fx.media_type]}`;
        if (!objects.exists(key)) objects.put(key, bytes);
        let posterKey = null;
        if (fx.poster) {
          const pb = readFixtureBytes(fx.poster);
          posterKey = `ws/${workspaceId}/fixtures/${fx.fixture_key}/poster-${sha256Hex(pb)}.png`;
          if (!objects.exists(posterKey)) objects.put(posterKey, pb);
        }
        tx(db, () => {
          db.prepare(`INSERT INTO assets (id, workspace_id, kind, label, media_type, byte_size, sha256, storage_key, poster_key, origin, rights, fixture_key, metadata_json, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'fixture', 'synthetic_fixture_cc0', ?, ?, ?)
            ON CONFLICT (workspace_id, fixture_key) DO UPDATE SET
              label = excluded.label, byte_size = excluded.byte_size, sha256 = excluded.sha256, storage_key = excluded.storage_key,
              poster_key = excluded.poster_key, metadata_json = excluded.metadata_json`)
            .run(fixtureAssetId(workspaceId, fx.fixture_key), workspaceId, fx.kind, fx.label, fx.media_type, bytes.length, sha, key, posterKey,
              fx.fixture_key, JSON.stringify(fx.metadata ?? {}), now);
        });
      }
    },
    get(ctx, id) {
      return view(byId.get(ctx.workspaceId, id));
    },
    require(ctx, id) {
      const a = this.get(ctx, id);
      if (!a) throw notFound('asset', id);
      return a;
    },
    list(ctx, { kind } = {}) {
      const rows = kind
        ? db.prepare('SELECT * FROM assets WHERE workspace_id = ? AND kind = ? ORDER BY origin DESC, created_at, rowid').all(ctx.workspaceId, kind)
        : db.prepare("SELECT * FROM assets WHERE workspace_id = ? AND origin = 'fixture' ORDER BY kind DESC, rowid").all(ctx.workspaceId);
      return rows.map(view);
    },
    /** Internal: storage location for streaming. Never returned to clients. */
    locate(ctx, id, { poster = false } = {}) {
      const row = byId.get(ctx.workspaceId, id);
      if (!row) throw notFound('asset', id);
      const key = poster ? row.poster_key : row.storage_key;
      if (!key) throw notFound('poster for asset', id);
      if (!objects.exists(key)) throw new TramelaError('artifact_missing', 'The file for this asset is missing from local storage.', { status: 410 });
      return { key, media_type: poster ? 'image/png' : row.media_type, asset: view(row) };
    },
    readBytes(ctx, id) {
      const loc = this.locate(ctx, id);
      return { bytes: objects.read(loc.key), asset: loc.asset };
    },
  };
}
