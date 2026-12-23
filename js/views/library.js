// views/library.js: the list of notes, the reader and editor, and what each note is close to.

import { state, noteById, upsertNote, createNote, deleteNote, allTags, on, embedder } from '../store.js';
import { cosine } from '../pipeline.js';
import { el, escapeHtml, renderMarkdown, snippet, toast, openModal } from '../ui.js';
import { navigate } from '../app.js';

let filterTag = null;
let allShown = false;
let searchQuery = '';
let editing = false;
let highlightChunkId = null;
let unsubs = [];
let listTop = 0;

export function render(root, params = {}) {
  if (params.noteId && noteById(params.noteId)) state.selectedNoteId = params.noteId;
  if (!state.selectedNoteId || !noteById(state.selectedNoteId)) state.selectedNoteId = state.notes[0]?.id ?? null;
  highlightChunkId = params.chunk || null;
  editing = false;

  root.innerHTML = `
    <div class="three-pane ${params.noteId ? 'is-reading' : ''}">
      <aside class="pane pane-left" aria-label="Note list">
        <div class="pane-left-head">
          <input id="lib-search" type="search" class="input" placeholder="Find a note" value="${escapeHtml(searchQuery)}" aria-label="Filter notes" />
          <div id="lib-tags" class="tag-row"></div>
        </div>
        <div id="lib-list" class="note-list" role="list"></div>
        <div class="pane-left-foot">
          <button id="lib-new" class="btn btn-primary btn-block">New note</button>
        </div>
      </aside>
      <main class="pane pane-center" id="lib-main" aria-label="Note content"></main>
      <aside class="pane pane-right" id="lib-rail" aria-label="Note context"></aside>
    </div>
  `;

  root.querySelector('#lib-search').addEventListener('input', (e) => {
    searchQuery = e.target.value;
    renderList(root);
  });
  root.querySelector('#lib-new').addEventListener('click', () => startNewNote(root));

  renderTags(root);
  renderList(root);
  renderMain(root);
  renderRail(root);

  const list = root.querySelector('#lib-list');
  list.scrollTop = listTop;
  list.addEventListener('scroll', () => { listTop = list.scrollTop; }, { passive: true });

  unsubs.forEach(u => u());
  const here = () => root.firstElementChild?.classList.contains('three-pane');
  unsubs = [
    on('notes', () => { if (here()) { renderTags(root); renderList(root); renderMain(root); renderRail(root); } }),
    on('embedder', () => { if (here() && !editing) renderRail(root); }),
  ];
}

function visibleNotes() {
  let notes = state.notes;
  if (filterTag) notes = notes.filter(n => (n.tags || []).includes(filterTag));
  if (searchQuery.trim()) {
    const q = searchQuery.toLowerCase();
    notes = notes.filter(n => (n.title + ' ' + n.content + ' ' + (n.tags || []).join(' ')).toLowerCase().includes(q));
  }
  return notes;
}

function renderTags(root) {
  const wrap = root.querySelector('#lib-tags');
  const uses = (t) => state.notes.filter(n => (n.tags || []).includes(t)).length;
  const tags = allTags().map(t => ({ t, n: uses(t) })).sort((a, b) => b.n - a.n).map(x => x.t);
  const shown = allShown || tags.length <= 9 ? tags : tags.slice(0, 7);
  if (filterTag && !shown.includes(filterTag)) shown.push(filterTag);
  wrap.innerHTML = shown.map(t =>
    `<button class="chip ${filterTag === t ? 'chip-active' : ''}" data-tag="${escapeHtml(t)}">${escapeHtml(t)}</button>`
  ).join('') + (shown.length < tags.length ? '<button class="chip" id="lib-more-tags">More</button>' : '');
  wrap.querySelector('#lib-more-tags')?.addEventListener('click', () => { allShown = true; renderTags(root); });
  wrap.querySelectorAll('[data-tag]').forEach(b => b.addEventListener('click', () => {
    filterTag = filterTag === b.dataset.tag ? null : b.dataset.tag;
    renderTags(root); renderList(root);
  }));
}

