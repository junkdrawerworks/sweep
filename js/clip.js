// Polygon booleans for the floor plan: two captures of one room joined into one, how much two placed rooms overlap,
// and the footprint for the outside-wall estimate.
//
// One method does them all. Every edge of every polygon is split where it meets another; each piece then looks just to
// its left and just to its right and asks a rule whether each side is in the answer. A piece with the answer on one
// side only is part of the answer's boundary, turned so the answer is on its left. The pieces are then chained into
// loops: anticlockwise ones are outlines, clockwise ones are holes. Edges keep the kind they came from (wall, opening,
// door, window, inferred), so a joined room still knows its doorways.

import { sub, cross, dot, dist, polygonArea } from './geom.js';

const TOL = 1e-9; // metres: points closer than this (four times over) are one point
const SIDE = 1e-6; // how far to each side of a piece its two sides are tested

// Is p inside the polygon pts (any winding)? Points on the boundary may go either way; the rule is never asked about
// one, because the tests stand SIDE away from every piece.
export function inside(p, pts) {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i], b = pts[j];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}

// Where segment ab meets segment cd, as parameters along ab (0 to 1): a crossing, a touch, or the ends of an overlap.
function meets(a, b, c, d, out) {
  const r = sub(b, a), s = sub(d, c), den = cross(r, s);
  const L2 = dot(r, r);
  if (!L2) return;
  if (Math.abs(den) < 1e-12 * Math.max(1, L2)) {
    // parallel: only collinear ones overlap, and then c and d split ab where they lie on it
    if (Math.abs(cross(sub(c, a), r)) / Math.sqrt(L2) > TOL * 10) return;
    for (const q of [c, d]) out.push(dot(sub(q, a), r) / L2);
    return;
  }
  const t = cross(sub(c, a), s) / den, u = cross(sub(c, a), r) / den;
  const et = TOL / Math.sqrt(L2), eu = TOL / Math.sqrt(dot(s, s));
  if (t >= -et && t <= 1 + et && u >= -eu && u <= 1 + eu) out.push(t);
}

// Kinds by how much they say: a door or window someone marked, then an opening seen through, then a wall, then a guess.
const RANK = { door: 5, window: 5, opening: 4, wall: 3, inferred: 1 };

// polys: [{ pts, kinds? }] (kinds[i] is the kind of the edge from pts[i] to pts[i + 1]). rule(m) gets one boolean per
// polygon, whether a point is inside it, and says whether the point is in the answer. Returns the answer's loops:
// [{ pts, kinds, area }], area signed (positive for an outline, negative for a hole).
export function boolean(polys, rule) {
  const segs = [];
  polys.forEach((P, pi) => {
    const n = P.pts.length;
    for (let k = 0; k < n; k++) {
      const a = P.pts[k], b = P.pts[(k + 1) % n];
      if (dist(a, b) > TOL) segs.push({ a, b, pi, kind: P.kinds ? P.kinds[k] : null });
    }
  });
  // points, merged when closer than TOL (a grid of cells TOL wide, with the neighbours looked at)
  const pts = [], grid = new Map();
  const cell = v => Math.round(v / (TOL * 4));
  const id = p => {
    const cx = cell(p[0]), cy = cell(p[1]);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      for (const k of grid.get(`${cx + dx},${cy + dy}`) || []) if (dist(pts[k], p) <= TOL * 4) return k;
    }
    pts.push(p);
    const key = `${cx},${cy}`;
    (grid.get(key) || grid.set(key, []).get(key)).push(pts.length - 1);
    return pts.length - 1;
  };
  // split every segment where others meet it, and gather the pieces, each kept once with every source along it
  const pieces = new Map();
  for (const s of segs) {
    const ts = [0, 1];
    for (const o of segs) if (o !== s) meets(s.a, s.b, o.a, o.b, ts);
    const L = dist(s.a, s.b);
    const cut = [...new Set(ts.map(t => Math.min(1, Math.max(0, t))))].sort((x, y) => x - y);
    for (let i = 0; i + 1 < cut.length; i++) {
      const p = [s.a[0] + (s.b[0] - s.a[0]) * cut[i], s.a[1] + (s.b[1] - s.a[1]) * cut[i]];
      const q = [s.a[0] + (s.b[0] - s.a[0]) * cut[i + 1], s.a[1] + (s.b[1] - s.a[1]) * cut[i + 1]];
      const i0 = id(p), i1 = id(q);
      if (i0 === i1) continue;
      const key = i0 < i1 ? `${i0},${i1}` : `${i1},${i0}`;
      let piece = pieces.get(key);
      if (!piece) pieces.set(key, (piece = { from: Math.min(i0, i1), to: Math.max(i0, i1), kinds: [] }));
      if (s.kind) piece.kinds.push(s.kind);
    }
  }
  // each piece's two sides, asked of the rule
  const edges = [];
  const member = p => polys.map(P => inside(p, P.pts));
  for (const piece of pieces.values()) {
    const a = pts[piece.from], b = pts[piece.to];
    const L = dist(a, b);
    const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const nl = [-(b[1] - a[1]) / L, (b[0] - a[0]) / L];
    const left = rule(member([m[0] + nl[0] * SIDE, m[1] + nl[1] * SIDE]));
    const right = rule(member([m[0] - nl[0] * SIDE, m[1] - nl[1] * SIDE]));
    if (left === right) continue;
    const kind = piece.kinds.reduce((best, k) => ((RANK[k] || 0) > (RANK[best] || 0) ? k : best), null) || 'inferred';
    edges.push(left ? { s: piece.from, e: piece.to, kind } : { s: piece.to, e: piece.from, kind });
  }
  // chain the boundary into loops; where several carry on from one point, take the sharpest right turn, so loops
  // that touch at a corner come out as two
  const from = new Map();
  for (const e of edges) (from.get(e.s) || from.set(e.s, []).get(e.s)).push(e);
  const loops = [];
  for (const start of edges) {
    if (start.used) continue;
    const loop = [];
    let e = start;
    while (e && !e.used) {
      e.used = true;
      loop.push(e);
      const din = sub(pts[e.e], pts[e.s]);
      let best = null, bestTurn = Infinity;
      for (const c of from.get(e.e) || []) {
        if (c.used && c !== start) continue;
        const dout = sub(pts[c.e], pts[c.s]);
        const turn = Math.atan2(cross(din, dout), dot(din, dout));
        if (turn < bestTurn) { bestTurn = turn; best = c; }
      }
      if (best === start) break;
      e = best;
    }
    if (loop.length < 3 || loop.at(-1).e !== loop[0].s) continue;
    const P = loop.map(x => pts[x.s]);
    loops.push({ pts: P, kinds: loop.map(x => x.kind), area: polygonArea(P) });
  }
  return loops;
}

