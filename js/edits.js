// Fixing a plan by hand: an edge set as a wall, door, window, opening or mirror (a mirror is drawn as the wall it hangs
// on), a door or window put into a wall where the lidar couldn't tell, and a wall's length locked to a tape reading.
//
// Edits are kept with the room, in the order they were made, each pinned to where it was on the plan (a point and a
// direction in metres), not to a wall's number: a re-plan (a second look, a new distance correction, Straighten walls)
// can number the walls differently. Each time the plan is made, the edits are played back in order, each looking for its
// edge or wall within 15 cm of where it was and running the same way. One that finds nothing, or that would undo an
// earlier length lock or make the outline cross itself, is left out, and the plan screen says which and why.
//
// A length lock stretches the plan at one end of the wall: everything at or beyond that end moves along the wall by the
// difference, so the walls either side get longer or shorter with it and the outline stays closed. The end chosen is
// the one next to a stretch Sweep had to guess, if there is one, else the wall's far end (going anticlockwise).

import { sub, add, mul, dot, cross, dist, norm, bbox, polygonArea, selfIntersects } from './geom.js';
import { runsFromEdges } from './plan.js';
import { fmtLength } from './units.js';

export const KINDS = ['wall', 'door', 'window', 'opening', 'mirror'];
const REACH = 0.15; // metres: how far an edit's edge may have moved and still be found
const PARALLEL = Math.cos((10 * Math.PI) / 180);

const unit = e => norm(sub(e.b, e.a));
const mid = e => [(e.a[0] + e.b[0]) / 2, (e.a[1] + e.b[1]) / 2];
const r3 = v => Math.round(v * 1000) / 1000;

// Distance from p to segment ab, and how far along it (0 to 1) the nearest point is.
function toSegment(p, a, b) {
  const e = sub(b, a), L2 = dot(e, e);
  const t = L2 ? Math.max(0, Math.min(1, dot(sub(p, a), e) / L2)) : 0;
  return { d: dist(p, add(a, mul(e, t))), t };
}

// The edge an edit points at: running the same way, within REACH of its point.
function findEdge(edges, at, dir) {
  let best = -1, bd = REACH;
  edges.forEach((e, k) => {
    if (dot(unit(e), dir) < PARALLEL) return;
    const { d } = toSegment(at, e.a, e.b);
    if (d <= bd) { bd = d; best = k; }
  });
  return best;
}

// The straight run of walls an edit points at: its line within REACH of the point, the point along it, the same way.
function findRun(runs, at, dir) {
  let best = -1, bd = REACH;
  runs.forEach((r, k) => {
    const u = norm(sub(r.b, r.a));
    if (dot(u, dir) < PARALLEL) return;
    const off = Math.abs(cross(u, sub(at, r.a)));
    const t = dot(sub(at, r.a), u);
    if (t < -0.1 || t > r.len + 0.1) return;
    if (off <= bd) { bd = off; best = k; }
  });
  return best;
}

// Edits as they'd be pinned at another distance correction. A correction scales the whole plan about the lidar (every
// distance is multiplied by it), so an edit made at correction c sits k = correction / c as far from the lidar now, and
// a length it measured is k times as long; a tape reading and a typed width don't change. Each edit made on a plan from
// what the lidar saw carries the correction it was made at (`c`); one without it (or a room from a plan link, whose
// drawing no correction touches) is left as it is. Without this, a 5% correction moves a wall 4 m from the lidar 20 cm,
// past REACH, and the fixes on it are left out.
export function atCorrection(edits, correction) {
  if (!correction || !Array.isArray(edits)) return edits;
  return edits.map(ed => {
    if (!ed || !(ed.c > 0) || Math.abs(ed.c - correction) < 1e-9) return ed;
    const k = correction / ed.c;
    const out = { ...ed, at: ed.at.map(v => r3(v * k)), c: correction };
    if (ed.t === 'kind') out.len = r3(ed.len * k);
    if (ed.t === 'len') out.was = r3(ed.was * k);
    return out;
  });
}

// New edits, from what was tapped on the plan.
export const kindEdit = (edge, kind) => ({ t: 'kind', at: mid(edge).map(r3), dir: unit(edge).map(r3), len: r3(edge.len), kind });
export const addEdit = (edge, at, width, kind) => ({ t: 'add', at: at.map(r3), dir: unit(edge).map(r3), width: r3(width), kind });
export const lockEdit = (run, len) => ({ t: 'len', at: mid(run).map(r3), dir: norm(sub(run.b, run.a)).map(r3), was: r3(run.len), len: r3(len) });