function renderList(root) {
  const wrap = root.querySelector('#lib-list');
  const notes = visibleNotes();
  if (!notes.length) {
    wrap.innerHTML = `<div class="empty-hint">No notes match. ${filterTag ? 'Clear the tag or try' : 'Try'} another search.</div>`;
    return;
  }
  wrap.innerHTML = notes.map(n => `
    <button class="note-item ${n.id === state.selectedNoteId ? 'selected' : ''}" data-id="${escapeHtml(n.id)}" role="listitem">
      <span class="note-item-title">${escapeHtml(n.title)}</span>
      <span class="note-item-snippet">${escapeHtml(snippet(n, 90))}</span>
      <span class="note-item-meta">${(n.tags || []).slice(0, 3).map(t => `<span class="minitag">${escapeHtml(t)}</span>`).join('')}</span>
    </button>
  `).join('');
  wrap.querySelectorAll('.note-item').forEach(b => b.addEventListener('click', () => openNote(b.dataset.id)));
}

function renderMain(root) {
  const main = root.querySelector('#lib-main');
  const note = noteById(state.selectedNoteId);
  if (!note) {
    main.innerHTML = `<div class="empty-state">
      <h2>No note selected</h2>
      <p>Pick a note from the list, or write one. Notes stay in this browser.</p>
    </div>`;
    return;
  }
  if (editing) return renderEditor(main, root, note);

  const chunks = state.chunksByNote.get(note.id) || [];
  const cited = highlightChunkId ? chunks.find(c => c.chunkId === highlightChunkId) : null;
  main.innerHTML = `
    <div class="reader">
      <div class="reader-toolbar">
        <button class="btn btn-ghost btn-sm back" id="reader-back">All notes</button>
        <span class="mono dim">${escapeHtml(note.id)}${note.source ? ' · imported' : ''}</span>
        <span class="reader-actions">
          <button class="btn btn-ghost btn-sm" id="reader-edit">Edit</button>
          <button class="btn btn-ghost btn-sm" id="reader-delete" aria-label="Delete note">Delete</button>
        </span>
      </div>
      ${cited ? `
        <div class="cited-chunk" id="cited-chunk">
          <div class="cited-chunk-head mono">The passage [${escapeHtml(cited.chunkId)}]</div>
          <div class="cited-chunk-body">${renderMarkdown(cited.text)}</div>
        </div>` : ''}
      <article class="prose">${renderMarkdown(note.content)}</article>
      ${note.source ? `<div class="reader-source mono">From ${escapeHtml(note.source)}</div>` : ''}
    </div>
  `;
  main.querySelector('#reader-back').addEventListener('click', () => navigate('#/library'));
  main.querySelector('#reader-edit').addEventListener('click', () => { editing = true; renderMain(root); });
  main.querySelector('#reader-delete').addEventListener('click', () => confirmDelete(root, note));
  const citedEl = main.querySelector('#cited-chunk');
  if (citedEl) {
    citedEl.scrollIntoView({ block: 'start', behavior: 'auto' });
    setTimeout(() => citedEl.classList.add('cited-chunk-fade'), 1600);
  }
}

function renderEditor(main, root, note) {
  const isNew = !note.id;
  main.innerHTML = `
    <div class="editor">
      <div class="reader-toolbar">
        <span class="mono dim">${isNew ? 'New note' : escapeHtml(note.id)}</span>
        <span class="reader-actions">
          <button class="btn btn-ghost btn-sm" id="ed-cancel">Cancel</button>
          <button class="btn btn-primary btn-sm" id="ed-save">Save</button>
        </span>
      </div>
      <input id="ed-title" class="input input-title" placeholder="Title" value="${escapeHtml(note.title || '')}" aria-label="Note title" />
      <input id="ed-tags" class="input mono" placeholder="tags, comma separated" value="${escapeHtml((note.tags || []).join(', '))}" aria-label="Tags" />
      <textarea id="ed-content" class="input editor-textarea" placeholder="Write here. Markdown works, and # starts a heading." aria-label="Note content">${escapeHtml(note.content || '')}</textarea>
    </div>
  `;
  main.querySelector('#ed-cancel').addEventListener('click', () => {
    editing = false;
    if (isNew) { state.selectedNoteId = state.notes[0]?.id ?? null; root.firstElementChild.classList.remove('is-reading'); }
    renderMain(root); renderRail(root); renderList(root);
  });
  main.querySelector('#ed-save').addEventListener('click', () => {
    const title = main.querySelector('#ed-title').value.trim();
    const content = main.querySelector('#ed-content').value.trim();
    const tags = main.querySelector('#ed-tags').value.split(',').map(s => s.trim()).filter(Boolean);
    if (!title || !content) { toast('A note needs a title and some text.', { kind: 'warn' }); return; }
    editing = false;
    if (isNew) {
      const created = createNote({ title, tags, content });
      toast('Added to your notes and the map.', { kind: 'success' });
      openNote(created.id);
    } else {
      upsertNote({ ...note, title, tags, content });
      toast('Note saved.', { kind: 'success' });
    }
  });
}

