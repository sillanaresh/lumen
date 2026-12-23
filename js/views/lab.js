// views/lab.js: the Eval Lab.
//
// Three jobs: (1) run the benchmark against the SAME pipeline functions Ask
// uses: retrieval metrics always, generation metrics (citations, LLM-judged
// faithfulness, refusal behavior) when a key is present; (2) persist/compare
// runs; (3) the Benchmark Builder: draft cases for YOUR corpus with provenance
// gold labels, human-approved, or upload your own set.

import { state, on, corpusMatchesSeed, workspaceHash, resetWorkspace, embedder, loadSettings,
         idbAll, idbSet, idbDel, loadCustomBenchmark, saveCustomBenchmark, deleteCustomBenchmark,
         noteById } from '../store.js';
import { rankChunks, rankOfFirstGold, isNoAnswer, computeMetrics, computeGenMetrics,
         metricsMarkdownTable, buildPrompt, parseCitations, citationPrecision, isDecline,
         buildJudgePrompt, parseJudgeOutput, buildDraftPrompt, parseDraftOutput,
         validateBenchmark, estimateTokens } from '../pipeline.js';
import { chatOnce, AskError, ERROR_HELP } from '../openrouter.js';
import { escapeHtml, pct, fmtMs, toast, download, scoreBar, countUp, infoTip } from '../ui.js';
import { openNote } from './library.js';

let builtinBench = null;
let customBench = null;     // { version, corpus:'custom', workspaceHash, createdAt, cases }
let benchSource = 'builtin';
let running = false;
let cancelRequested = false;
let lastRun = null;
let compareSelection = new Set();
let caseFilter = 'all';
let drafts = null;          // builder drafts in progress

const CATEGORY = { 'single-hop': 'answered by one note', 'multi-hop': 'answered by several', 'no-answer': 'with no answer in the notes' };

const TRAP_POOL = [
  'What is the capital of Iceland?',
  'How do I rotate AWS access keys safely?',
  'What did the 2030 IPCC report conclude?',
  'What dosage of ibuprofen is safe for children?',
  'How do I dispute a credit card chargeback?',
  'Who won the most recent Champions League final?',
];

