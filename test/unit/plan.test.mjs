// From looks to a floor plan, checked against the simulated rooms' true measurements.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SAMPLE_ROOMS } from '../../js/sim.js';
import { makePlan, fitTurn } from '../../js/plan.js';
import { planSvg } from '../../js/render.js';
import { fmtLength } from '../../js/units.js';
import { captureLooks, truth } from './helpers.mjs';

const sorted = a => [...a].sort((x, y) => x - y);
const near = (got, want, tol, what) => assert.ok(Math.abs(got - want) <= tol, `${what}: ${got.toFixed(4)} against ${want.toFixed(4)} (allowed ${tol})`);

for (const spec of SAMPLE_ROOMS) {
  test(`${spec.name}, two looks: size, area, every wall and every opening`, async () => {
    const looks = await captureLooks(spec, { looks: 2, seconds: 3, seed: 3 });
    const plan = makePlan(looks);
    const T = truth(spec);
    assert.equal(plan.rough, false);
    near(plan.box.w, T.w, 0.01, 'width');
    near(plan.box.h, T.h, 0.01, 'depth');
    near(plan.area, T.area, T.area * 0.005, 'area');
    assert.equal(plan.runs.length, T.walls.length, 'number of walls');
    const runs = sorted(plan.runs.map(r => r.len)), walls = sorted(T.walls);
    runs.forEach((len, i) => near(len, walls[i], 0.02, `wall ${i + 1} (shortest first)`));
    const found = sorted(plan.openings.map(o => o.width)), want = sorted(T.openings);
    assert.equal(found.length, want.length, `openings: found ${found.map(v => v.toFixed(2))}, want ${want}`);
    found.forEach((w, i) => near(w, want[i], 0.08, `opening ${i + 1} (narrowest first)`));
    // Rotated square to the drawing: the plan is turned by the lidar's heading in the room.
    const off = ((plan.rotation + spec.scanner.heading) % 90 + 90) % 90;
    assert.ok(Math.min(off, 90 - off) < 1, `rotation ${plan.rotation} against heading ${spec.scanner.heading}`);
  });
}

test('one look with someone standing by the lidar: the plan warns about the blocked view', async () => {
  const looks = await captureLooks(SAMPLE_ROOMS[0], { looks: 1, seconds: 3, seed: 3 });
  const plan = makePlan(looks);
  assert.ok(plan.blocked.length >= 1, 'blocked view expected');
  const deg = plan.blocked.reduce((s, b) => s + b.width, 0);
  assert.ok(deg > 15 && deg < 60, `${deg} degrees blocked`);
  const T = truth(SAMPLE_ROOMS[0]);
  near(plan.box.w, T.w, 0.02, 'width');
});

test('with nobody in the way, one look is enough', async () => {
  for (const spec of SAMPLE_ROOMS) {
    const looks = await captureLooks({ ...spec, person: [] }, { looks: 1, seconds: 2.5, seed: 5 });
    const plan = makePlan(looks);
    const T = truth(spec);
    assert.equal(plan.blocked.length, 0, `${spec.name}: nothing should be blocked`);
    near(plan.box.w, T.w, 0.015, `${spec.name} width`);
    near(plan.box.h, T.h, 0.015, `${spec.name} depth`);
    near(plan.area, T.area, T.area * 0.01, `${spec.name} area`);
  }
});

test('a distance correction scales every length', async () => {
  const looks = await captureLooks({ ...SAMPLE_ROOMS[2], person: [] }, { looks: 1, seconds: 2.5, seed: 6 });
  const a = makePlan(looks);
  const b = makePlan(looks, { correction: 1.02 });
  near(b.box.w / a.box.w, 1.02, 0.002, 'width ratio');
  near(b.area / a.area, 1.02 ** 2, 0.004, 'area ratio');
});

test('without straightening, the walls still come out within a few centimetres', async () => {
  const spec = { ...SAMPLE_ROOMS[0], person: [] };
  const looks = await captureLooks(spec, { looks: 1, seconds: 3, seed: 4 });
  const plan = makePlan(looks, { straighten: false });
  const T = truth(spec);
  assert.equal(plan.rough, false);
  near(plan.box.w, T.w, 0.04, 'width');
  near(plan.area, T.area, T.area * 0.02, 'area');
});

