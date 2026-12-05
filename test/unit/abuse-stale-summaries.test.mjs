// Abuse: a correction is set (or reset) from one room. The plans of all rooms use it, but Rooms on the home screen
// lists each room's size and area as it was saved, and adds those up for the total.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SAMPLE_ROOMS } from '../../js/sim.js';
import { decodeLook } from '../../js/capture.js';
import { listRooms, loadRoom } from '../../js/store.js';
import { captureLooks } from './helpers.mjs';
import { loadApp } from './dom.mjs';

test('after a correction, every saved room’s size and area on Rooms match its plan', async () => {
  const h = await loadApp({ settings: { units: 'm', countdown: 0, seconds: 2 } });
  const app = h.app;
  try {
    for (const [spec, seed] of [[SAMPLE_ROOMS[1], 4], [SAMPLE_ROOMS[0], 3]]) {
      app.state.room = { id: null, name: spec.name, created: 1, looks: await captureLooks(spec, { looks: 2, seconds: 2, seed }), straighten: true, device: {} };
      app.state.saved = false;
      app.state.plan = app.makePlan(app.state.room.looks, { correction: app.settings.correction });
      app.renderPlan();
      await h.$('save').click();
    }
    assert.equal(listRooms().length, 2);
    // Check wall 1 of the living room (now on screen) against a tape 5% longer.
    const len = app.state.plan.runs[0].len;
    await h.$('walls').children[0].children[0].click();
    h.$('cal-tape').value = `${(len * 1.05).toFixed(3)} m`;
    await h.$('cal-tape').emit('input');
    h.$('calibrate').returnValue = 'apply';
    await h.$('calibrate').emit('close');
    assert.ok(Math.abs(app.settings.correction - 1.05) < 0.002, `correction ${app.settings.correction}`);
    for (const row of listRooms()) {
      const rec = loadRoom(row.id);
      const plan = app.makePlan(rec.looks.map(decodeLook), { correction: app.settings.correction, straighten: rec.straighten !== false });
      assert.ok(Math.abs(row.w - plan.box.w) < 0.002 && Math.abs(row.area - plan.area) < 0.01,
        `${row.name}: Rooms lists ${row.w} × ${row.h} m, ${row.area} m²; its plan now reads ${plan.box.w.toFixed(3)} × ${plan.box.h.toFixed(3)} m, ${plan.area.toFixed(2)} m²`);
    }
  } finally { await h.cleanup(); }
});
