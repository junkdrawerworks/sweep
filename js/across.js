// Across: how far the walls ahead, behind, left and right are from the lidar, and the room's width through it, like a
// laser measure with both ends. The lidar measures from its turret's centre in every direction at once, so front plus
// back is the wall-to-wall distance with nothing to add.
//
// It reads the outline Sweep would draw from the last second of turns (the same plan the live preview draws): the
// wall each direction meets, as a perpendicular distance to that wall's fitted line, so the lidar needn't be aimed
// square at it. The plan has already told walls from furniture standing in front of them and from rooms seen through a
// doorway, using the whole turn, so a bookcase straight ahead doesn't pass for the wall behind it. Where the wall a
// direction meets is one Sweep had to guess (a dashed stretch), or it saw too little of it, it says nothing rather
// than give a wrong number. Front plus back is given only when the two walls are parallel.

import { DEG, rotate, rayToSegment, sub, norm, cross } from './geom.js';

export const DIRECTIONS = { front: 0, right: 90, back: 180, left: 270 };
export const ACROSS = {
  minSeen: 0.6, // metres of a wall that must have been seen, not guessed, for its distance to count
  parallel: 2, // degrees: walls further from parallel than this aren't added together
};

// The wall in one direction (degrees clockwise from the lidar's front): { d, n, from, to, run } in the lidar's own
// frame (x right, y ahead), or { why } where there's none to measure: 'none' or 'guessed'.
export function wallAhead(plan, dir, A = ACROSS) {
  if (!plan || plan.rough || !plan.runs?.length) return { why: 'none' };
  const rot = plan.rotation || 0;
  const v = rotate([Math.sin(dir * DEG), Math.cos(dir * DEG)], rot); // the direction in the plan's squared-up frame
  let hit = null;
  plan.runs.forEach((run, i) => {
    const t = rayToSegment(v, run.a, run.b);
    if (t < (hit ? hit.t : Infinity)) hit = { t, run, i };
  });
  if (!hit) return { why: 'none' };
  // the stretch of the run it meets: a guessed one doesn't count; an opening does (the wall's line runs across it)
  let edge = null, et = Infinity;
  for (const e of hit.run.edges) { const t = rayToSegment(v, e.a, e.b); if (t < et) { et = t; edge = e; } }
  if (!edge || edge.kind === 'inferred') return { why: 'guessed' };
  if (hit.run.seen < A.minSeen) return { why: 'guessed' };
  const u = norm(sub(hit.run.b, hit.run.a));
  const side = cross(u, hit.run.a); // signed distance of the run's line from the lidar
  const d = Math.abs(side);
  const n = side > 0 ? [-u[1], u[0]] : [u[1], -u[0]]; // pointing from the lidar to the wall
  const back = p => rotate(p, -rot);
  return { d, n: back(n), from: back(hit.run.a), to: back(hit.run.b), run: hit.i, opening: edge.kind === 'opening' };
}

function sum(a, b, A) {
  if (!a?.d || !b?.d) return null;
  const angle = Math.acos(Math.min(1, Math.abs(a.n[0] * b.n[0] + a.n[1] * b.n[1]))) / DEG;
  if (angle > A.parallel) return { why: 'parallel', angle };
  return { d: a.d + b.d, angle };
}

// Everything the readout shows, from a plan made of the last few turns.
export function across(plan, A = ACROSS) {
  const out = {};
  for (const [k, dir] of Object.entries(DIRECTIONS)) out[k] = wallAhead(plan, dir, A);
  out.frontBack = sum(out.front, out.back, A);
  out.leftRight = sum(out.left, out.right, A);
  return out;
}
