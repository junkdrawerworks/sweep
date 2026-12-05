// Furniture fit on the sample bedroom: pieces turned, snapped against a wall, the clear space round them, overlaps,
// a piece through a wall, rugs, and pieces as kept in storage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { corners, clearances, snapPiece, checkPieces, PIECES, middleOf, pieceSize } from '../../js/furniture.js';
import { makePlan } from '../../js/plan.js';
import { placedPlan } from '../../js/floor.js';
import { SAMPLE_ROOMS } from '../../js/sim.js';
import { captureLooks, truePlacement } from './helpers.mjs';

const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} against ${b} (±${tol})`);
const spec = SAMPLE_ROOMS[2];
const raw = makePlan(await captureLooks(spec, { looks: 2, seconds: 2.5, seed: 3 }));
// the bedroom in its own true frame, so the walls are where the spec says: x 0 to 3.66 (4.27 at the closet), y 0 to 4.27
const room = placedPlan(raw, truePlacement(raw, spec.scanner));
const walls = room.edges, outlines = [room.outline];

test('corners turn with the piece; the front faces down before it turns', () => {
  const f = { name: 'Bed', w: 2, d: 1, x: 0, y: 0, rot: 0 };
  assert.deepEqual(corners(f), [[-1, -0.5], [1, -0.5], [1, 0.5], [-1, 0.5]]);
  const c = corners({ ...f, rot: 90 }).map(p => p.map(v => Math.round(v * 1e9) / 1e9 || 0));
  assert.deepEqual(c, [[0.5, -1], [0.5, 1], [-0.5, 1], [-0.5, -1]]);
});

test('a queen bed pushed against the top wall: snapped flush, and the space round it measured', () => {
  const queen = PIECES.ft.find(p => p.name === 'Queen bed');
  // dropped 5 cm short of the top wall, its back toward it
  const f = { ...queen, x: 1.6, y: 4.27 - queen.d / 2 - 0.05, rot: 0 };
  const s = snapPiece(f, walls);
  near(s.y + queen.d / 2, 4.27, 0.02, 'its head against the wall');
  near(s.x, 1.6, 1e-9, 'not moved sideways');
  const c = clearances(s, walls, outlines, []);
  const by = Object.fromEntries(c.sides.map(x => [x.side, x]));
  near(by.back.d, 0, 0.02, 'nothing behind it');
  assert.equal(by.back.to, 'wall');
  // the foot: from the bed's end to the bottom wall
  near(by.front.d, 4.27 - queen.d, 0.03, 'the foot');
  // sideways: to the left wall (x = 0) on one side and the right on the other
  const ends = [by['left end'].d, by['right end'].d].sort((a, b) => a - b);
  near(ends[0], 1.6 - queen.w / 2, 0.03, 'nearer side');
  assert.equal(c.overlaps.length, 0);
  assert.equal(c.crosses, false);
});

test('two pieces: the space between them, an overlap, and one poking through a wall', () => {
  const desk = { name: 'Desk', w: 1.52, d: 0.76, x: 1.0, y: 1.0, rot: 0 };
  const chair = { name: 'Armchair', w: 0.91, d: 0.91, x: 2.6, y: 1.0, rot: 0 };
  const c = clearances(desk, walls, outlines, [desk, chair]);
  const right = c.sides.find(x => x.side === 'right end');
  assert.equal(right.to, 'Armchair');
  near(right.d, (2.6 - 0.455) - (1.0 + 0.76), 0.01, 'desk to chair');
  const moved = { ...chair, x: 1.9 };
  const over = clearances(moved, walls, outlines, [desk, moved]);
  assert.deepEqual(over.overlaps, ['Desk']);
  const through = clearances({ ...desk, x: 0.2 }, walls, outlines, []);
  assert.equal(through.crosses, true, 'through the left wall');
});

test('a rug lies under the rest: measured to the walls only, and nothing is measured to it', () => {
  const rug = { name: 'Rug', w: 2.44, d: 3.05, x: 1.8, y: 2.1, rot: 0, flat: true };
  const bed = { name: 'Bed', w: 1.52, d: 2.03, x: 1.8, y: 2.5, rot: 0 };
  const r = clearances(rug, walls, outlines, [rug, bed]);
  assert.ok(r.sides.every(s => s.to === 'wall'));
  assert.equal(r.overlaps.length, 0);
  const b = clearances(bed, walls, outlines, [rug, bed]);
  assert.ok(b.sides.every(s => s.to === 'wall'));
  assert.equal(b.overlaps.length, 0);
});

test('pieces as kept: tidied, and anything malformed dropped; sizes in words; the middle of an L', () => {
  const got = checkPieces([
    { name: ' Sofa\u0000 ', w: 2.13, d: 0.91, x: 1, y: 2, rot: 450 },
    { name: 'Rug', w: 2, d: 3, x: 0, y: 0, flat: true },
    { name: 'Bad', w: -1, d: 1, x: 0, y: 0 },
    { w: 1, d: 1, x: 0, y: 0 },
    null,
  ]);
  assert.deepEqual(got, [{ name: 'Sofa', w: 2.13, d: 0.91, x: 1, y: 2, rot: 90 }, { name: 'Rug', w: 2, d: 3, x: 0, y: 0, rot: 0, flat: true }]);
  assert.equal(pieceSize({ w: 7 * 0.3048, d: 3 * 0.3048 }, 'ft'), '7′ 0″ × 3′ 0″');
  assert.equal(pieceSize({ w: 2.1, d: 0.9 }, 'm'), '2.10 m × 90 cm');
  const L = [[0, 0], [6, 0], [6, 1], [1, 1], [1, 6], [0, 6]];
  const m = middleOf(L);
  assert.ok(m[0] >= 0 && m[1] >= 0 && (m[0] <= 1 || m[1] <= 1), `inside the L: ${m}`);
});
