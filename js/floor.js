// Rooms placed together into one floor plan.
//
// Each saved room is drawn in its own frame, with the lidar at the origin and the walls squared to the axes. On a
// floor, a room gets a placement: a turn (a quarter turn at a time, so its walls stay square with the others') and a
// shift. Joining two rooms at the doorway they share turns the new room so the two doorways face each other and moves
// it so they line up across an inside wall. Dragging a room by hand snaps it to the nearest parallel wall of a room
// already placed: across an inside wall from a wall facing it, or in line with a wall facing the same way.
//
// Two captures that overlap are parts of one room (an L measured one leg at a time, from a spot in each), and are
// drawn as one: the outline both of them cover, with the doorways and walls each saw. Where one capture claims floor
// that the other saw a wall in front of (straight out from that wall, and behind it as that capture's lidar saw it),
// the wall wins: the claim was a guess past it, or a room seen through a doorway.

import { rotate, sub, add, mul, dot, cross, dist, bbox, polygonArea } from './geom.js';
import { boolean, intersection, union, inside, tidy, grow } from './clip.js';
import { runsFromEdges } from './plan.js';

// Wall thicknesses, in metres: a framed inside wall (2x4 studs and drywall, 4½″) and an outside wall (6″).
export const WALLS = { inner: 0.1143, outer: 0.1524 };
// Overlap that makes two captures parts of one room (m²).
export const JOIN_AREA = 0.5;

// A turn in degrees, exact for quarter turns, so walls joined end to end stay exactly in line.
function turn(p, deg) {
  const q = ((deg % 360) + 360) % 360;
  if (q === 0) return [p[0], p[1]];
  if (q === 90) return [-p[1], p[0]];
  if (q === 180) return [-p[0], -p[1]];
  if (q === 270) return [p[1], -p[0]];
  return rotate(p, deg);
}
export const place = (p, pl) => { const q = turn(p, pl.rot || 0); return [q[0] + (pl.x || 0), q[1] + (pl.y || 0)]; };
export const unplace = (p, pl) => turn([p[0] - (pl.x || 0), p[1] - (pl.y || 0)], -(pl.rot || 0));

// An edge's outward normal: plans run anticlockwise, so outside is on the right.
export function outward(e) {
  const L = dist(e.a, e.b) || 1;
  return [(e.b[1] - e.a[1]) / L, -(e.b[0] - e.a[0]) / L];
}
const mid = e => [(e.a[0] + e.b[0]) / 2, (e.a[1] + e.b[1]) / 2];

// A plan moved onto the floor: everything the drawings and the figures use, in the floor's frame.
export function placedPlan(plan, pl) {
  const P = p => place(p, pl);
  const edges = plan.edges.map(e => ({ a: P(e.a), b: P(e.b), kind: e.kind, len: e.len }));
  const runs = runsFromEdges(edges);
  const outline = plan.outline.map(P);
  return {
    ...plan,
    outline, edges, runs,
    openings: runs.flatMap(r => r.openings),
    objects: (plan.objects || []).map(o => o.map(P)),
    furniture: (plan.furniture || []).map(f => ({ ...f, ...xy(P([f.x, f.y])), rot: (f.rot || 0) + (pl.rot || 0) })),
    lidar: P(plan.lidar || [0, 0]),
    points: [],
    box: bbox(outline),
    placement: pl,
  };
}
const xy = p => ({ x: p[0], y: p[1] });

// The placement that joins room B (a plan in its own frame) to room A (already on the floor) at a doorway: B turned so
// its doorway faces A's, and moved so the two line up, centre to centre, across an inside wall `inner` thick. `gap` is
// how much the two doorways' widths differ, which says whether they're really the same doorway.
export function joinAtDoor(opA, opB, inner = WALLS.inner) {
  const nA = outward(opA), nB = outward(opB);
  const want = Math.atan2(-nA[1], -nA[0]), have = Math.atan2(nB[1], nB[0]);
  let rot = ((want - have) * 180) / Math.PI;
  rot = ((rot % 360) + 360) % 360;
  const quarter = Math.round(rot / 90) * 90;
  if (Math.abs(rot - quarter) < 4) rot = quarter % 360; // squared-up plans: a quarter turn
  const c = turn(mid(opB), rot);
  const target = add(mid(opA), mul(nA, inner));
  return { rot, x: target[0] - c[0], y: target[1] - c[1], gap: Math.abs(opA.width - opB.width) };
}

