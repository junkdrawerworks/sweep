// The three features of batch C on the stand-in page: fixing a plan by hand (with undo, saving, a re-plan, and fixes
// that no longer fit), furniture on a plan, and the whole floor (rooms added, joined at a doorway, two captures of one
// L-shaped room drawn as one, figures, separate rooms, furniture on the floor, the floor's sheet, backups).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, startSample, until, Storage } from './dom.mjs';
import { makePlan } from '../../js/plan.js';
import { encodeLook } from '../../js/capture.js';
import { SAMPLE_ROOMS } from '../../js/sim.js';
import { parseLength } from '../../js/units.js';
import { floorModel } from '../../js/floor-ui.js';
import { WALLS } from '../../js/floor.js';
import { dist } from '../../js/geom.js';
import { captureLooks, truth, L_ROOM, from, truePlacement } from './helpers.mjs';

const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} against ${b} (±${tol})`);

async function onPlan(h) {
  await startSample(h);
  await h.$('capture').click();
  await until(() => h.screen() === 'plan', 8000, 'the plan');
}
const items = id => h => h.$(id).children; // li elements, in order
const fixes = items('fixes');

test('fixing the plan by hand: an opening set as a door, undo, a wall locked to the tape, saved and opened again', async () => {
  const h = await loadApp({ settings: { countdown: 0, seconds: 2, units: 'ft' } });
  try {
    await onPlan(h);
    const app = h.app, p = () => app.state.plan;
    const door = p().edges.reduce((best, e, k) => (e.kind === 'opening' && (best < 0 || e.len < p().edges[best].len) ? k : best), -1);
    app.openFix(door);
    assert.ok(h.$('fix-dlg').open, 'the dialog');
    assert.match(h.$('fix-what').textContent, /Sweep saw through/);
    assert.equal(h.$('fix-mirror').hidden, false, 'a mirror can be what it saw through');
    assert.equal(h.$('fix-width-f').hidden, true);
    await h.$('fix-door').click();
    assert.equal(h.$('fix-dlg').open, false);
    assert.equal(app.state.room.edits.length, 1);
    assert.equal(p().openings.filter(o => o.kind === 'door').length, 1);
    assert.match(h.toast(), /^Door, \d′ \d+″, in wall \d\.$/);
    assert.equal(fixes(h).length, 1);
    assert.equal(h.$('fix-undo').hidden, false);
    // undo
    await h.$('fix-undo').click();
    assert.equal(app.state.room.edits.length, 0);
    assert.equal(p().openings.filter(o => o.kind === 'door').length, 0);
    assert.match(h.toast(), /^Undone: Door/);
    // a door put into a wall, where it was tapped
    const wall = p().edges.reduce((best, e, k) => (e.kind === 'wall' && (best < 0 || e.len > p().edges[best].len) ? k : best), -1);
    const e = p().edges[wall];
    app.openFix(wall, [(e.a[0] * 2 + e.b[0]) / 3, (e.a[1] * 2 + e.b[1]) / 3]);
    assert.equal(h.$('fix-width-f').hidden, false);
    assert.equal(h.$('fix-mirror').hidden, true);
    assert.equal(h.$('fix-width').value, '2′ 8″');
    h.$('fix-width').value = '9 in';
    await h.$('fix-window').click();
    assert.match(h.$('fix-msg').textContent, /^Type its width/);
    h.$('fix-width').value = '3\'';
    await h.$('fix-window').click();
    assert.equal(p().openings.filter(o => o.kind === 'window').length, 1);
    near(p().openings.find(o => o.kind === 'window').width, 0.9144, 0.001, 'the window’s width');
    // lock wall 1 to the tape
    const run = p().runs[0];
    app.openFix(p().edges.indexOf(run.edges[0]));
    assert.equal(h.$('fix-lock-h').textContent, 'Lock wall 1 to the tape');
    h.$('fix-len').value = '40\'';
    await h.$('fix-lock').click();
    assert.equal(h.$('fix-msg').textContent, 'That’s more than half the wall’s length away from Sweep’s figure. Measure the same wall, corner to corner.');
    h.$('fix-len').value = 'twelve';
    await h.$('fix-lock').click();
    assert.equal(h.$('fix-msg').textContent, 'Type a length like 12\' 4" or 3.76 m.');
    const want = run.len + 0.1;
    h.$('fix-len').value = `${(want / 0.0254).toFixed(1)}"`;
    await h.$('fix-lock').click();
    near(p().runs[0].len, parseLength(`${(want / 0.0254).toFixed(1)}"`), 0.001, 'wall 1 at the tape’s length');
    assert.equal(p().runs[0].locked > 0, true);
    assert.equal(h.$('walls').children[0].children[0].innerHTML.length > 0, true);
    // the walls list says so, and Check a wall won't use it
    await h.$('walls').children[0].children[0].click();
    assert.ok(h.$('calibrate').open);
    assert.match(h.$('cal-result').textContent, /locked to your tape/);
    await h.$('calibrate').close('cancel');
    // saved: the fixes go with the room, and come back with it
    await h.$('save').click();
    const id = app.state.room.id;
    const rec = JSON.parse(localStorage.getItem(`sweep.v1.room.${id}`));
    assert.deepEqual(rec.edits.map(x => x.t), ['add', 'len']);
    const area = p().area;
    const row = JSON.parse(localStorage.getItem('sweep.v1.rooms'))[0];
    near(row.area, area, 1e-3, 'Rooms has the fixed area');
  } finally { await h.cleanup(); }
});

