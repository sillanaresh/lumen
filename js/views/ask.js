// views/ask.js: answers with citations, and the Evidence panel.
//
// The panel is the point of the product: for any answer you can see how it was
// found, every passage with its scores, the exact prompt that left the browser,
// and what it cost. The question itself runs in asking.js.

import { state, on, loadSettings, addFeedback, embedder } from '../store.js';
import { ask, stopAnswer, warmUp, SUGGESTIONS } from '../asking.js';
import { NO_ANSWER_THRESHOLD } from '../pipeline.js';
import { ERROR_HELP } from '../openrouter.js';
import { escapeHtml, renderMarkdown, scoreBar, toast, fmtMs } from '../ui.js';
import { openNote } from './library.js';
import { openSettings } from '../app.js';

let selectedId = null;   // the question shown in the Evidence panel
let unsubs = [];

export function render(root) {
  root.innerHTML = `
    <div class="ask-layout">
      <main class="ask-main">
        <div id="ask-thread" class="ask-thread" aria-live="polite"></div>
        <div class="ask-composer">
          <div class="ask-composer-inner">
            <textarea id="ask-input" rows="1" class="input ask-input" placeholder="Ask your notes…" aria-label="Ask a question"></textarea>
            <button id="ask-send" class="btn btn-primary">Ask</button>
          </div>
          <div class="ask-composer-hint dim">
            <span>Answers point to the passages they came from.</span>
            <span id="ask-mode-hint" class="mono"></span>
          </div>
        </div>
      </main>
      <aside class="pane pane-right ask-rail" id="ask-rail" aria-label="Evidence"></aside>
    </div>
  `;
  const input = root.querySelector('#ask-input');
  const send = () => {
    const q = input.value.trim();
    if (!q) return;
    input.value = '';
    autoGrow(input);
    ask(q);
  };
  root.querySelector('#ask-send').addEventListener('click', send);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
  });
  input.addEventListener('input', () => { autoGrow(input); warmUp(); });

  renderThread(root);
  renderRail(root);
  updateModeHint(root);

  unsubs.forEach(u => u());
  const here = () => root.firstElementChild?.classList.contains('ask-layout');
  unsubs = [
    on('ask', (rec) => { if (here()) { selectedId = rec.id; renderThread(root); renderRail(root); } }),
    on('answer', (rec) => { if (here()) showTokens(root, rec); }),
    on('embedder', () => { if (here()) showProgress(root); }),
  ];
}

const waiting = () => embedder.status === 'loading'
  ? `Getting the language model, 22 MB, only once. ${embedder.progress}%`
  : 'Reading your notes…';
function showProgress(root) {
  const line = root.querySelector('[data-waiting]');
  if (line) line.textContent = waiting();
}

function showTokens(root, rec) {
  const answerEl = root.querySelector(`[data-answer="${rec.id}"]`);
  if (answerEl) {
    answerEl.innerHTML = escapeHtml(rec.answer).replace(/\[([a-z][a-z0-9_]*\.\d+)\]/gi,
      '<span class="cite-inline mono">[$1]</span>') + '<span class="caret"></span>';
  }
}

function autoGrow(ta) {
  ta.style.height = 'auto';
  ta.style.height = Math.min(ta.scrollHeight, 140) + 'px';
}

function updateModeHint(root) {
  const hint = root.querySelector('#ask-mode-hint');
  if (!hint) return;
  const s = loadSettings();
  hint.textContent = s.apiKey ? s.model.split('/').pop() : '';
}

// ---------- Thread ----------
function renderThread(root) {
  const thread = root.querySelector('#ask-thread');
  if (!thread) return;
  if (!state.askHistory.length) {
    thread.innerHTML = `
      <div class="empty-state">
        <h2>Ask your notes something</h2>
        <p>You see which passages were found, how well each one matched, and the exact text a model would receive. If your notes don't cover it, Lumen says so.</p>
        <div class="suggest-row">
          ${SUGGESTIONS.map(q => `<button class="btn btn-ghost btn-sm suggest" data-q="${escapeHtml(q)}">${escapeHtml(q)}</button>`).join('')}
        </div>
      </div>`;
    thread.querySelectorAll('.suggest').forEach(b => b.addEventListener('click', () => ask(b.dataset.q)));
    return;
  }

  thread.innerHTML = state.askHistory.map(rec => qaCard(rec)).join('');
  wireThread(root, thread);
  thread.scrollTop = thread.scrollHeight;
  if (matchMedia('(max-width: 920px)').matches) thread.lastElementChild.scrollIntoView({ block: 'start' });
}