export function render(root) {
  root.innerHTML = `
    <div class="lab">
      <header class="lab-head">
        <div>
          <h1>Does it find the right note?</h1>
          <p class="dim lab-sub">58 questions with known answers, and 8 of them have no answer in the notes. The test runs the same code as
          the Ask page, in this browser. With an OpenRouter key it also checks the written answers.</p>
        </div>
        <div class="lab-controls">
          <label class="lab-control"><span>Questions ${infoTip('The built-in set has 58 questions written by hand for the 12 sample notes. You can also make a set for your own notes below, or upload one.')}</span>
            <select id="lab-bench" class="input input-sm">
              <option value="builtin">For the sample notes</option>
              <option value="custom" ${customBench ? '' : 'disabled'}>For your notes</option>
            </select>
          </label>
          <label class="lab-control"><span>Rank by ${infoTip('Shared words is instant and needs no download. Meaning and words is what the Ask page uses: 72% meaning and 28% shared words. It downloads the language model once, about 22 MB.', { wide: true })}</span>
            <select id="lab-mode" class="input input-sm">
              <option value="lexical">Shared words</option>
              <option value="semantic">Meaning and words</option>
            </select>
          </label>
          <label class="lab-control"><span>Passages ${infoTip('How many passages each question may bring back. The Ask page uses 5.')}</span>
            <select id="lab-topk" class="input input-sm">
              <option>3</option><option selected>5</option><option>8</option>
            </select>
          </label>
          <label class="lab-control lab-gen-toggle"><span>Written answers ${infoTip('Also writes an answer to each question with your OpenRouter key. Then it checks whether the citations point to the right notes, whether the answer sticks to the passages (a model scores this from 1 to 5), and whether the model declines the questions the notes do not answer.', { wide: true })}</span>
            <span class="lab-gen-row"><input type="checkbox" id="lab-gen" /> <span class="dim" id="lab-gen-hint"></span></span>
          </label>
          <button id="lab-run" class="btn btn-primary">Run the test</button>
        </div>
      </header>
      <div id="lab-corpus" class="lab-corpus"></div>
      <div id="lab-progress" class="lab-progress" hidden>
        <div class="lab-progress-bar"><div id="lab-progress-fill" class="lab-progress-fill"></div></div>
        <span id="lab-progress-text" class="mono dim"></span>
        <button id="lab-cancel" class="btn btn-ghost btn-sm">Cancel</button>
      </div>
      <div id="lab-metrics" class="metric-grid"></div>
      <div class="lab-columns">
        <section class="lab-cases">
          <div class="lab-cases-head">
            <h2 class="rail-title">Question by question</h2>
            <div class="seg">
              <button class="seg-btn ${caseFilter === 'all' ? 'seg-active' : ''}" data-filter="all">All</button>
              <button class="seg-btn ${caseFilter === 'miss' ? 'seg-active' : ''}" data-filter="miss">Not first</button>
              <button class="seg-btn ${caseFilter === 'no-answer' ? 'seg-active' : ''}" data-filter="no-answer">No answer</button>
            </div>
          </div>
          <div id="lab-rows"></div>
        </section>
        <aside class="lab-history">
          <h2 class="rail-title">Earlier runs</h2>
          <p class="rail-hint dim">Kept in this browser. Tick two to compare them.</p>
          <div id="lab-runs"></div>
          <div id="lab-compare"></div>
          <div class="btn-row">
            <button id="lab-export-json" class="btn btn-ghost btn-sm">Export JSON</button>
            <button id="lab-export-md" class="btn btn-ghost btn-sm">Export Markdown</button>
          </div>
          <div id="lab-builder"></div>
        </aside>
      </div>
      <pre id="results" hidden></pre>
    </div>
  `;

  root.querySelector('#lab-run').addEventListener('click', () => runBenchmark(root));
  root.querySelector('#lab-cancel').addEventListener('click', () => { cancelRequested = true; });
  root.querySelector('#lab-bench').addEventListener('change', (e) => { benchSource = e.target.value; renderCorpus(root); });
  root.querySelector('#lab-export-json').addEventListener('click', () => {
    if (!lastRun) return toast('Run the test first.', { kind: 'warn' });
    download(`lumen-eval-${lastRun.runId}.json`, lastRun);
  });
  root.querySelector('#lab-export-md').addEventListener('click', async () => {
    const runs = await savedRuns();
    if (!runs.length) return toast('Run the test first.', { kind: 'warn' });
    download('lumen-eval-results.md', metricsMarkdownTable(runs.slice(0, 10)), 'text/markdown');
  });
  root.querySelectorAll('[data-filter]').forEach(b => b.addEventListener('click', () => {
    caseFilter = b.dataset.filter;
    root.querySelectorAll('[data-filter]').forEach(x => x.classList.toggle('seg-active', x === b));
    renderRows(root);
  }));

  const s = loadSettings();
  const genBox = root.querySelector('#lab-gen');
  const genHint = root.querySelector('#lab-gen-hint');
  if (!s.apiKey) { genBox.disabled = true; genHint.textContent = 'needs a key'; }
  else genHint.textContent = s.model.split('/').pop().slice(0, 22);

  Promise.all([loadBuiltin(), loadCustomBenchmark()]).then(async ([, custom]) => {
    customBench = custom || null;
    if (!customBench && benchSource === 'custom') benchSource = 'builtin';
    const sel = root.querySelector('#lab-bench');
    sel.querySelector('[value="custom"]').disabled = !customBench;
    sel.value = benchSource;
    renderCorpus(root);
    renderBuilder(root);
    if (!lastRun) lastRun = (await savedRuns())[0] || null;
    renderMetrics(root); renderRows(root); renderHistory(root);
    // Headless hook: #/lab?auto=retrieval runs lexical metrics and exposes JSON.
    if (location.hash.includes('auto=retrieval') && !running) runBenchmark(root, { auto: true });
  }).catch(err => {
    root.querySelector('#lab-corpus').innerHTML =
      `<div class="callout callout-danger">Couldn't load <span class="mono">benchmark.json</span> (${escapeHtml(String(err.message || err))}). If you opened index.html as a file, serve the folder: <span class="mono">python3 -m http.server</span>.</div>`;
  });
}

async function loadBuiltin() {
  if (builtinBench) return builtinBench;
  const resp = await fetch('./benchmark.json');
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  builtinBench = await resp.json();
  return builtinBench;
}

function activeBench() { return benchSource === 'custom' && customBench ? customBench : builtinBench; }

async function savedRuns() {
  const runs = await idbAll('evalRuns').catch(() => []);
  return runs.sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)));
}

