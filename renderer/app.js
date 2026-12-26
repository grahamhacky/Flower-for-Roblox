'use strict';

const api = window.flower;
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const BOOT = new URLSearchParams(location.search).get('mode') === 'boot';

const state = { settings: null, flagsMeta: null, status: null, busy: false, running: false, game: null, page: 'home', target: null, recent: [] };
const bloom = new window.FlowerBloom($('#bloom'));

/* ---------------- flower placement ---------------- */
const ANCHORS = { home: [0.72, 0.42, 0.22], engine: [0.7, 0.42, 0.25], mods: [0.7, 0.42, 0.25], settings: [0.7, 0.42, 0.25], log: [0.72, 0.4, 0.24], boot: [0.5, 0.33, 0.27] };
function placeFlower(page, dur) {
  const [x, y, s] = ANCHORS[page] || ANCHORS.home;
  bloom.moveTo(x, y, s, dur);
}

/* ---------------- toasts ---------------- */
function toast(msg, kind = 'info', ms = 5200) {
  const box = $('#toasts');
  while (box.children.length > 2) box.firstChild.remove(); // never cover the page
  const el = document.createElement('div');
  el.className = 'toast ' + kind;
  el.textContent = msg;
  box.appendChild(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 300); }, ms);
}

/* ---------------- navigation + window ---------------- */
function go(page) {
  state.page = page;
  $$('.nav').forEach((b) => b.classList.toggle('active', b.dataset.page === page));
  $$('.page').forEach((p) => p.classList.toggle('active', p.id === 'page-' + page));
  placeFlower(page, 900);
  if (page === 'mods') renderMods();
  if (page === 'settings') renderInstall();
}
$$('.nav').forEach((b) => b.addEventListener('click', () => go(b.dataset.page)));
$$('[data-win]').forEach((b) => b.addEventListener('click', () => api.window[b.dataset.win]()));

async function save(patch) {
  try { state.settings = await api.settings.set(patch); return state.settings; }
  catch (e) { toast(e.message, 'error'); return null; }
}

/* ---------------- account (public username only) ---------------- */
async function renderAccount() {
  const box = $('#account');
  let me = null;
  try { me = await api.roblox.me(); } catch { /* offline */ }
  if (me) {
    const img = me.headshot ? `<img alt="" src="${esc(me.headshot)}" />` : `<span class="ph">${esc(me.name[0])}</span>`;
    box.innerHTML = `<div class="acct-chip">${img}<b>${esc(me.name)}</b><button id="acct-change">Change</button></div>`;
    $('#acct-change').addEventListener('click', () => { go('settings'); $('#username').focus(); });
  } else {
    box.innerHTML = `<button class="acct-set" id="acct-set"><span class="glyph">✿</span>Add your Roblox username</button>`;
    $('#acct-set').addEventListener('click', () => { go('settings'); $('#username').focus(); });
  }
}

/* ---------------- game target ---------------- */
let lookupTimer = 0;
let lookupSeq = 0;
const { parseTarget } = window.FlowerTarget;

function setTarget(game) {
  state.target = game;
  const pv = $('#game-preview');
  if (!game) { pv.hidden = true; pv.innerHTML = ''; renderPlay(); return; }
  pv.hidden = false;
  pv.innerHTML = `${game.icon ? `<img alt="" src="${esc(game.icon)}" />` : '<span class="gp-ph">✿</span>'}
    <div class="gp-text"><b>${esc(game.name)}</b><span>${game.loading ? 'Looking up game…' : game.note ? esc(game.note) : game.creator ? 'by ' + esc(game.creator) : 'Place ' + esc(game.placeId)}</span></div>
    ${game.playing ? `<span class="gp-live">${Number(game.playing).toLocaleString()} playing</span>` : ''}`;
  renderPlay();
}

function onGameInput() {
  const v = $('#game-input').value;
  $('#game-clear').hidden = !v;
  $('#game-field').classList.remove('bad');
  clearTimeout(lookupTimer);
  const seq = ++lookupSeq;
  const t = parseTarget(v);
  if (t.kind === 'app' || t.kind === 'bad') { setTarget(null); return; }
  if (!t.placeId) { setTarget({ name: t.kind === 'share' ? 'Shared link' : 'Roblox link', note: 'Opens in Roblox' }); return; }
  const note = t.kind === 'private' ? 'Private server' : '';
  const id = t.placeId;
  setTarget({ placeId: id, name: `Place ${id}`, note, loading: true });
  lookupTimer = setTimeout(async () => {
    let g = { placeId: id, name: `Place ${id}` }; // still playable without the details
    try { g = await api.roblox.game(id); } catch { /* offline or private */ }
    if (seq === lookupSeq) setTarget({ ...g, note });
  }, 350);
}
$('#game-input').addEventListener('input', onGameInput);
$('#game-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#play').click(); });
$('#game-clear').addEventListener('click', () => { $('#game-input').value = ''; onGameInput(); $('#game-input').focus(); });