// How far to move a room being placed (on the floor already, at its trial place) so its walls meet the nearest parallel
// walls of the rooms already placed: across an inside wall from one facing it, or in line with one facing the same way.
// At most `reach` in each direction, along two directions at most. Returns [dx, dy] and the walls it snapped to.
export function snapToWalls(moving, others, { inner = WALLS.inner, reach = 0.3 } = {}) {
  const cands = [];
  const cos3 = Math.cos((3 * Math.PI) / 180);
  // only walls the lidar mostly saw: a guessed one can be off by a few centimetres, and would pull the room off with it
  const firm = r => r.edges.filter(e => e.kind !== 'inferred').reduce((t, e) => t + e.len, 0) >= Math.min(1, 0.3 * r.len);
  for (const r of moving.runs) {
    if (!firm(r)) continue;
    const nr = outward(r);
    for (const o of others) for (const s of o.runs) {
      if (!firm(s)) continue;
      const ns = outward(s);
      const c = dot(nr, ns);
      if (Math.abs(c) < cos3) continue;
      const u = [-ns[1], ns[0]];
      const [t0, t1] = [dot(r.a, u), dot(r.b, u)].sort((x, y) => x - y);
      const [s0, s1] = [dot(s.a, u), dot(s.b, u)].sort((x, y) => x - y);
      // across a wall: they must face each other along some of their length. In line: end to end will do (two rooms
      // whose front walls are on one outside wall), as long as they're close.
      const along = Math.min(t1, s1) - Math.max(t0, s0);
      if (c < 0 ? along < 0.05 : along < -0.5) continue;
      const gap = dot(sub(r.a, s.a), ns);
      const move = (c < 0 ? inner : 0) - gap;
      if (Math.abs(move) <= reach) cands.push({ n: ns, move, run: s });
    }
  }
  if (!cands.length) return { shift: [0, 0], snaps: [] };
  cands.sort((p, q) => Math.abs(p.move) - Math.abs(q.move));
  const first = cands[0];
  const second = cands.find(c => Math.abs(cross(c.n, first.n)) > 0.5);
  if (!second) return { shift: mul(first.n, first.move), snaps: [first] };
  // a shift d with d·n1 = move1 and d·n2 = move2
  const [a, b] = first.n, [c2, d2] = second.n;
  const det = a * d2 - b * c2;
  const shift = [(first.move * d2 - b * second.move) / det, (a * second.move - first.move * c2) / det];
  return { shift, snaps: [first, second] };
}

// How much two rooms on the floor overlap (m²).
export function overlap(A, B) {
  const a = A.box, b = B.box;
  if (Math.min(a.maxx, b.maxx) - Math.max(a.minx, b.minx) <= 0 || Math.min(a.maxy, b.maxy) - Math.max(a.miny, b.miny) <= 0) return 0;
  return intersection([{ pts: A.outline }, { pts: B.outline }]).reduce((s, l) => s + Math.max(0, l.area), 0);
}

// Which rooms on the floor are parts of one room: those that overlap by JOIN_AREA or more, unless the person said
// they're separate rooms. Returns groups of indices, and the pairs that overlap without being joined (warnings).
export function groupRooms(placed, separate = []) {
  const n = placed.length;
  const up = placed.map((_, i) => i);
  const find = i => (up[i] === i ? i : (up[i] = find(up[i])));
  const apart = new Set(separate.map(([p, q]) => [p, q].sort().join('|')));
  const clashes = [];
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const area = overlap(placed[i], placed[j]);
    if (area < 0.02) continue;
    const ids = [placed[i].id, placed[j].id].sort().join('|');
    if (area >= JOIN_AREA && !apart.has(ids)) up[find(j)] = find(i);
    else clashes.push({ i, j, area });
  }
  const groups = new Map();
  for (let i = 0; i < n; i++) (groups.get(find(i)) || groups.set(find(i), []).get(find(i))).push(i);
  return { groups: [...groups.values()], clashes };
}

