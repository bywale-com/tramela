import { readFileSync } from 'node:fs';
import { fixtureAssetId, sha256Hex } from '../core/ids.js';
import { iso } from '../core/clock.js';
import { notFound, TramelaError, validationFailed } from '../core/errors.js';
import { newId } from '../core/ids.js';
import { probeMp4, sniffImage } from '../media/mp4.js';
import { tx } from '../store/db.js';

const FIXTURE_DIR = new URL('../../fixtures/media/', import.meta.url);
export const FIXTURE_MANIFEST = JSON.parse(readFileSync(new URL('../../fixtures/fixtures.json', import.meta.url), 'utf8'));
const EXT = { 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'application/json': 'json' };
export const UPLOAD_LIMITS = { source_video: { maxBytes: 100 * 1024 * 1024, minSeconds: 1, maxSeconds: 120 }, reference_image: { maxBytes: 20 * 1024 * 1024 } };
export const ATTESTATION_TEXT = {
  source_video: 'I have the rights to use this footage, including the likeness of everyone in it, for testing with Pruna.',
  reference_image: 'I have the rights to use this image and the likeness in it for testing with Pruna.',
};
const POSITIONS = ['left', 'center', 'right'];
const clean = (v, n) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, n);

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
      attestation: row.attestation_json ? JSON.parse(row.attestation_json) : null,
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
    /**
     * Adds a user upload (PRD v0.3 V2). `bytes` is a Buffer. Media type and
     * duration come from the bytes, never from the client.
     */
    upload(ctx, { kind, bytes, label, filename, figures, rights_attestation }) {
      if (rights_attestation !== true) {
        throw new TramelaError('rights_attestation_required', `Confirm the rights attestation to upload: "${ATTESTATION_TEXT[kind] ?? ATTESTATION_TEXT.source_video}"`, { status: 422 });
      }
      const errs = [];
      if (!UPLOAD_LIMITS[kind]) throw validationFailed([{ field: 'kind', message: 'must be "source_video" or "reference_image"' }]);
      if (!Buffer.isBuffer(bytes) || !bytes.length) throw validationFailed([{ field: 'content', message: 'is empty' }]);
      if (bytes.length > UPLOAD_LIMITS[kind].maxBytes) {
        throw new TramelaError('payload_too_large', `File is ${(bytes.length / 1048576).toFixed(1)} MB; the limit is ${UPLOAD_LIMITS[kind].maxBytes / 1048576} MB.`, { status: 413 });
      }
      let mediaType, metadata;
      if (kind === 'source_video') {
        let probe;
        try { probe = probeMp4(bytes); } catch (e) { throw validationFailed([{ field: 'content', message: e.message }]); }
        const lim = UPLOAD_LIMITS.source_video;
        if (probe.duration_s < lim.minSeconds) errs.push({ field: 'content', message: `duration ${probe.duration_s} s is under ${lim.minSeconds} s` });
        if (probe.duration_s > lim.maxSeconds) errs.push({ field: 'content', message: `duration ${probe.duration_s} s exceeds ${lim.maxSeconds} s` });
        mediaType = probe.container === 'mov' ? 'video/quicktime' : 'video/mp4';
        const figs = Array.isArray(figures) && figures.length ? figures : [{ label: 'Main person', position: 'center' }];
        if (figs.length > 2) errs.push({ field: 'figures', message: 'declare 1 or 2 figures' });
        const declared = figs.slice(0, 2).map((f, i) => {
          const position = POSITIONS.includes(f?.position) ? f.position : figs.length === 2 ? (i === 0 ? 'left' : 'right') : 'center';
          if (f?.position !== undefined && !POSITIONS.includes(f.position)) errs.push({ field: `figures[${i}].position`, message: 'must be left, center or right' });
          const lbl = clean(f?.label, 60) || (position === 'center' ? 'Main person' : `Person on the ${position}`);
          return { key: `fig_${'ab'[i]}`, label: lbl, position };
        });
        metadata = { duration_s: probe.duration_s, width: probe.width, height: probe.height, container: probe.container, figures: declared };
      } else {
        mediaType = sniffImage(bytes);
        if (!mediaType) errs.push({ field: 'content', message: 'must be a PNG, JPEG or WebP image' });
        metadata = {};
      }
      if (errs.length) throw validationFailed(errs);
      const id = newId('ast');
      const sha = sha256Hex(bytes);
      const key = `ws/${ctx.workspaceId}/uploads/${id}/${sha}.${EXT[mediaType]}`;
      objects.put(key, bytes);
      const now = iso(clock.now());
      const attestation = { text: ATTESTATION_TEXT[kind], surface: ctx.surface, client: ctx.client, at: now };
      const lbl = clean(label, 120) || clean(filename, 120).replace(/\.[A-Za-z0-9]{1,5}$/, '') || (kind === 'source_video' ? 'Uploaded clip' : 'Uploaded reference');
      tx(db, () => {
        db.prepare(`INSERT INTO assets (id, workspace_id, kind, label, media_type, byte_size, sha256, storage_key, poster_key, origin, rights, metadata_json, attestation_json, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 'upload', 'user_attested', ?, ?, ?)`)
          .run(id, ctx.workspaceId, kind, lbl, mediaType, bytes.length, sha, key, JSON.stringify(metadata), JSON.stringify(attestation), now);
      });
      return view(byId.get(ctx.workspaceId, id));
    },
    require(ctx, id) {
      const a = this.get(ctx, id);
      if (!a) throw notFound('asset', id);
      return a;
    },
    list(ctx, { kind } = {}) {
      const rows = kind
        ? db.prepare("SELECT * FROM assets WHERE workspace_id = ? AND kind = ? ORDER BY CASE origin WHEN 'fixture' THEN 0 WHEN 'upload' THEN 1 ELSE 2 END, rowid").all(ctx.workspaceId, kind)
        : db.prepare("SELECT * FROM assets WHERE workspace_id = ? AND origin IN ('fixture', 'upload') ORDER BY kind DESC, CASE origin WHEN 'fixture' THEN 0 ELSE 1 END, rowid").all(ctx.workspaceId);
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