/* ---------------- play ---------------- */
function renderPlay() {
  const btn = $('#play');
  const label = btn.querySelector('.play-label');
  const sub = $('#play-sub');
  btn.disabled = state.busy;
  btn.classList.toggle('running', state.running && !state.busy);
  const typed = $('#game-input').value.trim();
  if (state.busy) { label.textContent = 'Launching'; return; }
  if (state.running) { label.textContent = state.target ? 'Join' : 'Playing'; sub.textContent = state.target ? state.target.name : state.game ? state.game.name : 'Roblox is open'; return; }
  label.textContent = 'Play';
  sub.textContent = state.target ? state.target.name : typed ? 'Not a game link' : 'Roblox app';
}

function setStatus(text, pct) {
  $('#status-text').textContent = text;
  $('#boot-text').textContent = text;
  if (typeof pct === 'number') {
    const w = Math.round(pct * 100) + '%';
    $('#bar').style.width = w;
    $('#boot-bar').style.width = w;
  }
}

function setBusy(b) {
  state.busy = b;
  document.body.classList.toggle('busy', b);
  renderPlay();
}

$('#play').addEventListener('click', async () => {
  if (state.busy) return;
  const typed = $('#game-input').value.trim();
  if (parseTarget(typed).kind === 'bad') { $('#game-field').classList.add('bad'); toast('Paste a Roblox game link, a private server link or a place ID.', 'error'); return; }
  if (state.running && !state.target) {
    const st = await api.launch.recheck().catch(() => null);
    if (st && st.windows > 0) toast('Roblox is already open. Paste a game link to jump into a game.');
    return;
  }
  const target = typed || null;
  setBusy(true);
  setStatus('Starting', 0.01);
  bloom.scatter();
  appendLog('— Launch ' + new Date().toLocaleTimeString() + (target ? ` · ${state.target ? state.target.name : 'link'}` : ' · Roblox app') + ' —');
  try {
    await api.launch.start(target);
  } catch (e) {
    failLaunch(e.message);
  }
});

function failLaunch(msg) {
  setBusy(false);
  setStatus('Ready', 0);
  regrow();
  if (BOOT) bootFail(msg); else toast(msg, 'error', 9000);
}

function regrow() {
  if (bloom.state === 'gone' || bloom.state === 'scattering') {
    const wait = bloom.state === 'scattering' ? 2600 : 200;
    bloom.bloomDur = 3200;
    setTimeout(() => bloom.bloom(), wait);
  }
}

api.launch.onProgress(({ pct, text }) => setStatus(text, pct));
api.launch.onError((m) => failLaunch(m));
api.launch.onExternal(() => {
  // a game link from the browser came in while the launcher is open
  if (!state.busy) { setBusy(true); bloom.scatter(); setStatus('Opening game from your browser', 0.02); }
});
api.launch.onState((s) => {
  if (s === 'running') {
    state.running = true;
    setBusy(false);
    setStatus(state.game ? `Playing ${state.game.name}` : 'Roblox is open', 1);
    $('#boot-title').textContent = 'Have fun';
    $('#game-input').value = '';
    $('#game-clear').hidden = true;
    setTarget(null);
  }
  if (s === 'closed') {
    state.running = false;
    state.game = null;
    setBusy(false);
    setStatus('Ready', 0);
    regrow();
    renderPlay();
  }
});
api.launch.onGame((g) => {
  state.game = g;
  if (state.running) setStatus(g ? `Playing ${g.name}` : 'In the Roblox app', 1);
  renderPlay();
});