// Where one capture's seen walls say the room isn't: for each straight stretch of wall, opening or doorway it saw, the
// floor straight out beyond it that its lidar would also have had to see through it to reach; and beyond each outside
// corner between two such stretches, the quarter beyond both. At an inside corner 3 cm is left off the stretch, so a
// corner two captures put a centimetre apart doesn't nibble at the other's floor.
function wallShadows(part, far = 60, trim = 0.03) {
  const L = part.lidar;
  const E = part.edges, n = E.length;
  if (!L || n < 3 || !inside(L, E.map(e => e.a))) return [];
  const seen = e => e.kind !== 'inferred';
  const unit = e => mul(sub(e.b, e.a), 1 / (dist(e.a, e.b) || 1));
  const straight = (e, f) => dist(e.b, f.a) < 1e-6 && Math.abs(cross(unit(e), unit(f))) < 0.02 && dot(unit(e), unit(f)) > 0;
  const carries = i => seen(E[i]) && seen(E[(i - 1 + n) % n]) && straight(E[(i - 1 + n) % n], E[i]);
  let first = 0;
  while (first < n && carries(first)) first++;
  if (first === n) return [];
  // the straight seen stretches, each as the edges before and after it and its two ends
  const stretches = [];
  for (let k = 0; k < n; k++) {
    const i = (first + k) % n;
    if (!seen(E[i])) continue;
    if (carries(i) && stretches.length) { stretches.at(-1).b = E[i].b; stretches.at(-1).last = i; continue; }
    stretches.push({ a: E[i].a, b: E[i].b, first: i, last: i });
  }
  const out = [];
  const left = (e, f) => cross(unit(e), unit(f)) > 1e-6; // an outside corner, on an anticlockwise loop
  for (const st of stretches) {
    const before = E[(st.first - 1 + n) % n], after = E[(st.last + 1) % n];
    const self = { a: st.a, b: st.b };
    const len = dist(st.a, st.b);
    const outStart = seen(before) && left(before, self), outEnd = seen(after) && left(self, after);
    const u = mul(sub(st.b, st.a), 1 / len), nn = outward(self);
    const p0 = outStart ? st.a : add(st.a, mul(u, trim)), p1 = outEnd ? st.b : sub(st.b, mul(u, trim));
    if (dist(p0, p1) < 0.05 || dot(sub(p1, p0), u) <= 0) continue;
    let poly = [p0, p1, add(p1, mul(nn, far)), add(p0, mul(nn, far))];
    // only what's behind it from the lidar: between the rays through its two ends
    if (cross(sub(p0, L), sub(p1, L)) > 0) {
      poly = clipHalf(poly, q => cross(sub(p0, L), sub(q, L)));
      poly = clipHalf(poly, q => cross(sub(q, L), sub(p1, L)));
    }
    if (poly.length >= 3 && Math.abs(polygonArea(poly)) > 1e-4) out.push(poly);
    if (outEnd) {
      const na = outward(after), c = st.b;
      out.push([c, add(c, mul(nn, far)), add(c, mul(add(nn, na), far)), add(c, mul(na, far))]);
    }
  }
  return out;
}

// A convex polygon cut to where side(q) >= 0 (Sutherland-Hodgman, one plane).
function clipHalf(poly, side) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    const sp = side(p), sq = side(q);
    if (sp >= 0) out.push(p);
    if ((sp >= 0) !== (sq >= 0)) { const t = sp / (sp - sq); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
  }
  return out;
}

