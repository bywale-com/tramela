// Tramela manual UI. Vanilla JS, no build step.
// Mechanics follow docs/v0.1/INTERACTION-DESIGN.md and the v0.3 changes in docs/v0.3/INTERACTION-DESIGN.md.

const ICONS = {
  swap: '<path d="M4 7h11l-3-3M16 13H5l3 3"/>',
  history: '<circle cx="10" cy="10" r="6.5"/><path d="M10 6.5V10l2.5 1.5"/>',
  library: '<rect x="3.5" y="4" width="13" height="12" rx="1.5"/><path d="M3.5 8h13M8 4v12"/>',
  motion: '<circle cx="10" cy="5" r="1.8"/><path d="M10 7v5l-3 4M10 12l3 4M6.5 9.5h7"/>',
  prompt: '<path d="M4 5h12v8H9l-3 3v-3H4z"/>',
  panel: '<rect x="3.5" y="4" width="13" height="12" rx="1.5"/><path d="M12 4v12"/>',
  close: '<path d="M5.5 5.5l9 9M14.5 5.5l-9 9"/>',
  download: '<path d="M10 4v8M6.5 8.5 10 12l3.5-3.5M4.5 15.5h11"/>',
  retry: '<path d="M15.5 10A5.5 5.5 0 1 1 13.6 5.8M15.5 4v3.5H12"/>',
  video: '<rect x="3" y="5.5" width="10" height="9" rx="1.5"/><path d="M13 9l4-2.5v7L13 11"/>',
  upload: '<path d="M10 13V5M6.5 8.5 10 5l3.5 3.5M4.5 15.5h11"/>',
};
const svg = (name) => `<svg viewBox="0 0 20 20" aria-hidden="true">${ICONS[name] || ''}</svg>`;

// ---------- tiny DOM helper (no innerHTML for data) ----------
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'icon') el.innerHTML = svg(v);
    else if (k === 'style') el.style.cssText = v; // CSSOM, allowed under CSP style-src 'self'
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
  return el;
}
const ico = (name) => h('span', { class: 'ico', icon: name });
const $ = (s) => document.querySelector(s);
const fill = (el, ...nodes) => el.replaceChildren(...nodes.flat().filter((n) => n !== null && n !== undefined && n !== false));

// ---------- API ----------
class ApiError extends Error {
  constructor(status, body) { super(body?.error?.message || `HTTP ${status}`); this.status = status; this.code = body?.error?.code; this.details = body?.error?.details; }
}
async function api(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(path, { method, headers: { 'Content-Type': 'application/json', 'X-Tramela-Client': 'ui' }, body: body ? JSON.stringify(body) : undefined });
  } catch (e) {
    conn.fail();
    throw Object.assign(new Error("Can't reach Tramela."), { code: 'network' });
  }
  conn.ok();
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data);
  return data;
}

// ---------- announcements, connection banner ----------
function announce(msg) { const l = $('#live'); l.textContent = ''; setTimeout(() => { l.textContent = msg; }, 30); }
const conn = (() => {
  let failing = false, delay = 1000, timer = null, countdown = null;
  const banner = () => $('#conn-banner');
  return {
    get down() { return failing; },
    fail() {
      if (failing) return;
      failing = true; document.body.classList.add('offline');
      const tryAgain = async () => {
        let left = Math.round(delay / 1000);
        banner().hidden = false;
        banner().textContent = `Can't reach Tramela. Retrying in ${left}s…`;
        clearInterval(countdown);
        countdown = setInterval(() => { left = Math.max(0, left - 1); banner().textContent = `Can't reach Tramela. Retrying in ${left}s…`; }, 1000);
        timer = setTimeout(async () => {
          try { const r = await fetch('/healthz'); if (r.ok) { conn.ok(); render(); return; } } catch { /* still down */ }
          delay = Math.min(delay * 2, 10000); tryAgain();
        }, delay);
      };
      tryAgain();
    },
    ok() {
      if (!failing) return;
      failing = false; delay = 1000; clearTimeout(timer); clearInterval(countdown);
      banner().hidden = true; document.body.classList.remove('offline');
      announce('Reconnected.');
    },
  };
})();

// ---------- formatting ----------
function rel(isoStr) {
  if (!isoStr) return '';
  const s = Math.round((Date.now() - Date.parse(isoStr)) / 1000);
  if (s < 5) return 'just now';
  if (s < 60) return `${s} s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(isoStr).toLocaleDateString();
}
const time = (isoStr) => h('time', { datetime: isoStr, title: isoStr }, rel(isoStr));
const shortId = (id) => (id ? id.slice(0, 12) + '…' : '');
const kb = (n) => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} KB`);
const STATE_LABEL = { queued: 'Queued', running: 'Running', ready: 'Ready', failed: 'Failed' };
function badge(g) {
  const label = g.state === 'running' ? `Running · ${g.progress}%` : STATE_LABEL[g.state];
  return h('span', { class: `badge ${g.state}`, 'data-state': g.state }, label);
}
const originTag = (g) => h('span', { class: 'tag', title: g.origin_client ? `Client: ${g.origin_client}` : 'Manual UI' }, g.origin === 'mcp' ? `MCP${g.origin_client ? ' · ' + g.origin_client : ''}` : 'UI');
const mockTag = (text = 'MOCK') => h('span', { class: 'tag mock' }, text);
const liveTag = (text = 'LIVE') => h('span', { class: 'tag live' }, text);
const aiTag = () => h('span', { class: 'tag ai' }, 'AI-generated');
const usd = (v) => `about $${v}`;
const engineById = (id) => store.workspace?.engines?.find((e) => e.id === id);
const engineTag = (g) => h('span', { class: 'tag', 'data-testid': 'engine-tag' }, g.live ? `Pruna · ${g.provider?.model ?? engineById(g.engine)?.model ?? g.engine} · ${g.resolution}` : 'Mock');
const rightsTag = (a) => (a.origin === 'upload' ? [h('span', { class: 'tag' }, 'Uploaded'), h('span', { class: 'tag' }, 'Rights attested')] : [h('span', { class: 'tag' }, 'Synthetic fixture · CC0')]);
function thumbFor(a, sq = false) {
  if (a.poster_url) return h('img', { class: 'thumb', src: a.poster_url, alt: '' });
  if ((a.media_type || '').startsWith('image/')) return h('img', { class: 'thumb sq', src: a.content_url, alt: '' });
  return h('span', { class: `thumb placeholder${sq ? ' sq' : ''}`, icon: 'video' });
}
function kv(pairs) {
  return h('dl', { class: 'kv' }, pairs.filter(Boolean).flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v ?? '—')]));
}

// ---------- shell: details panel, theme ----------
function setDetails(...nodes) { const n = nodes.filter(Boolean); fill($('#details-body'), n.length ? n : h('p', { class: 'empty' }, 'Nothing selected.')); }
const narrow = () => window.matchMedia('(max-width: 1000px)').matches;
function toggleDetails(force) {
  if (narrow()) {
    const open = force ?? !document.body.classList.contains('details-open');
    document.body.classList.toggle('details-open', open);
    $('#details-toggle').setAttribute('aria-expanded', String(open));
    if (open) $('#details-close').focus(); else $('#details-toggle').focus();
  } else {
    const collapsed = force === undefined ? !document.body.classList.contains('details-collapsed') : !force;
    document.body.classList.toggle('details-collapsed', collapsed);
    localStorage.setItem('tramela.details.collapsed', collapsed ? '1' : '0');
    $('#details-toggle').setAttribute('aria-expanded', String(!collapsed));
  }
}
function applyTheme(t) {
  document.documentElement.dataset.theme = t;
  localStorage.setItem('tramela.theme', t);
  document.querySelectorAll('[data-theme-opt]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.themeOpt === t)));
}
function radioKeys(container, onPick) {
  container.addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    const opts = [...container.querySelectorAll('[role=radio]:not([aria-disabled=true])')];
    const i = opts.indexOf(document.activeElement);
    if (i < 0) return;
    e.preventDefault();
    const next = opts[(i + (e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1) + opts.length) % opts.length];
    next.focus(); onPick(next);
  });
}
function rovingTabIndex(container) {
  container.querySelectorAll('[role=radio]').forEach((b) => { b.tabIndex = b.getAttribute('aria-checked') === 'true' ? 0 : -1; });
  if (!container.querySelector('[role=radio][tabindex="0"]')) { const f = container.querySelector('[role=radio]'); if (f) f.tabIndex = 0; }
}

