'use strict';

/* ---------- Data ---------- */
const KEY = 'aftensmad.v1';
const DAY = 86400000;

// Format: { recipes: [...], deleted: { id: tidspunkt } }
// "deleted" husker sletninger, så en anden enhed ikke genopliver en slettet opskrift ved synk.
const load = () => {
  try {
    const d = JSON.parse(localStorage.getItem(KEY));
    if (Array.isArray(d)) return { recipes: d, deleted: {} }; // gammelt format
    return { recipes: d?.recipes || [], deleted: d?.deleted || {} };
  } catch { return { recipes: [], deleted: {} }; }
};
let { recipes, deleted } = load();

const serialize = (recs = recipes, del = deleted) => JSON.stringify({
  app: 'aftensmad', version: 2,
  recipes: [...recs].sort((a, b) => (a.id < b.id ? -1 : 1)),
  deleted: del,
}, null, 2) + '\n';

const saveLocal = () => {
  try { localStorage.setItem(KEY, serialize()); }
  catch { toast('Kunne ikke gemme – er privat browsing slået til?'); }
};
const save = () => {
  saveLocal();
  render();
  schedulePush();
};

// Fletter en anden samling ind i den lokale. Nyeste ændring vinder pr. opskrift,
// og "lavet"-historikken samles fra begge.
function merge(other) {
  const del = { ...deleted };
  for (const [id, t] of Object.entries(other.deleted || {})) del[id] = Math.max(del[id] || 0, t);
  const map = new Map();
  for (const r of [...recipes, ...(other.recipes || [])]) {
    if (!r || !r.id) continue;
    const ex = map.get(r.id);
    if (!ex) { map.set(r.id, r); continue; }
    const newer = (r.updated || 0) > (ex.updated || 0) ? r : ex;
    const cooked = [...new Set([...(ex.cooked || []), ...(r.cooked || [])])].sort();
    map.set(r.id, { ...newer, cooked });
  }
  recipes = [...map.values()].filter(r => !(del[r.id] >= (r.updated || 0)));
  deleted = del;
}

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const today = () => new Date().toISOString().slice(0, 10);
const lastCooked = r => (r.cooked && r.cooked.length ? r.cooked[r.cooked.length - 1] : null);
const daysSince = r => {
  const d = lastCooked(r);
  return d ? Math.floor((Date.now() - new Date(d).getTime()) / DAY) : Infinity;
};
const allTags = () => [...new Set(recipes.flatMap(r => r.tags || []))].sort((a, b) => a.localeCompare(b, 'da'));

/* ---------- Hjælpere ---------- */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const stars = n => '★'.repeat(n) + '☆'.repeat(5 - n);
const safeUrl = u => (/^https?:\/\//i.test(u || '') ? u : '');

function ago(r) {
  const d = daysSince(r);
  if (d === Infinity) return 'Aldrig lavet';
  if (d === 0) return 'Lavet i dag';
  if (d === 1) return 'Lavet i går';
  if (d < 14) return `Lavet for ${d} dage siden`;
  if (d < 60) return `Lavet for ${Math.round(d / 7)} uger siden`;
  return `Lavet for ${Math.round(d / 30)} måneder siden`;
}

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
}

const EMOJI = [
  [/pasta|spaghetti|lasagne|pesto|carbonara|bolognese/i, '🍝'],
  [/pizza/i, '🍕'],
  [/suppe/i, '🍲'],
  [/fisk|laks|torsk|rejer|tun/i, '🐟'],
  [/kylling|høns/i, '🍗'],
  [/burger/i, '🍔'],
  [/taco|burrito|tortilla|mexi/i, '🌮'],
  [/salat/i, '🥗'],
  [/karry|curry|dal/i, '🍛'],
  [/sushi/i, '🍣'],
  [/nudl|ramen|wok/i, '🍜'],
  [/bøf|steak|okse/i, '🥩'],
  [/vegetar|grønt|vegan/i, '🥦'],
];
const emojiFor = r => (EMOJI.find(([re]) => re.test(r.name + ' ' + (r.tags || []).join(' '))) || [, '🍽️'])[1];

