// The live preview: the outline Sweep would draw from the last second of turns, worked out about once a second while
// the live view is open (in a worker, js/preview-worker.js, where the browser has one), so you can move the lidar
// before you capture rather than after. It isn't the plan a capture gives: fewer turns make a rougher outline.
// The Across readout (js/across.js) reads its walls too.

import { makePlan } from './plan.js';
import { makeLook } from './capture.js';

// What the worker is sent: the last few turns as one look (plain arrays and typed arrays, which copy cheaply).
export function previewLook(revs) {
  const look = makeLook(revs);
  return { revs: look.revs, q6: look.q6, q2: look.q2, starts: look.starts, ...(look.passes ? { passes: look.passes } : {}) };
}

// A small plan, as much as the live view and Across need: walls in the plan's squared-up frame, its turn from the
// lidar's frame, and how much of the outline was seen.
export function previewOf(look, { correction = 1, straighten = true } = {}) {
  const plan = makePlan([look], { correction, straighten });
  const pt = p => [p[0], p[1]];
  return {
    rotation: plan.rotation,
    rough: plan.rough,
    seenShare: plan.seenShare,
    blocked: plan.blocked.reduce((s, b) => s + b.width, 0),
    // the longest stretch Sweep had to guess, in metres: a corner it can't see from here
    guessed: plan.edges.filter(e => e.kind === 'inferred').reduce((m, e) => Math.max(m, e.len), 0),
    runs: plan.runs.map(r => ({
      a: pt(r.a), b: pt(r.b), len: r.len, seen: r.seen,
      edges: r.edges.map(e => ({ a: pt(e.a), b: pt(e.b), kind: e.kind, len: e.len })),
    })),
  };
}