test('fixes survive a re-plan, and one that can’t be put back is said plainly', async () => {
  const storage = new Storage();
  const looks = await captureLooks(SAMPLE_ROOMS[0], { looks: 2, seconds: 2.5, seed: 3 });
  const plan = makePlan(looks);
  const door = plan.edges.filter(e => e.kind === 'opening').sort((a, b) => a.len - b.len)[0];
  const { kindEdit, lockEdit } = await import('../../js/edits.js');
  const rec = {
    id: 'r1', name: 'Den', created: 1, updated: 1, straighten: true, looks: looks.map(encodeLook),
    edits: [kindEdit(door, 'door'), lockEdit(plan.runs[1], plan.runs[1].len + 0.05), { t: 'kind', at: [40, 40], dir: [1, 0], len: 1, kind: 'window' }],
  };
  storage.setItem('sweep.v1.room.r1', JSON.stringify(rec));
  storage.setItem('sweep.v1.rooms', JSON.stringify([{ id: 'r1', name: 'Den', updated: 1, w: plan.box.w, h: plan.box.h, area: plan.area, outline: plan.outline }]));
  const h = await loadApp({ storage, settings: { units: 'ft' } });
  try {
    await h.$('room-list').children[0].children[0].emit('click');
    assert.equal(h.screen(), 'plan');
    const app = h.app;
    assert.equal(app.state.plan.openings.filter(o => o.kind === 'door').length, 1);
    assert.ok(app.state.plan.runs.some(r => r.locked));
    assert.deepEqual(app.state.missed.map(m => [m.i, m.why]), [[2, 'gone']]);
    assert.match(h.$('notice').innerHTML, /One of your fixes doesn’t fit the plan now and is left out: Window, 3′ 3″ \(the plan changed there\)/);
    assert.match(fixes(h)[2].children[0].textContent, /left out: the plan changed there/);
    // a new distance correction re-plans the room: the two that fit still do
    app.settings.correction = 1.02;
    await h.$('reset-correction').emit('click'); // back to none, re-planning every room on the way
    assert.equal(app.state.plan.openings.filter(o => o.kind === 'door').length, 1);
    assert.equal(app.state.missed.length, 1);
    // removing the one that's left out
    await fixes(h)[2].children[1].click();
    assert.equal(app.state.room.edits.length, 2);
    assert.equal(h.$('notice').innerHTML.includes('fixes'), false);
  } finally { await h.cleanup(); }
});

