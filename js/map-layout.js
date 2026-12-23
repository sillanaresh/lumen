// map-layout.js: finds a place for every note. Pure: the same notes in the same
// frame always land in the same places, so the map never settles on the screen.
//
// nodes: [{ id, w, h }], the size of each note's label. A note's point is its
//        light; the label hangs under it.
// edges: [{ a, b, weight }], indexes and a strength from 0 to 1.
// keepOut: rectangles { x, y, w, h } that belong to the words and the buttons.

const TOP = 16; // from the light up to the edge of its box

export function layout(nodes, edges, frame) {
  // Try a few starting positions and keep the clearest map.
  let best = [], least = Infinity;
  for (let turn = 0; turn < (nodes.length > 80 ? 1 : 14); turn++) {
    const p = settle(nodes, edges, frame, turn), cost = mess(p, nodes, edges);
    if (cost < least) { least = cost; best = p; }
  }
  return best;
}

// Touching labels are the worst, then lines that cross each other or run through a label.
function mess(p, nodes, edges) {
  let cost = 0;
  const box = (i) => ({ l: p[i].x - nodes[i].w / 2 - 3, r: p[i].x + nodes[i].w / 2 + 3, t: p[i].y + 6, b: p[i].y + nodes[i].h });
  const side = (a, b, c) => Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
  const cross = (a, b, c, d) => side(a, b, c) !== side(a, b, d) && side(c, d, a) !== side(c, d, b);
  for (let i = 0; i < p.length; i++) for (let j = i + 1; j < p.length; j++) {
    const a = box(i), b = box(j);
    if (a.l < b.r && b.l < a.r && a.t - TOP < b.b && b.t - TOP < a.b) cost += 100;
  }
  edges.forEach((e, k) => {
    for (let m = k + 1; m < edges.length; m++) {
      const f = edges[m];
      if (e.a !== f.a && e.a !== f.b && e.b !== f.a && e.b !== f.b && cross(p[e.a], p[e.b], p[f.a], p[f.b])) cost += 3;
    }
    p.forEach((_, i) => {
      if (i === e.a || i === e.b) return;
      const c = box(i);
      if (cross(p[e.a], p[e.b], { x: c.l, y: c.t }, { x: c.r, y: c.b }) || cross(p[e.a], p[e.b], { x: c.l, y: c.b }, { x: c.r, y: c.t })) cost += 2;
    });
    cost += Math.hypot(p[e.a].x - p[e.b].x, p[e.a].y - p[e.b].y) / 160;
  });
  // And the notes should stay together, also one that is linked to nothing.
  const mx = p.reduce((a, q) => a + q.x, 0) / p.length, my = p.reduce((a, q) => a + q.y, 0) / p.length;
  for (const q of p) cost += Math.hypot(q.x - mx, q.y - my) / 200;
  return cost;
}