// ---------- state ----------
const store = { workspace: null, assets: [] };
let cleanup = [];
const onLeave = (fn) => cleanup.push(fn);
async function loadBasics(force = false) {
  if (store.assets.length && !force) return;
  const [w, a] = await Promise.all([api('/api/workspace'), api('/api/assets')]);
  store.workspace = w.workspace; store.assets = a.assets;
  drawLiveStatus();
}
async function refreshWorkspace() {
  ({ workspace: store.workspace } = await api('/api/workspace'));
  drawLiveStatus();
}
function drawLiveStatus() {
  const live = store.workspace?.live;
  const el = $('#live-status');
  if (!live || !el) return;
  if (live.configured) fill(el, liveTag(), h('span', { class: 'lbl', 'data-testid': 'live-line' }, `Pruna · $${live.committed_usd} of $${live.budget_usd} used`));
  else fill(el, mockTag(), h('span', { class: 'lbl', 'data-testid': 'live-line' }, 'Mock only · live provider not configured'));
}
function showLiveDetails() {
  const live = store.workspace?.live;
  if (!live) return;
  setDetails(
    h('h3', {}, 'Live provider ', live.configured ? liveTag() : mockTag()),
    live.configured
      ? kv([['Provider', 'Pruna'], ['Budget', `$${live.budget_usd}`], ['Committed', usd(live.committed_usd)], ['Remaining', usd(live.remaining_usd)],
        live.engines_enabled ? ['Engines enabled', live.engines_enabled.join(', ')] : null,
        live.max_predictions ? ['Requests sent', `${live.predictions_sent} of ${live.max_predictions} allowed`] : ['Requests sent', String(live.predictions_sent)]])
      : h('p', { class: 'muted' }, 'Live engines are off. Set PRUNA_API_KEY and TRAMELA_LIVE_BUDGET_USD and restart to enable them.'),
    h('p', { class: 'faint' }, live.note));
  toggleDetails(true);
}
const assetById = (id) => store.assets.find((a) => a.id === id);

