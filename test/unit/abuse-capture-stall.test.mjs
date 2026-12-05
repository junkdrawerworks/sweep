// Abuse: the scan stops part-way through a look (the motor stalls on a weak USB port, the lidar drops into
// protection stop, the 7-pin plug is knocked). The capture has to end and say so; it mustn't sit on "Looking" forever.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, startSample, until, wait } from './dom.mjs';

test('a look whose scan stops after its first turns ends with a message, not a frozen countdown', async () => {
  const h = await loadApp({ settings: { countdown: 0, seconds: 2, units: 'ft' } });
  try {
    const sim = await startSample(h);
    await h.$('capture').click();
    await until(() => h.app.state.capture?.phase === 'look' && h.app.state.capture.revs.length >= 2, 3000, 'two turns into the look');
    sim.scanning = false; // the lidar stops sending, as in protection stop or a stalled motor
    const turns = h.app.state.capture.revs.length;
    await wait(6000); // the look is 2 s; the stall guard says 3 s
    const stuck = h.app.state.capture;
    assert.equal(stuck, null,
      `after ${turns} turns and 6 s of silence the capture is still running (phase ${stuck?.phase}, ${stuck?.revs.length} turns, ` +
      `countdown shows ${h.$('count-num').textContent}, overlay hidden=${h.$('countdown').hidden})`);
    assert.match(h.toast(), /scan|spinning|stopped/i, `toast: ${h.toast()}`);
  } finally { await h.cleanup(); }
});