function renderCorpus(root) {
  const elc = root.querySelector('#lab-corpus');
  const bench = activeBench();
  if (!bench) { elc.innerHTML = ''; return; }
  const counts = bench.cases.reduce((acc, c) => { acc[c.category] = (acc[c.category] || 0) + 1; return acc; }, {});
  const isCustom = benchSource === 'custom';
  const drift = isCustom ? (customBench.workspaceHash !== workspaceHash()) : !corpusMatchesSeed();
  elc.innerHTML = `
    <div class="lab-corpus-line dim">
      ${bench.cases.length} questions: ${Object.entries(counts).map(([k, v]) => `${v} ${CATEGORY[k] || k}`).join(', ')}.${isCustom ? ` Made on ${new Date(customBench.createdAt).toLocaleDateString()}.` : ''}
    </div>
    ${drift ? `
      <div class="callout callout-warn">
        <span>${isCustom
          ? 'Your notes have changed since these questions were made, so the scores may not mean what they did.'
          : 'These questions are about the 12 sample notes, and yours are different, so the scores can\'t be compared. You can make a set for your own notes below.'}</span>
        ${isCustom ? '' : '<button id="lab-reset-corpus" class="btn btn-ghost btn-sm">Bring back the sample notes</button>'}
      </div>` : ''}
  `;
  elc.querySelector('#lab-reset-corpus')?.addEventListener('click', () => {
    resetWorkspace();
    toast('The 12 sample notes are back.', { kind: 'success' });
    renderCorpus(root);
  });
}