/* ---------------- recent games ---------------- */
async function renderRecent() {
  try { state.recent = await api.recent.get(); } catch { state.recent = []; }
  const box = $('#recent');
  box.hidden = !state.recent.length;
  $('#page-home').classList.toggle('has-recent', !!state.recent.length);
  $('#recent-list').innerHTML = state.recent.map((g) => `
    <button class="rc" data-place="${esc(g.placeId)}" title="${esc(g.name)}">
      ${g.icon ? `<img alt="" src="${esc(g.icon)}" />` : '<span class="gp-ph">✿</span>'}
      <span class="rc-t"><b>${esc(g.name)}</b><span>${esc(g.creator ? 'by ' + g.creator : 'Place ' + g.placeId)}</span></span>
      <span class="rc-x" data-remove="${esc(g.placeId)}" role="button" aria-label="Remove">×</span>
    </button>`).join('');
  $$('#recent-list img').forEach((img) => img.addEventListener('error', () => img.replaceWith(Object.assign(document.createElement('span'), { className: 'gp-ph', textContent: '✿' }))));
}
$('#recent-list').addEventListener('click', async (e) => {
  const rm = e.target.closest('[data-remove]');
  if (rm) { e.stopPropagation(); await api.recent.remove(Number(rm.dataset.remove)); renderRecent(); return; }
  const card = e.target.closest('.rc');
  if (!card) return;
  const g = state.recent.find((r) => String(r.placeId) === card.dataset.place);
  $('#game-input').value = `https://www.roblox.com/games/${card.dataset.place}`;
  $('#game-clear').hidden = false;
  setTarget(g || null);
  $('#play').click();
});
api.recent.onChange(renderRecent);

/* ---------------- engine page ---------------- */
function fillPct(input) {
  const min = Number(input.min), max = Number(input.max);
  input.style.setProperty('--fill', ((Number(input.value) - min) / (max - min)) * 100 + '%');
}

function renderEngine() {
  const meta = state.flagsMeta;
  const values = state.settings.flags || {};
  const groups = {};
  for (const s of meta.settings) (groups[s.group] = groups[s.group] || []).push(s);
  $('#engine-groups').innerHTML = Object.entries(groups).map(([g, list]) => `
    <h3 class="group mono">${esc(g)}</h3>
    <div class="settings">${list.map((s) => s.range ? `
      <div class="field range-field">
        <div class="label"><b>${esc(s.name)}</b><span>${esc(s.desc)}</span></div>
        <div class="control range"><input type="range" min="${s.range[0]}" max="${s.range[1]}" step="1" data-flag="${s.id}" value="${Number(values[s.id]) || 0}" /><output class="mono" data-out="${s.id}"></output></div>
      </div>` : `
      <div class="field">
        <div class="label"><b>${esc(s.name)}</b><span>${esc(s.desc)}</span></div>
        <div class="control"><div class="seg" role="radiogroup" data-flag="${s.id}">${s.options.map(([k, l]) => `<button type="button" role="radio" data-v="${esc(k)}" aria-checked="${String(values[s.id] || 'auto') === k}">${esc(l)}</button>`).join('')}</div></div>
      </div>`).join('')}
    </div>`).join('');

  $$('#engine-groups .seg[data-flag]').forEach((seg) => seg.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-v]');
    if (!b) return;
    seg.querySelectorAll('button').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
    setFlag(seg.dataset.flag, b.dataset.v);
  }));
  $$('#engine-groups input[type=range]').forEach((r) => {
    const out = $(`[data-out="${r.dataset.flag}"]`);
    const show = () => { out.textContent = Number(r.value) === 0 ? 'Auto' : r.value; fillPct(r); };
    show();
    r.addEventListener('input', show);
    r.addEventListener('change', () => setFlag(r.dataset.flag, Number(r.value)));
  });
  renderPresets();
  renderPreview();
}

function renderPresets() {
  const current = state.preset || 'stock';
  $('#preset-list').innerHTML = state.flagsMeta.presets.map((p) => `<button type="button" class="preset ${p.key === current ? 'on' : ''}" data-preset="${p.key}"><b>${esc(p.name)}</b><span>${esc(p.desc)}</span></button>`).join('');
}
$('#preset-list').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-preset]');
  if (!b) return;
  const p = state.flagsMeta.presets.find((x) => x.key === b.dataset.preset);
  if (!(await save({ flags: { ...p.values }, preset: p.key }))) return;
  renderEngine();
  toast(`${p.name} preset on. It applies the next time Roblox starts.`);
});

async function setFlag(id, value) {
  const flags = { ...(state.settings.flags || {}), [id]: value };
  if (value === 'auto' || value === 0) delete flags[id];
  await save({ flags });
  renderPreview();
}

let customTimer = 0;
$('#custom-flags').addEventListener('input', () => { clearTimeout(customTimer); customTimer = setTimeout(saveCustom, 450); });
async function saveCustom() {
  await save({ customFlags: $('#custom-flags').value });
  renderPreview();
}

