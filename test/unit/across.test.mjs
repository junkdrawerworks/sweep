// Across: wall-to-wall distances read off the live preview's plan. In the sample rooms they match the rooms' true
// sizes; over random spots and headings it gives a figure almost everywhere, and a wrong one (off by more than 2 cm
// and 1%) hardly ever; at the datasheet's worst noise too. A guessed wall gives nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SimLidar, SAMPLE_ROOMS } from '../../js/sim.js';
import { Parser, CMD, TYPE, LENGTH, command } from '../../js/protocol.js';
import { Revolutions } from '../../js/capture.js';
import { across, wallAhead, DIRECTIONS } from '../../js/across.js';
import { previewLook, previewOf } from '../../js/preview.js';
import { planFromShape } from '../../js/shape.js';
import { rng, DEG } from '../../js/geom.js';

// The last n turns of the simulated lidar, as the live view keeps them.
function turns(spec, { n = 6, seed = 4, noise } = {}) {
  const sim = new SimLidar(spec, { seed, noise });
  const parser = new Parser();
  sim.connect(b => parser.push(b));
  const revs = [];
  let t = 0;
  const R = new Revolutions(r => revs.push(r));
  parser.onNodes = nodes => R.push(nodes, t);
  parser.expect(TYPE.SCAN, LENGTH.SCAN).catch(() => {});
  sim.receive(command(CMD.SCAN));
  while (revs.length < n + 1) { sim.tick(10); t += 10; }
  return revs.slice(-n);
}
const live = (spec, o) => previewOf(previewLook(turns(spec, o)));

test('the sample rooms, as the demo shows them: front plus back and left plus right are the rooms’ sizes', () => {
  // living room 4.57 x 5.79, kitchen 6.10 x 4.90 (through its wide part), bedroom 3.66 x 4.27; the lidar turned 14,
  // -8 and 31 degrees from square, and the simulated person standing beside it
  const truth = [[5.79, 4.57], [4.9, 6.1], [4.27, 3.66]];
  SAMPLE_ROOMS.forEach((spec, i) => {
    const a = across(live(spec));
    assert.ok(Math.abs(a.frontBack.d - truth[i][0]) < 0.015, `${spec.name}: front + back ${a.frontBack.d}`);
    assert.ok(Math.abs(a.leftRight.d - truth[i][1]) < 0.015, `${spec.name}: left + right ${a.leftRight.d}`);
    assert.ok(a.frontBack.angle <= 2 && a.leftRight.angle <= 2);
  });
});

// The true distance straight ahead: square to the edge of the room's outline that the direction meets (doors and
// windows count as their wall's line; furniture doesn't count: Across measures to the walls).
function truthAt(spec, sc, dir) {
  const phi = (sc.heading + dir) * DEG, u = [Math.sin(phi), Math.cos(phi)];
  const V = spec.outline;
  let best = null;
  V.forEach((a, i) => {
    const b = V[(i + 1) % V.length], e = [b[0] - a[0], b[1] - a[1]];
    const den = u[0] * e[1] - u[1] * e[0];
    if (Math.abs(den) < 1e-12) return;
    const w = [a[0] - sc.x, a[1] - sc.y];
    const t = (w[0] * e[1] - w[1] * e[0]) / den, k = (w[0] * u[1] - w[1] * u[0]) / den;
    if (t > 1e-6 && k >= 0 && k <= 1 && (!best || t < best.t)) {
      const L = Math.hypot(e[0], e[1]);
      best = { t, d: Math.abs((e[1] * w[0] - e[0] * w[1]) / L) };
    }
  });
  return best.d;
}
const inside = (V, x, y) => {
  let c = false;
  for (let i = 0, j = V.length - 1; i < V.length; j = i++) if ((V[i][1] > y) !== (V[j][1] > y) && x < ((V[j][0] - V[i][0]) * (y - V[i][1])) / (V[j][1] - V[i][1]) + V[i][0]) c = !c;
  return c;
};
const clear = (V, x, y) => V.every((a, i) => {
  const b = V[(i + 1) % V.length], e = [b[0] - a[0], b[1] - a[1]];
  return Math.abs((e[0] * (y - a[1]) - e[1] * (x - a[0])) / Math.hypot(e[0], e[1])) >= 0.6;
});