function qaCard(rec) {
  const sel = rec.id === selectedId;
  let body = '';
  switch (rec.status) {
    case 'retrieving':
      body = `<div class="dim"><span class="spinner"></span> <span data-waiting>${waiting()}</span></div>${rec.results.length ? '<p class="dim ask-meanwhile">Until then, the evidence is ranked by shared words.</p>' : ''}`;
      break;
    case 'streaming':
      body = `<div class="prose ask-answer" data-answer="${rec.id}"><span class="caret"></span></div>
              <button class="btn btn-ghost btn-sm" data-cancel="${rec.id}">Stop generating</button>`;
      break;
    case 'no-answer':
      body = `
        <div class="no-answer">
          <div class="no-answer-title">Your notes don't seem to cover this.</div>
          <p class="dim">The closest passage scored ${(rec.results[0]?.score ?? 0).toFixed(2)}, and Lumen needs ${NO_ANSWER_THRESHOLD[rec.mode].toFixed(2)} before it asks a model. So it won't make something up.</p>
          <div class="btn-row">
            <button class="btn btn-ghost btn-sm" data-evidence="${rec.id}">See what was searched</button>
            <button class="btn btn-ghost btn-sm" data-force="${rec.id}">Ask the model anyway</button>
          </div>
        </div>`;
      break;
    case 'retrieval-only':
      body = `
        <div class="retrieval-only">
          <p>The closest passages are in these notes:</p>
          <ol class="ask-found">${rec.results.slice(0, 3).map(r => `<li><button class="ask-link" data-open="${escapeHtml(r.chunk.chunkId)}">${escapeHtml(r.chunk.noteTitle)}</button></li>`).join('')}</ol>
          <p class="dim">To have a model write the answer from them, add a free OpenRouter key. It stays in this browser and goes only to OpenRouter.</p>
          <button class="btn btn-primary btn-sm" data-addkey="${rec.id}">Add a key</button>
        </div>`;
      break;
    case 'cancelled':
      body = `<div class="dim">Generation stopped.${rec.answer ? ' Partial answer:' : ''}</div>${rec.answer ? `<div class="prose ask-answer">${citeChips(renderMarkdown(rec.answer))}</div>` : ''}`;
      break;
    case 'error':
      body = `
        <div class="ask-error">
          <div class="ask-error-title">Couldn't generate an answer</div>
          <p class="dim">${escapeHtml(ERROR_HELP[rec.error?.kind] || String(rec.error?.message || 'Unknown error'))}</p>
          <div class="btn-row">
            <button class="btn btn-ghost btn-sm" data-retry="${rec.id}">Retry</button>
            ${rec.error?.kind === 'auth' ? `<button class="btn btn-ghost btn-sm" data-addkey="${rec.id}">Open Settings</button>` : ''}
          </div>
        </div>`;
      break;
    default: { // done
      const sources = rec.citations.map(id => {
        const c = state.chunks.find(x => x.chunkId === id);
        return c ? `<button class="cite-chip" data-open="${escapeHtml(id)}">[${escapeHtml(id)}] ${escapeHtml(c.noteTitle)}</button>` : '';
      }).join('');
      body = `
        <div class="prose ask-answer">${citeChips(renderMarkdown(rec.answer))}</div>
        ${sources ? `<div class="source-row"><span class="dim mono">sources</span>${sources}</div>` : ''}
        <div class="feedback-row">
          <span class="dim">Useful?</span>
          <button class="btn btn-ghost btn-xs" data-fb="up" data-id="${rec.id}" aria-label="Thumbs up">Yes</button>
          <button class="btn btn-ghost btn-xs" data-fb="down" data-id="${rec.id}" aria-label="Thumbs down">No</button>
          <span class="dim" data-fbstatus="${rec.id}">${rec.feedback ? 'Saved in this browser. Thank you.' : ''}</span>
        </div>`;
    }
  }
  return `
    <article class="qa-card ${sel ? 'qa-selected' : ''}" data-card="${rec.id}">
      <header class="qa-head">
        <div class="qa-q">${escapeHtml(rec.question)}</div>
        <button class="evidence-btn mono ${sel ? 'evidence-btn-on' : ''}" data-evidence="${rec.id}"
          title="Show how this answer was made">Evidence</button>
      </header>
      <div class="qa-body">${body}</div>
    </article>`;
}