test('the same looks always give the same plan', async () => {
  const looks = await captureLooks(SAMPLE_ROOMS[1], { looks: 2, seconds: 2, seed: 9 });
  assert.deepEqual(JSON.stringify(makePlan(looks).outline), JSON.stringify(makePlan(looks).outline));
});

test('an empty look gives a rough plan, not an exception', () => {
  const plan = makePlan([{ revs: 0, q6: new Uint16Array(0), q2: new Uint16Array(0), starts: [] }]);
  assert.equal(plan.rough, true);
});

test('the drawing labels every wall with its length, and has no NaN in it', async () => {
  const looks = await captureLooks(SAMPLE_ROOMS[1], { looks: 2, seconds: 2.5, seed: 3 });
  const plan = makePlan(looks);
  for (const units of ['ft', 'm']) {
    const svg = planSvg(plan, { width: 600, height: 600, units, title: 'Kitchen', date: 'today' });
    assert.ok(!/NaN|undefined|Infinity/.test(svg), 'NaN in the drawing');
    for (const [i, r] of plan.runs.entries()) {
      const label = new RegExp(`data-run="${i}">${fmtLength(r.len, units)}<`);
      assert.match(svg, label, `wall ${i + 1}'s label`);
    }
    assert.equal((svg.match(/ opening</g) || []).length, plan.openings.length);
  }
});

// Range noise at the datasheet's figure: neighbouring points come from different turns, so their difference carries
// the noise 1.4 times over. A range-jump threshold of 3.5% broke this wall into steps (4.31 + 0.05 + 0.63 m).
test('a 4.9 m wall seen with range noise of 1% of the distance stays one wall', async () => {
  const spec = SAMPLE_ROOMS[1]; // the kitchen: its left wall is 4.9 m, with a glass door in it
  const plan = makePlan(await captureLooks(spec, { looks: 2, seconds: 3, seed: 3, noise: d => 0.01 * d }));
  const lens = plan.runs.map(r => r.len.toFixed(2)).join(', ');
  assert.equal(plan.rough, false);
  assert.equal(plan.runs.length, truth(spec).walls.length, `walls: ${lens}`);
  assert.ok(plan.runs.some(r => Math.abs(r.len - 4.9) < 0.02), `no 4.90 m wall among ${lens}`);
});

// The lidar turned between looks (the stand on its one tripod screw, a tug on the cable): its bearings all shift.
const turned = (look, deg) => ({ ...look, q6: look.q6.map(v => (v + Math.round(deg * 64) + 360 * 64) % (360 * 64)) });

test('a second look from a lidar turned 1 degree is lined up with the first', async () => {
  for (const spec of SAMPLE_ROOMS) {
    const looks = await captureLooks(spec, { looks: 2, seconds: 3, seed: 3 });
    const still = makePlan(looks), moved = makePlan([looks[0], turned(looks[1], 1)]);
    assert.deepEqual(moved.turns, [0, 1], `${spec.name}: turns ${moved.turns}`);
    near(moved.box.w, still.box.w, 0.01, `${spec.name} width`);
    near(moved.box.h, still.box.h, 0.01, `${spec.name} depth`);
    assert.equal(moved.runs.length, still.runs.length, `${spec.name}: number of walls`);
    moved.runs.forEach((r, i) => near(r.len, still.runs[i].len, 0.01, `${spec.name} wall ${i + 1}`));
  }
});

// The guide tells Mark Sweep lines a second look up for a turn of up to about 3 degrees: that turn sits inside the search,
// not on its edge, where a best fit is refused.
test('a second look from a lidar turned 3 degrees either way is lined up with the first', async () => {
  for (const spec of SAMPLE_ROOMS) for (const deg of [3, -3]) {
    const looks = await captureLooks(spec, { looks: 2, seconds: 3, seed: 4 });
    const still = makePlan(looks), moved = makePlan([looks[0], turned(looks[1], deg)]);
    assert.deepEqual(moved.turns, [0, deg], `${spec.name}, ${deg}°: turns ${moved.turns}`);
    near(moved.box.w, still.box.w, 0.01, `${spec.name} ${deg}° width`);
    near(moved.box.h, still.box.h, 0.01, `${spec.name} ${deg}° depth`);
    assert.equal(moved.runs.length, still.runs.length, `${spec.name} ${deg}°: number of walls`);
  }
});