/* ---------- Forslag ---------- */
// Vægt: bedømmelse betyder mest, og retter du har lavet for nylig får lav vægt.
function weight(r) {
  const rating = r.rating || 3;
  const d = daysSince(r);
  const freshness = d === Infinity ? 1 : Math.min(d / 21, 1); // fuld vægt efter 3 uger
  return Math.pow(rating, 2) * (0.05 + freshness);
}

function candidates() {
  const maxTime = +$('#pick-time').value || 0;
  const tag = $('#pick-tag').value;
  return recipes.filter(r =>
    (!maxTime || !r.time || r.time <= maxTime) &&
    (!tag || (r.tags || []).includes(tag)));
}

function weightedPick(list, exclude = new Set()) {
  const pool = list.filter(r => !exclude.has(r.id));
  if (!pool.length) return null;
  const total = pool.reduce((s, r) => s + weight(r), 0);
  let x = Math.random() * total;
  for (const r of pool) { x -= weight(r); if (x <= 0) return r; }
  return pool[pool.length - 1];
}

let current = null;
function pick() {
  const list = candidates();
  const box = $('#suggestion');
  if (!recipes.length) return renderSuggestion();
  if (!list.length) {
    box.innerHTML = `<div class="emoji">🤷</div><p>Ingen opskrifter passer til filtrene.</p>`;
    return;
  }
  // undgå samme forslag to gange i træk, hvis der er alternativer
  current = weightedPick(list, list.length > 1 && current ? new Set([current.id]) : new Set());
  renderSuggestion();
  box.classList.remove('pop'); void box.offsetWidth; box.classList.add('pop');
}

function renderSuggestion() {
  const box = $('#suggestion');
  if (!recipes.length) {
    box.innerHTML = `<div class="emoji">📖</div>
      <p><strong>Ingen opskrifter endnu.</strong><br>Tryk på ＋ for at tilføje dine yndlingsretter.</p>
      ${sync ? '' : '<p class="muted">Har du allerede en samling på en anden enhed? Forbind under ⚙️.</p>'}`;
    return;
  }
  if (!current || !recipes.includes(current)) {
    box.innerHTML = `<div class="emoji">🤔</div><p>Tryk på knappen for at få et forslag.</p>`;
    return;
  }
  const r = current;
  const meta = [stars(r.rating || 3), r.time ? `⏱ ${r.time} min` : '', ago(r)].filter(Boolean).join(' · ');
  box.innerHTML = `
    <div class="emoji">${emojiFor(r)}</div>
    <h2>${esc(r.name)}</h2>
    <div class="meta">${meta}</div>
    <div class="actions">
      <button class="primary" data-cook="${r.id}">👨‍🍳 Det laver vi!</button>
      <button class="secondary" data-open="${r.id}">Se opskrift</button>
    </div>`;
}

function suggestWeek() {
  const list = candidates();
  if (!list.length) return toast(recipes.length ? 'Ingen opskrifter passer til filtrene' : 'Tilføj nogle opskrifter først');
  const days = ['Mandag', 'Tirsdag', 'Onsdag', 'Torsdag', 'Fredag', 'Lørdag', 'Søndag'];
  const start = (new Date().getDay() + 6) % 7; // i dag som første dag
  const used = new Set();
  const rows = [];
  for (let i = 0; i < 7; i++) {
    if (used.size >= list.length) used.clear(); // gentag hvis der er færre end 7 retter
    const r = weightedPick(list, used);
    used.add(r.id);
    rows.push(`<div class="card day">
      <span class="d">${i === 0 ? 'I dag' : days[(start + i) % 7]}</span>
      <span class="n" data-open="${r.id}">${emojiFor(r)} ${esc(r.name)}</span>
      <button class="secondary" data-reroll="${i}" title="Nyt forslag">🎲</button>
    </div>`);
  }
  $('#week').innerHTML = rows.join('');
}

function reroll(btn) {
  const row = btn.closest('.day');
  const shown = new Set([...$('#week').querySelectorAll('[data-open]')].map(el => el.dataset.open));
  const list = candidates();
  const r = weightedPick(list, shown.size < list.length ? shown : new Set([row.querySelector('[data-open]').dataset.open]));
  if (!r) return;
  const n = row.querySelector('.n');
  n.dataset.open = r.id;
  n.textContent = `${emojiFor(r)} ${r.name}`;
}

