// Abuse: the stand turns on its tripod screw (or the cable is tugged) between looks, further than Sweep lines up.
// The second look is merged as it is, so the plan can be wrong: the plan screen has to say so.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SAMPLE_ROOMS } from '../../js/sim.js';
import { captureLooks } from './helpers.mjs';
import { loadApp } from './dom.mjs';

const turned = (look, deg) => ({ ...look, q6: look.q6.map(v => (v + Math.round(deg * 64) + 360 * 64) % (360 * 64)) });
const SAYS = 'The two looks didn’t line up; the lidar may have turned between them. Capture this room again.';

test('a second look turned 6 degrees: the plan screen says the looks didn’t line up', async () => {
  const h = await loadApp({ settings: { countdown: 0, seconds: 2 } });
  const app = h.app;
  const show = looks => {
    app.state.room = { id: null, name: 'Living room', created: 1, looks, straighten: true, device: {} };
    app.state.saved = false;
    app.state.plan = app.makePlan(looks, { correction: app.settings.correction });
    app.renderPlan();
    return h.$('notice');
  };
  try {
    const looks = await captureLooks({ ...SAMPLE_ROOMS[0], person: [] }, { looks: 2, seconds: 3, seed: 4 });
    let notice = show([looks[0], turned(looks[1], 6)]);
    assert.equal(notice.hidden, false, 'the notice shows');
    assert.ok(notice.innerHTML.includes(`<p>${SAYS}</p>`), `notice: ${notice.innerHTML}`);
    notice = show(looks);
    assert.ok(!notice.innerHTML.includes('didn’t line up'), `no warning for looks that line up: ${notice.innerHTML}`);
    notice = show([looks[0], looks[1], turned(looks[1], -6)]);
    assert.ok(notice.innerHTML.includes('Look 3 didn’t line up with the first; the lidar may have turned between them. Capture this room again.'), `three looks: ${notice.innerHTML}`);
    notice = show([looks[0], turned(looks[1], 6), turned(looks[1], -6)]);
    assert.ok(notice.innerHTML.includes('Looks 2 and 3 didn’t line up with the first;'), `two of three looks: ${notice.innerHTML}`);
  } finally { await h.cleanup(); }
});
