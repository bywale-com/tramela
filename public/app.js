// Tramela v0.1 manual UI. Vanilla JS, no build step.
// Mechanics follow docs/v0.1/INTERACTION-DESIGN.md.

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
    const opts = [...container.querySelectorAll('[role=radio]')];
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
async function loadBasics() {
  if (store.assets.length) return;
  const [w, a] = await Promise.all([api('/api/workspace'), api('/api/assets')]);
  store.workspace = w.workspace; store.assets = a.assets;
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
function freshDraft() { return { source: null, mappings: {}, preserve: { background: true, lighting: true, camera_motion: true, audio: true }, quote: null, quotedJson: null, idemKey: null }; }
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
    output: { resolution: '720p', aspect_ratio: 'source' },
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
  return errs;
}

async function viewSwap(view) {
  setTitle('Object Swap');
  let d = loadDraft();
  const notices = [];
  if (d.source && !assetById(d.source)) { d = freshDraft(); saveDraftNow(d); notices.push('Saved draft referred to a missing asset and was cleared.'); }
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
    if (change) { change(d); saveDraft(d); estimateState.error = null; }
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
        h('img', { class: 'thumb', src: a.poster_url, alt: '' }),
        h('div', { class: 'grow' }, h('div', { class: 'title' }, a.label), h('div', { class: 'sub' }, `${a.metadata.duration_s}s · ${a.metadata.figures.length} figure${a.metadata.figures.length > 1 ? 's' : ''}${a.metadata.mock_behavior ? ' · scripted mock failure on attempt 1' : ''}`)),
        h('span', { class: 'tag' }, 'Synthetic fixture')));
      }) : h('li', { class: 'hint' }, 'No source fixtures found. Run npm run seed.'));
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
          refs.map((r) => h('option', { value: r.id, selected: m.ref === r.id }, `${r.label} (synthetic)`)))) : h('span', { class: 'muted' }, 'Kept as in source');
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
        h('section', { class: 'section', 'aria-labelledby': 's4' }, h('h2', { id: 's4' }, h('span', { class: 'step' }, '4'), 'Output'),
          h('div', { class: 'actions' },
            h('label', {}, h('span', { class: 'muted' }, 'Resolution '), h('select', { disabled: true }, h('option', {}, '720p'))),
            h('label', {}, h('span', { class: 'muted' }, 'Aspect '), h('select', { disabled: true }, h('option', {}, 'Match source')))),
          h('p', { class: 'hint', style: 'margin-top:8px' }, 'More options arrive with real providers.')),
      );
    }

    // Footer: estimate + actions
    const valid = src && !Object.keys(errs).length;
    const footer = h('div', { class: 'footer-bar' });
    if (quote && status !== 'none') {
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
    const submitBtn = h('button', { type: 'button', class: 'btn primary', id: 'submit-btn', 'data-focus-key': 'submit', disabled: status !== 'current' || estimateState.submitting || conn.down, onclick: submit },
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
      saveDraftNow(d);
      estimateState.busy = false;
      draw();
      root.querySelector('#submit-btn')?.focus();
      announce(`Mock estimate ${quote.estimate.total} ${quote.estimate.currency}. No charge.`);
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
      if (r.deduplicated) sessionStorage.setItem('tramela.dedup', r.generation.id);
      announce(r.deduplicated ? 'This estimate was already submitted.' : 'Submitted. Queued.');
      location.hash = `#/generations/${r.generation.id}`;
    } catch (err) {
      estimateState.submitting = false;
      const msgs = {
        quote_expired: 'This estimate expired. Get a new one.',
        quote_mismatch: 'Inputs no longer match the estimate. Re-estimate.',
        estimate_mismatch: "The approved amount doesn't match the estimate. Re-estimate.",
      };
      if (err.code === 'quote_expired') d.quote.expires_at = new Date(0).toISOString();
      if (err.code === 'quote_mismatch' || err.code === 'estimate_mismatch') d.quotedJson = '__stale__';
      estimateState.error = `${msgs[err.code] || err.message} (${err.code || 'error'})`;
      draw();
    }
  }

  function clearForm() {
    d = freshDraft(); estimateState = { busy: false, submitting: false, error: null, quoteStatus: null };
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
  let lastKey = null;
  const root = h('div');
  view.replaceChildren(root);

  function sectionOutput() {
    if (g.state === 'ready') {
      const video = g.outputs.find((o) => o.kind === 'output_video');
      const manifest = g.outputs.find((o) => o.kind === 'output_manifest');
      return h('section', { class: 'section', 'aria-labelledby': 'o' }, h('h2', { id: 'o' }, 'Output ', mockTag()),
        video ? h('video', { class: 'player', controls: true, preload: 'metadata', src: video.content_url, poster: video.poster_url, 'aria-describedby': 'cap' }) : null,
        h('p', { class: 'caption', id: 'cap' }, 'Mock output: not a character replacement.'),
        h('div', { class: 'downloads' },
          video ? h('a', { href: `${video.content_url}?download=1`, download: '' }, ico('download'), ' Download video') : null,
          manifest ? h('a', { href: `${manifest.content_url}?download=1`, download: '' }, ico('download'), ' Download manifest') : null));
    }
    if (g.state === 'failed') {
      return h('section', { class: 'section', 'aria-labelledby': 'o' }, h('h2', { id: 'o' }, 'Output'),
        h('p', { class: 'err', role: 'alert' }, h('span', { class: 'mono' }, g.error?.code), ' · ', g.error?.message),
        h('div', { class: 'actions', style: 'margin-top:10px' },
          h('button', { type: 'button', class: 'btn primary', id: 'retry-btn', disabled: retrying || conn.down, onclick: retry }, ico('retry'), retrying ? 'Retrying…' : 'Retry')),
        retryError ? h('p', { class: 'err' }, retryError) : null,
        h('p', { class: 'hint', style: 'margin-top:8px' }, 'Retry runs a new attempt under the same approved mock estimate.'));
    }
    return h('section', { class: 'section', 'aria-labelledby': 'o' }, h('h2', { id: 'o' }, 'Output'),
      h('p', { class: 'muted' }, g.state === 'queued' ? 'Waiting for the mock provider…' : 'Generating (mock)…'));
  }

  function draw() {
    const prev = lastKey;
    lastKey = `${g.state}|${g.attempt_count}|${g.events.length}|${g.progress}`;
    if (prev === lastKey) return;
    const focusId = document.activeElement?.id;
    const progress = g.state === 'queued'
      ? h('div', { class: 'progress indeterminate', role: 'progressbar', 'aria-label': 'Queued' }, h('span'))
      : g.state === 'running'
        ? h('div', { class: 'progress', role: 'progressbar', 'aria-label': 'Progress', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(g.progress) }, h('span', { style: `width:${g.progress}%` }))
        : null;
    const inputs = g.inputs;
    fill(root,
      dedupNote ? h('p', { class: 'note' }, 'This estimate was already submitted. Showing the existing generation.') : null,
      h('div', { class: 'gen-head' }, h('span', { id: 'state-badge', tabindex: '-1' }, badge(g)), originTag(g), h('span', { class: 'id' }, g.id)),
      progress,
      h('p', { class: 'muted', style: 'margin:8px 0 18px' }, g.summary),
      sectionOutput(),
      h('section', { class: 'section', 'aria-labelledby': 'rq' }, h('h2', { id: 'rq' }, 'Request'),
        h('ul', { class: 'list' }, inputs.map((i) => h('li', {}, h('div', { class: 'row', style: 'cursor:default' },
          i.poster_url ? h('img', { class: 'thumb', src: i.poster_url, alt: '' }) : h('img', { class: 'thumb sq', src: i.content_url, alt: '' }),
          h('div', { class: 'grow' }, h('div', { class: 'title' }, i.label), h('div', { class: 'sub' }, i.role === 'source' ? 'Source footage' : `Reference for ${i.figure_label || i.figure}`)))))),
        h('p', { class: 'hint', style: 'margin-top:8px' }, `Keep: ${Object.entries(g.request.preserve).filter(([, v]) => v).map(([k]) => k.replace('_', ' ')).join(', ') || 'nothing'} · Output ${g.request.output.resolution}, aspect ${g.request.output.aspect_ratio}`)),
      h('section', { class: 'section', 'aria-labelledby': 'at' }, h('h2', { id: 'at' }, 'Attempts'),
        h('table', { class: 'hist attempts' }, h('thead', {}, h('tr', {}, h('th', {}, '#'), h('th', {}, 'State'), h('th', {}, 'Started'), h('th', {}, 'Finished'), h('th', {}, 'Error'))),
          h('tbody', {}, g.attempts.map((a) => h('tr', {}, h('td', {}, a.number), h('td', {}, a.state), h('td', {}, a.started_at ? time(a.started_at) : '—'), h('td', {}, a.finished_at ? time(a.finished_at) : '—'), h('td', { class: 'mono' }, a.error?.code || '')))))),
      h('section', { class: 'section', 'aria-labelledby': 'ac' }, h('h2', { id: 'ac' }, 'Activity'),
        h('ol', { class: 'timeline' }, g.events.map((e) => h('li', {}, h('span', { class: 'faint' }, time(e.at)), h('span', {}, e.type, e.to ? h('span', { class: 'muted' }, ` → ${e.to}`) : null), h('span', { class: 'tag' }, e.surface === 'mcp' ? `MCP${e.client ? ' · ' + e.client : ''}` : e.surface.toUpperCase()))))),
    );
    if (focusId) document.getElementById(focusId)?.focus();
    const out = g.outputs.find((o) => o.kind === 'output_video');
    setDetails(
      h('h3', {}, 'Generation'),
      kv([['ID', h('span', { class: 'mono' }, g.id)], ['State', g.state], ['Origin', g.origin === 'mcp' ? 'MCP' : 'UI'], ['Client', g.origin_client || '—'], ['Created', g.created_at], ['Updated', g.updated_at], ['Completed', g.completed_at || '—'], ['Attempts', String(g.attempt_count)]]),
      h('h3', {}, 'Approval ', mockTag()),
      kv([['Quote', h('span', { class: 'mono' }, g.quote_id)], ['Approved', `${g.estimate.total} ${g.estimate.currency}`], ['Provider', `${g.estimate.provider} / ${g.estimate.provider_model}`], ['Request hash', h('span', { class: 'mono' }, g.request_hash.slice(0, 16) + '…')]]),
      out ? h('h3', {}, 'Output') : null,
      out ? kv([['Asset', h('span', { class: 'mono' }, out.asset_id)], ['SHA-256', h('span', { class: 'mono', 'data-testid': 'output-sha' }, out.sha256)], ['Size', kb(out.byte_size)], ['URI', h('span', { class: 'mono' }, out.uri)]]) : null,
    );
  }

  async function retry() {
    retrying = true; retryError = null; lastKey = null; draw();
    try {
      const r = await api(`/api/generations/${g.id}/retry`, { method: 'POST', body: {} });
      g = r.generation; retrying = false; lastKey = null; draw();
      document.getElementById('state-badge')?.focus();
      announce(r.deduplicated ? `Already ${g.state}.` : `Retrying. Attempt ${g.attempt_count} queued.`);
      startPolling();
    } catch (err) { retrying = false; retryError = `${err.code || 'error'}: ${err.message}`; lastKey = null; draw(); }
  }

  let stop = null;
  function startPolling() {
    if (stop) return;
    stop = poll(async () => {
      const before = g.state;
      ({ generation: g } = await api(`/api/generations/${g.id}`));
      if (before !== g.state) announce(`Generation ${shortId(g.id)} is ${STATE_LABEL[g.state].toLowerCase()}.`);
      draw();
      if (g.state === 'ready' || g.state === 'failed') { stop(); stop = null; }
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
      h('thead', {}, h('tr', {}, ['State', 'Generation', 'Source', 'Request', 'Origin', 'Created'].map((c) => h('th', { scope: 'col' }, c)))),
      h('tbody', {}, rows.map((g) => h('tr', { class: `click${flash.has(g.id) ? ' flash' : ''}`, 'data-gen-row': g.id, onclick: (e) => { if (e.target.tagName !== 'A') location.hash = `#/generations/${g.id}`; } },
        h('td', {}, badge(g)),
        h('td', {}, h('a', { href: `#/generations/${g.id}`, class: 'mono', 'data-gen': g.id, onfocus: () => showDetails(g) }, shortId(g.id))),
        h('td', {}, g.source?.label ?? '—'),
        h('td', { class: 'muted' }, g.summary),
        h('td', {}, originTag(g)),
        h('td', { class: 'muted' }, time(g.created_at))))));
    body.replaceChildren(table);
    if (focusedId) body.querySelector(`[data-gen="${CSS.escape(focusedId)}"]`)?.focus();
  }
  function showDetails(g) {
    setDetails(h('h3', {}, 'Generation'), kv([['ID', h('span', { class: 'mono' }, g.id)], ['State', g.state], ['Origin', g.origin === 'mcp' ? 'MCP' : 'UI'], ['Client', g.origin_client || '—'], ['Created', g.created_at], ['Attempts', String(g.attempt_count)]]));
  }
  await load();
  poll(load, () => (rows.some((g) => g.state === 'queued' || g.state === 'running') ? 3000 : 10000));
}

// ======================================================================
// Library
// ======================================================================
async function viewLibrary(view) {
  setTitle('Library');
  const groups = [['source_video', 'Source footage'], ['reference_image', 'References']];
  const select = (a, row) => {
    view.querySelectorAll('.row.selected').forEach((r) => r.classList.remove('selected'));
    row.classList.add('selected');
    setDetails(h('h3', {}, 'Asset'), kv([['Label', a.label], ['ID', h('span', { class: 'mono' }, a.id)], ['Kind', a.kind], ['Type', a.media_type], ['Size', kb(a.byte_size)], ['SHA-256', h('span', { class: 'mono' }, a.sha256)], ['Rights', 'Synthetic fixture · CC0'], a.metadata.figures ? ['Figures', a.metadata.figures.map((f) => `${f.label} (${f.key})`).join(', ')] : null]));
  };
  view.replaceChildren(
    h('p', { class: 'hint' }, 'v0.1 uses synthetic, rights-cleared fixtures only. Uploads are not available.'),
    ...groups.map(([kind, title]) => {
      const items = store.assets.filter((a) => a.kind === kind);
      return h('section', { class: 'section' }, h('h2', {}, title),
        items.length ? h('ul', { class: 'list' }, items.map((a) => {
          const row = h('div', { class: 'row', tabindex: '0', role: 'button', 'aria-label': `${a.label}, ${kind === 'source_video' ? 'source footage' : 'reference'}` },
            h('img', { class: kind === 'source_video' ? 'thumb' : 'thumb sq', src: a.poster_url || a.content_url, alt: '' }),
            h('div', { class: 'grow' }, h('div', { class: 'title' }, a.label), h('div', { class: 'sub mono' }, `${kb(a.byte_size)} · ${a.sha256.slice(0, 12)}…`)),
            h('span', { class: 'tag' }, 'Synthetic fixture · CC0'),
            kind === 'source_video' ? h('button', { type: 'button', class: 'btn', onclick: (e) => { e.stopPropagation(); const d = { ...freshDraft(), source: a.id }; saveDraftNow(d); location.hash = '#/swap'; } }, 'Use in Object Swap') : null);
          row.addEventListener('click', () => select(a, row));
          row.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === row) { e.preventDefault(); select(a, row); } });
          return h('li', {}, row);
        })) : h('p', { class: 'muted' }, 'No source fixtures found. Run npm run seed.'));
    }),
  );
  setDetails(h('p', { class: 'empty' }, 'Select an asset to see its details.'));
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