// ---------- Runner ----------
async function runBenchmark(root, { auto = false } = {}) {
  if (running) return;
  const bench = activeBench();
  if (!bench) return;
  const mode = auto ? 'lexical' : root.querySelector('#lab-mode').value;
  const topK = auto ? 5 : Number(root.querySelector('#lab-topk').value);
  const genWanted = !auto && root.querySelector('#lab-gen').checked;
  const settings = loadSettings();
  running = true;
  cancelRequested = false;
  const runBtn = root.querySelector('#lab-run');
  runBtn.disabled = true;
  const prog = root.querySelector('#lab-progress');
  const fill = root.querySelector('#lab-progress-fill');
  const text = root.querySelector('#lab-progress-text');
  prog.hidden = false;

  const wholeNoteChunks = state.notes.map(n => ({
    chunkId: `${n.id}.1`, noteId: n.id, noteTitle: n.title, ordinal: 1,
    headingPath: n.title, tags: n.tags || [], text: n.content, contentHash: 'wn-' + n.id,
  }));

  let getVec = null, embedQuery = null;
  if (mode === 'semantic') {
    try {
      text.textContent = 'Getting the language model…';
      const off = on('embedder', () => { if (embedder.status === 'loading') text.textContent = `Getting the language model ${embedder.progress}%`; });
      await embedder.load().finally(off);
      await embedder.ensureIndex((done, total) => { text.textContent = `Reading passage ${done} of ${total}`; });
      getVec = (c) => embedder.getVec(c);
      embedQuery = (q) => embedder.embed(q);
    } catch {
      toast('The language model could not load, so this run ranks by shared words.', { kind: 'error' });
    }
  }
  const effectiveMode = getVec ? 'semantic' : 'lexical';

  const perCase = [];
  let genFailures = 0;
  let genEnabled = genWanted;
  const abort = new AbortController();
  const cases = bench.cases;
  try {
    for (let i = 0; i < cases.length; i++) {
      if (cancelRequested) break;
      const c = cases[i];
      fill.style.width = `${Math.round(((i + 1) / cases.length) * 100)}%`;
      text.textContent = `Question ${i + 1} of ${cases.length}`;
      const t0 = performance.now();
      const queryVec = embedQuery ? await embedQuery(c.question) : null;
      const opts = { queryVec, getVec: queryVec ? getVec : null, topK };
      const results = rankChunks(c.question, state.chunks, opts);
      const baseline = rankChunks(c.question, wholeNoteChunks, { ...opts, getVec: null, queryVec: null });
      const latencyMs = performance.now() - t0;
      const row = {
        id: c.id,
        question: c.question,
        expected: c.expected || [],
        category: c.category,
        rubric: c.rubric || '',
        rank: rankOfFirstGold(results, c.expected),
        baselineRank: rankOfFirstGold(baseline, c.expected),
        noAnswerCorrect: (c.expected || []).length === 0 ? isNoAnswer(results, effectiveMode) : null,
        latencyMs,
        retrieved: results.slice(0, topK).map(r => ({
          chunkId: r.chunk.chunkId, noteId: r.chunk.noteId, headingPath: r.chunk.headingPath,
          score: r.score, lexical: r.lexical, semantic: r.semantic,
        })),
      };

      // ----- Generation phase (optional) -----
      if (genEnabled) {
        text.textContent = `Question ${i + 1} of ${cases.length}, writing`;
        try {
          const prompt = buildPrompt(c.question, results);
          const g0 = performance.now();
          const answer = await chatOnce({ apiKey: settings.apiKey, model: settings.model, messages: prompt.messages, signal: abort.signal });
          row.genMs = performance.now() - g0;
          row.answer = answer;
          row.outTokens = estimateTokens(answer);
          row.citations = parseCitations(answer);
          row.genDeclined = isDecline(answer);
          if (row.expected.length > 0) {
            row.citationPrecision = citationPrecision(row.citations, row.expected);
            if (!row.genDeclined) {
              text.textContent = `Question ${i + 1} of ${cases.length}, checking`;
              const jp = buildJudgePrompt(c.question, results, answer);
              let verdict = parseJudgeOutput(await chatOnce({ apiKey: settings.apiKey, model: settings.model, messages: jp.messages, signal: abort.signal, maxTokens: 300 }).catch(() => ''));
              if (!verdict) { // one retry, because judges return prose sometimes
                verdict = parseJudgeOutput(await chatOnce({ apiKey: settings.apiKey, model: settings.model, messages: jp.messages, signal: abort.signal, maxTokens: 300 }).catch(() => ''));
              }
              if (verdict) { row.faithfulness = verdict.score; row.judgeUnsupported = verdict.unsupported; }
              else row.judgeError = true;
            }
          }
          genFailures = 0;
        } catch (err) {
          if (err.name === 'AbortError') break;
          row.genError = err instanceof AskError ? err.kind : 'api';
          genFailures++;
          if (err instanceof AskError && (err.kind === 'auth' || err.kind === 'no-key')) {
            genEnabled = false;
            toast(`Written answers stopped. ${ERROR_HELP[err.kind]}`, { kind: 'error' });
          } else if (genFailures >= 3) {
            genEnabled = false;
            toast('Written answers stopped after 3 failures in a row, probably a rate limit. The search test goes on.', { kind: 'warn' });
          }
        }
      }
      perCase.push(row);
      await new Promise(r => setTimeout(r, genEnabled ? 250 : 0)); // breathe; be polite to free tiers
    }

    const metrics = computeMetrics(perCase);
    const genRows = perCase.filter(r => r.answer != null);
    if (genRows.length) metrics.gen = computeGenMetrics(genRows);
    const run = {
      runId: 'run_' + Date.now().toString(36),
      timestamp: new Date().toISOString(),
      incomplete: cancelRequested,
      config: {
        mode: effectiveMode, topK, chunking: 'chunked',
        benchmark: benchSource, cases: cases.length,
        embedder: effectiveMode === 'semantic' ? embedder.current().short : null,
        genModel: genRows.length ? settings.model : null,
        corpusMatchesSeed: corpusMatchesSeed(),
      },
      metrics,
      perCase,
    };
    lastRun = run;
    await idbSet('evalRuns', run.runId, run).catch(() => {});
    renderMetrics(root); renderRows(root); renderHistory(root);
    const pre = root.querySelector('#results');
    if (pre) pre.textContent = JSON.stringify({ config: run.config, metrics: run.metrics }, null, 2);
    if (!auto) {
      toast(cancelRequested
        ? 'Stopped. The questions so far are saved.'
        : `Done. The right note came first for ${pct(metrics.hit1)} of the questions.`,
        { kind: cancelRequested ? 'warn' : 'success' });
    }
  } finally {
    running = false;
    runBtn.disabled = false;
    prog.hidden = true;
  }
}

const runName = (r) => `${r.config.mode === 'semantic' ? `Meaning and words${r.config.embedder ? `, ${escapeHtml(r.config.embedder)}` : ''}` : 'Shared words'}${r.config.topK === 5 ? '' : `, ${r.config.topK} passages`}${r.config.benchmark === 'custom' ? ', your notes' : ''}`;