/** ClientAppSettings.json drawn as an ASCII-framed box. */
async function renderPreview() {
  let r;
  try { r = await api.flags.preview(state.settings.flags || {}, state.settings.customFlags || ''); } catch (e) { return; }
  state.preset = r.preset;
  $$('#preset-list .preset').forEach((b) => b.classList.toggle('on', b.dataset.preset === r.preset));
  const note = $('#custom-note');
  const ta = $('#custom-flags');
  ta.classList.toggle('bad', !!r.custom.error);
  if (r.custom.error) { note.className = 'mono adv-note err'; note.textContent = 'Not valid JSON — ' + r.custom.error; }
  else if (r.custom.ignored.length) { note.className = 'mono adv-note warn'; note.textContent = `Roblox will ignore ${r.custom.ignored.length === 1 ? '1 flag that isn\'t' : r.custom.ignored.length + " flags that aren't"} on its allowlist: ${r.custom.ignored.slice(0, 3).join(', ')}${r.custom.ignored.length > 3 ? '…' : ''}`; }
  else { note.className = 'mono adv-note'; note.textContent = "Optional. Roblox ignores flags that aren't on its allowlist."; }

  const allow = new Set(state.flagsMeta.allowlist);
  const entries = Object.entries(r.flags);
  const title = ' ClientAppSettings.json ';
  const width = Math.max(36, ...entries.map(([k, v]) => k.length + String(v).length + 8));
  const top = `<span class="d">┌─${title}${'─'.repeat(Math.max(0, width - title.length - 1))}┐</span>`;
  const bottom = `<span class="d">└${'─'.repeat(width)}┘</span>`;
  const row = (inner, len) => `<span class="d">│</span> ${inner}${' '.repeat(Math.max(0, width - len - 2))} <span class="d">│</span>`;
  const lines = entries.length
    ? entries.map(([k, v]) => row(`<span class="${allow.has(k) ? 'k' : 'x'}">${esc(k)}</span><span class="d">:</span> <span class="v">${esc(v)}</span>`, k.length + 2 + String(v).length))
    : [row('<span class="d">empty — Roblox runs stock</span>', 25)];
  $('#flags-preview').innerHTML = [top, ...lines, bottom].join('\n');
  $('#chip-engine').textContent = r.preset === 'custom' ? `Engine · custom` : `Engine · ${state.flagsMeta.presets.find((p) => p.key === r.preset).name}`;
}

/* ---------------- mods page: gallery ---------------- */
const CATEGORY_NOTES = {
  Interface: 'roblox, but flower', Skies: 'pick one · shows in games that use Roblox\'s default sky', Textures: 'studs, plastic, water',
  Cursors: 'pick one', Sounds: 'pick one', Fonts: 'pick one', Imported: 'your packs',
};
const CATEGORY_ORDER = ['Interface', 'Skies', 'Textures', 'Cursors', 'Sounds', 'Fonts', 'Imported'];
const previews = {};
const loadedFonts = new Set();
let galleryAudio = null;

async function preview(id) {
  if (!previews[id]) previews[id] = api.packs.preview(id).catch(() => ({}));
  return previews[id];
}

function previewHtml(p) {
  if (p.preview === 'cursor') return `<div class="pv pv-cursor" data-pv="${p.id}"></div>`;
  if (p.preview === 'sky') return `<div class="pv pv-sky" data-pv="${p.id}" data-pan="1"><span class="pv-empty mono">no preview</span></div>`;
  if (p.preview === 'image') return `<div class="pv pv-image" data-pv="${p.id}"></div>`;
  if (p.preview === 'tint') return `<div class="pv pv-tint" style="--tint: ${esc(p.color || '#f9c4d6')}"><i></i><i></i><i></i></div>`;
  if (p.preview === 'none') return `<div class="pv pv-files mono">PlatformContent/<br>pc/textures/</div>`;
  if (p.preview === 'spinner') return `<div class="pv pv-spinner"><span data-pv="${p.id}"></span><i class="pv-arrow mono">→</i><i class="pv-swatch w"></i><i class="pv-swatch"></i></div>`;
  if (p.preview === 'font') return `<div class="pv pv-font" data-font="${p.id}">Aa <small>Hello Roblox</small></div>`;
  if (p.preview === 'sound') return `<div class="pv pv-sound mono">${p.hasSample ? `<button type="button" class="pv-play" data-play="${p.id}" aria-label="Play sample">▶</button>` : ''}<span>▁▂▅▇▅▃▂▁▂▃▁</span></div>`;
  return '<div class="pv"></div>';
}

