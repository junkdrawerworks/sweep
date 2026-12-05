// Abuse: restoring a backup into a browser whose storage fills up part-way, a backup with one damaged room, and a
// save where the room fits but the list of rooms doesn't.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeLook } from '../../js/capture.js';
import { backup } from '../../js/export.js';
import { SAMPLE_ROOMS } from '../../js/sim.js';
import { captureLooks } from './helpers.mjs';
import { loadApp, Storage, wait } from './dom.mjs';

const rooms = [];
for (const [i, spec] of SAMPLE_ROOMS.entries()) {
  const looks = await captureLooks(spec, { seconds: 2, seed: 5 + i });
  rooms.push({ id: `r${i}`, name: spec.name, created: 1, updated: 1, straighten: true, looks: looks.map(encodeLook) });
}
const sizes = rooms.map(r => JSON.stringify(r).length);

async function restore(h, text) {
  h.$('restore').files = [{ text: async () => text }];
  await h.$('restore').emit('change');
  await wait(50);
}

test('a restore that fills the storage says how far it got, in words', async () => {
  // room for the first two rooms and their list entries, not the third
  const storage = new Storage(sizes[0] + sizes[1] + 2000);
  const h = await loadApp({ storage, settings: { units: 'ft' } });
  try {
    await restore(h, backup(rooms));
    const listed = JSON.parse(storage.getItem('sweep.v1.rooms') || '[]').length;
    assert.equal(listed, 2);
    assert.match(h.toast(), /storage|space/i, `after restoring ${listed} of 3 rooms the toast says only: "${h.toast()}"`);
    assert.match(h.toast(), /\b2\b/, `toast doesn't say how many rooms were restored: "${h.toast()}"`);
  } finally { await h.cleanup(); }
});

test('one damaged room in a backup doesn’t stop the rest being restored', async () => {
  const h = await loadApp({ settings: { units: 'ft' } });
  try {
    const bad = { ...rooms[1], looks: [{ ...rooms[1].looks[0], a: '%%%not base64%%%' }] };
    await restore(h, backup([rooms[0], bad, rooms[2]]));
    const listed = JSON.parse(localStorage.getItem('sweep.v1.rooms') || '[]').map(r => r.name);
    assert.deepEqual(listed.sort(), [rooms[0].name, rooms[2].name].sort(), `restored only ${JSON.stringify(listed)}; toast: "${h.toast()}"`);
  } finally { await h.cleanup(); }
});

test('a save that fails on the list of rooms leaves no hidden room behind', async () => {
  globalThis.localStorage = new Storage(sizes[0] + 'sweep.v1.room.r0'.length + 50); // the room fits; its list entry doesn't
  const { saveRoom, listRooms } = await import('../../js/store.js');
  assert.throws(() => saveRoom(rooms[0], { w: 4.57, h: 5.79, area: 26.46, outline: [[0, 0], [4.57, 0], [4.57, 5.79], [0, 5.79]] }), /full/);
  assert.equal(listRooms().length, 0);
  assert.ok(localStorage.getItem('sweep.v1.room.r0') === null,
    `a ${sizes[0]}-character room was left in storage with no entry in the list: Rooms can't show, back up or delete it`);
});