// ---------- Metric tiles ----------
function renderMetrics(root) {
  const grid = root.querySelector('#lab-metrics');
  if (!lastRun) {
    grid.innerHTML = `
      <div class="callout">
        Nothing has run in this browser yet. Ranking by shared words takes a few seconds and needs no key and no download.
      </div>`;
    return;
  }
  const m = lastRun.metrics;
  const tile = (value, label, sub = '') => `
    <div class="metric">
      <div class="metric-value">${value}</div>
      <div class="metric-label">${label}</div>
      ${sub ? `<div class="metric-sub dim">${sub}</div>` : ''}
    </div>`;
  let html =
    tile(pct(m.hit1), 'Right note first', 'Hit@1') +
    tile(pct(m.hit5), 'Right note in the top 5', `Hit@5, ${pct(m.baselineHit5)} for whole notes by words`) +
    tile(m.mrr.toFixed(2), 'How high it ranks', 'MRR, where 1 is always first') +
    tile(pct(m.noAnswerAccuracy), 'Declined correctly', `${m.noAnswer} questions with no answer`);
  if (m.gen) {
    html +=
      tile(m.gen.citationPrecision != null ? pct(m.gen.citationPrecision) : 'n/a', 'Citations that are right', 'they point to the right note') +
      tile(m.gen.faithfulness != null ? m.gen.faithfulness.toFixed(1) + '/5' : 'n/a', 'Sticks to the passages', `scored by a model${m.gen.judgeErrors ? `, ${m.gen.judgeErrors} unreadable scores left out` : ''}`) +
      tile(m.gen.genNoAnswerAccuracy != null ? pct(m.gen.genNoAnswerAccuracy) : 'n/a', 'Model declined correctly', 'questions with no answer');
  } else {
    html += tile(m.latencyP50 != null ? fmtMs(m.latencyP50) : 'n/a', 'Typical time to search', `slowest 5% took ${m.latencyP95 != null ? fmtMs(m.latencyP95) : 'n/a'} or more`);
  }
  html += `<div class="metric metric-note">
      <div class="metric-label">${runName(lastRun)}</div>
      <div class="metric-sub dim">${new Date(lastRun.timestamp).toLocaleString()}${lastRun.config.genModel ? `, answers by ${escapeHtml(lastRun.config.genModel.split('/').pop())}` : ''}${lastRun.incomplete ? ', <span class="warn-text">stopped early</span>' : ''}</div>
    </div>`;
  grid.innerHTML = html;
  grid.querySelectorAll('.metric-value').forEach(el => countUp(el));
}

// ---------- Per-case rows ----------
function renderRows(root) {
  const wrap = root.querySelector('#lab-rows');
  if (!lastRun) { wrap.innerHTML = ''; return; }
  let rows = lastRun.perCase;
  if (caseFilter === 'miss') rows = rows.filter(r => r.expected.length > 0 && r.rank !== 1);
  if (caseFilter === 'no-answer') rows = rows.filter(r => r.expected.length === 0);
  if (!rows.length) { wrap.innerHTML = '<div class="dim rail-empty">Nothing here, which is a good sign.</div>'; return; }

  wrap.innerHTML = rows.map(r => {
    const isNA = r.expected.length === 0;
    const status = isNA
      ? (r.noAnswerCorrect ? ['pass', 'declined'] : ['fail', 'should decline'])
      : (r.rank === 1 ? ['pass', 'first'] : r.rank ? ['warn', `number ${r.rank}`] : ['fail', 'not found']);
    return `
    <details class="case case-${status[0]}">
      <summary class="case-summary">
        <span class="mono dim">${escapeHtml(r.id)}</span>
        <span class="case-q">${escapeHtml(r.question)}</span>
        <span class="case-status">${status[1]}${r.faithfulness != null ? ` · ${r.faithfulness}/5` : ''}</span>
        <span class="dim">${escapeHtml({ 'single-hop': 'one note', 'multi-hop': 'several', 'no-answer': 'no answer' }[r.category] || r.category)}</span>
      </summary>
      <div class="case-detail">
        <div class="dim">${r.expected.length ? `The answer is in ${r.expected.map(id => escapeHtml(noteById(id)?.title || id)).join(' and ')}.` : 'The notes have no answer, so Lumen should decline.'}</div>
        ${r.rubric ? `<div class="dim">${escapeHtml(r.rubric)}</div>` : ''}
        <div class="case-retrieved">
          ${r.retrieved.map(x => `
            <div class="ev-score">
              <button class="cite-chip" data-open="${escapeHtml(x.chunkId)}">[${escapeHtml(x.chunkId)}]</button>
              ${scoreBar(x.score)}
              <span class="mono">${x.score.toFixed(2)}</span>
              <span class="dim">${escapeHtml(x.headingPath)}</span>
            </div>`).join('')}
        </div>
        ${r.answer != null ? `
          <div class="case-gen">
            <div class="dim">The written answer${r.genDeclined ? ', which declined' : ''}${r.citationPrecision != null ? `, with ${pct(r.citationPrecision)} of its citations right` : ''}${r.judgeError ? '. <span class="warn-text">Its score could not be read.</span>' : ''}</div>
            <div class="case-answer">${escapeHtml(r.answer.slice(0, 600))}${r.answer.length > 600 ? '…' : ''}</div>
            ${r.judgeUnsupported?.length ? `<div class="dim">Not in the passages: ${r.judgeUnsupported.map(escapeHtml).join(' · ')}</div>` : ''}
          </div>` : ''}
        ${r.genError ? `<div class="warn-text">The answer failed: ${escapeHtml(r.genError)}</div>` : ''}
      </div>
    </details>`;
  }).join('');
  wrap.querySelectorAll('[data-open]').forEach(b => b.addEventListener('click', (e) => {
    e.preventDefault();
    openNote(b.dataset.open.split('.')[0], b.dataset.open);
  }));
}

