// A plan's drawing on its own, without what the lidar saw: the outline's edges (wall, inferred or opening) and the
// furniture, in metres, squared up as the plan was. It's what a plan link carries, and what a room saved from a link
// keeps. Such a room can be drawn, measured, exported and shared again, but not re-planned or checked against a tape.
//
// A plan link puts the drawings of one or more rooms in the address's fragment (#plan=…), which browsers never send to
// a server: millimetre coordinates, each point stored as the step from the one before, as JSON, deflated and written in
// base64url. A sample room comes to about 200 characters.

import { runsFromEdges } from './plan.js';
import { bbox, dist, polygonArea } from './geom.js';

// door and window: openings marked by hand (js/edits.js)
const KIND = { w: 'wall', i: 'inferred', o: 'opening', d: 'door', n: 'window' };
const CODE = { wall: 'w', inferred: 'i', opening: 'o', door: 'd', window: 'n' };
const mm = v => Math.round(v * 1000) / 1000;

// What a link or a saved room may hold, so a damaged or hostile link can't make the page draw something absurd.
export const LIMITS = { rooms: 60, points: 1000, objects: 60, objectPoints: 100, reach: 100, name: 40, inflated: 1 << 20 };

// The drawing of a plan from makePlan (or from planFromShape).
export function shapeOf(plan) {
  const pts = [], kinds = [];
  for (const e of plan.edges) {
    pts.push([mm(e.a[0]), mm(e.a[1])]);
    kinds.push(CODE[e.kind] || 'w');
  }
  return { pts, kinds: kinds.join(''), objects: (plan.objects || []).map(o => o.map(p => [mm(p[0]), mm(p[1])])) };
}

const isPoint = p => Array.isArray(p) && p.length === 2 && p.every(v => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= LIMITS.reach);

// A shape as kept in storage or a backup, checked; throws if it isn't one.
export function checkShape(shape) {
  if (!shape || !Array.isArray(shape.pts) || typeof shape.kinds !== 'string') throw new Error('damaged');
  const { pts, kinds } = shape;
  const objects = shape.objects ?? [];
  if (pts.length < 3 || pts.length > LIMITS.points || kinds.length !== pts.length || !/^[wiodn]+$/.test(kinds)) throw new Error('damaged');
  if (!pts.every(isPoint)) throw new Error('damaged');
  if (!Array.isArray(objects) || objects.length > LIMITS.objects) throw new Error('damaged');
  for (const o of objects) {
    if (!Array.isArray(o) || o.length < 3 || o.length > LIMITS.objectPoints || !o.every(isPoint)) throw new Error('damaged');
  }
  if (Math.abs(polygonArea(pts)) < 0.05) throw new Error('damaged');
  return { pts: pts.map(p => [p[0], p[1]]), kinds, objects: objects.map(o => o.map(p => [p[0], p[1]])) };
}

// A plan, as makePlan gives one, from a drawing: everything the plan screen, the exports and the sheet use.
export function planFromShape(shape) {
  let pts = shape.pts.map(p => [p[0], p[1]]);
  let kinds = [...shape.kinds].map(c => KIND[c] || 'wall');
  if (polygonArea(pts) < 0) { // drawn clockwise: plans run anticlockwise, and their dimensions go outside
    const n = pts.length, rp = [], rk = [];
    for (let i = n - 1; i >= 0; i--) { rp.push(pts[(i + 1) % n]); rk.push(kinds[i]); }
    pts = rp; kinds = rk;
  }
  const edges = [];
  pts.forEach((a, i) => {
    const b = pts[(i + 1) % pts.length];
    const len = dist(a, b);
    if (len >= 0.001) edges.push({ a, b, kind: kinds[i], len });
  });
  const runs = runsFromEdges(edges);
  const perimeter = runs.reduce((s, r) => s + r.len, 0);
  const seen = edges.filter(e => e.kind === 'wall').reduce((s, e) => s + e.len, 0);
  return {
    rotation: 0, turns: [0], unaligned: [], lidar: [0, 0],
    outline: pts, edges, runs, openings: runs.flatMap(r => r.openings),
    objects: (shape.objects || []).map(o => o.map(p => [p[0], p[1]])),
    occluders: [], points: [], blocked: [],
    box: bbox(pts), area: Math.abs(polygonArea(pts)), perimeter, seenShare: perimeter ? seen / perimeter : 0,
    rough: false, fromShape: true,
  };
}

