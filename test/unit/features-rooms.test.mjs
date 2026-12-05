// The rooms' new parts, on the stand-in page: materials on the plan, plan links (made, opened, saved, and a room kept
// as its drawing), backups shared from a phone, and the sheet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, startSample, until, Storage } from './dom.mjs';
import { makePlan } from '../../js/plan.js';
import { SAMPLE_ROOMS } from '../../js/sim.js';
import { shapeOf, encodeLink, decodeLink } from '../../js/shape.js';
import { backup, readBackup } from '../../js/export.js';
import { captureLooks } from './helpers.mjs';

const kitchen = makePlan(await captureLooks(SAMPLE_ROOMS[1], { looks: 2, seconds: 2.5, seed: 3 }));
const bedroom = makePlan(await captureLooks(SAMPLE_ROOMS[2], { looks: 2, seconds: 2.5, seed: 3 }));
const twoRooms = await encodeLink([{ name: 'Kitchen', shape: shapeOf(kitchen) }, { name: 'Bedroom', shape: shapeOf(bedroom) }], 'ft');

// Downloads the page starts: each <a download> clicked.
function watchDownloads(h) {
  const got = [];
  const make = h.document.createElement;
  h.document.createElement = tag => {
    const el = make(tag);
    if (tag === 'a') el.addEventListener('click', () => got.push(el.download));
    return el;
  };
  return got;
}

// A sample room captured and on the plan screen.
async function onPlan(h) {
  await startSample(h);
  await h.$('capture').click();
  await until(() => h.screen() === 'plan', 8000, 'the plan');
}

test('materials on the plan: flooring, baseboard and walls, a ceiling height kept with the room, and copying', async () => {
  const copied = [];
  const h = await loadApp({ settings: { countdown: 0, seconds: 2, units: 'ft' }, clipboard: { writeText: async t => { copied.push(t); } } });
  try {
    await onPlan(h);
    const rows = () => h.$('materials').children.filter(c => c.tagName === 'DT').map(c => c.textContent);
    assert.deepEqual(rows(), ['Flooring', 'Baseboard', 'Walls']);
    assert.equal(h.$('mat-ceiling').value, '8′ 0″');
    assert.equal(h.$('mat-waste').value, '10');
    h.$('mat-ceiling').value = "9'";
    await h.$('mat-ceiling').emit('change');
    assert.ok(Math.abs(h.app.state.room.ceiling - 9 * 0.3048) < 1e-9);
    assert.ok(Math.abs(h.app.settings.ceiling - 9 * 0.3048) < 1e-9, 'the next room starts from it too');
    h.$('mat-ceiling').value = '2 ft';
    await h.$('mat-ceiling').emit('change');
    assert.equal(h.toast(), 'Type a ceiling height like 8\' or 2.4 m.');
    assert.equal(h.$('mat-ceiling').value, '9′ 0″', 'put back');
    h.$('mat-waste').value = '15';
    await h.$('mat-waste').emit('change', { target: { value: '15' } });
    assert.equal(h.app.settings.waste, 0.15);
    await h.$('mat-copy').click();
    assert.equal(h.toast(), 'Materials copied.');
    const lines = copied[0].split('\n');
    assert.equal(lines[0], 'Living room (sample)');
    assert.match(lines[1], /^Flooring: \d+ sq ft \(\d+ sq ft plus 15% for waste\)$/);
    assert.match(lines[3], /^Walls: \d+ sq ft \(9′ 0″ high, openings left out\)$/);
    // saved, the room keeps its ceiling
    await h.$('save').click();
    const rec = JSON.parse(localStorage.getItem(`sweep.v1.room.${h.app.state.room.id}`));
    assert.ok(Math.abs(rec.ceiling - 9 * 0.3048) < 1e-9);
  } finally { await h.cleanup(); }
});

test('copying where the browser won’t: it says so', async () => {
  const h = await loadApp({ settings: { countdown: 0, seconds: 2 } });
  try {
    await onPlan(h);
    await h.$('mat-copy').click();
    assert.equal(h.toast(), 'Couldn’t copy here. Select the figures and copy them.');
  } finally { await h.cleanup(); }
});

test('a plan link from the plan screen carries that room’s drawing, and nothing else', async () => {
  const h = await loadApp({ settings: { countdown: 0, seconds: 2 }, clipboard: { writeText: async () => {} } });
  try {
    await onPlan(h);
    await h.$('share-link').click();
    await until(() => h.$('link-dlg').open, 2000, 'the link dialog');
    const url = h.$('link-url').value;
    assert.ok(url.startsWith('https://sweep.junkdrawer.works/#plan='), url);
    assert.equal(h.$('link-what').textContent, 'This link carries the drawing of Living room (sample): its outline, doors, windows and openings, the furniture Sweep saw, its name and units. Furniture you placed stays here.');
    const doc = await decodeLink(url.split('#plan=')[1]);
    assert.equal(doc.rooms.length, 1);
    assert.equal(doc.rooms[0].name, 'Living room (sample)');
    assert.equal(doc.rooms[0].shape.kinds.length, h.app.state.plan.edges.length);
    assert.ok(url.length < 400, `${url.length} characters`);
    assert.ok(!/looks|q6|q2/.test(JSON.stringify(doc)), 'none of what the lidar saw');
    await h.$('link-copy').click();
    assert.equal(h.toast(), 'Link copied.');
  } finally { await h.cleanup(); }
});