function startNewNote(root) {
  state.selectedNoteId = null;
  editing = true;
  root.firstElementChild.classList.add('is-reading');
  const main = root.querySelector('#lib-main');
  root.querySelector('#lib-rail').innerHTML = '';
  renderEditor(main, root, { title: '', tags: [], content: '' });
}

function confirmDelete(root, note) {
  const body = el('div', {}, `<p class="dim" style="margin-bottom:12px">Delete <strong>${escapeHtml(note.title)}</strong>? This can't be undone.</p>`);
  const foot = el('div', { class: 'btn-row' });
  const cancel = el('button', { class: 'btn btn-ghost' }, 'Cancel');
  const ok = el('button', { class: 'btn btn-danger' }, 'Delete note');
  foot.append(cancel, ok);
  const m = openModal({ title: 'Delete note', body, footer: foot });
  cancel.addEventListener('click', m.close);
  ok.addEventListener('click', () => { m.close(); deleteNote(note.id); toast('Note deleted.', { kind: 'info' }); navigate('#/library'); });
}

function renderRail(root) {
  const rail = root.querySelector('#lib-rail');
  const note = noteById(state.selectedNoteId);
  if (!note) { rail.innerHTML = ''; return; }
  const chunks = state.chunksByNote.get(note.id) || [];

  const tagNeighbors = state.notes
    .filter(n => n.id !== note.id)
    .map(n => ({ n, shared: (n.tags || []).filter(t => (note.tags || []).includes(t)) }))
    .filter(x => x.shared.length > 0)
    .sort((a, b) => b.shared.length - a.shared.length)
    .slice(0, 5);

  let semanticNeighbors = [];
  const myVec = embedder.noteVec(note.id);
  if (myVec) {
    semanticNeighbors = state.notes
      .filter(n => n.id !== note.id)
      .map(n => ({ n, sim: cosine(myVec, embedder.noteVec(n.id) || new Float32Array(myVec.length)) }))
      .filter(x => x.sim > 0.3)
      .sort((a, b) => b.sim - a.sim)
      .slice(0, 5);
  }

  rail.innerHTML = `
    <section class="rail-section">
      <h3 class="rail-title">Closest in meaning</h3>
      ${myVec
        ? (semanticNeighbors.length
            ? semanticNeighbors.map(({ n, sim }) => `
              <button class="rail-link" data-id="${escapeHtml(n.id)}">
                <span>${escapeHtml(n.title)}</span>
                <span class="mono dim">${sim.toFixed(2)}</span>
              </button>`).join('')
            : '<div class="dim rail-empty">No other note is close.</div>')
        : `<div class="dim rail-empty">Ask something, or open the map, and Lumen compares this note with the others.</div>`}
    </section>
    <section class="rail-section">
      <h3 class="rail-title">Shares tags with</h3>
      ${tagNeighbors.length ? tagNeighbors.map(({ n, shared }) => `
        <button class="rail-link" data-id="${escapeHtml(n.id)}">
          <span>${escapeHtml(n.title)}</span>
          <span class="mono dim">${shared.length}</span>
        </button>`).join('') : '<div class="dim rail-empty">No other note has these tags.</div>'}
    </section>
    <section class="rail-section">
      <h3 class="rail-title">Passages</h3>
      <p class="rail-hint dim">Long notes are split into passages. An answer points to the passage it used.</p>
      ${chunks.map(c => `
        <button class="rail-chunk ${c.chunkId === highlightChunkId ? 'rail-chunk-active' : ''}" data-chunk="${escapeHtml(c.chunkId)}">
          <span class="mono">[${escapeHtml(c.chunkId)}]</span>
          <span class="dim">${escapeHtml(c.headingPath)}</span>
        </button>`).join('')}
    </section>
  `;
  rail.querySelectorAll('.rail-link').forEach(b => b.addEventListener('click', () => {
    openNote(b.dataset.id);
  }));
  rail.querySelectorAll('.rail-chunk').forEach(b => b.addEventListener('click', () => {
    highlightChunkId = b.dataset.chunk;
    renderMain(root); renderRail(root);
  }));
}

// Used by the other pages (citations, the map) to open a note at a chunk.
export function openNote(noteId, chunkId = null) {
  state.selectedNoteId = noteId;
  navigate(chunkId ? `#/library/${noteId}/${chunkId}` : `#/library/${noteId}`);
}