async function hydratePreviews() {
  for (const el of $$('[data-pv]')) {
    const d = await preview(el.dataset.pv);
    if (!d.image) continue;
    el.style.backgroundImage = `url("${d.image}")`;
    el.classList.add('has-img');
    if (el.dataset.pan) {
      // pan the 360° strip so the sky slowly turns; the strip loops seamlessly
      const img = new Image();
      img.onload = () => { const w = Math.round((img.width / img.height) * el.clientHeight); el.style.setProperty('--pan', `-${w}px`); el.style.animationDuration = `${Math.max(18, w / 22)}s`; };
      img.src = d.image;
    }
  }
  for (const el of $$('[data-font]')) {
    const id = el.dataset.font;
    const fam = 'pack-' + id;
    if (!loadedFonts.has(id)) {
      const d = await preview(id);
      if (!d.font) continue;
      try { const f = new FontFace(fam, `url(${d.font})`); await f.load(); document.fonts.add(f); loadedFonts.add(id); } catch { continue; }
    }
    el.style.fontFamily = `'${fam}', var(--sans)`;
  }
}

async function renderGallery() {
  let data;
  try { data = await api.packs.list(); } catch (e) { toast(e.message, 'error'); return; }
  state.packs = data;
  const cats = [];
  for (const p of data.packs) { let c = cats.find((x) => x.name === p.category); if (!c) cats.push(c = { name: p.category, list: [] }); c.list.push(p); }
  if (!cats.some((c) => c.name === 'Textures')) cats.push({ name: 'Textures', list: [] });
  const rank = (n) => { const i = CATEGORY_ORDER.indexOf(n); return i < 0 ? 99 : i; };
  cats.sort((x, y) => rank(x.name) - rank(y.name));
  const shuffle = !!(state.settings && state.settings.skyShuffle);
  $('#gallery').innerHTML = cats.map((c) => `
    <h3 class="group mono">${esc(c.name)} <span>${esc(CATEGORY_NOTES[c.name] || '')}</span>${c.name === 'Skies' ? `
      <label class="shuffle mono"><span>Shuffle each launch</span><span class="switch small"><input type="checkbox" id="sky-shuffle" ${shuffle ? 'checked' : ''} /><span></span></span></label>` : ''}</h3>
    <div class="packs ${c.name === 'Skies' ? 'skies' : ''} ${shuffle && c.name === 'Skies' ? 'shuffling' : ''}">${c.list.length ? '' : c.name === 'Textures' ? `
      <div class="pack empty">
        <div class="pv pv-files mono">PlatformContent/<br>pc/textures/</div>
        <div class="pack-text"><b>Add a texture pack</b><span>Import a .zip in Roblox's folder layout. Roblox now streams grass, brick and most other materials from its servers, so packs can only change studs, plastic, water and skies.</span></div>
        <button type="button" class="ghost" data-import="zip">Import .zip</button>
      </div>` : ''}${c.list.map((p) => `
      <div class="pack ${p.on ? 'on' : ''}" data-pack="${p.id}" role="switch" aria-checked="${p.on}" tabindex="0">
        ${p.imported ? `<button type="button" class="pack-x" data-remove-pack="${p.id}" aria-label="Remove ${esc(p.name)}">×</button>` : ''}
        ${previewHtml(p)}
        <div class="pack-text">
          <b>${esc(p.name)}${p.tag ? ` <em class="mono">${esc(p.tag)}</em>` : ''}</b>
          <span>${esc(p.desc)}</span>
        </div>
        <span class="pack-state mono">${p.on ? 'On' : 'Off'}</span>
      </div>`).join('')}
    </div>`).join('');
  const b = data.bundles[0];
  const btn = $('#bundle-btn');
  btn.textContent = b.on ? 'Applied ✓' : 'Apply';
  btn.classList.toggle('done', b.on);
  $('#bundle').classList.toggle('on', b.on);
  hydratePreviews();
  renderModsCount();
}

async function togglePack(id) {
  const p = state.packs.packs.find((x) => x.id === id);
  try {
    await api.packs.set(id, !p.on);
    await renderGallery();
    renderYourOwn();
    const kind = { Cursors: 'cursor', Fonts: 'font', Sounds: 'sounds', Skies: 'sky' }[p.category];
    if (!p.on && kind) toast(`${p.name} ${kind} on. Applies next time Roblox starts.`);
  } catch (e) { toast(e.message, 'error'); }
}