// ---------- History & compare ----------
async function renderHistory(root) {
  const wrap = root.querySelector('#lab-runs');
  const runs = await savedRuns();
  if (!runs.length) { wrap.innerHTML = '<div class="dim rail-empty">None yet.</div>'; return; }
  wrap.innerHTML = runs.slice(0, 12).map(r => `
    <div class="run-row ${lastRun?.runId === r.runId ? 'run-row-active' : ''}">
      <input type="checkbox" data-cmp="${escapeHtml(r.runId)}" ${compareSelection.has(r.runId) ? 'checked' : ''} aria-label="Select for compare" />
      <button class="run-load" data-load="${escapeHtml(r.runId)}">
        <span>${runName(r)}</span>
        <span class="dim">${new Date(r.timestamp).toLocaleString()}</span>
        <span class="dim">${pct(r.metrics.hit1)} first, ${pct(r.metrics.noAnswerAccuracy)} declined${r.incomplete ? ', stopped early' : ''}</span>
      </button>
      <button class="icon-btn" data-del="${escapeHtml(r.runId)}" aria-label="Delete run">✕</button>
    </div>`).join('');

  wrap.querySelectorAll('[data-load]').forEach(b => b.addEventListener('click', async () => {
    lastRun = (await savedRuns()).find(r => r.runId === b.dataset.load);
    renderMetrics(root); renderRows(root); renderHistory(root);
  }));
  wrap.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', async () => {
    await idbDel('evalRuns', b.dataset.del);
    compareSelection.delete(b.dataset.del);
    if (lastRun?.runId === b.dataset.del) lastRun = null;
    renderMetrics(root); renderRows(root); renderHistory(root);
  }));
  wrap.querySelectorAll('[data-cmp]').forEach(cb => cb.addEventListener('change', () => {
    if (cb.checked) compareSelection.add(cb.dataset.cmp); else compareSelection.delete(cb.dataset.cmp);
    if (compareSelection.size > 2) compareSelection.delete(compareSelection.values().next().value);
    renderHistory(root);
  }));
  renderCompare(root, runs);
}

function renderCompare(root, runs) {
  const wrap = root.querySelector('#lab-compare');
  if (compareSelection.size !== 2) { wrap.innerHTML = ''; return; }
  const [a, b] = Array.from(compareSelection).map(id => runs.find(r => r.runId === id)).filter(Boolean);
  if (!a || !b) { wrap.innerHTML = ''; return; }
  const rows = [
    ['Right note first', a.metrics.hit1, b.metrics.hit1, pct],
    ['In the top 5', a.metrics.hit5, b.metrics.hit5, pct],
    ['MRR', a.metrics.mrr, b.metrics.mrr, (n) => n.toFixed(2)],
    ['Declined', a.metrics.noAnswerAccuracy, b.metrics.noAnswerAccuracy, pct],
  ];
  if (a.metrics.gen && b.metrics.gen) {
    rows.push(['Citations right', a.metrics.gen.citationPrecision, b.metrics.gen.citationPrecision, pct]);
    rows.push(['Sticks to it', a.metrics.gen.faithfulness, b.metrics.gen.faithfulness, (n) => n?.toFixed(1) ?? 'n/a']);
  }
  wrap.innerHTML = `
    <div class="compare">
      <div class="compare-head dim">
        <span></span><span>${runName(a)}</span><span>${runName(b)}</span><span>Change</span>
      </div>
      ${rows.map(([label, va, vb, fmt]) => {
        if (va == null || vb == null) return `<div class="compare-row"><span>${label}</span><span class="mono">${va != null ? fmt(va) : 'n/a'}</span><span class="mono">${vb != null ? fmt(vb) : 'n/a'}</span><span></span></div>`;
        const d = vb - va;
        return `<div class="compare-row">
          <span>${label}</span><span class="mono">${fmt(va)}</span><span class="mono">${fmt(vb)}</span>
          <span class="mono ${d > 0.0001 ? 'delta-up' : d < -0.0001 ? 'delta-down' : 'dim'}">${d >= 0 ? '+' : ''}${fmt === pct ? pct(d) : d.toFixed(2)}</span>
        </div>`;
      }).join('')}
    </div>`;
}