test('looks from a lidar that didn’t turn are left as they are', async () => {
  for (const spec of SAMPLE_ROOMS) for (const seed of [3, 4, 9]) {
    const looks = await captureLooks(spec, { looks: 2, seconds: 3, seed });
    const plan = makePlan(looks);
    assert.deepEqual(plan.turns, [0, 0], `${spec.name}, seed ${seed}`);
    assert.deepEqual(plan.unaligned, [], `${spec.name}, seed ${seed}: nothing to warn about`);
  }
});

// Past the search (4 degrees either way) the best fit lands on its edge and is refused: the look is merged as it is,
// and the plan says so, so the app can ask for the room to be captured again rather than show a wrong plan quietly.
test('a second look from a lidar turned 6 degrees either way is not lined up, and the plan says so', async () => {
  for (const spec of SAMPLE_ROOMS) for (const deg of [6, -6]) {
    const looks = await captureLooks(spec, { looks: 2, seconds: 3, seed: 4 });
    const moved = makePlan([looks[0], turned(looks[1], deg)]);
    assert.deepEqual(moved.turns, [0, 0], `${spec.name}, ${deg}°: turns ${moved.turns}`);
    assert.deepEqual(moved.unaligned, [1], `${spec.name}, ${deg}°: the second look should be reported as not lined up`);
    const third = makePlan([looks[0], looks[1], turned(looks[1], deg)]);
    assert.deepEqual(third.unaligned, [2], `${spec.name}, ${deg}°: only the third look turned`);
  }
});

test('no turn is applied where none clearly fits best: a round room, or too little seen by both looks', async () => {
  const round = {
    id: 'round', name: 'Round room', openings: [], objects: [], person: [],
    outline: Array.from({ length: 72 }, (_, i) => [2.5 + 2.2 * Math.cos(i * 5 * Math.PI / 180), 2.5 + 2.2 * Math.sin(i * 5 * Math.PI / 180)]),
    scanner: { x: 2.5, y: 2.5, heading: 0 },
  };
  const r = await captureLooks(round, { looks: 2, seconds: 3, seed: 3 });
  assert.equal(fitTurn(r[0], turned(r[1], 1)), 0, 'a round room');
  // with someone beside the lidar in each look, this one's flat scores land on the edge of the search (by 0.003): that
  // says nothing about a turn, so no warning either
  const rp = await captureLooks({ ...round, person: [{ d: 0.7, a: 200 }, { d: 0.7, a: 30 }] }, { looks: 2, seconds: 3, seed: 3 });
  assert.deepEqual(makePlan(rp).unaligned, [], 'a round room’s flat fit is no reason to warn');
  const looks = await captureLooks(SAMPLE_ROOMS[0], { looks: 2, seconds: 3, seed: 3 });
  const glimpse = { ...looks[1], q2: looks[1].q2.map((d, i) => (looks[1].q6[i] < 60 * 64 ? d : 0)) }; // 60 degrees of it
  assert.equal(fitTurn(looks[0], turned(glimpse, 1)), 0, 'a second look that saw 60 degrees');
});