function citeChips(html) {
  return html.replace(/\[([a-z][a-z0-9_]*\.\d+)\]/gi, (m, id) => {
    const c = state.chunks.find(x => x.chunkId.toLowerCase() === id.toLowerCase());
    return c ? `<button class="cite-chip" data-open="${escapeHtml(c.chunkId)}" title="${escapeHtml(c.noteTitle + ' › ' + c.headingPath)}">[${escapeHtml(c.chunkId)}]</button>` : m;
  });
}

function wireThread(root, thread) {
  thread.querySelectorAll('[data-open]').forEach(b => b.addEventListener('click', () => {
    const id = b.dataset.open;
    openNote(id.split('.')[0], id);
  }));
  thread.querySelectorAll('[data-evidence]').forEach(b => b.addEventListener('click', () => {
    selectedId = b.dataset.evidence;
    renderThread(root); renderRail(root);
  }));
  thread.querySelectorAll('[data-force]').forEach(b => b.addEventListener('click', () => {
    const rec = state.askHistory.find(r => r.id === b.dataset.force);
    state.askHistory = state.askHistory.filter(r => r.id !== rec.id);
    ask(rec.question, { force: true });
  }));
  thread.querySelectorAll('[data-retry]').forEach(b => b.addEventListener('click', () => {
    const rec = state.askHistory.find(r => r.id === b.dataset.retry);
    state.askHistory = state.askHistory.filter(r => r.id !== rec.id);
    ask(rec.question);
  }));
  thread.querySelectorAll('[data-addkey]').forEach(b => b.addEventListener('click', () => openSettings()));
  thread.querySelectorAll('[data-cancel]').forEach(b => b.addEventListener('click', () => stopAnswer()));
  thread.querySelectorAll('[data-fb]').forEach(b => b.addEventListener('click', () => {
    const rec = state.askHistory.find(r => r.id === b.dataset.id);
    if (!rec || rec.feedback) return;
    rec.feedback = b.dataset.fb;
    addFeedback({ type: 'answer', question: rec.question, verdict: b.dataset.fb, mode: rec.mode, citations: rec.citations });
    const s = thread.querySelector(`[data-fbstatus="${rec.id}"]`);
    if (s) s.textContent = 'Saved in this browser. Thank you.';
  }));
}