// ---------- Benchmark Builder ----------
function renderBuilder(root) {
  const wrap = root.querySelector('#lab-builder');
  const s = loadSettings();
  wrap.innerHTML = `
    <h2 class="rail-title" style="margin-top:24px">Test your own notes</h2>
    <p class="rail-hint dim">A model writes a question from each passage, so the right answer is known. You check every question before it counts.
    Questions made this way are a little easier to find than real ones.</p>
    ${customBench ? `
      <div class="callout" style="margin-bottom:10px">
        <span>Your set has <strong>${customBench.cases.length} questions</strong>, made on ${new Date(customBench.createdAt).toLocaleDateString()}.</span>
        <span class="btn-row" style="margin-top:6px">
          <button id="bb-export" class="btn btn-ghost btn-xs">Export JSON</button>
          <button id="bb-delete" class="btn btn-danger btn-xs">Delete</button>
        </span>
      </div>` : ''}
    <div class="btn-row">
      <button id="bb-draft" class="btn btn-ghost btn-sm" ${s.apiKey ? '' : 'disabled title="Needs an OpenRouter key, in Settings"'}>Write questions</button>
      <label class="btn btn-ghost btn-sm" style="cursor:pointer">Upload JSON<input id="bb-upload" type="file" accept="application/json,.json" hidden /></label>
      <button id="bb-template" class="btn btn-ghost btn-sm">Template</button>
    </div>
    <div id="bb-drafts"></div>
  `;
  wrap.querySelector('#bb-export')?.addEventListener('click', () => download('lumen-custom-benchmark.json', customBench));
  wrap.querySelector('#bb-delete')?.addEventListener('click', async () => {
    await deleteCustomBenchmark();
    customBench = null;
    if (benchSource === 'custom') benchSource = 'builtin';
    root.querySelector('#lab-bench').value = 'builtin';
    root.querySelector('#lab-bench [value="custom"]').disabled = true;
    renderCorpus(root); renderBuilder(root);
    toast('Your set is deleted.', { kind: 'info' });
  });
  wrap.querySelector('#bb-template').addEventListener('click', () => {
    download('lumen-benchmark-template.json', {
      version: 'custom-1', corpus: 'your-workspace',
      cases: [
        { id: 'q001', question: 'A question one of your notes answers', expected: [state.notes[0]?.id || 'noteId'], category: 'single-hop', rubric: 'What good retrieval looks like' },
        { id: 'q002', question: 'A question your notes do NOT answer', expected: [], category: 'no-answer', rubric: 'Correct behavior is to decline' },
      ],
    });
  });
  wrap.querySelector('#bb-upload').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const json = JSON.parse(await file.text());
      const known = new Set(state.notes.map(n => n.id));
      const v = validateBenchmark(json, known);
      if (!v.ok) { toast(`That set can\'t be used: ${v.errors[0]}${v.errors.length > 1 ? ` (+${v.errors.length - 1} more)` : ''}`, { kind: 'error', timeout: 6000 }); return; }
      await persistCustom(root, v.cases, 'uploaded');
    } catch { toast('That file is not valid JSON.', { kind: 'error' }); }
  });
  wrap.querySelector('#bb-draft')?.addEventListener('click', () => draftWithAI(root));
  renderDrafts(root);
}