function settle(nodes, edges, { width, height, keepOut = [], margin = Math.min(34, width * 0.035) }, turn) {
  const n = nodes.length;
  if (!n) return [];
  keepOut = keepOut.map(r => ({ x: r.x - 10, y: r.y - 10, w: r.w + 20, h: r.h + 20 }));
  const free = Math.max(1, width * height - keepOut.reduce((a, r) => a + r.w * r.h, 0));
  // A few notes stay together on a large screen instead of spreading to its edges.
  const gap = Math.min(215, Math.sqrt(free / n));
  const middle = (size, at, len) => (width * height * size / 2 - keepOut.reduce((a, r) => a + r.w * r.h * (r[at] + r[len] / 2), 0)) / free;
  const cx = middle(width, 'x', 'w'), cy = middle(height, 'y', 'h');
  const p = nodes.map((_, i) => {
    const r = gap * 0.42 * Math.sqrt(i + 0.5), a = (i + turn * 5) * 2.399963 + turn * 0.45;
    return { x: cx + r * Math.cos(a) * Math.sqrt(width / height), y: cy + r * Math.sin(a) * Math.sqrt(height / width) };
  });

  const fence = (i) => {
    const q = p[i], half = nodes[i].w / 2, h = nodes[i].h;
    q.x = Math.min(width - margin - half, Math.max(margin + half, q.x));
    q.y = Math.min(height - margin - h, Math.max(margin + TOP, q.y));
    for (const r of keepOut) {
      const left = q.x + half + 8 - r.x, right = r.x + r.w - (q.x - half - 8);
      const up = q.y + h + 6 - r.y, down = r.y + r.h - (q.y - TOP - 6);
      if (left <= 0 || right <= 0 || up <= 0 || down <= 0) continue;
      // Leave by the nearest side that is still on the map.
      const ways = [
        [left, 'x', -left, r.x - 8 - nodes[i].w >= margin],
        [right, 'x', right, r.x + r.w + 8 + nodes[i].w <= width - margin],
        [up, 'y', -up, r.y - 6 - h - TOP >= margin],
        [down, 'y', down, r.y + r.h + 6 + h + TOP <= height - margin],
      ].filter(w => w[3]).sort((a, b) => a[0] - b[0]);
      if (ways.length) q[ways[0][1]] += ways[0][2];
    }
  };

  const ROUNDS = n > 80 ? 160 : 420;
  for (let round = 0; round < ROUNDS; round++) {
    const heat = 1 - round / ROUNDS;
    const f = p.map(q => ({ x: (cx - q.x) * 0.03, y: (cy - q.y) * 0.045 }));
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const dx = p[j].x - p[i].x || 0.01, dy = p[j].y - p[i].y || 0.01;
      const d2 = dx * dx + dy * dy + 1, push = 0.085 * gap * gap / d2;
      f[i].x -= dx * push; f[i].y -= dy * push; f[j].x += dx * push; f[j].y += dy * push;
    }
    for (const { a, b, weight } of edges) {
      const dx = p[b].x - p[a].x, dy = p[b].y - p[a].y, d = Math.hypot(dx, dy) || 1;
      const pull = (d - gap * (0.95 - weight * 0.4)) / d * (0.03 + weight * 0.12);
      f[a].x += dx * pull; f[a].y += dy * pull; f[b].x -= dx * pull; f[b].y -= dy * pull;
    }
    for (let i = 0; i < n; i++) {
      const size = Math.hypot(f[i].x, f[i].y) || 1, step = Math.min(size, gap * 0.25) * heat;
      p[i].x += f[i].x / size * step; p[i].y += f[i].y / size * step;
    }
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) part(p, nodes, i, j);
    for (let i = 0; i < n; i++) fence(i);
  }
  // Nothing pulls any more: only make room for the labels.
  for (let round = 0; round < (n > 80 ? 40 : 200); round++) {
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) part(p, nodes, i, j);
    for (let i = 0; i < n; i++) fence(i);
  }
  return p;
}

// Two labels never cover each other.
function part(p, nodes, i, j) {
  const a = p[i], b = p[j];
  const x = (nodes[i].w + nodes[j].w) / 2 + 10 - Math.abs(a.x - b.x);
  if (x <= 0) return;
  const top = Math.max(a.y, b.y) - TOP, bottom = a.y < b.y ? a.y + nodes[i].h : b.y + nodes[j].h;
  const y = bottom + 8 - top;
  if (y <= 0) return;
  if (x < y) { const s = (a.x <= b.x ? 1 : -1) * x / 2; a.x -= s; b.x += s; }
  else { const s = (a.y <= b.y ? 1 : -1) * y / 2; a.y -= s; b.y += s; }
}

// Where a question's light goes: in the middle of the notes it found, on the
// nearest spot that covers nothing.
export function placeQuestion(found, nodes, p, { width, height, keepOut = [] }) {
  const sum = found.reduce((a, f) => a + f.score ** 2, 0) || 1;
  const x = found.reduce((a, f) => a + p[f.i].x * f.score ** 2, 0) / sum;
  const y = found.reduce((a, f) => a + p[f.i].y * f.score ** 2, 0) / sum;
  let best = { x, y }, least = Infinity;
  for (let ring = 0; ring < 14; ring++) for (let k = 0; k < (ring ? 16 : 1); k++) {
    const q = { x: x + ring * 16 * Math.cos(k * Math.PI / 8), y: y + ring * 16 * Math.sin(k * Math.PI / 8) };
    let cost = ring * 16;
    if (q.x < 60 || q.y < 24 || q.x > width - 60 || q.y > height - 40) cost += 4000;
    for (const r of keepOut) if (q.x > r.x - 60 && q.x < r.x + r.w + 60 && q.y > r.y - 34 && q.y < r.y + r.h + 24) cost += 4000;
    nodes.forEach((m, i) => {
      if (Math.abs(q.x - p[i].x) < m.w / 2 + 52 && q.y > p[i].y - TOP - 34 && q.y < p[i].y + m.h + 18) cost += 900;
    });
    if (cost < least) { least = cost; best = q; }
  }
  return best;
}