// ---------- plan links ----------

function pack(points) {
  const out = [];
  let px = 0, py = 0;
  for (const p of points) {
    const x = Math.round(p[0] * 1000), y = Math.round(p[1] * 1000);
    out.push(x - px, y - py);
    px = x; py = y;
  }
  return out;
}

function unpack(arr, max) {
  if (!Array.isArray(arr) || arr.length % 2 || arr.length < 6 || arr.length > max * 2) throw new Error('damaged');
  const out = [];
  let x = 0, y = 0;
  for (let i = 0; i < arr.length; i += 2) {
    if (!Number.isInteger(arr[i]) || !Number.isInteger(arr[i + 1])) throw new Error('damaged');
    x += arr[i]; y += arr[i + 1];
    out.push([x / 1000, y / 1000]);
  }
  return out;
}

function toB64url(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64url(text) {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) throw new Error('damaged');
  let s;
  try { s = atob(text.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((text.length + 3) % 4)); } catch { throw new Error('damaged'); }
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
  return b;
}

// Bytes through a (de)compression stream, stopping at `cap` bytes out, so a hostile link can't inflate without end.
async function through(bytes, stream, cap = Infinity) {
  const reader = new Blob([bytes]).stream().pipeThrough(stream).getReader();
  const parts = [];
  let total = 0;
  for (;;) {
    let r;
    try { r = await reader.read(); } catch { throw new Error('damaged'); }
    if (r.done) break;
    total += r.value.length;
    if (total > cap) { reader.cancel().catch(() => {}); throw new Error('damaged'); }
    parts.push(r.value);
  }
  const out = new Uint8Array(total);
  let k = 0;
  for (const p of parts) { out.set(p, k); k += p.length; }
  return out;
}

export const canLink = () => typeof CompressionStream === 'function' && typeof DecompressionStream === 'function';

// rooms: [{ name, shape }]. Returns the text that goes after #plan=.
export async function encodeLink(rooms, units) {
  const doc = {
    v: 1,
    u: units === 'm' ? 'm' : 'ft',
    r: rooms.slice(0, LIMITS.rooms).map(r => ({
      n: String(r.name || 'Room').slice(0, LIMITS.name),
      p: pack(r.shape.pts),
      k: r.shape.kinds,
      o: (r.shape.objects || []).slice(0, LIMITS.objects).map(pack),
    })),
  };
  return toB64url(await through(new TextEncoder().encode(JSON.stringify(doc)), new CompressionStream('deflate-raw')));
}

// The rooms in a link's text: { units, rooms: [{ name, shape }] }. Throws Error('damaged') for a link that's been cut
// short or changed, and Error('unsupported') where the browser can't unpack one.
export async function decodeLink(text) {
  if (typeof DecompressionStream !== 'function') throw new Error('unsupported');
  const bytes = fromB64url(String(text).trim());
  let doc;
  try { doc = JSON.parse(new TextDecoder().decode(await through(bytes, new DecompressionStream('deflate-raw'), LIMITS.inflated))); } catch { throw new Error('damaged'); }
  if (!doc || doc.v !== 1 || !Array.isArray(doc.r) || !doc.r.length || doc.r.length > LIMITS.rooms) throw new Error('damaged');
  const rooms = doc.r.map(r => {
    if (!r || typeof r !== 'object') throw new Error('damaged');
    // control characters, and the bidi controls that would turn round the figures written after a name ("‮evil: 9′ 10″"
    // reads backwards), go
    const name = (typeof r.n === 'string' ? r.n : '').replace(/[\u0000-\u001f\u007f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, LIMITS.name) || 'Room';
    if (!Array.isArray(r.o ?? []) || (r.o ?? []).length > LIMITS.objects) throw new Error('damaged');
    const shape = checkShape({ pts: unpack(r.p, LIMITS.points), kinds: r.k, objects: (r.o ?? []).map(o => unpack(o, LIMITS.objectPoints)) });
    return { name, shape };
  });
  return { units: doc.u === 'm' ? 'm' : 'ft', rooms };
}
