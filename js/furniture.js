// Furniture to fit: named rectangles dropped on a room or a floor, dragged and turned, with the clear space from each
// side to the nearest wall or piece. A piece is { name, w, d, x, y, rot, flat }: w across, d deep, centred on (x, y) in
// the room's own frame (metres), turned rot degrees anticlockwise. Its front is the side facing down the plan before
// it's turned (a sofa's seat, a bed's foot); its back is the side that goes against a wall. Flat pieces (rugs) lie
// under the others: they're measured to the walls only, and nothing is measured to them.

import { sub, add, mul, dot, cross, dist, rotate, polygonArea } from './geom.js';
import { inside } from './clip.js';
import { fmtLength } from './units.js';

// Sizes people know, in each set of units.
const FT = 0.3048, IN = 0.0254;
export const PIECES = {
  ft: [
    { name: 'Sofa', w: 7 * FT, d: 3 * FT },
    { name: 'Loveseat', w: 5 * FT, d: 3 * FT },
    { name: 'Armchair', w: 3 * FT, d: 3 * FT },
    { name: 'Queen bed', w: 60 * IN, d: 80 * IN },
    { name: 'King bed', w: 76 * IN, d: 80 * IN },
    { name: 'Twin bed', w: 38 * IN, d: 75 * IN },
    { name: 'Dining table', w: 6 * FT, d: 3 * FT },
    { name: 'Desk', w: 5 * FT, d: 30 * IN },
    { name: 'Dresser', w: 5 * FT, d: 20 * IN },
    { name: 'Rug', w: 8 * FT, d: 10 * FT, flat: true },
    { name: 'Rug', w: 5 * FT, d: 8 * FT, flat: true },
  ],
  m: [
    { name: 'Sofa', w: 2.1, d: 0.9 },
    { name: 'Two-seat sofa', w: 1.6, d: 0.9 },
    { name: 'Armchair', w: 0.9, d: 0.9 },
    { name: 'Double bed', w: 1.4, d: 2.0 },
    { name: 'King bed', w: 1.8, d: 2.0 },
    { name: 'Single bed', w: 0.9, d: 2.0 },
    { name: 'Dining table', w: 1.8, d: 0.9 },
    { name: 'Desk', w: 1.4, d: 0.7 },
    { name: 'Chest of drawers', w: 1.0, d: 0.5 },
    { name: 'Rug', w: 2.0, d: 3.0, flat: true },
    { name: 'Rug', w: 1.6, d: 2.3, flat: true },
  ],
};

export const SIDES = ['front', 'right end', 'back', 'left end'];

// The four corners, anticlockwise from front-left (as seen from in front of it).
export function corners(f) {
  const hw = f.w / 2, hd = f.d / 2;
  return [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(p => { const q = rotate(p, f.rot || 0); return [q[0] + f.x, q[1] + f.y]; });
}

// Each side as a segment with its outward normal, in the order of SIDES.
function sides(f) {
  const c = corners(f);
  return [0, 1, 2, 3].map(k => {
    const a = c[k], b = c[(k + 1) % 4];
    const L = dist(a, b) || 1;
    return { a, b, n: [(b[1] - a[1]) / L, -(b[0] - a[0]) / L], len: L };
  });
}

// How far along a ray (from p, direction u) to segment ab, or Infinity.
function ray(p, u, a, b) {
  const e = sub(b, a), den = cross(u, e);
  if (Math.abs(den) < 1e-12) return Infinity;
  const w = sub(a, p);
  const t = cross(w, e) / den, s = cross(w, u) / den;
  // a side against a wall can sit a hair past it: up to 5 mm behind still counts, as touching
  return t >= -0.005 && s >= -1e-9 && s <= 1 + 1e-9 ? Math.max(0, t) : Infinity;
}

// Do two convex polygons overlap (more than touching)? Separating axes.
function overlaps(P, Q) {
  for (const poly of [P, Q]) {
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      const n = [b[1] - a[1], a[0] - b[0]];
      const span = R => { let lo = Infinity, hi = -Infinity; for (const p of R) { const v = dot(p, n); if (v < lo) lo = v; if (v > hi) hi = v; } return [lo, hi]; };
      const [p0, p1] = span(P), [q0, q1] = span(Q);
      const eps = 1e-3 * Math.hypot(...n);
      if (p1 <= q0 + eps || q1 <= p0 + eps) return false;
    }
  }
  return true;
}

function segmentsCross(a, b, c, d) {
  const d1 = cross(sub(b, a), sub(c, a)), d2 = cross(sub(b, a), sub(d, a));
  const d3 = cross(sub(d, c), sub(a, c)), d4 = cross(sub(d, c), sub(b, c));
  return d1 * d2 < -1e-9 && d3 * d4 < -1e-9;
}