function randomSpots(n, seed, noise) {
  const R = rng(seed);
  let shown = 0, wrong = 0, total = 0;
  const bad = [];
  for (let k = 0; k < n; k++) {
    const spec0 = SAMPLE_ROOMS[k % 3], V = spec0.outline;
    let x, y;
    do { x = R() * 6.2; y = R() * 6; } while (!inside(V, x, y) || !clear(V, x, y));
    const sc = { x, y, heading: R() * 360 - 180 };
    const spec = { ...spec0, person: [], scanner: sc };
    const a = across(live(spec, { seed: k + 1, noise }));
    for (const [name, dir] of Object.entries(DIRECTIONS)) {
      total++;
      if (!a[name].d) continue;
      shown++;
      const t = truthAt(spec, sc, dir);
      if (Math.abs(a[name].d - t) > 0.02 + 0.01 * t) { wrong++; bad.push(`${spec0.id} (${x.toFixed(2)}, ${y.toFixed(2)}) ${sc.heading.toFixed(0)}° ${name}: ${a[name].d.toFixed(3)}, truly ${t.toFixed(3)}`); }
    }
  }
  return { shown, wrong, total, bad };
}

test('random spots and headings in the sample rooms: a figure nearly everywhere, and right', () => {
  const r = randomSpots(24, 2);
  assert.ok(r.shown >= 0.85 * r.total, `shown ${r.shown} of ${r.total}`);
  assert.ok(r.wrong <= 1, `${r.wrong} wrong: ${r.bad.join('; ')}`);
});

test('random spots at the datasheet’s worst noise (1% of the distance)', () => {
  const r = randomSpots(18, 3, d => 0.01 * d);
  assert.ok(r.shown >= 0.8 * r.total, `shown ${r.shown} of ${r.total}`);
  assert.ok(r.wrong <= 1, `${r.wrong} wrong: ${r.bad.join('; ')}`);
});

test('a wall Sweep had to guess, a plan with no walls, and walls that aren’t parallel give nothing', () => {
  // a 4 x 3 room around the lidar, its right wall (x = 2) guessed
  const plan = planFromShape({ pts: [[-2, -1], [2, -1], [2, 2], [-2, 2]], kinds: 'wiww', objects: [] });
  const a = across(plan);
  assert.equal(a.right.why, 'guessed');
  assert.ok(Math.abs(a.left.d - 2) < 1e-9 && Math.abs(a.front.d - 2) < 1e-9 && Math.abs(a.back.d - 1) < 1e-9);
  assert.ok(Math.abs(a.frontBack.d - 3) < 1e-9);
  assert.equal(a.leftRight, null);
  assert.equal(wallAhead(null, 0).why, 'none');
  assert.equal(wallAhead({ rough: true, runs: [] }, 0).why, 'none');
  // the far wall leans 5 degrees: front and back are each measured, but not added
  const lean = planFromShape({ pts: [[-2, -1], [2, -1], [2, 2 + 4 * Math.tan(5 * DEG)], [-2, 2]], kinds: 'wwww', objects: [] });
  const b = across(lean);
  assert.ok(b.front.d && b.back.d);
  assert.equal(b.frontBack.why, 'parallel');
  // the lidar turned 30 degrees from square: straight ahead meets the front wall 2.31 m away on the slant, and Across
  // gives the 2 m square to it
  const c = across({ ...plan, rotation: 30 });
  assert.ok(Math.abs(c.front.d - 2) < 1e-9, `front ${c.front.d}`);
});

test('the drawing for the live view: a line square to each wall it measured, in the lidar’s frame', () => {
  const a = across(live(SAMPLE_ROOMS[0]));
  for (const k of Object.keys(DIRECTIONS)) {
    const w = a[k];
    assert.ok(Math.abs(Math.hypot(...w.n) - 1) < 1e-9, `${k}: a unit normal`);
    // the normal points the way the direction does, within the 14 degrees the lidar is turned from square
    const dir = DIRECTIONS[k] * DEG, u = [Math.sin(dir), Math.cos(dir)];
    assert.ok(w.n[0] * u[0] + w.n[1] * u[1] > Math.cos(20 * DEG), `${k}: the wall is ahead of that direction`);
  }
});