test('opening a plan link: the rooms read-only, then Save to my rooms keeps their drawings', async () => {
  const storage = new Storage();
  const h = await loadApp({ storage, hash: `#plan=${twoRooms}`, settings: { units: 'ft' } });
  try {
    await until(() => h.screen() === 'shared', 3000, 'the From a plan link screen');
    assert.match(h.$('shared-sum').textContent, /^2 rooms, \d+ sq ft of floor inside the walls\.$/);
    assert.equal(h.$('shared-list').children.length, 2);
    assert.equal(h.$('shared-save').textContent, 'Save to my rooms');
    await h.$('shared-save').click();
    assert.equal(h.screen(), 'home');
    assert.equal(h.toast(), 'Saved 2 rooms to Rooms.');
    assert.ok(globalThis.history.calls.length >= 1, 'the link is taken off the address');
    const rows = JSON.parse(storage.getItem('sweep.v1.rooms'));
    assert.deepEqual(rows.map(r => r.name).sort(), ['Bedroom', 'Kitchen']);
    for (const row of rows) {
      const rec = JSON.parse(storage.getItem(`sweep.v1.room.${row.id}`));
      assert.ok(rec.shape && !rec.looks, 'kept as a drawing');
      assert.equal(rec.from, 'link');
    }
    assert.ok(Math.abs(rows.find(r => r.name === 'Kitchen').area - kitchen.area) < 0.01, 'the kitchen’s area');
  } finally { await h.cleanup(); }
  // the same link again: nothing to save twice
  const again = await loadApp({ storage, hash: `#plan=${twoRooms}` });
  try {
    await until(() => again.screen() === 'shared', 3000, 'the link again');
    assert.equal(again.$('shared-save').disabled, true);
    assert.equal(again.$('shared-save').textContent, 'Already in your rooms');
  } finally { await again.cleanup(); }
});

test('a room from a link: drawn, measured and exported, but not re-planned or checked against a tape', async () => {
  const storage = new Storage();
  const h = await loadApp({ storage, hash: `#plan=${twoRooms}`, settings: { units: 'ft' } });
  try {
    await until(() => h.screen() === 'shared', 3000, 'the link');
    await h.$('shared-save').click();
    const area = JSON.parse(storage.getItem('sweep.v1.rooms')).find(r => r.name === 'Kitchen').area;
    const link = h.$('room-list').children.find(li => li.children[0].children.some(c => c.textContent === 'Kitchen'))?.children[0]
      || h.$('room-list').children[1].children[0];
    await link.emit('click');
    assert.equal(h.screen(), 'plan');
    assert.equal(h.app.state.room.name, 'Kitchen');
    assert.match(h.$('looks').textContent, /^From a plan link: the drawing only, so it can’t be re-planned or checked against a tape\./);
    assert.equal(h.$('second').hidden, true);
    assert.equal(h.$('straighten-toggle').hidden, true);
    assert.equal(h.$('points-toggle').hidden, true);
    assert.equal(h.$('notice').hidden, true);
    assert.equal(h.$('walls').children.length, kitchen.runs.length);
    const wall = h.$('walls').children[0].children[0];
    await wall.emit('click');
    assert.equal(h.$('calibrate').open, false, 'no tape check');
    assert.match(h.toast(), /came from a plan link/);
    assert.equal(h.$('materials').children.length, 6);
    // a new distance correction leaves its figures alone (they came with the link)
    h.app.settings.correction = 1.05;
    await h.$('reset-correction').click();
    assert.equal(JSON.parse(storage.getItem('sweep.v1.rooms')).find(r => r.name === 'Kitchen').area, area);
    // and renaming it keeps it a drawing
    h.$('room-name').value = 'Galley';
    await h.$('room-name').emit('change');
    const rec = JSON.parse(storage.getItem(`sweep.v1.room.${h.app.state.room.id}`));
    assert.equal(rec.name, 'Galley');
    assert.ok(rec.shape && !rec.looks);
  } finally { await h.cleanup(); }
});

test('a damaged link says so and opens Rooms', async () => {
  const h = await loadApp({ hash: `#plan=${twoRooms.slice(0, 40)}` });
  try {
    await until(() => /damaged/.test(h.toast()), 3000, 'the message');
    assert.equal(h.toast(), 'That plan link is damaged or cut short. Ask for it again.');
    assert.equal(h.screen(), 'home');
  } finally { await h.cleanup(); }
});