// Review: a tape check that sets a 7% correction re-plans every room 7% bigger about its lidar; fixes pinned in metres
// were left out, and a floor's rooms drifted off the doorways they were joined at.
test('a 7% distance correction from a tape check: the fixes move with their walls, and a floor scales with its rooms', async () => {
  const storage = new Storage();
  storage.setItem('sweep.v1.floors', JSON.stringify([{ id: 'f1', name: 'Ground', c: 1, inner: WALLS.inner, outer: WALLS.outer, rooms: [{ id: 'x', rot: 90, x: 1, y: 2 }], separate: [] }]));
  const h = await loadApp({ storage, settings: { countdown: 0, seconds: 2, units: 'ft' } });
  try {
    await onPlan(h);
    const app = h.app, p = () => app.state.plan;
    // a door on the narrowest opening, then save
    const door = p().edges.reduce((best, e, k) => (e.kind === 'opening' && (best < 0 || e.len < p().edges[best].len) ? k : best), -1);
    app.openFix(door);
    await h.$('fix-door').click();
    // the longest wall locked to its own length plus 2 cm
    const longest = p().runs.reduce((b, r, i) => (r.len > p().runs[b].len ? i : b), 0);
    const tape = Math.round((p().runs[longest].len + 0.02) * 1000) / 1000;
    app.openFix(p().edges.indexOf(p().runs[longest].edges[0]));
    h.$('fix-len').value = `${tape} m`;
    await h.$('fix-lock').click();
    assert.equal(app.state.room.edits.length, 2);
    assert.ok(app.state.room.edits.every(e => e.c === 1), 'each fix knows the correction it was made at');
    await h.$('save').click();
    // a tape check on a wall the lidar saw, 7% longer than Sweep's figure
    const k = p().runs.findIndex((r, i) => i !== longest && !r.locked && r.seen / r.len > 0.8 && r.len > 2);
    await h.$('walls').children[k].children[0].emit('click');
    assert.ok(h.$('calibrate').open, 'the tape check');
    const seen = parseLength(h.$('cal-measured').textContent, 'ft');
    h.$('cal-tape').value = `${(seen * 1.07).toFixed(3)} m`;
    await h.$('cal-tape').emit('input');
    assert.equal(h.$('cal-apply').disabled, false, h.$('cal-result').textContent);
    await h.$('calibrate').close('apply');
    near(app.settings.correction, 1.07, 0.002, 'the correction');
    assert.deepEqual(app.state.missed, [], 'both fixes found again');
    assert.equal(p().openings.filter(o => o.kind === 'door').length, 1, 'the door');
    assert.ok(p().runs.some(r => r.locked && Math.abs(r.len - tape) < 1e-9), 'the lock still holds the tape reading');
    const kept = JSON.parse(storage.getItem(`sweep.v1.room.${app.state.room.id}`)).edits;
    assert.ok(kept.every(e => Math.abs(e.c - app.settings.correction) < 1e-9), 'saved at the new correction');
    // the floor's places scale with the rooms (the room on it isn't saved, so it's left out, but its place is kept)
    await h.$('plan-back').click();
    app.openFloor('f1');
    const f = JSON.parse(storage.getItem('sweep.v1.floors'))[0];
    near(f.c, app.settings.correction, 1e-9, 'the floor is at the new correction');
    near(f.rooms[0].x, app.settings.correction, 1e-3, 'x scaled');
    near(f.rooms[0].y, 2 * app.settings.correction, 1e-3, 'y scaled');
  } finally { await h.cleanup(); }
});

// Review: with the browser's storage full, New floor plan said only "That floor plan is missing."
test('New floor plan with the browser’s storage full says so, and stays on Rooms', async () => {
  const storage = new Storage();
  const h = await loadApp({ storage, settings: { countdown: 0, seconds: 2, units: 'ft' } });
  try {
    await onPlan(h);
    await h.$('save').click();
    await h.$('plan-back').click();
    await h.$('plan-back').click();
    const real = storage.setItem.bind(storage);
    storage.setItem = (k, v) => { if (k === 'sweep.v1.floors') { const e = new Error('quota'); e.name = 'QuotaExceededError'; throw e; } return real(k, v); };
    await h.$('floor-new').click();
    assert.equal(h.screen(), 'home');
    assert.match(h.toast(), /storage is full/);
  } finally { await h.cleanup(); }
});