// Mark's living room, Dec 17: the dresser wall's far end came back in only a few turns, too few to count as steady,
// and the wall was drawn 12' 4" for 14' 8". Returns on a wall's own line carry it on to where they stop.
test('a wall whose far end comes back in few turns is carried on to where its returns stop, and no further', async () => {
  const { makeLook } = await import('../../js/capture.js');
  const { rng } = await import('../../js/geom.js');
  const R = rng(17);
  // a room around the lidar: east wall x = 1.85 from y = -4.5 to 3.1, then a hall opening to the north wall at 5.5
  const walls = [
    [[1.85, -4.5], [1.85, 3.1]], [[1.85, 3.1], [3.5, 3.1]], [[3.5, 3.1], [3.5, 5.5]], [[3.5, 5.5], [-4.8, 5.5]],
    [[-4.8, 5.5], [-4.8, -4.5]], [[-4.8, -4.5], [1.85, -4.5]],
  ];
  const cast = deg => {
    const u = [Math.sin(deg * Math.PI / 180), Math.cos(deg * Math.PI / 180)];
    let best = Infinity, hit = null;
    for (const [a, b] of walls) {
      const e = [b[0] - a[0], b[1] - a[1]], den = u[0] * e[1] - u[1] * e[0];
      if (Math.abs(den) < 1e-9) continue;
      const t = (a[0] * e[1] - a[1] * e[0]) / den, s = (a[0] * u[1] - a[1] * u[0]) / den;
      if (t > 0.1 && s >= 0 && s <= 1 && t < best) { best = t; hit = [u[0] * t, u[1] * t]; }
    }
    return hit && { r: best, p: hit };
  };
  const turns = [];
  for (let k = 0; k < 22; k++) {
    const q6 = [], q2 = [], q = [];
    for (let a = R() * 1.3; a < 360; a += 1.3) {
      const h = cast(a);
      if (!h) continue;
      // the dresser wall beyond y = 1.8: a return in one turn of five, as on his
      if (Math.abs(h.p[0] - 1.85) < 0.01 && h.p[1] > 1.8 && R() > 0.2) continue;
      // nothing beyond the hall opening comes back
      if (h.p[0] > 1.86) continue;
      q6.push(Math.round(a * 64)); q2.push(Math.round((h.r + R.normal() * 0.004) * 4000)); q.push(30);
    }
    turns.push({ q6, q2, q });
  }
  const plan = makePlan([makeLook(turns)], { straighten: true });
  const east = plan.runs.find(r => Math.abs(r.a[0] - 1.85) < 0.05 && Math.abs(r.b[0] - 1.85) < 0.05);
  assert.ok(east, 'the dresser wall is a run of the outline');
  const seen = east.edges.filter(e => e.kind === 'wall');
  const top = Math.max(...seen.flatMap(e => [e.a[1], e.b[1]]));
  assert.ok(top > 2.95 && top <= 3.12, `seen up to y = ${top.toFixed(2)}, the wall ends at 3.1`);
});

// Mark's living room, Dec 17 (third scan): two bits of the dining room, seen through its opening beside a corner,
// didn't touch, so each was the other's neighbour and neither was tested against the walls either side of the opening;
// the outline ran out through the opening to them.
test('separate bits of the next room, seen through an opening by a corner, stay out of the outline', async () => {
  const { makeLook } = await import('../../js/capture.js');
  const { rng } = await import('../../js/geom.js');
  const R = rng(23);
  // a 6.7 x 7.5 m room with the lidar inside; the east wall has a 3 m opening at its south end, next to the corner,
  // and two small things set at an angle in the room beyond it, 3 to 4 m past the opening
  const segs = [
    [[1.86, -1.4], [1.86, 2.95]], [[1.86, 2.95], [-4.82, 2.95]], [[-4.82, 2.95], [-4.82, -4.52]], [[-4.82, -4.52], [1.93, -4.52]],
    [[1.93, -4.52], [1.93, -4.4]], // the opening's far jamb
    [[5.43, -4.79], [5.8, -4.57]], [[4.22, -6.47], [4.68, -6.6]], // the dining room's bits
  ];
  const cast = deg => {
    const u = [Math.sin(deg * Math.PI / 180), Math.cos(deg * Math.PI / 180)];
    let best = Infinity;
    for (const [a, b] of segs) {
      const e = [b[0] - a[0], b[1] - a[1]], den = u[0] * e[1] - u[1] * e[0];
      if (Math.abs(den) < 1e-9) continue;
      const t = (a[0] * e[1] - a[1] * e[0]) / den, s = (a[0] * u[1] - a[1] * u[0]) / den;
      if (t > 0.1 && s >= 0 && s <= 1 && t < best) best = t;
    }
    return best;
  };
  const turns = [];
  for (let k = 0; k < 22; k++) {
    const q6 = [], q2 = [], q = [];
    for (let a = R() * 1.3; a < 360; a += 1.3) {
      const r = cast(a);
      if (!(r < 12)) continue;
      q6.push(Math.round(a * 64)); q2.push(Math.round((r + R.normal() * 0.004) * 4000)); q.push(30);
    }
    turns.push({ q6, q2, q });
  }
  const plan = makePlan([makeLook(turns)], { straighten: true });
  const xs = plan.outline.map(p => p[0]);
  assert.ok(Math.max(...xs) < 2.1, `the outline reaches x = ${Math.max(...xs).toFixed(2)}, past the east wall at 1.86`);
  assert.ok(Math.abs(plan.area - 6.68 * 7.47) < 1, `area ${plan.area.toFixed(1)} m², the room is ${(6.68 * 7.47).toFixed(1)}`);
});
