// The whole floor: polygon booleans, rooms joined at a doorway, a room snapped to the walls beside it, two captures of
// one L-shaped room drawn as one room, and the floor's figures, against the sample rooms' true sizes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { union, intersection, tidy, grow } from '../../js/clip.js';
import { placedPlan, joinAtDoor, snapToWalls, groupRooms, mergeParts, floorFigures, besideFloor, outward, WALLS, place, unplace, floorAt } from '../../js/floor.js';
import { makePlan } from '../../js/plan.js';
import { polygonArea, dist } from '../../js/geom.js';
import { SAMPLE_ROOMS } from '../../js/sim.js';
import { captureLooks, truth, L_ROOM, from, truePlacement } from './helpers.mjs';

const sq = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} against ${b} (±${tol})`);

test('polygon booleans: overlap, touching, apart, an L, and a joined edge keeps the better kind', () => {
  const A = { pts: sq(0, 0, 2, 2), kinds: ['wall', 'wall', 'wall', 'inferred'] };
  const B = { pts: sq(1, 1, 2, 2), kinds: ['wall', 'wall', 'wall', 'wall'] };
  const u = union([A, B]);
  assert.equal(u.length, 1);
  near(u[0].area, 7, 1e-9, 'two overlapping squares');
  near(intersection([A, B])[0].area, 1, 1e-9, 'their overlap');
  const touch = union([{ pts: sq(0, 0, 2, 2) }, { pts: sq(2, 0, 2, 2) }]);
  assert.equal(touch.length, 1, 'squares sharing an edge are one shape');
  assert.equal(tidy(touch[0]).pts.length, 4, 'with no point left where the edge was');
  near(touch[0].area, 8, 1e-9, 'touching');
  assert.equal(union([{ pts: sq(0, 0, 1, 1) }, { pts: sq(3, 0, 1, 1) }]).length, 2, 'apart');
  // the same edge from two shapes: the seen kind wins over the guess
  const C = { pts: sq(0, 0, 2, 2), kinds: ['inferred', 'inferred', 'inferred', 'inferred'] };
  const D = { pts: sq(0, 0, 2, 1), kinds: ['wall', 'inferred', 'inferred', 'wall'] };
  const k = union([C, D])[0];
  const bottom = k.pts.findIndex((p, i) => p[1] === 0 && k.pts[(i + 1) % k.pts.length][1] === 0);
  assert.equal(k.kinds[bottom], 'wall');
  // grown out: a 4 x 3 rectangle by 0.1 is 4.2 x 3.2
  near(polygonArea(grow(sq(0, 0, 4, 3), 0.1)), 4.2 * 3.2, 1e-9, 'grown');
});

// The L bedroom, measured one leg at a time: a capture from a spot in each leg.
const lPlans = [];
for (const spot of L_ROOM.spots) lPlans.push(makePlan(await captureLooks(from(L_ROOM, spot), { seconds: 2.5, seed: 9 })));

test('two captures of an L-shaped room overlap, so they are one room, and the joined room has the L’s true size', () => {
  const t = truth(L_ROOM);
  for (const p of lPlans) assert.ok(p.area < t.area * 0.9, `one capture alone misses part of the L: ${p.area.toFixed(2)} of ${t.area.toFixed(2)} m²`);
  const placed = lPlans.map((p, i) => ({ ...placedPlan(p, truePlacement(p, L_ROOM.spots[i])), id: `leg${i}` }));
  const { groups, clashes } = groupRooms(placed);
  assert.deepEqual(groups, [[0, 1]], 'one room');
  assert.deepEqual(clashes, []);
  const m = mergeParts(placed);
  near(m.area, t.area, t.area * 0.01, 'area within 1%');
  near(m.box.w, t.w, 0.03, 'width');
  near(m.box.h, t.h, 0.03, 'depth');
  assert.equal(m.runs.length, 6, `six walls, none between the two captures: ${m.runs.map(r => r.len.toFixed(2))}`);
  const lens = m.runs.map(r => r.len).sort((a, b) => a - b), want = t.walls.slice().sort((a, b) => a - b);
  lens.forEach((v, i) => near(v, want[i], 0.03, `wall ${i}`));
  // the door each capture saw is kept, and no doorway is left between the two halves
  assert.ok(m.openings.some(o => Math.abs(o.width - 0.81) < 0.04), 'the door');
  for (const o of m.openings) {
    const c = [(o.a[0] + o.b[0]) / 2, (o.a[1] + o.b[1]) / 2];
    assert.ok(c[0] < 0.05 || c[1] < 0.05 || c[0] > 6.35 || Math.abs(c[1] - 2.7) < 0.05 || c[1] > 6.15 || Math.abs(c[0] - 2.9) < 0.05, `opening on a real wall: ${c}`);
  }
});

test('a capture that drew the room beyond a doorway as its own is cut back to the wall the other capture saw', async () => {
  const k = SAMPLE_ROOMS[1];
  const spots = [{ x: 4.9, y: 1.3, heading: 23 }, { x: 1.5, y: 1.2, heading: 5 }];
  const plans = [];
  for (const s of spots) plans.push(makePlan(await captureLooks({ ...k, scanner: s, person: [] }, { seconds: 2.5, seed: 9 })));
  const t = truth(k);
  assert.ok(plans[0].area > t.area * 1.1, `the first capture reads too much: ${plans[0].area.toFixed(2)}`);
  const m = mergeParts(plans.map((p, i) => ({ ...placedPlan(p, truePlacement(p, spots[i])), id: `k${i}` })));
  near(m.area, t.area, t.area * 0.015, 'the kitchen’s area');
  near(m.box.h, t.h, 0.03, 'its depth');
});

test('dragged near, a room snaps to the walls beside it: in line with a wall facing the same way', () => {
  const [A, B] = lPlans;
  const a = { ...placedPlan(A, truePlacement(A, L_ROOM.spots[0])), id: 'a' };
  const right = truePlacement(B, L_ROOM.spots[1]);
  const off = { ...right, x: right.x + 0.11, y: right.y - 0.08 };
  const { shift } = snapToWalls(placedPlan(B, off), [a], { reach: 0.3 });
  near(off.x + shift[0], right.x, 0.02, 'x back in place');
  near(off.y + shift[1], right.y, 0.02, 'y back in place');
  // out of reach: nothing
  const far = snapToWalls(placedPlan(B, { ...right, x: right.x + 1.5, y: right.y + 1.5 }), [a], { reach: 0.3 });
  assert.ok(Math.abs(far.shift[0]) < 0.31 && Math.abs(far.shift[1]) < 0.31);
});

test('two rooms side by side snap across an inside wall, and the floor’s figures add up', () => {
  const A = { ...placedPlan(planOfRect(4, 3), { rot: 0, x: 0, y: 0 }), id: 'a' };
  const Bp = planOfRect(4, 3);
  const B = placedPlan(Bp, { rot: 0, x: 4.25, y: 0.07 });
  const { shift } = snapToWalls(B, [A], { reach: 0.3 });
  near(4.25 + shift[0], 4 + WALLS.inner, 1e-9, 'across an inside wall');
  near(0.07 + shift[1], 0, 1e-9, 'bottoms in line');
  const B2 = { ...placedPlan(Bp, { rot: 0, x: 4 + WALLS.inner, y: 0 }), id: 'b' };
  const f = floorFigures([A, B2]);
  near(f.inside, 24, 1e-9, 'floor inside the walls');
  near(f.box.w, 8 + WALLS.inner, 1e-9, 'overall width');
  near(f.outside, (8 + WALLS.inner + 2 * WALLS.outer) * (3 + 2 * WALLS.outer), 1e-6, 'to the outside walls');
  const g = groupRooms([A, B2]);
  assert.equal(g.groups.length, 2, 'two rooms, not one');
});

test('overlaps: a little is a clash, not one room; rooms said to be separate stay separate', () => {
  const A = { ...placedPlan(planOfRect(4, 3), { rot: 0, x: 0, y: 0 }), id: 'a' };
  const B = { ...placedPlan(planOfRect(4, 3), { rot: 0, x: 3.95, y: 0 }), id: 'b' };
  let g = groupRooms([A, B]);
  assert.equal(g.groups.length, 2);
  assert.equal(g.clashes.length, 1);
  near(g.clashes[0].area, 0.15, 1e-6, 'overlap');
  const C = { ...placedPlan(planOfRect(4, 3), { rot: 0, x: 2, y: 0 }), id: 'c' };
  g = groupRooms([A, C]);
  assert.equal(g.groups.length, 1, 'half over each other: one room');
  g = groupRooms([A, C], [['c', 'a']]);
  assert.equal(g.groups.length, 2, 'unless they’re separate');
  assert.equal(g.clashes.length, 1);
});

test('joined at the doorway they share: the sample kitchen below the living room, in place to 3 cm', async () => {
  const [liv, kit] = [SAMPLE_ROOMS[0], SAMPLE_ROOMS[1]];
  const lp = makePlan(await captureLooks({ ...liv, person: [] }, { looks: 1, seconds: 2.5, seed: 4 }));
  const kp = makePlan(await captureLooks({ ...kit, person: [] }, { looks: 1, seconds: 2.5, seed: 4 }));
  const L = placedPlan(lp, truePlacement(lp, liv.scanner));
  // the living room's door, on its bottom wall
  const opA = L.openings.find(o => Math.abs((o.a[1] + o.b[1]) / 2) < 0.05 && o.width < 1.2);
  assert.ok(opA, 'the living room’s door');
  // the kitchen's door, on its top wall: found by where it is in the kitchen's own frame
  const kTrue = truePlacement(kp, kit.scanner);
  const opB = kp.runs.flatMap(r => r.openings).find(o => { const c = place([(o.a[0] + o.b[0]) / 2, (o.a[1] + o.b[1]) / 2], kTrue); return dist(c, [1.45, 4.9]) < 0.1; });
  assert.ok(opB, 'the kitchen’s door');
  const pl = joinAtDoor(opA, opB);
  assert.equal(pl.rot, kTrue.rot, 'turned the same way as the kitchen really is');
  assert.ok(pl.gap < 0.03, `the two doorways agree in width: ${pl.gap}`);
  const K = placedPlan(kp, pl);
  // where the kitchen's corners should be: its door centred under the living room's, an inside wall below
  const dx = (0.55 + 0.91 / 2) - 1.45, dy = -WALLS.inner - 4.9;
  for (const c of kit.outline) {
    const want = [c[0] + dx, c[1] + dy];
    const got = K.outline.reduce((b, p) => (dist(p, want) < dist(b, want) ? p : b));
    assert.ok(dist(got, want) < 0.03, `corner ${c}: ${got.map(v => v.toFixed(3))} against ${want.map(v => v.toFixed(3))}`);
  }
  const f = floorFigures([L, K]);
  near(f.inside, lp.area + kp.area, 1e-9, 'inside the walls is the rooms added up');
  assert.ok(f.outside > f.inside * 1.04 && f.outside < f.inside * 1.2, `outside estimate ${f.outside.toFixed(1)} against ${f.inside.toFixed(1)}`);
  // and a room added to the floor goes beside it, not on top
  const spot = besideFloor(kp, [L, K]);
  const S = placedPlan(kp, spot);
  assert.ok(S.box.minx > Math.max(L.box.maxx, K.box.maxx) + 0.9);
});

// Review: a floor's places didn't scale with a new distance correction, so rooms joined at a doorway drifted apart (or
// into each other: two rooms overlapping by half a square metre are drawn as one room).
test('a new distance correction scales the floor with its rooms: the kitchen stays joined below the living room', async () => {
  const [liv, kit] = [SAMPLE_ROOMS[0], SAMPLE_ROOMS[1]];
  const ll = await captureLooks({ ...liv, person: [] }, { looks: 1, seconds: 2.5, seed: 4 });
  const kl = await captureLooks({ ...kit, person: [] }, { looks: 1, seconds: 2.5, seed: 4 });
  const doorOf = (P, y) => P.openings.find(o => Math.abs((o.a[1] + o.b[1]) / 2 - y) < 0.15 && o.width < 1.2);
  const at = c => {
    const lp = makePlan(ll, { correction: c }), kp = makePlan(kl, { correction: c });
    return { lp, kp };
  };
  // joined at correction 1, as the floor screen would
  const { lp, kp } = at(1);
  const lPl = truePlacement(lp, liv.scanner);
  const L = placedPlan(lp, lPl);
  const kTrue = truePlacement(kp, kit.scanner);
  const opB = kp.runs.flatMap(r => r.openings).find(o => dist(place([(o.a[0] + o.b[0]) / 2, (o.a[1] + o.b[1]) / 2], kTrue), [1.45, 4.9]) < 0.1);
  const kPl = joinAtDoor(doorOf(L, 0), opB);
  const floor = { id: 'f', name: 'F', c: 1, rooms: [{ id: 'liv', ...lPl }, { id: 'kit', rot: kPl.rot, x: kPl.x, y: kPl.y }] };
  for (const c of [1.06, 0.94]) {
    const { lp: lp2, kp: kp2 } = at(c);
    const placeAll = f => f.rooms.map((r, i) => placedPlan(i ? kp2 : lp2, r));
    // the living room's door (the narrow opening lowest down) and the kitchen's opening nearest it
    const mids = o => [(o.a[0] + o.b[0]) / 2, (o.a[1] + o.b[1]) / 2];
    const doorGap = ([A, K]) => {
      const a = A.openings.filter(o => o.width < 1.2).reduce((b, o) => (!b || mids(o)[1] < mids(b)[1] ? o : b), null);
      const k = K.openings.reduce((b, o) => (!b || dist(mids(o), mids(a)) < dist(mids(b), mids(a)) ? o : b), null);
      return dist(mids(a), mids(k));
    };
    const stale = placeAll(floor), fresh = placeAll(floorAt(floor, c));
    assert.ok(Math.abs(doorGap(stale) - WALLS.inner) > 0.1, `at ${c} the old places put the doorways ${doorGap(stale).toFixed(3)} m apart`);
    near(doorGap(fresh), WALLS.inner * c, 0.03, `at ${c} the doorways stay an inside wall apart`);
    assert.equal(groupRooms(fresh.map((p, i) => ({ ...p, id: ['liv', 'kit'][i] }))).clashes.length, 0, 'and don’t overlap');
    assert.equal(floorAt(floor, c).c, c);
  }
  // a room from a plan link keeps its place; a floor without a correction is taken to be at this one
  const linked = floorAt(floor, 1.1, id => id === 'kit');
  assert.deepEqual(linked.rooms[1], floor.rooms[1]);
  assert.equal(floorAt({ ...floor, c: undefined }, 1.03).rooms[0].x, floor.rooms[0].x);
});

test('placements: quarter turns are exact, and unplace undoes place', () => {
  const pl = { rot: 90, x: 1.5, y: -2 };
  assert.deepEqual(place([2, 1], pl), [0.5, 0]);
  assert.deepEqual(unplace(place([2, 1], pl), pl), [2, 1]);
  assert.deepEqual(outward({ a: [0, 0], b: [1, 0] }), [0, -1], 'outside is on the right of an anticlockwise edge');
});

// A plain rectangular room's plan, w x h, corner at the origin: through the shape path, as a room from a link is.
function planOfRect(w, h) {
  const pts = sq(0, 0, w, h);
  const edges = pts.map((a, i) => ({ a, b: pts[(i + 1) % 4], kind: 'wall', len: dist(a, pts[(i + 1) % 4]) }));
  return { outline: pts, edges, runs: [], objects: [], lidar: [w / 2, h / 2], area: w * h };
}
