// Fixing a plan by hand, against the sample rooms: kinds set on edges, a door put into a wall, a wall locked to the
// tape with the plan stretching round it, edits surviving a re-plan, and saying which can't.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyEdits, kindEdit, addEdit, lockEdit, editText, checkEdits, fitOnEdge, atCorrection } from '../../js/edits.js';
import { makePlan } from '../../js/plan.js';
import { shapeOf, planFromShape, checkShape } from '../../js/shape.js';
import { materials } from '../../js/materials.js';
import { SAMPLE_ROOMS } from '../../js/sim.js';
import { dist } from '../../js/geom.js';
import { captureLooks, L_ROOM, from } from './helpers.mjs';

const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} against ${b} (±${tol})`);
const livingLooks = await captureLooks(SAMPLE_ROOMS[0], { looks: 2, seconds: 2.5, seed: 3 });
const living = makePlan(livingLooks);
const bedroom = makePlan(await captureLooks(SAMPLE_ROOMS[2], { looks: 2, seconds: 2.5, seed: 3 }));

test('setting edges: an opening to a door and another to a window, kept through a plan link, and in the materials', () => {
  const ops = living.edges.filter(e => e.kind === 'opening');
  assert.equal(ops.length, 3, 'a door, the picture window and the archway, all openings to Sweep');
  const [narrow, , glass] = ops.slice().sort((a, b) => a.len - b.len); // the door, the archway, the window
  const { plan, missed } = applyEdits(living, [kindEdit(narrow, 'door'), kindEdit(glass, 'window')]);
  assert.deepEqual(missed, []);
  assert.deepEqual(plan.openings.map(o => o.kind).sort(), ['door', 'opening', 'window']);
  near(plan.area, living.area, 1e-9, 'the same room');
  // a link carries them
  const back = planFromShape(checkShape(shapeOf(plan)));
  assert.deepEqual(back.openings.map(o => o.kind).sort(), ['door', 'opening', 'window']);
  // a window keeps the baseboard under it and takes 4 ft out of the walls
  const before = materials(living, { ceiling: 2.4384 }), after = materials(plan, { ceiling: 2.4384 });
  near(after.baseboard - before.baseboard, glass.len, 1e-9, 'baseboard runs under the window');
  near(after.walls - before.walls, glass.len * (2.4384 - 1.2192), 1e-9, 'walls lose only the window');
  assert.equal(after.windows, 1);
  // a mirror is drawn as the wall it hangs on
  const m = applyEdits(living, [kindEdit(glass, 'mirror')]).plan;
  assert.equal(m.openings.length, 2);
  assert.ok(m.edges.some(e => e.mirror && e.kind === 'wall'));
});

test('a door put into a wall where the lidar saw none, centred where it was tapped', () => {
  const wall = bedroom.edges.filter(e => e.kind === 'wall').reduce((a, b) => (a.len > b.len ? a : b));
  const tap = [(wall.a[0] * 3 + wall.b[0]) / 4, (wall.a[1] * 3 + wall.b[1]) / 4];
  const at = fitOnEdge(wall, tap, 0.81);
  const { plan, missed } = applyEdits(bedroom, [addEdit(wall, at, 0.81, 'door')]);
  assert.deepEqual(missed, []);
  const door = plan.openings.find(o => o.kind === 'door');
  near(door.width, 0.81, 1e-6, 'its width');
  near(dist([(door.a[0] + door.b[0]) / 2, (door.a[1] + door.b[1]) / 2], at), 0, 0.001, 'where it was tapped');
  assert.equal(plan.runs.length, bedroom.runs.length, 'no new walls');
  assert.equal(fitOnEdge({ a: [0, 0], b: [0.5, 0], len: 0.5 }, [0.2, 0], 0.81), null, 'too wide for the wall');
});

test('a wall locked to the tape: its length, the wall opposite with it, the plan closed', () => {
  const top = living.runs[0]; // Wall 1, the top wall
  const ed = lockEdit(top, top.len + 0.12), want = ed.len;
  const { plan, missed } = applyEdits(living, [ed]);
  assert.deepEqual(missed, []);
  near(plan.runs[0].len, want, 1e-9, 'wall 1');
  assert.equal(plan.runs[0].locked, want);
  const opposite = plan.runs.find(r => r !== plan.runs[0] && Math.abs(r.a[1] - r.b[1]) < 0.02 && r.len > 3);
  near(opposite.len, want, 0.02, 'the wall opposite');
  near(plan.area, living.area + 0.12 * living.box.h, 0.05, 'the area grew by the strip');
  near(plan.box.w, living.box.w + 0.12, 0.001, 'and the width');
  // the openings in wall 1 kept their widths and their place from the end that stayed put
  const was = living.runs[0], now = plan.runs[0];
  const fixed = dist(was.a, now.a) < 1e-6 ? 'a' : 'b';
  const ops = r => r.openings.map(o => `${o.width.toFixed(3)}@${dist(o.a, r[fixed]).toFixed(3)}`);
  assert.deepEqual(ops(now), ops(was));
});

test('a guessed wall of the L, locked to the tape, stretches at the guess', async () => {
  const p = makePlan(await captureLooks(from(L_ROOM, L_ROOM.spots[0]), { seconds: 2.5, seed: 9 }));
  // the run with the most guessed: it ends next to a guess, so that's the end that moves
  const guessed = p.runs.reduce((a, b) => ((a.len - a.seen) > (b.len - b.seen) ? a : b));
  const ed = lockEdit(guessed, guessed.len + 0.4);
  const { plan, missed } = applyEdits(p, [ed]);
  assert.deepEqual(missed, []);
  const r = plan.runs.find(x => x.locked);
  near(r.len, ed.len, 1e-9, 'the locked wall');
  assert.ok(plan.area > p.area + 0.3, `more floor: ${p.area.toFixed(2)} to ${plan.area.toFixed(2)}`);
  // the walls Sweep saw kept their lengths: only the guessed ones round the stretch changed
  const seenRuns = rs => rs.filter(x => x.seen / x.len > 0.9 && !x.locked).map(x => x.len.toFixed(3)).sort();
  assert.deepEqual(seenRuns(plan.runs), seenRuns(p.runs));
});

test('edits survive a re-plan: a distance correction and a second look', async () => {
  const ops = living.edges.filter(e => e.kind === 'opening');
  const door = ops.reduce((a, b) => (a.len < b.len ? a : b));
  const edits = [kindEdit(door, 'door'), lockEdit(living.runs[1], living.runs[1].len + 0.05)];
  const three = await captureLooks(SAMPLE_ROOMS[0], { looks: 3, seconds: 2.5, seed: 3 });
  for (const re of [makePlan(livingLooks, { correction: 1.02 }), makePlan(livingLooks, { correction: 0.985 }), makePlan(three)]) {
    const { plan, missed } = applyEdits(re, edits);
    assert.deepEqual(missed, [], 'both found again');
    assert.equal(plan.openings.filter(o => o.kind === 'door').length, 1);
    assert.ok(plan.runs.some(r => r.locked && Math.abs(r.len - edits[1].len) < 1e-9));
  }
  // with only the first look, the person hid the door: that fix can't go back, and says so
  const { missed } = applyEdits(makePlan(livingLooks.slice(0, 1)), edits);
  assert.deepEqual(missed, [{ i: 0, why: 'gone' }]);
});

// Review: fixes are pinned in metres, and a distance correction scales the plan about the lidar, so a 5% correction moved
// a wall 4 m out 20 cm and its fixes were left out. Each edit now carries the correction it was made at.
test('edits survive a large distance correction: they move with their walls, and a lock still holds the tape length', async () => {
  for (const spec of SAMPLE_ROOMS) {
    const looks = await captureLooks({ ...spec, person: [] }, { seconds: 2.5, seed: 3 });
    const base = makePlan(looks);
    const edits = base.edges.filter(e => e.kind === 'opening').map(e => kindEdit(e, 'door'));
    // a window in the middle of the seen wall farthest from the lidar, and the longest wall locked 3 cm longer
    const far = base.edges.filter(e => e.kind === 'wall' && e.len > 1.2).sort((a, b) => Math.hypot(...b.a) - Math.hypot(...a.a))[0];
    edits.push(addEdit(far, fitOnEdge(far, [(far.a[0] + far.b[0]) / 2, (far.a[1] + far.b[1]) / 2], 0.8), 0.8, 'window'));
    const longest = base.runs.slice().sort((a, b) => b.len - a.len)[0];
    edits.push(lockEdit(longest, longest.len + 0.03));
    for (const e of edits) e.c = 1;
    for (const c of [1.06, 1.08, 1.12, 0.94]) {
      const re = makePlan(looks, { correction: c });
      if (c >= 1.08) assert.ok(applyEdits(re, edits).missed.length > 0, `${spec.name} at ${c}: unscaled, some are lost (the bug)`);
      const moved = atCorrection(edits, c);
      const { plan, missed } = applyEdits(re, moved);
      assert.deepEqual(missed, [], `${spec.name} at ${c}: every fix found again`);
      assert.ok(plan.runs.some(r => r.locked && Math.abs(r.len - edits.at(-1).len) < 1e-9), `${spec.name} at ${c}: the lock holds the tape length`);
      assert.equal(plan.openings.filter(o => o.kind === 'window').length, 1, `${spec.name} at ${c}: the window`);
      assert.ok(moved.every(e => e.c === c), 'now pinned at the new correction');
      near(moved.at(-1).len, edits.at(-1).len, 1e-9, 'a tape reading doesn’t scale');
    }
  }
  // without a recorded correction (or one no tape check could give), an edit is left as it is
  const [plain] = atCorrection([{ t: 'kind', at: [1, 2], dir: [1, 0], len: 1, kind: 'door' }], 1.05);
  assert.deepEqual(plain.at, [1, 2]);
  assert.equal(checkEdits([{ t: 'kind', at: [1, 2], dir: [1, 0], len: 1, kind: 'door', c: 7 }])[0].c, undefined);
  assert.equal(checkEdits([{ t: 'kind', at: [1, 2], dir: [1, 0], len: 1, kind: 'door', c: 1.03 }])[0].c, 1.03);
});

test('edits that can’t be put back say why: gone, clashing with a lock, or crossing the outline', () => {
  const gone = { t: 'kind', at: [50, 50], dir: [1, 0], len: 1, kind: 'door' };
  const top = living.runs[0];
  const bottom = living.runs.find(r => r !== top && Math.abs(r.a[1] - r.b[1]) < 0.02 && r.len > 3);
  const first = lockEdit(top, top.len + 0.1);
  const { plan, missed } = applyEdits(living, [gone, first, lockEdit(bottom, bottom.len + 0.3)]);
  assert.deepEqual(missed.map(m => [m.i, m.why]), [[0, 'gone'], [2, 'clash']]);
  near(plan.runs[0].len, first.len, 1e-9, 'the first lock holds');
  const shrink = applyEdits(living, [lockEdit(top, 1)]);
  assert.deepEqual(shrink.missed, [{ i: 0, why: 'shape' }], 'squeezed past its own doorway');
});

test('the list of fixes in words, and stored edits checked', () => {
  const ops = living.edges.filter(e => e.kind === 'opening');
  const door = ops.reduce((a, b) => (a.len < b.len ? a : b));
  const eds = [kindEdit(door, 'door'), kindEdit(ops.find(e => e !== door), 'mirror'), lockEdit(living.runs[0], 4.6)];
  const { plan } = applyEdits(living, eds);
  const lines = eds.map(e => editText(e, plan, 'ft'));
  assert.match(lines[0], /^Door, \d′ \d+″, in wall \d$/);
  assert.match(lines[1], /^Mirror in wall \d, drawn as wall$/);
  assert.equal(lines[2], 'Wall 1 locked to 15′ 1″');
  assert.equal(checkEdits([...eds, { t: 'kind', at: [0], dir: [1, 0], len: 1, kind: 'door' }, { t: 'len', at: [0, 0], dir: [1, 0], len: -1, was: 2 }, null, 'x']).length, 3);
  assert.deepEqual(checkEdits('nonsense'), []);
});