// ---------- router ----------
function parseRoute() {
  const raw = location.hash.replace(/^#/, '') || '/swap';
  const [path, query = ''] = raw.split('?');
  const parts = path.split('/').filter(Boolean);
  return { name: parts[0] || 'swap', id: parts[1], query: new URLSearchParams(query) };
}
async function render() {
  cleanup.forEach((fn) => fn()); cleanup = [];
  const route = parseRoute();
  const navName = route.name === 'generations' ? 'history' : route.name;
  document.querySelectorAll('a.nav-item').forEach((a) => (a.dataset.route === navName ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  const view = $('#view');
  const views = { swap: viewSwap, history: viewHistory, generations: viewGeneration, library: viewLibrary };
  const fn = views[route.name];
  view.replaceChildren(h('div', { class: 'skeleton' }), h('div', { class: 'skeleton' }));
  try {
    await loadBasics();
    if (!fn) { setTitle('Not found'); view.replaceChildren(h('p', {}, 'No such page. ', h('a', { href: '#/swap' }, 'Go to Object Swap'))); return; }
    await fn(view, route);
  } catch (err) {
    view.replaceChildren(h('p', { class: 'err', role: 'alert' }, err.message, ' '), h('button', { class: 'btn', onclick: render }, 'Retry'));
  }
}
function setTitle(text, focus = true) {
  const t = $('#main-title');
  t.textContent = text;
  document.title = `${text} · Tramela`;
  if (focus) t.focus({ preventScroll: true });
}
function poll(fn, ms) {
  let t = null, stopped = false;
  const loop = async () => {
    if (stopped) return;
    if (!document.hidden && !conn.down) { try { await fn(); } catch { /* banner handles network */ } }
    if (!stopped) t = setTimeout(loop, typeof ms === 'function' ? ms() : ms);
  };
  const vis = () => { if (!document.hidden) { clearTimeout(t); loop(); } };
  document.addEventListener('visibilitychange', vis);
  t = setTimeout(loop, typeof ms === 'function' ? ms() : ms);
  const stop = () => { stopped = true; clearTimeout(t); document.removeEventListener('visibilitychange', vis); };
  onLeave(stop);
  return stop;
}

// ======================================================================
// Object Swap composer
// ======================================================================
const DRAFT_KEY = 'tramela.draft.v1';
const PRESERVE = [['background', 'Background'], ['lighting', 'Lighting'], ['camera_motion', 'Camera motion'], ['audio', 'Audio']];
function freshDraft() { return { source: null, mappings: {}, preserve: { background: true, lighting: true, camera_motion: true, audio: true }, engine: 'mock', resolution: null, instruction: '', seed: '', quote: null, quotedJson: null, idemKey: null }; }
const SEED_RE = /^\d{1,10}$/;
function loadDraft() { try { return { ...freshDraft(), ...JSON.parse(sessionStorage.getItem(DRAFT_KEY) || 'null') }; } catch { return freshDraft(); } }
let saveT = null;
function saveDraft(d) { clearTimeout(saveT); saveT = setTimeout(() => sessionStorage.setItem(DRAFT_KEY, JSON.stringify(d)), 200); }
function saveDraftNow(d) { clearTimeout(saveT); sessionStorage.setItem(DRAFT_KEY, JSON.stringify(d)); }

function buildRequest(d) {
  const src = assetById(d.source);
  if (!src) return null;
  return {
    source_asset_id: src.id,
    mappings: src.metadata.figures.map((f) => {
      const m = d.mappings[f.key] || { action: 'preserve' };
      return m.action === 'replace' ? { figure: f.key, action: 'replace', reference_asset_id: m.ref || '' } : { figure: f.key, action: 'preserve' };
    }),
    preserve: { ...d.preserve },
    output: { resolution: d.resolution || engineById(d.engine)?.default_resolution || '720p', aspect_ratio: 'source' },
    engine: d.engine || 'mock',
    ...(d.instruction.trim() ? { instruction: d.instruction.trim() } : {}),
    ...(SEED_RE.test(d.seed) ? { seed: Number(d.seed) } : {}),
  };
}
function localErrors(d) {
  const src = assetById(d.source);
  const errs = {};
  if (!src) { errs.source = 'Choose source footage.'; return errs; }
  let anyReplace = false;
  for (const f of src.metadata.figures) {
    const m = d.mappings[f.key];
    if (m?.action === 'replace') { anyReplace = true; if (!m.ref) errs[f.key] = `Pick a reference for ${f.label}.`; }
  }
  if (!anyReplace) errs.mappings = 'Choose at least one figure to replace.';
  const eng = engineById(d.engine);
  const replaced = src.metadata.figures.filter((f) => d.mappings[f.key]?.action === 'replace').length;
  if (eng && replaced > eng.max_replacements) errs.mappings = `${eng.label} accepts up to ${eng.max_replacements} replacement${eng.max_replacements > 1 ? 's' : ''}.`;
  if (d.instruction.length > 500) errs.instruction = 'Keep the instruction to 500 characters.';
  if (d.seed !== '' && !(SEED_RE.test(d.seed) && Number(d.seed) <= 2147483647)) errs.seed = 'Seed must be a whole number from 0 to 2147483647.';
  return errs;
}

async function viewSwap(view) {
  setTitle('Object Swap');
  let d = loadDraft();
  const notices = [];
  if (d.source && !assetById(d.source)) { d = freshDraft(); saveDraftNow(d); notices.push('Saved draft referred to a missing asset and was cleared.'); }
  if (!engineById(d.engine)?.available) {
    if (d.engine && d.engine !== 'mock') notices.push(`${engineById(d.engine)?.label ?? d.engine} is not available now; switched to Mock.`);
    d.engine = 'mock'; d.resolution = null; saveDraftNow(d);
  }
  let approved = false; // live charge approval; never saved (INTERACTION-DESIGN v0.3 §3)
  const sources = store.assets.filter((a) => a.kind === 'source_video');
  const refs = store.assets.filter((a) => a.kind === 'reference_image');
  let estimateState = { busy: false, submitting: false, error: null, quoteStatus: null };
  let countdownT = null;
  onLeave(() => clearInterval(countdownT));

  if (d.quote) {
    try {
      const { quote } = await api(`/api/quotes/${d.quote.id}`);
      d.quote = quote; estimateState.quoteStatus = quote.status;
    } catch { d.quote = null; d.quotedJson = null; }
  }

  const root = h('div');
  view.replaceChildren(root);

  function update(change) {
    if (change) { change(d); saveDraft(d); estimateState.error = null; approved = false; }
    draw();
  }

  function draw() {
    const focusKey = document.activeElement?.dataset?.focusKey;
    const errs = localErrors(d);
    const src = assetById(d.source);
    const req = buildRequest(d);
    const reqJson = req ? JSON.stringify(req) : null;
    const quote = d.quote;
    const status = !quote ? 'none'
      : estimateState.quoteStatus === 'consumed' ? 'consumed'
      : quote && Date.parse(quote.expires_at) <= Date.now() ? 'expired'
      : reqJson !== d.quotedJson ? 'stale' : 'current';

    const sourceList = h('ul', { class: 'list', role: 'radiogroup', 'aria-label': 'Source footage' },
      sources.length ? sources.map((a) => {
        const sel = d.source === a.id;
        return h('li', {}, h('div', {
          class: `row${sel ? ' selected' : ''}`, role: 'radio', 'aria-checked': String(sel), 'data-id': a.id, 'data-focus-key': `src-${a.id}`,
          onclick: () => update((x) => { if (x.source !== a.id) { x.source = a.id; x.mappings = {}; } }),
          onkeydown: (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); update((x) => { if (x.source !== a.id) { x.source = a.id; x.mappings = {}; } }); } },
        },
        h('input', { type: 'radio', tabindex: '-1', 'aria-hidden': 'true', checked: sel, name: 'src' }),
        thumbFor(a),
        h('div', { class: 'grow' }, h('div', { class: 'title' }, a.label), h('div', { class: 'sub' }, `${a.metadata.duration_s}s · ${a.metadata.figures.length} figure${a.metadata.figures.length > 1 ? 's' : ''}${a.metadata.mock_behavior ? ' · scripted mock failure on attempt 1' : ''}`)),
        h('span', { class: 'tag' }, a.origin === 'upload' ? 'Uploaded' : 'Synthetic fixture')));
      }) : h('li', { class: 'hint' }, 'No source footage. Run npm run seed, or add a clip in Library.'));
    radioKeys(sourceList, (el) => update((x) => { if (x.source !== el.dataset.id) { x.source = el.dataset.id; x.mappings = {}; } }));
    rovingTabIndex(sourceList);

    const sections = [
      notices.length ? h('p', { class: 'note' }, notices.join(' ')) : null,
      h('section', { class: 'section', 'aria-labelledby': 's1' }, h('h2', { id: 's1' }, h('span', { class: 'step' }, '1'), 'Source footage'), sourceList),
    ];

    if (src) {
      const figRows = src.metadata.figures.map((f) => {
        const m = d.mappings[f.key] || { action: 'preserve' };
        const seg = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': `${f.label} action` },
          ['replace', 'preserve'].map((act) => h('button', {
            type: 'button', role: 'radio', 'aria-checked': String(m.action === act), 'data-act': act, 'data-focus-key': `act-${f.key}-${act}`,
            onclick: () => update((x) => { x.mappings[f.key] = { ...(x.mappings[f.key] || {}), action: act }; }),
          }, act === 'replace' ? 'Replace' : 'Preserve')));
        radioKeys(seg, (el) => update((x) => { x.mappings[f.key] = { ...(x.mappings[f.key] || {}), action: el.dataset.act }; }));
        rovingTabIndex(seg);
        const errId = `err-${f.key}`;
        const refSelect = m.action === 'replace' ? h('label', {}, h('span', { class: 'sr' }, `Reference for ${f.label}`),
          h('select', { 'data-focus-key': `ref-${f.key}`, 'aria-describedby': errs[f.key] ? errId : null, 'aria-invalid': errs[f.key] ? 'true' : null,
            onchange: (e) => update((x) => { x.mappings[f.key] = { action: 'replace', ref: e.target.value }; }) },
          h('option', { value: '' }, 'Choose reference…'),
          refs.map((r) => h('option', { value: r.id, selected: m.ref === r.id }, `${r.label} (${r.origin === 'upload' ? 'uploaded' : 'synthetic'})`)))) : h('span', { class: 'muted' }, 'Kept as in source');
        return h('div', { class: 'fig-row' },
          h('div', {}, h('div', { class: 'title' }, f.label), h('div', { class: 'sub muted' }, f.position)),
          seg, refSelect,
          errs[f.key] ? h('p', { class: 'err', id: errId }, errs[f.key]) : null);
      });
      const summary = src.metadata.figures.map((f) => {
        const m = d.mappings[f.key];
        return m?.action === 'replace' ? `Replace ${f.label} with ${assetById(m.ref)?.label ?? '…'}` : `Preserve ${f.label}`;
      }).join(' · ');
      sections.push(
        h('section', { class: 'section', 'aria-labelledby': 's2' }, h('h2', { id: 's2' }, h('span', { class: 'step' }, '2'), 'Figures'),
          h('p', { class: 'hint' }, 'Choose which characters to replace and which to keep.'),
          figRows,
          errs.mappings ? h('p', { class: 'err', id: 'err-mappings' }, errs.mappings) : null,
          h('p', { class: 'summary' }, summary)),
        h('section', { class: 'section', 'aria-labelledby': 's3' }, h('h2', { id: 's3' }, h('span', { class: 'step' }, '3'), 'Keep from original'),
          h('div', {}, PRESERVE.map(([k, label]) => h('label', { class: 'check' },
            h('input', { type: 'checkbox', checked: d.preserve[k], 'data-focus-key': `pres-${k}`, onchange: (e) => update((x) => { x.preserve[k] = e.target.checked; }) }), label)))),
        engineSection(errs),
      );
    }

    // Footer: estimate + actions
    const valid = src && !Object.keys(errs).length;
    const footer = h('div', { class: 'footer-bar' });
    const live = !!quote?.estimate?.live;
    const overBudget = live && !!quote?.budget?.over_budget;
    if (quote && status !== 'none' && live) {
      const est = quote.estimate;
      const stateLine = {
        current: h('span', { class: 'state muted', id: 'est-state' }, `Expires in ${fmtLeft(quote.expires_at)}`),
        stale: h('span', { class: 'state warn', id: 'est-state' }, 'Out of date: inputs changed since this estimate.'),
        expired: h('span', { class: 'state warn', id: 'est-state' }, 'Expired. Get a new estimate.'),
        consumed: h('span', { class: 'state', id: 'est-state' }, 'Already submitted → ', h('a', { href: `#/generations/${quote.generation_id}` }, shortId(quote.generation_id))),
      }[status];
      footer.append(h('div', { class: `estimate${status === 'current' ? '' : ' stale'}`, 'aria-label': 'Live estimate' },
        liveTag('LIVE ESTIMATE'),
        h('span', { class: 'muted' }, 'charged to your Pruna account'),
        h('span', { class: 'total', 'data-testid': 'estimate-total' }, `${usd(est.total)} USD`),
        h('span', { class: 'muted' }, `${est.source_seconds} s → ${est.billable_seconds} billable s × $${est.unit_price}/s · ${est.provider_model} · ${est.resolution}`),
        quote.budget ? h('span', { class: `budget${overBudget ? ' over' : ''}`, 'data-testid': 'budget-line' }, overBudget
          ? `This would exceed the live budget ($${quote.budget.budget_usd}). Raise TRAMELA_LIVE_BUDGET_USD or choose a cheaper engine.`
          : `Budget after this run: ${usd(quote.budget.remaining_after_usd)} of $${quote.budget.budget_usd} left.`) : null,
        stateLine));
      if (status === 'current' && !overBudget) {
        footer.append(h('label', { class: 'approve' },
          h('input', { type: 'checkbox', id: 'approve-charge', 'data-focus-key': 'approve', checked: approved, onchange: (e) => { approved = e.target.checked; draw(); } }),
          h('span', {}, `I approve a charge of ${usd(est.total)} to the Pruna account.`)));
      }
    } else if (quote && status !== 'none') {
      const stateLine = {
        current: h('span', { class: 'state muted', id: 'est-state' }, `Expires in ${fmtLeft(quote.expires_at)}`),
        stale: h('span', { class: 'state warn', id: 'est-state' }, 'Out of date: inputs changed since this estimate.'),
        expired: h('span', { class: 'state warn', id: 'est-state' }, 'Expired. Get a new estimate.'),
        consumed: h('span', { class: 'state', id: 'est-state' }, 'Already submitted → ', h('a', { href: `#/generations/${quote.generation_id}` }, shortId(quote.generation_id))),
      }[status];
      footer.append(h('div', { class: `estimate${status === 'current' ? '' : ' stale'}`, 'aria-label': 'Mock estimate' },
        mockTag('MOCK ESTIMATE · no charge'),
        h('span', { class: 'muted' }, `${quote.estimate.billable_seconds} s × ${quote.estimate.unit_price} / s · provider ${quote.estimate.provider} / ${quote.estimate.provider_model}`),
        h('span', { class: 'total', 'data-testid': 'estimate-total' }, `${quote.estimate.total} ${quote.estimate.currency}`),
        h('span', {}),
        stateLine));
    } else {
      footer.append(h('p', { class: 'hint' }, valid ? 'Get an estimate to review before anything runs.' : 'Complete the steps above to get an estimate.'));
    }
    const estLabel = estimateState.busy ? 'Estimating…' : status === 'stale' ? 'Re-estimate' : status === 'expired' ? 'Get new estimate' : 'Get estimate';
    const estBtn = h('button', { type: 'button', class: 'btn', 'data-focus-key': 'estimate', disabled: !valid || estimateState.busy || estimateState.submitting || conn.down, onclick: getEstimate },
      estimateState.busy ? h('span', { class: 'spinner', 'aria-hidden': 'true', style: 'visibility:hidden', 'data-spin': '1' }) : null, estLabel);
    const submitBtn = h('button', { type: 'button', class: 'btn primary', id: 'submit-btn', 'data-focus-key': 'submit', disabled: status !== 'current' || estimateState.submitting || conn.down || overBudget || (live && !approved), onclick: submit },
      estimateState.submitting ? 'Submitting…' : 'Approve & submit');
    footer.append(h('div', { class: 'actions' }, estBtn, submitBtn, h('span', { style: 'flex:1' }), h('button', { type: 'button', class: 'btn link', onclick: clearForm }, 'Clear form')));
    if (estimateState.error) footer.append(h('p', { class: 'err', role: 'alert' }, estimateState.error));
    sections.push(footer);

    fill(root, sections);
    if (estimateState.busy) setTimeout(() => root.querySelector('[data-spin]')?.style.removeProperty('visibility'), 150);
    if (focusKey) root.querySelector(`[data-focus-key="${CSS.escape(focusKey)}"]`)?.focus();

    // details panel
    setDetails(
      h('h3', {}, 'Request'),
      src ? kv([['Source', src.label], ['Asset', h('span', { class: 'mono' }, src.id)], ['SHA-256', h('span', { class: 'mono' }, src.sha256.slice(0, 16) + '…')], ['Duration', `${src.metadata.duration_s} s`], ['Figures', src.metadata.figures.map((f) => f.label).join(', ')]])
        : h('p', { class: 'empty' }, 'Choose source footage.'),
      quote ? h('h3', {}, 'Estimate') : null,
      quote ? kv([['Quote', h('span', { class: 'mono' }, quote.id)], ['Status', status], ['Request hash', h('span', { class: 'mono' }, quote.request_hash.slice(0, 16) + '…')], ['Total', `${quote.estimate.total} ${quote.estimate.currency}`], ['Expires', quote.expires_at]]) : null,
      quote ? h('p', { class: 'faint' }, quote.estimate.disclaimer) : null,
      quote?.estimate?.price_source ? h('p', { class: 'faint' }, `Prices: ${quote.estimate.price_source} (as of ${quote.estimate.price_as_of}).`) : null,
    );

    clearInterval(countdownT);
    if (quote && status === 'current') {
      countdownT = setInterval(() => {
        const el = root.querySelector('#est-state');
        if (Date.parse(quote.expires_at) <= Date.now()) { clearInterval(countdownT); draw(); announce('Estimate expired.'); return; }
        if (el) el.textContent = `Expires in ${fmtLeft(quote.expires_at)}`;
      }, 1000);
    }
  }

  async function getEstimate() {
    const req = buildRequest(d);
    estimateState = { ...estimateState, busy: true, error: null };
    draw();
    try {
      const { quote } = await api('/api/quotes', { method: 'POST', body: { request: req } });
      d.quote = quote; d.quotedJson = JSON.stringify(req); d.idemKey = `ui-${crypto.randomUUID()}`;
      estimateState.quoteStatus = quote.status;
      approved = false;
      saveDraftNow(d);
      estimateState.busy = false;
      draw();
      (root.querySelector('#approve-charge') || root.querySelector('#submit-btn'))?.focus();
      announce(quote.estimate.live
        ? `Live estimate ${usd(quote.estimate.total)} US dollars, charged to the Pruna account.${quote.budget?.over_budget ? ' Over budget.' : ' Tick the approval to submit.'}`
        : `Mock estimate ${quote.estimate.total} ${quote.estimate.currency}. No charge.`);
    } catch (err) {
      estimateState.busy = false;
      estimateState.error = `${err.code ? err.code + ': ' : ''}${err.details ? err.details.map((x) => `${x.field} ${x.message}`).join('; ') : err.message}`;
      draw();
    }
  }

  async function submit() {
    if (estimateState.submitting) return;
    estimateState.submitting = true;
    draw();
    try {
      const r = await api('/api/generations', { method: 'POST', body: { quote_id: d.quote.id, request: buildRequest(d), approved_total: d.quote.estimate.total, idempotency_key: d.idemKey } });
      sessionStorage.removeItem(DRAFT_KEY);
      if (r.generation.live) refreshWorkspace().catch(() => {});
      if (r.deduplicated) sessionStorage.setItem('tramela.dedup', r.generation.id);
      announce(r.deduplicated ? 'This estimate was already submitted.' : 'Submitted. Queued.');
      location.hash = `#/generations/${r.generation.id}`;
    } catch (err) {
      estimateState.submitting = false;
      const msgs = {
        quote_expired: 'This estimate expired. Get a new one.',
        quote_mismatch: 'Inputs no longer match the estimate. Re-estimate.',
        estimate_mismatch: "The approved amount doesn't match the estimate. Re-estimate.",
        budget_exceeded: 'This would exceed the live budget.',
        prediction_limit_reached: 'The approved number of live prediction requests has been used (rejected requests count too).',
        live_not_configured: 'The live provider is not configured.',
        live_engine_not_enabled: 'This engine is not enabled for this run.',
      };
      if (err.code === 'quote_expired') d.quote.expires_at = new Date(0).toISOString();
      if (err.code === 'quote_mismatch' || err.code === 'estimate_mismatch') d.quotedJson = '__stale__';
      estimateState.error = `${msgs[err.code] || err.message} (${err.code || 'error'})`;
      draw();
    }
  }

  function engineSection(errs) {
    const engines = store.workspace.engines;
    const eng = engineById(d.engine);
    const priceLine = (e) => (e.live
      ? `≈ ${e.resolutions.map((r) => `$${r.price_per_second}/s at ${r.resolution}${r.enabled || !e.available ? '' : ' (not enabled)'}`).join(' · ')}`
      : 'No charge · fixture output, not a real swap');
    const pick = (id) => {
      const e = engineById(id);
      if (!e?.available || d.engine === id) return;
      update((x) => { x.engine = id; x.resolution = null; });
    };
    const list = h('ul', { class: 'list engine-list', role: 'radiogroup', 'aria-label': 'Engine' }, engines.map((e) => {
      const sel = d.engine === e.id;
      return h('li', {}, h('div', {
        class: `row${sel ? ' selected' : ''}`, role: 'radio', 'aria-checked': String(sel), 'aria-disabled': e.available ? null : 'true', 'data-id': e.id, 'data-focus-key': `eng-${e.id}`,
        title: e.available ? null : e.unavailable_reason,
        onclick: () => pick(e.id),
        onkeydown: (ev) => { if (ev.key === ' ' || ev.key === 'Enter') { ev.preventDefault(); pick(e.id); } },
      },
      h('input', { type: 'radio', tabindex: '-1', 'aria-hidden': 'true', checked: sel, name: 'engine', disabled: !e.available }),
      h('div', { class: 'grow' }, h('div', { class: 'title' }, e.label), h('div', { class: 'sub' }, priceLine(e)),
        e.available ? (e.live && e.description ? h('div', { class: 'sub faint' }, e.description) : null) : h('div', { class: 'sub warn' }, e.unavailable_reason)),
      e.live ? liveTag() : mockTag()));
    }));
    radioKeys(list, (el) => pick(el.dataset.id));
    rovingTabIndex(list);
    const res = d.resolution || eng.default_resolution;
    return h('section', { class: 'section', 'aria-labelledby': 's4' }, h('h2', { id: 's4' }, h('span', { class: 'step' }, '4'), 'Engine & output'),
      list,
      h('div', { class: 'actions', style: 'margin-top:10px' },
        h('label', {}, h('span', { class: 'muted' }, 'Resolution '), h('select', { 'data-focus-key': 'resolution', onchange: (e) => update((x) => { x.resolution = e.target.value; }) },
          eng.resolutions.map((r) => h('option', { value: r.resolution, selected: r.resolution === res, disabled: !r.enabled }, r.resolution)))),
        h('label', {}, h('span', { class: 'muted' }, 'Aspect '), h('select', { disabled: true }, h('option', {}, 'Match source')))),
      eng.live ? h('label', { class: 'field' }, h('span', {}, 'Instruction (optional)'),
        h('textarea', { rows: '3', maxlength: '600', 'data-focus-key': 'instruction', 'aria-describedby': 'instr-hint', 'aria-invalid': errs.instruction ? 'true' : null,
          oninput: (e) => { d.instruction = e.target.value; saveDraft(d); approved = false; const c = root.querySelector('#instr-count'); if (c) c.textContent = `${d.instruction.length} / 500`; },
          onchange: () => update(() => {}) }, d.instruction),
        h('span', { class: 'counter', id: 'instr-count' }, `${d.instruction.length} / 500`),
        h('span', { class: 'hint', id: 'instr-hint' }, 'Added to the placement instruction Tramela writes from your mapping.'),
        errs.instruction ? h('p', { class: 'err' }, errs.instruction) : null) : null,
      eng.live ? h('details', { class: 'more', open: d.seed !== '' }, h('summary', {}, 'More'),
        h('label', { class: 'field' }, h('span', {}, 'Seed (optional)'),
          h('input', { type: 'number', min: '0', step: '1', inputmode: 'numeric', value: d.seed, 'data-focus-key': 'seed', 'aria-invalid': errs.seed ? 'true' : null,
            onchange: (e) => update((x) => { x.seed = e.target.value.trim(); }) }),
          errs.seed ? h('p', { class: 'err' }, errs.seed) : null)) : null);
  }

  function clearForm() {
    d = freshDraft(); approved = false; estimateState = { busy: false, submitting: false, error: null, quoteStatus: null };
    sessionStorage.removeItem(DRAFT_KEY);
    draw();
    root.querySelector('[role=radio]')?.focus();
  }

  draw();
}
function fmtLeft(isoStr) {
  const s = Math.max(0, Math.floor((Date.parse(isoStr) - Date.now()) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// ======================================================================
// Generation detail
// ======================================================================
async function viewGeneration(view, route) {
  let g;
  try { ({ generation: g } = await api(`/api/generations/${encodeURIComponent(route.id)}`)); } catch (err) {
    if (err.status === 404) {
      setTitle('Generation not found');
      view.replaceChildren(h('p', {}, `No generation `, h('span', { class: 'mono' }, route.id), ' in this workspace. ', h('a', { href: '#/history' }, 'Back to History')));
      setDetails();
      return;
    }
    throw err;
  }
  setTitle(`Object Swap · ${shortId(g.id)}`);
  const dedupNote = sessionStorage.getItem('tramela.dedup') === g.id;
  sessionStorage.removeItem('tramela.dedup');
  let retrying = false, retryError = null;
  let confirming = false, confirmTick = false;
  let lastKey = null;
  let phaseT = null;
  onLeave(() => clearInterval(phaseT));
  const root = h('div');
  view.replaceChildren(root);

  function sectionOutput() {
    if (g.state === 'ready') {
      const video = g.outputs.find((o) => o.kind === 'output_video');
      const manifest = g.outputs.find((o) => o.kind === 'output_manifest');
      return h('section', { class: 'section', 'aria-labelledby': 'o' }, h('h2', { id: 'o' }, 'Output ', g.live ? aiTag() : mockTag()),
        video ? h('video', { class: 'player', controls: true, preload: 'metadata', src: video.content_url, poster: video.poster_url, 'aria-describedby': 'cap' }) : null,
        h('p', { class: `caption${g.live ? ' ai' : ''}`, id: 'cap' }, g.live ? `AI-generated with Pruna ${g.provider.model}.` : 'Mock output: not a character replacement.'),
        h('div', { class: 'downloads' },
          video ? h('a', { href: `${video.content_url}?download=1`, download: '' }, ico('download'), ' Download video') : null,
          manifest ? h('a', { href: `${manifest.content_url}?download=1`, download: '' }, ico('download'), ' Download manifest') : null));
    }
    if (g.state === 'failed') {
      return h('section', { class: 'section', 'aria-labelledby': 'o' }, h('h2', { id: 'o' }, 'Output'),
        h('p', { class: 'err', role: 'alert' }, h('span', { class: 'mono' }, g.error?.code), ' · ', g.error?.message),
        g.live && g.error?.code === 'provider_submit_unknown' ? h('p', { class: 'note', style: 'margin-top:8px' }, "Tramela can't tell whether Pruna started this job. Check the Pruna dashboard before retrying to avoid paying twice.") : null,
        confirming ? retryConfirm() : h('div', { class: 'actions', style: 'margin-top:10px' },
          h('button', { type: 'button', class: 'btn primary', id: 'retry-btn', disabled: retrying || conn.down, onclick: g.live ? openConfirm : retry }, ico('retry'), retrying ? 'Retrying…' : 'Retry')),
        retryError ? h('p', { class: 'err' }, retryError) : null,
        h('p', { class: 'hint', style: 'margin-top:8px' }, g.live ? 'A live retry is a new Pruna job and a new charge. It needs your approval again.' : 'Retry runs a new attempt under the same approved mock estimate.'));
    }
    return h('section', { class: 'section', 'aria-labelledby': 'o' }, h('h2', { id: 'o' }, 'Output'),
      h('p', { class: 'muted' }, g.live ? (g.state === 'queued' ? 'Waiting to start…' : 'Generating with Pruna…') : g.state === 'queued' ? 'Waiting for the mock provider…' : 'Generating (mock)…'));
  }

  function phaseText() {
    const p = g.provider || {};
    const a = g.attempts.at(-1);
    const since = a?.started_at ? Math.max(0, Math.floor((Date.now() - Date.parse(a.started_at)) / 1000)) : 0;
    const clock = `${Math.floor(since / 60)}:${String(since % 60).padStart(2, '0')}`;
    const label = { uploading: 'Uploading inputs to Pruna…', submitting: 'Starting the Pruna job…', polling: `Submitted to Pruna · ${p.status || 'starting'}`, downloading: 'Downloading result…' }[p.phase] || 'Waiting to start…';
    return `${label} ${clock}`;
  }

  function retryConfirm() {
    const live = store.workspace?.live || {};
    const cost = Number(g.estimate.total);
    const left = Number(live.remaining_usd ?? 0) - cost;
    const capped = live.max_predictions && live.predictions_sent >= live.max_predictions;
    const over = left < 0;
    const blocked = over || capped || !live.configured;
    const el = h('div', { class: 'confirm', role: 'group', 'aria-label': 'Confirm live retry',
      onkeydown: (e) => { if (e.key === 'Escape') { e.preventDefault(); closeConfirm(); } } },
    h('p', {}, `Retrying starts a new Pruna job and a new charge of ${usd(g.estimate.total)}.`, blocked ? null : ` Budget left after: ${usd(left.toFixed(2))}.`),
    !live.configured ? h('p', { class: 'err' }, 'The live provider is not configured.')
      : capped ? h('p', { class: 'err' }, `The approved number of live prediction requests (${live.max_predictions}) has been used, rejected requests included.`)
        : over ? h('p', { class: 'err' }, `This would exceed the live budget ($${live.budget_usd}). Raise TRAMELA_LIVE_BUDGET_USD or choose a cheaper engine.`) : null,
    blocked ? null : h('label', { class: 'approve' }, h('input', { type: 'checkbox', id: 'confirm-tick', checked: confirmTick, onchange: (e) => { confirmTick = e.target.checked; lastKey = null; draw(); } }),
      h('span', {}, `I approve a new charge of ${usd(g.estimate.total)} to the Pruna account.`)),
    h('div', { class: 'actions' },
      h('button', { type: 'button', class: 'btn primary', id: 'confirm-retry', disabled: blocked || !confirmTick || retrying || conn.down, onclick: retry }, retrying ? 'Retrying…' : 'Confirm retry'),
      h('button', { type: 'button', class: 'btn', id: 'cancel-retry', onclick: closeConfirm }, 'Cancel')));
    return el;
  }
  async function openConfirm() {
    try { await refreshWorkspace(); } catch { /* show with what we have */ }
    confirming = true; confirmTick = false; lastKey = null; draw();
    (document.getElementById('confirm-tick') || document.getElementById('cancel-retry'))?.focus();
  }
  function closeConfirm() {
    confirming = false; confirmTick = false; lastKey = null; draw();
    document.getElementById('retry-btn')?.focus();
  }

  function draw() {
    const prev = lastKey;
    lastKey = `${g.state}|${g.attempt_count}|${g.events.length}|${g.progress}|${g.provider?.phase}|${g.provider?.status}`;
    if (prev === lastKey) return;
    const focusId = document.activeElement?.id;
    const liveRunning = g.live && (g.state === 'queued' || g.state === 'running');
    const progress = liveRunning
      ? [h('div', { class: 'progress indeterminate', role: 'progressbar', 'aria-label': 'Generating with Pruna' }, h('span')), h('p', { class: 'live-phase', id: 'live-phase' }, phaseText())]
      : g.state === 'queued'
      ? h('div', { class: 'progress indeterminate', role: 'progressbar', 'aria-label': 'Queued' }, h('span'))
      : g.state === 'running'
        ? h('div', { class: 'progress', role: 'progressbar', 'aria-label': 'Progress', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(g.progress) }, h('span', { style: `width:${g.progress}%` }))
        : null;
    const inputs = g.inputs;
    fill(root,
      dedupNote ? h('p', { class: 'note' }, 'This estimate was already submitted. Showing the existing generation.') : null,
      h('div', { class: 'gen-head' }, h('span', { id: 'state-badge', tabindex: '-1' }, g.live && g.state === 'running' ? h('span', { class: 'badge running', 'data-state': 'running' }, 'Running') : badge(g)), originTag(g), engineTag(g), h('span', { class: 'id' }, g.id)),
      progress,
      h('p', { class: 'muted', style: 'margin:8px 0 18px' }, g.summary),
      sectionOutput(),
      h('section', { class: 'section', 'aria-labelledby': 'rq' }, h('h2', { id: 'rq' }, 'Request'),
        h('ul', { class: 'list' }, inputs.map((i) => h('li', {}, h('div', { class: 'row', style: 'cursor:default' },
          i.poster_url ? h('img', { class: 'thumb', src: i.poster_url, alt: '' }) : i.role === 'source' ? h('span', { class: 'thumb placeholder', icon: 'video' }) : h('img', { class: 'thumb sq', src: i.content_url, alt: '' }),
          h('div', { class: 'grow' }, h('div', { class: 'title' }, i.label), h('div', { class: 'sub' }, i.role === 'source' ? 'Source footage' : `Reference for ${i.figure_label || i.figure}`)))))),
        h('p', { class: 'hint', style: 'margin-top:8px' }, `Keep: ${Object.entries(g.request.preserve).filter(([, v]) => v).map(([k]) => k.replace('_', ' ')).join(', ') || 'nothing'} · Output ${g.request.output.resolution}, aspect ${g.request.output.aspect_ratio}`),
        g.request.instruction ? h('p', { class: 'hint' }, `Instruction: ${g.request.instruction}`) : null,
        g.request.seed !== undefined ? h('p', { class: 'hint' }, `Seed: ${g.request.seed}`) : null),
      h('section', { class: 'section', 'aria-labelledby': 'at' }, h('h2', { id: 'at' }, 'Attempts'),
        h('table', { class: 'hist attempts' }, h('thead', {}, h('tr', {}, h('th', {}, '#'), h('th', {}, 'State'), g.live ? h('th', {}, 'Prediction') : null, h('th', {}, 'Started'), h('th', {}, 'Finished'), h('th', {}, 'Error'))),
          h('tbody', {}, g.attempts.map((a) => h('tr', {}, h('td', {}, a.number), h('td', {}, a.state), g.live ? h('td', { class: 'mono' }, a.prediction_id || '—') : null, h('td', {}, a.started_at ? time(a.started_at) : '—'), h('td', {}, a.finished_at ? time(a.finished_at) : '—'), h('td', { class: 'mono' }, a.error?.code || '')))))),
      h('section', { class: 'section', 'aria-labelledby': 'ac' }, h('h2', { id: 'ac' }, 'Activity'),
        h('ol', { class: 'timeline' }, g.events.map((e) => h('li', {}, h('span', { class: 'faint' }, time(e.at)), h('span', {}, e.type, e.to ? h('span', { class: 'muted' }, ` → ${e.to}`) : null), h('span', { class: 'tag' }, e.surface === 'mcp' ? `MCP${e.client ? ' · ' + e.client : ''}` : e.surface.toUpperCase()))))),
    );
    if (focusId) document.getElementById(focusId)?.focus();
    clearInterval(phaseT);
    if (liveRunning) phaseT = setInterval(() => { const el = document.getElementById('live-phase'); if (el) el.textContent = phaseText(); }, 1000);
    const out = g.outputs.find((o) => o.kind === 'output_video');
    const lastAttempt = g.attempts.at(-1);
    const ev = (type) => g.events.filter((e) => e.type === type).at(-1)?.at;
    setDetails(
      h('h3', {}, 'Generation'),
      kv([['ID', h('span', { class: 'mono' }, g.id)], ['State', g.state], ['Origin', g.origin === 'mcp' ? 'MCP' : 'UI'], ['Client', g.origin_client || '—'], ['Created', g.created_at], ['Updated', g.updated_at], ['Completed', g.completed_at || '—'], ['Attempts', String(g.attempt_count)]]),
      h('h3', {}, 'Approval ', g.live ? liveTag() : mockTag()),
      kv([['Quote', h('span', { class: 'mono' }, g.quote_id)], ['Approved', g.live ? `${usd(g.estimate.total)} USD per attempt` : `${g.estimate.total} ${g.estimate.currency}`], ['Provider', `${g.estimate.provider} / ${g.estimate.provider_model}`], ['Request hash', h('span', { class: 'mono' }, g.request_hash.slice(0, 16) + '…')]]),
      g.live ? h('h3', {}, 'Provider') : null,
      g.live ? kv([['Engine', g.engine], ['Model', g.provider.model], ['Resolution', g.provider.resolution], ['Prediction', h('span', { class: 'mono', 'data-testid': 'prediction-id' }, g.provider.prediction_id || '—')],
        ['Phase', g.provider.phase || '—'], ['Status', g.provider.status || '—'], ['Estimated cost', usd(g.provider.estimated_cost_usd)],
        ['Submitted', g.provider.submitted_at || '—'], ['Finished', lastAttempt?.finished_at || '—'], ['Downloaded', ev('attempt.succeeded') || '—'],
        g.provider.moderation?.categories?.length ? ['Moderation', g.provider.moderation.categories.join(', ')] : null]) : null,
      out ? h('h3', {}, 'Output') : null,
      out ? kv([['Asset', h('span', { class: 'mono' }, out.asset_id)], ['SHA-256', h('span', { class: 'mono', 'data-testid': 'output-sha' }, out.sha256)], ['Size', kb(out.byte_size)], ['URI', h('span', { class: 'mono' }, out.uri)]]) : null,
    );
  }

  async function retry() {
    retrying = true; retryError = null; lastKey = null; draw();
    try {
      const r = await api(`/api/generations/${g.id}/retry`, { method: 'POST', body: g.live ? { approved_total: g.estimate.total } : {} });
      g = r.generation; retrying = false; confirming = false; confirmTick = false; lastKey = null; draw();
      if (g.live) refreshWorkspace().catch(() => {});
      document.getElementById('state-badge')?.focus();
      announce(r.deduplicated ? `Already ${g.state}.` : `Retrying. Attempt ${g.attempt_count} queued.`);
      startPolling();
    } catch (err) { retrying = false; confirmTick = false; retryError = `${err.code || 'error'}: ${err.message}`; lastKey = null; draw(); }
  }

  let stop = null;
  function startPolling() {
    if (stop) return;
    stop = poll(async () => {
      const before = g.state;
      ({ generation: g } = await api(`/api/generations/${g.id}`));
      if (before !== g.state) announce(`Generation ${shortId(g.id)} is ${STATE_LABEL[g.state].toLowerCase()}.`);
      draw();
      if (g.state === 'ready' || g.state === 'failed') { stop(); stop = null; if (g.live) refreshWorkspace().catch(() => {}); }
    }, 1000);
  }
  draw();
  if (g.state === 'queued' || g.state === 'running') startPolling();
}

// ======================================================================
// History
// ======================================================================
async function viewHistory(view, route) {
  setTitle('History');
  const origin = ['ui', 'mcp'].includes(route.query.get('origin')) ? route.query.get('origin') : '';
  const known = new Set();
  let first = true;
  const filters = h('div', { class: 'seg filters', role: 'radiogroup', 'aria-label': 'Filter by origin' },
    [['', 'All'], ['ui', 'UI'], ['mcp', 'MCP']].map(([v, label]) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(origin === v), 'data-v': v, onclick: () => { location.hash = v ? `#/history?origin=${v}` : '#/history'; } }, label)));
  radioKeys(filters, (el) => { location.hash = el.dataset.v ? `#/history?origin=${el.dataset.v}` : '#/history'; });
  rovingTabIndex(filters);
  const body = h('div');
  view.replaceChildren(filters, body);
  setDetails(h('p', { class: 'empty' }, 'Select a generation to see its details.'));
  let rows = [];

  async function load() {
    ({ generations: rows } = await api(`/api/generations?limit=100${origin ? `&origin=${origin}` : ''}`));
    const fresh = rows.filter((g) => !known.has(g.id));
    if (!first) for (const g of fresh) announce(`New generation from ${g.origin === 'mcp' ? 'MCP' : 'UI'}.`);
    draw(first ? new Set() : new Set(fresh.map((g) => g.id)));
    rows.forEach((g) => known.add(g.id));
    first = false;
  }
  function draw(flash) {
    if (!rows.length) {
      body.replaceChildren(h('p', { class: 'muted' }, origin === 'mcp' ? 'No generations from MCP yet.' : origin === 'ui' ? 'No generations from the UI yet.' : 'No generations yet. Start one in ', origin ? null : h('a', { href: '#/swap' }, 'Object Swap'), origin ? null : ', or from an MCP client.'));
      return;
    }
    const focusedId = document.activeElement?.dataset?.gen;
    const table = h('table', { class: 'hist' },
      h('thead', {}, h('tr', {}, ['State', 'Generation', 'Source', 'Request', 'Engine', 'Cost', 'Origin', 'Created'].map((c) => h('th', { scope: 'col' }, c)))),
      h('tbody', {}, rows.map((g) => h('tr', { class: `click${flash.has(g.id) ? ' flash' : ''}`, 'data-gen-row': g.id, onclick: (e) => { if (e.target.tagName !== 'A') location.hash = `#/generations/${g.id}`; } },
        h('td', {}, badge(g)),
        h('td', {}, h('a', { href: `#/generations/${g.id}`, class: 'mono', 'data-gen': g.id, onfocus: () => showDetails(g) }, shortId(g.id))),
        h('td', {}, g.source?.label ?? '—'),
        h('td', { class: 'muted' }, g.summary),
        h('td', { class: 'muted' }, g.live ? (engineById(g.engine)?.model ?? g.engine) : 'Mock'),
        h('td', { class: 'muted' }, g.live && g.estimated_cost ? usd(g.estimated_cost) : '—'),
        h('td', {}, originTag(g)),
        h('td', { class: 'muted' }, time(g.created_at))))));
    body.replaceChildren(table);
    if (focusedId) body.querySelector(`[data-gen="${CSS.escape(focusedId)}"]`)?.focus();
  }
  function showDetails(g) {
    setDetails(h('h3', {}, 'Generation'), kv([['ID', h('span', { class: 'mono' }, g.id)], ['State', g.state], ['Engine', g.engine], g.live ? ['Estimated cost', `${usd(g.estimated_cost)} per attempt`] : null, ['Origin', g.origin === 'mcp' ? 'MCP' : 'UI'], ['Client', g.origin_client || '—'], ['Created', g.created_at], ['Attempts', String(g.attempt_count)]]));
  }
  await load();
  poll(load, () => (rows.some((g) => g.state === 'queued' || g.state === 'running') ? 3000 : 10000));
}

// ======================================================================
// Library
// ======================================================================
const UPLOAD = {
  source_video: { title: 'Add source clip', accept: 'video/mp4,video/quicktime', types: ['video/mp4', 'video/quicktime'], max: 100 * 1024 * 1024,
    rights: 'I have the rights to use this footage, including the likeness of everyone in it, for testing with Pruna.' },
  reference_image: { title: 'Add reference image', accept: 'image/png,image/jpeg,image/webp', types: ['image/png', 'image/jpeg', 'image/webp'], max: 20 * 1024 * 1024,
    rights: 'I have the rights to use this image and the likeness in it for testing with Pruna.' },
};

async function viewLibrary(view, route, highlight = null) {
  setTitle('Library', !highlight);
  const groups = [['source_video', 'Source footage'], ['reference_image', 'References']];
  const select = (a, row) => {
    view.querySelectorAll('.row.selected').forEach((r) => r.classList.remove('selected'));
    row?.classList.add('selected');
    const at = a.attestation;
    setDetails(h('h3', {}, 'Asset'), kv([['Label', a.label], ['ID', h('span', { class: 'mono' }, a.id)], ['Kind', a.kind], ['Type', a.media_type], ['Size', kb(a.byte_size)], ['SHA-256', h('span', { class: 'mono' }, a.sha256)],
      ['Rights', a.origin === 'upload' ? 'Uploaded · rights attested' : 'Synthetic fixture · CC0'],
      a.metadata.duration_s ? ['Duration', `${a.metadata.duration_s} s`] : null,
      a.metadata.width ? ['Dimensions', `${a.metadata.width}×${a.metadata.height}`] : null,
      a.metadata.figures ? ['Figures', a.metadata.figures.map((f) => `${f.label} (${f.key}, ${f.position})`).join(', ')] : null]),
    at ? h('h3', {}, 'Rights attestation') : null,
    at ? kv([['Statement', at.text], ['Surface', at.surface === 'mcp' ? 'MCP' : at.surface.toUpperCase()], ['Client', at.client || '—'], ['At', at.at]]) : null);
  };

  const panelHost = h('div');
  const openers = {};
  const actions = h('div', { class: 'lib-actions' }, Object.entries(UPLOAD).map(([kind, u]) => {
    const b = h('button', { type: 'button', class: 'btn', 'data-upload': kind, onclick: () => openPanel(kind) }, ico('upload'), ` ${u.title}`);
    openers[kind] = b;
    return b;
  }));

  function openPanel(kind) {
    const u = UPLOAD[kind];
    let file = null, people = 2, xhr = null, uploading = false;
    const figs = [{ label: '', position: 'left' }, { label: '', position: 'right' }];
    const err = h('p', { class: 'err', role: 'alert', hidden: true });
    const fileErr = h('p', { class: 'err', hidden: true });
    const fileInput = h('input', { type: 'file', accept: u.accept, id: 'upload-file', 'aria-describedby': 'upload-file-err' });
    fileErr.id = 'upload-file-err';
    const label = h('input', { type: 'text', id: 'upload-label', maxlength: '120' });
    const rights = h('input', { type: 'checkbox', id: 'upload-rights' });
    const uploadBtn = h('button', { type: 'button', class: 'btn primary', id: 'upload-btn', disabled: true }, 'Upload');
    const cancelBtn = h('button', { type: 'button', class: 'btn', id: 'upload-cancel' }, 'Cancel');
    const figHost = h('div');
    const defaultLabel = (i) => (people === 1 ? 'Main person' : i === 0 ? 'Person on the left' : 'Person on the right');
    function drawFigs() {
      if (kind !== 'source_video') return;
      const seg = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'People in the clip' }, [1, 2].map((n) => h('button', {
        type: 'button', role: 'radio', 'aria-checked': String(people === n), 'data-n': String(n),
        onclick: () => { people = n; figs[0].position = n === 1 ? 'center' : 'left'; drawFigs(); figHost.querySelector('[aria-checked=true]')?.focus(); },
      }, n === 1 ? '1 person' : '2 people')));
      radioKeys(seg, (el) => { people = Number(el.dataset.n); figs[0].position = people === 1 ? 'center' : 'left'; drawFigs(); figHost.querySelector('[aria-checked=true]')?.focus(); });
      rovingTabIndex(seg);
      fill(figHost, h('div', { class: 'field' }, h('span', {}, 'Figures'), seg),
        figs.slice(0, people).map((f, i) => h('div', { class: 'fig-edit' },
          h('label', {}, h('span', { class: 'sr' }, `Figure ${i + 1} label`), h('input', { type: 'text', maxlength: '60', placeholder: defaultLabel(i), value: f.label, oninput: (e) => { f.label = e.target.value; } })),
          h('label', {}, h('span', { class: 'sr' }, `Figure ${i + 1} position`), h('select', { onchange: (e) => { f.position = e.target.value; } },
            ['left', 'center', 'right'].map((p) => h('option', { value: p, selected: f.position === p }, p)))))));
    }
    const sync = () => { uploadBtn.disabled = uploading || !file || !fileErr.hidden || !rights.checked || conn.down; };
    fileInput.addEventListener('change', () => {
      file = fileInput.files[0] || null;
      fileErr.hidden = true;
      if (file) {
        if (!u.types.includes(file.type)) { fileErr.textContent = `Choose ${kind === 'source_video' ? 'an MP4 or MOV video' : 'a PNG, JPEG or WebP image'}.`; fileErr.hidden = false; }
        else if (file.size > u.max) { fileErr.textContent = `File is ${(file.size / 1048576).toFixed(1)} MB; the limit is ${u.max / 1048576} MB.`; fileErr.hidden = false; }
        if (!label.value) label.value = file.name.replace(/\.[A-Za-z0-9]{1,5}$/, '');
      }
      sync();
    });
    rights.addEventListener('change', sync);
    const close = () => { if (xhr) { xhr.abort(); return; } panelHost.replaceChildren(); openers[kind].focus(); };
    cancelBtn.addEventListener('click', close);
    uploadBtn.addEventListener('click', () => {
      uploading = true; err.hidden = true; sync();
      panel.querySelectorAll('input, select, .seg button').forEach((el) => { el.disabled = true; });
      xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/assets');
      const headers = { 'X-Tramela-Client': 'ui', 'Content-Type': 'application/octet-stream', 'X-Asset-Kind': kind, 'X-Asset-Filename': encodeURIComponent(file.name),
        'X-Asset-Label': encodeURIComponent(label.value.trim()), 'X-Rights-Attestation': rights.checked ? 'yes' : 'no' };
      if (kind === 'source_video') headers['X-Figures'] = encodeURIComponent(JSON.stringify(figs.slice(0, people).map((f, i) => ({ label: f.label.trim() || defaultLabel(i), position: f.position }))));
      for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
      xhr.upload.onprogress = (e) => { if (e.lengthComputable) uploadBtn.textContent = `Uploading… ${Math.round((e.loaded / e.total) * 100)}%`; };
      const reset = () => { xhr = null; uploading = false; uploadBtn.textContent = 'Upload'; panel.querySelectorAll('input, select, .seg button').forEach((el) => { el.disabled = false; }); sync(); };
      xhr.onabort = () => { reset(); announce('Upload cancelled.'); };
      xhr.onerror = () => { reset(); err.textContent = "Can't reach Tramela. Upload not saved."; err.hidden = false; };
      xhr.onload = async () => {
        let body = {};
        try { body = JSON.parse(xhr.responseText); } catch { /* keep empty */ }
        if (xhr.status !== 201) {
          reset();
          const e = body.error || {};
          err.textContent = `${e.code || 'error'}: ${e.details ? e.details.map((d) => `${d.field} ${d.message}`).join('; ') : e.message || `HTTP ${xhr.status}`}`;
          err.hidden = false;
          return;
        }
        xhr = null;
        const a = body.asset;
        await loadBasics(true);
        announce(`Uploaded ${a.label}${a.metadata.duration_s ? `, ${a.metadata.duration_s} s` : ''}.`);
        await viewLibrary(view, route, a.id);
      };
      xhr.send(file);
    });
    const panel = h('section', { class: 'panel', 'aria-labelledby': 'upload-title', onkeydown: (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } } },
      h('h2', { id: 'upload-title' }, u.title),
      h('label', { class: 'field' }, h('span', {}, 'File'), fileInput), fileErr,
      h('label', { class: 'field' }, h('span', {}, 'Label'), label),
      figHost,
      h('label', { class: 'approve' }, rights, h('span', {}, u.rights)),
      h('div', { class: 'actions' }, uploadBtn, cancelBtn),
      err);
    drawFigs();
    panelHost.replaceChildren(panel);
    fileInput.focus();
  }

  view.replaceChildren(
    h('p', { class: 'hint' }, 'Synthetic fixtures are CC0. Uploads stay in this local workspace and are sent to Pruna only when you run a live engine.'),
    actions, panelHost,
    ...groups.map(([kind, title]) => {
      const items = store.assets.filter((a) => a.kind === kind);
      const sorted = highlight ? [...items.filter((a) => a.id === highlight), ...items.filter((a) => a.id !== highlight)] : items;
      return h('section', { class: 'section' }, h('h2', {}, title),
        sorted.length ? h('ul', { class: 'list' }, sorted.map((a) => {
          const row = h('div', { class: `row${a.id === highlight ? ' flash' : ''}`, tabindex: '0', role: 'button', 'data-asset': a.id, 'aria-label': `${a.label}, ${kind === 'source_video' ? 'source footage' : 'reference'}` },
            thumbFor(a, kind !== 'source_video'),
            h('div', { class: 'grow' }, h('div', { class: 'title' }, a.label), h('div', { class: 'sub mono' }, `${a.metadata.duration_s ? `${a.metadata.duration_s} s · ` : ''}${kb(a.byte_size)} · ${a.sha256.slice(0, 12)}…`)),
            ...rightsTag(a),
            kind === 'source_video' ? h('button', { type: 'button', class: 'btn', onclick: (e) => { e.stopPropagation(); const d = { ...freshDraft(), source: a.id }; saveDraftNow(d); location.hash = '#/swap'; } }, 'Use in Object Swap') : null);
          row.addEventListener('click', () => select(a, row));
          row.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === row) { e.preventDefault(); select(a, row); } });
          return h('li', {}, row);
        })) : h('p', { class: 'muted' }, kind === 'source_video' ? 'No source footage yet.' : 'No references yet.'));
    }),
  );
  setDetails(h('p', { class: 'empty' }, 'Select an asset to see its details.'));
  if (highlight) {
    const row = view.querySelector(`[data-asset="${CSS.escape(highlight)}"]`);
    select(assetById(highlight), row);
    row?.focus();
  }
}

