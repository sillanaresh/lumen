// app.js: the shell. Routing, top bar, command palette, settings, import.

import { initWorkspace, state, on, embedder, loadSettings, saveSettings, loadFeedback,
         createNote, duplicateOf, resetWorkspace,
         FALLBACK_MODELS, fetchModelCatalog, DEFAULT_MODEL, EMBEDDERS, idbCount } from './store.js';
import { stripMarkdown } from './pipeline.js';
import { testKey } from './openrouter.js';
import { el, escapeHtml, snippet, toast, openModal, download } from './ui.js';
import * as library from './views/library.js';
import * as graph from './views/graph.js';
import * as ask from './views/ask.js';
import * as lab from './views/lab.js';
import * as about from './views/about.js';

const ROUTES = {
  graph: { title: 'Map', render: graph.render },
  library: { title: 'Library', render: library.render },
  ask: { title: 'Ask', render: ask.render },
  lab: { title: 'Eval Lab', render: lab.render },
  about: { title: 'About', render: about.render },
};

let currentRoute = null;

export function navigate(hash) {
  if (location.hash === hash) route();
  else location.hash = hash;
}

function parseHash() {
  const h = location.hash.replace(/^#\/?/, '').split('?')[0]; // tolerate ?flags like auto=retrieval
  // legacy deep links from v0.x
  if (h === 'eval' || h === 'quality') return { name: 'lab', parts: [] };
  if (h === 'app' || h === '') return { name: 'graph', parts: [] };
  const parts = h.split('/').filter(Boolean);
  return { name: ROUTES[parts[0]] ? parts[0] : 'graph', parts: parts.slice(1) };
}

function route() {
  const { name, parts } = parseHash();
  const changedView = currentRoute !== name;
  currentRoute = name;
  const rootEl = document.getElementById('view-root');
  const params = {};
  if (name === 'library') {
    if (parts[0]) params.noteId = parts[0];
    if (parts[1]) params.chunk = parts[1];
  }
  ROUTES[name].render(rootEl, params);
  if (changedView) rootEl.scrollTop = 0;
  document.querySelectorAll('[data-nav]').forEach(b =>
    b.classList.toggle('nav-active', b.dataset.nav === name));
  const viewLabel = document.getElementById('topbar-view');
  if (viewLabel) viewLabel.textContent = ROUTES[name].title;
  document.title = name === 'graph' ? 'Lumen: notes that show their work' : `${ROUTES[name].title} · Lumen`;
}

// ---------- Theme ----------
const THEME_KEY = 'lumen2.theme';
const ICON_SUN = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
const ICON_MOON = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';

function currentTheme() {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem(THEME_KEY, theme); } catch { /* private mode */ }
  document.querySelector('meta[name="theme-color"]').content = theme === 'dark' ? '#0b0d13' : '#f5f3ee';
  const next = theme === 'dark' ? 'light' : 'dark';
  document.querySelectorAll('.theme-toggle-btn').forEach(btn => {
    btn.innerHTML = theme === 'dark' ? ICON_SUN : ICON_MOON;
    btn.title = `Switch to ${next} mode`;
    btn.setAttribute('aria-label', `Switch to ${next} mode`);
  });
}

// ---------- AI status pill ----------
function renderAiPill() {
  const pill = document.getElementById('ai-pill');
  if (!pill) return;
  // Only worth saying while it downloads, or when it could not.
  pill.hidden = embedder.status !== 'loading' && embedder.status !== 'error';
  if (pill.hidden) return;
  const failed = embedder.status === 'error';
  const label = failed ? 'Language model failed. Try again' : `Language model ${embedder.progress}%`;
  pill.className = `ai-pill ${failed ? 'ai-error' : 'ai-loading'}`;
  pill.disabled = !failed;
  pill.innerHTML = `<span class="ai-dot"></span>${escapeHtml(label)}`;
}