test('backups carry rooms from links; Share a backup sends a .txt file, and restore reads it', async () => {
  const storage = new Storage();
  const shared = [];
  const share = async d => { shared.push(d); };
  const canShare = d => !!d.files?.length;
  const h = await loadApp({ storage, hash: `#plan=${twoRooms}`, share, canShare, settings: { units: 'ft' } });
  try {
    await until(() => h.screen() === 'shared', 3000, 'the link');
    await h.$('shared-save').click();
    await h.$('open-settings').click();
    assert.equal(h.$('backup-share').hidden, false, 'offered where the browser shares files');
    await h.$('backup-share').click();
    const file = shared[0].files[0];
    assert.match(file.name, /^sweep-backup-\d{4}-\d{2}-\d{2}\.txt$/);
    assert.equal(file.type, 'text/plain');
    const rooms = readBackup(await file.text());
    assert.equal(rooms.length, 2);
    assert.ok(rooms.every(r => r.shape));
    // restored on another device: from the .txt
    const other = new Storage();
    const g = await loadApp({ storage: other });
    try {
      g.$('restore').files = [file];
      await g.$('restore').emit('change', { target: g.$('restore') });
      assert.equal(g.toast(), 'Restored 2 rooms.');
      assert.equal(JSON.parse(other.getItem('sweep.v1.rooms')).length, 2);
    } finally { await g.cleanup(); }
  } finally { await h.cleanup(); }
});

test('Share a backup falls back to the download when sharing fails, and does nothing when it’s cancelled', async () => {
  const storage = new Storage();
  let fail = 'NotAllowedError';
  const share = async () => { const e = new Error('no'); e.name = fail; throw e; };
  const h = await loadApp({ storage, hash: `#plan=${twoRooms}`, share, canShare: () => true });
  try {
    await until(() => h.screen() === 'shared', 3000, 'the link');
    await h.$('shared-save').click();
    const got = watchDownloads(h);
    await h.$('backup-share').click();
    assert.equal(got.length, 1);
    assert.match(got[0], /^sweep-backup-\d{4}-\d{2}-\d{2}\.json$/);
    fail = 'AbortError';
    await h.$('backup-share').click();
    assert.equal(got.length, 1, 'cancelled: no download');
  } finally { await h.cleanup(); }
});

test('backups read rooms with looks or with a drawing, and refuse rooms with neither', () => {
  const rooms = [{ id: 'a', name: 'A', looks: [{ a: '', d: '', s: [] }] }, { id: 'b', name: 'B', shape: shapeOf(kitchen) }, { id: 'c', name: 'C' }];
  assert.deepEqual(readBackup(backup(rooms)).map(r => r.id), ['a', 'b']);
});

test('the sheet: every saved room at one scale, a PDF of it, and Print', async () => {
  const storage = new Storage();
  const h = await loadApp({ storage, hash: `#plan=${twoRooms}`, settings: { units: 'ft' } });
  try {
    await until(() => h.screen() === 'shared', 3000, 'the link');
    await h.$('shared-save').click();
    assert.equal(h.$('rooms-tools').hidden, false);
    await h.$('open-sheet').click();
    assert.equal(h.screen(), 'sheet');
    assert.ok(h.$('sheet-page').innerHTML.startsWith('<svg'));
    assert.ok(h.$('sheet-page').innerHTML.includes('>Kitchen<') && h.$('sheet-page').innerHTML.includes('>Bedroom<'));
    assert.match(h.$('sheet-scale').textContent, /^2 rooms at \d+\/\d+″ = 1′ \(1:\d+\) on Letter\.$/);
    assert.equal(h.$('sheet-title').value, 'Floor plan');
    const got = watchDownloads(h);
    await h.$('sheet-pdf').click();
    assert.deepEqual(got, ['floor-plan.pdf']);
    let printed = 0;
    globalThis.print = () => { printed++; };
    await h.$('sheet-print').click();
    assert.equal(printed, 1);
    assert.match(h.document.getElementById('print-page').textContent, /@page \{ size: 8\.5in 11in; margin: 0; \}/);
    // the title and the materials
    h.$('sheet-title').value = 'Rental, ground floor';
    await h.$('sheet-title').emit('change');
    h.$('sheet-materials').checked = true;
    await h.$('sheet-materials').emit('change', { target: { checked: true } });
    assert.ok(h.$('sheet-page').innerHTML.includes('Rental, ground floor') && h.$('sheet-page').innerHTML.includes('>Baseboard<'));
    await h.$('sheet-pdf').click();
    assert.equal(got[1], 'rental-ground-floor.pdf');
    // leaving the sheet: other screens print as they are
    await h.planBack.click(); // a back button (the stand-in wires the plan's; every one takes the sheet back to Rooms)
    assert.equal(h.screen(), 'home');
    assert.equal(h.document.getElementById('print-page').textContent, '');
  } finally { delete globalThis.print; await h.cleanup(); }
});