// Parts of one room (plans on the floor) drawn as one: a plan with the joined outline, in the floor's frame.
export function mergeParts(parts) {
  if (parts.length === 1) return parts[0];
  const polys = parts.map(p => ({ pts: p.edges.map(e => e.a), kinds: p.edges.map(e => e.kind) }));
  const owner = [];
  parts.forEach((p, q) => { for (const s of wallShadows(p)) { polys.push({ pts: s }); owner.push(q); } });
  const k = parts.length;
  const rule = m => {
    let any = false;
    for (let i = 0; i < k; i++) if (m[i]) { any = true; break; }
    if (!any) return false;
    for (let c = 0; c < owner.length; c++) if (m[k + c] && !m[owner[c]]) return false;
    return true;
  };
  const loops = boolean(polys, rule).filter(l => l.area > 0).sort((a, b) => b.area - a.area);
  if (!loops.length) return parts[0];
  const loop = tidy(loops[0], 0.06);
  const edges = [];
  loop.pts.forEach((a, i) => {
    const b = loop.pts[(i + 1) % loop.pts.length];
    const len = dist(a, b);
    if (len >= 0.001) edges.push({ a, b, kind: loop.kinds[i], len });
  });
  const runs = runsFromEdges(edges);
  const perimeter = runs.reduce((s, r) => s + r.len, 0);
  const seen = edges.filter(e => e.kind !== 'inferred').reduce((s, e) => s + e.len, 0);
  return {
    rotation: 0, turns: [0], unaligned: [], lidar: parts[0].lidar,
    outline: loop.pts, edges, runs, openings: runs.flatMap(r => r.openings),
    objects: parts.flatMap(p => p.objects || []),
    furniture: parts.flatMap(p => p.furniture || []),
    occluders: [], points: [], blocked: [],
    box: bbox(loop.pts), area: Math.abs(polygonArea(loop.pts)), perimeter, seenShare: perimeter ? seen / perimeter : 0,
    rough: false, parts: parts.length,
  };
}

// The floor's figures, from its rooms (parts already joined): the overall size across the rooms, the floor inside the
// walls (each room's own area, added up), and an estimate of the area to the outside walls: every room grown by half an
// inside wall, so rooms side by side meet in the middle of the wall between them, joined, then grown out to the outside
// face of an outside wall. Space nobody measured (halls, closets, stairs) is only in it where rooms enclose it.
export function floorFigures(rooms, { inner = WALLS.inner, outer = WALLS.outer } = {}) {
  if (!rooms.length) return { box: bbox([[0, 0]]), inside: 0, outside: 0, footprint: [] };
  const box = bbox(rooms.flatMap(r => r.outline));
  const insideArea = rooms.reduce((s, r) => s + r.area, 0);
  const grown = rooms.map(r => ({ pts: grow(polygonArea(r.outline) < 0 ? r.outline.slice().reverse() : r.outline, inner / 2) }));
  const footprint = union(grown).filter(l => l.area > 0.05).map(l => grow(tidy(l, 0.01).pts, Math.max(0, outer - inner / 2)));
  const outsideArea = footprint.reduce((s, p) => s + Math.abs(polygonArea(p)), 0);
  return { box, inside: insideArea, outside: outsideArea, footprint, outsideBox: bbox(footprint.flat()) };
}

// A floor's placements as they'd be at another distance correction. Each room planned from what the lidar saw grows or
// shrinks about its lidar with the correction, so the places of those rooms scale too, about the floor's origin: the
// whole floor then scales as one, and rooms joined at a doorway stay joined. A floor keeps the correction its places
// were made at (`c`; one without it is taken to be at this one). Rooms from plan links don't change, nor do their places.
export function floorAt(floor, correction, fromLink = () => false) {
  if (!floor || !(correction > 0)) return floor;
  if (!(floor.c > 0.5 && floor.c < 2)) return { ...floor, c: correction }; // none, or none a tape check could give
  if (Math.abs(floor.c - correction) < 1e-9) return floor;
  const k = correction / floor.c, r4 = v => Math.round(v * 10000) / 10000;
  return { ...floor, c: correction, rooms: floor.rooms.map(r => (fromLink(r.id) ? r : { ...r, x: r4((r.x || 0) * k), y: r4((r.y || 0) * k) })) };
}

// Somewhere to put a room newly added to the floor: to the right of what's there, a metre clear, bottoms level.
export function besideFloor(plan, placed) {
  if (!placed.length) return { rot: 0, x: 0, y: 0 };
  const all = bbox(placed.flatMap(p => p.outline));
  const b = plan.box || bbox(plan.outline);
  return { rot: 0, x: all.maxx + 1 - b.minx, y: all.miny - b.miny };
}

// A union of plain outlines, for tests and the footprint: re-exported so callers don't reach into clip.js.
export { union };
