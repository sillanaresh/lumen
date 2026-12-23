// views/about.js: what Lumen is, how an answer is made, and why it works this way.

export function render(root) {
  root.innerHTML = `
  <div class="about">
    <section class="about-hero">
      <h1>Notes that show their work</h1>
      <p class="about-lede">Most AI note tools ask you to trust them. Lumen shows you which notes it used, how well each one matched, and the exact text a model received. When your notes don't cover a question, it says so.</p>
    </section>

    <section class="about-section">
      <h2>How an answer is made</h2>
      <ol class="about-steps">
        <li><strong>Split.</strong> Each note is cut into short passages along its headings. Every passage has a number, like <span class="mono">[n02.1]</span>, that an answer can point to.</li>
        <li><strong>Compare.</strong> A small language model turns every passage, and your question, into numbers that stand for their meaning. It runs in this browser.</li>
        <li><strong>Rank.</strong> The score is 72% meaning and 28% shared words. If even the best passage is weak, Lumen stops here and tells you.</li>
        <li><strong>Write.</strong> With your own OpenRouter key, the passages in the Evidence panel go to the model you chose, and its answer must point back to them.</li>
      </ol>
    </section>

    <section class="about-section">
      <h2>What leaves your device</h2>
      <p class="dim">Your notes, PDFs, test runs, ratings and key stay in this browser. Only these send something out, and only when you do them:</p>
      <table class="about-table">
        <thead><tr><th>What you do</th><th>What is sent</th><th>To whom</th></tr></thead>
        <tbody>
          <tr><td>Ask, with a key</td><td>Your question and the passages in the Evidence panel</td><td>OpenRouter, and the model you chose</td></tr>
          <tr><td>Import a web page</td><td>The address of the page</td><td>r.jina.ai, which returns its text</td></tr>
          <tr><td>Open Settings</td><td>A request for the public list of models, with nothing about you</td><td>OpenRouter</td></tr>
          <tr><td>Send feedback</td><td>A draft that you read first</td><td>GitHub, if you post it</td></tr>
        </tbody>
      </table>
      <p class="dim">The language model itself is downloaded once, from Hugging Face, when you first ask something in your own words.</p>
    </section>

    <section class="about-section">
      <h2>Decisions behind it</h2>
      <div class="decision-grid">
        <div class="decision">
          <h3>Decline before writing, not after</h3>
          <p class="dim">Lumen checks the scores before it calls a model. That is faster and more honest than asking a model not to make things up.</p>
        </div>
        <div class="decision">
          <h3>The test runs the real thing</h3>
          <p class="dim">The Eval Lab and the Ask page use the same code, so the published numbers can't drift away from what you get.</p>
        </div>
        <div class="decision">
          <h3>Your own key, and no server</h3>
          <p class="dim">A server would have to hold people's notes and keys. Bringing your own key is one more step, and it keeps both with you.</p>
        </div>
        <div class="decision">
          <h3>The map shows notes, not passages</h3>
          <p class="dim">People think in notes, and search works better on passages. The map keeps to the first, and answers point to the second.</p>
        </div>
      </div>
      <p>The <a href="https://github.com/sillanaresh/lumen/blob/main/docs/DECISIONS.md" target="_blank" rel="noopener">decision log</a> has all of them, with what was rejected.</p>
    </section>

    <section class="about-section">
      <h2>What comes next</h2>
      <p>The tests showed that the point where Lumen should decline is different for each language model, so each one needs its own. Long PDFs need test questions too, because that is where splitting notes into passages matters most.</p>
    </section>

    <footer class="about-foot">
      <p>Made by <a href="https://nareshsilla.com" target="_blank" rel="noopener">Naresh Silla</a>. The code is on <a href="https://github.com/sillanaresh/lumen" target="_blank" rel="noopener">GitHub</a>.</p>
    </footer>
  </div>`;
}