async function importPack(kind) {
  try {
    setStatus(kind === 'panorama' ? 'Making your sky…' : 'Importing pack…');
    const pack = await api.packs.import(kind);
    setStatus(state.running ? 'Roblox is open' : 'Ready');
    if (!pack) return;
    await api.packs.set(pack.id, true);
    await renderGallery();
    if (pack.warning) toast(`${pack.name} was added, but ${pack.warning[0].toLowerCase()}${pack.warning.slice(1)}`, 'error', 12000);
    else toast(`${pack.name} added to ${pack.category} and turned on. It applies next time Roblox starts.`);
  } catch (e) { setStatus('Ready'); toast(e.message, 'error', 9000); }
}
$('#import-zip').addEventListener('click', () => importPack('zip'));
$('#import-pano').addEventListener('click', () => importPack('panorama'));

$('#gallery').addEventListener('change', async (e) => {
  if (e.target.id !== 'sky-shuffle') return;
  await save({ skyShuffle: e.target.checked });
  document.querySelector('.packs.skies').classList.toggle('shuffling', e.target.checked);
  toast(e.target.checked ? 'A random sky every time Roblox starts.' : 'Sky shuffle off.');
});

$('#gallery').addEventListener('click', async (e) => {
  if (e.target.closest('.shuffle')) return;
  const imp = e.target.closest('[data-import]');
  if (imp) { importPack(imp.dataset.import); return; }
  const rm = e.target.closest('[data-remove-pack]');
  if (rm) {
    e.stopPropagation();
    try { await api.packs.remove(rm.dataset.removePack); delete previews[rm.dataset.removePack]; await renderGallery(); toast('Pack removed.'); } catch (err) { toast(err.message, 'error'); }
    return;
  }
  const play = e.target.closest('[data-play]');
  if (play) {
    e.stopPropagation();
    const d = await preview(play.dataset.play);
    if (!d.audio) return;
    if (galleryAudio) galleryAudio.pause();
    galleryAudio = new Audio(d.audio);
    galleryAudio.volume = 0.8;
    play.classList.add('playing');
    galleryAudio.addEventListener('ended', () => play.classList.remove('playing'));
    galleryAudio.play().catch(() => play.classList.remove('playing'));
    return;
  }
  const card = e.target.closest('[data-pack]');
  if (card) togglePack(card.dataset.pack);
});
$('#gallery').addEventListener('keydown', (e) => {
  const card = e.target.closest('[data-pack]');
  if (card && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); togglePack(card.dataset.pack); }
});
$('#bundle-btn').addEventListener('click', async () => {
  const b = state.packs.bundles[0];
  try {
    await api.packs.bundle(b.key, !b.on);
    await renderGallery();
    renderYourOwn();
    toast(b.on ? 'Flower look removed.' : 'The Flower look is on. Start Roblox to see it.');
  } catch (e) { toast(e.message, 'error'); }
});

async function renderYourOwn() {
  let st;
  try { st = await api.mods.status(); } catch (e) { return; }
  state.modStatus = st;
  const prev = $('#cursor-prev');
  const url = st.cursor ? await api.mods.cursorPreview().catch(() => '') : '';
  prev.classList.toggle('on', !!url);
  prev.style.backgroundImage = url ? `url("${url}")` : '';
  $('#font-name').value = st.font || '';
  const n = st.userFiles.length;
  $('#mods-count').value = n ? `${n} file${n === 1 ? '' : 's'} in Modifications` : 'Empty';
  renderModsCount();
}

function renderModsCount() {
  const packsOn = state.packs ? state.packs.packs.filter((p) => p.on).length : 0;
  const st = state.modStatus || { userFiles: [], cursor: '', font: '' };
  const total = packsOn + (st.userFiles.length ? 1 : 0) + (st.cursor ? 1 : 0) + (st.font ? 1 : 0);
  $('#chip-mods').textContent = total ? `${total} mod${total === 1 ? '' : 's'}` : 'No mods';
}

async function renderMods() {
  await Promise.all([renderGallery(), renderYourOwn()]);
}