test('furniture on a plan: added from the usual sizes and by typing, moved by keys, turned, saved with the room', async () => {
  const h = await loadApp({ settings: { countdown: 0, seconds: 2, units: 'ft' } });
  try {
    await onPlan(h);
    const app = h.app;
    assert.equal(h.$('plan-pieces-empty').hidden, false);
    await h.$('plan-piece-add').click();
    assert.ok(h.$('piece-dlg').open);
    const presets = h.$('piece-presets').children;
    assert.equal(presets.length, 11);
    await presets[0].emit('click'); // Sofa 7' x 3'
    assert.equal(h.$('piece-dlg').open, false);
    const sofa = app.state.room.furniture[0];
    near(sofa.w, 7 * 0.3048, 1e-9, 'a sofa');
    assert.equal(app.planPanel.selected(), 0, 'picked up, ready to drag');
    assert.equal(h.$('plan-piece-tools').hidden, false);
    assert.equal(h.$('plan-piece-clear').children.filter(c => c.tagName === 'DT').length, 4, 'the space on its four sides');
    assert.equal(h.toast(), 'Added Sofa. Drag it into place.');
    // keys on the drawing: an inch to the right, then a foot up, then a quarter turn
    const x0 = sofa.x, y0 = sofa.y;
    await h.$('plan-svg').emit('keydown', { key: 'ArrowRight' });
    await h.$('plan-svg').emit('keydown', { key: 'ArrowUp', shiftKey: true });
    near(app.state.room.furniture[0].x - x0, 0.0254, 1e-3, 'an inch');
    near(app.state.room.furniture[0].y - y0, 0.3048, 1e-3, 'a foot');
    await h.$('plan-piece-turn').click();
    assert.equal(app.state.room.furniture[0].rot, 90);
    // a size typed in
    await h.$('plan-piece-add').click();
    h.$('piece-name').value = 'Piano';
    h.$('piece-w').value = 'big';
    await h.$('piece-ok').click();
    assert.ok(h.$('piece-dlg').open, 'stays open');
    assert.match(h.$('piece-msg').textContent, /^Type its width and depth/);
    h.$('piece-w').value = '5\' 2"';
    h.$('piece-d').value = '2\' 1"';
    await h.$('piece-ok').click();
    assert.equal(app.state.room.furniture.length, 2);
    assert.equal(app.state.room.furniture[1].name, 'Piano');
    // saved with the room
    await h.$('save').click();
    const rec = JSON.parse(localStorage.getItem(`sweep.v1.room.${app.state.room.id}`));
    assert.deepEqual(rec.furniture.map(f => f.name), ['Sofa', 'Piano']);
    // removed
    await h.$('plan-piece-remove').click();
    assert.equal(app.state.room.furniture.length, 1);
    assert.equal(h.toast(), 'Removed Piano.');
    // in metres, the usual sizes are metric
    app.settings.units = 'm';
    await h.$('plan-piece-add').click();
    assert.equal(h.$('piece-presets').children[3].children[0].textContent, 'Double bed');
  } finally { await h.cleanup(); }
});

// Rooms put straight into storage, as saved rooms, for the floor tests.
async function roomRecord(id, name, spec, seed = 9) {
  const looks = await captureLooks(spec, { looks: 1, seconds: 2.5, seed });
  const plan = makePlan(looks);
  return { rec: { id, name, created: 1, updated: 1, straighten: true, looks: looks.map(encodeLook) }, plan };
}
function seed(storage, rooms, floors = []) {
  for (const { rec } of rooms) storage.setItem(`sweep.v1.room.${rec.id}`, JSON.stringify(rec));
  storage.setItem('sweep.v1.rooms', JSON.stringify(rooms.map(({ rec, plan }) => ({ id: rec.id, name: rec.name, updated: 1, w: plan.box.w, h: plan.box.h, area: plan.area, outline: plan.outline }))));
  if (floors.length) storage.setItem('sweep.v1.floors', JSON.stringify(floors));
}
const liv = await roomRecord('liv', 'Living room', { ...SAMPLE_ROOMS[0], person: [] }, 4);
const kit = await roomRecord('kit', 'Kitchen', { ...SAMPLE_ROOMS[1], person: [] }, 4);
const legA = await roomRecord('legA', 'Bedroom', from(L_ROOM, L_ROOM.spots[0]));
const legB = await roomRecord('legB', 'Bedroom, far end', from(L_ROOM, L_ROOM.spots[1]));