function markCooked(id) {
  const r = recipes.find(x => x.id === id);
  if (!r) return;
  r.cooked = r.cooked || [];
  if (lastCooked(r) !== today()) { r.cooked.push(today()); r.updated = Date.now(); }
  save();
  toast(`Velbekomme! ${r.name} er noteret 🍽️`);
}

/* ---------- Liste ---------- */
let activeTag = '';
function renderList() {
  const q = $('#search').value.trim().toLowerCase();
  const sort = $('#sort').value;
  let list = recipes.filter(r =>
    (!activeTag || (r.tags || []).includes(activeTag)) &&
    (!q || [r.name, r.notes, r.ingredients, (r.tags || []).join(' ')].join(' ').toLowerCase().includes(q)));

  const by = {
    name: (a, b) => a.name.localeCompare(b.name, 'da'),
    rating: (a, b) => (b.rating || 0) - (a.rating || 0) || a.name.localeCompare(b.name, 'da'),
    recent: (a, b) => daysSince(a) - daysSince(b),
    oldest: (a, b) => daysSince(b) - daysSince(a),
  };
  list.sort(by[sort]);

  const ul = $('#recipes');
  if (!recipes.length) {
    ul.innerHTML = `<li class="empty">Ingen opskrifter endnu – tryk på ＋ for at komme i gang.</li>`;
  } else if (!list.length) {
    ul.innerHTML = `<li class="empty">Ingen opskrifter matcher.</li>`;
  } else {
    ul.innerHTML = list.map(r => `
      <li class="card recipe" data-open="${r.id}">
        <div style="font-size:1.6rem">${emojiFor(r)}</div>
        <div class="info">
          <div class="name">${esc(r.name)}</div>
          <div class="sub">
            <span class="stars">${stars(r.rating || 3)}</span>
            ${r.time ? `<span>⏱ ${r.time} min</span>` : ''}
            <span>· ${ago(r)}</span>
            ${(r.tags || []).map(t => `<span class="tag">${esc(t)}</span>`).join('')}
          </div>
        </div>
      </li>`).join('');
  }

  const tags = allTags();
  if (activeTag && !tags.includes(activeTag)) activeTag = '';
  $('#tag-filter').innerHTML = tags.length
    ? [`<button class="chip ${activeTag ? '' : 'on'}" data-tag="">Alle</button>`,
       ...tags.map(t => `<button class="chip ${t === activeTag ? 'on' : ''}" data-tag="${esc(t)}">${esc(t)}</button>`)].join('')
    : '';
}

function render() {
  $('#count').textContent = recipes.length;
  const tags = allTags();
  const sel = $('#pick-tag');
  const prev = sel.value;
  sel.innerHTML = `<option value="">Alle</option>` + tags.map(t => `<option>${esc(t)}</option>`).join('');
  sel.value = tags.includes(prev) ? prev : '';
  $('#tag-list').innerHTML = tags.map(t => `<option value="${esc(t)}">`).join('');
  if (current) current = recipes.find(r => r.id === current.id) || null;
  renderSuggestion();
  renderList();
}

/* ---------- Detaljer ---------- */
function openDetail(id) {
  const r = recipes.find(x => x.id === id);
  if (!r) return;
  const ingr = (r.ingredients || '').split('\n').map(s => s.trim()).filter(Boolean);
  const url = safeUrl(r.url);
  const d = $('#detail');
  d.innerHTML = `<div class="detail">
    <div class="detail-head">
      <h2>${emojiFor(r)} ${esc(r.name)}</h2>
      <button class="close" data-close aria-label="Luk">✕</button>
    </div>
    <div class="sub" style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
      <span class="stars">${stars(r.rating || 3)}</span>
      ${r.time ? `<span>⏱ ${r.time} min</span>` : ''}
      ${r.servings ? `<span>👥 ${r.servings} pers.</span>` : ''}
      ${(r.tags || []).map(t => `<span class="tag">${esc(t)}</span>`).join('')}
    </div>
    ${url ? `<p><a href="${esc(url)}" target="_blank" rel="noopener">🔗 Åbn opskriften</a></p>` : ''}
    ${ingr.length ? `<h3>Ingredienser</h3><ul>${ingr.map(i => `<li>${esc(i)}</li>`).join('')}</ul>` : ''}
    ${r.notes ? `<h3>Noter</h3><p class="notes">${esc(r.notes)}</p>` : ''}
    <p class="history">${ago(r)}${r.cooked && r.cooked.length ? ` · lavet ${r.cooked.length} gang${r.cooked.length > 1 ? 'e' : ''} i alt` : ''}</p>
    <div class="form-actions">
      <button class="secondary" data-edit="${r.id}">✏️ Redigér</button>
      <span class="spacer"></span>
      <button class="primary" data-cook="${r.id}">👨‍🍳 Lavet i dag</button>
    </div>
  </div>`;
  d.showModal();
}

