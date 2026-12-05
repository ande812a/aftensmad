'use strict';

/* ---------- Data ---------- */
const KEY = 'aftensmad.v1';
const DAY = 86400000;

// Format:
//   recipes:  opskrifter
//   shopping: indkøbsliste [{ id, text, recipe, done, updated }]
//   useUp:    råvarer der gerne skal bruges op { items: [...], updated }
//   staples:  basisvarer man altid har hjemme (kommer ikke på indkøbslisten)
//   deleted:  { id: tidspunkt } – husker sletninger, så en anden enhed ikke genopliver dem ved synk
const DEFAULT_STAPLES = ['salt', 'peber', 'vand', 'olie', 'olivenolie', 'rapsolie', 'sukker', 'mel'];
const normalize = d => {
  if (Array.isArray(d)) d = { recipes: d }; // gammelt format
  d = d || {};
  return {
    recipes: d.recipes || [],
    deleted: d.deleted || {},
    shopping: d.shopping || [],
    useUp: d.useUp || { items: [], updated: 0 },
    staples: d.staples || { items: DEFAULT_STAPLES, updated: 0 },
  };
};
const load = () => {
  try { return normalize(JSON.parse(localStorage.getItem(KEY))); }
  catch { return normalize(null); }
};
let { recipes, deleted, shopping, useUp, staples } = load();