test('a new floor: rooms added beside each other, joined at the doorway they share, the figures, saved', async () => {
  const storage = new Storage();
  seed(storage, [liv, kit]);
  const h = await loadApp({ storage, settings: { units: 'ft' } });
  try {
    assert.equal(h.$('floors-sec').hidden, false);
    assert.equal(h.$('floors-empty').hidden, false);
    await h.$('floor-new').click();
    assert.equal(h.screen(), 'floor');
    assert.equal(h.$('floor-name').value, 'Floor plan');
    assert.equal(h.$('floor-empty').hidden, false);
    const chips = () => h.$('floor-add').children;
    assert.deepEqual(chips().map(c => c.textContent), ['+ Living room', '+ Kitchen']);
    await chips()[0].click();
    await chips()[0].click(); // the kitchen, now first of what's left
    assert.equal(h.$('floor-add-sec').hidden, true, 'every room is on it');
    assert.match(h.toast(), /^Added Kitchen\. Drag it into place, or join it at a doorway\.$/);
    const floor = () => JSON.parse(localStorage.getItem('sweep.v1.floors'))[0];
    assert.equal(floor().rooms.length, 2);
    // the living room where it really is; the kitchen, picked, joined to it at their doorway
    const f0 = floor();
    f0.rooms[0] = { id: 'liv', ...truePlacement(liv.plan, SAMPLE_ROOMS[0].scanner) };
    localStorage.setItem('sweep.v1.floors', JSON.stringify([f0]));
    h.app.openFloor(f0.id);
    await h.$('floor-rooms').children[1].children[0].click(); // pick the kitchen
    assert.equal(h.$('floor-tools').hidden, false);
    assert.equal(h.$('floor-join').hidden, false);
    assert.equal(h.$('join-a-label').textContent, 'Doorway in Kitchen');
    const pickNarrowest = sel => {
      const opts = h.$(sel).children;
      const len = o => parseLength(o.textContent.split(', ').at(-1));
      const best = opts.reduce((a, b) => (len(b) < len(a) ? b : a));
      h.$(sel).value = best.value;
      return h.$(sel).emit('change', { target: { value: best.value } });
    };
    await pickNarrowest('join-a');
    await pickNarrowest('join-b');
    await h.$('join').click();
    assert.match(h.toast(), /^Joined Kitchen to Living room at the doorway\.$/);
    // where the kitchen should be: its door centred under the living room's, an inside wall below
    const m = floorModel(floor(), h.app.planFor);
    const K = m.placed.find(pp => pp.id === 'kit');
    const dx = (0.55 + 0.91 / 2) - 1.45, dy = -WALLS.inner - 4.9;
    for (const c of SAMPLE_ROOMS[1].outline) {
      const want = [c[0] + dx, c[1] + dy];
      const got = K.outline.reduce((b, q) => (dist(q, want) < dist(b, want) ? q : b));
      assert.ok(dist(got, want) < 0.04, `kitchen corner ${c}: ${got.map(v => v.toFixed(3))} against ${want.map(v => v.toFixed(3))}`);
    }
    // the figures
    const fig = h.$('floor-figures').children.filter(c => c.tagName === 'DT').map(c => c.textContent);
    assert.deepEqual(fig, ['Overall', 'Floor inside the walls', 'Outside walls, estimated']);
    assert.match(h.$('floor-area').textContent, /^\d+ sq ft inside the walls$/);
    near(m.figures.inside, liv.plan.area + kit.plan.area, 1e-6, 'inside the walls');
    assert.match(h.$('floor-estimate').textContent, /each room grown by half a 4½″ inside wall and joined, plus a 6″ outside wall/);
    assert.match(h.$('floor-estimate').textContent, /public record/);
    // a thicker outside wall
    h.$('floor-outer').value = '8"';
    await h.$('floor-outer').emit('change');
    near(floor().outer, 8 * 0.0254, 1e-4, 'outside wall');
    h.$('floor-outer').value = '3 ft';
    await h.$('floor-outer').emit('change');
    assert.match(h.toast(), /^Type a wall thickness like/);
  } finally { await h.cleanup(); }
});