async function draftWithAI(root) {
  const s = loadSettings();
  if (!s.apiKey) return;
  const btn = root.querySelector('#bb-draft');
  btn.disabled = true;
  const eligible = state.chunks.filter(c => c.text.length > 200);
  if (eligible.length < 3) {
    toast('This needs at least 3 longer passages. Write or import more notes first.', { kind: 'warn' });
    btn.disabled = false;
    return;
  }
  // Sample evenly across notes so one long document doesn't dominate.
  const byNote = new Map();
  for (const c of eligible) {
    if (!byNote.has(c.noteId)) byNote.set(c.noteId, []);
    byNote.get(c.noteId).push(c);
  }
  const target = Math.min(12, eligible.length);
  const picked = [];
  const noteLists = Array.from(byNote.values());
  let li = 0;
  while (picked.length < target && noteLists.some(l => l.length)) {
    const list = noteLists[li % noteLists.length];
    if (list.length) picked.push(list.splice(Math.floor(Math.random() * list.length), 1)[0]);
    li++;
  }
  drafts = [];
  renderDrafts(root, `Writing the first of ${picked.length}…`);
  try {
    for (let i = 0; i < picked.length; i++) {
      const chunk = picked[i];
      renderDrafts(root, `Writing ${i + 1} of ${picked.length}…`);
      try {
        const q = parseDraftOutput(await chatOnce({
          apiKey: s.apiKey, model: s.model, messages: buildDraftPrompt(chunk).messages, maxTokens: 150,
        }));
        if (q) drafts.push({ question: q, expected: [chunk.noteId], chunkId: chunk.chunkId, keep: true });
      } catch (err) {
        if (err instanceof AskError && err.kind === 'auth') { toast(ERROR_HELP.auth, { kind: 'error' }); break; }
      }
      await new Promise(r => setTimeout(r, 300));
    }
    // Refusal traps: generic out-of-corpus questions, editable like the rest.
    for (const q of TRAP_POOL.slice(0, 4)) drafts.push({ question: q, expected: [], chunkId: null, keep: true });
    renderDrafts(root);
    toast(`Wrote ${drafts.filter(d => d.expected.length).length} questions, and 4 with no answer in your notes. Check each one below.`, { kind: 'success' });
  } finally {
    btn.disabled = false;
  }
}

function renderDrafts(root, progress = null) {
  const wrap = root.querySelector('#bb-drafts');
  if (!wrap) return;
  if (progress) { wrap.innerHTML = `<div class="dim rail-empty"><span class="spinner"></span>${escapeHtml(progress)}</div>`; return; }
  if (!drafts) { wrap.innerHTML = ''; return; }
  wrap.innerHTML = `
    <div class="bb-list">
      ${drafts.map((d, i) => `
        <div class="bb-row ${d.keep ? '' : 'bb-row-off'}">
          <input class="input input-sm bb-q" data-i="${i}" value="${escapeHtml(d.question)}" ${d.keep ? '' : 'disabled'} />
          <span class="dim bb-gold">${d.expected.length ? `Answer in ${escapeHtml(noteById(d.expected[0])?.title || d.expected[0])}` : 'Lumen should decline'}</span>
          <button class="icon-btn bb-toggle" data-i="${i}" title="${d.keep ? 'Exclude' : 'Include'}">${d.keep ? '✕' : '↺'}</button>
        </div>`).join('')}
    </div>
    <div class="btn-row" style="margin-top:8px">
      <button id="bb-save" class="btn btn-primary btn-sm">Save these questions (${drafts.filter(d => d.keep).length})</button>
      <button id="bb-discard" class="btn btn-ghost btn-sm">Discard</button>
    </div>`;
  wrap.querySelectorAll('.bb-q').forEach(inp => inp.addEventListener('input', () => { drafts[Number(inp.dataset.i)].question = inp.value; }));
  wrap.querySelectorAll('.bb-toggle').forEach(b => b.addEventListener('click', () => {
    const d = drafts[Number(b.dataset.i)];
    d.keep = !d.keep;
    renderDrafts(root);
  }));
  wrap.querySelector('#bb-discard')?.addEventListener('click', () => { drafts = null; renderDrafts(root); });
  wrap.querySelector('#bb-save')?.addEventListener('click', async () => {
    const kept = drafts.filter(d => d.keep && d.question.trim().length >= 8);
    if (kept.length < 3) { toast('Keep at least 3 questions.', { kind: 'warn' }); return; }
    const cases = kept.map((d, i) => ({
      id: 'c' + String(i + 1).padStart(3, '0'),
      question: d.question.trim(),
      expected: d.expected,
      category: d.expected.length === 0 ? 'no-answer' : 'single-hop',
      difficulty: 'easy',
      rubric: d.chunkId ? `Drafted from chunk [${d.chunkId}]; human-approved.` : 'Out-of-corpus trap; correct behavior is to decline.',
    }));
    drafts = null;
    await persistCustom(root, cases, 'drafted');
  });
}

async function persistCustom(root, cases, origin) {
  customBench = {
    version: 'custom-1',
    corpus: 'custom-workspace',
    origin,
    workspaceHash: workspaceHash(),
    createdAt: new Date().toISOString(),
    cases,
  };
  await saveCustomBenchmark(customBench);
  benchSource = 'custom';
  const sel = root.querySelector('#lab-bench');
  sel.querySelector('[value="custom"]').disabled = false;
  sel.value = 'custom';
  renderCorpus(root); renderBuilder(root);
  toast(`Saved ${cases.length} questions. You can run them now.`, { kind: 'success' });
}