$('#cursor-pick').addEventListener('click', async () => {
  try { const c = await api.mods.cursor('pick'); if (c) toast('Custom cursor set. It replaces any gallery cursor.'); } catch (e) { toast(e.message, 'error'); }
  renderMods();
});
$('#cursor-clear').addEventListener('click', async () => { await api.mods.cursor(''); renderMods(); });
$('#font-pick').addEventListener('click', async () => {
  try { const name = await api.mods.font('pick'); if (name) toast(`${name} will be used for all text next launch.`); } catch (e) { toast(e.message, 'error'); }
  renderMods();
});
$('#font-clear').addEventListener('click', async () => { await api.mods.font('clear'); renderMods(); });
$('#mods-open').addEventListener('click', () => api.mods.openFolder().catch((e) => toast(e.message, 'error')));
$('#discordPresence').addEventListener('change', (e) => save({ discordPresence: e.target.checked }));
$('#discordAppId').addEventListener('change', async (e) => {
  const s = await save({ discordAppId: e.target.value });
  if (s) { e.target.value = s.discordAppId; if (s.discordAppId) toast('Saved. Your status shows while Roblox and Discord are both open.'); }
});
$('#discord-help').addEventListener('click', () => {
  window.open('https://discord.com/developers/applications', '_blank', 'noopener');
  toast('New Application → name it "Roblox" (that\'s what your profile shows) → copy the Application ID from General Information into this box.', 'info', 10000);
});

/* ---------------- settings page ---------------- */
function renderThemes() {
  const box = $('#bloom-themes');
  const current = state.settings.bloomTheme || 'auto';
  const autoKey = window.FlowerBloom.seasonFor();
  const opts = [['auto', `Auto · ${window.FlowerBloom.THEMES[autoKey]}`], ...Object.entries(window.FlowerBloom.THEMES)];
  box.innerHTML = opts.map(([k, label]) => `<button type="button" role="radio" aria-checked="${k === current}" data-theme="${k}">${esc(label)}</button>`).join('');
  box.querySelectorAll('button').forEach((b) => b.addEventListener('click', async () => {
    await save({ bloomTheme: b.dataset.theme });
    renderThemes();
    bloom.setTheme(b.dataset.theme);
    bloom.bloomDur = 3200;
    bloom.bloom();
  }));
}

async function renderProtocol() {
  const el = $('#proto-state');
  try {
    const st = await api.protocol.status();
    el.textContent = st.registered ? 'Active' : state.settings.registerProtocol ? 'Applies on Windows' : 'Off';
    el.classList.toggle('ok', st.registered);
  } catch { el.textContent = ''; }
}

async function renderInstall() {
  try {
    state.status = await api.roblox.status();
    const s = state.status;
    $('#install-state').value = s.installed ? `${s.robloxVersion || ''} · ${s.installed}` : 'Not installed yet — Play installs it';
    $('#rbx-version').textContent = s.installed ? `Roblox ${s.robloxVersion || s.installed.replace('version-', '').slice(0, 8)}` : 'Roblox · not installed';
  } catch { /* ignore */ }
}

function renderSettings() {
  const s = state.settings;
  renderThemes();
  $('#username').value = s.username || '';
  $('#registerProtocol').checked = !!s.registerProtocol;
  $('#closeOnLaunch').checked = !!s.closeOnLaunch;
  $('#discordPresence').checked = !!s.discordPresence;
  $('#discordAppId').value = s.discordAppId || '';
  $('#custom-flags').value = s.customFlags || '';
  renderProtocol();
  renderInstall();
}

async function saveUsername() {
  const name = $('#username').value.trim();
  try {
    const u = await api.roblox.user(name);
    state.settings = await api.settings.get();
    toast(name ? `Hi, ${u.displayName || u.name}.` : 'Username cleared.');
    renderAccount();
  } catch (e) { toast(e.message, 'error'); }
}
$('#username-save').addEventListener('click', saveUsername);
$('#username').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); saveUsername(); } });
$('#registerProtocol').addEventListener('change', async (e) => { await save({ registerProtocol: e.target.checked }); renderProtocol(); });
$('#closeOnLaunch').addEventListener('change', (e) => save({ closeOnLaunch: e.target.checked }));
$('#install-open').addEventListener('click', () => api.roblox.openFolder().catch((e) => toast(e.message, 'error')));
$('#install-reset').addEventListener('click', async () => {
  try { await api.roblox.reinstall(); toast('Roblox removed. Press Play to download a fresh copy.'); renderInstall(); }
  catch (e) { toast(e.message, 'error'); }
});
$('#settings').addEventListener('submit', (e) => e.preventDefault());

/* ---------------- log ---------------- */
const logEl = $('#log');
let logLines = 0;
function appendLog(line) {
  const atBottom = logEl.scrollTop + logEl.clientHeight >= logEl.scrollHeight - 30;
  const span = document.createElement('span');
  if (/\[warn\]/i.test(line)) span.className = 'warn';
  if (/\[error\]/i.test(line)) span.className = 'err';
  span.textContent = line + '\n';
  logEl.appendChild(span);
  if (++logLines > 1500) { logEl.firstChild.remove(); logLines--; }
  if (atBottom) logEl.scrollTop = logEl.scrollHeight;
}
api.log.on(appendLog);
$('#copy-log').addEventListener('click', () => api.app.copy(logEl.textContent).then(() => toast('Log copied.'), (e) => toast(e.message, 'error')));
$('#clear-log').addEventListener('click', () => { logEl.textContent = ''; logLines = 0; });