const byId = (a, b) => (a.id < b.id ? -1 : 1);
const serialize = (s = { recipes, deleted, shopping, useUp, staples }) => JSON.stringify({
  app: 'aftensmad', version: 3,
  recipes: [...s.recipes].sort(byId),
  shopping: [...s.shopping].sort(byId),
  useUp: s.useUp,
  staples: s.staples,
  deleted: s.deleted,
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
function mergeById(mine, theirs, del, combine = (newer) => newer) {
  const map = new Map();
  for (const r of [...mine, ...(theirs || [])]) {
    if (!r || !r.id) continue;
    const ex = map.get(r.id);
    if (!ex) { map.set(r.id, r); continue; }
    const newer = (r.updated || 0) > (ex.updated || 0) ? r : ex;
    map.set(r.id, combine(newer, ex, r));
  }
  return [...map.values()].filter(r => !(del[r.id] >= (r.updated || 0)));
}

function merge(other) {
  other = normalize(other);
  const del = { ...deleted };
  for (const [id, t] of Object.entries(other.deleted)) del[id] = Math.max(del[id] || 0, t);
  recipes = mergeById(recipes, other.recipes, del, (newer, a, b) =>
    ({ ...newer, cooked: [...new Set([...(a.cooked || []), ...(b.cooked || [])])].sort() }));
  shopping = mergeById(shopping, other.shopping, del);
  if ((other.useUp.updated || 0) > (useUp.updated || 0)) useUp = other.useUp;
  if ((other.staples.updated || 0) > (staples.updated || 0)) staples = other.staples;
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

/* ---------- Ingredienser ----------
   Ingredienser gemmes som tekst med én pr. linje. Hver linje sammenlignes med ord:
   "oksekød" matcher "500 g hakket oksekød", og "tomat" matcher "tomater".
   Lange ord matcher også som endelse ("fløde" → "piskefløde"). */
const ingredientLines = r => (r.ingredients || '').split('\n').map(s => s.trim()).filter(s => /\p{L}{2,}/u.test(s));

const words = s => s.toLowerCase().replace(/\([^)]*\)/g, ' ').match(/\p{L}+/gu) || [];
const stem = w => (w.length > 4 ? w.replace(/(erne|ene|er|en|et|ne|e|r)$/u, '') : w);

function termMatches(line, term) {
  const tw = words(term);
  if (!tw.length) return false;
  const lw = words(line);
  if (tw.length > 1) return lw.join(' ').includes(tw.join(' ')); // flere ord, f.eks. "creme fraiche"
  const t = tw[0], ts = stem(t);
  return lw.some(w => w === t || stem(w) === ts || (t.length >= 5 && w.endsWith(t)));
}

const useUpItems = () => useUp.items || [];
const stapleItems = () => staples.items || [];

// Hvilke af "brug op"-varerne indgår i opskriften?
const usesUp = r => useUpItems().filter(t => ingredientLines(r).some(l => termMatches(l, t)));

// Det der skal købes: alt undtagen basisvarer og det, du alligevel vil bruge op
const toBuy = r => ingredientLines(r).filter(l =>
  !stapleItems().some(t => termMatches(l, t)) && !useUpItems().some(t => termMatches(l, t)));

/* ---------- Forslag ---------- */
// Vægt: bedømmelse betyder mest, og retter du har lavet for nylig får lav vægt.
// Retter der bruger flere af "brug op"-varerne vægtes højere.
function weight(r) {
  const rating = r.rating || 3;
  const d = daysSince(r);
  const freshness = d === Infinity ? 1 : Math.min(d / 21, 1); // fuld vægt efter 3 uger
  const used = useUpItems().length ? usesUp(r).length : 0;
  return Math.pow(rating, 2) * (0.05 + freshness) * (1 + 2 * used);
}

function candidates(onlyUsing = true) {
  const maxTime = +$('#pick-time').value || 0;
  const tag = $('#pick-tag').value;
  const list = recipes.filter(r =>
    (!maxTime || !r.time || r.time <= maxTime) &&
    (!tag || (r.tags || []).includes(tag)));
  // Skal noget bruges op, så foreslå kun retter med det – hvis der er nogen
  const using = list.filter(r => usesUp(r).length);
  return onlyUsing && using.length ? using : list;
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
      <button class="secondary" data-examples>🍽️ Prøv med 10 eksempelopskrifter</button>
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
    ${usesLine(r)}
    <div class="actions">
      <button class="primary" data-cook="${r.id}">👨‍🍳 Det laver vi!</button>
      <button class="secondary" data-open="${r.id}">Se opskrift</button>
      ${shopButton(r)}
    </div>`;
}

function usesLine(r) {
  const u = usesUp(r);
  return u.length ? `<div class="uses">♻️ Bruger ${esc(u.join(', '))}</div>` : '';
}

function shopButton(r) {
  const items = toBuy(r);
  if (!items.length) return '';
  const n = items.filter(l => !onList(l)).length;
  if (!n) return `<button class="secondary" disabled>🛒 På listen</button>`;
  return `<button class="secondary" data-shop="${r.id}">🛒 Sæt på indkøbsliste (${n})</button>`;
}

function suggestWeek() {
  const list = candidates(false);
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
  rows.push(`<button id="btn-week-shop" class="secondary">🛒 Lav indkøbsliste for ugen</button>`);
  $('#week').innerHTML = rows.join('');
}

function shopWeek() {
  const ids = [...$('#week').querySelectorAll('.day [data-open]')].map(el => el.dataset.open);
  const n = ids.reduce((s, id) => s + addToList(recipes.find(r => r.id === id)), 0);
  save();
  toast(n ? `${n} varer sat på indkøbslisten 🛒` : 'Du har allerede det hele – eller det står på listen');
}

function reroll(btn) {
  const row = btn.closest('.day');
  const shown = new Set([...$('#week').querySelectorAll('[data-open]')].map(el => el.dataset.open));
  const list = candidates(false);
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
  // Det der skulle bruges op, er nu brugt
  const used = usesUp(r);
  if (used.length) useUp = { items: useUpItems().filter(t => !used.includes(t)), updated: Date.now() };
  save();
  toast(`Velbekomme! ${r.name} er noteret 🍽️${used.length ? ` – ${used.join(', ')} er brugt op` : ''}`);
}

/* ---------- Eksempelopskrifter ---------- */
const isExample = r => String(r.id).startsWith('ex-');

async function loadExamples() {
  try {
    const res = await fetch('examples.json', { cache: 'no-store' });
    const list = await res.json();
    const now = Date.now();
    let n = 0;
    for (const r of list) {
      if (recipes.some(x => x.id === r.id)) continue;
      delete deleted[r.id]; // må gerne komme igen, selvom de har været fjernet
      recipes.push({ ...r, created: today(), updated: now });
      n++;
    }
    save();
    toast(`${n} eksempelopskrifter tilføjet 🍽️`);
  } catch {
    toast('Kunne ikke hente eksemplerne');
  }
}

function removeExamples() {
  const ex = recipes.filter(isExample);
  if (!ex.length || !confirm(`Fjern ${ex.length} eksempelopskrifter?`)) return;
  const now = Date.now();
  ex.forEach(r => { deleted[r.id] = now; });
  recipes = recipes.filter(r => !isExample(r));
  save();
  toast('Eksemplerne er fjernet');
}

/* ---------- Brug op ---------- */
const splitTerms = s => s.split(/[,;\n]/).map(t => t.trim().toLowerCase()).filter(Boolean);

function setUseUp(items) {
  useUp = { items: [...new Set(items)], updated: Date.now() };
  save();
}
function setStaples(items) {
  staples = { items: [...new Set(items)].sort((a, b) => a.localeCompare(b, 'da')), updated: Date.now() };
  save();
}

function renderUseUp() {
  const items = useUpItems();
  $('#useup-chips').innerHTML = items.map((t, i) =>
    `<button class="chip on" data-useup-x="${i}" aria-label="Fjern ${esc(t)}">${esc(t)}<span class="x">✕</span></button>`).join('');
  const ul = $('#useup-matches');
  if (!items.length) { ul.innerHTML = ''; return; }
  const hits = recipes
    .map(r => ({ r, u: usesUp(r) }))
    .filter(x => x.u.length)
    .sort((a, b) => b.u.length - a.u.length || (b.r.rating || 3) - (a.r.rating || 3) || daysSince(b.r) - daysSince(a.r))
    .slice(0, 6);
  ul.innerHTML = hits.length
    ? hits.map(({ r, u }) => `<li data-open="${r.id}">
        <span>${emojiFor(r)}</span>
        <span class="m-name">${esc(r.name)}</span>
        <span class="m-uses">${esc(u.join(', '))}</span></li>`).join('')
    : `<li class="muted" style="cursor:default">Ingen af dine opskrifter bruger det endnu.</li>`;
}

const addTerms = (input, getter, setter) => {
  const terms = splitTerms(input.value);
  input.value = '';
  if (terms.length) setter([...getter(), ...terms]);
};

/* ---------- Indkøbsliste ---------- */
const norm = s => s.toLowerCase().replace(/\s+/g, ' ').trim();
const onList = line => shopping.some(i => !i.done && norm(i.text) === norm(line));

// Lægger det, der skal købes til en ret, på listen. Returnerer antal nye varer.
function addToList(r) {
  if (!r) return 0;
  let n = 0;
  for (const line of toBuy(r)) {
    if (onList(line)) continue;
    shopping.push({ id: uid(), text: line, recipe: r.name, done: false, updated: Date.now() });
    n++;
  }
  return n;
}

function renderShop() {
  const open = shopping.filter(i => !i.done).length;
  const badge = $('#shop-count');
  badge.textContent = open;
  badge.hidden = !open;
  const list = [...shopping].sort((a, b) => a.done - b.done);
  $('#shop-list').innerHTML = list.length
    ? list.map(i => `<li class="card shop-item ${i.done ? 'done' : ''}">
        <input type="checkbox" data-shop-check="${i.id}" ${i.done ? 'checked' : ''} aria-label="Købt">
        <span class="t">${esc(i.text)}${i.recipe ? `<span class="from">${esc(i.recipe)}</span>` : ''}</span>
        <button class="del" data-shop-del="${i.id}" aria-label="Fjern">✕</button>
      </li>`).join('')
    : `<li class="empty">Indkøbslisten er tom.<br>Tryk 🛒 på en ret for at sætte ingredienserne på.</li>`;
  $('#shop-actions').hidden = !list.length;
  $('#staple-chips').innerHTML = stapleItems().map((t, i) =>
    `<button class="chip" data-staple-x="${i}" aria-label="Fjern ${esc(t)}">${esc(t)}<span class="x">✕</span></button>`).join('');
}

function removeShopItems(pred) {
  const now = Date.now();
  shopping = shopping.filter(i => {
    if (!pred(i)) return true;
    deleted[i.id] = now;
    return false;
  });
  save();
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
    ul.innerHTML = `<li class="empty">Ingen opskrifter endnu – tryk på ＋ for at komme i gang.<br><br>
      <button class="secondary" data-examples>🍽️ Prøv med 10 eksempelopskrifter</button></li>`;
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

  $('#btn-remove-examples').hidden = !recipes.some(isExample);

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
  renderUseUp();
  renderShop();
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
    ${ingr.length ? `<h3>Ingredienser</h3><ul>${ingr.map(i =>
      `<li>${esc(i)}${useUpItems().some(t => termMatches(i, t)) ? ' ♻️' : ''}</li>`).join('')}</ul>` : ''}
    ${shopButton(r)}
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
  $('#fetch-msg').textContent = '';
  $('#detail').close();
  if (!dlg.open) dlg.showModal();
  if (!r.id) form.elements.url.focus();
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

/* ---------- Hent opskrift fra link ----------
   Browseren må ikke selv hente andre hjemmesider (CORS), så siden hentes gennem en
   offentlig læsetjeneste. Opskriften findes i de strukturerede data (schema.org/Recipe),
   som de fleste opskriftssider har til Google – enten som JSON-LD eller microdata. */
const FETCHERS = [
  u => fetch('https://r.jina.ai/' + u, { headers: { 'X-Return-Format': 'html' }, signal: AbortSignal.timeout(25000) }),
  u => fetch('https://api.allorigins.win/raw?url=' + encodeURIComponent(u), { signal: AbortSignal.timeout(20000) }),
];

async function fetchHtml(url) {
  for (const f of FETCHERS) {
    try {
      const res = await f(url);
      if (!res.ok) continue;
      const html = await res.text();
      if (html.length > 500) return html;
    } catch { /* prøv den næste */ }
  }
  throw new Error('Kunne ikke hente siden');
}

const isRecipe = o => o && [].concat(o['@type'] || []).some(t => /Recipe$/i.test(t));
const decode = s => {
  const t = document.createElement('textarea');
  t.innerHTML = String(s ?? '');
  return t.value.replace(/\s+/g, ' ').trim();
};
const minutes = iso => {
  const m = /P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?/i.exec(String(iso || ''));
  if (!m) return 0;
  return (+m[1] || 0) * 1440 + (+m[2] || 0) * 60 + (+m[3] || 0);
};
const firstInt = v => { const m = /\d+/.exec([].concat(v || '').join(' ')); return m ? +m[0] : null; };

function findJsonLd(doc) {
  const out = [];
  const walk = o => {
    if (!o || typeof o !== 'object') return;
    if (Array.isArray(o)) return o.forEach(walk);
    if (isRecipe(o)) out.push(o);
    if (o['@graph']) walk(o['@graph']);
    if (o.mainEntity) walk(o.mainEntity);
  };
  doc.querySelectorAll('script[type="application/ld+json"]').forEach(s => {
    try { walk(JSON.parse(s.textContent)); } catch {}
  });
  return out[0] || null;
}

// Tekst med linjeskift for afsnit/lister
function blockText(el) {
  const c = el.cloneNode(true);
  c.querySelectorAll('br').forEach(b => b.replaceWith('\n'));
  c.querySelectorAll('p,li,h1,h2,h3,h4,h5,div').forEach(b => b.append('\n'));
  return c.textContent.split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
}

function instructionsText(ins) {
  const steps = [];
  const walk = x => {
    if (!x) return;
    if (Array.isArray(x)) return x.forEach(walk);
    if (typeof x === 'string') {
      // én tekstblok kan indeholde flere trin adskilt af linjeskift eller HTML
      x.split(/<br\s*\/?>|<\/p>|<\/li>|\n/i)
        .map(s => decode(s.replace(/<[^>]+>/g, ' ')))
        .forEach(s => s && steps.push(s));
      return;
    }
    if (x.itemListElement) { if (x.name) steps.push(`— ${decode(x.name)} —`); return walk(x.itemListElement); }
    walk(x.text || x.name);
  };
  walk(ins);
  let n = 0;
  return steps.filter(Boolean).map(s => (s.startsWith('—') ? s : `${++n}. ${s}`)).join('\n');
}

function fromJsonLd(r) {
  const time = minutes(r.totalTime) || (minutes(r.prepTime) + minutes(r.cookTime));
  const kw = typeof r.keywords === 'string' ? r.keywords.split(',') : [].concat(r.keywords || []);
  return {
    name: decode(r.name || r.headline),
    time,
    servings: firstInt(r.recipeYield),
    ingredients: [].concat(r.recipeIngredient || r.ingredients || []).map(decode).filter(Boolean).join('\n'),
    notes: instructionsText(r.recipeInstructions),
    tags: [...[].concat(r.recipeCuisine || []), ...kw],
  };
}

function fromMicrodata(doc) {
  const root = doc.querySelector('[itemtype*="schema.org/Recipe" i]');
  if (!root) return null;
  // kun egenskaber der hører til selve opskriften (ikke f.eks. kommentarer)
  const props = p => [...root.querySelectorAll(`[itemprop~="${p}"]`)]
    .filter(el => el.parentElement.closest('[itemscope]') === root);
  const val = el => el && (el.getAttribute('content') || el.getAttribute('datetime') || el.textContent.trim());
  const one = p => val(props(p)[0]);
  const kw = (one('keywords') || '').split(',');
  return {
    name: decode(one('name') || one('headline')),
    time: minutes(one('totalTime')) || (minutes(one('prepTime')) + minutes(one('cookTime'))),
    servings: firstInt(one('recipeYield')),
    ingredients: props('recipeIngredient').map(el => decode(el.textContent)).filter(Boolean).join('\n'),
    notes: (() => {
      const els = props('recipeInstructions');
      const lines = els.flatMap(el => blockText(el).split('\n'));
      return lines.map((l, i) => `${i + 1}. ${l}`).join('\n');
    })(),
    tags: [one('recipeCuisine'), ...kw],
  };
}

// Navn ud fra adressen: ".../ravioli-med-kylling-salvie-og-floede/" → "Ravioli med kylling salvie og fløde"
function nameFromUrl(url) {
  try {
    const slug = new URL(url).pathname.split('/').filter(Boolean).pop() || '';
    const text = decodeURIComponent(slug)
      .replace(/\.(html?|php|aspx?)$/i, '')
      .replace(/[-_+]+/g, ' ')
      .replace(/\b\d+\b/g, ' ')
      .replace(/oe/g, 'ø').replace(/aa/g, 'å').replace(/ae/g, 'æ') // danske bogstaver skrives ofte sådan i adresser
      .replace(/\s+/g, ' ').trim();
    return text ? text[0].toUpperCase() + text.slice(1) : '';
  } catch { return ''; }
}

// Sider der beskytter sig mod robotter viser en ventesides i stedet for opskriften
const BLOCK_RE = /just a moment|one moment|checking (your|the) browser|checking if the site|security check|verify(ing)? (you are|that you are) (a )?human|are you a robot|attention required|access denied|forbidden|captcha|ddos|bot protection|please wait|enable (javascript|cookies)/i;
const isBlockedPage = doc => BLOCK_RE.test([doc.title, doc.querySelector('h1')?.textContent, doc.body?.textContent?.slice(0, 500)].join(' '));

// Ligner en sidetitel opskriften i adressen? (fanger ventesider og forsider, vi ikke kender)
const titleMatchesUrl = (title, url) => {
  const slugWords = new Set(words(nameFromUrl(url)).filter(w => w.length > 3));
  return !slugWords.size || words(title).some(w => slugWords.has(w));
};

// Udfylder formularen ud fra en fundet opskrift (felter man selv har skrevet i bevares)
function fillForm(r) {
  const E = form.elements;
  const fill = (field, v) => { if (v && !String(E[field].value).trim()) E[field].value = v; };
  fill('name', r.name);
  fill('time', r.time ? Math.max(5, Math.round(r.time / 5) * 5) : '');
  fill('servings', r.servings);
  fill('ingredients', r.ingredients);
  fill('notes', r.notes);
  const tags = [...new Set([
    ...E.tags.value.split(','),
    ...(r.tags || []).map(t => decode(t).toLowerCase()).filter(t => t && t.length <= 20 && !/^(aftensmad|middag|dinner|hovedret|main course)$/.test(t)).slice(0, 4),
  ].map(t => t.trim()).filter(Boolean))];
  E.tags.value = tags.join(', ');
  const n = r.ingredients ? r.ingredients.split('\n').length : 0;
  return `✅ Hentet${n ? ` – ${n} ingredienser` : ''}. Tjek felterne og giv den stjerner.`;
}

function setFetchMsg(text, isError = false, html = false) {
  const msg = $('#fetch-msg');
  msg.className = 'fetch-msg' + (isError ? ' err' : '');
  msg[html ? 'innerHTML' : 'textContent'] = text;
}
const BLOCKED_MSG = 'Siden tillader ikke, at opskriften hentes automatisk. Linket og et navn er udfyldt, så du kan gemme den. ' +
  'Vil du have ingredienserne med, så brug <a href="#" data-bookmarklet-help>“Gem i Aftensmad”-bogmærket</a> på opskriftssiden.';

async function importFromUrl() {
  const E = form.elements;
  const url = E.url.value.trim();
  const btn = $('#btn-fetch');
  if (!safeUrl(url)) return setFetchMsg('Skriv et link, der starter med https://', true);
  setFetchMsg('⏳ Henter opskriften…');
  btn.disabled = true;
  const fallbackName = () => { if (!E.name.value.trim()) E.name.value = nameFromUrl(url); };
  try {
    let doc = null;
    try { doc = new DOMParser().parseFromString(await fetchHtml(url), 'text/html'); } catch {}
    const ld = doc && findJsonLd(doc);
    const r = doc && (ld ? fromJsonLd(ld) : fromMicrodata(doc));
    if (!r && (!doc || isBlockedPage(doc))) { fallbackName(); return setFetchMsg(BLOCKED_MSG, true, true); }
    if (!r) {
      const title = decode(doc.querySelector('meta[property="og:title"]')?.content || doc.querySelector('h1')?.textContent || '');
      if (title && !E.name.value.trim() && titleMatchesUrl(title, url)) E.name.value = title;
      fallbackName();
      return setFetchMsg('Fandt ingen opskrift på siden. Linket og navnet er gemt – udfyld selv resten.', true);
    }
    setFetchMsg(fillForm(r));
  } finally {
    btn.disabled = false;
  }
}

/* ---------- "Gem i Aftensmad"-bogmærke ----------
   Køres på opskriftssiden i din egen browser, så det virker også på sider der
   blokerer automatiske hentninger. Det sender opskriftsdata til appen i adressens #. */
function bookmarkletSource() {
  const app = location.origin + location.pathname;
  const fn = function () {
    var APP = '__APP__', rec = null, keep = ['name', 'headline', 'totalTime', 'prepTime', 'cookTime', 'recipeYield', 'recipeIngredient', 'ingredients', 'recipeInstructions', 'recipeCuisine', 'keywords', '@type'];
    var walk = function (o) {
      if (!o || typeof o !== 'object' || rec) return;
      if (Array.isArray(o)) return o.forEach(walk);
      if ([].concat(o['@type'] || []).some(function (t) { return /Recipe$/i.test(t); })) rec = o;
      walk(o['@graph']); walk(o.mainEntity);
    };
    document.querySelectorAll('script[type="application/ld+json"]').forEach(function (s) { try { walk(JSON.parse(s.textContent)); } catch (e) {} });
    var out = { url: location.href, title: document.title };
    if (rec) { out.recipe = {}; keep.forEach(function (k) { if (rec[k] != null) out.recipe[k] = rec[k]; }); }
    else { var md = document.querySelector('[itemtype*="schema.org/Recipe" i]'); if (md) out.html = md.outerHTML.slice(0, 60000); }
    location.href = APP + '#import=' + encodeURIComponent(JSON.stringify(out));
  };
  return 'javascript:' + encodeURIComponent('(' + fn.toString().replace('__APP__', app) + ')()');
}

function importFromHash() {
  const m = location.hash.match(/^#import=(.+)$/);
  if (!m) return;
  history.replaceState(null, '', location.pathname + location.search);
  let d;
  try { d = JSON.parse(decodeURIComponent(m[1])); } catch { return toast('Kunne ikke læse opskriften'); }
  openForm();
  form.elements.url.value = safeUrl(d.url) || '';
  let r = null;
  if (d.recipe) r = fromJsonLd(d.recipe);
  else if (d.html) r = fromMicrodata(new DOMParser().parseFromString(d.html, 'text/html'));
  if (r) setFetchMsg(fillForm(r));
  else {
    form.elements.name.value = decode((d.title || '').split(/ [-–|] /)[0]) || nameFromUrl(d.url);
    setFetchMsg('Fandt ingen opskriftsdata på siden. Linket og navnet er udfyldt – udfyld selv resten.', true);
  }
}
window.addEventListener('hashchange', importFromHash);

function openBookmarkletHelp() {
  const link = $('#bookmarklet-link');
  link.href = bookmarkletSource();
  $('#bm-help').showModal();
}
$('#btn-bm-copy').onclick = async () => {
  try { await navigator.clipboard.writeText(bookmarkletSource()); toast('Koden er kopieret'); }
  catch { toast('Kunne ikke kopiere – markér og kopiér selv'); }
};
$('#bookmarklet-link').addEventListener('click', e => { e.preventDefault(); toast('Træk knappen op i bogmærkelinjen'); });

$('#btn-fetch').onclick = importFromUrl;
// Indsætter man et link i en ny opskrift, hentes den automatisk
form.elements.url.addEventListener('paste', () => setTimeout(() => {
  if (!form.elements.name.value.trim()) importFromUrl();
}));
form.elements.url.addEventListener('keydown', e => {
  if (e.key === 'Enter') { e.preventDefault(); importFromUrl(); }
});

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
      if (sha && serialize() === serialize(normalize(data))) {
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
  if (e.target.closest('#btn-week-shop')) return shopWeek();
  if (e.target.closest('[data-examples]')) return loadExamples();
  if (e.target.closest('#btn-remove-examples')) return removeExamples();
  if (e.target.closest('[data-bookmarklet-help]')) { e.preventDefault(); return openBookmarkletHelp(); }
  const el = e.target.closest('[data-open],[data-cook],[data-edit],[data-reroll],[data-tag],[data-star],[data-close],[data-shop],[data-shop-del],[data-useup-x],[data-staple-x]');
  if (!el) return;
  const ds = el.dataset;
  if ('shop' in ds) {
    const r = recipes.find(x => x.id === ds.shop);
    const n = addToList(r);
    save();
    if ($('#detail').open) openDetail(r.id); // opdatér knappen
    toast(`${n} varer sat på indkøbslisten 🛒`);
  }
  else if ('shopDel' in ds) removeShopItems(i => i.id === ds.shopDel);
  else if ('useupX' in ds) setUseUp(useUpItems().filter((_, i) => i !== +ds.useupX));
  else if ('stapleX' in ds) setStaples(stapleItems().filter((_, i) => i !== +ds.stapleX));
  else if ('cook' in ds) { markCooked(ds.cook); $('#detail').close(); }
  else if ('open' in ds) openDetail(ds.open);
  else if ('edit' in ds) openForm(ds.edit);
  else if ('reroll' in ds) reroll(el);
  else if ('tag' in ds) { activeTag = ds.tag; renderList(); }
  else if ('star' in ds) setStars(+ds.star);
  else if ('close' in ds) el.closest('dialog').close();
});

// Indkøbsliste
document.addEventListener('change', e => {
  const id = e.target.dataset?.shopCheck;
  if (!id) return;
  const i = shopping.find(x => x.id === id);
  if (i) { i.done = e.target.checked; i.updated = Date.now(); save(); }
});
$('#shop-add').addEventListener('submit', e => {
  e.preventDefault();
  const items = $('#shop-input').value.split(/[,;\n]/).map(s => s.trim()).filter(Boolean);
  $('#shop-input').value = '';
  for (const text of items) if (!onList(text)) shopping.push({ id: uid(), text, recipe: '', done: false, updated: Date.now() });
  if (items.length) save();
});
$('#btn-shop-clear-done').onclick = () => removeShopItems(i => i.done);
$('#btn-shop-clear').onclick = () => { if (confirm('Ryd hele indkøbslisten?')) removeShopItems(() => true); };
$('#btn-shop-share').onclick = async () => {
  const text = shopping.filter(i => !i.done).map(i => `• ${i.text}`).join('\n');
  if (!text) return toast('Alt er købt 🎉');
  try {
    if (navigator.share) await navigator.share({ title: 'Indkøbsliste', text });
    else { await navigator.clipboard.writeText(text); toast('Listen er kopieret'); }
  } catch { /* brugeren annullerede */ }
};

// Brug op & basisvarer: Enter, komma eller når man forlader feltet
for (const [sel, get, set] of [['#useup-input', useUpItems, setUseUp], ['#staple-input', stapleItems, setStaples]]) {
  const input = $(sel);
  input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addTerms(input, get, set); } });
  input.addEventListener('input', () => { if (/[,;]/.test(input.value)) addTerms(input, get, set); });
  input.addEventListener('blur', () => addTerms(input, get, set));
}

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
importFromHash();