test('two captures of the L-shaped bedroom overlap on the floor: drawn as one room of the L’s true size, or separate if said so', async () => {
  const storage = new Storage();
  const pl = (r, k) => ({ id: r.rec.id, ...truePlacement(r.plan, L_ROOM.spots[k]) });
  seed(storage, [legA, legB], [{ id: 'f1', name: 'Upstairs', created: 1, updated: 1, inner: WALLS.inner, outer: WALLS.outer, rooms: [pl(legA, 0), pl(legB, 1)], separate: [] }]);
  const h = await loadApp({ storage, settings: { units: 'ft' } });
  try {
    assert.equal(h.$('floor-list').children.length, 1);
    await h.$('floor-list').children[0].children[0].emit('click');
    assert.equal(h.screen(), 'floor');
    const subs = h.$('floor-rooms').children.map(li => li.children[0]);
    assert.equal(subs.length, 2);
    const m = floorModel(JSON.parse(localStorage.getItem('sweep.v1.floors'))[0], h.app.planFor);
    assert.equal(m.merged.length, 1, 'one room');
    const t = truth(L_ROOM);
    near(m.merged[0].plan.area, t.area, t.area * 0.01, 'the L’s area');
    assert.equal(m.merged[0].plan.runs.length, 6, 'its six walls, and none between the captures');
    assert.ok(h.$('floor-svg').innerHTML.includes('>Bedroom<'), 'drawn, named with the shorter of the two names');
    assert.equal((h.$('floor-svg').innerHTML.match(/>Bedroom, far end</g) || []).length, 0, 'once, not twice');
    // Separate: two rooms, and the overlap said
    const li = h.$('floor-rooms').children[1];
    const sep = li.children.find(c => c.textContent === 'Separate');
    assert.ok(sep, 'a Separate button on the second capture');
    await sep.click();
    const f = JSON.parse(localStorage.getItem('sweep.v1.floors'))[0];
    assert.deepEqual(f.separate, [['legB', 'legA']]);
    assert.equal(h.$('floor-notice').hidden, false);
    assert.match(h.$('floor-notice').children[0].textContent, /^Bedroom and Bedroom, far end overlap by \d+ sq ft\. Drag one off the other, or join them as one room below\.$/);
    const join = h.$('floor-rooms').children[1].children.find(c => c.textContent === 'Join as one room');
    await join.click();
    assert.deepEqual(JSON.parse(localStorage.getItem('sweep.v1.floors'))[0].separate, []);
    assert.equal(h.$('floor-notice').hidden, true);
    // the floor's sheet: the floor as one drawing with the estimate
    await h.$('floor-sheet').click();
    assert.equal(h.screen(), 'sheet');
    assert.equal(h.$('sheet-back').textContent, 'Floor');
    assert.equal(h.$('sheet-rooms-f').hidden, true);
    assert.match(h.$('sheet-scale').textContent, /^1 room at /);
    assert.ok(h.$('sheet-page').innerHTML.includes('Outside walls (estimate)'));
    assert.ok(h.$('sheet-page').innerHTML.includes('public record'));
    assert.equal(h.$('sheet-title').value, 'Upstairs'); // (its back button, to the floor, is checked in the browser)
  } finally { await h.cleanup(); }
});

test('furniture on a floor stays with the room it stands in; floors go in backups; deleting', async () => {
  const storage = new Storage();
  seed(storage, [liv, kit], [{ id: 'f1', name: 'Ground floor', created: 1, updated: 1, rooms: [{ id: 'liv', rot: 0, x: 0, y: 0 }, { id: 'kit', rot: 90, x: 12, y: 0 }], separate: [] }]);
  const downloads = [];
  const h = await loadApp({ storage, settings: { units: 'ft' } });
  const make = h.document.createElement;
  h.document.createElement = tag => { const el = make(tag); if (tag === 'a') el.addEventListener('click', () => downloads.push(el)); return el; };
  try {
    h.app.openFloor('f1');
    await h.$('floor-rooms').children[1].children[0].click(); // the kitchen
    await h.$('floor-piece-add').click();
    await h.$('piece-presets').children[6].emit('click'); // a dining table
    const rec = JSON.parse(localStorage.getItem('sweep.v1.room.kit'));
    assert.deepEqual(rec.furniture.map(f => f.name), ['Dining table'], 'kept with the kitchen');
    // in the kitchen's own frame: turned back by the kitchen's quarter turn
    assert.equal(rec.furniture[0].rot, 270);
    assert.equal(h.$('floor-pieces').children.length, 1);
    // a backup carries the floor; restoring brings it back
    await h.$('backup').click();
    assert.match(downloads.at(-1)?.download || '', /^sweep-backup-\d{4}-\d\d-\d\d\.json$/, 'a download');
    const { backup, readBackupFloors } = await import('../../js/export.js');
    const doc = backup([rec], JSON.parse(localStorage.getItem('sweep.v1.floors')));
    assert.equal(readBackupFloors(doc)[0].name, 'Ground floor');
    // delete it (two taps)
    await h.$('floor-delete').click();
    assert.equal(h.$('floor-delete').textContent, 'Tap again to delete');
    await h.$('floor-delete').click();
    assert.equal(h.screen(), 'home');
    assert.deepEqual(JSON.parse(localStorage.getItem('sweep.v1.floors')), []);
    assert.equal(h.toast(), 'Deleted Ground floor. Its rooms are still in your rooms.');
    assert.equal(JSON.parse(localStorage.getItem('sweep.v1.rooms')).length, 2);
    // restore the floor from the backup
    const file = { text: async () => doc };
    await h.$('restore').emit('change', { target: { files: [file], value: '' } });
    assert.equal(JSON.parse(localStorage.getItem('sweep.v1.floors'))[0].name, 'Ground floor');
  } finally { await h.cleanup(); }
});

