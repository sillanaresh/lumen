// asking.js: one question, from the words to the answer. The map and the Ask
// page both start questions here and both show the same record, so what lights
// up on the map is exactly what the Evidence panel lists.

import { state, emit, embedder, loadSettings } from './store.js';
import { rankChunks, buildPrompt, isNoAnswer, parseCitations, estimateTokens, DEFAULT_TOP_K } from './pipeline.js';
import { streamChat, AskError } from './openrouter.js';

// These four come with ready-made vectors (seed-vectors.json). The last one has
// no answer in the notes, on purpose.
export const SUGGESTIONS = [
  'Why do I forget what I read?',
  "What's the difference between active recall and spaced repetition?",
  'How does sleep affect what I remember?',
  'What is the capital of Finland?',
];

let abort = null;
export const stopAnswer = () => abort?.abort();

export const latest = () => state.askHistory.at(-1) || null;

// Get the language model on its way when someone starts to type their own question.
export function warmUp() {
  if (embedder.status === 'idle') embedder.load().catch(() => {});
}

function rank(rec, queryVec) {
  const t = performance.now();
  rec.mode = queryVec ? 'semantic' : 'lexical';
  rec.results = rankChunks(rec.question, state.chunks, {
    queryVec, getVec: queryVec ? (c) => embedder.getVec(c) : null, topK: DEFAULT_TOP_K,
  });
  rec.timings.retrieveMs = performance.now() - t;
  rec.noAnswer = isNoAnswer(rec.results, rec.mode);
  rec.prompt = buildPrompt(rec.question, rec.results);
}

export async function ask(question, { force = false } = {}) {
  const settings = loadSettings();
  const rec = {
    id: 'qa' + Date.now().toString(36),
    question,
    status: 'retrieving', // → no-answer | retrieval-only | streaming → done | error | cancelled
    mode: 'lexical',
    results: [],
    prompt: null,
    answer: '',
    citations: [],
    error: null,
    relevance: {},        // chunkId → true/false (user labels)
    timings: {},
  };
  state.askHistory.push(rec);
  const show = () => emit('ask', rec);

  // 1. Retrieve. While the language model is still downloading, the ranking by
  // words is on the screen, and the ranking by meaning replaces it.
  await embedder.prepare();
  let queryVec = null;
  if (!embedder.canAnswerNow(question)) { rank(rec, null); show(); }
  const t0 = performance.now();
  try {
    await embedder.ensureIndex();
    queryVec = await embedder.embedQuestion(question);
  } catch { /* the ranking by words stands */ }
  rec.timings.embedMs = performance.now() - t0;
  rank(rec, queryVec);

  // 2. Decide whether to generate.
  if (rec.noAnswer && !force) { rec.status = 'no-answer'; show(); return rec; }
  if (!settings.apiKey) { rec.status = 'retrieval-only'; show(); return rec; }

  // 3. Generate with streaming.
  rec.status = 'streaming';
  show();
  abort = new AbortController();
  const t2 = performance.now();
  try {
    await streamChat({
      apiKey: settings.apiKey,
      model: settings.model,
      messages: rec.prompt.messages,
      signal: abort.signal,
      onToken: (_, total) => { rec.answer = total; emit('answer', rec); },
    });
    rec.status = 'done';
    rec.citations = parseCitations(rec.answer);
    rec.timings.genMs = performance.now() - t2;
    rec.outputTokens = estimateTokens(rec.answer);
  } catch (err) {
    if (err.name === 'AbortError') rec.status = 'cancelled';
    else {
      rec.status = 'error';
      rec.error = err instanceof AskError ? err : new AskError('api', String(err.message || err));
    }
  } finally {
    abort = null;
    show();
  }
  return rec;
}
