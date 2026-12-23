// views/graph.js: the map. Every light is a note, and notes with a similar
// meaning are near each other. Ask something and the notes that hold the answer
// stay lit: that is the whole retrieval step, on one screen.

import { state, on, embedder, corpusMatchesSeed } from '../store.js';
import { cosine, NO_ANSWER_THRESHOLD } from '../pipeline.js';
import { ask, latest, warmUp, SUGGESTIONS } from '../asking.js';
import { layout, placeQuestion } from '../map-layout.js';
import { escapeHtml, snippet } from '../ui.js';
import { openNote } from './library.js';
import { navigate } from '../app.js';

let linkBy = 'meaning'; // 'meaning' | 'tags'
let cleared = null;     // the question the visitor has put away
let unsubs = [];
let map = null;         // the parts and places of the map on the screen

// "Spaced repetition: forgetting is the point" is "Spaced repetition" on the map.
const short = (title) => { const start = title.split(/[:(,]/)[0].trim(); return start.length > 8 ? start : title; };
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const COUNT = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve'];

export function render(root) {
  const n = state.notes.length;
  const count = `${COUNT[n] || n} note${n === 1 ? '' : 's'}`;
  root.innerHTML = `
    <div class="map" data-state="idle">
      <div class="map-stage">
        <div class="map-world">
          <svg class="map-lines" aria-hidden="true"><g class="map-links"></g><g class="map-beams"></g></svg>
          ${state.notes.map((note, i) => `
            <button class="map-note" data-i="${i}" aria-label="${escapeHtml(note.title)}"><i></i><span>${escapeHtml(short(note.title))}</span><b class="mono"></b></button>`).join('')}
          <div class="map-question" hidden><i></i><span>Your question</span></div>
        </div>
      </div>
      <header class="map-head">
        <h1>Ask these notes something</h1>
        <p>${count}${corpusMatchesSeed() ? ' on how to learn' : ' of yours'}. The ones that hold the answer light up.</p>
      </header>
      <div class="map-by seg" role="group" aria-label="What links the notes">
        <button class="seg-btn" data-by="meaning">Similar meaning</button>
        <button class="seg-btn" data-by="tags">Shared tags</button>
      </div>
      <div class="map-ask">
        <div class="map-say" aria-live="polite"></div>
        <form class="map-form">
          <input class="input" aria-label="Ask your notes" placeholder="Ask in your own words" autocomplete="off" enterkeyhint="send" />
          <button class="btn btn-primary">Ask</button>
        </form>
      </div>
      <div class="hover-card" hidden></div>
    </div>`;

  const $ = (q) => root.querySelector(q);
  map = {
    root: $('.map'), stage: $('.map-stage'), world: $('.map-world'), notes: [...root.querySelectorAll('.map-note')],
    links: $('.map-links'), beams: $('.map-beams'), svg: $('.map-lines'), question: $('.map-question'), say: $('.map-say'),
    places: [], edges: [], size: null, view: { k: 1, x: 0, y: 0 }, fit: 1,
  };

  const input = $('.map-form input');
  $('.map-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const q = input.value.trim();
    if (!q) return input.focus();
    input.value = '';
    input.blur();
    ask(q);
  });
  input.addEventListener('input', warmUp);
  root.querySelectorAll('[data-by]').forEach(b => {
    b.setAttribute('aria-pressed', String(b.dataset.by === linkBy));
    b.classList.toggle('seg-active', b.dataset.by === linkBy);
    b.addEventListener('click', () => { linkBy = b.dataset.by; render(root); });
  });

  say();
  arrange();
  light(false);
  notesListen(root);
  moveAround();

  unsubs.forEach(u => u());
  const here = () => map && document.body.contains(map.root);
  const again = () => { if (here()) { arrange(); light(false); } };
  let ready = embedder.hasIndex();
  const watch = new ResizeObserver(() => {
    const r = map?.stage.getBoundingClientRect();
    if (here() && map.size && (Math.abs(r.width - map.size.width) > 1 || Math.abs(r.height - map.size.height) > 1)) again();
  });
  watch.observe(map.stage);
  unsubs = [
    () => watch.disconnect(),
    on('notes', () => here() && render(root)),
    on('ask', () => { if (here()) { cleared = null; say(); light(true); } }),
    on('embedder', () => {
      if (!here()) return;
      if (embedder.hasIndex() !== ready) { ready = !ready; again(); }
      const line = map.say.querySelector('[data-waiting]');
      if (line) line.textContent = waiting();
    }),
  ];
  // The first text is measured in the page's own font.
  if (document.fonts?.status !== 'loaded') document.fonts?.ready.then(again);
}