/* ---------- Formular ---------- */
const form = $('#form');
const dlg = $('#dlg');

function setStars(n) {
  form.elements.rating.value = n;
  [...$('#star-input').children].forEach((b, i) => b.classList.toggle('on', i < n));
}
$('#star-input').innerHTML = [1, 2, 3, 4, 5]
  .map(n => `<button type="button" data-star="${n}" aria-label="${n} stjerner">★</button>`).join('');

function openForm(id) {
  const r = recipes.find(x => x.id === id) || {};
  form.reset();
  form.elements.id.value = r.id || '';
  form.elements.name.value = r.name || '';
  form.elements.url.value = r.url || '';
  form.elements.time.value = r.time || '';
  form.elements.servings.value = r.servings || '';
  form.elements.tags.value = (r.tags || []).join(', ');
  form.elements.ingredients.value = r.ingredients || '';
  form.elements.notes.value = r.notes || '';
  setStars(r.rating || 3);
  $('#form-title').textContent = r.id ? 'Redigér opskrift' : 'Ny opskrift';
  $('#btn-delete').hidden = !r.id;
  $('#detail').close();
  dlg.showModal();
  if (!r.id) form.elements.name.focus();
}

form.addEventListener('submit', e => {
  e.preventDefault();
  const f = form;
  const data = {
    name: f.elements.name.value.trim(),
    url: f.elements.url.value.trim(),
    time: +f.elements.time.value || null,
    servings: +f.elements.servings.value || null,
    rating: +f.elements.rating.value || 3,
    tags: [...new Set(f.elements.tags.value.split(',').map(t => t.trim().toLowerCase()).filter(Boolean))],
    ingredients: f.elements.ingredients.value.trim(),
    notes: f.elements.notes.value.trim(),
    updated: Date.now(),
  };
  if (!data.name) return;
  const existing = recipes.find(r => r.id === f.elements.id.value);
  if (existing) Object.assign(existing, data);
  else recipes.push({ id: uid(), cooked: [], created: today(), ...data });
  dlg.close();
  save();
  toast(existing ? 'Opskrift opdateret' : `${data.name} er tilføjet 🎉`);
});

$('#btn-cancel').onclick = () => dlg.close();
$('#btn-delete').onclick = () => {
  const r = recipes.find(x => x.id === form.elements.id.value);
  if (r && confirm(`Slet "${r.name}"?`)) {
    recipes = recipes.filter(x => x !== r);
    deleted[r.id] = Date.now();
    dlg.close();
    save();
    toast('Opskrift slettet');
  }
};