// ---------- Evidence rail ----------
function renderRail(root) {
  const rail = root.querySelector('#ask-rail');
  if (!rail) return;
  const rec = state.askHistory.find(r => r.id === selectedId) || state.askHistory.at(-1);
  rail.classList.toggle('is-empty', !rec);
  if (!rec) {
    rail.innerHTML = `
      <section class="rail-section">
        <h3 class="rail-title">Evidence</h3>
        <p class="dim rail-empty">Ask something, and this panel shows the passages that were found, their scores, the exact prompt and the cost.</p>
      </section>`;
    return;
  }
  const s = loadSettings();
  const chunkRows = rec.results.map((r, i) => {
    const label = rec.relevance[r.chunk.chunkId];
    return `
    <div class="ev-chunk">
      <div class="ev-chunk-top">
        <span class="mono dim">#${i + 1}</span>
        <button class="ev-chunk-link" data-open="${escapeHtml(r.chunk.chunkId)}">[${escapeHtml(r.chunk.chunkId)}] ${escapeHtml(r.chunk.noteTitle)}</button>
      </div>
            <div class="ev-score">
        ${scoreBar(r.score)}
        <span class="mono">${r.score.toFixed(2)}</span>
        <span class="mono dim">${r.semantic != null ? `meaning ${r.semantic.toFixed(2)} · ` : ''}words ${r.lexical.toFixed(2)}</span>
      </div>
      <div class="ev-relevance">
        <span class="dim">relevant?</span>
        <button class="btn btn-ghost btn-xs ${label === true ? 'btn-on' : ''}" data-rel="1" data-chunk="${escapeHtml(r.chunk.chunkId)}">yes</button>
        <button class="btn btn-ghost btn-xs ${label === false ? 'btn-on' : ''}" data-rel="0" data-chunk="${escapeHtml(r.chunk.chunkId)}">no</button>
      </div>
    </div>`;
  }).join('');

  const genStatus = {
    'done': `model <span class="mono">${escapeHtml(s.model || '')}</span> · ~${rec.outputTokens ?? '?'} output tokens · ${fmtMs(rec.timings.genMs)} · est. cost $0.00 (free tier)`,
    'streaming': 'streaming…',
    'retrieval-only': 'Not run, because there is no API key.',
    'no-answer': 'Not run, because the notes don\'t cover the question.',
    'cancelled': 'stopped by you',
    'error': `Failed: ${escapeHtml(rec.error?.kind || 'error')}`,
    'retrieving': '…',
  }[rec.status] || '';

  rail.innerHTML = `
    <section class="rail-section">
      <h3 class="rail-title">Evidence</h3>
      <div class="ev-q dim">“${escapeHtml(rec.question)}”</div>
    </section>
    <section class="rail-section">
      <div class="ev-step"><span class="ev-step-n mono">1</span> Turn the question into numbers</div>
      <div class="ev-meta dim">${rec.mode === 'semantic'
        ? `${escapeHtml(embedder.current().short)} · ${embedder.current().dims}d · in this browser · ${fmtMs(rec.timings.embedMs)}`
        : rec.status === 'retrieving' ? 'waiting for the language model' : 'skipped, because the language model could not load'}</div>
    </section>
    <section class="rail-section">
      <div class="ev-step"><span class="ev-step-n mono">2</span> Find the closest passages</div>
      <div class="ev-meta dim">${rec.mode === 'semantic' ? 'score = 0.72 × meaning + 0.28 × shared words' : 'score = shared words only'} · ${fmtMs(rec.timings.retrieveMs)}</div>
      ${chunkRows || '<div class="dim rail-empty">Nothing scored above zero.</div>'}
    </section>
    <section class="rail-section">
      <div class="ev-step"><span class="ev-step-n mono">3</span> Build the prompt</div>
      <div class="ev-meta dim">about ${rec.prompt?.inputTokens.toLocaleString() ?? '?'} tokens</div>
      <details class="ev-prompt">
        <summary class="mono">${rec.status === 'retrieval-only' || rec.status === 'no-answer' ? 'Read the exact prompt that would be sent' : 'Read the exact prompt that was sent'}</summary>
        <pre>${escapeHtml((rec.prompt?.system || '') + '\n\n' + (rec.prompt?.user || ''))}</pre>
      </details>
    </section>
    <section class="rail-section">
      <div class="ev-step"><span class="ev-step-n mono">4</span> Write the answer</div>
      <div class="ev-meta dim">${genStatus}</div>
    </section>
    <div class="rail-foot dim">Steps 1 to 3 never leave this browser. Step 4 sends only the prompt above, with your key, straight to OpenRouter.</div>
  `;
  rail.querySelectorAll('[data-open]').forEach(b => b.addEventListener('click', () => {
    const id = b.dataset.open;
    openNote(id.split('.')[0], id);
  }));
  rail.querySelectorAll('[data-rel]').forEach(b => b.addEventListener('click', () => {
    const val = b.dataset.rel === '1';
    rec.relevance[b.dataset.chunk] = val;
    addFeedback({ type: 'citation', question: rec.question, chunkId: b.dataset.chunk, relevant: val, mode: rec.mode });
    toast('Saved in this browser. You can export your labels in Settings.', { kind: 'success', timeout: 2200 });
    renderRail(root);
  }));
}