// ---------- Links ----------
function links() {
  const notes = state.notes, out = [];
  if (linkBy === 'meaning') {
    const vecs = notes.map(n => embedder.noteVec(n.id));
    const seen = new Set();
    vecs.forEach((v, i) => {
      if (!v) return;
      vecs.map((u, j) => ({ j, s: u && j !== i ? cosine(v, u) : 0 }))
        .filter(x => x.s > 0.3).sort((a, b) => b.s - a.s).slice(0, 2)
        .forEach(({ j, s }) => {
          const key = Math.min(i, j) + '-' + Math.max(i, j);
          if (!seen.has(key)) { seen.add(key); out.push({ a: i, b: j, weight: Math.min(1, (s - 0.25) / 0.5) }); }
        });
    });
    return out;
  }
  notes.forEach((n, i) => {
    const tags = new Set(n.tags || []);
    for (let j = i + 1; j < notes.length; j++) {
      const shared = (notes[j].tags || []).filter(t => tags.has(t)).length;
      if (shared) out.push({ a: i, b: j, weight: Math.min(1, shared / 3) });
    }
  });
  return out;
}

// ---------- Places ----------
function arrange() {
  const { stage, notes, root } = map;
  const box = stage.getBoundingClientRect();
  if (!box.width || !box.height) return;
  const sizes = notes.map(b => ({ w: b.offsetWidth, h: b.offsetHeight - 8 }));
  const words = ['.map-head', '.map-by', '.map-ask'].map(q => root.querySelector(q)).filter(e => e.offsetWidth).map(e => {
    const r = e.getBoundingClientRect();
    return { x: r.left - box.left, y: r.top - box.top, w: r.width, h: r.height };
  });
  // Many notes need more room than the screen has. Then the map is larger, and starts zoomed out.
  const need = sizes.reduce((a, s) => a + (s.w + 26) * (s.h + 30), 0) * 1.7;
  const free = box.width * box.height - words.reduce((a, r) => a + r.w * r.h, 0);
  const fit = Math.max(0.2, Math.min(1, Math.sqrt(free / need)));
  const keepOut = words.map(r => ({ x: r.x / fit, y: r.y / fit, w: r.w / fit, h: r.h / fit }));
  const size = { width: box.width / fit, height: box.height / fit, keepOut };
  map.edges = links();
  map.places = layout(sizes, map.edges, size);
  Object.assign(map, { size: { width: box.width, height: box.height }, frame: size, sizes, fit });
  map.world.style.width = `${size.width}px`;
  map.world.style.height = `${size.height}px`;
  look({ k: fit, x: 0, y: 0 });
  draw();
}

function draw() {
  map.notes.forEach((b, i) => { b.style.translate = `${map.places[i].x}px ${map.places[i].y}px`; });
  map.links.innerHTML = map.edges.map(({ a, b, weight }) => {
    const p = map.places[a], q = map.places[b];
    return `<line x1="${p.x}" y1="${p.y}" x2="${q.x}" y2="${q.y}" data-a="${a}" data-b="${b}" style="--w:${weight.toFixed(2)}"/>`;
  }).join('');
}

function look({ k, x, y }) {
  const { fit, size, world } = map;
  k = Math.max(fit, Math.min(Math.max(1.8, fit * 3), k));
  const w = size.width * k / fit, h = size.height * k / fit;
  map.view = { k, x: Math.min(0, Math.max(size.width - w, x)), y: Math.min(0, Math.max(size.height - h, y)) };
  world.style.transform = `translate(${map.view.x}px, ${map.view.y}px) scale(${k})`;
  map.root.classList.toggle('is-far', k < 0.62);
}