/* ---------- Eksport / import ---------- */
$('#btn-export').onclick = () => {
  const blob = new Blob([serialize()], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `aftensmad-${today()}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
};

$('#file-import').onchange = async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    const incoming = Array.isArray(data) ? data : data.recipes;
    if (!Array.isArray(incoming)) throw new Error();
    let added = 0, updated = 0;
    const now = Date.now();
    const clean = incoming.filter(r => r && r.name).map(r => {
      recipes.some(x => x.id === r.id) ? updated++ : added++;
      return { cooked: [], tags: [], ...r, id: r.id || uid(), updated: now };
    });
    merge({ recipes: clean, deleted: {} });
    save();
    toast(`Importeret: ${added} nye, ${updated} opdateret`);
  } catch {
    toast('Filen kunne ikke læses');
  }
};

/* ---------- Synkronisering via GitHub ----------
   Samlingen gemmes som recipes.json i dit eget repository via GitHub's API.
   Hver enhed skal have et token (gemmes kun i browseren på den enhed). */
const SYNC_KEY = 'aftensmad.sync';
let sync = null;
try { sync = JSON.parse(localStorage.getItem(SYNC_KEY)); } catch {}

const b64enc = s => {
  let bin = '';
  new TextEncoder().encode(s).forEach(b => { bin += String.fromCharCode(b); });
  return btoa(bin);
};
const b64dec = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, '')), c => c.charCodeAt(0)));

function setStatus(state, title = '') {
  const el = $('#sync-status');
  const map = {
    off: ['', 'Synkronisering er slået fra'],
    busy: ['🔄', 'Synkroniserer…'],
    ok: ['☁️', 'Synkroniseret'],
    error: ['⚠️', 'Kunne ikke synkronisere'],
  };
  el.textContent = map[state][0];
  el.title = title || map[state][1];
  el.dataset.state = state;
}

async function gh(path, opts = {}, cfg = sync) {
  const res = await fetch(`https://api.github.com/repos/${cfg.owner}/${cfg.repo}${path}`, {
    cache: 'no-store',
    ...opts,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${cfg.token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
    },
  });
  return res;
}

const filePath = () => `/contents/${encodeURIComponent(sync.path || 'recipes.json')}`;

async function fetchRemote() {
  const res = await gh(`${filePath()}?ref=${encodeURIComponent(sync.branch)}`);
  if (res.status === 404) return { sha: null, data: { recipes: [], deleted: {} } };
  if (!res.ok) throw new Error(`GitHub svarede ${res.status}`);
  const j = await res.json();
  const parsed = JSON.parse(b64dec(j.content || '') || '{}');
  return { sha: j.sha, data: Array.isArray(parsed) ? { recipes: parsed, deleted: {} } : parsed };
}

// Hent → flet → skriv tilbage hvis der er forskel. Prøver igen ved samtidige ændringer.
async function syncNow() {
  if (!sync) return;
  setStatus('busy');
  try {
    for (let attempt = 0; attempt < 4; attempt++) {
      const { sha, data } = await fetchRemote();
      const before = serialize();
      merge(data);
      saveLocal();
      if (serialize() !== before) render();

      // Er GitHub-filen allerede identisk med det flettede resultat, så skriv ikke.
      if (sha && serialize() === serialize(data.recipes || [], data.deleted || {})) {
        setStatus('ok', `Synkroniseret ${new Date().toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' })}`);
        return;
      }

      const res = await gh(filePath(), {
        method: 'PUT',
        body: JSON.stringify({
          message: 'Opdatér opskrifter',
          content: b64enc(serialize()),
          branch: sync.branch,
          ...(sha ? { sha } : {}),
        }),
      });
      if (res.ok) {
        setStatus('ok', `Synkroniseret ${new Date().toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' })}`);
        return;
      }
      if (res.status !== 409 && res.status !== 422) throw new Error(`GitHub svarede ${res.status}`);
      // 409/422: en anden enhed nåede at skrive først – hent igen og flet
    }
    throw new Error('For mange samtidige ændringer');
  } catch (err) {
    setStatus('error', `Kunne ikke synkronisere: ${err.message}. Dine ændringer er gemt på enheden og sendes næste gang.`);
  }
}

// Kør synk én ad gangen
let syncQueue = Promise.resolve();
const queueSync = () => (syncQueue = syncQueue.then(syncNow));
let pushTimer;
function schedulePush() {
  if (!sync) return;
  clearTimeout(pushTimer);
  setStatus('busy');
  pushTimer = setTimeout(queueSync, 1200); // samler hurtige ændringer i ét commit
}

/* Indstillinger */
const sdlg = $('#settings');
const sform = $('#settings-form');

function guessRepo() {
  // https://<bruger>.github.io/<repo>/
  const m = location.hostname.match(/^([^.]+)\.github\.io$/i);
  if (!m) return {};
  const first = location.pathname.split('/').filter(Boolean)[0];
  return { owner: m[1], repo: first || `${m[1]}.github.io` };
}