// ---------- Settings ----------
export function openSettings() {
  const s = loadSettings();
  const body = el('div', { class: 'settings' });
  body.innerHTML = `
    <section class="set-section">
      <h3 class="rail-title">OpenRouter API key <span class="dim">· optional</span></h3>
      <div class="set-key-row">
        <input id="set-key" type="password" class="input mono" placeholder="sk-or-…" value="${escapeHtml(s.apiKey || '')}" autocomplete="off" />
        <button id="set-key-show" class="btn btn-ghost btn-sm" aria-label="Show or hide key">Show</button>
        <button id="set-key-test" class="btn btn-ghost btn-sm">Test key</button>
      </div>
      <p class="dim set-hint" id="set-key-status">Only a written answer needs a key. Finding the passages, the map and the Eval Lab's search tests work without one. The key is stored in this browser and sent only to OpenRouter.
        <a href="https://openrouter.ai/keys" target="_blank" rel="noopener">Get a free key</a></p>
    </section>
    <section class="set-section">
      <h3 class="rail-title">Model</h3>
      <select id="set-model" class="input"></select>
      <input id="set-model-custom" class="input mono" placeholder="vendor/model-id" value="" hidden style="margin-top:8px" />
      <p class="dim set-hint" id="set-model-hint">Free models cost nothing and have a daily limit. With credits on your key, pick Custom and paste any model ID from
        <a href="https://openrouter.ai/models" target="_blank" rel="noopener">openrouter.ai/models</a>.</p>
    </section>
    <section class="set-section">
      <h3 class="rail-title">Language model for finding passages</h3>
      <select id="set-embedder" class="input">
        ${EMBEDDERS.map(e => `<option value="${escapeHtml(e.id)}" ${e.id === s.embedder ? 'selected' : ''}>${escapeHtml(e.label)}</option>`).join('')}
      </select>
      <p class="dim set-hint">It turns notes and questions into numbers, so they can be compared by meaning. It runs in this browser and is downloaded once.
      Each saved run in the Eval Lab says which model it used, so you can compare them there before you switch.</p>
    </section>
    <section class="set-section">
      <h3 class="rail-title">What leaves your device</h3>
      <ul class="set-privacy dim">
        <li><strong>Asking with a key</strong> sends your question and the passages in Evidence to OpenRouter.</li>
        <li><strong>Importing a web page</strong> sends its address to r.jina.ai, which returns a readable copy.</li>
        <li><strong>Sending feedback</strong> opens a GitHub draft that you read before you post it.</li>
        <li><strong>Opening this window</strong> fetches OpenRouter's public list of models. Nothing about you or your notes is sent.</li>
        <li>Your notes, PDFs, test runs, feedback and key stay in this browser.</li>
      </ul>
    </section>
    <section class="set-section">
      <h3 class="rail-title">Feedback <span class="dim" id="set-fb-count"></span></h3>
      <p class="dim set-hint">Your ratings are kept in this browser. Nothing is sent by itself.</p>
      <div class="btn-row">
        <button id="set-fb-export" class="btn btn-ghost btn-sm">Export JSON</button>
        <button id="set-fb-send" class="btn btn-ghost btn-sm">Send on GitHub</button>
      </div>
    </section>
    <section class="set-section">
      <h3 class="rail-title">Local data</h3>
      <div class="btn-row">
        <button id="set-clear-cache" class="btn btn-ghost btn-sm">Clear saved vectors (<span id="set-cache-count">…</span>)</button>
        <button id="set-reset" class="btn btn-danger btn-sm">Reset workspace…</button>
      </div>
      <p class="dim set-hint">Reset brings back the 12 sample notes and deletes your own notes and questions. Test runs are kept.</p>
    </section>
  `;
  const foot = el('div', { class: 'btn-row' });
  const cancel = el('button', { class: 'btn btn-ghost' }, 'Cancel');
  const save = el('button', { class: 'btn btn-primary' }, 'Save');
  foot.append(cancel, save);
  const m = openModal({ title: 'Settings', body, footer: foot });

  idbCount('embeddings').then(n => { const c = body.querySelector('#set-cache-count'); if (c) c.textContent = n; }).catch(() => {});
  const fb = loadFeedback();
  body.querySelector('#set-fb-count').textContent = `· ${fb.length} item${fb.length === 1 ? '' : 's'}`;

  // Model picker: live free catalog (fallback list offline) + custom ID.
  const modelSel = body.querySelector('#set-model');
  const modelCustom = body.querySelector('#set-model-custom');
  const modelHint = body.querySelector('#set-model-hint');
  const fillModels = (models, live) => {
    const known = models.some(m => m.id === s.model);
    modelSel.innerHTML = `
      <optgroup label="Free on OpenRouter${live ? ` · ${models.length} models, live` : ' · offline fallback list'}">
        ${models.map(m => `<option value="${escapeHtml(m.id)}" ${m.id === s.model ? 'selected' : ''}>${escapeHtml(m.name)}${m.id === DEFAULT_MODEL ? ', recommended' : ''}</option>`).join('')}
      </optgroup>
      <optgroup label="Bring your own credits">
        <option value="__custom" ${known ? '' : 'selected'}>Custom model ID…</option>
      </optgroup>`;
    modelCustom.hidden = known;
    if (!known) modelCustom.value = s.model;
  };
  fillModels(FALLBACK_MODELS, false);
  fetchModelCatalog().then(models => {
    if (models && document.body.contains(modelSel)) fillModels(models, true);
    else if (!models && modelHint) modelHint.insertAdjacentHTML('afterbegin',
      '<span class="warn-text">Couldn\'t reach OpenRouter\'s list, so this is a short one. </span>');
  });
  modelSel.addEventListener('change', () => {
    modelCustom.hidden = modelSel.value !== '__custom';
    if (!modelCustom.hidden) modelCustom.focus();
  });

  body.querySelector('#set-key-show').addEventListener('click', (e) => {
    const input = body.querySelector('#set-key');
    const showing = input.type === 'text';
    input.type = showing ? 'password' : 'text';
    e.currentTarget.textContent = showing ? 'show' : 'hide';
  });
  body.querySelector('#set-key-test').addEventListener('click', async () => {
    const key = body.querySelector('#set-key').value.trim();
    const status = body.querySelector('#set-key-status');
    if (!key) { status.textContent = 'Enter a key first.'; return; }
    status.textContent = 'Testing…';
    const res = await testKey(key).catch(() => ({ ok: false, reason: 'Network error reaching OpenRouter.' }));
    status.textContent = res.ok ? '✓ Key works.' : `✗ ${res.reason}`;
  });
  body.querySelector('#set-fb-export').addEventListener('click', () => {
    download(`lumen-feedback-${new Date().toISOString().slice(0, 10)}.json`, { exportedAt: new Date().toISOString(), feedback: loadFeedback() });
  });
  body.querySelector('#set-fb-send').addEventListener('click', () => {
    const payload = JSON.stringify(loadFeedback(), null, 1).slice(0, 5500); // API keys never touch feedback records
    const url = `https://github.com/sillanaresh/lumen/issues/new?title=${encodeURIComponent('Lumen feedback')}&body=${encodeURIComponent('```json\n' + payload + '\n```')}`;
    window.open(url, '_blank', 'noopener');
    toast('Opened a GitHub draft. You see everything before you post it.', { kind: 'info' });
  });
  body.querySelector('#set-clear-cache').addEventListener('click', async () => {
    await embedder.clearCache();
    toast('Saved vectors cleared. They are made again when they are needed.', { kind: 'success' });
    idbCount('embeddings').then(n => { const c = body.querySelector('#set-cache-count'); if (c) c.textContent = n; }).catch(() => {});
  });
  body.querySelector('#set-reset').addEventListener('click', () => {
    m.close();
    confirmReset();
  });
  cancel.addEventListener('click', m.close);
  save.addEventListener('click', () => {
    const picked = modelSel.value === '__custom' ? modelCustom.value.trim() : modelSel.value;
    const newEmbedder = body.querySelector('#set-embedder').value;
    const embedderChanged = newEmbedder !== s.embedder;
    saveSettings({ ...s, apiKey: body.querySelector('#set-key').value.trim(), model: picked || DEFAULT_MODEL, embedder: newEmbedder });
    if (embedderChanged) {
      embedder.reset();
      toast(`Switched to ${EMBEDDERS.find(e => e.id === newEmbedder)?.short}. It downloads when you next ask something.`, { kind: 'success', timeout: 5000 });
    } else {
      toast('Settings saved in this browser.', { kind: 'success' });
    }
    m.close();
    route(); // refresh hints (e.g., ask composer model hint)
  });
}