// ---------- Light ----------
const current = () => { const rec = latest(); return rec && rec !== cleared ? rec : null; };

function light(moving) {
  const rec = current();
  const { root, notes, beams, question, places } = map;
  const none = rec?.status === 'no-answer';
  root.dataset.state = !rec ? 'idle' : none ? 'none' : 'found';
  const best = new Map();
  if (rec && !none) for (const r of rec.results) {
    if (r.score > (best.get(r.chunk.noteId) ?? 0.1)) best.set(r.chunk.noteId, r.score);
  }
  const found = [];
  notes.forEach((b, i) => {
    const score = best.get(state.notes[i]?.id);
    b.classList.toggle('is-lit', score != null);
    b.style.setProperty('--s', score != null ? Math.min(1, Math.max(0.12, (score - 0.15) / 0.5)).toFixed(2) : 0);
    b.lastElementChild.textContent = score != null ? score.toFixed(2) : '';
    if (score != null) found.push({ i, score });
  });
  question.hidden = !found.length;
  if (!found.length) { beams.innerHTML = ''; return; }
  const q = placeQuestion(found, map.sizes, places, map.frame);
  question.style.translate = `${q.x}px ${q.y}px`;
  root.classList.toggle('is-moving', moving && !calm());
  beams.innerHTML = found.sort((a, b) => b.score - a.score).map(({ i, score }, rank) =>
    `<line pathLength="1" x1="${q.x}" y1="${q.y}" x2="${places[i].x}" y2="${places[i].y}" data-to="${i}" style="--s:${Math.min(1, Math.max(0.12, (score - 0.15) / 0.5)).toFixed(2)};--d:${rank * 70}ms"/>`).join('');
}

// ---------- Words ----------
const waiting = () => embedder.status === 'loading'
  ? `Getting the language model, 22 MB, only once. ${embedder.progress}%`
  : 'Reading your notes…';

function say() {
  const rec = current();
  const { say: el } = map;
  if (!rec) {
    el.innerHTML = `<div class="map-ideas">${SUGGESTIONS.map(q => `<button type="button" class="chip" data-q="${escapeHtml(q)}">${escapeHtml(q)}</button>`).join('')}</div>`;
    el.querySelectorAll('[data-q]').forEach(b => b.addEventListener('click', () => ask(b.dataset.q)));
    return;
  }
  const top = [...new Map(rec.results.map(r => [r.chunk.noteId, r.chunk.noteTitle])).values()];
  const name = (t) => `<strong>${escapeHtml(t)}</strong>`;
  const text = rec.status === 'retrieving'
    ? `<span class="spinner"></span> <span data-waiting>${waiting()}</span>${rec.results.length ? ' Until then, the lights follow shared words.' : ''}`
    : rec.status === 'no-answer'
      ? `Your notes don't cover this. The closest one scored ${(rec.results[0]?.score ?? 0).toFixed(2)}, and Lumen needs ${NO_ANSWER_THRESHOLD[rec.mode].toFixed(2)} to answer.`
      : top.length > 1 ? `Closest is ${name(top[0])}, then ${name(top[1])}.` : `Closest is ${name(top[0] || '')}.`;
  const more = { streaming: 'Read the answer', done: 'Read the answer', error: 'See what went wrong', cancelled: 'Read the answer' }[rec.status] || 'See the evidence';
  el.innerHTML = `
    <div class="map-card">
      <p class="map-card-q">${escapeHtml(rec.question)}</p>
      <p>${text}${rec.status === 'retrieving' ? '' : ` <button type="button" class="link" data-more>${more}</button>`}</p>
      <button type="button" class="icon-btn" data-clear aria-label="Put this question away">✕</button>
    </div>`;
  el.querySelector('[data-more]')?.addEventListener('click', () => navigate('#/ask'));
  el.querySelector('[data-clear]').addEventListener('click', () => { cleared = rec; say(); light(false); });
}