// Where on an edge a tap lands, kept far enough from its ends for a door or window `width` wide to fit; null if it
// can't fit at all.
export function fitOnEdge(edge, at, width) {
  if (edge.len < width + 0.02) return null;
  const u = unit(edge);
  const t = Math.max(width / 2 + 0.01, Math.min(edge.len - width / 2 - 0.01, dot(sub(at, edge.a), u)));
  return add(edge.a, mul(u, t));
}

// Stretch: every point at or beyond the plane through `at`, square to u (on the side u points to), moves by d along u.
// Points up to 5 cm short of the plane go too: a wall's corners can sit a hair either side of its line.
function stretch(points, at, u, d) {
  const o = [at[0], at[1]]; // `at` may be one of the points
  const moving = points.filter(p => dot(sub(p, o), u) >= -0.05);
  for (const p of new Set(moving)) { p[0] += u[0] * d; p[1] += u[1] * d; }
}

// The plan with the edits played back. Returns { plan, missed: [{ i, why }] }: why is 'gone' (nothing there to fix
// now), 'clash' (it would change a wall already locked to the tape) or 'shape' (the outline would cross itself).
export function applyEdits(base, edits = []) {
  if (!edits || !edits.length) return { plan: base, missed: [] };
  let edges = base.edges.map(e => ({ a: [e.a[0], e.a[1]], b: [e.b[0], e.b[1]], kind: e.kind, len: e.len, mirror: !!e.mirror }));
  let objects = (base.objects || []).map(o => o.map(p => [p[0], p[1]]));
  let locks = []; // the locks applied so far: where their wall is now, and its length
  const missed = [];
  const snapshot = () => JSON.stringify({ edges, objects, locks });
  const restore = s => { ({ edges, objects, locks } = JSON.parse(s)); };
  edits.forEach((ed, i) => {
    if (!ed || !Array.isArray(ed.at) || !Array.isArray(ed.dir)) { missed.push({ i, why: 'gone' }); return; }
    if (ed.t === 'kind') {
      const k = findEdge(edges, ed.at, ed.dir);
      if (k < 0 || Math.abs(edges[k].len - ed.len) > Math.max(REACH, 0.25 * ed.len)) { missed.push({ i, why: 'gone' }); return; }
      edges[k].kind = ed.kind === 'mirror' ? 'wall' : ed.kind;
      edges[k].mirror = ed.kind === 'mirror';
    } else if (ed.t === 'add') {
      const k = findEdge(edges, ed.at, ed.dir);
      const e = k < 0 ? null : edges[k];
      const c = e && fitOnEdge(e, ed.at, ed.width);
      if (!c || dist(c, ed.at) > REACH) { missed.push({ i, why: 'gone' }); return; }
      const u = unit(e), p = sub(c, mul(u, ed.width / 2)), q = add(c, mul(u, ed.width / 2));
      const parts = [
        { a: e.a, b: p, kind: e.kind, len: dist(e.a, p) },
        { a: [p[0], p[1]], b: q, kind: ed.kind, len: ed.width },
        { a: [q[0], q[1]], b: e.b, kind: e.kind, len: dist(q, e.b) },
      ].filter(x => x.len >= 0.005);
      edges.splice(k, 1, ...parts);
    } else if (ed.t === 'len') {
      const runs = runsFromEdges(edges);
      const k = findRun(runs, ed.at, ed.dir);
      if (k < 0 || Math.abs(runs[k].len - ed.was) > Math.max(0.3, 0.25 * ed.was)) { missed.push({ i, why: 'gone' }); return; }
      const before = snapshot();
      const r = runs[k];
      const u = norm(sub(r.b, r.a));
      const d = ed.len - r.len;
      // stretch at the end next to a guess, else the far end
      const n = edges.length;
      const firstE = edges.indexOf(r.edges[0]), lastE = edges.indexOf(r.edges.at(-1));
      const guessAtStart = r.edges[0].kind === 'inferred' || edges[(firstE - 1 + n) % n].kind === 'inferred';
      const guessAtEnd = r.edges.at(-1).kind === 'inferred' || edges[(lastE + 1) % n].kind === 'inferred';
      const atStart = guessAtStart && !guessAtEnd;
      const pts = edges.flatMap(e => [e.a, e.b]).concat(objects.flat()).concat(locks.map(l => l.at));
      const dirs = edges.map(e => (e.len > 0.001 ? unit(e) : null));
      if (atStart) stretch(pts, r.a, mul(u, -1), d); else stretch(pts, r.b, u, d);
      for (const e of edges) e.len = dist(e.a, e.b);
      // still a sensible outline (no edge turned back on itself), and every earlier lock still holds
      const ring = edges.map(e => e.a);
      const now = runsFromEdges(edges);
      const broken = locks.some(l => { const j = findRun(now, l.at, l.dir); return j < 0 || Math.abs(now[j].len - l.len) > 0.01; });
      const folded = edges.some((e, q) => dirs[q] && e.len > 0.001 && dot(unit(e), dirs[q]) < 0.5);
      if (broken || folded || selfIntersects(ring) || polygonArea(ring) <= 0.05) {
        restore(before);
        missed.push({ i, why: broken ? 'clash' : 'shape' });
        return;
      }
      const j = findRun(now, atStart ? add(ed.at, mul(u, -d / 2)) : add(ed.at, mul(u, d / 2)), ed.dir);
      const where = j >= 0 ? mid(now[j]) : ed.at;
      locks.push({ at: [where[0], where[1]], dir: ed.dir, len: ed.len });
    } else missed.push({ i, why: 'gone' });
  });
  edges = edges.filter(e => e.len >= 0.001);
  const outline = edges.map(e => e.a);
  const runs = runsFromEdges(edges);
  for (const r of runs) {
    const l = locks.find(x => findRun([r], x.at, x.dir) === 0);
    if (l) r.locked = l.len;
  }
  const perimeter = runs.reduce((s, r) => s + r.len, 0);
  const seen = edges.filter(e => e.kind === 'wall').reduce((s, e) => s + e.len, 0);
  return {
    plan: {
      ...base, outline, edges, runs, openings: runs.flatMap(r => r.openings), objects,
      box: bbox(outline), area: Math.abs(polygonArea(outline)), perimeter, seenShare: perimeter ? seen / perimeter : 0, edited: true,
    },
    missed,
  };
}