// ---------- boot ----------
function boot() {
  document.querySelectorAll('[data-icon]').forEach((el) => { el.innerHTML = svg(el.dataset.icon); });
  applyTheme(localStorage.getItem('tramela.theme') || 'system');
  const themeSeg = document.querySelector('.theme');
  themeSeg.addEventListener('click', (e) => { const b = e.target.closest('[data-theme-opt]'); if (b) { applyTheme(b.dataset.themeOpt); rovingTabIndex(themeSeg); } });
  radioKeys(themeSeg, (el) => { applyTheme(el.dataset.themeOpt); rovingTabIndex(themeSeg); });
  rovingTabIndex(themeSeg);
  if (localStorage.getItem('tramela.details.collapsed') === '1' && !narrow()) { document.body.classList.add('details-collapsed'); $('#details-toggle').setAttribute('aria-expanded', 'false'); }
  if (narrow()) $('#details-toggle').setAttribute('aria-expanded', 'false');
  $('#details-toggle').addEventListener('click', () => toggleDetails());
  $('#details-close').addEventListener('click', () => toggleDetails(false));
  $('#live-status').addEventListener('click', () => showLiveDetails());
  document.addEventListener('keydown', (e) => {
    const typing = /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName);
    if (e.key === '\\' && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); toggleDetails(); }
    if (e.key === 'Escape' && narrow() && document.body.classList.contains('details-open')) toggleDetails(false);
  });
  window.addEventListener('hashchange', render);
  if (!location.hash) history.replaceState(null, '', '#/swap');
  render();
}
boot();
