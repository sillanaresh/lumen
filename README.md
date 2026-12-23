# Lumen

Notes that show their work. Live at [lumen.nareshsilla.com](https://lumen.nareshsilla.com).

Ask your notes a question. The ones that hold the answer light up on a map, and you can see how well each one matched and the exact text a model would receive. If your notes don't cover the question, Lumen says so before it calls a model. It all runs in the browser: there is no server and no account.

It starts with 12 sample notes on how to learn, so there is something to ask at once.

## Does it work?

Open the **Eval Lab** and run it yourself. It asks 58 questions with known answers, 8 of which have no answer in the notes, and it uses the same code as the Ask page. Ranking by shared words takes a few seconds and needs no key and no download. These are the results for the sample notes:

| Run | Mode | Top-k | Cases | Hit@1 | Hit@5 | MRR | Whole-note Hit@5 | Lift | No-answer | p50 |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 2026-06-12 | lexical | 3 | 58 | 76% | 98% | 0.86 | 98% | +0% | 75% | <1ms |
| 2026-06-12 | lexical | 5 | 58 | 76% | 98% | 0.86 | 98% | +0% | 75% | <1ms |
| 2026-06-12 | lexical | 8 | 58 | 76% | 98% | 0.86 | 98% | +0% | 75% | <1ms |
| 2026-06-12 | semantic · MiniLM | 5 | 58 | **86%** | **100%** | **0.92** | 98% | +2% | **100%** | 2ms |
| 2026-06-12 | semantic · BGE-small | 5 | 58 | 84% | 100% | 0.92 | 98% | +2% | **50%** | 4ms |

- **Ranking by meaning finds the right note first more often**: 86% against 76% for shared words. It also declines both of the unanswerable questions that fooled shared words.
- **A larger model is not always safer.** BGE-small ranks as well as MiniLM, but it declines only half of the unanswerable questions, because its scores run higher and the limit was set for MiniLM. Each model needs its own limit.
- **Splitting notes into passages adds nothing here**, because each sample note fits in one passage. It matters for long PDFs and web pages.

The questions are in [`benchmark.json`](benchmark.json), and the method and its limits are in [`docs/eval-report.md`](docs/eval-report.md).

With an [OpenRouter](https://openrouter.ai) key, the Lab also checks written answers: whether the citations point to the right notes, whether the answer sticks to the passages, and whether the model declines when it should. It can also write test questions for your own notes, and you check each one.

## What leaves your device

| What you do | What is sent | To whom |
|---|---|---|
| Ask, with a key | Your question and the passages in the Evidence panel | OpenRouter, and the model you chose |
| Import a web page | Its address | r.jina.ai, which returns the text |
| Open Settings | A request for the public list of models | OpenRouter |
| Send feedback | A GitHub draft that you read first | GitHub, if you post it |

Notes, PDFs, test runs, ratings and the key stay in the browser. The language model (22 MB) is downloaded once from Hugging Face, when someone first asks something in their own words, adds a note, or tests ranking by meaning. The sample notes and the four suggested questions come with vectors that the same model made (`seed-vectors.json`), so they work without it.

## How it is built

There is no framework and no build step. The files are served as they are.

| File | What it does |
|---|---|
| `js/pipeline.js` | The core, as pure functions: splitting, scoring, ranking, declining, building the prompt, and the test's measurements. The Ask page and the Eval Lab both use it. |
| `js/asking.js` | One question from start to finish. The map and the Ask page share it. |
| `js/store.js` | Notes, settings, saved vectors, and the language model (transformers.js). |
| `js/map-layout.js` | Finds a place for every note, always the same one for the same notes and screen. |
| `js/openrouter.js` | The only place where text from a note can leave the browser. |
| `js/views/` | The pages: the map (`graph.js`), Library, Ask, Eval Lab and About. |
| `fonts/`, `vendor/` | Instrument Sans and Newsreader (Open Font License), marked (MIT) and DOMPurify (Apache 2.0 or MPL 2.0). |

The reasons behind the choices, with what was rejected, are in [`docs/DECISIONS.md`](docs/DECISIONS.md).

## Working on it

```bash
python3 -m http.server 8000
```

Open `http://localhost:8000`, and `http://localhost:8000/test.html` for the 37 unit tests. [`TESTING.md`](TESTING.md) lists what to try by hand. If you change a sample note or a suggested question, its ready-made vector no longer matches, and the model makes a new one in the browser.

Made by [Naresh Silla](https://nareshsilla.com). MIT License.
