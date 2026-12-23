# Lumen — manual test walkthrough

Automated coverage: open `test.html` (37 unit checks on the pure pipeline). This
walkthrough covers the stateful/UI paths the unit tests can't. Run against
`python3 -m http.server 8000` → `http://localhost:8000`.

Reset between full passes: Settings → *Reset workspace…* → type `RESET`, and
clear site data for a true first-run.

## Map
1. Open the app in a clean profile. The map shows 12 lit notes, no pop-up, and nothing is fetched from another site.
2. Press a suggested question. Five notes stay lit with their scores, and the network panel stays quiet.
3. Press "What is the capital of Finland?". Every light goes out and Lumen says the notes don't cover it.
4. Type your own question. The ranking by shared words shows while the model downloads, then the ranking by meaning replaces it. Offline, the ranking by words stands.
5. Drag a note, scroll to come closer, switch to *Shared tags*, and press a note to open it.

## Library
6. Select notes; filter by search text and by tag chip (toggle off again).
7. The right rail shows Connections, the closest notes by meaning, and its passages. Clicking a chunk-map row highlights that chunk above the note with a fading callout.
8. *New note* → save with a `# heading` and ~2 paragraphs → toast confirms, note appears in list/graph, chunk map shows ≥1 chunk. Edit it; delete it (confirm dialog).
9. Edit a *seeded* note → Eval Lab later shows the corpus-drift warning.

## Ask — happy paths
10. With no API key: ask "How should I space my study sessions?" → retrieval-only card with *Add API key* CTA; Evidence rail shows steps 1–4 with step 4 "not run — no API key set".
11. Add a key (Settings → *test key* → ✓) → ask again → answer streams, citations render as chips; clicking `[n02.1]` opens the note scrolled to the highlighted chunk; sources row lists cited chunks.
12. Evidence rail: scores + bars per chunk, exact prompt expands, token estimate present. Mark a chunk *relevant?* yes/no → toast confirms a local label.
13. Thumbs up/down on an answer → "Saved locally"; Settings shows the feedback count; *Export JSON* downloads it; *Send to maker* opens a pre-filled GitHub issue (verify no API key anywhere in the payload).

## Ask — refusal & errors
14. Ask "What is the capital of Finland?" → no-answer card ("Your notes don't seem to cover this"), with working *See what was searched* and *Ask the model anyway*.
15. 401: save key `sk-or-invalid` → ask → error card names the bad key and links to Settings.
16. Network: go offline (devtools) → ask (force past the gate if needed) → network error card with *Retry*; retry works after going online.
17. 429: hammer a free model repeatedly → rate-limit card with wait/switch-model guidance.
18. *Stop generating* mid-stream → card shows the partial answer as cancelled.

## Eval Lab
19. *Run benchmark* (lexical) → progress bar, then 6 metric tiles populate; per-case rows filterable by All/Misses/No-answer; a row expands to gold notes, rubric, and retrieved chunks with scores; chunk chips open the source note.
20. Run again in semantic mode (model downloads if needed) → both runs in history; tick two checkboxes → delta table with green/red deltas; *Cancel* mid-run saves a partial run badged in the metrics tile.
21. *Export JSON* and *Export Markdown* download; the Markdown table matches the README format.
22. With a drifted corpus (step 9): warning banner with *Reset corpus to benchmark* → resets and clears the warning.

## Import
23. PDF: drop a text-based PDF → parsing progress → editable preview → *Add to workspace* → toast with *Open note*; note is chunked and in the graph. Re-import the same file → duplicate warning. A scanned/image PDF → "appears to be scanned images" error, no empty note created.
24. URL: paste an article URL → fetched via r.jina.ai → preview → save. A bogus URL → friendly failure message.

## Eval Lab — generation metrics & builder (needs API key)
25. Tick *generation* → Run → progress shows retrieval/generating/judging phases; tiles add Citation precision, Faithfulness (with judge-error count), Gen refusal; drill-down shows each answer, its citations, and judge-flagged claims. Cancel mid-run saves a partial.
26. Builder → *Draft with AI* → drafts appear with their gold note named; edit one, exclude one, save → benchmark selector switches to custom; run it → run history labels it `custom`.
27. Builder → *Template* downloads a JSON skeleton; *Upload JSON* with a bad gold note id is rejected with the reason; a valid file saves and selects.
28. Edit a note after creating a custom benchmark → corpus line warns the workspace changed since creation.
29. Settings → switch embedding model to BGE-small → toast announces re-index; run a semantic eval → run history shows `semantic·BGE-small`; compare with a MiniLM run → deltas visible (expect refusal to drop — that finding is real and documented).

## Ingestion edge cases
30. PDF: >25 MB file rejected with size guidance; password-protected PDF names the problem; 0-byte file rejected; >60-page PDF imports with a "first 60 pages" notice.
31. URL: a Medium/blog article imports with images replaced by `(image: caption)`; a login-walled page is detected and explained; a bogus domain reports the reader as unreachable; a >25s page times out with guidance.

## Shell
32. ⌘K palette: type a word from a note → note results navigate; commands (Run benchmark, Settings, New note) work; arrow keys + Enter navigate. Legacy hash `#eval` redirects to the Eval Lab. On a phone the pages are at the bottom, a note opens as its own page, and the evidence is under the question.
33. Headless check: `#/lab?auto=retrieval` auto-runs the lexical benchmark and writes machine-readable JSON into `<pre id="results">`.