/* ---------------- auto-update ---------------- */
(function updater() {
  const banner = $('#update-banner'), text = $('#update-text'), btn = $('#update-action');
  let st = 'idle';
  api.updater.onAvailable(({ version }) => { st = 'available'; text.textContent = `Flower Roblox ${version} is available.`; btn.textContent = 'Download'; btn.disabled = false; banner.hidden = false; });
  api.updater.onProgress(({ percent }) => { if (st === 'downloading') text.textContent = `Downloading update… ${percent}%`; });
  api.updater.onReady(({ version }) => { st = 'ready'; text.textContent = `Flower Roblox ${version} is ready.`; btn.textContent = 'Restart & install'; btn.disabled = false; banner.hidden = false; });
  btn.addEventListener('click', async () => {
    if (st === 'available') { st = 'downloading'; btn.disabled = true; text.textContent = 'Downloading update…'; try { await api.updater.download(); } catch (e) { toast(e.message, 'error'); btn.disabled = false; } }
    else if (st === 'ready') { try { await api.updater.install(); } catch (e) { toast(e.message, 'error'); } }
  });
  $('#update-dismiss').addEventListener('click', () => { banner.hidden = true; });
})();

/* ---------------- boot window (opened from a roblox.com link) ---------------- */
function bootFail(msg) {
  $('#boot-title').textContent = 'Couldn\'t start Roblox';
  const t = $('#boot-text');
  t.textContent = msg;
  t.classList.add('err');
  $('#boot-actions').hidden = false;
}
$('#boot-open').addEventListener('click', () => api.boot.openMain());
$('#boot-close').addEventListener('click', () => api.window.close());

async function bootMode() {
  document.body.classList.add('boot');
  $('#boot').hidden = false;
  const s = await api.settings.get().catch(() => ({}));
  bloom.setTheme(s.bloomTheme || 'auto');
  bloom.anchor = bloom.anchorFrom = bloom.anchorTo = { x: ANCHORS.boot[0], y: ANCHORS.boot[1], size: ANCHORS.boot[2] };
  bloom.bloomDur = 2600;
  bloom.onBloomed = () => document.body.classList.remove('intro');
  bloom.bloom();
  setBusy(true);
  try {
    const r = await api.boot.ready();
    $('#boot-title').textContent = r.link ? 'Joining your game' : 'Opening Roblox';
  } catch (e) { bootFail(e.message); }
  api.launch.onState((st) => { if (st === 'running') bloom.scatter(); });
}

/* ---------------- boot ---------------- */
async function boot() {
  try {
    const [info, settings, meta] = await Promise.all([api.app.info(), api.settings.get(), api.flags.describe()]);
    Object.assign(state, { settings, flagsMeta: meta, running: info.running, game: info.current });
    bloom.setTheme(settings.bloomTheme || 'auto');
    $('#build-tag').textContent = 'v' + info.version;
    (info.log || []).forEach(appendLog);
    if (info.platform !== 'win32') appendLog('[warn] The Roblox Player only runs on Windows. Everything else here works for previewing.');
    renderSettings();
    renderEngine();
    renderMods();
    renderRecent();
    renderAccount();
    if (info.busy) setBusy(true);
    if (info.running) { setStatus(info.current ? `Playing ${info.current.name}` : 'Roblox is open', 1); }
    renderPlay();
    if (info.error) toast(info.error, 'error', 15000);
  } catch (e) {
    toast('Could not load settings: ' + e.message, 'error');
  }
}

if (BOOT) {
  bootMode();
} else {
  /* intro: seed → bloom in the centre → glide aside as the UI fades in */
  bloom.anchor = bloom.anchorFrom = bloom.anchorTo = { x: 0.5, y: 0.4, size: 0.25 };
  let revealed = false;
  const reveal = () => {
    if (revealed) return;
    revealed = true;
    placeFlower(state.page, 1900);
    setTimeout(() => document.body.classList.remove('intro'), 500);
  };
  bloom.onBloomed = reveal;
  setTimeout(() => bloom.bloom(), 1100);
  setTimeout(reveal, 8500);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' || e.key === 'Enter') reveal(); });
  boot();
}