const NAME = { wall: 'Wall', door: 'Door', window: 'Window', opening: 'Opening', mirror: 'Mirror' };

// Which wall (numbered as on the plan) a point and direction are on now, or 0.
export function wallNumber(plan, at, dir) {
  const k = findRun(plan.runs, at, dir);
  return k + 1;
}

// One line for the list of fixes.
export function editText(ed, plan, units) {
  const n = wallNumber(plan, ed.at, ed.dir);
  const inWall = n ? ` in wall ${n}` : '';
  if (ed.t === 'len') return `Wall${n ? ` ${n}` : ''} locked to ${fmtLength(ed.len, units)}`;
  if (ed.t === 'add') return `${NAME[ed.kind]}, ${fmtLength(ed.width, units)}, added${n ? ` to wall ${n}` : ''}`;
  if (ed.kind === 'mirror') return `Mirror${inWall}, drawn as wall`;
  return `${NAME[ed.kind]}, ${fmtLength(ed.len, units)},${inWall ? `${inWall}` : ''}`.replace(/,$/, '');
}

export const WHY = {
  gone: 'the plan changed there',
  clash: 'it would change a wall already locked to the tape',
  shape: 'the outline would cross itself',
};

// Edits as kept in storage, checked: anything malformed is dropped rather than breaking the room.
export function checkEdits(list) {
  if (!Array.isArray(list)) return [];
  const pt = p => Array.isArray(p) && p.length === 2 && p.every(v => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1000);
  const pos = v => typeof v === 'number' && Number.isFinite(v) && v > 0 && v < 100;
  return list.filter(e => e && pt(e.at) && pt(e.dir) && (
    (e.t === 'kind' && KINDS.includes(e.kind) && pos(e.len)) ||
    (e.t === 'add' && ['door', 'window', 'opening'].includes(e.kind) && pos(e.width)) ||
    (e.t === 'len' && pos(e.len) && pos(e.was))
  )).slice(0, 200).map(e => {
    if (e.c === undefined || (typeof e.c === 'number' && e.c > 0.5 && e.c < 2)) return e;
    const { c, ...rest } = e; // a correction no tape check could give: as if made with none recorded
    return rest;
  });
}
