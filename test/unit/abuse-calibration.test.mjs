// Abuse: bad calibration input. "Check a wall" refuses a tape length more than 15% off, and each use multiplies the
// correction already set (app.js: settings.correction = settings.correction * f), so the limit has to hold for the
// total as well as for one check; and a wall the plan itself labels "mostly hidden from the lidar" can't set it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SAMPLE_ROOMS } from '../../js/sim.js';
import { captureLooks } from './helpers.mjs';
import { loadApp } from './dom.mjs';

function wallButton(h, i) { return h.$('walls').children[i].children[0]; }
async function openWall(h, i) {
  await wallButton(h, i).click();
  if (!h.$('calibrate').open) await wallButton(h, i).click(); // a second tap if the first one cleared the highlight
  assert.ok(h.$('calibrate').open, 'Check a wall should open');
}
async function typeTape(h, text) { h.$('cal-tape').value = text; await h.$('cal-tape').emit('input'); }
async function apply(h) { h.$('calibrate').returnValue = 'apply'; h.$('calibrate').open = false; await h.$('calibrate').emit('close'); }

async function showRoom(h, spec, looks, seed) {
  const app = h.app;
  app.state.room = { id: null, name: spec.name, created: 1, looks: await captureLooks(spec, { looks, seconds: 2, seed }), straighten: true };
  app.state.plan = app.makePlan(app.state.room.looks, { correction: app.settings.correction });
  app.renderPlan();
  return app.state.plan;
}

test('corrections can’t add up past the 15% that one check is allowed', async () => {
  const h = await loadApp({ settings: { units: 'm', countdown: 0, seconds: 2 } });
  try {
    for (let k = 0; k < 2; k++) {
      const plan = await showRoom(h, SAMPLE_ROOMS[0], 2, 3);
      await openWall(h, 0);
      await typeTape(h, `${(plan.runs[0].len * 1.09).toFixed(3)} m`); // 9% more than Sweep reads: one check allows it
      if (k === 0) assert.equal(h.$('cal-apply').disabled, false, h.$('cal-result').textContent);
      if (!h.$('cal-apply').disabled) await apply(h); // "Use it" can only be tapped while it's enabled
      else { h.$('calibrate').returnValue = 'cancel'; h.$('calibrate').open = false; await h.$('calibrate').emit('close'); }
    }
    const c = h.app.settings.correction;
    assert.ok(Math.abs(c - 1) <= 0.15 + 1e-9, `two 9% checks left a correction of ${((c - 1) * 100).toFixed(1)}% on every room`);
    assert.match(h.$('cal-result').textContent, /past 15% in all/, 'the second check says why it can’t be used');
  } finally { await h.cleanup(); }
});

test('a wall marked "mostly hidden from the lidar" isn’t used to set the correction for every room', async () => {
  const h = await loadApp({ settings: { units: 'm', countdown: 0, seconds: 2 } });
  try {
    const plan = await showRoom(h, SAMPLE_ROOMS[2], 1, 3); // the bedroom from one look
    const i = plan.runs.findIndex(r => r.seen / r.len < 0.5);
    assert.ok(i >= 0, 'this look should have a mostly hidden wall');
    assert.match(wallButton(h, i).children[0].textContent, /mostly hidden from the lidar/, 'the wall list labels it');
    await openWall(h, i);
    await typeTape(h, `${(plan.runs[i].len * 1.03).toFixed(3)} m`);
    const usable = !h.$('cal-apply').disabled;
    assert.ok(!usable, `wall ${i + 1} (${plan.runs[i].len.toFixed(3)} m, ${Math.round(plan.runs[i].seen / plan.runs[i].len * 100)}% seen) offers "Use it": ${h.$('cal-result').textContent}`);
    assert.match(h.$('cal-result').textContent, /Sweep had to guess most of this wall/);
  } finally { await h.cleanup(); }
});
