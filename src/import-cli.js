// npm run import -- --kind source_video --file clip.mp4 [--label "Take 1"] [--figures "Host:left,Guest:right"] --i-have-the-rights
// Adds a local file to the library with the same checks as the UI and MCP uploads (PRD v0.3 V2).
// The CLI never contacts Pruna.
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { parseArgs } from 'node:util';
import { createApp } from './app.js';
import { ATTESTATION_TEXT } from './services/assets.js';

const { values: o } = parseArgs({
  options: {
    kind: { type: 'string' }, file: { type: 'string' }, label: { type: 'string' }, figures: { type: 'string' },
    'i-have-the-rights': { type: 'boolean', default: false },
  },
});
if (!o.kind || !o.file) {
  console.error('usage: npm run import -- --kind source_video|reference_image --file PATH [--label TEXT] [--figures "Label:left,Label:right"] --i-have-the-rights');
  process.exit(2);
}
const figures = o.figures?.split(',').map((f) => { const [label, position] = f.split(':'); return { label: label.trim(), position: position?.trim() }; });
const app = createApp({}, { workerLabel: 'import-cli' });
try {
  if (o['i-have-the-rights']) console.error(`Attesting: "${ATTESTATION_TEXT[o.kind] ?? ATTESTATION_TEXT.source_video}"`);
  const asset = app.services.assets.upload(app.ctx('system', 'import-cli'), {
    kind: o.kind, bytes: readFileSync(o.file), filename: basename(o.file), label: o.label, figures, rights_attestation: o['i-have-the-rights'],
  });
  const { content_url, poster_url, ...view } = asset;
  console.log(JSON.stringify(view, null, 2));
} catch (err) {
  console.error(`import failed: ${err.code ?? 'error'}: ${err.message}`);
  process.exitCode = 1;
} finally {
  await app.close();
}