function openSettings() {
  const g = guessRepo();
  const E = sform.elements;
  E.owner.value = sync?.owner || g.owner || '';
  E.repo.value = sync?.repo || g.repo || '';
  E.branch.value = sync?.branch || 'main';
  E.token.value = sync?.token || '';
  $('#btn-disconnect').hidden = !sync;
  $('#settings-msg').textContent = '';
  sdlg.showModal();
}

sform.addEventListener('submit', async e => {
  e.preventDefault();
  const E = sform.elements;
  const cfg = {
    owner: E.owner.value.trim(),
    repo: E.repo.value.trim(),
    branch: E.branch.value.trim() || 'main',
    token: E.token.value.trim(),
    path: 'recipes.json',
  };
  const msg = $('#settings-msg');
  msg.textContent = 'Tjekker forbindelsen…';
  try {
    const res = await gh('', {}, cfg);
    if (res.status === 401) throw new Error('Tokenet blev afvist. Tjek at det er kopieret korrekt og ikke er udløbet.');
    if (res.status === 404) throw new Error('Repository ikke fundet – eller tokenet har ikke adgang til det.');
    if (!res.ok) throw new Error(`GitHub svarede ${res.status}`);
    const repo = await res.json();
    if (repo.permissions && !repo.permissions.push) throw new Error('Tokenet må ikke skrive til repository\'et. Giv det "Contents: Read and write".');
  } catch (err) {
    msg.textContent = err.message.startsWith('Failed') ? 'Ingen forbindelse til GitHub.' : err.message;
    return;
  }
  sync = cfg;
  localStorage.setItem(SYNC_KEY, JSON.stringify(sync));
  sdlg.close();
  toast('Forbundet – synkroniserer…');
  await queueSync();
  if ($('#sync-status').dataset.state === 'ok') toast(`Synkroniseret: ${recipes.length} opskrifter`);
});

$('#btn-disconnect').onclick = () => {
  if (!confirm('Slå synkronisering fra på denne enhed? Opskrifterne bliver liggende her og på GitHub.')) return;
  sync = null;
  localStorage.removeItem(SYNC_KEY);
  setStatus('off');
  sdlg.close();
};
$('#btn-settings-cancel').onclick = () => sdlg.close();
$('#btn-settings').onclick = openSettings;
$('#sync-status').onclick = () => (sync ? queueSync() : openSettings());

// Hent nyt fra andre enheder når appen kommer i forgrunden igen
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && sync) queueSync();
});
window.addEventListener('online', () => sync && queueSync());

/* ---------- Events ---------- */
document.querySelectorAll('.tab').forEach(t => t.onclick = () => {
  document.querySelectorAll('.tab').forEach(x => x.classList.toggle('active', x === t));
  document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + t.dataset.view));
});

document.addEventListener('click', e => {
  const el = e.target.closest('[data-open],[data-cook],[data-edit],[data-reroll],[data-tag],[data-star],[data-close]');
  if (!el) return;
  const ds = el.dataset;
  if ('cook' in ds) { markCooked(ds.cook); $('#detail').close(); }
  else if ('open' in ds) openDetail(ds.open);
  else if ('edit' in ds) openForm(ds.edit);
  else if ('reroll' in ds) reroll(el);
  else if ('tag' in ds) { activeTag = ds.tag; renderList(); }
  else if ('star' in ds) setStars(+ds.star);
  else if ('close' in ds) el.closest('dialog').close();
});

// luk dialog ved klik udenfor
document.querySelectorAll('dialog').forEach(d => d.addEventListener('click', e => { if (e.target === d) d.close(); }));

$('#fab').onclick = () => openForm();
$('#btn-pick').onclick = pick;
$('#btn-week').onclick = suggestWeek;
$('#search').oninput = renderList;
$('#sort').onchange = renderList;
$('#pick-time').onchange = () => { current = null; renderSuggestion(); $('#week').innerHTML = ''; };
$('#pick-tag').onchange = $('#pick-time').onchange;

render();
if (sync) queueSync(); else setStatus('off');