function confirmReset() {
  const body = el('div');
  body.innerHTML = `
    <p class="dim">This deletes your notes and ask history in this browser and brings back the 12 sample notes.
    Type <span class="mono">RESET</span> to confirm.</p>
    <input id="reset-confirm" class="input mono" placeholder="RESET" autocomplete="off" />`;
  const foot = el('div', { class: 'btn-row' });
  const cancel = el('button', { class: 'btn btn-ghost' }, 'Cancel');
  const ok = el('button', { class: 'btn btn-danger', disabled: true }, 'Reset workspace');
  foot.append(cancel, ok);
  const m = openModal({ title: 'Reset workspace', body, footer: foot });
  body.querySelector('#reset-confirm').addEventListener('input', (e) => {
    ok.disabled = e.target.value.trim() !== 'RESET';
  });
  cancel.addEventListener('click', m.close);
  ok.addEventListener('click', () => {
    m.close();
    resetWorkspace();
    toast('The 12 sample notes are back.', { kind: 'success' });
    route();
  });
}

// ---------- Import (PDF / URL) ----------
// pdf.js v4+ ships only as an ES module — loaded lazily, once, on first PDF.
let pdfjsPromise = null;
function loadPdfJs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.0.379/pdf.min.mjs')
      .then(mod => {
        mod.GlobalWorkerOptions.workerSrc =
          'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.0.379/pdf.worker.min.mjs';
        return mod;
      })
      .catch(err => { pdfjsPromise = null; throw err; });
  }
  return pdfjsPromise;
}
function openImport() {
  const body = el('div');
  body.innerHTML = `
    <div class="seg" role="tablist">
      <button class="seg-btn seg-active" id="imp-tab-pdf" role="tab">PDF file</button>
      <button class="seg-btn" id="imp-tab-url" role="tab">Web URL</button>
    </div>
    <div id="imp-pdf" class="imp-pane">
      <label id="imp-drop" class="dropzone" for="imp-file">
        <div>Drop a PDF here, or click to choose</div>
        <div class="dim">It is read in your browser and never uploaded.</div>
        <input id="imp-file" type="file" accept="application/pdf,.pdf" hidden />
      </label>
    </div>
    <div id="imp-url" class="imp-pane" hidden>
      <div class="set-key-row">
        <input id="imp-url-input" type="url" class="input mono" placeholder="https://example.com/article" />
        <button id="imp-fetch" class="btn btn-primary btn-sm">Fetch</button>
      </div>
      <p class="dim set-hint">r.jina.ai, a public reader, fetches the page and returns its text. Only the address leaves your browser.</p>
    </div>
    <div id="imp-status" class="dim" hidden></div>
    <div id="imp-review" hidden>
      <input id="imp-title" class="input input-title" placeholder="Title" aria-label="Title" />
      <input id="imp-tags" class="input mono" placeholder="tags, comma separated" aria-label="Tags" />
      <textarea id="imp-content" class="input editor-textarea" style="height:180px" aria-label="Extracted content"></textarea>
      <p class="dim set-hint" id="imp-stats"></p>
    </div>`;
  const foot = el('div', { class: 'btn-row' });
  const cancel = el('button', { class: 'btn btn-ghost' }, 'Cancel');
  const save = el('button', { class: 'btn btn-primary', hidden: true }, 'Add to workspace');
  foot.append(cancel, save);
  const m = openModal({ title: 'Import', body, footer: foot, wide: true });
  cancel.addEventListener('click', m.close);

  const status = body.querySelector('#imp-status');
  const review = body.querySelector('#imp-review');
  const setStatus = (msg, isError = false) => {
    status.hidden = !msg;
    status.textContent = msg || '';
    status.className = isError ? 'warn-text' : 'dim';
  };
  const showReview = ({ title, content, source }) => {
    review.hidden = false;
    save.hidden = false;
    body.querySelector('#imp-title').value = title;
    body.querySelector('#imp-content').value = content;
    body.querySelector('#imp-stats').textContent = `${content.length.toLocaleString()} characters. You can edit them before you save.`;
    save.onclick = () => {
      const t = body.querySelector('#imp-title').value.trim();
      const c = body.querySelector('#imp-content').value.trim();
      const tags = body.querySelector('#imp-tags').value.split(',').map(x => x.trim()).filter(Boolean);
      if (!t || !c) { setStatus('Title and content are required.', true); return; }
      const dupe = duplicateOf(c);
      if (dupe) {
        setStatus(`Looks like you already imported this ("${dupe.title}"). Edit the content to import anyway.`, true);
        return;
      }
      const note = createNote({ title: t, tags: tags.length ? tags : ['imported'], content: c, source });
      m.close();
      toast('Added to your notes and the map.', { kind: 'success', actionLabel: 'Open note', onAction: () => navigate(`#/library/${note.id}`) });
    };
  };

  // tabs
  const tabPdf = body.querySelector('#imp-tab-pdf');
  const tabUrl = body.querySelector('#imp-tab-url');
  const paneP = body.querySelector('#imp-pdf');
  const paneU = body.querySelector('#imp-url');
  const setTab = (pdf) => {
    tabPdf.classList.toggle('seg-active', pdf);
    tabUrl.classList.toggle('seg-active', !pdf);
    paneP.hidden = !pdf; paneU.hidden = pdf;
  };
  tabPdf.addEventListener('click', () => setTab(true));
  tabUrl.addEventListener('click', () => setTab(false));

  // PDF
  const drop = body.querySelector('#imp-drop');
  const file = body.querySelector('#imp-file');
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('dropzone-hot'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('dropzone-hot'));
  drop.addEventListener('drop', (e) => {
    e.preventDefault();
    drop.classList.remove('dropzone-hot');
    const f = e.dataTransfer.files?.[0];
    if (f) handlePdf(f);
  });
  file.addEventListener('change', () => file.files?.[0] && handlePdf(file.files[0]));

  const PDF_MAX_BYTES = 25 * 1024 * 1024;
  const PDF_MAX_PAGES = 60;
  const IMPORT_MAX_CHARS = 24000;

  async function handlePdf(f) {
    if (!/pdf$/i.test(f.name) && f.type !== 'application/pdf') { setStatus('That file is not a PDF.', true); return; }
    if (f.size > PDF_MAX_BYTES) {
      setStatus(`This PDF is ${(f.size / 1024 / 1024).toFixed(0)} MB, and the limit is 25 MB. Try splitting it or saving a smaller version.`, true);
      return;
    }
    if (f.size === 0) { setStatus('This file is empty (0 bytes).', true); return; }
    try {
      setStatus('Getting the PDF reader…');
      const pdfjs = await loadPdfJs();
      setStatus(`Reading ${f.name}…`);
      const buf = await f.arrayBuffer();
      const pdf = await pdfjs.getDocument({ data: buf }).promise;
      const pages = Math.min(pdf.numPages, PDF_MAX_PAGES);
      let text = '';
      for (let p = 1; p <= pages; p++) {
        setStatus(`Reading page ${p} of ${pages}…`);
        const page = await pdf.getPage(p);
        const content = await page.getTextContent();
        text += content.items.map(i => i.str).join(' ') + '\n\n';
      }
      text = text.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
      const truncated = text.length > IMPORT_MAX_CHARS;
      text = text.slice(0, IMPORT_MAX_CHARS);
      if (text.replace(/\s/g, '').length < 50) {
        setStatus("This PDF appears to be scanned pictures, with no text inside. Lumen can't read those yet.", true);
        return;
      }
      const notices = [];
      if (pdf.numPages > PDF_MAX_PAGES) notices.push(`first ${PDF_MAX_PAGES} of ${pdf.numPages} pages`);
      if (truncated) notices.push(`trimmed to ${IMPORT_MAX_CHARS.toLocaleString()} characters`);
      setStatus(notices.length ? `Imported the ${notices.join(', ')}. You can edit the text below.` : '');
      showReview({ title: f.name.replace(/\.pdf$/i, ''), content: text, source: `pdf:${f.name}` });
    } catch (err) {
      const name = err?.name || '';
      const msg = String(err?.message || err);
      if (name === 'PasswordException' || /password/i.test(msg)) {
        setStatus('This PDF is password-protected. Remove the password (print/export an unlocked copy) and retry.', true);
      } else if (name === 'InvalidPDFException' || /Invalid PDF/i.test(msg)) {
        setStatus("This file isn't a valid PDF. It may be damaged, or renamed from another format.", true);
      } else if (/import|fetch|network|Failed to/i.test(msg)) {
        setStatus('The PDF reader could not be downloaded. Check your connection and try again.', true);
      } else {
        setStatus(`Couldn't parse this PDF (${msg.slice(0, 80)}). Try another file.`, true);
      }
    }
  }

  // URL — fetched via r.jina.ai (a public reader that renders the page,
  // including JS-heavy sites like Medium, and returns clean markdown).
  body.querySelector('#imp-fetch').addEventListener('click', async () => {
    const url = body.querySelector('#imp-url-input').value.trim();
    if (!/^https?:\/\//i.test(url)) { setStatus('Enter a full http(s):// URL.', true); return; }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 25000);
    try {
      setStatus('Fetching a readable copy through r.jina.ai…');
      const resp = await fetch('https://r.jina.ai/' + url, { signal: ctrl.signal });
      if (resp.status === 404) throw Object.assign(new Error('the page was not found (404)'), { kind: 'target' });
      if (resp.status === 451 || resp.status === 403) throw Object.assign(new Error('the site refuses automated readers'), { kind: 'target' });
      if (!resp.ok) throw Object.assign(new Error(`reader responded ${resp.status}`), { kind: 'reader' });
      let text = (await resp.text()).trim();
      // Images can't be embedded — keep captions/alt text, drop the binaries.
      text = text
        .replace(/!\[([^\]]*)\]\([^)]+\)/g, (_, alt) => alt ? `(image: ${alt})` : '')
        .replace(/\n{3,}/g, '\n\n').trim();
      const truncated = text.length > IMPORT_MAX_CHARS;
      text = text.slice(0, IMPORT_MAX_CHARS);
      if (text.length < 80) {
        setStatus('The page returned almost no text. It may need a login, or be all pictures or video. Lumen can only import what anyone can see.', true);
        return;
      }
      if (text.length < 600 && /sign.?in|log.?in|subscribe|create.+account|enable javascript/i.test(text)) {
        setStatus('This looks like a login or paywall page, not the article. Try the public version, or paste the text into a new note.', true);
        return;
      }
      const firstHeading = text.match(/^Title:\s*(.+)$/m)?.[1] || text.match(/^#\s+(.+)$/m)?.[1];
      setStatus(truncated ? `A long page, cut to ${IMPORT_MAX_CHARS.toLocaleString()} characters. You can edit the text below.` : '');
      showReview({ title: (firstHeading || url.replace(/^https?:\/\//, '').slice(0, 60)).trim(), content: text, source: url });
    } catch (err) {
      if (err.name === 'AbortError') {
        setStatus('It took more than 25 seconds. Try again, or paste the text into a new note.', true);
      } else if (err.kind === 'target') {
        setStatus(`Couldn't import this page, because ${err.message}.`, true);
      } else {
        setStatus(`Couldn't reach the reader service (${String(err.message || err).slice(0, 80)}). Check your connection and retry.`, true);
      }
    } finally {
      clearTimeout(timer);
    }
  });
}

// ---------- Command palette ----------
function openPalette() {
  const body = el('div', { class: 'palette' });
  body.innerHTML = `
    <input id="pal-input" class="input palette-input" placeholder="Search notes or type a command" aria-label="Command palette" autocomplete="off" />
    <div id="pal-list" class="palette-list" role="listbox"></div>`;
  const m = openModal({ title: 'Search', body });
  const input = body.querySelector('#pal-input');
  const list = body.querySelector('#pal-list');
  let items = [];
  let active = 0;

  const COMMANDS = [
    { label: 'Go to Map', hint: 'view', run: () => navigate('#/graph') },
    { label: 'Go to Library', hint: 'view', run: () => navigate('#/library') },
    { label: 'Go to Ask', hint: 'view', run: () => navigate('#/ask') },
    { label: 'Go to Eval Lab', hint: 'view', run: () => navigate('#/lab') },
    { label: 'Go to About', hint: 'view', run: () => navigate('#/about') },
    { label: 'New note', hint: 'command', run: () => { navigate('#/library'); setTimeout(() => document.getElementById('lib-new')?.click(), 60); } },
    { label: 'Import PDF or URL', hint: 'command', run: openImport },
    { label: 'Run benchmark', hint: 'command', run: () => { navigate('#/lab'); setTimeout(() => document.getElementById('lab-run')?.click(), 120); } },
    { label: 'Settings', hint: 'command', run: openSettings },
  ];

  const compute = (q) => {
    const lq = q.toLowerCase().trim();
    const cmds = COMMANDS.filter(c => !lq || c.label.toLowerCase().includes(lq));
    const notes = !lq ? [] : state.notes
      .filter(n => (n.title + ' ' + stripMarkdown(n.content) + ' ' + (n.tags || []).join(' ')).toLowerCase().includes(lq))
      .slice(0, 6)
      .map(n => ({ label: n.title, hint: 'note', sub: snippet(n, 70), run: () => navigate(`#/library/${n.id}`) }));
    return [...notes, ...cmds].slice(0, 12);
  };

  const draw = () => {
    list.innerHTML = items.map((it, i) => `
      <button class="palette-item ${i === active ? 'palette-active' : ''}" data-i="${i}" role="option" ${i === active ? 'aria-selected="true"' : ''}>
        <span class="palette-label">${escapeHtml(it.label)}</span>
        ${it.sub ? `<span class="palette-sub dim">${escapeHtml(it.sub)}…</span>` : ''}
        <span class="mono dim palette-hint">${escapeHtml(it.hint)}</span>
      </button>`).join('') || '<div class="dim rail-empty">No matches.</div>';
    list.querySelectorAll('.palette-item').forEach(b => b.addEventListener('click', () => pick(Number(b.dataset.i))));
  };
  const pick = (i) => { const it = items[i]; if (it) { m.close(); it.run(); } };

  input.addEventListener('input', () => { items = compute(input.value); active = 0; draw(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); active = Math.min(items.length - 1, active + 1); draw(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); active = Math.max(0, active - 1); draw(); }
    else if (e.key === 'Enter') { e.preventDefault(); pick(active); }
  });
  items = compute('');
  draw();
}

// ---------- Boot ----------
function boot() {
  initWorkspace();
  embedder.prepare();

  const NAV_ICONS = {
    graph: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="5" cy="6" r="2.6"/><circle cx="19" cy="6" r="2.6"/><circle cx="12" cy="18" r="2.6"/><line x1="7" y1="7.6" x2="10.4" y2="15.8"/><line x1="17" y1="7.6" x2="13.6" y2="15.8"/><line x1="7.6" y1="6" x2="16.4" y2="6"/></svg>',
    library: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 4h16v16H4z" rx="2"/><line x1="8" y1="9" x2="16" y2="9"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>',
    ask: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>',
    lab: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19V5"/><path d="M4 19h16"/><rect x="7" y="11" width="3" height="5"/><rect x="12" y="7" width="3" height="9"/><rect x="17" y="9" width="3" height="7"/></svg>',
    about: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 16v-5"/><circle cx="12" cy="8.2" r="0.6" fill="currentColor"/></svg>',
  };
  const ICON_GEAR = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';
  const ICON_GITHUB = '<svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z"/></svg>';

  document.getElementById('sidebar').innerHTML = `
    <a class="brand" href="#/graph" title="Lumen">
      <span class="brand-dot"></span>
    </a>
    <nav class="side-nav" aria-label="Primary">
      ${Object.entries(ROUTES).map(([key, r]) => `
        <button data-nav="${key}" title="${escapeHtml(r.title)}">
          ${NAV_ICONS[key]}
          <span class="side-nav-label">${escapeHtml(r.title)}</span>
        </button>`).join('')}
    </nav>
    <div class="side-foot">
      <button class="icon-btn theme-toggle-btn"></button>
      <button id="settings-open" class="icon-btn" title="Settings" aria-label="Settings">${ICON_GEAR}</button>
      <a class="icon-btn" href="https://github.com/sillanaresh/lumen" target="_blank" rel="noopener" title="Source on GitHub" aria-label="GitHub">${ICON_GITHUB}</a>
    </div>`;

  document.getElementById('topbar').innerHTML = `
    <span class="topbar-title">
      <span class="brand-name">Lumen</span>
      <span id="topbar-view" class="topbar-view dim"></span>
    </span>
    <button id="palette-open" class="palette-trigger" aria-label="Search notes and commands">
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
      <span>Search your notes</span><kbd class="mono">⌘K</kbd>
    </button>
    <div class="topbar-right">
      <button id="import-open" class="btn btn-ghost btn-sm">Import</button>
      <button id="ai-pill" class="ai-pill" hidden></button>
      <button class="icon-btn theme-toggle-btn only-phone"></button>
      <button id="mobile-settings" class="icon-btn only-phone" title="Settings" aria-label="Settings">${ICON_GEAR}</button>
    </div>`;

  document.getElementById('settings-open').addEventListener('click', openSettings);
  document.getElementById('import-open').addEventListener('click', openImport);
  document.getElementById('palette-open').addEventListener('click', openPalette);
  document.getElementById('ai-pill').addEventListener('click', () => {
    embedder.ensureIndex().then(() => embedder.load())
      .catch(() => toast('The language model could not be downloaded. Search by words still works.', { kind: 'error' }));
  });
  // On a phone the pages move to the bottom, and settings and theme to the top.
  document.getElementById('mobile-nav').innerHTML = Object.entries(ROUTES)
    .map(([key, r]) => `<button data-nav="${key}">${NAV_ICONS[key]}<span>${key === 'lab' ? 'Lab' : r.title}</span></button>`).join('');
  document.getElementById('mobile-settings').addEventListener('click', openSettings);

  document.querySelectorAll('[data-nav]').forEach(b =>
    b.addEventListener('click', () => navigate(`#/${b.dataset.nav}`)));
  applyTheme(currentTheme());
  document.querySelectorAll('.theme-toggle-btn').forEach(b =>
    b.addEventListener('click', () => applyTheme(currentTheme() === 'dark' ? 'light' : 'dark')));

  on('embedder', renderAiPill);
  renderAiPill();

  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); }
  });

  window.addEventListener('hashchange', route);
  route();
}

boot();