// ---------- Hands ----------
function notesListen() {
  const { notes, root, stage, links: lines } = map;
  const card = root.querySelector('.hover-card');
  const near = (i) => {
    lines.querySelectorAll('line').forEach(l => l.classList.toggle('is-near', i != null && (+l.dataset.a === i || +l.dataset.b === i)));
  };
  notes.forEach((b, i) => {
    const note = state.notes[i];
    b.addEventListener('pointerenter', (e) => {
      if (e.pointerType !== 'mouse') return;
      near(i);
      card.innerHTML = `<div class="hover-title">${escapeHtml(note.title)}</div><div class="hover-snippet dim">${escapeHtml(snippet(note, 150))}…</div>`;
      card.hidden = false;
      const box = stage.getBoundingClientRect(), r = b.getBoundingClientRect(), w = card.offsetWidth, h = card.offsetHeight;
      const right = r.right + 14 + w < box.right;
      card.style.left = `${Math.max(12, (right ? r.right + 14 : r.left - 14 - w) - box.left)}px`;
      card.style.top = `${Math.min(box.height - h - 12, Math.max(12, r.top - box.top - 8))}px`;
    });
    b.addEventListener('pointerleave', () => { card.hidden = true; near(null); });
    b.addEventListener('focus', () => near(i));
    b.addEventListener('blur', () => near(null));
    b.addEventListener('click', () => { if (!b.dataset.dragged) openNote(note.id); delete b.dataset.dragged; });
  });
}

// Drag a note, drag the map when it is larger than the screen, pinch or scroll to come closer.
function moveAround() {
  const { stage, root } = map;
  const fingers = new Map();
  let held = null, start = null;
  const at = (e) => { const r = stage.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const zoom = (p, by) => {
    const { k, x, y } = map.view, next = Math.max(map.fit, Math.min(Math.max(1.8, map.fit * 3), k * by));
    look({ k: next, x: p.x - (p.x - x) * next / k, y: p.y - (p.y - y) * next / k });
  };
  stage.addEventListener('wheel', (e) => {
    e.preventDefault();
    zoom(at(e), Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * (e.ctrlKey ? 0.01 : 0.003)));
  }, { passive: false });
  stage.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    fingers.set(e.pointerId, at(e));
    const b = e.target.closest('.map-note');
    held = fingers.size === 1 && b ? { b, i: +b.dataset.i } : null;
    start = { ...at(e), moved: false };
  });
  stage.addEventListener('pointermove', (e) => {
    const was = fingers.get(e.pointerId);
    if (!was) return;
    const now = at(e);
    if (!start.moved && Math.hypot(now.x - start.x, now.y - start.y) < 6) return;
    if (!start.moved) { start.moved = true; stage.setPointerCapture(e.pointerId); root.querySelector('.hover-card').hidden = true; }
    if (fingers.size === 2) {
      const other = [...fingers].find(([id]) => id !== e.pointerId)[1];
      const mid = { x: (now.x + other.x) / 2, y: (now.y + other.y) / 2 };
      zoom(mid, Math.hypot(now.x - other.x, now.y - other.y) / (Math.hypot(was.x - other.x, was.y - other.y) || 1));
    } else if (held) {
      const p = map.places[held.i], k = map.view.k;
      p.x += (now.x - was.x) / k; p.y += (now.y - was.y) / k;
      held.b.dataset.dragged = '1';
      draw(); light(false);
    } else look({ ...map.view, x: map.view.x + now.x - was.x, y: map.view.y + now.y - was.y });
    fingers.set(e.pointerId, now);
  });
  const up = (e) => {
    fingers.delete(e.pointerId);
    // The click that follows a drag must not open the note, even when it lands elsewhere.
    if (held?.b.dataset.dragged) { const b = held.b; setTimeout(() => delete b.dataset.dragged, 0); }
    held = null;
  };
  stage.addEventListener('pointerup', up);
  stage.addEventListener('pointercancel', up);
}