// The two common rules.
export const union = polys => boolean(polys, m => m.some(Boolean));
export const intersection = polys => boolean(polys, m => m.every(Boolean));

// A loop tidied: pieces shorter than `tiny` folded into their neighbours, and points where the boundary carries straight
// on (with the same kind either side) taken out.
export function tidy(loop, tiny = 0.02) {
  let pts = loop.pts.map(p => [p[0], p[1]]), kinds = loop.kinds.slice();
  // Short edges: each run of them folds into one corner, where the long edges either side of it meet (two captures that
  // put a corner a few centimetres apart leave a little jog there).
  for (let guard = 0; guard < 200 && pts.length > 3; guard++) {
    const n = pts.length;
    const short = i => dist(pts[((i % n) + n) % n], pts[(((i + 1) % n) + n) % n]) < tiny;
    let s = -1;
    for (let k = 0; k < n; k++) if (short(k) && !short(k - 1)) { s = k; break; }
    if (s < 0) break; // none, or every edge short
    // turn the loop so the run of short edges starts at edge 1: edge 0 is the long one before it
    const by = (s - 1 + n) % n;
    pts = pts.slice(by).concat(pts.slice(0, by));
    kinds = kinds.slice(by).concat(kinds.slice(0, by));
    let m = 1;
    while (m + 1 < n - 1 && short(m + 1)) m++; // short edges 1..m; edge m + 1 is the long one after
    const chain = pts.slice(1, m + 2);
    const c = [chain.reduce((t, p) => t + p[0], 0) / chain.length, chain.reduce((t, p) => t + p[1], 0) / chain.length];
    const A0 = pts[0], A1 = pts[1], B0 = pts[m + 1], B1 = pts[(m + 2) % n];
    const u = sub(A1, A0), v = sub(B1, B0), den = cross(u, v);
    let q = c;
    if (Math.abs(den) > 1e-9 * Math.hypot(...u) * Math.hypot(...v)) {
      const t = cross(sub(B0, A0), v) / den;
      const k = [A0[0] + u[0] * t, A0[1] + u[1] * t];
      if (dist(k, c) <= 3 * tiny) q = k;
    }
    pts = [pts[0], q, ...pts.slice(m + 2)];
    kinds = [kinds[0], ...kinds.slice(m + 1)];
  }
  for (let changed = true; changed && pts.length > 3;) {
    changed = false;
    for (let i = 0; i < pts.length && pts.length > 3; i++) {
      const n2 = pts.length;
      const p = pts[(i - 1 + n2) % n2], q = pts[i], r = pts[(i + 1) % n2];
      const u = sub(q, p), v = sub(r, q);
      const lu = Math.hypot(...u), lv = Math.hypot(...v);
      const straight = Math.abs(cross(u, v)) / (lu * lv) < Math.sin(Math.PI / 180) && dot(u, v) > 0;
      const back = dot(u, v) < 0 && Math.abs(cross(u, v)) / (lu * lv) < 1e-3; // a spike
      const kPrev = kinds[(i - 1 + n2) % n2];
      if ((straight && kPrev === kinds[i]) || back) {
        pts.splice(i, 1);
        kinds.splice(i, 1);
        if (back) kinds[(i - 1 + pts.length) % pts.length] = kPrev;
        changed = true;
        break;
      }
    }
  }
  return { pts, kinds, area: polygonArea(pts) };
}

// An anticlockwise polygon pushed outward by d (mitred corners): for the outside-wall estimate.
export function grow(pts, d) {
  const n = pts.length;
  const lines = [];
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    const L = dist(a, b) || 1;
    const out = [(b[1] - a[1]) / L, -(b[0] - a[0]) / L]; // right of the direction: outside an anticlockwise loop
    lines.push({ p: [a[0] + out[0] * d, a[1] + out[1] * d], u: [(b[0] - a[0]) / L, (b[1] - a[1]) / L], out });
  }
  const res = [];
  for (let i = 0; i < n; i++) {
    const A = lines[(i - 1 + n) % n], B = lines[i];
    const den = cross(A.u, B.u);
    if (Math.abs(den) < 1e-9) { res.push(B.p); continue; } // carries straight on
    const t = cross(sub(B.p, A.p), B.u) / den;
    const q = [A.p[0] + A.u[0] * t, A.p[1] + A.u[1] * t];
    // a very sharp corner would put the mitre far out: cut it at four times the distance
    const corner = pts[i];
    if (dist(q, corner) > 4 * Math.abs(d)) res.push([corner[0] + (A.out[0] + B.out[0]) * d, corner[1] + (A.out[1] + B.out[1]) * d]);
    else res.push(q);
  }
  return res;
}