// The clear space round a piece. walls: the room's (or floor's) edges [{ a, b }]; outlines: the rooms' outlines (to
// tell whether it's inside one); others: the other pieces. Returns { sides: [{ side, d, to, from, hit }], overlaps:
// [names], crosses }: d is the clear distance straight out from that side (the least across its width), to 'wall' or
// the name of the piece it meets; crosses is true where it pokes through a wall or sits outside every room.
export function clearances(f, walls, outlines, others = []) {
  const solid = f.flat ? [] : others.filter(o => o !== f && !o.flat);
  const blocks = walls.map(w => ({ a: w.a, b: w.b, to: 'wall' }));
  for (const o of solid) { const c = corners(o); for (let k = 0; k < 4; k++) blocks.push({ a: c[k], b: c[(k + 1) % 4], to: o.name }); }
  const out = sides(f).map((s, k) => {
    const steps = Math.max(3, Math.ceil(s.len / 0.05));
    let best = { d: Infinity, to: null, from: null, hit: null };
    for (let i = 0; i <= steps; i++) {
      const t = 0.01 + (s.len - 0.02) * (i / steps);
      const p = add(s.a, mul(sub(s.b, s.a), t / s.len));
      for (const b of blocks) {
        const d = ray(p, s.n, b.a, b.b);
        if (d < best.d) best = { d, to: b.to, from: p, hit: add(p, mul(s.n, d)) };
      }
    }
    return { side: SIDES[k], d: best.d, to: best.to, from: best.from, hit: best.hit };
  });
  const mine = corners(f);
  const over = solid.filter(o => overlaps(mine, corners(o))).map(o => o.name);
  // a piece against a wall touches it: its corners are tested a centimetre in, and its sides must cross a wall outright
  const inset = corners({ ...f, w: Math.max(0.01, f.w - 0.02), d: Math.max(0.01, f.d - 0.02) });
  const inRoom = outlines.some(poly => inset.every(p => inside(p, poly)));
  const crosses = !inRoom || walls.some(w => [0, 1, 2, 3].some(k => segmentsCross(inset[k], inset[(k + 1) % 4], w.a, w.b)));
  return { sides: out, overlaps: over, crosses };
}

// A piece moved so a side within `reach` of a wall running alongside it sits against that wall: one wall across the
// piece's width and one along its depth at most.
export function snapPiece(f, walls, reach = 0.08) {
  const best = [null, null]; // [front/back, ends]
  sides(f).forEach((s, k) => {
    const axis = k % 2 === 0 ? 0 : 1;
    for (const w of walls) {
      const L = dist(w.a, w.b);
      if (L < 0.05) continue;
      const u = mul(sub(w.b, w.a), 1 / L);
      if (Math.abs(dot(u, s.n)) > Math.sin((3 * Math.PI) / 180)) continue; // not alongside
      const gap = dot(sub(w.a, s.a), s.n); // from the side out to the wall's line
      if (Math.abs(gap) > reach) continue;
      const [t0, t1] = [dot(sub(s.a, w.a), u), dot(sub(s.b, w.a), u)].sort((x, y) => x - y);
      if (Math.min(t1, L) - Math.max(t0, 0) < 0.05) continue; // not beside this wall
      if (!best[axis] || Math.abs(gap) < Math.abs(best[axis].gap)) best[axis] = { gap, n: s.n };
    }
  });
  let { x, y } = f;
  for (const b of best) if (b) { x += b.n[0] * b.gap; y += b.n[1] * b.gap; }
  return { ...f, x, y };
}

export const pieceSize = (f, units) => `${fmtLength(f.w, units)} × ${fmtLength(f.d, units)}`;

// Pieces as kept in storage, checked: anything malformed is dropped.
export function checkPieces(list) {
  if (!Array.isArray(list)) return [];
  const num = v => typeof v === 'number' && Number.isFinite(v);
  return list.filter(f => f && typeof f.name === 'string' && num(f.w) && num(f.d) && f.w > 0.05 && f.d > 0.05 && f.w < 30 && f.d < 30 &&
    num(f.x) && num(f.y) && Math.abs(f.x) < 200 && Math.abs(f.y) < 200 && num(f.rot ?? 0))
    .slice(0, 80).map(f => ({ name: f.name.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 30) || 'Piece', w: f.w, d: f.d, x: f.x, y: f.y, rot: ((f.rot || 0) % 360 + 360) % 360, ...(f.flat ? { flat: true } : {}) }));
}

// The middle of a room's floor, for a new piece: the middle of its outline's box, or the nearest point inside it.
export function middleOf(outline) {
  const xs = outline.map(p => p[0]), ys = outline.map(p => p[1]);
  const c = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
  if (inside(c, outline)) return c;
  // an L: the middle of the box can be outside; take the centroid of the outline instead, or failing that a corner
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < outline.length; i++) {
    const p = outline[i], q = outline[(i + 1) % outline.length], k = p[0] * q[1] - q[0] * p[1];
    a += k; cx += (p[0] + q[0]) * k; cy += (p[1] + q[1]) * k;
  }
  const g = a ? [cx / (3 * a), cy / (3 * a)] : c;
  return inside(g, outline) ? g : outline[0];
}

export { polygonArea };
